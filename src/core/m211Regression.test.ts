import test from 'node:test';
import assert from 'node:assert/strict';
import { exportPatternMarkdown } from './crochetEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { PRESET_MODELS, YARN_GAUGES } from './presets';
import {
  buildMeshGeometrySource,
  parseProjectFile,
  reconstructMeshFromGeometrySource,
  serializeProjectFile,
  type HookFlowProjectSnapshot,
} from './projectPersistence';
import {
  buildBranchingBunnyObj,
  buildHandledMugObj,
  buildStandingBearObj,
} from './sampleMeshes';
import type { CrochetPatternResult, GrowthDirection, ParsedMeshSummary, YarnGauge } from './types';

function makeMeshSnapshot(
  parsed: ParsedMeshSummary,
  heightCm: number,
  gauge: YarnGauge,
  direction: GrowthDirection,
  openTop: boolean,
  meshColor: string,
): HookFlowProjectSnapshot {
  const geomSource = buildMeshGeometrySource(parsed);
  assert.ok(geomSource && geomSource.kind === 'mesh', 'buildMeshGeometrySource must succeed');
  return {
    sourceKind: 'mesh',
    selectedPresetId: 'mushroom',
    selectedBenchmarkId: null,
    geometrySource: geomSource,
    editableProfile: PRESET_MODELS[0].profile,
    customTitle: parsed.name.replace(/\.(obj|stl)$/i, ''),
    customSubtitle: 'Standalone OBJ Upload',
    openTop,
    meshColor,
    gaugeId: gauge.id,
    heightCm,
    staggered: true,
    direction,
    roundJoinMode: 'spiral',
    notation: 'cn',
    carrierOverrides: {},
    stitchOverrides: {},
    anchorOverrides: {},
  };
}

function assertPatternsSemanticallyIdentical(
  orig: CrochetPatternResult,
  restored: CrochetPatternResult,
  label: string,
): void {
  assert.equal(restored.rounds.length, orig.rounds.length, `${label}: round count mismatch`);
  assert.equal(restored.totalStitches, orig.totalStitches, `${label}: totalStitches mismatch`);
  assert.deepEqual(
    restored.rounds.map((r) => r.cnText),
    orig.rounds.map((r) => r.cnText),
    `${label}: cnText mismatch across rounds`,
  );
  assert.deepEqual(
    restored.rounds.map((r) => r.usText),
    orig.rounds.map((r) => r.usText),
    `${label}: usText mismatch across rounds`,
  );

  const origLoops = orig.csn.block2_structures.loops;
  const restLoops = restored.csn.block2_structures.loops;
  assert.equal(restLoops.length, origLoops.length, `${label}: loop count mismatch`);
  for (let i = 0; i < origLoops.length; i++) {
    const a = origLoops[i];
    const b = restLoops[i];
    assert.equal(b.id, a.id, `${label} loop[${i}] id mismatch`);
    assert.equal(b.heightOp, a.heightOp, `${label} loop#${a.id} heightOp mismatch`);
    assert.equal(b.anchor, a.anchor, `${label} loop#${a.id} anchor mismatch`);
    assert.equal(b.color, a.color, `${label} loop#${a.id} real yarn color mismatch`);
    assert.equal(b.branchId, a.branchId, `${label} loop#${a.id} branchId mismatch`);
    assert.deepEqual(b.parentIds, a.parentIds, `${label} loop#${a.id} parentIds mismatch`);
    assert.deepEqual(b.childIds, a.childIds, `${label} loop#${a.id} childIds mismatch`);
  }

  const origSplits = (orig.csn.block2_structures.events ?? [])
    .filter((e) => e.kind === 'split')
    .map((e) => ({
      roundNumber: e.roundNumber,
      attachments: (e.attachments ?? []).map((att) => ({
        childBranchId: att.childBranchId,
        parentStitchIndices: att.parentStitchIndices,
      })),
    }));
  const restSplits = (restored.csn.block2_structures.events ?? [])
    .filter((e) => e.kind === 'split')
    .map((e) => ({
      roundNumber: e.roundNumber,
      attachments: (e.attachments ?? []).map((att) => ({
        childBranchId: att.childBranchId,
        parentStitchIndices: att.parentStitchIndices,
      })),
    }));
  assert.deepEqual(restSplits, origSplits, `${label}: split attachment order mismatch`);
}

function assertSplitAttachmentsMatchGraphOrder(pattern: CrochetPatternResult, label: string): void {
  const splitEvents = (pattern.csn.block2_structures.events ?? []).filter((e) => e.kind === 'split');
  for (const ev of splitEvents) {
    assert.ok(ev.attachments && ev.attachments.length >= 2, `${label}: split missing attachments`);
    for (const att of ev.attachments) {
      assert.ok(att.parentStitchIndices.length > 0, `${label}: empty parentStitchIndices on B${att.childBranchId}`);
      const parentRound = pattern.rounds.find((r) => r.roundNumber === att.parentRoundNumber);
      assert.ok(parentRound, `${label}: parent round R${att.parentRoundNumber} missing`);
      const parentIndexById = new Map<number, number>();
      for (const st of parentRound.stitches) {
        parentIndexById.set(st.id, st.indexInRound + 1);
      }
      const childFirstRound = pattern.rounds.find((r) => r.branchId === att.childBranchId);
      assert.ok(childFirstRound, `${label}: child branch B${att.childBranchId} missing`);

      // Verify exact set AND cyclic consumption order of parent stitches in child's first round
      const actualOrder: number[] = [];
      const seen = new Set<number>();
      for (const st of childFirstRound.stitches) {
        for (const pid of st.parentIds) {
          const idx1 = parentIndexById.get(pid);
          if (idx1 !== undefined && !seen.has(idx1)) {
            seen.add(idx1);
            actualOrder.push(idx1);
          }
        }
      }
      assert.deepEqual(
        actualOrder,
        att.parentStitchIndices,
        `${label} B${att.childBranchId}: graph parent consumption order must match attachment parentStitchIndices`,
      );
    }
  }
}

test('M2.1.1 P0-1: Standalone Bunny OBJ (8cm, 3.5mm, bottom-up) preserves exact R4 & all per-stitch semantics after .hookflow round-trip', () => {
  const objText = buildBranchingBunnyObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('UploadedBunny.obj', 'obj', vertices, triangles, 8, '#D6B89C');
  const orig = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1], // 3.5mm
    8,
    true,
    'bottom-up',
    '#D6B89C',
    false,
  )!;
  assert.ok(orig, 'Original Bunny 8cm 3.5mm must compile');

  const r4Orig = orig.rounds.find((r) => r.roundNumber === 4)!;
  assert.ok(r4Orig, 'R4 must exist');
  assert.ok(r4Orig.stitchCount >= 14 && r4Orig.cnText.length > 0, `Expected valid R4 notation, got: ${r4Orig.cnText}`);

  // Full .hookflow serialize -> parse -> reconstruct -> recompile round-trip
  const savedJson = serializeProjectFile(
    makeMeshSnapshot(summary, 8, YARN_GAUGES[1], 'bottom-up', false, '#D6B89C'),
  );
  const loaded = parseProjectFile(savedJson);
  const restoredSummary = reconstructMeshFromGeometrySource(
    loaded.geometrySource,
    loaded.heightCm,
    loaded.meshColor,
  );
  assert.ok(restoredSummary, 'Restored summary must succeed');
  const restored = compileMeshGeodesicReeb(
    restoredSummary,
    YARN_GAUGES[1],
    loaded.heightCm,
    loaded.staggered,
    loaded.direction,
    loaded.meshColor,
    loaded.openTop,
    loaded.carrierOverrides,
    loaded.stitchOverrides,
    loaded.roundJoinMode,
    loaded.anchorOverrides,
  )!;
  assert.ok(restored, 'Restored pattern must compile');

  const r4Restored = restored.rounds.find((r) => r.roundNumber === 4)!;
  assert.equal(r4Restored.cnText, r4Orig.cnText, 'R4 must remain identical after .hookflow restore');
  assertPatternsSemanticallyIdentical(orig, restored, 'UploadedBunny 8cm 3.5mm bottom-up');
});

test('M2.1.1 P0-2: Real yarn color is strictly separated from topology branchDisplayColor across colorSummary, Markdown, rounds, and overrides', () => {
  const cases = [
    { name: 'BranchingBunny.obj', obj: buildBranchingBunnyObj(), heightCm: 15, openTop: false },
    { name: 'HandledMug.obj', obj: buildHandledMugObj(), heightCm: 12, openTop: true },
    { name: 'StandingBear.obj', obj: buildStandingBearObj(), heightCm: 16, openTop: false },
  ];

  for (const tc of cases) {
    const { vertices, triangles } = parseObjTriangles(tc.obj);
    const summary = analyzeMeshForCrochet(tc.name, 'obj', vertices, triangles, tc.heightCm, '#FFFFFF');
    const pat = compileMeshGeodesicReeb(
      summary,
      YARN_GAUGES[1],
      tc.heightCm,
      true,
      'bottom-up',
      '#FFFFFF',
      tc.openTop,
    )!;
    assert.ok(pat, `${tc.name} must compile`);

    // 1. Real yarn material summary must contain ONLY the single user yarn color (#FFFFFF)
    assert.equal(
      pat.colorSummary.length,
      1,
      `${tc.name} single-yarn colorSummary must have exactly 1 color, got ${JSON.stringify(pat.colorSummary)}`,
    );
    assert.equal(pat.colorSummary[0].color, '#FFFFFF');
    assert.equal(pat.colorSummary[0].stitches, pat.totalStitches);

    // 2. Every round and stitch must carry real yarn color (#FFFFFF), while secondary branches keep branchDisplayColor
    assert.ok(pat.rounds.every((r) => r.color === '#FFFFFF'), `${tc.name} rounds must keep real yarn color`);
    assert.ok(
      pat.csn.block2_structures.loops.every((l) => l.color === '#FFFFFF'),
      `${tc.name} stitches must keep real yarn color`,
    );
    const hasBranchTint = pat.csn.block2_structures.loops.some(
      (l) => l.branchDisplayColor && l.branchDisplayColor !== '#FFFFFF',
    );
    assert.ok(hasBranchTint, `${tc.name} topology branchDisplayColor must still distinguish secondary branches`);

    // 3. Exported Markdown must have ZERO spurious color-change comments
    const mdCn = exportPatternMarkdown(pat, 'cn');
    const mdUs = exportPatternMarkdown(pat, 'us');
    assert.equal(
      (mdCn.match(/<!-- 换色/g) ?? []).length,
      0,
      `${tc.name} CN Markdown must have 0 color-change comments for single yarn`,
    );
    assert.equal(
      (mdUs.match(/<!-- 换色/g) ?? []).length,
      0,
      `${tc.name} US Markdown must have 0 color-change comments for single yarn`,
    );

    // 4. Explicit user carrier override IS reflected in real yarn colorSummary
    const edited = compileMeshGeodesicReeb(
      summary,
      YARN_GAUGES[1],
      tc.heightCm,
      true,
      'bottom-up',
      '#FFFFFF',
      tc.openTop,
      { 10: '#C44B3B', 11: '#C44B3B' },
    )!;
    assert.equal(edited.colorSummary.length, 2, `${tc.name} with override must report 2 yarn colors`);
    assert.ok(edited.colorSummary.some((c) => c.color === '#C44B3B' && c.stitches === 2));
  }
});

test('M2.1.1 -> M3.0 P1-3: Former 5 gauge-sensitive Mug & Bear anomalies are now resolved by decoupled Stage-1/Stage-2 solver', () => {
  const mugParsed = parseObjTriangles(buildHandledMugObj());
  const bearParsed = parseObjTriangles(buildStandingBearObj());

  const runCase = (
    name: string,
    parsedRaw: { vertices: Array<{ x: number; y: number; z: number }>; triangles: Array<[number, number, number]> },
    heightCm: number,
    gaugeIdx: number,
    openTop: boolean,
  ) => {
    const sum = analyzeMeshForCrochet(name, 'obj', parsedRaw.vertices, parsedRaw.triangles, heightCm, '#FFFFFF');
    return compileMeshGeodesicReeb(sum, YARN_GAUGES[gaugeIdx], heightCm, true, 'bottom-up', '#FFFFFF', openTop)!;
  };

  // Former anomaly 1: Mug 8cm 5mm -> now preserves 1/1 handle cleanly AND surfaces Stage-2 tight realizability notice!
  const mug8_5 = runCase('GenericMeshA.obj', mugParsed, 8, 2, true);
  const st1 = mug8_5.csn.block1_metadata.branchStability!;
  assert.equal(st1.estimatedMeshGenus, 1);
  assert.equal(st1.splitCount, 1);
  assert.equal(st1.mergeCount, 1);
  assert.equal(st1.branchCount, 4);
  assert.equal(st1.anomalies.some((a) => a.code === 'genus_handle_lost'), false);
  assert.ok(
    mug8_5.csn.block1_metadata.branchRealizability?.some((b) => b.status === 'tight' || b.status === 'very_narrow'),
    'Mug 8cm 5mm must report physical tight/narrow craft realizability for its handle without deleting it',
  );
  assert.ok(
    mug8_5.craftAudit?.issues.some((i) => i.code === 'branch_realizability'),
    'craftAudit must surface branch_realizability guidance for Mug 8cm 5mm',
  );

  // Former anomaly 2: Mug 12cm 2.5mm -> now clean 1/1 instead of 3/3 fragmentation
  const mug12_25 = runCase('GenericMeshB.obj', mugParsed, 12, 0, true);
  const st2 = mug12_25.csn.block1_metadata.branchStability!;
  assert.equal(st2.splitCount, 1);
  assert.equal(st2.mergeCount, 1);
  assert.equal(st2.branchCount, 4);
  assert.equal(st2.anomalies.length, 0);

  // Former anomaly 3: Mug 22cm 3.5mm -> now clean 1/1 instead of 2/3 fragmentation
  const mug22_35 = runCase('GenericMeshC.obj', mugParsed, 22, 1, true);
  const st3 = mug22_35.csn.block1_metadata.branchStability!;
  assert.equal(st3.splitCount, 1);
  assert.equal(st3.mergeCount, 1);
  assert.equal(st3.branchCount, 4);
  assert.equal(st3.anomalies.length, 0);

  // Former anomaly 4: Bear 16cm 2.5mm bottom-up -> now preserves BOTH legs AND BOTH ears (1/1, 5 branches)
  const bear16_25 = runCase('GenericMeshD.obj', bearParsed, 16, 0, false);
  const st4 = bear16_25.csn.block1_metadata.branchStability!;
  assert.equal(st4.splitCount, 1);
  assert.equal(st4.mergeCount, 1);
  assert.equal(st4.branchCount, 5);
  assert.equal(st4.terminalBranchCount, 2);
  assert.equal(st4.anomalies.length, 0);

  // Former anomaly 5: Bear 16cm 5mm bottom-up -> now preserves BOTH legs AND BOTH ears (1/1, 5 branches)
  const bear16_5 = runCase('GenericMeshE.obj', bearParsed, 16, 2, false);
  const st5 = bear16_5.csn.block1_metadata.branchStability!;
  assert.equal(st5.splitCount, 1);
  assert.equal(st5.mergeCount, 1);
  assert.equal(st5.branchCount, 5);
  assert.equal(st5.terminalBranchCount, 2);
  assert.equal(st5.anomalies.length, 0);

  // Healthy control: Bear 16cm 3.5mm resolves both ears cleanly
  const bear16_35 = runCase('GenericMeshF.obj', bearParsed, 16, 1, false);
  const stHealthy = bear16_35.csn.block1_metadata.branchStability!;
  assert.equal(stHealthy.splitCount, 1);
  assert.equal(stHealthy.mergeCount, 1);
  assert.equal(stHealthy.terminalBranchCount, 2);
  assert.equal(stHealthy.anomalies.length, 0);
});

test('M2.1.1 Full 54-combo regression matrix: exact .hookflow save/restore, real yarn color, Markdown, and cyclic branch order', () => {
  const models = [
    { name: 'BranchingBunny.obj', obj: buildBranchingBunnyObj(), defaultHeight: 15, openTop: false },
    { name: 'HandledMug.obj', obj: buildHandledMugObj(), defaultHeight: 12, openTop: true },
    { name: 'StandingBear.obj', obj: buildStandingBearObj(), defaultHeight: 16, openTop: false },
  ];
  const directions: GrowthDirection[] = ['bottom-up', 'top-down'];

  let totalChecked = 0;
  let totalAttachmentsChecked = 0;

  for (const model of models) {
    const { vertices, triangles } = parseObjTriangles(model.obj);
    const heights = [8, model.defaultHeight, 22];

    for (const heightCm of heights) {
      for (const gauge of YARN_GAUGES) {
        for (const direction of directions) {
          const label = `${model.name} ${heightCm}cm ${gauge.hookMm}mm ${direction}`;
          const summary = analyzeMeshForCrochet(model.name, 'obj', vertices, triangles, heightCm, '#FFFFFF');
          const orig = compileMeshGeodesicReeb(
            summary,
            gauge,
            heightCm,
            true,
            direction,
            '#FFFFFF',
            model.openTop,
          );
          assert.ok(orig, `${label}: compile must succeed`);
          assert.equal(
            orig.csn.validation.valid,
            true,
            `${label}: CSN validation failed: ${orig.csn.validation.errors.join('; ')}`,
          );

          // Real yarn color consistency (single color -> 1 colorSummary entry, 0 Markdown color-change comments)
          assert.equal(orig.colorSummary.length, 1, `${label}: single yarn must produce 1 colorSummary entry`);
          assert.equal(orig.colorSummary[0].color, '#FFFFFF');
          const md = exportPatternMarkdown(orig, 'cn');
          assert.equal(
            (md.match(/<!-- 换色/g) ?? []).length,
            0,
            `${label}: single yarn Markdown must contain 0 color-change comments`,
          );

          // Split branch attachment cyclic order consistency
          assertSplitAttachmentsMatchGraphOrder(orig, label);
          const splits = (orig.csn.block2_structures.events ?? []).filter((e) => e.kind === 'split');
          for (const sp of splits) totalAttachmentsChecked += sp.attachments?.length ?? 0;

          // Lossless .hookflow round-trip consistency across all 54 parameter combinations
          const savedJson = serializeProjectFile(
            makeMeshSnapshot(summary, heightCm, gauge, direction, model.openTop, '#FFFFFF'),
          );
          const loaded = parseProjectFile(savedJson);
          const restoredSummary = reconstructMeshFromGeometrySource(
            loaded.geometrySource,
            loaded.heightCm,
            loaded.meshColor,
          );
          assert.ok(restoredSummary, `${label}: reconstructMeshFromGeometrySource must succeed`);
          const restored = compileMeshGeodesicReeb(
            restoredSummary,
            gauge,
            loaded.heightCm,
            loaded.staggered,
            loaded.direction,
            loaded.meshColor,
            loaded.openTop,
            loaded.carrierOverrides,
            loaded.stitchOverrides,
            loaded.roundJoinMode,
            loaded.anchorOverrides,
          );
          assert.ok(restored, `${label}: restored pattern must compile`);

          assertPatternsSemanticallyIdentical(orig, restored, label);
          totalChecked++;
        }
      }
    }
  }

  assert.equal(totalChecked, 54, 'Must execute all 54 parameter combinations');
  assert.equal(
    totalAttachmentsChecked,
    90,
    `Expected exact 90 true split branch attachments across 54 combos (0 fragmentation, 0 dropped branches), got ${totalAttachmentsChecked}`,
  );
});
