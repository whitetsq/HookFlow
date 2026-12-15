import type { CrochetPatternResult, PBDSimulationResult, StitchHeightOp } from './types';

function heightOpFactor(op: StitchHeightOp): number {
  if (op === 'slst') return 0.48;
  if (op === 'hdc') return 1.28;
  if (op === 'dc') return 1.55;
  return 1.0;
}

interface DistanceConstraint {
  i: number;
  j: number;
  restLen: number;
  stiffness: number;
}

/**
 * CrochetPARADE-inspired Position-Based Dynamics (PBD) Spring-Mass Relaxation Solver.
 * Simulates physical yarn tension across Course edges, Wale edges, and Stitch-Mesh face diagonals,
 * then quantifies geometric deviation (in mm) between the relaxed crochet fabric and the target 3D shape.
 */
export function relaxCrochetPatternPBD(
  pattern: CrochetPatternResult,
  iterations = 85,
): PBDSimulationResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const loops = pattern.csn.block2_structures.loops;
  const n = loops.length;

  const relaxedPositions = new Map<number, [number, number, number]>();
  const perStitchErrorMm = new Map<number, number>();

  if (n === 0) {
    return {
      relaxedPositions,
      perStitchErrorMm,
      meanErrorMm: 0,
      maxErrorMm: 0,
      p95ErrorMm: 0,
      highDriftCount: 0,
      iterations: 0,
      solveTimeMs: 0,
    };
  }

  const sceneScale = 2.2 / Math.max(pattern.heightCm, 1);
  const restCourse = pattern.gauge.stitchWidthCm * sceneScale;
  const restWaleBase = pattern.gauge.rowHeightCm * sceneScale;

  const idToIdx = new Map<number, number>();
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const pz = new Float64Array(n);
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  const tz = new Float64Array(n);
  const invMass = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const lp = loops[i];
    idToIdx.set(lp.id, i);
    px[i] = lp.position[0];
    py[i] = lp.position[1];
    pz[i] = lp.position[2];
    tx[i] = lp.position[0];
    ty[i] = lp.position[1];
    tz[i] = lp.position[2];
    // Anchor the initial magic-ring / base-seed stitches firmly on the plinth so the whole piece never drifts
    invMass[i] = lp.roundIndex === 0 ? 0.08 : 1.0;
  }

  const constraints: DistanceConstraint[] = [];

  // 1. Course springs along each closed round
  for (const rd of pattern.rounds) {
    const m = rd.stitches.length;
    if (m < 2) continue;
    for (let k = 0; k < m; k++) {
      const a = idToIdx.get(rd.stitches[k].id);
      const b = idToIdx.get(rd.stitches[(k + 1) % m].id);
      if (a === undefined || b === undefined || a === b) continue;
      constraints.push({
        i: a,
        j: b,
        restLen: restCourse,
        stiffness: 0.62,
      });
    }
  }

  // 2. Wale springs from explicit CSN loopEdges (parent -> child)
  for (const edge of pattern.csn.block2_structures.loopEdges) {
    const a = idToIdx.get(edge.parentId);
    const b = idToIdx.get(edge.childId);
    if (a === undefined || b === undefined || a === b) continue;
    const child = loops[b];
    const hMul = heightOpFactor(child.heightOp);
    // Increase/decrease diagonal legs are slightly longer geometrically (~1.08x)
    const kindMul = edge.kind === 'inc' || edge.kind === 'dec' ? 1.08 : 1.0;
    constraints.push({
      i: a,
      j: b,
      restLen: restWaleBase * hMul * kindMul,
      stiffness: 0.72,
    });
  }

  // 3. Cross-diagonal shear springs on Stitch-Mesh faces (prevents fabric collapsing flat)
  const diagRest = Math.hypot(restCourse, restWaleBase);
  for (const face of pattern.csn.block2_structures.faces) {
    if (face.loopIds.length >= 4) {
      const a = idToIdx.get(face.loopIds[0]);
      const c = idToIdx.get(face.loopIds[2]);
      if (a !== undefined && c !== undefined && a !== c) {
        constraints.push({
          i: a,
          j: c,
          restLen: diagRest,
          stiffness: 0.18,
        });
      }
    }
  }

  // 4. Gauss-Seidel PBD Relaxation + Soft Internal Fiberfill Core Support
  // Closed amigurumi is stuffed with polyester fiberfill, resisting inward collapse while allowing
  // true topological excess (over-increase ruffling) or shortage (under-increase pinching) to show!
  const fiberfillPull = 0.045;
  const maxStep = restCourse * 0.45;

  for (let iter = 0; iter < iterations; iter++) {
    for (let c = 0; c < constraints.length; c++) {
      const con = constraints[c];
      const i = con.i;
      const j = con.j;
      const w1 = invMass[i];
      const w2 = invMass[j];
      const wSum = w1 + w2;
      if (wSum <= 1e-8) continue;

      const dx = px[j] - px[i];
      const dy = py[j] - py[i];
      const dz = pz[j] - pz[i];
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 1e-6) continue;

      const diff = (dist - con.restLen) / dist;
      const corr = Math.max(-maxStep, Math.min(maxStep, diff * con.stiffness));

      const s1 = (w1 / wSum) * corr;
      const s2 = (w2 / wSum) * corr;
      px[i] += dx * s1;
      py[i] += dy * s1;
      pz[i] += dz * s1;
      px[j] -= dx * s2;
      py[j] -= dy * s2;
      pz[j] -= dz * s2;
    }

    // Gentle stuffing / gravity-grounding constraint so yarn settles around target core without exploding
    for (let i = 0; i < n; i++) {
      if (invMass[i] < 0.5) {
        px[i] += (tx[i] - px[i]) * 0.25;
        py[i] += (ty[i] - py[i]) * 0.25;
        pz[i] += (tz[i] - pz[i]) * 0.25;
      } else {
        px[i] += (tx[i] - px[i]) * fiberfillPull;
        py[i] += (ty[i] - py[i]) * fiberfillPull;
        pz[i] += (tz[i] - pz[i]) * fiberfillPull;
      }
      if (py[i] < 0.02) py[i] = 0.02;
    }
  }

  // 5. Quantify per-stitch physical geometric error (mm)
  const errors: number[] = [];
  let sumErr = 0;
  let maxErr = 0;
  let highDriftCount = 0;

  for (let i = 0; i < n; i++) {
    const lp = loops[i];
    const rx = Number.isFinite(px[i]) ? px[i] : tx[i];
    const ry = Number.isFinite(py[i]) ? py[i] : ty[i];
    const rz = Number.isFinite(pz[i]) ? pz[i] : tz[i];
    relaxedPositions.set(lp.id, [rx, ry, rz]);

    const dScene = Math.hypot(rx - tx[i], ry - ty[i], rz - tz[i]);
    const errMm = (dScene / sceneScale) * 10;
    perStitchErrorMm.set(lp.id, errMm);
    errors.push(errMm);
    sumErr += errMm;
    if (errMm > maxErr) maxErr = errMm;
    if (errMm > 4.0) highDriftCount++;
  }

  errors.sort((a, b) => a - b);
  const p95ErrorMm = errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.95))] ?? 0;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    relaxedPositions,
    perStitchErrorMm,
    meanErrorMm: Number((sumErr / n).toFixed(2)),
    maxErrorMm: Number(maxErr.toFixed(2)),
    p95ErrorMm: Number(p95ErrorMm.toFixed(2)),
    highDriftCount,
    iterations,
    solveTimeMs: Math.max(1, Math.round(t1 - t0)),
  };
}
