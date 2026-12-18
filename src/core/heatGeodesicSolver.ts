/**
 * M4.1 Discrete Exterior Calculus (DEC) Cotangent Heat-Method Geodesic Solver
 * & AmiGo-Inspired Multi-Candidate Crochet Seed Optimizer (Clean-Room TypeScript)
 *
 * Implements the 3-step Heat Method for Geodesic Distance (Crane, Weischedel, Wardetzky, ACM TOG 2013):
 *   1. Heat Diffusion PDE:   (M + t * L_c) u = delta_seeds   (via Jacobi-PCG on sparse CSR matrix)
 *   2. Normalized Gradient:  X_T = -grad(u)_T / ||grad(u)_T||  per triangle
 *   3. Poisson Distance:     L_c phi = -div(X)                (via Dirichlet-pinned Jacobi-PCG)
 *
 * On top of the intrinsic Heat-Method field, evaluates multiple candidate crochet starting seeds
 * (Y-bottom, Y-top, PCA principal poles, and 2-pass geodesic diameter tips) against physical
 * crochetability energy (perimeter curvature limits, split/merge count, contour circularity)
 * so tilted, horizontal, or C-shaped organic 3D meshes automatically slice cleanly from tip to tip.
 */

import type {
  GeodesicSeedMode,
  GeodesicSeedOptimizationReport,
  GrowthDirection,
  SeedCandidateScore,
} from './types';
import type { Vec3, WeldedMesh } from './reebTopologySolver';

export interface CotangentOperator {
  vertexCount: number;
  meanEdgeLength: number;
  /** Lumped barycentric/Voronoi vertex areas M_ii */
  mass: Float64Array;
  /** Sparse CSR cotangent stiffness matrix L_c (symmetric positive semi-definite) */
  rowPtr: Int32Array;
  colIdx: Int32Array;
  vals: Float64Array;
  diag: Float64Array;
  /** Per-triangle geometry cache for fast gradient/divergence steps */
  triArea: Float64Array;
  triNormalX: Float64Array;
  triNormalY: Float64Array;
  triNormalZ: Float64Array;
  /** Per-triangle half-cotangents opposite local vertices (0, 1, 2) */
  triHalfCot0: Float64Array;
  triHalfCot1: Float64Array;
  triHalfCot2: Float64Array;
}

export interface HeatGeodesicResult {
  field: Float64Array;
  rawDistance: Float64Array;
  maxGeodesicNorm: number;
  heatTimeStep: number;
  pcgHeatIterations: number;
  pcgPoissonIterations: number;
}

interface SeedCandidateSpec {
  id: string;
  label: string;
  strategy: SeedCandidateScore['strategy'];
  seedVertices: number[];
  seedPosition: [number, number, number];
}

function clampCot(val: number): number {
  if (!Number.isFinite(val)) return 0.05;
  // Positive floor keeps the cotangent stiffness matrix strictly M-matrix safe on sliver triangles
  return Math.max(0.02, Math.min(25.0, val));
}

function dot3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return ax * bx + ay * by + az * bz;
}

/**
 * Build the sparse CSR Cotangent Laplacian L_c and lumped mass matrix M for a welded triangle mesh.
 */
export function buildCotangentLaplacian(mesh: WeldedMesh): CotangentOperator {
  const n = mesh.verts.length;
  const fCount = mesh.tris.length;
  const mass = new Float64Array(n);
  const triArea = new Float64Array(fCount);
  const triNormalX = new Float64Array(fCount);
  const triNormalY = new Float64Array(fCount);
  const triNormalZ = new Float64Array(fCount);
  const triHalfCot0 = new Float64Array(fCount);
  const triHalfCot1 = new Float64Array(fCount);
  const triHalfCot2 = new Float64Array(fCount);

  // Sparse off-diagonal accumulator per row
  const rowMaps: Array<Map<number, number>> = Array.from({ length: n }, () => new Map());
  const diag = new Float64Array(n);

  let edgeLenSum = 0;
  let edgeCount = 0;

  const addWeight = (u: number, v: number, w: number) => {
    diag[u] += w;
    diag[v] += w;
    rowMaps[u].set(v, (rowMaps[u].get(v) ?? 0) - w);
    rowMaps[v].set(u, (rowMaps[v].get(u) ?? 0) - w);
  };

  for (let t = 0; t < fCount; t++) {
    const [i0, i1, i2] = mesh.tris[t];
    const p0 = mesh.verts[i0];
    const p1 = mesh.verts[i1];
    const p2 = mesh.verts[i2];

    const e01x = p1.x - p0.x;
    const e01y = p1.y - p0.y;
    const e01z = p1.z - p0.z;
    const e02x = p2.x - p0.x;
    const e02y = p2.y - p0.y;
    const e02z = p2.z - p0.z;
    const e12x = p2.x - p1.x;
    const e12y = p2.y - p1.y;
    const e12z = p2.z - p1.z;

    const l01 = Math.hypot(e01x, e01y, e01z);
    const l02 = Math.hypot(e02x, e02y, e02z);
    const l12 = Math.hypot(e12x, e12y, e12z);
    edgeLenSum += l01 + l02 + l12;
    edgeCount += 3;

    const cx = e01y * e02z - e01z * e02y;
    const cy = e01z * e02x - e01x * e02z;
    const cz = e01x * e02y - e01y * e02x;
    const doubleArea = Math.hypot(cx, cy, cz);
    const area = Math.max(doubleArea * 0.5, 1e-12);
    triArea[t] = area;

    if (doubleArea > 1e-12) {
      triNormalX[t] = cx / doubleArea;
      triNormalY[t] = cy / doubleArea;
      triNormalZ[t] = cz / doubleArea;
    }

    const thirdArea = area / 3;
    mass[i0] += thirdArea;
    mass[i1] += thirdArea;
    mass[i2] += thirdArea;

    // Angle at vertex 0 (between e01 and e02), opposite edge (1, 2)
    const dot0 = dot3(e01x, e01y, e01z, e02x, e02y, e02z);
    // Angle at vertex 1 (between -e01 and e12), opposite edge (0, 2)
    const dot1 = dot3(-e01x, -e01y, -e01z, e12x, e12y, e12z);
    // Angle at vertex 2 (between -e02 and -e12), opposite edge (0, 1)
    const dot2 = dot3(-e02x, -e02y, -e02z, -e12x, -e12y, -e12z);

    const denom = Math.max(doubleArea, 1e-10);
    const hc0 = clampCot(0.5 * (dot0 / denom));
    const hc1 = clampCot(0.5 * (dot1 / denom));
    const hc2 = clampCot(0.5 * (dot2 / denom));

    triHalfCot0[t] = hc0;
    triHalfCot1[t] = hc1;
    triHalfCot2[t] = hc2;

    addWeight(i1, i2, hc0);
    addWeight(i0, i2, hc1);
    addWeight(i0, i1, hc2);
  }

  // Floor vertex masses for isolated/degenerate vertices
  let totalArea = 0;
  for (let i = 0; i < n; i++) totalArea += mass[i];
  const minMass = Math.max(1e-9, (totalArea / Math.max(1, n)) * 1e-4);
  for (let i = 0; i < n; i++) {
    if (mass[i] < minMass) mass[i] = minMass;
  }

  // Convert to CSR (including diagonal entries)
  let nnz = 0;
  for (let i = 0; i < n; i++) nnz += rowMaps[i].size + 1;

  const rowPtr = new Int32Array(n + 1);
  const colIdx = new Int32Array(nnz);
  const vals = new Float64Array(nnz);

  let cursor = 0;
  for (let i = 0; i < n; i++) {
    rowPtr[i] = cursor;
    // Diagonal entry first
    colIdx[cursor] = i;
    vals[cursor] = diag[i];
    cursor++;
    for (const [col, val] of rowMaps[i].entries()) {
      colIdx[cursor] = col;
      vals[cursor] = val;
      cursor++;
    }
  }
  rowPtr[n] = cursor;

  const meanEdgeLength = edgeCount > 0 ? edgeLenSum / edgeCount : 0.05;

  return {
    vertexCount: n,
    meanEdgeLength,
    mass,
    rowPtr,
    colIdx,
    vals,
    diag,
    triArea,
    triNormalX,
    triNormalY,
    triNormalZ,
    triHalfCot0,
    triHalfCot1,
    triHalfCot2,
  };
}

/**
 * Jacobi-Preconditioned Conjugate Gradient solver for SPD systems of the form:
 *   (alpha * M + beta * L_c + diagPenalty) x = b
 * Zero heap allocation inside the inner CG loop.
 */
function solveSparseSPD(
  op: CotangentOperator,
  alphaMass: number,
  betaLap: number,
  extraDiag: Float64Array | null,
  b: Float64Array,
  maxIters: number,
  tol = 1e-6,
): { x: Float64Array; iterations: number } {
  const n = op.vertexCount;
  const { rowPtr, colIdx, vals, mass, diag } = op;

  const x = new Float64Array(n);
  const r = new Float64Array(n);
  const z = new Float64Array(n);
  const p = new Float64Array(n);
  const Ap = new Float64Array(n);
  const invD = new Float64Array(n);

  let bNormSq = 0;
  for (let i = 0; i < n; i++) {
    const d = alphaMass * mass[i] + betaLap * diag[i] + (extraDiag ? extraDiag[i] : 0);
    invD[i] = d > 1e-14 ? 1.0 / d : 1.0;
    r[i] = b[i];
    z[i] = r[i] * invD[i];
    p[i] = z[i];
    bNormSq += b[i] * b[i];
  }

  if (bNormSq < 1e-24) {
    return { x, iterations: 0 };
  }

  const tolSq = tol * tol * bNormSq;
  let rz = 0;
  for (let i = 0; i < n; i++) rz += r[i] * z[i];

  let iter = 0;
  for (; iter < maxIters; iter++) {
    let pAp = 0;
    for (let i = 0; i < n; i++) {
      const start = rowPtr[i];
      const end = rowPtr[i + 1];
      // Diagonal term is always stored at rowPtr[i]
      let acc =
        (alphaMass * mass[i] + betaLap * vals[start] + (extraDiag ? extraDiag[i] : 0)) * p[i];
      for (let k = start + 1; k < end; k++) {
        acc += betaLap * vals[k] * p[colIdx[k]];
      }
      Ap[i] = acc;
      pAp += p[i] * acc;
    }

    if (pAp <= 1e-24 || !Number.isFinite(pAp)) break;
    const step = rz / pAp;

    let rNormSq = 0;
    for (let i = 0; i < n; i++) {
      x[i] += step * p[i];
      r[i] -= step * Ap[i];
      rNormSq += r[i] * r[i];
    }

    if (rNormSq <= tolSq) {
      iter++;
      break;
    }

    let rzNew = 0;
    for (let i = 0; i < n; i++) {
      z[i] = r[i] * invD[i];
      rzNew += r[i] * z[i];
    }
    if (Math.abs(rz) < 1e-24) break;
    const beta = rzNew / rz;
    for (let i = 0; i < n; i++) {
      p[i] = z[i] + beta * p[i];
    }
    rz = rzNew;
  }

  return { x, iterations: iter };
}

/**
 * Full 3-Step Crane et al. Heat Method for Geodesics on a welded triangle mesh.
 */
export function solveHeatGeodesicField(
  mesh: WeldedMesh,
  seedVertices: number[],
  prebuilt?: CotangentOperator,
  timeScale = 1.6,
): HeatGeodesicResult {
  const op = prebuilt ?? buildCotangentLaplacian(mesh);
  const n = op.vertexCount;
  const fCount = mesh.tris.length;
  const h = Math.max(op.meanEdgeLength, 1e-4);
  const t = timeScale * h * h;

  const validSeeds = seedVertices.filter((v) => v >= 0 && v < n);
  if (validSeeds.length === 0 && n > 0) validSeeds.push(0);

  // Step 1: Solve (M + t * L_c) u = delta_seeds
  const rhsHeat = new Float64Array(n);
  const seedWeight = 1.0 / Math.max(1, validSeeds.length);
  for (const s of validSeeds) rhsHeat[s] = seedWeight;

  const heatSolve = solveSparseSPD(op, 1.0, t, null, rhsHeat, 220, 1e-6);
  const u = heatSolve.x;

  // Step 2 & 3: Compute normalized gradient X_T = -grad(u)_T / ||grad(u)_T||
  // and accumulate integrated divergence div_i into Poisson RHS (-div_i because L_c = -Delta)
  const rhsPoisson = new Float64Array(n);
  for (let triIdx = 0; triIdx < fCount; triIdx++) {
    const area = op.triArea[triIdx];
    if (area <= 1e-12) continue;

    const [i0, i1, i2] = mesh.tris[triIdx];
    const p0 = mesh.verts[i0];
    const p1 = mesh.verts[i1];
    const p2 = mesh.verts[i2];

    const nx = op.triNormalX[triIdx];
    const ny = op.triNormalY[triIdx];
    const nz = op.triNormalZ[triIdx];

    // Opposite edge vectors oriented CCW around triangle normal:
    // e0 = p2 - p1 (opposite v0), e1 = p0 - p2 (opposite v1), e2 = p1 - p0 (opposite v2)
    const e0x = p2.x - p1.x;
    const e0y = p2.y - p1.y;
    const e0z = p2.z - p1.z;

    const e1x = p0.x - p2.x;
    const e1y = p0.y - p2.y;
    const e1z = p0.z - p2.z;

    const e2x = p1.x - p0.x;
    const e2y = p1.y - p0.y;
    const e2z = p1.z - p0.z;

    // N x e_m rotated 90 deg in tangent plane
    const r0x = ny * e0z - nz * e0y;
    const r0y = nz * e0x - nx * e0z;
    const r0z = nx * e0y - ny * e0x;

    const r1x = ny * e1z - nz * e1y;
    const r1y = nz * e1x - nx * e1z;
    const r1z = nx * e1y - ny * e1x;

    const r2x = ny * e2z - nz * e2y;
    const r2y = nz * e2x - nx * e2z;
    const r2z = nx * e2y - ny * e2x;

    const u0 = u[i0];
    const u1 = u[i1];
    const u2 = u[i2];

    const gx = u0 * r0x + u1 * r1x + u2 * r2x;
    const gy = u0 * r0y + u1 * r1y + u2 * r2y;
    const gz = u0 * r0z + u1 * r1z + u2 * r2z;
    const gLen = Math.hypot(gx, gy, gz);
    if (gLen < 1e-14) continue;

    // Outward unit geodesic direction X = -grad(u) / ||grad(u)||
    const Xx = -gx / gLen;
    const Xy = -gy / gLen;
    const Xz = -gz / gLen;

    const hc0 = op.triHalfCot0[triIdx]; // 0.5*cot(angle at v0), opposite edge (1,2)
    const hc1 = op.triHalfCot1[triIdx]; // 0.5*cot(angle at v1), opposite edge (0,2)
    const hc2 = op.triHalfCot2[triIdx]; // 0.5*cot(angle at v2), opposite edge (0,1)

    // Outgoing edge dot products for each vertex:
    // At v0: e01 = p1-p0 = e2 (opp v2 -> hc2), e02 = p2-p0 = -e1 (opp v1 -> hc1)
    const d01 = dot3(e2x, e2y, e2z, Xx, Xy, Xz);
    const d02 = dot3(-e1x, -e1y, -e1z, Xx, Xy, Xz);
    // At v1: e12 = p2-p1 = e0 (opp v0 -> hc0), e10 = p0-p1 = -e2 (opp v2 -> hc2)
    const d12 = dot3(e0x, e0y, e0z, Xx, Xy, Xz);
    // At v2: e20 = p0-p2 = e1 (opp v1 -> hc1), e21 = p1-p2 = -e0 (opp v0 -> hc0)

    const div0 = hc2 * d01 + hc1 * d02;
    const div1 = hc0 * d12 - hc2 * d01;
    const div2 = -hc1 * d02 - hc0 * d12;

    // L_c phi = -div(X)
    rhsPoisson[i0] -= div0;
    rhsPoisson[i1] -= div1;
    rhsPoisson[i2] -= div2;
  }

  // Pin seed vertices to phi = 0 via strong Dirichlet penalty + tiny global mass regularization
  // (keeps disconnected components finite and guarantees strictly SPD Poisson matrix)
  const extraDiag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    extraDiag[i] = 1e-7 * op.mass[i];
  }
  const pinPenalty = Math.max(1e4, op.diag[validSeeds[0]] * 1e5);
  for (const s of validSeeds) {
    extraDiag[s] += pinPenalty;
    rhsPoisson[s] = 0;
  }

  const poissonSolve = solveSparseSPD(op, 0.0, 1.0, extraDiag, rhsPoisson, 320, 1e-6);
  const rawDistance = poissonSolve.x;

  let minSeedVal = Infinity;
  for (const s of validSeeds) {
    if (rawDistance[s] < minSeedVal) minSeedVal = rawDistance[s];
  }
  if (!Number.isFinite(minSeedVal)) minSeedVal = 0;

  let maxDist = 0;
  for (let i = 0; i < n; i++) {
    const shifted = Math.max(0, rawDistance[i] - minSeedVal);
    rawDistance[i] = shifted;
    if (shifted > maxDist) maxDist = shifted;
  }

  if (maxDist < 1e-5) maxDist = 1;
  const field = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    field[i] = Math.min(1, Math.max(0, rawDistance[i] / maxDist));
  }

  return {
    field,
    rawDistance,
    maxGeodesicNorm: maxDist,
    heatTimeStep: t,
    pcgHeatIterations: heatSolve.iterations,
    pcgPoissonIterations: poissonSolve.iterations,
  };
}

/**
 * Extract axis-based seed vertices matching the standard bottom-up / top-down convention
 * (each connected foot/cap component seeds at its geometric center; open rims seed along boundary).
 */
export function extractAxisSeedVertices(
  mesh: WeldedMesh,
  direction: GrowthDirection,
  openTop: boolean,
): number[] {
  const n = mesh.verts.length;
  const seedBand = 0.045;
  const bandSet = new Set<number>();
  for (let i = 0; i < n; i++) {
    const y = mesh.verts[i].y;
    const isSeed = direction === 'bottom-up' ? y <= seedBand : y >= 1 - seedBand;
    if (isSeed) bandSet.add(i);
  }

  const seeds: number[] = [];
  const seenBand = new Set<number>();
  const isOpenStartRim = openTop && direction === 'top-down';

  for (const startV of bandSet) {
    if (seenBand.has(startV)) continue;
    const comp: number[] = [];
    const stack = [startV];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (seenBand.has(cur)) continue;
      seenBand.add(cur);
      comp.push(cur);
      for (const e of mesh.adj[cur]) {
        if (bandSet.has(e.to) && !seenBand.has(e.to)) stack.push(e.to);
      }
    }

    let bdryCount = 0;
    for (const v of comp) {
      if (mesh.boundaryVerts.has(v)) bdryCount++;
    }
    const isBoundaryRing = bdryCount / Math.max(1, comp.length) >= 0.45;

    if (isOpenStartRim || isBoundaryRing || comp.length <= 4) {
      for (const v of comp) seeds.push(v);
    } else {
      let cx = 0;
      let cz = 0;
      for (const v of comp) {
        cx += mesh.verts[v].x;
        cz += mesh.verts[v].z;
      }
      cx /= comp.length;
      cz /= comp.length;

      let bestV = comp[0];
      let bestScore = Infinity;
      for (const v of comp) {
        const p = mesh.verts[v];
        const radial = Math.hypot(p.x - cx, p.z - cz);
        const yPen = direction === 'bottom-up' ? p.y : 1 - p.y;
        const score = radial + yPen * 0.35;
        if (score < bestScore) {
          bestScore = score;
          bestV = v;
        }
      }
      seeds.push(bestV);
    }
  }

  if (seeds.length === 0 && n > 0) {
    let best = 0;
    for (let i = 1; i < n; i++) {
      const better =
        direction === 'bottom-up'
          ? mesh.verts[i].y < mesh.verts[best].y
          : mesh.verts[i].y > mesh.verts[best].y;
      if (better) best = i;
    }
    seeds.push(best);
  }

  return seeds;
}

/**
 * Compute the principal (longest) eigenvector of the 3D vertex covariance matrix via power iteration.
 */
function computePrincipalAxis(verts: Vec3[]): Vec3 {
  const n = verts.length;
  if (n === 0) return { x: 0, y: 1, z: 0 };

  let mx = 0;
  let my = 0;
  let mz = 0;
  for (const v of verts) {
    mx += v.x;
    my += v.y;
    mz += v.z;
  }
  mx /= n;
  my /= n;
  mz /= n;

  let cxx = 0;
  let cxy = 0;
  let cxz = 0;
  let cyy = 0;
  let cyz = 0;
  let czz = 0;
  for (const v of verts) {
    const dx = v.x - mx;
    const dy = v.y - my;
    const dz = v.z - mz;
    cxx += dx * dx;
    cxy += dx * dy;
    cxz += dx * dz;
    cyy += dy * dy;
    cyz += dy * dz;
    czz += dz * dz;
  }

  let vx = 0.73;
  let vy = 0.51;
  let vz = 0.45;
  for (let k = 0; k < 24; k++) {
    const nx = cxx * vx + cxy * vy + cxz * vz;
    const ny = cxy * vx + cyy * vy + cyz * vz;
    const nz = cxz * vx + cyz * vy + czz * vz;
    const len = Math.hypot(nx, ny, nz) || 1;
    vx = nx / len;
    vy = ny / len;
    vz = nz / len;
  }
  return { x: vx, y: vy, z: vz };
}

function meanPosition(verts: Vec3[], indices: number[]): [number, number, number] {
  if (indices.length === 0) return [0, 0, 0];
  let x = 0;
  let y = 0;
  let z = 0;
  for (const idx of indices) {
    const v = verts[idx];
    x += v.x;
    y += v.y;
    z += v.z;
  }
  return [x / indices.length, y / indices.length, z / indices.length];
}

/**
 * Lightweight contour & crochetability energy evaluator for a candidate geodesic field.
 * Extracts 22 fast marching-triangle iso-levels and measures:
 *   - Branch split/merge topology complexity (unnecessary splits across curved bellies)
 *   - Curvature energy (perimeter expansion > 1.85x or contraction < 0.54x per iso-step)
 *   - Contour circularity / compactness penalty (elongated non-circular sideways slices score poorly)
 */
function evaluateFieldCrochetability(
  mesh: WeldedMesh,
  field: Float64Array,
  maxGeodesicNorm: number,
): {
  branchCount: number;
  splitCount: number;
  mergeCount: number;
  maxCurvatureRatio: number;
  curvatureEnergy: number;
  uniformityPenalty: number;
  totalScore: number;
} {
  const LEVELS = 22;
  interface FastLoop {
    perim: number;
    cx: number;
    cy: number;
    cz: number;
    eccentricity: number;
  }

  const levelLoops: FastLoop[][] = [];

  for (let lv = 1; lv < LEVELS; lv++) {
    const iso = lv / LEVELS;
    const segs: Array<{ a: string; b: string; ax: number; ay: number; az: number; bx: number; by: number; bz: number; used: boolean }> = [];
    const adj = new Map<string, number[]>();

    const crossEdge = (u: number, v: number, fu: number, fv: number) => {
      const a = Math.min(u, v);
      const b = Math.max(u, v);
      const key = `${a}_${b}`;
      const t = Math.max(0, Math.min(1, (iso - fu) / (fv - fu || 1e-8)));
      const vu = mesh.verts[u];
      const vv = mesh.verts[v];
      return {
        key,
        x: vu.x + (vv.x - vu.x) * t,
        y: vu.y + (vv.y - vu.y) * t,
        z: vu.z + (vv.z - vu.z) * t,
      };
    };

    for (const [i0, i1, i2] of mesh.tris) {
      let f0 = field[i0];
      let f1 = field[i1];
      let f2 = field[i2];
      if (Math.abs(f0 - iso) < 1e-6) f0 = iso + 1e-6;
      if (Math.abs(f1 - iso) < 1e-6) f1 = iso + 1e-6;
      if (Math.abs(f2 - iso) < 1e-6) f2 = iso + 1e-6;

      const pts: Array<{ key: string; x: number; y: number; z: number }> = [];
      if ((f0 < iso) !== (f1 < iso)) pts.push(crossEdge(i0, i1, f0, f1));
      if ((f1 < iso) !== (f2 < iso)) pts.push(crossEdge(i1, i2, f1, f2));
      if ((f2 < iso) !== (f0 < iso)) pts.push(crossEdge(i2, i0, f2, f0));

      if (pts.length === 2) {
        const idx = segs.length;
        segs.push({
          a: pts[0].key,
          b: pts[1].key,
          ax: pts[0].x,
          ay: pts[0].y,
          az: pts[0].z,
          bx: pts[1].x,
          by: pts[1].y,
          bz: pts[1].z,
          used: false,
        });
        const la = adj.get(pts[0].key) ?? [];
        la.push(idx);
        adj.set(pts[0].key, la);
        const lb = adj.get(pts[1].key) ?? [];
        lb.push(idx);
        adj.set(pts[1].key, lb);
      }
    }

    const loops: FastLoop[] = [];
    for (let s = 0; s < segs.length; s++) {
      if (segs[s].used) continue;
      segs[s].used = true;
      const xs = [segs[s].ax, segs[s].bx];
      const ys = [segs[s].ay, segs[s].by];
      const zs = [segs[s].az, segs[s].bz];
      let endKey = segs[s].b;
      const startKey = segs[s].a;
      let guard = 0;
      while (endKey !== startKey && guard++ < segs.length + 2) {
        const cands = adj.get(endKey);
        if (!cands) break;
        let nxt = -1;
        for (const ci of cands) {
          if (!segs[ci].used) {
            nxt = ci;
            break;
          }
        }
        if (nxt === -1) break;
        const ns = segs[nxt];
        ns.used = true;
        if (ns.a === endKey) {
          xs.push(ns.bx);
          ys.push(ns.by);
          zs.push(ns.bz);
          endKey = ns.b;
        } else {
          xs.push(ns.ax);
          ys.push(ns.ay);
          zs.push(ns.az);
          endKey = ns.a;
        }
      }

      if (xs.length < 4) continue;
      let perim = 0;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < xs.length; i++) {
        cx += xs[i];
        cy += ys[i];
        cz += zs[i];
        const j = (i + 1) % xs.length;
        perim += Math.hypot(xs[j] - xs[i], ys[j] - ys[i], zs[j] - zs[i]);
      }
      if (perim < 0.08) continue;
      cx /= xs.length;
      cy /= xs.length;
      cz /= xs.length;

      // Circularity / compactness via radial spread (stdDev / meanRadius)
      let rSum = 0;
      let rSqSum = 0;
      for (let i = 0; i < xs.length; i++) {
        const r = Math.hypot(xs[i] - cx, ys[i] - cy, zs[i] - cz);
        rSum += r;
        rSqSum += r * r;
      }
      const rMean = Math.max(rSum / xs.length, 1e-4);
      const rVar = Math.max(0, rSqSum / xs.length - rMean * rMean);
      const eccentricity = Math.sqrt(rVar) / rMean;

      loops.push({ perim, cx, cy, cz, eccentricity });
    }
    if (loops.length > 0) levelLoops.push(loops);
  }

  let splitCount = 0;
  let mergeCount = 0;
  let maxCurvatureRatio = 1.0;
  let curvatureEnergy = 0;
  let eccentricitySum = 0;
  let loopTotal = 0;

  for (let k = 0; k < levelLoops.length; k++) {
    const cur = levelLoops[k];
    for (const lp of cur) {
      eccentricitySum += lp.eccentricity;
      loopTotal++;
    }
    if (k === 0) continue;
    const prev = levelLoops[k - 1];
    if (cur.length > prev.length) splitCount += cur.length - prev.length;
    if (cur.length < prev.length) mergeCount += prev.length - cur.length;

    const prevPerim = prev.reduce((s, l) => s + l.perim, 0);
    const curPerim = cur.reduce((s, l) => s + l.perim, 0);
    if (prevPerim > 0.08 && curPerim > 0.08) {
      const ratio = Math.max(curPerim / prevPerim, prevPerim / curPerim);
      if (ratio > maxCurvatureRatio) maxCurvatureRatio = ratio;
      // Physical crochet limit per iso-step (~1.55x smooth threshold)
      if (ratio > 1.45) {
        curvatureEnergy += (ratio - 1.45) * (ratio - 1.45);
      }
    }
  }

  const meanEccentricity = loopTotal > 0 ? eccentricitySum / loopTotal : 1.0;
  const branchCount = 1 + splitCount + mergeCount;
  // Slightly reward longer coherent geodesic span (natural tip-to-tip flow has larger maxGeodesicNorm)
  const spanBonus = Math.min(0.6, maxGeodesicNorm * 0.18);
  const uniformityPenalty = Number((meanEccentricity * 3.0).toFixed(3));
  const totalScore = Number(
    Math.max(
      0,
      curvatureEnergy * 2.4 +
        splitCount * 1.65 +
        mergeCount * 1.25 +
        uniformityPenalty * 1.8 -
        spanBonus,
    ).toFixed(3),
  );

  return {
    branchCount,
    splitCount,
    mergeCount,
    maxCurvatureRatio: Number(maxCurvatureRatio.toFixed(2)),
    curvatureEnergy: Number(curvatureEnergy.toFixed(3)),
    uniformityPenalty,
    totalScore,
  };
}

/**
 * AmiGo-Grade Heat Method Geodesic Solver + Multi-Candidate Seed Optimizer.
 * When `seedMode === 'axis_direction'`, uses the requested direction seed with Cotangent Heat Method.
 * When `seedMode === 'amigo_auto'`, evaluates bottom-axis, top-axis, PCA principal poles, and
 * 2-pass geodesic diameter tips, selecting the seed with minimal crochetability energy.
 */
export function solveHeatGeodesicWithSeedOptimization(
  mesh: WeldedMesh,
  direction: GrowthDirection,
  openTop: boolean,
  seedMode: GeodesicSeedMode = 'amigo_auto',
): {
  field: Float64Array;
  maxGeodesicNorm: number;
  report: GeodesicSeedOptimizationReport;
} {
  const t0 = performance.now();
  const op = buildCotangentLaplacian(mesh);
  const n = mesh.verts.length;

  // Build candidate list
  const candidateSpecs: SeedCandidateSpec[] = [];
  const addCandidate = (spec: SeedCandidateSpec) => {
    if (spec.seedVertices.length === 0) return;
    // Deduplicate spatially close single-vertex candidates
    const [x, y, z] = spec.seedPosition;
    const isDup = candidateSpecs.some((existing) => {
      if (existing.seedVertices.length > 3 || spec.seedVertices.length > 3) return false;
      const [ex, ey, ez] = existing.seedPosition;
      return Math.hypot(x - ex, y - ey, z - ez) < 0.09;
    });
    if (!isDup) candidateSpecs.push(spec);
  };

  const primaryAxisSeeds = extractAxisSeedVertices(mesh, direction, openTop);
  addCandidate({
    id: direction === 'bottom-up' ? 'bottom_axis' : 'top_axis',
    label: direction === 'bottom-up' ? '底部中心起针 (Y-min)' : '顶部中心起针 (Y-max)',
    strategy: direction === 'bottom-up' ? 'bottom_axis' : 'top_axis',
    seedVertices: primaryAxisSeeds,
    seedPosition: meanPosition(mesh.verts, primaryAxisSeeds),
  });

  if (seedMode === 'amigo_auto' && n >= 16) {
    // Opposite Y axis
    const oppDir: GrowthDirection = direction === 'bottom-up' ? 'top-down' : 'bottom-up';
    const oppAxisSeeds = extractAxisSeedVertices(mesh, oppDir, openTop);
    addCandidate({
      id: oppDir === 'bottom-up' ? 'bottom_axis' : 'top_axis',
      label: oppDir === 'bottom-up' ? '底部中心起针 (Y-min)' : '顶部中心起针 (Y-max)',
      strategy: oppDir === 'bottom-up' ? 'bottom_axis' : 'top_axis',
      seedVertices: oppAxisSeeds,
      seedPosition: meanPosition(mesh.verts, oppAxisSeeds),
    });

    // PCA principal axis poles (finds longitudinal tips of tilted or horizontal models)
    const axis = computePrincipalAxis(mesh.verts);
    let minProj = Infinity;
    let maxProj = -Infinity;
    let minV = 0;
    let maxV = 0;
    for (let i = 0; i < n; i++) {
      const v = mesh.verts[i];
      const proj = v.x * axis.x + v.y * axis.y + v.z * axis.z;
      if (proj < minProj) {
        minProj = proj;
        minV = i;
      }
      if (proj > maxProj) {
        maxProj = proj;
        maxV = i;
      }
    }
    addCandidate({
      id: 'pca_neg',
      label: '主轴极点 A (PCA-)',
      strategy: 'pca_neg',
      seedVertices: [minV],
      seedPosition: [mesh.verts[minV].x, mesh.verts[minV].y, mesh.verts[minV].z],
    });
    addCandidate({
      id: 'pca_pos',
      label: '主轴极点 B (PCA+)',
      strategy: 'pca_pos',
      seedVertices: [maxV],
      seedPosition: [mesh.verts[maxV].x, mesh.verts[maxV].y, mesh.verts[maxV].z],
    });

    // 2-Pass Geodesic Diameter Endpoints via Heat Method (discovers curled tips of C-shaped/crescent meshes!)
    const probe1 = solveHeatGeodesicField(mesh, [minV], op, 1.8);
    let tipA = 0;
    let maxD1 = -1;
    for (let i = 0; i < n; i++) {
      if (probe1.rawDistance[i] > maxD1) {
        maxD1 = probe1.rawDistance[i];
        tipA = i;
      }
    }
    const probe2 = solveHeatGeodesicField(mesh, [tipA], op, 1.8);
    let tipB = 0;
    let maxD2 = -1;
    for (let i = 0; i < n; i++) {
      if (probe2.rawDistance[i] > maxD2) {
        maxD2 = probe2.rawDistance[i];
        tipB = i;
      }
    }

    addCandidate({
      id: 'geodesic_tip_a',
      label: '测地直径端点 A (内蕴尖端)',
      strategy: 'geodesic_tip_a',
      seedVertices: [tipA],
      seedPosition: [mesh.verts[tipA].x, mesh.verts[tipA].y, mesh.verts[tipA].z],
    });
    addCandidate({
      id: 'geodesic_tip_b',
      label: '测地直径端点 B (内蕴尖端)',
      strategy: 'geodesic_tip_b',
      seedVertices: [tipB],
      seedPosition: [mesh.verts[tipB].x, mesh.verts[tipB].y, mesh.verts[tipB].z],
    });
  }

  // Evaluate every candidate with Heat Method
  let bestIdx = 0;
  let bestHeat: HeatGeodesicResult | null = null;
  let bestTotalScore = Infinity;
  const candidateScores: SeedCandidateScore[] = [];

  for (let i = 0; i < candidateSpecs.length; i++) {
    const spec = candidateSpecs[i];
    const heat = solveHeatGeodesicField(mesh, spec.seedVertices, op, 1.6);
    const evalRes = evaluateFieldCrochetability(mesh, heat.field, heat.maxGeodesicNorm);

    // For open-top vessels with real open boundaries, modestly prefer the user's upright base/rim
    // unless another candidate is dramatically cleaner
    const openVesselBias =
      openTop && (spec.strategy === 'bottom_axis' || spec.strategy === 'top_axis') ? -0.45 : 0;
    const adjustedScore = Number(Math.max(0, evalRes.totalScore + openVesselBias).toFixed(3));

    candidateScores.push({
      id: spec.id,
      label: spec.label,
      strategy: spec.strategy,
      seedVertexCount: spec.seedVertices.length,
      seedPosition: [
        Number(spec.seedPosition[0].toFixed(3)),
        Number(spec.seedPosition[1].toFixed(3)),
        Number(spec.seedPosition[2].toFixed(3)),
      ],
      branchCount: evalRes.branchCount,
      splitCount: evalRes.splitCount,
      mergeCount: evalRes.mergeCount,
      maxCurvatureRatio: evalRes.maxCurvatureRatio,
      curvatureEnergy: evalRes.curvatureEnergy,
      uniformityPenalty: evalRes.uniformityPenalty,
      totalScore: adjustedScore,
      isSelected: false,
    });

    if (adjustedScore < bestTotalScore) {
      bestTotalScore = adjustedScore;
      bestIdx = i;
      bestHeat = heat;
    }
  }

  candidateScores[bestIdx].isSelected = true;
  const winner = candidateScores[bestIdx];
  const axisCandidate = candidateScores[0];
  const solveTimeMs = Number((performance.now() - t0).toFixed(1));

  const improvementNote =
    winner.id !== axisCandidate.id && axisCandidate.totalScore > 0
      ? `（较默认高度轴能量降低 ${Math.max(
          0,
          Math.round(((axisCandidate.totalScore - winner.totalScore) / axisCandidate.totalScore) * 100),
        )}%）`
      : '';

  const report: GeodesicSeedOptimizationReport = {
    solver: 'heat_geodesic',
    seedMode,
    selectedCandidateId: winner.id,
    selectedCandidateLabel: winner.label,
    candidates: candidateScores,
    heatTimeStep: Number((bestHeat?.heatTimeStep ?? 0).toExponential(2)),
    pcgHeatIterations: bestHeat?.pcgHeatIterations ?? 0,
    pcgPoissonIterations: bestHeat?.pcgPoissonIterations ?? 0,
    solveTimeMs,
    summary:
      seedMode === 'amigo_auto'
        ? `AmiGo 热传导测地寻优：评估 ${candidateScores.length} 组候选起针点，选定「${winner.label}」${improvementNote}`
        : `余切热传导测地场（Heat Method）：采用「${winner.label}」求解（PCG ${bestHeat?.pcgHeatIterations ?? 0}+${bestHeat?.pcgPoissonIterations ?? 0} 步 · ${solveTimeMs}ms）`,
  };

  return {
    field: bestHeat!.field,
    maxGeodesicNorm: bestHeat!.maxGeodesicNorm,
    report,
  };
}
