import assert from 'node:assert/strict';
import test from 'node:test';
import { exportPatternMarkdown } from './crochetEngine';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from './crochetProgram';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { YARN_GAUGES } from './presets';
import { buildBranchingBunnyObj, buildStandingBearObj } from './sampleMeshes';
import type { CrochetProgram } from './types';

function cloneProgram(program: CrochetProgram): CrochetProgram {
  return JSON.parse(JSON.stringify(program)) as CrochetProgram;
}

/**
 * Procedural open-top (or solid-top capped) flat-bottom cylinder:
 * Height = 12cm, Radius = 3.6cm (default), bottom disc uses a single center vertex triangle fan.
 */
function buildProceduralCylinder(
  radialSegments: number,
  sideLayers: number,
  withTopCap: boolean,
  heightCm = 12,
  radiusCm = 3.6,
): { verts: Array<{ x: number; y: number; z: number }>; tris: Array<[number, number, number]> } {
  const verts: Array<{ x: number; y: number; z: number }> = [];
  const tris: Array<[number, number, number]> = [];

  for (let l = 0; l <= sideLayers; l++) {
    const y = (l / sideLayers) * heightCm;
    for (let s = 0; s < radialSegments; s++) {
      const a = (s / radialSegments) * Math.PI * 2;
      verts.push({ x: Math.cos(a) * radiusCm, y, z: Math.sin(a) * radiusCm });
    }
  }

  const bottomCenterIdx = verts.length;
  verts.push({ x: 0, y: 0, z: 0 });

  for (let l = 0; l < sideLayers; l++) {
    for (let s = 0; s < radialSegments; s++) {
      const sNext = (s + 1) % radialSegments;
      const a = l * radialSegments + s;
      const b = l * radialSegments + sNext;
      const c = (l + 1) * radialSegments + sNext;
      const d = (l + 1) * radialSegments + s;
      tris.push([a, b, c], [a, c, d]);
    }
  }

  for (let s = 0; s < radialSegments; s++) {
    const sNext = (s + 1) % radialSegments;
    tris.push([bottomCenterIdx, sNext, s]);
  }

  if (withTopCap) {
    const topCenterIdx = verts.length;
    verts.push({ x: 0, y: heightCm, z: 0 });
    const topRingBase = sideLayers * radialSegments;
    for (let s = 0; s < radialSegments; s++) {
      const sNext = (s + 1) % radialSegments;
      tris.push([topCenterIdx, topRingBase + s, topRingBase + sNext]);
    }
  }

  return { verts, tris };
}

/**
 * Self-contained Surface Nets SDF mesh builder for independent out-of-distribution topology tests
 * (asymmetric 3-branch trunk -> 3 distinct upward prongs at arbitrary voxel resolution).
 */
function buildAsymmetricThreeBranchMesh(res: [number, number, number]): {
  verts: Array<{ x: number; y: number; z: number }>;
  tris: Array<[number, number, number]>;
} {
  const sdCapsule = (
    px: number,
    py: number,
    pz: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    r: number,
  ) => {
    const pax = px - ax;
    const pay = py - ay;
    const paz = pz - az;
    const bax = bx - ax;
    const bay = by - ay;
    const baz = bz - az;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
    return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
  };
  const smin = (a: number, b: number, k = 0.08) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };

  // Single trunk splitting into 3 distinct asymmetric branches (different directions, lengths, radii)
  const sdf = (x: number, y: number, z: number) => {
    const trunk = sdCapsule(x, y, z, 0, -0.75, 0, 0, 0.05, 0, 0.36);
    const branchA = sdCapsule(x, y, z, -0.18, 0.02, 0.08, -0.52, 0.88, 0.16, 0.16);
    const branchB = sdCapsule(x, y, z, 0.18, 0.02, 0.12, 0.46, 0.72, 0.28, 0.14);
    const branchC = sdCapsule(x, y, z, 0.02, 0.02, -0.18, 0.08, 0.64, -0.52, 0.15);
    return smin(smin(smin(trunk, branchA, 0.1), branchB, 0.1), branchC, 0.1);
  };

  const [nx, ny, nz] = res;
  const minX = -0.95;
  const maxX = 0.95;
  const minY = -1.25;
  const maxY = 1.2;
  const minZ = -0.95;
  const maxZ = 0.95;
  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  const dz = (maxZ - minZ) / (nz - 1);

  const gIdx = (ix: number, iy: number, iz: number) => (iz * ny + iy) * nx + ix;
  const vals = new Float32Array(nx * ny * nz);
  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * dz;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * dy;
      for (let ix = 0; ix < nx; ix++) {
        const x = minX + ix * dx;
        vals[gIdx(ix, iy, iz)] = sdf(x, y, z);
      }
    }
  }

  const cIdx = (ix: number, iy: number, iz: number) => (iz * (ny - 1) + iy) * (nx - 1) + ix;
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const verts: Array<{ x: number; y: number; z: number }> = [];
  const corners: Array<[number, number, number]> = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const edges: Array<[number, number]> = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];

  for (let iz = 0; iz < nz - 1; iz++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        let mask = 0;
        const cv = new Float32Array(8);
        for (let c = 0; c < 8; c++) {
          const [ox, oy, oz] = corners[c];
          const v = vals[gIdx(ix + ox, iy + oy, iz + oz)];
          cv[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let cnt = 0;
        for (const [a, b] of edges) {
          if ((cv[a] < 0) === (cv[b] < 0)) continue;
          const t = cv[a] / (cv[a] - cv[b] || 1e-8);
          const ca = corners[a];
          const cb = corners[b];
          sx += minX + (ix + ca[0] + (cb[0] - ca[0]) * t) * dx;
          sy += minY + (iy + ca[1] + (cb[1] - ca[1]) * t) * dy;
          sz += minZ + (iz + ca[2] + (cb[2] - ca[2]) * t) * dz;
          cnt++;
        }
        if (cnt > 0) {
          cellVert[cIdx(ix, iy, iz)] = verts.length;
          verts.push({ x: sx / cnt, y: sy / cnt, z: sz / cnt });
        }
      }
    }
  }

  const tris: Array<[number, number, number]> = [];
  const emitQuad = (v0: number, v1: number, v2: number, v3: number, flip: boolean) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (flip) {
      tris.push([v0, v2, v1], [v0, v3, v2]);
    } else {
      tris.push([v0, v1, v2], [v0, v2, v3]);
    }
  };

  for (let iz = 1; iz < nz - 1; iz++) {
    for (let iy = 1; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = vals[gIdx(ix, iy, iz)] < 0;
        const b = vals[gIdx(ix + 1, iy, iz)] < 0;
        if (a !== b) {
          emitQuad(
            cellVert[cIdx(ix, iy - 1, iz - 1)],
            cellVert[cIdx(ix, iy, iz - 1)],
            cellVert[cIdx(ix, iy, iz)],
            cellVert[cIdx(ix, iy - 1, iz)],
            !a,
          );
        }
      }
    }
  }
  for (let iz = 1; iz < nz - 1; iz++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 1; ix < nx - 1; ix++) {
        const a = vals[gIdx(ix, iy, iz)] < 0;
        const b = vals[gIdx(ix, iy + 1, iz)] < 0;
        if (a !== b) {
          emitQuad(
            cellVert[cIdx(ix - 1, iy, iz - 1)],
            cellVert[cIdx(ix - 1, iy, iz)],
            cellVert[cIdx(ix, iy, iz)],
            cellVert[cIdx(ix, iy, iz - 1)],
            !a,
          );
        }
      }
    }
  }
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let iy = 1; iy < ny - 1; iy++) {
      for (let ix = 1; ix < nx - 1; ix++) {
        const a = vals[gIdx(ix, iy, iz)] < 0;
        const b = vals[gIdx(ix, iy, iz + 1)] < 0;
        if (a !== b) {
          emitQuad(
            cellVert[cIdx(ix - 1, iy - 1, iz)],
            cellVert[cIdx(ix, iy - 1, iz)],
            cellVert[cIdx(ix, iy, iz)],
            cellVert[cIdx(ix - 1, iy, iz)],
            !a,
          );
        }
      }
    }
  }

  return { verts, tris };
}

test('M3.2.1-1 (V4 3-Layer Replay Verification): Catches all 5 external review attacks with clear Layer A/B/C separation and exported Markdown fidelity', () => {
  const { vertices, triangles } = parseObjTriangles(buildBranchingBunnyObj());
  const summary = analyzeMeshForCrochet('Bunny.obj', 'obj', vertices, triangles, 12, '#D97757');
  const bunny = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 12, true, 'bottom-up', '#D97757', false)!;
  const cleanProgram = compileCrochetProgram(bunny);
  const cleanMdCn = exportPatternMarkdown(bunny, 'cn');
  const cleanMdUs = exportPatternMarkdown(bunny, 'us');

  // Baseline including exported CN & US Markdown must pass all 3 layers cleanly
  const baseline = replayAndVerifyCrochetProgram(cleanProgram, bunny, { cn: cleanMdCn, us: cleanMdUs });
  assert.equal(baseline.valid, true, `Baseline Bunny replay + Markdown must pass, got: ${baseline.errors.join(' | ')}`);
  assert.equal(baseline.selfValidity.valid, true);
  assert.equal(baseline.designConsistency.valid, true);
  assert.equal(baseline.tutorialConsistency.valid, true);
  assert.ok(baseline.bridgesVerified >= 1, 'Split chain bridge must be explicitly verified');

  // Attack 1: Deleting the last round — Layer A (shorter tube) stays self-valid, Layers B & C MUST fail!
  const droppedLast = cloneProgram(cleanProgram);
  droppedLast.rounds.pop();
  const resDrop = replayAndVerifyCrochetProgram(droppedLast, bunny, { cn: cleanMdCn, us: cleanMdUs });
  assert.equal(resDrop.valid, false, 'Attack 1: Deleting last round MUST be rejected');
  assert.equal(resDrop.selfValidity.valid, true, 'Attack 1: Truncated tube is still internally self-valid (Layer A)');
  assert.equal(resDrop.designConsistency.valid, false, 'Attack 1: Layer B MUST catch round count mismatch vs design');
  assert.equal(resDrop.tutorialConsistency.valid, false, 'Attack 1: Layer C MUST catch round count mismatch vs tutorial');

  // Attack 2: Reversing split parentStitchIndices order — MUST fail Layer A (cyclic forward order) AND Layer B (design order)!
  const reversedSplit = cloneProgram(cleanProgram);
  const splitRd = reversedSplit.rounds.find((r) => r.instructions.some((i) => i.op === 'split_branch'))!;
  const spInst = splitRd.instructions.find((i) => i.op === 'split_branch')!;
  assert.ok(spInst && spInst.op === 'split_branch');
  spInst.parentStitchIndices.reverse();
  const resRevSplit = replayAndVerifyCrochetProgram(reversedSplit, bunny);
  assert.equal(resRevSplit.valid, false, 'Attack 2: Reversing split parentStitchIndices order MUST be rejected');
  assert.equal(resRevSplit.selfValidity.valid, false, 'Attack 2: Layer A MUST reject non-cyclic-forward parentStitchIndices');
  assert.equal(resRevSplit.designConsistency.valid, false, 'Attack 2: Layer B MUST reject parent index order drift vs design');

  // Attack 3a: Mutating bridgeChains from 2 to 0 — MUST fail Layer A & Layer B
  const zeroBridge = cloneProgram(cleanProgram);
  const spZero = zeroBridge.rounds.flatMap((r) => r.instructions).find((i) => i.op === 'split_branch')!;
  if (spZero.op === 'split_branch') spZero.bridgeChains = 0;
  const resZeroBridge = replayAndVerifyCrochetProgram(zeroBridge, bunny);
  assert.equal(resZeroBridge.valid, false, 'Attack 3a: bridgeChains=0 MUST be rejected');
  assert.equal(resZeroBridge.selfValidity.valid, false, 'Attack 3a: Layer A MUST reject bridgeChains=0');
  assert.equal(resZeroBridge.designConsistency.valid, false, 'Attack 3a: Layer B MUST reject bridgeChains=0');

  // Attack 3b: Mutating bridgeChains from 2 to 99 — MUST fail Layer A & Layer B
  const hugeBridge = cloneProgram(cleanProgram);
  const spHuge = hugeBridge.rounds.flatMap((r) => r.instructions).find((i) => i.op === 'split_branch')!;
  if (spHuge.op === 'split_branch') spHuge.bridgeChains = 99;
  const resHugeBridge = replayAndVerifyCrochetProgram(hugeBridge, bunny);
  assert.equal(resHugeBridge.valid, false, 'Attack 3b: bridgeChains=99 MUST be rejected');
  assert.equal(resHugeBridge.selfValidity.valid, false, 'Attack 3b: Layer A MUST reject bridgeChains=99');
  assert.equal(resHugeBridge.designConsistency.valid, false, 'Attack 3b: Layer B MUST reject bridgeChains=99');

  // Attack 3c: Creator/consumer bridge mismatch (mutating creator only to 3 while consumer stays 2) -> Layer A catches it!
  const asymBridge = cloneProgram(cleanProgram);
  const spCreator = asymBridge.rounds.flatMap((r) => r.instructions).find((i) => i.op === 'split_branch')!;
  if (spCreator.op === 'split_branch') spCreator.bridgeChains = 3;
  const resAsymBridge = replayAndVerifyCrochetProgram(asymBridge, bunny);
  assert.equal(resAsymBridge.selfValidity.valid, false, 'Attack 3c: Layer A MUST catch bridge creator/consumer chainCount mismatch');

  // Attack 3d: Mutating BOTH split creator & consumer to 3ch (valid range, internally consistent) -> Layer A passes, Layers B & C catch drift from design/Markdown 2ch!
  const bothThreeBridge = cloneProgram(cleanProgram);
  for (const inst of bothThreeBridge.rounds.flatMap((r) => r.instructions)) {
    if (inst.op === 'split_branch') inst.bridgeChains = 3;
  }
  const resBothThree = replayAndVerifyCrochetProgram(bothThreeBridge, bunny, { cn: cleanMdCn, us: cleanMdUs });
  assert.equal(resBothThree.selfValidity.valid, true, 'Attack 3d: Synchronized 3ch bridge is internally self-valid in Layer A');
  assert.equal(resBothThree.designConsistency.valid, false, 'Attack 3d: Layer B MUST catch 3ch vs design 2ch');
  assert.equal(resBothThree.tutorialConsistency.valid, false, 'Attack 3d: Layer C MUST catch 3ch vs exported Markdown 2ch');

  // Attack 4: Mutating first stitch yarn color in program -> Layer A passes, Layer B MUST reject!
  const badColor = cloneProgram(cleanProgram);
  const seedInst = badColor.rounds[0].instructions[0];
  assert.ok(seedInst.op === 'magic_ring');
  seedInst.stitches[0].color = '#112233';
  const resBadColor = replayAndVerifyCrochetProgram(badColor, bunny);
  assert.equal(resBadColor.valid, false, 'Attack 4: Mutating first stitch yarn color MUST be rejected');
  assert.equal(resBadColor.selfValidity.valid, true, 'Attack 4: Valid hex yarn color stays self-valid in Layer A');
  assert.equal(resBadColor.designConsistency.valid, false, 'Attack 4: Layer B MUST catch stitch color drift vs design');

  // Attack 5a: Replacing CN 6X with 6F in pattern round text -> Layer C MUST reject!
  const fakeCnF = {
    ...bunny,
    rounds: bunny.rounds.map((rd, idx) =>
      idx === 0 ? { ...rd, cnText: rd.cnText.replace(/6X/, '6F') } : rd,
    ),
  };
  const resBadCnOp = replayAndVerifyCrochetProgram(cleanProgram, fakeCnF);
  assert.equal(resBadCnOp.valid, false, 'Attack 5a: Mutating CN 6X -> 6F MUST be rejected');
  assert.equal(resBadCnOp.tutorialConsistency.valid, false, 'Attack 5a: Layer C MUST catch CN 6X -> 6F');

  // Attack 5b: Replacing US 6 sc with 6 dc in pattern round text -> Layer C MUST reject!
  const fakeUsDc = {
    ...bunny,
    rounds: bunny.rounds.map((rd, idx) =>
      idx === 0 ? { ...rd, usText: rd.usText.replace(/6 sc/, '6 dc') } : rd,
    ),
  };
  const resBadUsOp = replayAndVerifyCrochetProgram(cleanProgram, fakeUsDc);
  assert.equal(resBadUsOp.valid, false, 'Attack 5b: Mutating US 6 sc -> 6 dc MUST be rejected');
  assert.equal(resBadUsOp.tutorialConsistency.valid, false, 'Attack 5b: Layer C MUST catch US 6 sc -> 6 dc');

  // Attack 5c: Tampering directly with exported CN/US Markdown documents (stitch type & dropped line)
  const brokenMdCn = cleanMdCn.replace(/6X/, '6F');
  const resBrokenMdCn = replayAndVerifyCrochetProgram(cleanProgram, bunny, { cn: brokenMdCn, us: cleanMdUs });
  assert.equal(resBrokenMdCn.tutorialConsistency.valid, false, 'Attack 5c: Layer C MUST catch tampered CN Markdown (6X -> 6F)');

  const brokenMdUs = cleanMdUs.replace(/6 sc/, '6 dc');
  const resBrokenMdUs = replayAndVerifyCrochetProgram(cleanProgram, bunny, { cn: cleanMdCn, us: brokenMdUs });
  assert.equal(resBrokenMdUs.tutorialConsistency.valid, false, 'Attack 5d: Layer C MUST catch tampered US Markdown (6 sc -> 6 dc)');

  // Also verify Bear (both merge + split bridges) passes full 3-layer + exported Markdown verification
  const bearRaw = parseObjTriangles(buildStandingBearObj());
  const bearSum = analyzeMeshForCrochet('StandingBear.obj', 'obj', bearRaw.vertices, bearRaw.triangles, 16, '#B87B4B');
  const bear = compileMeshGeodesicReeb(bearSum, YARN_GAUGES[1], 16, true, 'bottom-up', '#B87B4B', false)!;
  const bearProg = compileCrochetProgram(bear);
  const bearCheck = replayAndVerifyCrochetProgram(bearProg, bear, {
    cn: exportPatternMarkdown(bear, 'cn'),
    us: exportPatternMarkdown(bear, 'us'),
  });
  assert.equal(
    bearCheck.valid,
    true,
    `Standing Bear (merge + split) full 3-layer + Markdown verification must pass: ${bearCheck.errors.join(' | ')}`,
  );
  assert.ok(bearCheck.bridgesVerified >= 2, 'Standing Bear must verify both merge and split chain bridges');
});

test('M3.2.1-2 (Geometry Mesh-Density Invariance): Open-top flat-bottom cylinder closes cleanly top-down across sparse/dense walls and open/solid top caps', () => {
  const configs: Array<{ segs: number; layers: number; withTopCap: boolean; radiusCm: number; expectedRimRange: [number, number] }> = [
    { segs: 16, layers: 1, withTopCap: false, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 16, layers: 12, withTopCap: false, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 48, layers: 1, withTopCap: false, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 48, layers: 12, withTopCap: false, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 16, layers: 1, withTopCap: true, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 16, layers: 12, withTopCap: true, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 48, layers: 1, withTopCap: true, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 48, layers: 12, withTopCap: true, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 32, layers: 24, withTopCap: false, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 64, layers: 30, withTopCap: false, radiusCm: 3.6, expectedRimRange: [34, 46] },
    { segs: 48, layers: 12, withTopCap: false, radiusCm: 2.0, expectedRimRange: [18, 28] },
  ];

  for (const cfg of configs) {
    const label = `Cyl(${cfg.segs}x${cfg.layers}, topCap=${cfg.withTopCap}, r=${cfg.radiusCm})`;
    const { verts, tris } = buildProceduralCylinder(cfg.segs, cfg.layers, cfg.withTopCap, 12, cfg.radiusCm);
    const summary = analyzeMeshForCrochet(label, 'obj', verts, tris, 12, '#D97757');

    // Top-down: open rim -> closed flat bottom center (<= 12 sts)
    const td = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 12, true, 'top-down', '#D97757', true)!;
    assert.ok(td, `${label} top-down must compile`);
    assert.equal(td.csn.block1_metadata.foundationMode, 'open_chain', `${label} top-down must start with open_chain`);
    assert.ok(
      td.rounds[0].stitchCount >= cfg.expectedRimRange[0] && td.rounds[0].stitchCount <= cfg.expectedRimRange[1],
      `${label} top-down R1 should be in [${cfg.expectedRimRange}], got ${td.rounds[0].stitchCount}`,
    );
    assert.ok(
      td.rounds[td.rounds.length - 1].stitchCount <= 12,
      `${label} top-down final round MUST close flat bottom center (<=12 sts), got ${td.rounds[td.rounds.length - 1].stitchCount}`,
    );
    const tdMdCheck = replayAndVerifyCrochetProgram(compileCrochetProgram(td), td, {
      cn: exportPatternMarkdown(td, 'cn'),
      us: exportPatternMarkdown(td, 'us'),
    });
    assert.equal(tdMdCheck.valid, true, `${label} top-down full 3-layer + Markdown replay must pass: ${tdMdCheck.errors.join(' | ')}`);

    // Bottom-up: closed flat bottom center (6..12 sts) -> open top rim
    const bu = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 12, true, 'bottom-up', '#D97757', true)!;
    assert.ok(bu, `${label} bottom-up must compile`);
    assert.equal(bu.csn.block1_metadata.foundationMode, 'magic_ring', `${label} bottom-up must start with magic_ring`);
    assert.ok(
      bu.rounds[0].stitchCount >= 6 && bu.rounds[0].stitchCount <= 12,
      `${label} bottom-up R1 should be 6..12 sts center MR, got ${bu.rounds[0].stitchCount}`,
    );
    assert.ok(
      bu.rounds[bu.rounds.length - 1].stitchCount >= cfg.expectedRimRange[0] &&
        bu.rounds[bu.rounds.length - 1].stitchCount <= cfg.expectedRimRange[1],
      `${label} bottom-up final round MUST stay open rim in [${cfg.expectedRimRange}], got ${bu.rounds[bu.rounds.length - 1].stitchCount}`,
    );
    const buMdCheck = replayAndVerifyCrochetProgram(compileCrochetProgram(bu), bu, {
      cn: exportPatternMarkdown(bu, 'cn'),
      us: exportPatternMarkdown(bu, 'us'),
    });
    assert.equal(buMdCheck.valid, true, `${label} bottom-up full 3-layer + Markdown replay must pass: ${buMdCheck.errors.join(' | ')}`);
  }
});

test('M3.2.1-3 (Out-of-Distribution Topology): Asymmetric 3-branch model stays stable across two mesh resolutions and passes full V4 3-layer + Markdown replay', () => {
  const resolutions: Array<[number, number, number]> = [
    [24, 28, 24],
    [34, 38, 34],
  ];

  for (const res of resolutions) {
    const label = `AsymThreeBranch(${res.join('x')})`;
    const { verts, tris } = buildAsymmetricThreeBranchMesh(res);
    const summary = analyzeMeshForCrochet(label, 'obj', verts, tris, 14, '#7E9F72');
    const pattern = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 14, true, 'bottom-up', '#7E9F72', false)!;
    assert.ok(pattern, `${label} must compile`);
    assert.equal(pattern.csn.validation.valid, true, `${label} CSN must be valid`);

    const branches = pattern.csn.block2_structures.branches ?? [];
    const terminalBranches = branches.filter((b) => b.childBranchIds.length === 0);
    assert.equal(
      terminalBranches.length,
      3,
      `${label} must resolve exactly 3 terminal top branches, got ${terminalBranches.length} (total branches=${branches.length})`,
    );

    const prog = compileCrochetProgram(pattern);
    const report = replayAndVerifyCrochetProgram(prog, pattern, {
      cn: exportPatternMarkdown(pattern, 'cn'),
      us: exportPatternMarkdown(pattern, 'us'),
    });
    assert.equal(
      report.valid,
      true,
      `${label} full 3-layer + Markdown replay must pass, got: ${report.errors.join(' | ')}`,
    );
    assert.ok(report.splitChecksPassed >= 2, `${label} must verify multi-branch splits`);
  }
});
