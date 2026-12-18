import type {
  CrochetPatternResult,
  PBDPhysicsMode,
  PBDPhysicsOptions,
  PBDSimulationResult,
  StitchHeightOp,
} from './types';

export function heightOpFactor(op: StitchHeightOp): number {
  if (op === 'slst') return 0.48;
  if (op === 'ch') return 0.72;
  if (op === 'hdc') return 1.28;
  if (op === 'dc') return 1.62;
  if (op === 'tr') return 2.08;
  return 1.0;
}

interface XPBDConstraint {
  i: number;
  j: number;
  restLen: number;
  /** XPBD compliance alpha (>= 0; smaller = stiffer) */
  compliance: number;
  /** Max relaxation weight (0..1) for stability */
  stiffness: number;
  /** Only measure fabric tension strain on real structural yarn edges (course + wale) */
  isStructural: boolean;
}

/**
 * M4.0 Clean-Room CrochetPARADE-Grade XPBD Physics Engine:
 *
 * Upgraded from simple target-tethered springs to a full physical yarn relaxation solver:
 *  1. XPBD Compliance-Weighted Distance Constraints along Course edges, Wale edges (slst/sc/hdc/dc/tr/ch),
 *     and Stitch-Mesh face diagonals.
 *  2. 2-Hop Bending Stiffness Constraints (grandparent <-> child along Wales and k-1 <-> k+1 along Courses)
 *     giving authentic yarn thickness and smooth out-of-plane buckling instead of sharp crease collapse.
 *  3. O(N) 3D Spatial-Hash Stitch-Stitch Self-Collision Repulsion preventing yarn interpenetration in
 *     hyperbolic ruffles, tight shells, and closed amigurumi.
 *  4. Closed-Volume Internal Fiberfill Pressure (in 'free' mode for closed topologies) so pure-text
 *     amigurumi patterns inflate naturally into 3D shapes with ZERO target-mesh tethering!
 *  5. Two explicit operating modes:
 *     - 'free': Zero pull toward target positions (CrochetPARADE true topology-to-3D emergence).
 *     - 'tethered': Gentle fiberfill/target core guidance for 3D-mesh-compiled deviation measurement.
 */
export function relaxCrochetPatternPBD(
  pattern: CrochetPatternResult,
  iterations = 100,
  options: PBDPhysicsOptions = {},
): PBDSimulationResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const loops = pattern.csn.block2_structures.loops;
  const n = loops.length;

  const mode: PBDPhysicsMode =
    options.mode ??
    (pattern.csn.block1_metadata.constructionMode === 'dsl_pattern' ? 'free' : 'tethered');
  const bendingStiffness = Math.max(0, Math.min(1, options.bendingStiffness ?? 0.32));
  const enableSelfCollision = options.enableSelfCollision ?? true;
  const groundFloor = options.groundFloor ?? true;
  const isClosedTopology =
    !pattern.csn.block1_metadata.openTop &&
    pattern.rounds.length >= 4 &&
    (pattern.rounds[pattern.rounds.length - 1]?.stitchCount ?? 99) <=
      Math.max(12, Math.round((pattern.rounds[Math.floor(pattern.rounds.length / 2)]?.stitchCount ?? 12) * 0.65));

  const inflationPressure =
    options.inflationPressure ?? (mode === 'free' && isClosedTopology ? 0.42 : 0);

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
      mode,
      meanStrainPct: 0,
      maxStrainPct: 0,
      outOfPlaneAmplitudeMm: 0,
      collisionResolvedCount: 0,
      boundingBoxCm: { width: 0, depth: 0, height: 0 },
    };
  }

  const sceneScale = 2.2 / Math.max(pattern.heightCm, 1);
  const restCourse = Math.max(0.015, pattern.gauge.stitchWidthCm * sceneScale);
  const restWaleBase = Math.max(0.015, pattern.gauge.rowHeightCm * sceneScale);

  const idToIdx = new Map<number, number>();
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const pz = new Float64Array(n);
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  const tz = new Float64Array(n);
  const invMass = new Float64Array(n);

  // Track direct topological adjacency so self-collision never fights bonded neighbor stitches
  const bondedNeighbors: Array<Set<number>> = Array.from({ length: n }, () => new Set<number>());
  const markBonded = (a: number, b: number) => {
    bondedNeighbors[a].add(b);
    bondedNeighbors[b].add(a);
  };

  for (let i = 0; i < n; i++) {
    const lp = loops[i];
    idToIdx.set(lp.id, i);
    px[i] = lp.position[0];
    py[i] = lp.position[1];
    pz[i] = lp.position[2];
    tx[i] = lp.position[0];
    ty[i] = lp.position[1];
    tz[i] = lp.position[2];
    // In free mode, only lightly pin Round 1 center ring to prevent rigid-body drift while letting
    // even Round 1 adjust its own radius/shape; in tethered mode anchor Round 1 firmly.
    invMass[i] = lp.roundIndex === 0 ? (mode === 'free' ? 0.22 : 0.08) : 1.0;
  }

  // Deterministic tiny out-of-plane symmetry breaker in 'free' mode so flat hyperbolic disks can
  // spontaneously buckle into smooth 3D waves instead of getting trapped in a 2D saddle equilibrium.
  if (mode === 'free') {
    for (let i = 0; i < n; i++) {
      const lp = loops[i];
      if (lp.roundIndex === 0) continue;
      const hash = Math.sin((lp.id + 1) * 12.9898 + (lp.roundIndex + 1) * 78.233) * 43758.5453;
      const frac = hash - Math.floor(hash) - 0.5;
      py[i] += frac * restCourse * 0.09;
    }
  }

  const constraints: XPBDConstraint[] = [];
  const addedEdgeKeys = new Set<string>();
  const addConstraint = (
    i: number,
    j: number,
    restLen: number,
    stiffness: number,
    compliance: number,
    isStructural: boolean,
  ) => {
    if (i === j || i < 0 || j < 0 || i >= n || j >= n) return;
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    const key = `${a}_${b}`;
    if (addedEdgeKeys.has(key)) return;
    addedEdgeKeys.add(key);
    constraints.push({ i: a, j: b, restLen, stiffness, compliance, isStructural });
  };

  // 1. Course springs along each closed round
  const courseNext = new Int32Array(n).fill(-1);
  const coursePrev = new Int32Array(n).fill(-1);

  for (const rd of pattern.rounds) {
    const m = rd.stitches.length;
    if (m < 2) continue;
    for (let k = 0; k < m; k++) {
      const stA = rd.stitches[k];
      const stB = rd.stitches[(k + 1) % m];
      const a = idToIdx.get(stA.id);
      const b = idToIdx.get(stB.id);
      if (a === undefined || b === undefined || a === b) continue;
      courseNext[a] = b;
      coursePrev[b] = a;
      markBonded(a, b);
      // Chain stitches (ch) have slightly wider horizontal span to bridge skipped stitches
      const chainMul = stA.heightOp === 'ch' || stB.heightOp === 'ch' ? 1.06 : 1.0;
      addConstraint(a, b, restCourse * chainMul, 0.78, 0.0004, true);
    }
  }

  // 2. Wale springs from explicit CSN loopEdges (parent -> child)
  const parentIndices: number[][] = Array.from({ length: n }, () => []);
  const childIndices: number[][] = Array.from({ length: n }, () => []);

  for (const edge of pattern.csn.block2_structures.loopEdges) {
    const a = idToIdx.get(edge.parentId);
    const b = idToIdx.get(edge.childId);
    if (a === undefined || b === undefined || a === b) continue;
    parentIndices[b].push(a);
    childIndices[a].push(b);
    markBonded(a, b);

    const child = loops[b];
    const hMul = heightOpFactor(child.heightOp);
    // Increase / shell fan / decrease diagonal legs are geometrically slightly longer (~1.08x)
    const isDiagonal =
      edge.kind === 'inc' ||
      edge.kind === 'dec' ||
      child.parentIds.length > 1 ||
      (loops[a]?.childIds.length ?? 0) > 1;
    const kindMul = isDiagonal ? 1.08 : 1.0;
    // Front/Back post stitches wrap deeper around the post below (~0.88x); deep spikes span multiple rounds
    const postMul = child.anchor === 'FP' || child.anchor === 'BP' ? 0.88 : 1.0;
    const spikeMul = child.spikeDepth && child.spikeDepth >= 2 ? child.spikeDepth * 0.92 : 1.0;
    addConstraint(a, b, restWaleBase * hMul * kindMul * postMul * spikeMul, 0.82, 0.0003, true);
  }

  // 3. Cross-diagonal shear springs on Stitch-Mesh faces (prevents skewed diamond collapse)
  const diagRestBase = Math.hypot(restCourse, restWaleBase);
  for (const face of pattern.csn.block2_structures.faces) {
    if (face.loopIds.length >= 4) {
      const a = idToIdx.get(face.loopIds[0]);
      const c = idToIdx.get(face.loopIds[2]);
      if (a !== undefined && c !== undefined && a !== c) {
        markBonded(a, c);
        const hMul = 0.5 * (heightOpFactor(loops[a].heightOp) + heightOpFactor(loops[c].heightOp));
        const diagRest = Math.hypot(restCourse, restWaleBase * hMul);
        addConstraint(a, c, diagRest || diagRestBase, 0.26, 0.003, false);
      }
      if (face.loopIds.length >= 4) {
        const b = idToIdx.get(face.loopIds[1]);
        const d = idToIdx.get(face.loopIds[3]);
        if (b !== undefined && d !== undefined && b !== d) {
          markBonded(b, d);
          const hMul = 0.5 * (heightOpFactor(loops[b].heightOp) + heightOpFactor(loops[d].heightOp));
          const diagRest = Math.hypot(restCourse, restWaleBase * hMul);
          addConstraint(b, d, diagRest || diagRestBase, 0.2, 0.004, false);
        }
      }
    }
  }

  // 4. 2-Hop Bending Stiffness Constraints (along Courses and along Wales)
  if (bendingStiffness > 0.01) {
    const bendStiff = 0.24 * bendingStiffness;
    const bendComp = 0.008 / Math.max(0.1, bendingStiffness);

    // 4a. Course 2-hop bending (prevents sharp zig-zag crimping along a round)
    for (let i = 0; i < n; i++) {
      const prev = coursePrev[i];
      const next = courseNext[i];
      if (prev >= 0 && next >= 0 && prev !== next) {
        markBonded(prev, next);
        // Ideal 2-hop chord is slightly less than 2*restCourse to allow natural circular curvature
        addConstraint(prev, next, restCourse * 1.9, bendStiff, bendComp, false);
      }
    }

    // 4b. Wale 2-hop bending (grandparent <-> child gives cloth flexural rigidity)
    for (let i = 0; i < n; i++) {
      const parents = parentIndices[i];
      if (parents.length === 0) continue;
      const p0 = parents[0];
      const grandParents = parentIndices[p0];
      if (grandParents.length === 0) continue;
      const gp = grandParents[0];
      if (gp !== i) {
        markBonded(gp, i);
        const targetSpan =
          (heightOpFactor(loops[p0].heightOp) + heightOpFactor(loops[i].heightOp)) *
          restWaleBase *
          0.95;
        addConstraint(gp, i, targetSpan, bendStiff * 0.9, bendComp, false);
      }
    }
  }

  // 5. XPBD Gauss-Seidel Iterative Solver + Spatial-Hash Self-Collision + Closed-Volume Inflation
  const lambdas = new Float64Array(constraints.length);
  const maxStep = restCourse * 0.42;
  const fiberfillPull = mode === 'tethered' ? 0.028 : 0;
  const minCollisionDist = restCourse * 0.72;
  const minCollisionDistSq = minCollisionDist * minCollisionDist;
  const invCellSize = 1 / Math.max(minCollisionDist, 1e-4);
  let collisionResolvedCount = 0;

  // Reuse spatial hash buckets across iterations to minimize GC
  const grid = new Map<number, number[]>();
  const hashCoords = (gx: number, gy: number, gz: number) =>
    ((gx * 73856093) ^ (gy * 19349663) ^ (gz * 83492791)) | 0;

  // Precompute Round 1 centroid for rigid-body centering in 'free' mode
  let r0Count = 0;
  let r0TargetX = 0;
  let r0TargetZ = 0;
  for (let i = 0; i < n; i++) {
    if (loops[i].roundIndex === 0) {
      r0TargetX += tx[i];
      r0TargetZ += tz[i];
      r0Count++;
    }
  }
  if (r0Count > 0) {
    r0TargetX /= r0Count;
    r0TargetZ /= r0Count;
  }

  for (let iter = 0; iter < iterations; iter++) {
    lambdas.fill(0);

    // 5a. Closed-volume outward fiberfill pressure (active in free mode for closed dolls)
    if (inflationPressure > 0 && iter < iterations - 8) {
      // Compute live geometric centroid for reliable outward normal orientation
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < n; i++) {
        cx += px[i];
        cy += py[i];
        cz += pz[i];
      }
      cx /= n;
      cy /= n;
      cz /= n;

      // Gentle radial-normal pressure step damped toward convergence
      const pressureFade = 1 - iter / (iterations * 1.15);
      const pressureStep = restCourse * 0.048 * inflationPressure * Math.max(0.15, pressureFade);

      for (let i = 0; i < n; i++) {
        if (invMass[i] < 0.25) continue;
        // Local tangent along course & wale
        const cn = courseNext[i];
        const cp = coursePrev[i];
        const par = parentIndices[i][0];
        const ch = childIndices[i][0];

        let nx = px[i] - cx;
        let ny = py[i] - cy;
        let nz = pz[i] - cz;

        if (cn >= 0 && cp >= 0 && (par !== undefined || ch !== undefined)) {
          const txv = px[cn] - px[cp];
          const tyv = py[cn] - py[cp];
          const tzv = pz[cn] - pz[cp];
          const wFrom = par !== undefined ? par : i;
          const wTo = ch !== undefined ? ch : i;
          const wxv = px[wTo] - px[wFrom];
          const wyv = py[wTo] - py[wFrom];
          const wzv = pz[wTo] - pz[wFrom];
          const crx = tyv * wzv - tzv * wyv;
          const cry = tzv * wxv - txv * wzv;
          const crz = txv * wyv - tyv * wxv;
          const clen = Math.hypot(crx, cry, crz);
          if (clen > 1e-6) {
            const dotOut = crx * nx + cry * ny + crz * nz;
            const sign = dotOut >= 0 ? 1 : -1;
            nx = (crx / clen) * sign;
            ny = (cry / clen) * sign;
            nz = (crz / clen) * sign;
          }
        }

        const nlen = Math.hypot(nx, ny, nz);
        if (nlen > 1e-6) {
          px[i] += (nx / nlen) * pressureStep;
          py[i] += (ny / nlen) * pressureStep;
          pz[i] += (nz / nlen) * pressureStep;
        }
      }
    }

    // 5a-2. Front-Post (FP) / Back-Post (BP) physical 3D ribbing relief impulse
    if (iter < iterations - 4) {
      const ribFade = Math.max(0.2, 1 - iter / (iterations * 1.1));
      const ribAmp = restCourse * 0.036 * ribFade;
      for (let i = 0; i < n; i++) {
        const anc = loops[i].anchor;
        if (anc !== 'FP' && anc !== 'BP') continue;
        if (invMass[i] < 0.25) continue;
        const radX = px[i] - r0TargetX;
        const radZ = pz[i] - r0TargetZ;
        const radLen = Math.hypot(radX, radZ);
        if (radLen > 1e-5) {
          const sign = anc === 'FP' ? 1 : -0.88;
          px[i] += (radX / radLen) * ribAmp * sign;
          pz[i] += (radZ / radLen) * ribAmp * sign;
        }
      }
    }

    // 5b. XPBD Distance + Shear + Bending Constraints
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

      const C = dist - con.restLen;
      const dLambda = (-C - con.compliance * lambdas[c]) / (wSum + con.compliance);
      lambdas[c] += dLambda;

      const rawCorr = -dLambda * con.stiffness;
      const corr = Math.max(-maxStep, Math.min(maxStep, rawCorr));
      const invD = corr / dist;

      px[i] += dx * w1 * invD;
      py[i] += dy * w1 * invD;
      pz[i] += dz * w1 * invD;
      px[j] -= dx * w2 * invD;
      py[j] -= dy * w2 * invD;
      pz[j] -= dz * w2 * invD;
    }

    // 5c. Spatial-Hash Stitch-Stitch Self-Collision Avoidance (every 2nd iteration + final 4 passes)
    if (enableSelfCollision && (iter % 2 === 1 || iter >= iterations - 4)) {
      grid.clear();
      for (let i = 0; i < n; i++) {
        const gx = Math.floor(px[i] * invCellSize);
        const gy = Math.floor(py[i] * invCellSize);
        const gz = Math.floor(pz[i] * invCellSize);
        const h = hashCoords(gx, gy, gz);
        let bucket = grid.get(h);
        if (!bucket) {
          bucket = [];
          grid.set(h, bucket);
        }
        bucket.push(i);
      }

      for (let i = 0; i < n; i++) {
        const gx = Math.floor(px[i] * invCellSize);
        const gy = Math.floor(py[i] * invCellSize);
        const gz = Math.floor(pz[i] * invCellSize);
        const bonded = bondedNeighbors[i];

        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            for (let oz = -1; oz <= 1; oz++) {
              const bucket = grid.get(hashCoords(gx + ox, gy + oy, gz + oz));
              if (!bucket) continue;
              for (let bi = 0; bi < bucket.length; bi++) {
                const j = bucket[bi];
                if (j <= i || bonded.has(j)) continue;
                const dx = px[j] - px[i];
                const dy = py[j] - py[i];
                const dz = pz[j] - pz[i];
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 >= minCollisionDistSq || d2 < 1e-10) continue;

                const dist = Math.sqrt(d2);
                const push = Math.min(maxStep * 0.45, (minCollisionDist - dist) * 0.42);
                const w1 = invMass[i];
                const w2 = invMass[j];
                const wSum = w1 + w2;
                if (wSum <= 1e-8) continue;

                const invD = push / dist;
                px[i] -= dx * (w1 / wSum) * invD;
                py[i] -= dy * (w1 / wSum) * invD;
                pz[i] -= dz * (w1 / wSum) * invD;
                px[j] += dx * (w2 / wSum) * invD;
                py[j] += dy * (w2 / wSum) * invD;
                pz[j] += dz * (w2 / wSum) * invD;
                collisionResolvedCount++;
              }
            }
          }
        }
      }
    }

    // 5d. Mode-specific boundary conditions
    if (mode === 'tethered') {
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
        if (groundFloor && py[i] < 0.02) py[i] = 0.02;
      }
    } else {
      // Free mode: ZERO target tethering! Only remove rigid-body X/Z translation drift on Round 1
      if (r0Count > 0) {
        let curX = 0;
        let curZ = 0;
        for (let i = 0; i < n; i++) {
          if (loops[i].roundIndex === 0) {
            curX += px[i];
            curZ += pz[i];
          }
        }
        const shiftX = (curX / r0Count - r0TargetX) * 0.35;
        const shiftZ = (curZ / r0Count - r0TargetZ) * 0.35;
        for (let i = 0; i < n; i++) {
          px[i] -= shiftX;
          pz[i] -= shiftZ;
        }
      }
    }
  }

  // In 'free' mode, ground the entire piece cleanly onto y = 0.06 plinth and recenter X/Z
  if (mode === 'free') {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(px[i]) || !Number.isFinite(py[i]) || !Number.isFinite(pz[i])) {
        px[i] = tx[i];
        py[i] = ty[i];
        pz[i] = tz[i];
      }
      if (px[i] < minX) minX = px[i];
      if (px[i] > maxX) maxX = px[i];
      if (py[i] < minY) minY = py[i];
      if (pz[i] < minZ) minZ = pz[i];
      if (pz[i] > maxZ) maxZ = pz[i];
    }
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const yLift = groundFloor ? 0.06 - minY : 0;
    for (let i = 0; i < n; i++) {
      px[i] -= cx;
      py[i] += yLift;
      pz[i] -= cz;
    }
  }

  // 6. Quantify geometric error, structural edge strain %, out-of-plane amplitude, and bounding box
  const errors: number[] = [];
  let sumErr = 0;
  let maxErr = 0;
  let highDriftCount = 0;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < n; i++) {
    const lp = loops[i];
    const rx = Number.isFinite(px[i]) ? px[i] : tx[i];
    const ry = Number.isFinite(py[i]) ? py[i] : ty[i];
    const rz = Number.isFinite(pz[i]) ? pz[i] : tz[i];
    relaxedPositions.set(lp.id, [rx, ry, rz]);

    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
    if (rz < minZ) minZ = rz;
    if (rz > maxZ) maxZ = rz;

    const dScene = Math.hypot(rx - tx[i], ry - ty[i], rz - tz[i]);
    const errMm = (dScene / sceneScale) * 10;
    perStitchErrorMm.set(lp.id, errMm);
    errors.push(errMm);
    sumErr += errMm;
    if (errMm > maxErr) maxErr = errMm;
    if (errMm > 4.0) highDriftCount++;
  }

  // Structural fabric strain (% difference between relaxed edge length and ideal yarn rest length)
  let strainSum = 0;
  let maxStrain = 0;
  let structuralCount = 0;
  for (let c = 0; c < constraints.length; c++) {
    const con = constraints[c];
    if (!con.isStructural || con.restLen <= 1e-6) continue;
    const d = Math.hypot(px[con.j] - px[con.i], py[con.j] - py[con.i], pz[con.j] - pz[con.i]);
    const strainPct = (Math.abs(d - con.restLen) / con.restLen) * 100;
    strainSum += strainPct;
    if (strainPct > maxStrain) maxStrain = strainPct;
    structuralCount++;
  }

  // Out-of-plane vertical amplitude on the outermost round (key metric for hyperbolic ruffling!)
  const lastRound = pattern.rounds[pattern.rounds.length - 1];
  let outOfPlaneAmplitudeMm = 0;
  if (lastRound && lastRound.stitches.length >= 4) {
    let rMinY = Infinity;
    let rMaxY = -Infinity;
    for (const st of lastRound.stitches) {
      const idx = idToIdx.get(st.id);
      if (idx === undefined) continue;
      if (py[idx] < rMinY) rMinY = py[idx];
      if (py[idx] > rMaxY) rMaxY = py[idx];
    }
    if (Number.isFinite(rMinY) && Number.isFinite(rMaxY)) {
      outOfPlaneAmplitudeMm = ((rMaxY - rMinY) / sceneScale) * 10;
    }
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
    mode,
    meanStrainPct: structuralCount > 0 ? Number((strainSum / structuralCount).toFixed(2)) : 0,
    maxStrainPct: Number(maxStrain.toFixed(2)),
    outOfPlaneAmplitudeMm: Number(outOfPlaneAmplitudeMm.toFixed(2)),
    collisionResolvedCount,
    boundingBoxCm: {
      width: Number(((maxX - minX) / sceneScale).toFixed(1)),
      depth: Number(((maxZ - minZ) / sceneScale).toFixed(1)),
      height: Number(((maxY - minY) / sceneScale).toFixed(1)),
    },
  };
}
