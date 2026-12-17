import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAnchorOverride,
  applyHeightOpOverride,
  compileCrochetPattern,
  compilePresetModel,
  exportPatternMarkdown,
  migrateOverridesByLocator,
  profileToCrossSections,
} from './crochetEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { buildSampleObjMesh, PRESET_MODELS, YARN_GAUGES } from './presets';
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
import { generateFullCrochetSvg } from './svgExporter';
import type {
  BranchAttachment,
  CrochetPatternResult,
  StitchAnchor,
  StitchHeightOp,
} from './types';

function extractSplitParentIndicesFromGraph(
  pattern: CrochetPatternResult,
  parentRoundNumber: number,
  childBranchId: number,
): number[] {
  const parentRound = pattern.rounds.find((r) => r.roundNumber === parentRoundNumber);
  assert.ok(parentRound, `Parent round R${parentRoundNumber} must exist`);
  const parentIndexById = new Map<number, number>();
  for (const st of parentRound.stitches) {
    parentIndexById.set(st.id, st.indexInRound + 1);
  }
  const childFirstRound = pattern.rounds.find((r) => r.branchId === childBranchId);
  assert.ok(childFirstRound, `Child branch B${childBranchId} must exist`);
  const indices = new Set<number>();
  for (const st of childFirstRound.stitches) {
    for (const pid of st.parentIds) {
      const idx1 = parentIndexById.get(pid);
      if (idx1 !== undefined) indices.add(idx1);
    }
  }
  return Array.from(indices).sort((a, b) => a - b);
}

/**
 * Decode 1-based parent stitch indices mentioned in split actionDetail for a given branch label (e.g. "B1" or "分支 B1").
 * Supports wrap-around & multi-segment forms like "第 27–28 针、第 1–11 针" or "第 12–26 针".
 */
function decodeMentionedIndicesForBranch(actionDetail: string, branchLabel: string): number[] {
  const escaped = branchLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const clauses = actionDetail.split('；');
  const clause = clauses.find((c) => new RegExp(escaped).test(c));
  if (!clause) return [];
  const nums: number[] = [];
  const rangeRegex = /(\d+)\s*[–\-—~]\s*(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = rangeRegex.exec(clause)) !== null) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    if (start <= end) {
      for (let i = start; i <= end; i++) nums.push(i);
    }
  }
  const singleRegex = /第\s*(\d+)\s*针(?!处重新接线)/g;
  while ((m = singleRegex.exec(clause)) !== null) {
    const val = Number(m[1]);
    if (!nums.includes(val)) nums.push(val);
  }
  return Array.from(new Set(nums)).sort((a, b) => a - b);
}

test('P0-01: Split instructions match exact parent stitch index sets on Bunny, Handled Mug, and Standing Bear', () => {
  const cases: Array<{
    name: string;
    obj: string;
    heightCm: number;
    color: string;
    openTop: boolean;
    expectedChildBranches: number[];
  }> = [
    {
      name: 'BranchingBunny.obj',
      obj: buildBranchingBunnyObj(),
      heightCm: 15,
      color: '#D6B89C',
      openTop: false,
      expectedChildBranches: [1, 2],
    },
    {
      name: 'HandledMug.obj',
      obj: buildHandledMugObj(),
      heightCm: 12,
      color: '#3B5582',
      openTop: true,
      expectedChildBranches: [1, 2],
    },
    {
      name: 'StandingBear.obj',
      obj: buildStandingBearObj(),
      heightCm: 16,
      color: '#B87B4B',
      openTop: false,
      expectedChildBranches: [3, 4],
    },
  ];

  for (const tc of cases) {
    const { vertices, triangles } = parseObjTriangles(tc.obj);
    const summary = analyzeMeshForCrochet(tc.name, 'obj', vertices, triangles, tc.heightCm, tc.color);
    const pattern = compileMeshGeodesicReeb(
      summary,
      YARN_GAUGES[1],
      tc.heightCm,
      true,
      'bottom-up',
      tc.color,
      tc.openTop,
    );
    assert.ok(pattern, `${tc.name} must compile`);
    const splitEv = (pattern.csn.block2_structures.events ?? []).find((e) => e.kind === 'split');
    assert.ok(splitEv, `${tc.name} must emit a split event`);
    assert.ok(splitEv.actionDetail, `${tc.name} split must include actionDetail`);

    const attachments = splitEv.attachments;
    assert.ok(
      Array.isArray(attachments) && attachments.length === tc.expectedChildBranches.length,
      `${tc.name} split event must include structured attachments for all child branches`,
    );

    const branchMap = new Map(
      (pattern.csn.block2_structures.branches ?? []).map((b) => [b.id, b.label]),
    );

    const parentRoundNumber = attachments[0].parentRoundNumber;
    const parentRound = pattern.rounds.find((r) => r.roundNumber === parentRoundNumber);
    assert.ok(parentRound, `${tc.name} parent round R${parentRoundNumber} must exist`);
    const coveredParentIndices = new Set<number>();

    for (const bid of tc.expectedChildBranches) {
      const actualFromGraph = extractSplitParentIndicesFromGraph(
        pattern,
        parentRoundNumber,
        bid,
      );
      assert.ok(actualFromGraph.length >= 2, `${tc.name} B${bid} must inherit parent stitches`);

      const att: BranchAttachment | undefined = attachments.find((a) => a.childBranchId === bid);
      assert.ok(att, `${tc.name} missing attachment for B${bid}`);
      assert.equal(att.parentRoundNumber, parentRoundNumber);
      const attSorted = [...att.parentStitchIndices].sort((a, b) => a - b);
      assert.deepEqual(
        attSorted,
        actualFromGraph,
        `${tc.name} B${bid} attachment indices must match graph parentIds`,
      );
      for (const idx of actualFromGraph) {
        assert.equal(
          coveredParentIndices.has(idx),
          false,
          `${tc.name} parent stitch #${idx} must not be assigned to two child branches`,
        );
        coveredParentIndices.add(idx);
      }

      const lbl = branchMap.get(bid) ?? `B${bid}`;
      const decoded = decodeMentionedIndicesForBranch(splitEv.actionDetail, lbl);
      assert.deepEqual(
        decoded,
        actualFromGraph,
        `${tc.name} B${bid} decoded actionDetail (${splitEv.actionDetail}) must match actual parent indices`,
      );
    }

    assert.equal(
      coveredParentIndices.size,
      parentRound.stitchCount,
      `${tc.name} split child branches must partition 100% of parent round R${parentRoundNumber} stitches`,
    );
  }
});

test('P0-02: Mesh .hookflow files preserve standalone mesh geometry and reject missing-geometry mesh files', () => {
  const objText = buildSampleObjMesh();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('CeramicAmphora.obj', 'obj', vertices, triangles, 14, '#3B5582');
  const editLoopId = 18;
  const origPattern = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    14,
    true,
    'bottom-up',
    '#3B5582',
    true,
    { [editLoopId]: '#C44B3B' },
    { [editLoopId]: 'dc' },
    'spiral',
    { [editLoopId]: 'FLO' },
  )!;
  assert.ok(origPattern);

  // Full self-contained save -> parse -> reconstruct -> recompile round-trip
  const geomSource = buildMeshGeometrySource(summary);
  assert.ok(geomSource && geomSource.kind === 'mesh');
  const fullSnap: HookFlowProjectSnapshot = {
    sourceKind: 'mesh',
    selectedPresetId: 'mushroom',
    selectedBenchmarkId: null,
    geometrySource: geomSource,
    editableProfile: PRESET_MODELS[0].profile,
    customTitle: 'CeramicAmphora',
    customSubtitle: '示例 OBJ 陶罐',
    openTop: true,
    meshColor: '#3B5582',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: 14,
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'spiral',
    notation: 'cn',
    carrierOverrides: { [editLoopId]: '#C44B3B' },
    stitchOverrides: { [editLoopId]: 'dc' },
    anchorOverrides: { [editLoopId]: 'FLO' },
  };
  const savedJson = serializeProjectFile(fullSnap);
  const loadedSnap = parseProjectFile(savedJson);
  assert.equal(loadedSnap.sourceKind, 'mesh');
  assert.equal(loadedSnap.geometrySource?.kind, 'mesh');

  const restoredSummary = reconstructMeshFromGeometrySource(
    loadedSnap.geometrySource,
    loadedSnap.heightCm,
    loadedSnap.meshColor,
  );
  assert.ok(restoredSummary, 'Embedded mesh geometrySource must reconstruct ParsedMeshSummary');
  const restoredPattern = compileMeshGeodesicReeb(
    restoredSummary,
    YARN_GAUGES[1],
    loadedSnap.heightCm,
    loadedSnap.staggered,
    loadedSnap.direction,
    loadedSnap.meshColor,
    loadedSnap.openTop,
    loadedSnap.carrierOverrides,
    loadedSnap.stitchOverrides,
    loadedSnap.roundJoinMode,
    loadedSnap.anchorOverrides,
  )!;
  assert.equal(restoredPattern.rounds.length, origPattern.rounds.length);
  assert.equal(restoredPattern.totalStitches, origPattern.totalStitches);
  const restoredLoop = restoredPattern.csn.block2_structures.loops.find((l) => l.id === editLoopId)!;
  assert.equal(restoredLoop.color, '#C44B3B');
  assert.equal(restoredLoop.heightOp, 'dc');
  assert.equal(restoredLoop.anchor, 'FLO');

  // Legacy/incomplete mesh project with sourceKind='mesh', selectedBenchmarkId=null, and NO embedded mesh geometry
  const brokenMeshSnap: HookFlowProjectSnapshot = {
    sourceKind: 'mesh',
    selectedPresetId: 'mushroom',
    selectedBenchmarkId: null,
    editableProfile: PRESET_MODELS[0].profile,
    customTitle: 'CeramicAmphora',
    customSubtitle: 'Broken Mesh',
    openTop: true,
    meshColor: '#3B5582',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: 14,
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'spiral',
    notation: 'cn',
    carrierOverrides: {},
    stitchOverrides: {},
    anchorOverrides: {},
  };
  const brokenJson = serializeProjectFile(brokenMeshSnap);
  assert.throws(
    () => parseProjectFile(brokenJson),
    /几何|网格|geometry/i,
    'Parsing a mesh .hookflow without benchmarkId or embedded mesh geometry must throw an explicit error',
  );
});

test('P0-03: Compound increase (inc / V) preserves independent second-stitch anchor and distinct two-arm colors across notation, Markdown, and SVG', () => {
  const mushroom = PRESET_MODELS[0];
  const base = compilePresetModel(mushroom, YARN_GAUGES[1], mushroom.heightCm, true, 'bottom-up');
  // Mushroom R3 is index 2 -> 6V [12], stitch IDs 12 and 13 form the first V
  const r3 = base.rounds[2];
  assert.equal(r3.operations[0], 'inc');
  const id0 = r3.stitches[0].id;
  const id1 = r3.stitches[1].id;

  // Case A: Only the second stitch of the first V is set to FLO
  const editedFlo = compilePresetModel(
    mushroom,
    YARN_GAUGES[1],
    mushroom.heightCm,
    true,
    'bottom-up',
    {},
    {},
    'spiral',
    { [id1]: 'FLO' },
  );
  const r3Flo = editedFlo.rounds[2];
  assert.ok(
    r3Flo.cnText.includes('FLO'),
    `Second stitch FLO inside V must appear in cnText, got: ${r3Flo.cnText}`,
  );
  assert.ok(
    r3Flo.usText.includes('FLO'),
    `Second stitch FLO inside V must appear in usText, got: ${r3Flo.usText}`,
  );
  // Must NOT misrepresent both stitches as plain V(FLO) — must distinguish first (sc) vs second (sc FLO)
  assert.ok(
    r3Flo.cnText.includes('同针目') || r3Flo.cnText.includes('X, X(FLO)'),
    `Compound asymmetric FLO inc must not collapse both arms into V(FLO), got: ${r3Flo.cnText}`,
  );
  const mdFlo = exportPatternMarkdown(editedFlo, 'cn');
  assert.ok(mdFlo.includes('FLO'), 'Markdown must preserve second-stitch FLO inside V');
  const svgFlo = generateFullCrochetSvg(editedFlo);
  assert.ok(svgFlo.includes('#B86B22'), 'SVG must render FLO arc on second arm of V');

  // Case B: Two stitches of the same V have two distinct colors (#ff0000 and #0000ff)
  const editedTwoColors = compilePresetModel(
    mushroom,
    YARN_GAUGES[1],
    mushroom.heightCm,
    true,
    'bottom-up',
    { [id0]: '#ff0000', [id1]: '#0000ff' },
  );
  const r3Col = editedTwoColors.rounds[2];
  assert.ok(
    r3Col.cnText.includes('#ff0000') && r3Col.cnText.includes('#0000ff'),
    `Both arm colors (#ff0000 and #0000ff) must appear in cnText, got: ${r3Col.cnText}`,
  );
  assert.ok(
    r3Col.usText.includes('#ff0000') && r3Col.usText.includes('#0000ff'),
    `Both arm colors (#ff0000 and #0000ff) must appear in usText, got: ${r3Col.usText}`,
  );
  const mdCol = exportPatternMarkdown(editedTwoColors, 'cn');
  assert.ok(mdCol.includes('#ff0000') && mdCol.includes('#0000ff'));
  const svgCol = generateFullCrochetSvg(editedTwoColors);
  assert.ok(
    svgCol.includes('#ff0000') && svgCol.includes('#0000ff'),
    'SVG export must render BOTH distinct arm colors of the compound V increase',
  );
});

test('P0-04: Explicit sc and both overrides survive serialization and override auto-inferred geodesic dc/hdc and BLO', () => {
  const objText = buildHandledMugObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, 12, '#3B5582');
  const base = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    12,
    true,
    'bottom-up',
    '#3B5582',
    true,
  )!;

  // Find an auto-inferred non-sc stitch (dc/hdc/slst) and an auto-inferred BLO stitch if present
  const autoHeightLoop = base.csn.block2_structures.loops.find((l) => l.heightOp !== 'sc');
  assert.ok(autoHeightLoop, 'Handled Mug should have at least one auto-inferred non-sc stitch');

  const autoBloLoop = base.csn.block2_structures.loops.find((l) => l.anchor === 'BLO');

  const stitchOverrides: Record<number, StitchHeightOp> = { [autoHeightLoop.id]: 'sc' };
  const anchorOverrides: Record<number, StitchAnchor> = autoBloLoop ? { [autoBloLoop.id]: 'both' } : {};

  const overridden = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    12,
    true,
    'bottom-up',
    '#3B5582',
    true,
    {},
    stitchOverrides,
    'spiral',
    anchorOverrides,
  )!;

  const targetLoop = overridden.csn.block2_structures.loops.find((l) => l.id === autoHeightLoop.id)!;
  assert.equal(targetLoop.heightOp, 'sc', 'Explicit sc override must revert auto-inferred dc/hdc/slst to sc');
  if (autoBloLoop) {
    const targetBlo = overridden.csn.block2_structures.loops.find((l) => l.id === autoBloLoop.id)!;
    assert.equal(targetBlo.anchor, 'both', 'Explicit both override must revert auto-inferred BLO to both');
  }

  // Round-trip through .hookflow must keep 'sc' and 'both' explicitly
  const raw = serializeProjectFile({
    sourceKind: 'preset',
    selectedPresetId: 'mushroom',
    selectedBenchmarkId: null,
    editableProfile: PRESET_MODELS[0].profile,
    customTitle: 'Override Test',
    customSubtitle: 'Test',
    openTop: false,
    meshColor: '#3B5582',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: 12,
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'spiral',
    notation: 'cn',
    carrierOverrides: {},
    stitchOverrides: { [autoHeightLoop.id]: 'sc' },
    anchorOverrides: { [autoHeightLoop.id]: 'both' },
  });
  const parsed = parseProjectFile(raw);
  assert.equal(parsed.stitchOverrides[autoHeightLoop.id], 'sc');
  assert.equal(parsed.anchorOverrides[autoHeightLoop.id], 'both');
});

test('P0-05: Open-rim Handled Mug crocheted top-down sets csn.block1_metadata.foundationMode = open_chain and matches Markdown header', () => {
  const objText = buildHandledMugObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, 12, '#3B5582');
  const mugTopDown = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    12,
    true,
    'top-down',
    '#3B5582',
    true,
  )!;
  assert.equal(mugTopDown.rounds[0].foundationMode, 'open_chain');
  assert.equal(
    mugTopDown.csn.block1_metadata.foundationMode,
    'open_chain',
    'geodesicReebEngine must write foundationMode into csn.block1_metadata',
  );
  const md = exportPatternMarkdown(mugTopDown, 'cn');
  assert.ok(
    md.includes('开放口沿锁针起针成环'),
    `Top-down open-rim mug Markdown header must say 开放口沿锁针起针成环, got:\n${md.slice(0, 400)}`,
  );
});

test('P1-01: craftAudit evaluates final stitch colors (clearing stripe_jog when overridden uniform) and ignores geodesic branch visualization tints', () => {
  // Part A: Pear preset overridden entirely to single red color -> ZERO stripe_jog
  const pear = PRESET_MODELS.find((p) => p.id === 'pear')!;
  assert.ok(pear);
  const basePear = compilePresetModel(pear, YARN_GAUGES[1], pear.heightCm, true, 'bottom-up');
  const uniformOverrides: Record<number, string> = {};
  for (const lp of basePear.csn.block2_structures.loops) {
    uniformOverrides[lp.id] = '#cc2222';
  }
  const uniformPear = compilePresetModel(
    pear,
    YARN_GAUGES[1],
    pear.heightCm,
    true,
    'bottom-up',
    uniformOverrides,
  );
  assert.equal(
    uniformPear.craftAudit?.issues.some((i) => i.code === 'stripe_jog'),
    false,
    'Uniformly colored Pear (via carrierOverrides) must NOT report stripe_jog',
  );

  // Part B: Single-yarn geodesic Reeb meshes (Bunny, Mug, Bear) without user color overrides must NOT falsely trigger stripe_jog
  const meshCases = [
    { name: 'BranchingBunny.obj', obj: buildBranchingBunnyObj(), h: 15, c: '#D6B89C', openTop: false },
    { name: 'HandledMug.obj', obj: buildHandledMugObj(), h: 12, c: '#3B5582', openTop: true },
    { name: 'StandingBear.obj', obj: buildStandingBearObj(), h: 16, c: '#B87B4B', openTop: false },
  ];
  for (const mc of meshCases) {
    const { vertices, triangles } = parseObjTriangles(mc.obj);
    const summary = analyzeMeshForCrochet(mc.name, 'obj', vertices, triangles, mc.h, mc.c);
    const pat = compileMeshGeodesicReeb(
      summary,
      YARN_GAUGES[1],
      mc.h,
      true,
      'bottom-up',
      mc.c,
      mc.openTop,
    )!;
    assert.equal(
      pat.craftAudit?.issues.some((i) => i.code === 'stripe_jog'),
      false,
      `Single-yarn geodesic mesh ${mc.name} must NOT falsely flag stripe_jog due to branch visualization colors`,
    );
  }
});

test('P0-04 UI helpers: applyHeightOpOverride and applyAnchorOverride store sc/both explicitly and delete only on null', () => {
  const h1 = applyHeightOpOverride({}, [10, 11], 'sc');
  assert.equal(h1[10], 'sc');
  assert.equal(h1[11], 'sc');
  const h2 = applyHeightOpOverride(h1, [10], null);
  assert.equal(10 in h2, false, 'null (恢复自动) must remove override key');
  assert.equal(h2[11], 'sc');

  const a1 = applyAnchorOverride({}, [20, 21], 'both');
  assert.equal(a1[20], 'both');
  assert.equal(a1[21], 'both');
  const a2 = applyAnchorOverride(a1, [20], null);
  assert.equal(20 in a2, false, 'null (恢复自动) must remove anchor override key');
  assert.equal(a2[21], 'both');
});

test('P1-02: migrateOverridesByLocator relocates overrides by spatial geometry when profile radii change', () => {
  const mushroom = PRESET_MODELS[0];
  const prevPat = compilePresetModel(mushroom, YARN_GAUGES[1], mushroom.heightCm, true, 'bottom-up');
  // Pick a stitch near the cap equator (~72% height)
  const midRound = prevPat.rounds[Math.floor(prevPat.rounds.length * 0.7)];
  const targetSt = midRound.stitches[3];
  const prevMaxY = Math.max(...prevPat.csn.block2_structures.loops.map((l) => l.position[1]));
  const prevYNorm = targetSt.position[1] / prevMaxY;
  const prevAngle = Math.atan2(targetSt.position[2], targetSt.position[0]);

  // Widen the stem significantly so earlier rounds gain extra stitches and shift all downstream loop IDs
  const widenedProfile = mushroom.profile.map((pt, idx) =>
    idx >= 2 && idx <= 4 ? { ...pt, r: pt.r + 0.12 } : { ...pt },
  );
  const nextPat = compileCrochetPattern({
    title: mushroom.name,
    subtitle: mushroom.englishName,
    sections: profileToCrossSections(widenedProfile, mushroom.heightCm, 84),
    heightCm: mushroom.heightCm,
    gauge: YARN_GAUGES[1],
    staggered: true,
    direction: 'bottom-up',
    openTop: false,
  });

  const migrated = migrateOverridesByLocator(
    prevPat,
    nextPat,
    { [targetSt.id]: '#2E4A8F' },
    { [targetSt.id]: 'dc' },
    { [targetSt.id]: 'BLO' },
  );
  assert.equal(migrated.migratedCount, 1);
  assert.equal(migrated.droppedCount, 0);

  const newIds = Object.keys(migrated.carrierOverrides).map(Number);
  assert.equal(newIds.length, 1);
  const newId = newIds[0];
  assert.equal(migrated.carrierOverrides[newId], '#2E4A8F');
  assert.equal(migrated.stitchOverrides[newId], 'dc');
  assert.equal(migrated.anchorOverrides[newId], 'BLO');

  // Verify the migrated stitch sits at nearly identical normalized height & angle (not drifted to wrong round!)
  const newSt = nextPat.csn.block2_structures.loops.find((l) => l.id === newId)!;
  const nextMaxY = Math.max(...nextPat.csn.block2_structures.loops.map((l) => l.position[1]));
  const nextYNorm = newSt.position[1] / nextMaxY;
  const nextAngle = Math.atan2(newSt.position[2], newSt.position[0]);
  assert.ok(Math.abs(nextYNorm - prevYNorm) < 0.08, `Migrated yNorm drifted too far: ${prevYNorm} -> ${nextYNorm}`);
  let angDiff = Math.abs(nextAngle - prevAngle) % (Math.PI * 2);
  if (angDiff > Math.PI) angDiff = Math.PI * 2 - angDiff;
  assert.ok(angDiff < 0.35, `Migrated azimuth drifted too far: ${angDiff} rad`);
});

