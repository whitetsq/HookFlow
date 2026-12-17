import test from 'node:test';
import assert from 'node:assert/strict';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { buildSampleObjMesh, YARN_GAUGES } from './presets';
import { solveGeometricReebGraph } from './reebTopologySolver';
import {
  buildBranchingBunnyObj,
  buildHandledMugObj,
  buildStandingBearObj,
} from './sampleMeshes';
import type { GrowthDirection } from './types';

test('M3.0-1: Stage-1 Geometric Reeb Topology is 100% invariant to heightCm and YarnGauge across all 54 benchmark combinations', () => {
  const models: Array<{
    name: string;
    obj: string;
    defaultHeight: number;
    openTop: boolean;
    expected: Record<GrowthDirection, { branches: number; splits: number; merges: number }>;
  }> = [
    {
      name: 'BranchingBunny.obj',
      obj: buildBranchingBunnyObj(),
      defaultHeight: 15,
      openTop: false,
      expected: {
        'bottom-up': { branches: 3, splits: 1, merges: 0 },
        'top-down': { branches: 3, splits: 0, merges: 1 },
      },
    },
    {
      name: 'HandledMug.obj',
      obj: buildHandledMugObj(),
      defaultHeight: 12,
      openTop: true,
      expected: {
        'bottom-up': { branches: 4, splits: 1, merges: 1 },
        'top-down': { branches: 4, splits: 1, merges: 1 },
      },
    },
    {
      name: 'StandingBear.obj',
      obj: buildStandingBearObj(),
      defaultHeight: 16,
      openTop: false,
      expected: {
        'bottom-up': { branches: 5, splits: 1, merges: 1 },
        'top-down': { branches: 5, splits: 1, merges: 1 },
      },
    },
  ];

  const directions: GrowthDirection[] = ['bottom-up', 'top-down'];
  let totalChecked = 0;

  for (const model of models) {
    const { vertices, triangles } = parseObjTriangles(model.obj);
    const heights = [8, model.defaultHeight, 22];

    for (const direction of directions) {
      const exp = model.expected[direction];
      const baseSummary = analyzeMeshForCrochet(model.name, 'obj', vertices, triangles, model.defaultHeight, '#FFFFFF');
      const stage1 = solveGeometricReebGraph(
        baseSummary.normalizedVertices!,
        baseSummary.triangles!,
        direction,
        model.openTop,
      )!;
      assert.ok(stage1, `${model.name} ${direction}: Stage-1 Reeb graph must succeed`);
      assert.equal(stage1.branches.length, exp.branches, `${model.name} ${direction}: Stage-1 branch count`);
      assert.equal(stage1.splitCount, exp.splits, `${model.name} ${direction}: Stage-1 split count`);
      assert.equal(stage1.mergeCount, exp.merges, `${model.name} ${direction}: Stage-1 merge count`);

      for (const heightCm of heights) {
        const summary = analyzeMeshForCrochet(model.name, 'obj', vertices, triangles, heightCm, '#FFFFFF');
        for (const gauge of YARN_GAUGES) {
          const label = `${model.name} ${heightCm}cm ${gauge.hookMm}mm ${direction}`;
          const pattern = compileMeshGeodesicReeb(
            summary,
            gauge,
            heightCm,
            true,
            direction,
            '#FFFFFF',
            model.openTop,
          )!;
          assert.ok(pattern, `${label}: compile must succeed`);
          assert.equal(pattern.csn.validation.valid, true, `${label}: CSN DAG must be valid`);

          const st = pattern.csn.block1_metadata.branchStability!;
          assert.equal(st.branchCount, exp.branches, `${label}: branchCount must stay invariant`);
          assert.equal(st.splitCount, exp.splits, `${label}: splitCount must stay invariant`);
          assert.equal(st.mergeCount, exp.merges, `${label}: mergeCount must stay invariant`);

          // Zero topological regression anomalies (handle loss, peak loss, or fragmentation) across ALL 54 combos
          const severeAnoms = st.anomalies.filter(
            (a) =>
              a.code === 'genus_handle_lost' ||
              a.code === 'terminal_peak_lost' ||
              a.code === 'branch_fragmentation',
          );
          assert.equal(
            severeAnoms.length,
            0,
            `${label}: expected 0 severe topology anomalies, got ${JSON.stringify(severeAnoms)}`,
          );

          // Every DAG parent edge must strictly satisfy parent.roundIndex < child.roundIndex
          const loopById = new Map(pattern.csn.block2_structures.loops.map((l) => [l.id, l]));
          for (const lp of pattern.csn.block2_structures.loops) {
            for (const pid of lp.parentIds) {
              const parent = loopById.get(pid);
              assert.ok(parent, `${label}: parent loop #${pid} missing`);
              assert.ok(
                parent.roundIndex < lp.roundIndex,
                `${label}: DAG ordering violated (parent R${parent.roundIndex + 1} -> child R${lp.roundIndex + 1})`,
              );
            }
          }

          totalChecked++;
        }
      }
    }
  }

  assert.equal(totalChecked, 54);
});

test('M3.0-2: Bilateral geodesic symmetry keeps left & right bunny ears balanced without top-pinning erosion', () => {
  const { vertices, triangles } = parseObjTriangles(buildBranchingBunnyObj());
  const summary = analyzeMeshForCrochet('BranchingBunny.obj', 'obj', vertices, triangles, 15, '#D6B89C');
  const pattern = compileMeshGeodesicReeb(
    summary,
    YARN_GAUGES[1],
    15,
    true,
    'bottom-up',
    '#D6B89C',
    false,
  )!;
  const branches = pattern.csn.block2_structures.branches ?? [];
  const earBranches = branches.filter((b) => b.childBranchIds.length === 0);
  assert.equal(earBranches.length, 2, 'Bunny must have exactly 2 terminal ear branches');
  const [earA, earB] = earBranches;
  assert.equal(earA.roundCount, earB.roundCount, 'Left and right bunny ears should have matching round counts');
  const stitchDiffRatio = Math.abs(earA.stitchCount - earB.stitchCount) / Math.max(earA.stitchCount, earB.stitchCount);
  assert.ok(
    stitchDiffRatio <= 0.08,
    `Left (${earA.stitchCount} sts) vs Right (${earB.stitchCount} sts) ear stitch asymmetry exceeded 8%: ${(stitchDiffRatio * 100).toFixed(1)}%`,
  );
});

test('M3.0-3: Watertight Handled Mug & deliberately punctured Genus-1 mesh both resolve clean 1 split / 1 merge without hole fragmentation', () => {
  const { vertices, triangles } = parseObjTriangles(buildHandledMugObj());
  const cleanSummary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, 12, '#3B5582');
  const cleanStage1 = solveGeometricReebGraph(
    cleanSummary.normalizedVertices!,
    cleanSummary.triangles!,
    'bottom-up',
    true,
  )!;
  assert.equal(cleanStage1.welded.boundaryLoopCount, 0, 'HandledMug.obj must be watertight (0 boundary loops)');
  assert.equal(cleanStage1.welded.estimatedMeshGenus, 1, 'HandledMug.obj must have Euler genus 1');
  assert.equal(cleanStage1.splitCount, 1);
  assert.equal(cleanStage1.mergeCount, 1);

  // Deliberately puncture a small hole on the back wall (x < -0.25, y near 0.5) to simulate a real non-watertight user OBJ
  const puncturedTris = triangles.filter(([i0, i1, i2]) => {
    const cx = (vertices[i0].x + vertices[i1].x + vertices[i2].x) / 3;
    const cy = (vertices[i0].y + vertices[i1].y + vertices[i2].y) / 3;
    const cz = (vertices[i0].z + vertices[i1].z + vertices[i2].z) / 3;
    const inHole = cx < -0.28 && Math.abs(cy - 0.50) < 0.07 && Math.abs(cz) < 0.07;
    return !inHole;
  });
  assert.ok(puncturedTris.length < triangles.length, 'Puncture test must actually remove back-wall triangles');

  const puncturedSummary = analyzeMeshForCrochet(
    'PuncturedMug.obj',
    'obj',
    vertices,
    puncturedTris,
    12,
    '#3B5582',
  );
  const puncturedPattern = compileMeshGeodesicReeb(
    puncturedSummary,
    YARN_GAUGES[0], // 2.5mm fine gauge (historically worst case for fragmentation!)
    12,
    true,
    'bottom-up',
    '#3B5582',
    true,
  )!;
  assert.ok(puncturedPattern, 'Punctured Genus-1 mesh must still compile cleanly');
  assert.equal(puncturedPattern.csn.validation.valid, true);
  const st = puncturedPattern.csn.block1_metadata.branchStability!;
  assert.ok(st.boundaryLoopCount >= 1, 'Punctured mesh must have at least 1 open boundary loop');
  assert.equal(st.splitCount, 1, 'Bi-directional open-chain stitching must prevent boundary hole from fragmenting splits');
  assert.equal(st.mergeCount, 1, 'Bi-directional open-chain stitching must prevent boundary hole from fragmenting merges');
});

test('M3.0-4: Stage-2 physical craft realizability flags narrow branches cleanly at coarse gauge while keeping healthy controls warning-free', () => {
  // Small Bear 8cm 5mm -> ears are physically very narrow (~3-4 sts), must keep 5 branches AND emit warning
  const bearRaw = parseObjTriangles(buildStandingBearObj());
  const bearSmallSum = analyzeMeshForCrochet('StandingBear.obj', 'obj', bearRaw.vertices, bearRaw.triangles, 8, '#B87B4B');
  const bearSmall = compileMeshGeodesicReeb(
    bearSmallSum,
    YARN_GAUGES[2], // 5mm chunky yarn
    8,
    true,
    'bottom-up',
    '#B87B4B',
    false,
  )!;
  assert.equal(bearSmall.csn.block2_structures.branches?.length, 5, 'Small Bear must retain all 5 branches');
  const smallReal = bearSmall.csn.block1_metadata.branchRealizability ?? [];
  assert.ok(
    smallReal.some((r) => r.status === 'very_narrow'),
    'Bear 8cm 5mm must mark narrow ear branches as very_narrow',
  );
  const narrowAudit = bearSmall.craftAudit?.issues.find((i) => i.code === 'branch_realizability');
  assert.ok(narrowAudit && narrowAudit.severity === 'warning', 'craftAudit must warn on very_narrow branches');
  assert.ok(narrowAudit.detail.includes('cm'), 'Realizability guidance must include concrete physical cm dimensions');

  // Healthy Bear 16cm 3.5mm -> all 5 branches 'ok', zero branch_realizability issues
  const bearHealthySum = analyzeMeshForCrochet('StandingBear.obj', 'obj', bearRaw.vertices, bearRaw.triangles, 16, '#B87B4B');
  const bearHealthy = compileMeshGeodesicReeb(
    bearHealthySum,
    YARN_GAUGES[1],
    16,
    true,
    'bottom-up',
    '#B87B4B',
    false,
  )!;
  const healthyReal = bearHealthy.csn.block1_metadata.branchRealizability ?? [];
  assert.ok(healthyReal.every((r) => r.status === 'ok'), 'Healthy Bear 16cm 3.5mm must have all branches ok');
  assert.equal(
    bearHealthy.craftAudit?.issues.some((i) => i.code === 'branch_realizability'),
    false,
    'Healthy Bear 16cm 3.5mm must not emit branch_realizability issues',
  );

  // Single-branch open Amphora stays 1 branch in both directions
  const amphoraRaw = parseObjTriangles(buildSampleObjMesh());
  for (const dir of ['bottom-up', 'top-down'] as GrowthDirection[]) {
    const sum = analyzeMeshForCrochet('CeramicAmphora.obj', 'obj', amphoraRaw.vertices, amphoraRaw.triangles, 14, '#3B5582');
    const pat = compileMeshGeodesicReeb(sum, YARN_GAUGES[1], 14, true, dir, '#3B5582', true)!;
    assert.equal(pat.csn.block2_structures.branches?.length, 1, `Amphora ${dir} must stay single-branch`);
    assert.equal(pat.csn.validation.valid, true);
  }
});
