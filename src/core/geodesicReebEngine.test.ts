import test from 'node:test';
import assert from 'node:assert/strict';
import { compilePresetModel, exportPatternMarkdown } from './crochetEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { relaxCrochetPatternPBD } from './pbdPhysics';
import { PRESET_MODELS, YARN_GAUGES } from './presets';
import {
  buildBranchingBunnyObj,
  buildHandledMugObj,
  buildStandingBearObj,
} from './sampleMeshes';

test('Branching Bunny (.OBJ) geodesic Reeb solver detects 1->2 Split into two ears with valid CSN DAG', () => {
  const objText = buildBranchingBunnyObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  assert.ok(vertices.length > 500, `Bunny should have >500 vertices, got ${vertices.length}`);
  assert.ok(triangles.length > 1000, `Bunny should have >1000 triangles, got ${triangles.length}`);

  const summary = analyzeMeshForCrochet('BranchingBunny.obj', 'obj', vertices, triangles, 15);
  const pattern = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    15,
    true,
    'bottom-up',
    '#D6B89C',
    false,
  );
  assert.ok(pattern, 'Geodesic Reeb compiler must succeed on Bunny mesh');
  assert.equal(pattern.csn.block1_metadata.constructionMode, 'geodesic_reeb');
  assert.equal(
    pattern.csn.validation.valid,
    true,
    `DAG validation failed: ${pattern.csn.validation.errors.join('; ')}`,
  );

  const branches = pattern.csn.block2_structures.branches ?? [];
  const events = pattern.csn.block2_structures.events ?? [];
  const splits = events.filter((e) => e.kind === 'split');

  assert.ok(branches.length >= 3, `Bunny must produce >=3 branches (trunk + 2 ears), got ${branches.length}`);
  assert.ok(splits.length >= 1, `Bunny must detect >=1 Split event, got ${splits.length}`);
  assert.ok(pattern.totalStitches > 200);
});

test('Genus-1 Handled Mug (.OBJ) geodesic Reeb solver detects both Split and Merge for handle loop', () => {
  const objText = buildHandledMugObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, 12);
  const pattern = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    12,
    true,
    'bottom-up',
    '#3B5582',
    true,
  );
  assert.ok(pattern, 'Geodesic Reeb compiler must succeed on Handled Mug mesh');
  assert.equal(
    pattern.csn.validation.valid,
    true,
    `DAG validation failed: ${pattern.csn.validation.errors.join('; ')}`,
  );

  const branches = pattern.csn.block2_structures.branches ?? [];
  const events = pattern.csn.block2_structures.events ?? [];
  const splits = events.filter((e) => e.kind === 'split');
  const merges = events.filter((e) => e.kind === 'merge');

  assert.ok(splits.length >= 1, `Handled Mug must detect Split at lower handle attach, got ${splits.length}`);
  assert.ok(merges.length >= 1, `Handled Mug must detect Merge at upper handle rejoin, got ${merges.length}`);
  assert.ok(
    branches.length <= 6,
    `Handled Mug persistence pruning should avoid excessive noisy micro-branches, got ${branches.length}`,
  );

  // P0-1: Adaptive non-sc stitch heights (T/F/SL) in geodesic rounds must appear in cnText/usText
  const adaptiveRound = pattern.rounds.find((r) =>
    r.stitches.some((s) => s.heightOp === 'dc' || s.heightOp === 'hdc' || s.heightOp === 'slst'),
  );
  if (adaptiveRound) {
    assert.ok(
      /[TF]|SL/.test(adaptiveRound.cnText),
      `Geodesic round ${adaptiveRound.roundNumber} has adaptive heights but cnText omitted them: ${adaptiveRound.cnText}`,
    );
    assert.ok(
      /(dc|hdc|sl st)/.test(adaptiveRound.usText),
      `Geodesic round ${adaptiveRound.roundNumber} has adaptive heights but usText omitted them: ${adaptiveRound.usText}`,
    );
  }

  // M2-1: Actionable Split/Merge instructions must exist and appear in Markdown export
  assert.ok(
    splits.every((s) => typeof s.actionDetail === 'string' && s.actionDetail.length > 10),
    'Every Split event must carry actionable stitch-range actionDetail',
  );
  assert.ok(
    merges.every((m) => typeof m.actionDetail === 'string' && m.actionDetail.length > 10),
    'Every Merge event must carry actionable rejoin actionDetail',
  );
  const mugMd = exportPatternMarkdown(pattern, 'cn');
  assert.ok(
    mugMd.includes('结构节点') && (mugMd.includes('分叉') || mugMd.includes('主线继续钩')) && mugMd.includes('合流'),
    'Markdown must surface Split/Merge action steps',
  );
});

test('Standing Bear (.OBJ) detects both bottom leg Merge and top ear Split', () => {
  const objText = buildStandingBearObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('StandingBear.obj', 'obj', vertices, triangles, 16);
  const pattern = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    16,
    true,
    'bottom-up',
    '#B87B4B',
    false,
  );
  assert.ok(pattern, 'Geodesic Reeb compiler must succeed on Standing Bear mesh');
  assert.equal(
    pattern.csn.validation.valid,
    true,
    `DAG validation failed: ${pattern.csn.validation.errors.join('; ')}`,
  );

  const events = pattern.csn.block2_structures.events ?? [];
  const splits = events.filter((e) => e.kind === 'split');
  const merges = events.filter((e) => e.kind === 'merge');

  assert.ok(merges.length >= 1, `Standing Bear must detect leg Merge, got ${merges.length}`);
  assert.ok(splits.length >= 1, `Standing Bear must detect ear Split, got ${splits.length}`);
});

test('PBD spring-mass relaxation settles stably with finite bounded error on both presets and multi-branch meshes', () => {
  const presetPat = compilePresetModel(PRESET_MODELS[0], YARN_GAUGES[1], 12, true, 'bottom-up');
  const sim1 = relaxCrochetPatternPBD(presetPat, 80);

  assert.equal(sim1.relaxedPositions.size, presetPat.totalStitches);
  assert.ok(Number.isFinite(sim1.meanErrorMm) && sim1.meanErrorMm >= 0 && sim1.meanErrorMm < 12);
  assert.ok(Number.isFinite(sim1.maxErrorMm) && sim1.maxErrorMm < 25);
  for (const [, pos] of sim1.relaxedPositions) {
    assert.ok(pos.every((v) => Number.isFinite(v)), 'Relaxed coordinates must be finite');
    assert.ok(pos[1] >= 0.019, 'Relaxed stitches must stay grounded above plinth');
  }

  // Also run PBD on the multi-branch Bunny mesh
  const objText = buildBranchingBunnyObj();
  const { vertices, triangles } = parseObjTriangles(objText);
  const summary = analyzeMeshForCrochet('BranchingBunny.obj', 'obj', vertices, triangles, 15);
  const bunnyPat = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 15, true, 'bottom-up', '#D6B89C', false)!;
  const sim2 = relaxCrochetPatternPBD(bunnyPat, 80);
  assert.equal(sim2.relaxedPositions.size, bunnyPat.totalStitches);
  assert.ok(Number.isFinite(sim2.meanErrorMm) && sim2.meanErrorMm < 15);
});
