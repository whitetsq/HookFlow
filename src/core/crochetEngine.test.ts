import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileParsedMesh,
  compilePresetModel,
  exportPatternMarkdown,
  formatRoundNotation,
  scheduleRoundOperations,
} from './crochetEngine';
import { analyzeMeshForCrochet, parseObjTriangles, parseStlTriangles } from './meshParser';
import { buildSampleObjMesh, PRESET_MODELS, YARN_GAUGES } from './presets';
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
});

