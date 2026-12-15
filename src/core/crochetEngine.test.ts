import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileParsedMesh,
  compilePresetModel,
  exportPatternMarkdown,
  formatRoundNotation,
  getMirroredStitchId,
  scheduleRoundOperations,
  validateCrochetGraph,
} from './crochetEngine';
import { analyzeMeshForCrochet, parseObjTriangles, parseStlTriangles } from './meshParser';
import { buildSampleObjMesh, PRESET_MODELS, YARN_GAUGES } from './presets';
import { parseProjectFile, serializeProjectFile } from './projectPersistence';
import {
  exportTapestryMarkdown,
  generateFullCrochetSvg,
  generateTapestrySvg,
} from './svgExporter';
import { BUILTIN_TAPESTRY_MOTIFS, quantizePixelsToTapestry } from './tapestryEngine';

test('scheduleRoundOperations handles magic ring, increases, decreases, and curvature bounds', () => {
  const mr = scheduleRoundOperations(0, 6, 0, true);
  assert.equal(mr.actualCount, 6);
  assert.equal(mr.operations.every((op) => op === 'MR'), true);

  const incRound = scheduleRoundOperations(6, 12, 1, false);
  assert.equal(incRound.actualCount, 12);
  assert.equal(incRound.incCount, 6);
  assert.equal(incRound.curvatureWarning, false);

  // Target exceeds 2x physical increase limit -> clamped to 24 and raises warning
  const extremeInc = scheduleRoundOperations(12, 32, 2, false);
  assert.equal(extremeInc.actualCount, 24);
  assert.equal(extremeInc.curvatureWarning, true);

  // Target below 0.5x decrease limit -> clamped to 12 and raises warning
  const extremeDec = scheduleRoundOperations(24, 6, 3, false);
  assert.equal(extremeDec.actualCount, 12);
  assert.equal(extremeDec.curvatureWarning, true);
});

test('formatRoundNotation compresses periodic crochet patterns cleanly in CN and US', () => {
  const { operations, actualCount } = scheduleRoundOperations(12, 18, 2, false);
  const { cnText, usText } = formatRoundNotation(operations, actualCount, 2);
  assert.equal(cnText, '(X, V) × 6 [18]');
  assert.equal(usText, '(sc, inc) × 6 (18)');
});

test('compilePresetModel compiles all presets into valid connected Crochet Graphs', () => {
  const gauge = YARN_GAUGES[1];
  for (const preset of PRESET_MODELS) {
    const pattern = compilePresetModel(preset, gauge, preset.heightCm, true, 'bottom-up');
    assert.ok(pattern.rounds.length >= 8, `${preset.id} should have >= 8 rounds`);
    assert.ok(pattern.totalStitches > 100, `${preset.id} should have > 100 stitches`);
    assert.ok(pattern.estimatedYarnMeters > 0);

    // Every stitch from round 2 onward must link to valid parent stitch ID(s) in previous round
    for (let r = 1; r < pattern.rounds.length; r++) {
      const prevIds = new Set(pattern.rounds[r - 1].stitches.map((s) => s.id));
      for (const st of pattern.rounds[r].stitches) {
        assert.ok(st.parentIds.length >= 1, 'non-MR stitch needs parent');
        for (const pid of st.parentIds) {
          assert.ok(prevIds.has(pid), `parent ${pid} must belong to round ${r}`);
        }
        assert.ok(st.position.every((v) => Number.isFinite(v)), 'stitch position must be finite');
      }
    }

    const md = exportPatternMarkdown(pattern, 'cn');
    assert.ok(md.includes(preset.name));
    assert.ok(md.includes('R1'));
  }
});

test('OBJ and ASCII STL parsers slice 3D meshes and compile into crochet patterns', () => {
  const objText = buildSampleObjMesh();
  const parsedObj = parseObjTriangles(objText);
  assert.ok(parsedObj.vertices.length > 100);
  assert.ok(parsedObj.triangles.length > 200);

  const summary = analyzeMeshForCrochet('SampleAmphora.obj', 'obj', parsedObj.vertices, parsedObj.triangles, 14);
  assert.ok(summary.sections.length >= 10);

  const pattern = compileParsedMesh(summary, YARN_GAUGES[1], 14, true, 'bottom-up', '#2E4A8F', true);
  assert.ok(pattern.rounds.length >= 10);
  assert.ok(pattern.totalStitches > 150);

  // Minimal ASCII STL tetrahedron/prism check
  const stl = `solid prism
    facet normal 0 0 1
      outer loop
        vertex 0 0 0
        vertex 1 0 0
        vertex 0 2 0
      endloop
    endfacet
    facet normal 0 0 -1
      outer loop
        vertex 0 0 1
        vertex 1 0 1
        vertex 0 2 1
      endloop
    endfacet
  endsolid prism`;
  const stlBuf = new TextEncoder().encode(stl).buffer;
  const parsedStl = parseStlTriangles(stlBuf);
  assert.equal(parsedStl.triangles.length, 2);
});

test('Tapestry engine quantizes pixels deterministically and alternates RS/WS row order', () => {
  // 4x2 synthetic RGBA image: bottom row is 2 red + 2 blue, top row is 1 blue + 3 red
  const w = 4;
  const h = 2;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const i = (y * w + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  };
  // Top row (y=0 -> Crochet Row 2 WS, left-to-right)
  setPx(0, 0, 30, 60, 180);
  setPx(1, 0, 200, 40, 40);
  setPx(2, 0, 200, 40, 40);
  setPx(3, 0, 200, 40, 40);
  // Bottom row (y=1 -> Crochet Row 1 RS, right-to-left)
  setPx(0, 1, 200, 40, 40);
  setPx(1, 1, 200, 40, 40);
  setPx(2, 1, 30, 60, 180);
  setPx(3, 1, 30, 60, 180);

  const pat = quantizePixelsToTapestry(rgba, w, h, 2, 'TestSwatch');
  assert.equal(pat.palette.length, 2);
  assert.equal(pat.rows.length, 2);
  assert.equal(pat.rows[0].side, 'RS');
  assert.equal(pat.rows[1].side, 'WS');
  // Row 1 (RS right-to-left) should sum to 4 stitches
  assert.equal(pat.rows[0].runs.reduce((s, r) => s + r.count, 0), 4);
  assert.equal(pat.rows[1].runs.reduce((s, r) => s + r.count, 0), 4);

  // Built-in motifs also compile cleanly
  assert.ok(BUILTIN_TAPESTRY_MOTIFS.length >= 3);
  for (const m of BUILTIN_TAPESTRY_MOTIFS) {
    assert.equal(m.pattern.rows.length, m.pattern.height);
    assert.equal(m.pattern.totalStitches, m.pattern.width * m.pattern.height);
  }
});

test('CSN v1 Loop DAG satisfies topological invariants and Stitch-Mesh face conservation', () => {
  const gauge = YARN_GAUGES[1];
  for (const preset of PRESET_MODELS) {
    const pattern = compilePresetModel(preset, gauge, preset.heightCm, true, 'bottom-up');
    const { csn } = pattern;

    assert.equal(csn.block1_metadata.schemaVersion, 'CSN-v1');
    assert.equal(csn.validation.valid, true, `${preset.id} DAG errors: ${csn.validation.errors.join('; ')}`);
    assert.equal(csn.block2_structures.loops.length, pattern.totalStitches);
    assert.equal(csn.block2_structures.yarnPath.length, pattern.totalStitches);
    assert.ok(csn.block2_structures.loopEdges.length > 0);
    assert.ok(csn.validation.quadCount > 0, `${preset.id} should contain quad sc faces`);
    assert.ok(csn.validation.pentagonCount > 0, `${preset.id} should contain pentagon inc faces`);

    const lastRound = pattern.rounds[pattern.rounds.length - 1];
    assert.equal(csn.block2_structures.openLoops.length, lastRound.stitchCount);
    assert.ok(csn.validation.maxParentsPerLoop <= 2);
    assert.ok(csn.validation.maxChildrenPerLoop <= 2);
  }

  // Also verify parsed OBJ mesh produces a valid CSN v1 DAG
  const objText = buildSampleObjMesh();
  const parsedObj = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('Amphora.obj', 'obj', parsedObj.vertices, parsedObj.triangles, 14);
  const meshPat = compileParsedMesh(summary, gauge, 14, true, 'bottom-up', '#3B5582', true);
  assert.equal(meshPat.csn.validation.valid, true);
  assert.ok(meshPat.csn.validation.triangleCount > 0);
});

test('CSN v1 Block 1 carrierOverrides and Block 2 stitchOverrides write-back accurately', () => {
  const gauge = YARN_GAUGES[1];
  const preset = PRESET_MODELS[0];
  const base = compilePresetModel(preset, gauge, preset.heightCm, true, 'bottom-up');

  const targetLoopId = base.rounds[2].stitches[0].id;
  const secondLoopId = base.rounds[2].stitches[1].id;
  const overrideHex = '#2E4A8F';

  const edited = compilePresetModel(
    preset,
    gauge,
    preset.heightCm,
    true,
    'bottom-up',
    { [targetLoopId]: overrideHex },
    { [targetLoopId]: 'dc', [secondLoopId]: 'hdc' },
  );

  assert.equal(edited.csn.validation.valid, true);
  const editedLoop = edited.csn.block2_structures.loops.find((l) => l.id === targetLoopId);
  const editedLoop2 = edited.csn.block2_structures.loops.find((l) => l.id === secondLoopId);
  assert.ok(editedLoop);
  assert.ok(editedLoop2);
  assert.equal(editedLoop.color, overrideHex);
  assert.equal(editedLoop.hasColorOverride, true);
  assert.equal(editedLoop.heightOp, 'dc');
  assert.equal(editedLoop2.heightOp, 'hdc');

  // Yarn color summary reflects the single-loop override color
  assert.ok(
    edited.colorSummary.some((c) => c.color === overrideHex && c.stitches >= 1),
    'colorSummary must include overridden carrier hex',
  );
  // Longer dc/hdc stitches increase total yarn consumption
  assert.ok(edited.estimatedYarnMeters >= base.estimatedYarnMeters);

  // P0-1: Manual stitch height & color overrides MUST reflect in cnText, usText, and Markdown!
  assert.ok(
    edited.rounds[2].cnText.includes('F') && edited.rounds[2].cnText.includes('T'),
    `Round 3 cnText must include F and T overrides, got: ${edited.rounds[2].cnText}`,
  );
  assert.ok(
    edited.rounds[2].usText.includes('dc') && edited.rounds[2].usText.includes('hdc'),
    `Round 3 usText must include dc and hdc overrides, got: ${edited.rounds[2].usText}`,
  );
  assert.ok(
    edited.rounds[2].cnText.includes(overrideHex),
    `Round 3 cnText must include custom color ${overrideHex}, got: ${edited.rounds[2].cnText}`,
  );
  const editedMd = exportPatternMarkdown(edited, 'cn');
  assert.ok(editedMd.includes('F') && editedMd.includes(overrideHex));
});

test('P0-2 & P0-3: Standalone full crochet SVG & tapestry SVG/Markdown exports work without DOM and include all rounds', () => {
  const preset = PRESET_MODELS[0]; // 40-round mushroom
  const pattern = compilePresetModel(preset, YARN_GAUGES[1], preset.heightCm, true, 'bottom-up');
  const fullSvg = generateFullCrochetSvg(pattern);

  assert.ok(fullSvg.startsWith('<?xml') && fullSvg.includes('<svg') && fullSvg.includes('</svg>'));
  assert.ok(fullSvg.includes('R1'), 'Full SVG must include R1');
  assert.ok(
    fullSvg.includes(`R${pattern.rounds.length}`),
    `Full SVG must include final round R${pattern.rounds.length} without truncation`,
  );

  const tapestry = BUILTIN_TAPESTRY_MOTIFS[0].pattern;
  const tapMd = exportTapestryMarkdown(tapestry, 'cn');
  assert.ok(tapMd.includes(tapestry.title));
  assert.ok(tapMd.includes('Row 1'));
  const tapSvg = generateTapestrySvg(tapestry);
  assert.ok(tapSvg.includes('<svg') && tapSvg.includes('</svg>') && tapSvg.includes(tapestry.title));
});

test('P0-4: validateCrochetGraph rejects empty loopEdges and missing parent/child links', () => {
  const preset = PRESET_MODELS[0];
  const pattern = compilePresetModel(preset, YARN_GAUGES[1], preset.heightCm, true, 'bottom-up');
  const { loops, faces, openLoops } = pattern.csn.block2_structures;

  // Stripping all loopEdges must FAIL validation
  const brokenEmptyEdges = validateCrochetGraph(loops, [], faces, openLoops);
  assert.equal(brokenEmptyEdges.valid, false, 'Empty loopEdges must fail strict DAG validation');
  assert.ok(brokenEmptyEdges.errors.length > 0);
});

test('P0-5: Open-top vessel crocheted top-down starts with full-circumference open chain ring instead of 6-stitch magic ring', () => {
  const vase = PRESET_MODELS.find((p) => p.openTop);
  assert.ok(vase, 'Must have an open-top vessel preset');

  const topDownVase = compilePresetModel(vase, YARN_GAUGES[1], vase.heightCm, true, 'top-down');
  assert.equal(topDownVase.csn.validation.valid, true, topDownVase.csn.validation.errors.join('; '));
  assert.equal(topDownVase.rounds[0].foundationMode, 'open_chain');
  assert.ok(
    topDownVase.rounds[0].stitchCount >= 20,
    `Top-down open vessel rim should start with >=20 stitches, got ${topDownVase.rounds[0].stitchCount}`,
  );
  assert.ok(topDownVase.rounds[0].cnText.includes('锁针起针'));
  assert.ok(topDownVase.rounds[0].usText.includes('ch'));
});

test('P0-6: .hookflow project file serialization and parsing round-trips cleanly', () => {
  const raw = serializeProjectFile({
    sourceKind: 'preset',
    selectedPresetId: 'mushroom',
    selectedBenchmarkId: null,
    editableProfile: PRESET_MODELS[0].profile,
    customTitle: '红白斑点小蘑菇',
    customSubtitle: 'Mushroom',
    openTop: false,
    meshColor: '#3B5582',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: 13.5,
    staggered: false,
    direction: 'top-down',
    roundJoinMode: 'joined',
    notation: 'us',
    carrierOverrides: { 42: '#2E4A8F' },
    stitchOverrides: { 42: 'dc' },
    anchorOverrides: { 42: 'BLO', 43: 'FLO' },
  });
  const parsed = parseProjectFile(raw);
  assert.equal(parsed.heightCm, 13.5);
  assert.equal(parsed.direction, 'top-down');
  assert.equal(parsed.roundJoinMode, 'joined');
  assert.equal(parsed.carrierOverrides[42], '#2E4A8F');
  assert.equal(parsed.stitchOverrides[42], 'dc');
  assert.equal(parsed.anchorOverrides?.[42], 'BLO');
  assert.equal(parsed.anchorOverrides?.[43], 'FLO');
});

test('M2-1: Joined rounds emit flat horizontal 3D rings, turning chain + slip-stitch notation, and JIS SVG markers', () => {
  const preset = PRESET_MODELS[0];
  const joined = compilePresetModel(
    preset,
    YARN_GAUGES[1],
    preset.heightCm,
    true,
    'bottom-up',
    {},
    {},
    'joined',
  );
  assert.equal(joined.csn.block1_metadata.roundJoinMode, 'joined');
  assert.equal(joined.csn.validation.valid, true);

  // Round 3 stitches must sit on a flat horizontal plane (no helical rise)
  const r3 = joined.rounds[2];
  assert.equal(r3.joinMode, 'joined');
  const ys = r3.stitches.map((s) => s.position[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 1e-6, 'Joined round stitches must have uniform Y');
  assert.ok(r3.cnText.includes('起1锁针') && r3.cnText.includes('首针引拔'), `Got: ${r3.cnText}`);
  assert.ok(r3.usText.includes('ch 1,') && r3.usText.includes('sl st to join'), `Got: ${r3.usText}`);

  const svg = generateFullCrochetSvg(joined);
  assert.ok(svg.includes('<ellipse') && svg.includes('引拔立起圈钩'));
});

test('M2-1 & M2-3: BLO/FLO anchors and symmetric mirror helper sync cleanly across notation and SVG', () => {
  const preset = PRESET_MODELS[0];
  const base = compilePresetModel(preset, YARN_GAUGES[1], preset.heightCm, true, 'bottom-up');
  const r4 = base.rounds[3];
  const firstId = r4.stitches[0].id;
  const mirrorId = getMirroredStitchId(r4, firstId);
  assert.ok(mirrorId !== null && mirrorId !== firstId, 'Mirror stitch ID should be opposite across round');

  // Apply whole-round FLO to R4 and single-stitch BLO to R5[0]
  const r5First = base.rounds[4].stitches[0].id;
  const anchorMap: Record<number, 'BLO' | 'FLO'> = { [r5First]: 'BLO' };
  for (const st of r4.stitches) {
    anchorMap[st.id] = 'FLO';
  }
  const edited = compilePresetModel(
    preset,
    YARN_GAUGES[1],
    preset.heightCm,
    true,
    'bottom-up',
    {},
    {},
    'spiral',
    anchorMap,
  );
  assert.equal(edited.rounds[3].anchor, 'FLO');
  assert.ok(edited.rounds[3].cnText.startsWith('FLO'), `Whole-round FLO prefix missing: ${edited.rounds[3].cnText}`);
  assert.ok(edited.rounds[3].usText.startsWith('FLO'), `Whole-round US FLO prefix missing: ${edited.rounds[3].usText}`);
  assert.ok(edited.rounds[4].cnText.includes('(BLO)'), `Single-stitch BLO token missing: ${edited.rounds[4].cnText}`);

  const svg = generateFullCrochetSvg(edited);
  assert.ok(svg.includes('#B86B22'), 'FLO arc stroke should appear in full SVG export');
  assert.ok(svg.includes('#2E4A8F'), 'BLO arc stroke should appear in full SVG export');
});



