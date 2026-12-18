import assert from 'node:assert/strict';
import test from 'node:test';
import { compileCrochetDsl, DSL_TEMPLATES } from './crochetDslCompiler';
import { buildRoundStitchGuides, getRoundStructuralAlerts } from './followAlongEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import {
  buildCotangentLaplacian,
  solveHeatGeodesicField,
  solveHeatGeodesicWithSeedOptimization,
} from './heatGeodesicSolver';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { YARN_GAUGES } from './presets';
import { weldMeshAndBuildAdjacency } from './reebTopologySolver';
import { BENCHMARK_MESHES } from './sampleMeshes';
import {
  exportStitchMeshObj,
  generateFullCrochetSvg,
  generateRadialCrochetSvg,
} from './svgExporter';

const DEFAULT_GAUGE = YARN_GAUGES[1]; // 4股牛奶棉 3.0mm

function loadBenchmarkSummary(id: string) {
  const bm = BENCHMARK_MESHES.find((b) => b.id === id);
  assert.ok(bm, `Benchmark ${id} should exist`);
  const parsed = parseObjTriangles(bm.buildObj());
  const summary = analyzeMeshForCrochet(
    bm.filename,
    'obj',
    parsed.vertices,
    parsed.triangles,
    bm.heightCm,
    bm.defaultColor,
  );
  return { bm, summary };
}

test('M4.1 Pillar 1a: DEC Cotangent Laplacian & 3-step Heat Method yields smooth, bounded geodesic field on Bunny', () => {
  const { summary } = loadBenchmarkSummary('branching-bunny');
  assert.ok(summary.normalizedVertices && summary.triangles);
  const mesh = weldMeshAndBuildAdjacency(summary.normalizedVertices, summary.triangles);
  const lap = buildCotangentLaplacian(mesh);

  assert.equal(lap.vertexCount, mesh.verts.length);
  assert.ok(lap.meanEdgeLength > 0.005, 'Mean edge length should be positive');
  for (let i = 0; i < lap.vertexCount; i++) {
    assert.ok(Number.isFinite(lap.mass[i]) && lap.mass[i] > 0, `Mass at v${i} must be > 0`);
    assert.ok(Number.isFinite(lap.diag[i]) && lap.diag[i] >= 0, `Diagonal at v${i} must be >= 0`);
  }

  // Pick bottom-most vertex as seed
  let seedIdx = 0;
  for (let i = 1; i < mesh.verts.length; i++) {
    if (mesh.verts[i].y < mesh.verts[seedIdx].y) seedIdx = i;
  }

  const res = solveHeatGeodesicField(mesh, [seedIdx], lap);
  assert.equal(res.rawDistance.length, lap.vertexCount);
  assert.ok(res.maxGeodesicNorm > 0.1, `Max geodesic distance should be > 0.1, got ${res.maxGeodesicNorm}`);
  assert.ok(res.field[seedIdx] < 0.03, `Seed normalized distance should be ~0, got ${res.field[seedIdx]}`);

  let nonFinite = 0;
  for (let i = 0; i < res.field.length; i++) {
    if (!Number.isFinite(res.field[i])) nonFinite++;
  }
  assert.equal(nonFinite, 0, 'All Heat Method field values must be finite');

  // Verify strong positive correlation between geodesic distance from bottom and Y height on upright bunny
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of mesh.verts) {
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
  }
  const topVerts = mesh.verts
    .map((v, idx) => ({ y: v.y, d: res.field[idx] }))
    .filter((p) => p.y > maxY - (maxY - minY) * 0.12);
  const avgTopDist = topVerts.reduce((s, p) => s + p.d, 0) / Math.max(1, topVerts.length);
  assert.ok(
    avgTopDist > 0.72,
    `Top ear vertices should have high geodesic distance (>0.72), got ${avgTopDist.toFixed(3)}`,
  );
});

test('M4.1 Pillar 1b: AmiGo Multi-Candidate Seed Optimization beats naive Y-axis on curved-croissant benchmark', () => {
  const { bm, summary } = loadBenchmarkSummary('curved-croissant');
  assert.equal(bm.defaultUseHeatAutoSeed, true, 'curved-croissant should default to Heat Auto-Seed');
  assert.ok(summary.normalizedVertices && summary.triangles);
  const mesh = weldMeshAndBuildAdjacency(summary.normalizedVertices, summary.triangles);

  const opt = solveHeatGeodesicWithSeedOptimization(mesh, 'bottom-up', false, 'amigo_auto');
  assert.ok(opt.report.candidates.length >= 4, 'Should evaluate at least 4 candidate seeds');

  const best = opt.report.candidates.find((c) => c.id === opt.report.selectedCandidateId);
  const baseline = opt.report.candidates[0];
  assert.ok(best && baseline, 'Selected and baseline candidates must exist');

  assert.ok(
    best.totalScore < baseline.totalScore,
    `Selected seed (${best.id}, score=${best.totalScore.toFixed(1)}, splits=${best.splitCount + best.mergeCount}) should beat naive bottom-axis (${baseline.id}, score=${baseline.totalScore.toFixed(1)}, splits=${baseline.splitCount + baseline.mergeCount})`,
  );
  assert.equal(
    best.splitCount + best.mergeCount,
    0,
    `Curved croissant tip-to-tip slicing should have 0 split/merge events, got ${best.splitCount + best.mergeCount}`,
  );
  assert.ok(
    baseline.splitCount + baseline.mergeCount >= 1,
    `Naive Y-bottom slicing on C-curved croissant should trigger >= 1 branch split across the belly, got ${baseline.splitCount + baseline.mergeCount}`,
  );

  // Full end-to-end compile with Heat Auto-Seed vs naive Y-axis
  const autoPat = compileMeshGeodesicReeb(
    summary,
    DEFAULT_GAUGE,
    bm.heightCm,
    true,
    'bottom-up',
    bm.defaultColor,
    false,
    {},
    {},
    'spiral',
    {},
    { fieldSolver: 'heat_geodesic', seedMode: 'amigo_auto' },
  );
  const naivePat = compileMeshGeodesicReeb(
    summary,
    DEFAULT_GAUGE,
    bm.heightCm,
    true,
    'bottom-up',
    bm.defaultColor,
    false,
    {},
    {},
    'spiral',
    {},
    { fieldSolver: 'dijkstra_harmonic', seedMode: 'axis_direction' },
  );

  assert.ok(autoPat, 'Heat Auto-Seed compile should succeed on curved-croissant');
  assert.ok(naivePat, 'Naive axis compile should also succeed on curved-croissant');
  assert.ok(autoPat.geodesicOptimization, 'Pattern should attach geodesicOptimization report');
  assert.equal(
    autoPat.csn.block2_structures.branches?.length ?? 1,
    1,
    'Heat Auto-Seed should turn curved-croissant into a clean 1-branch continuous tube',
  );
  assert.ok(
    (naivePat.csn.block2_structures.branches?.length ?? 1) >= 2,
    'Naive axis slicing should split curved-croissant into multiple branches',
  );
  assert.equal(
    autoPat.replayVerification?.valid,
    true,
    `Heat Auto-Seed curved-croissant must pass 3-layer V4 replay: ${JSON.stringify(autoPat.replayVerification?.errors)}`,
  );
  assert.equal(autoPat.executionPlan?.metrics.interleavedBranchCount, 0);
});

test('M4.1 Pillar 1c: Heat Method solver compiles all 4 benchmark meshes with passing V4 replay and zero interleaving', () => {
  for (const bm of BENCHMARK_MESHES) {
    const { summary } = loadBenchmarkSummary(bm.id);
    const pat = compileMeshGeodesicReeb(
      summary,
      DEFAULT_GAUGE,
      bm.heightCm,
      true,
      'bottom-up',
      bm.defaultColor,
      bm.openTop,
      {},
      {},
      'spiral',
      {},
      { fieldSolver: 'heat_geodesic', seedMode: 'amigo_auto' },
    );
    assert.ok(pat, `Heat Method should compile ${bm.id}`);
    assert.ok(pat.rounds.length >= 6, `${bm.id} should have >= 6 rounds`);
    assert.equal(
      pat.replayVerification?.valid,
      true,
      `${bm.id} under Heat Method must pass 3-layer V4 replay: ${JSON.stringify(pat.replayVerification?.errors)}`,
    );
    assert.equal(
      pat.executionPlan?.metrics.interleavedBranchCount,
      0,
      `${bm.id} must have zero branch interleaving`,
    );
  }
});

test('M4.1 Pillar 2a: CrochetPARADE FP/BP post stitches and @r-2 deep spikes compile, separate radially in XPBD, and render JIS symbols', () => {
  const tpl = DSL_TEMPLATES.find((t) => t.id === 'ribbed-beanie-cuff');
  assert.ok(tpl, 'ribbed-beanie-cuff template should exist');

  const res = compileCrochetDsl(tpl.source, DEFAULT_GAUGE, {
    mode: 'free',
    bendingStiffness: 0.34,
    enableSelfCollision: true,
  });
  assert.equal(res.ok, true, `ribbed-beanie-cuff should compile cleanly: ${JSON.stringify(res.errors)}`);
  assert.ok(res.pattern && res.physics);

  const pat = res.pattern;
  const fpLoops = pat.csn.block2_structures.loops.filter((l) => l.anchor === 'FP');
  const bpLoops = pat.csn.block2_structures.loops.filter((l) => l.anchor === 'BP');
  const spikeLoops = pat.csn.block2_structures.loops.filter((l) => (l.spikeDepth ?? 1) === 2);

  assert.ok(fpLoops.length >= 36, `Expected >= 36 FP stitches, got ${fpLoops.length}`);
  assert.ok(bpLoops.length >= 36, `Expected >= 36 BP stitches, got ${bpLoops.length}`);
  assert.equal(spikeLoops.length, 12, `Expected 12 @r-2 deep spike stitches on R7, got ${spikeLoops.length}`);

  // Verify @r-2 deep spikes actually wire parentIds to R3 (roundIndex 2, two rounds below R5 roundIndex 4)!
  const loopById = new Map(pat.csn.block2_structures.loops.map((l) => [l.id, l]));
  for (const sp of spikeLoops) {
    assert.equal(sp.roundIndex, 4, 'Deep spikes in template should sit on R5 (roundIndex 4)');
    assert.ok(sp.parentIds.length >= 1, 'Deep spike must have parentId');
    const parent = loopById.get(sp.parentIds[0]);
    assert.ok(parent, 'Deep spike parent must exist in loops');
    assert.equal(
      parent.roundIndex,
      sp.roundIndex - 2,
      `Deep spike @r-2 on R5 must anchor to R3 (roundIndex 2), got roundIndex ${parent.roundIndex}`,
    );
  }

  // Verify real physical 3D ribbing relief in Target-Free XPBD: mean FP radius > mean BP radius!
  const fpRadii = fpLoops.map((l) => Math.hypot(l.position[0], l.position[2]));
  const bpRadii = bpLoops.map((l) => Math.hypot(l.position[0], l.position[2]));
  const meanFpR = fpRadii.reduce((a, b) => a + b, 0) / fpRadii.length;
  const meanBpR = bpRadii.reduce((a, b) => a + b, 0) / bpRadii.length;
  assert.ok(
    meanFpR > meanBpR + 0.015,
    `XPBD ribbing should push FP ridges outward relative to BP troughs (FP=${meanFpR.toFixed(4)} vs BP=${meanBpR.toFixed(4)})`,
  );

  // Verify SVG (strip & radial) include authentic FP/BP hook paths and OBJ export succeeds
  const stripSvg = generateFullCrochetSvg(pat);
  const radialSvg = generateRadialCrochetSvg(pat);
  const objText = exportStitchMeshObj(pat, res.physics.relaxedPositions);
  assert.ok(stripSvg.includes('#3E6B5C') && stripSvg.includes('#9A4A3A'), 'Strip SVG should render FP & BP JIS post hooks');
  assert.ok(radialSvg.includes('#3E6B5C') && radialSvg.includes('#9A4A3A'), 'Radial SVG should render FP & BP JIS post hooks');
  assert.ok(objText.includes('v ') && objText.includes('f '), 'Stitch-Mesh OBJ export must contain vertices and faces');

  // Verify Follow-Along guidance explains FP/BP anchors
  const r3Guides = buildRoundStitchGuides(pat, 3, 'cn');
  assert.ok(
    r3Guides.some((g) => g.actionLabel.includes('外钩FP') || g.detailCue.includes('外钩')),
    'Follow-along stitch guide should explain FP post anchor',
  );
  const r3Alerts = getRoundStructuralAlerts(pat, 3);
  assert.ok(
    r3Alerts.some((a) => a.title.includes('外钩/内钩') || a.detail.includes('FP')),
    'Follow-along round alert should surface FP/BP ribbing cue',
  );
});

test('M4.1 Pillar 2b: Chinese bilingual post-stitch & deep spike aliases compile identically to US syntax', () => {
  const cnSrc = [
    '@title 双语凹凸罗纹测试',
    '@open',
    'R1: ch 12',
    'R2: 12F',
    'R3: (外钩F, 内钩F) * 6',
    'R4: (X, 深钩X) * 6',
  ].join('\n');
  const res = compileCrochetDsl(cnSrc, DEFAULT_GAUGE);
  assert.equal(res.ok, true, `Chinese FP/BP/深钩 DSL should compile: ${JSON.stringify(res.errors)}`);
  assert.ok(res.pattern);
  const r3 = res.pattern.rounds[2];
  assert.equal(r3.stitches.filter((s) => s.anchor === 'FP').length, 6);
  assert.equal(r3.stitches.filter((s) => s.anchor === 'BP').length, 6);
  const r4 = res.pattern.rounds[3];
  assert.equal(r4.stitches.filter((s) => (s.spikeDepth ?? 1) === 2).length, 6);
});
