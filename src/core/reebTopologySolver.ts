import type {
  GeodesicFieldSolverMode,
  GeodesicSeedMode,
  GeodesicSeedOptimizationReport,
  GrowthDirection,
} from './types';
import { solveHeatGeodesicWithSeedOptimization } from './heatGeodesicSolver';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WeldedMesh {
  verts: Vec3[];
  normals: Vec3[];
  tris: Array<[number, number, number]>;
  adj: Array<Array<{ to: number; dist: number }>>;
  boundaryLoopCount: number;
  boundaryVerts: Set<number>;
  estimatedMeshGenus: number;
}

export interface IsoPoint {
  pos: Vec3;
  normal: Vec3;
}

export interface IsoLoop {
  id: number;
  levelIndex: number;
  isoValue: number;
  points: IsoPoint[];
  perimeterNorm: number;
  centroid: Vec3;
  meanNormal: Vec3;
  parentLoopIds: number[];
  childLoopIds: number[];
  branchId: number;
  isClosed: boolean;
}

export interface GeometricReebBranch {
  id: number;
  parentBranchIds: number[];
  childBranchIds: number[];
  loops: IsoLoop[];
  /** Cumulative centroid polyline length in normalized height units */
  arcLengthNorm: number;
  /** Cumulative surface-aligned meridional span sqrt(dc^2 + dr^2) in normalized height units */
  surfaceLengthNorm: number;
  isoStart: number;
  isoEnd: number;
  isoSpan: number;
  minPerimeterNorm: number;
  meanPerimeterNorm: number;
  maxPerimeterNorm: number;
  isHandleCycle: boolean;
  isTerminal: boolean;
  isRoot: boolean;
}

export interface GeometricReebGraph {
  welded: WeldedMesh;
  field: Float64Array;
  maxGeodesicNorm: number;
  geodesicPeakCount: number;
  highResLevelCount: number;
  prunedBubbleLoopCount: number;
  prunedStubLoopCount: number;
  branches: GeometricReebBranch[];
  splitCount: number;
  mergeCount: number;
  geodesicOptimization?: GeodesicSeedOptimizationReport;
}

export interface ReebSolveOptions {
  fieldSolver?: GeodesicFieldSolverMode;
  seedMode?: GeodesicSeedMode;
}

const HIGH_RES_ISO_LEVELS = 96;
const MIN_GEOM_PERIMETER_NORM = 0.05;

/**
 * Spatial vertex welding (merges duplicate STL/OBJ vertices within 1e-4 tolerance)
 * and builds surface adjacency, outward area-weighted normals, and Euler genus.
 */
export function weldMeshAndBuildAdjacency(
  rawVerts: Vec3[],
  rawTris: Array<[number, number, number]>,
): WeldedMesh {
  const keyMap = new Map<string, number>();
  const oldToNew = new Int32Array(rawVerts.length);
  const verts: Vec3[] = [];

  for (let i = 0; i < rawVerts.length; i++) {
    const v = rawVerts[i];
    const key = `${Math.round(v.x * 10000)}_${Math.round(v.y * 10000)}_${Math.round(v.z * 10000)}`;
    let idx = keyMap.get(key);
    if (idx === undefined) {
      idx = verts.length;
      keyMap.set(key, idx);
      verts.push({ x: v.x, y: v.y, z: v.z });
    }
    oldToNew[i] = idx;
  }

  const tris: Array<[number, number, number]> = [];
  const edgeUseCount = new Map<string, number>();
  const edgeEndpoints = new Map<string, [number, number]>();
  const adj: Array<Array<{ to: number; dist: number }>> = Array.from({ length: verts.length }, () => []);
  const normals: Vec3[] = Array.from({ length: verts.length }, () => ({ x: 0, y: 0, z: 0 }));

  const addEdge = (u: number, v: number) => {
    const a = Math.min(u, v);
    const b = Math.max(u, v);
    const k = `${a}_${b}`;
    const prevCount = edgeUseCount.get(k) ?? 0;
    edgeUseCount.set(k, prevCount + 1);
    if (prevCount > 0) return;
    edgeEndpoints.set(k, [a, b]);
    const va = verts[a];
    const vb = verts[b];
    const d = Math.hypot(vb.x - va.x, vb.y - va.y, vb.z - va.z);
    adj[a].push({ to: b, dist: d });
    adj[b].push({ to: a, dist: d });
  };

  for (const [i0, i1, i2] of rawTris) {
    const a = oldToNew[i0];
    const b = oldToNew[i1];
    const c = oldToNew[i2];
    if (a === undefined || b === undefined || c === undefined) continue;
    if (a === b || b === c || c === a) continue;
    tris.push([a, b, c]);

    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);

    const va = verts[a];
    const vb = verts[b];
    const vc = verts[c];
    const e1x = vb.x - va.x;
    const e1y = vb.y - va.y;
    const e1z = vb.z - va.z;
    const e2x = vc.x - va.x;
    const e2y = vc.y - va.y;
    const e2z = vc.z - va.z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    normals[a].x += nx;
    normals[a].y += ny;
    normals[a].z += nz;
    normals[b].x += nx;
    normals[b].y += ny;
    normals[b].z += nz;
    normals[c].x += nx;
    normals[c].y += ny;
    normals[c].z += nz;
  }

  let radialDot = 0;
  for (let i = 0; i < verts.length; i++) {
    const n = normals[i];
    const len = Math.hypot(n.x, n.y, n.z) || 1;
    n.x /= len;
    n.y /= len;
    n.z /= len;
    radialDot += verts[i].x * n.x + (verts[i].y - 0.5) * n.y + verts[i].z * n.z;
  }
  if (radialDot < 0) {
    for (const n of normals) {
      n.x = -n.x;
      n.y = -n.y;
      n.z = -n.z;
    }
  }

  // Pure topological Euler characteristic: chi = V - E + F = 2 - 2g - b
  const boundaryAdj = new Map<number, number[]>();
  for (const [k, cnt] of edgeUseCount.entries()) {
    if (cnt === 1) {
      const pair = edgeEndpoints.get(k);
      if (!pair) continue;
      const [u, v] = pair;
      const lu = boundaryAdj.get(u) ?? [];
      lu.push(v);
      boundaryAdj.set(u, lu);
      const lv = boundaryAdj.get(v) ?? [];
      lv.push(u);
      boundaryAdj.set(v, lv);
    }
  }
  const seenBoundary = new Set<number>();
  let boundaryLoopCount = 0;
  for (const startV of boundaryAdj.keys()) {
    if (seenBoundary.has(startV)) continue;
    boundaryLoopCount++;
    const stack = [startV];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (seenBoundary.has(curr)) continue;
      seenBoundary.add(curr);
      for (const nxt of boundaryAdj.get(curr) ?? []) {
        if (!seenBoundary.has(nxt)) stack.push(nxt);
      }
    }
  }
  const eulerChi = verts.length - edgeUseCount.size + tris.length;
  const estimatedMeshGenus = Math.max(0, Math.round((2 - boundaryLoopCount - eulerChi) / 2));

  return {
    verts,
    normals,
    tris,
    adj,
    boundaryLoopCount,
    boundaryVerts: seenBoundary,
    estimatedMeshGenus,
  };
}

/**
 * Pure Morse-theory peak counter on the welded geodesic field:
 * counts spatially separated interior 2-ring strict local maxima (excluding open-rim boundary loops).
 */
export function countInteriorGeodesicPeaks(mesh: WeldedMesh, field: Float64Array): number {
  const n = mesh.verts.length;
  const nearBoundary = new Set<number>(mesh.boundaryVerts);
  for (const bv of mesh.boundaryVerts) {
    for (const e of mesh.adj[bv]) nearBoundary.add(e.to);
  }

  const rawMax: number[] = [];
  for (let i = 0; i < n; i++) {
    if (field[i] < 0.35 || mesh.adj[i].length === 0 || nearBoundary.has(i)) continue;
    let isMax = true;
    const ring2 = new Set<number>();
    for (const e1 of mesh.adj[i]) {
      ring2.add(e1.to);
      for (const e2 of mesh.adj[e1.to]) {
        if (e2.to !== i) ring2.add(e2.to);
      }
    }
    for (const nb of ring2) {
      if (field[nb] > field[i] || (field[nb] === field[i] && nb < i)) {
        isMax = false;
        break;
      }
    }
    if (isMax) rawMax.push(i);
  }

  rawMax.sort((a, b) => field[b] - field[a]);
  const clustered: number[] = [];
  for (const idx of rawMax) {
    const v = mesh.verts[idx];
    const closeToExisting = clustered.some((c) => {
      const vc = mesh.verts[c];
      return Math.hypot(v.x - vc.x, v.y - vc.y, v.z - vc.z) < 0.16;
    });
    if (!closeToExisting) clustered.push(idx);
  }
  return clustered.length;
}

/**
 * Multi-source binary-heap Dijkstra geodesic field + gentle symmetric Laplacian smoothing.
 * Pins ONLY the seed boundary (field <= 0.001) — never an arbitrary single global maximum —
 * so bilateral appendages (left/right ears, legs, handles) stay strictly symmetric instead of
 * eroding unpinned tips during smoothing.
 */
export function computeGeodesicHarmonicField(
  mesh: WeldedMesh,
  direction: GrowthDirection,
  openTop = false,
): { field: Float64Array; maxGeodesicNorm: number } {
  const n = mesh.verts.length;
  const dist = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);

  const heapV: number[] = [];
  const heapD: number[] = [];
  const push = (v: number, d: number) => {
    let i = heapV.length;
    heapV.push(v);
    heapD.push(d);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapD[p] <= heapD[i]) break;
      [heapV[p], heapV[i]] = [heapV[i], heapV[p]];
      [heapD[p], heapD[i]] = [heapD[i], heapD[p]];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const v = heapV[0];
    const d = heapD[0];
    const lastV = heapV.pop()!;
    const lastD = heapD.pop()!;
    if (heapV.length > 0) {
      heapV[0] = lastV;
      heapD[0] = lastD;
      let i = 0;
      const len = heapV.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let sm = i;
        if (l < len && heapD[l] < heapD[sm]) sm = l;
        if (r < len && heapD[r] < heapD[sm]) sm = r;
        if (sm === i) break;
        [heapV[i], heapV[sm]] = [heapV[sm], heapV[i]];
        [heapD[i], heapD[sm]] = [heapD[sm], heapD[i]];
        i = sm;
      }
    }
    return [v, d];
  };

  const seedBand = 0.045;
  const bandSet = new Set<number>();
  for (let i = 0; i < n; i++) {
    const y = mesh.verts[i].y;
    const isSeed = direction === 'bottom-up' ? y <= seedBand : y >= 1 - seedBand;
    if (isSeed) bandSet.add(i);
  }

  // Partition seed band into connected components so multi-foot/multi-ear meshes seed every base
  // independently, while flat closed caps (e.g. mug base) seed at their geometric center for
  // concentric Magic Ring expansion instead of jumping straight to the outer wall rim.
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
      for (const v of comp) {
        seeds.push(v);
        dist[v] = 0;
        push(v, 0);
      }
    } else {
      // Closed cap / foot / tip: seed at the vertex closest to the component's XZ centroid
      // (and extremal Y) so Magic Ring concentric loops grow smoothly outward from center.
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const v of comp) {
        cx += mesh.verts[v].x;
        cy += mesh.verts[v].y;
        cz += mesh.verts[v].z;
      }
      cx /= comp.length;
      cy /= comp.length;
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
      dist[bestV] = 0;
      push(bestV, 0);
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
    dist[best] = 0;
    push(best, 0);
  }

  while (heapV.length > 0) {
    const [u, d] = pop();
    if (visited[u]) continue;
    visited[u] = 1;
    for (const edge of mesh.adj[u]) {
      const nd = d + edge.dist;
      if (nd < dist[edge.to]) {
        dist[edge.to] = nd;
        push(edge.to, nd);
      }
    }
  }

  let maxGeodesic = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(dist[i]) && dist[i] > maxGeodesic) {
      maxGeodesic = dist[i];
    }
  }
  if (maxGeodesic < 1e-4) maxGeodesic = 1;

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(dist[i])) {
      dist[i] = (direction === 'bottom-up' ? mesh.verts[i].y : 1 - mesh.verts[i].y) * maxGeodesic;
    }
  }

  // Normalize to [0, 1] and apply mesh-density-invariant physical-time heat diffusion.
  // Unlike unweighted combinatorial umbrella smoothing (whose effective physical blur radius grows
  // proportionally to local triangle size, collapsing coarse flat-bottom triangle fans on dense-wall
  // meshes), scaling each vertex's relaxation factor by D / meanEdgeLen_i^2 (CFL-clamped <= 0.5)
  // keeps the physical smoothing scale (~8% of object height) invariant to mesh tessellation density
  // while preserving strict bilateral symmetry with natural Neumann boundary conditions at all tips.
  const field = new Float64Array(n);
  const pinned = new Uint8Array(n);
  const vertexLambda = new Float64Array(n);
  const PHYSICAL_DIFFUSION_SIGMA = 0.115;
  const SMOOTH_ITERS = 10;
  const dtPerIter = (PHYSICAL_DIFFUSION_SIGMA * PHYSICAL_DIFFUSION_SIGMA) / SMOOTH_ITERS;

  for (let i = 0; i < n; i++) {
    field[i] = dist[i] / maxGeodesic;
    if (field[i] <= 0.001) {
      pinned[i] = 1;
    }
    const nb = mesh.adj[i];
    if (nb.length > 0) {
      let edgeSum = 0;
      for (let k = 0; k < nb.length; k++) edgeSum += nb[k].dist;
      const meanEdgeLen = edgeSum / nb.length;
      vertexLambda[i] = Math.min(0.5, dtPerIter / Math.max(meanEdgeLen * meanEdgeLen, 1e-6));
    }
  }

  const scratch = new Float64Array(n);
  for (let iter = 0; iter < SMOOTH_ITERS; iter++) {
    for (let i = 0; i < n; i++) {
      if (pinned[i] || mesh.adj[i].length === 0) {
        scratch[i] = field[i];
        continue;
      }
      let sum = 0;
      const nb = mesh.adj[i];
      for (let k = 0; k < nb.length; k++) sum += field[nb[k].to];
      const avg = sum / nb.length;
      const lam = vertexLambda[i];
      scratch[i] = field[i] * (1 - lam) + avg * lam;
    }
    field.set(scratch);
  }

  let fMin = Infinity;
  let fMax = -Infinity;
  for (let i = 0; i < n; i++) {
    if (field[i] < fMin) fMin = field[i];
    if (field[i] > fMax) fMax = field[i];
  }
  const span = Math.max(fMax - fMin, 1e-5);
  for (let i = 0; i < n; i++) {
    field[i] = (field[i] - fMin) / span;
  }

  return { field, maxGeodesicNorm: maxGeodesic };
}

/**
 * Marching Triangles multi-loop iso-contour extractor with bi-directional chaining
 * and open-boundary gap stitching so meshes with boundary holes or open rims do not shatter
 * a single cross-section into spurious fragments.
 */
function extractIsoLoopsAtLevel(
  mesh: WeldedMesh,
  field: Float64Array,
  isoValue: number,
  levelIndex: number,
  nextLoopIdRef: { id: number },
  minPerimeterNorm: number,
): IsoLoop[] {
  interface CrossingSeg {
    keyA: string;
    keyB: string;
    ptA: IsoPoint;
    ptB: IsoPoint;
    used: boolean;
  }

  const segs: CrossingSeg[] = [];
  const edgeToSegs = new Map<string, number[]>();

  const evalEdge = (u: number, v: number, fu: number, fv: number): { key: string; pt: IsoPoint } => {
    const a = Math.min(u, v);
    const b = Math.max(u, v);
    const key = `${a}_${b}`;
    const t = Math.max(0, Math.min(1, (isoValue - fu) / (fv - fu || 1e-8)));
    const vu = mesh.verts[u];
    const vv = mesh.verts[v];
    const nu = mesh.normals[u];
    const nv = mesh.normals[v];
    const nx = nu.x + (nv.x - nu.x) * t;
    const ny = nu.y + (nv.y - nu.y) * t;
    const nz = nu.z + (nv.z - nu.z) * t;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    return {
      key,
      pt: {
        pos: {
          x: vu.x + (vv.x - vu.x) * t,
          y: vu.y + (vv.y - vu.y) * t,
          z: vu.z + (vv.z - vu.z) * t,
        },
        normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
      },
    };
  };

  for (const [i0, i1, i2] of mesh.tris) {
    let f0 = field[i0];
    let f1 = field[i1];
    let f2 = field[i2];
    if (Math.abs(f0 - isoValue) < 1e-6) f0 = isoValue + 1e-6;
    if (Math.abs(f1 - isoValue) < 1e-6) f1 = isoValue + 1e-6;
    if (Math.abs(f2 - isoValue) < 1e-6) f2 = isoValue + 1e-6;

    const crossings: Array<{ key: string; pt: IsoPoint }> = [];
    if ((f0 < isoValue) !== (f1 < isoValue)) crossings.push(evalEdge(i0, i1, f0, f1));
    if ((f1 < isoValue) !== (f2 < isoValue)) crossings.push(evalEdge(i1, i2, f1, f2));
    if ((f2 < isoValue) !== (f0 < isoValue)) crossings.push(evalEdge(i2, i0, f2, f0));

    if (crossings.length === 2) {
      const segIdx = segs.length;
      const seg: CrossingSeg = {
        keyA: crossings[0].key,
        keyB: crossings[1].key,
        ptA: crossings[0].pt,
        ptB: crossings[1].pt,
        used: false,
      };
      segs.push(seg);
      const listA = edgeToSegs.get(seg.keyA) ?? [];
      listA.push(segIdx);
      edgeToSegs.set(seg.keyA, listA);
      const listB = edgeToSegs.get(seg.keyB) ?? [];
      listB.push(segIdx);
      edgeToSegs.set(seg.keyB, listB);
    }
  }

  const rawContours: Array<{ pts: IsoPoint[]; isClosed: boolean }> = [];
  const openChains: IsoPoint[][] = [];

  for (let s = 0; s < segs.length; s++) {
    if (segs[s].used) continue;
    segs[s].used = true;
    const pts: IsoPoint[] = [segs[s].ptA, segs[s].ptB];
    let endKey = segs[s].keyB;
    const startKey = segs[s].keyA;

    let guard = 0;
    while (endKey !== startKey && guard++ < segs.length + 2) {
      const candidates = edgeToSegs.get(endKey);
      if (!candidates) break;
      let nextIdx = -1;
      for (const ci of candidates) {
        if (!segs[ci].used) {
          nextIdx = ci;
          break;
        }
      }
      if (nextIdx === -1) break;
      const ns = segs[nextIdx];
      ns.used = true;
      if (ns.keyA === endKey) {
        pts.push(ns.ptB);
        endKey = ns.keyB;
      } else {
        pts.push(ns.ptA);
        endKey = ns.keyA;
      }
    }

    if (endKey === startKey) {
      if (pts.length > 3) pts.pop();
      if (pts.length >= 4) {
        rawContours.push({ pts, isClosed: true });
      }
    } else {
      // Bi-directional walk backward from startKey so open boundary arcs stay intact
      const backPts: IsoPoint[] = [];
      let curBackKey = startKey;
      while (guard++ < segs.length + 4) {
        const candidates = edgeToSegs.get(curBackKey);
        if (!candidates) break;
        let nextIdx = -1;
        for (const ci of candidates) {
          if (!segs[ci].used) {
            nextIdx = ci;
            break;
          }
        }
        if (nextIdx === -1) break;
        const ns = segs[nextIdx];
        ns.used = true;
        if (ns.keyA === curBackKey) {
          backPts.push(ns.ptB);
          curBackKey = ns.keyB;
        } else {
          backPts.push(ns.ptA);
          curBackKey = ns.keyA;
        }
      }
      backPts.reverse();
      openChains.push([...backPts, ...pts]);
    }
  }

  // Greedily stitch nearby open chains caused by small mesh boundary holes
  const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  while (openChains.length > 1) {
    let bestI = -1;
    let bestJ = -1;
    let bestD = Infinity;
    let bestMode = 0;
    for (let i = 0; i < openChains.length; i++) {
      for (let j = i + 1; j < openChains.length; j++) {
        const A = openChains[i];
        const B = openChains[j];
        const d0 = dist3(A[A.length - 1].pos, B[0].pos);
        const d1 = dist3(A[A.length - 1].pos, B[B.length - 1].pos);
        const d2 = dist3(A[0].pos, B[B.length - 1].pos);
        const d3 = dist3(A[0].pos, B[0].pos);
        if (d0 < bestD) { bestD = d0; bestI = i; bestJ = j; bestMode = 0; }
        if (d1 < bestD) { bestD = d1; bestI = i; bestJ = j; bestMode = 1; }
        if (d2 < bestD) { bestD = d2; bestI = i; bestJ = j; bestMode = 2; }
        if (d3 < bestD) { bestD = d3; bestI = i; bestJ = j; bestMode = 3; }
      }
    }
    if (bestD > 0.25 || bestI < 0) break;
    const A = openChains[bestI];
    const B = openChains[bestJ];
    let merged: IsoPoint[];
    if (bestMode === 0) merged = [...A, ...B];
    else if (bestMode === 1) merged = [...A, ...B.reverse()];
    else if (bestMode === 2) merged = [...B, ...A];
    else merged = [...B.reverse(), ...A];
    openChains[bestI] = merged;
    openChains.splice(bestJ, 1);
  }

  for (const chain of openChains) {
    if (chain.length >= 4) {
      rawContours.push({ pts: chain, isClosed: false });
    }
  }

  const built: IsoLoop[] = [];
  for (const contour of rawContours) {
    const pts = contour.pts;
    let perim = 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i].pos;
      const b = pts[(i + 1) % pts.length].pos;
      perim += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      cx += a.x;
      cy += a.y;
      cz += a.z;
      nx += pts[i].normal.x;
      ny += pts[i].normal.y;
      nz += pts[i].normal.z;
    }

    if (perim < minPerimeterNorm) continue;

    cx /= pts.length;
    cy /= pts.length;
    cz /= pts.length;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // Canonical counter-clockwise winding around Y axis
    let signedAreaY = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i].pos;
      const b = pts[(i + 1) % pts.length].pos;
      signedAreaY += (a.x - cx) * (b.z - cz) - (b.x - cx) * (a.z - cz);
    }
    if (signedAreaY > 0) {
      pts.reverse();
    }

    // 1-pass Laplacian polyline smoothing to eliminate Marching Triangles staircase
    const smoothed: IsoPoint[] = pts.map((p, i) => {
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const next = pts[(i + 1) % pts.length];
      return {
        pos: {
          x: prev.pos.x * 0.2 + p.pos.x * 0.6 + next.pos.x * 0.2,
          y: prev.pos.y * 0.2 + p.pos.y * 0.6 + next.pos.y * 0.2,
          z: prev.pos.z * 0.2 + p.pos.z * 0.6 + next.pos.z * 0.2,
        },
        normal: p.normal,
      };
    });

    built.push({
      id: nextLoopIdRef.id++,
      levelIndex,
      isoValue,
      points: smoothed,
      perimeterNorm: perim,
      centroid: { x: cx, y: cy, z: cz },
      meanNormal: { x: nx, y: ny, z: nz },
      parentLoopIds: [],
      childLoopIds: [],
      branchId: -1,
      isClosed: contour.isClosed,
    });
  }

  // If a level contains a dominant loop alongside tiny unclosed boundary-hole slivers,
  // discard those open slivers so mesh holes never spawn fake micro-branches.
  if (built.length > 1) {
    const maxPerim = Math.max(...built.map((l) => l.perimeterNorm));
    return built.filter((l) => l.isClosed || l.perimeterNorm >= maxPerim * 0.28);
  }

  return built;
}

export function minDistanceBetweenLoops(a: IsoLoop, b: IsoLoop): number {
  const stepA = Math.max(1, Math.floor(a.points.length / 20));
  const stepB = Math.max(1, Math.floor(b.points.length / 20));
  let best = Infinity;
  for (let i = 0; i < a.points.length; i += stepA) {
    const pa = a.points[i].pos;
    for (let j = 0; j < b.points.length; j += stepB) {
      const pb = b.points[j].pos;
      const d = Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * Resample a closed 3D polyline uniformly by arc length into `count` points,
 * aligned so index 0 starts closest to `alignRef`.
 */
export function resampleLoopUniform(
  pts: IsoPoint[],
  count: number,
  alignRef?: Vec3,
): IsoPoint[] {
  const m = pts.length;
  const cumLen = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) {
    const a = pts[i].pos;
    const b = pts[(i + 1) % m].pos;
    cumLen[i + 1] = cumLen[i] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  const total = cumLen[m] || 1e-6;

  let startArc = 0;
  if (alignRef) {
    let bestD = Infinity;
    for (let i = 0; i < m; i++) {
      const p = pts[i].pos;
      const d = Math.hypot(p.x - alignRef.x, p.y - alignRef.y, p.z - alignRef.z);
      if (d < bestD) {
        bestD = d;
        startArc = cumLen[i];
      }
    }
  }

  const out: IsoPoint[] = [];
  for (let k = 0; k < count; k++) {
    const target = (startArc + (k / count) * total) % total;
    let lo = 0;
    let hi = m - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumLen[mid] <= target) lo = mid;
      else hi = mid - 1;
    }
    const segLen = cumLen[lo + 1] - cumLen[lo] || 1e-6;
    const frac = (target - cumLen[lo]) / segLen;
    const a = pts[lo];
    const b = pts[(lo + 1) % m];
    const nx = a.normal.x + (b.normal.x - a.normal.x) * frac;
    const ny = a.normal.y + (b.normal.y - a.normal.y) * frac;
    const nz = a.normal.z + (b.normal.z - a.normal.z) * frac;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    out.push({
      pos: {
        x: a.pos.x + (b.pos.x - a.pos.x) * frac,
        y: a.pos.y + (b.pos.y - a.pos.y) * frac,
        z: a.pos.z + (b.pos.z - a.pos.z) * frac,
      },
      normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
    });
  }
  return out;
}

/**
 * Compute surface-aligned meridional distance between two consecutive loops on a branch:
 * combines 3D centroid displacement with radial perimeter change (captures flat bases, vertical walls,
 * curved handles, and tapering ears equally accurately).
 */
export function computeLoopMeridionalStep(a: IsoLoop, b: IsoLoop): number {
  const dc = Math.hypot(
    b.centroid.x - a.centroid.x,
    b.centroid.y - a.centroid.y,
    b.centroid.z - a.centroid.z,
  );
  const dr = (b.perimeterNorm - a.perimeterNorm) / (Math.PI * 2);
  return Math.hypot(dc, dr);
}

/**
 * Stage 1 (Gauge-Independent High-Resolution Geometric Topology Solver):
 * Extracts the intrinsic Reeb Graph of the normalized 3D mesh at fixed high resolution (K=96),
 * completely independent of physical `heightCm` and `YarnGauge`.
 * Applies pure normalized-scale geometric persistence pruning so genuine appendages/handles
 * are NEVER deleted or fragmented by yarn gauge changes.
 */
export function solveGeometricReebGraph(
  normalizedVertices: Vec3[],
  triangles: Array<[number, number, number]>,
  direction: GrowthDirection,
  openTop: boolean,
  options: ReebSolveOptions = {},
): GeometricReebGraph | null {
  if (!normalizedVertices || !triangles || triangles.length < 12) {
    return null;
  }

  const welded = weldMeshAndBuildAdjacency(normalizedVertices, triangles);
  if (welded.verts.length < 12 || welded.tris.length < 12) {
    return null;
  }

  const fieldSolver: GeodesicFieldSolverMode = options.fieldSolver ?? 'dijkstra_harmonic';
  const seedMode: GeodesicSeedMode = options.seedMode ?? 'axis_direction';

  let field: Float64Array;
  let maxGeodesicNorm: number;
  let geodesicOptimization: GeodesicSeedOptimizationReport | undefined;

  if (fieldSolver === 'heat_geodesic') {
    const heatRes = solveHeatGeodesicWithSeedOptimization(welded, direction, openTop, seedMode);
    field = heatRes.field;
    maxGeodesicNorm = heatRes.maxGeodesicNorm;
    geodesicOptimization = heatRes.report;
  } else {
    const dijkstraRes = computeGeodesicHarmonicField(welded, direction, openTop);
    field = dijkstraRes.field;
    maxGeodesicNorm = dijkstraRes.maxGeodesicNorm;
  }
  const geodesicPeakCount = countInteriorGeodesicPeaks(welded, field);

  const K = HIGH_RES_ISO_LEVELS;
  const isoStartMin = 0.015;
  const isoEndMax = openTop && direction === 'bottom-up' ? 0.975 : 0.985;
  const isoStep = (isoEndMax - isoStartMin) / Math.max(1, K - 1);

  const nextLoopIdRef = { id: 0 };
  const levels: IsoLoop[][] = [];

  for (let lv = 0; lv < K; lv++) {
    const isoVal = isoStartMin + lv * isoStep;
    const extracted = extractIsoLoopsAtLevel(
      welded,
      field,
      isoVal,
      lv,
      nextLoopIdRef,
      MIN_GEOM_PERIMETER_NORM,
    );
    if (extracted.length > 0) {
      levels.push(extracted);
    }
  }

  if (levels.length < 4) {
    return null;
  }

  const loopById = new Map<number, IsoLoop>();
  for (const lv of levels) {
    for (const lp of lv) loopById.set(lp.id, lp);
  }

  const linkThreshold = Math.max((maxGeodesicNorm / K) * 3.8, 0.11);
  for (let k = 1; k < levels.length; k++) {
    const prevLoops = levels[k - 1];
    const currLoops = levels[k];
    const distMat: number[][] = currLoops.map((c) =>
      prevLoops.map((p) => minDistanceBetweenLoops(c, p)),
    );

    const linkedPairs = new Set<string>();
    const addLink = (p: IsoLoop, c: IsoLoop) => {
      const key = `${p.id}_${c.id}`;
      if (linkedPairs.has(key)) return;
      linkedPairs.add(key);
      p.childLoopIds.push(c.id);
      c.parentLoopIds.push(p.id);
    };

    for (let ci = 0; ci < currLoops.length; ci++) {
      let bestP = -1;
      let bestD = Infinity;
      for (let pi = 0; pi < prevLoops.length; pi++) {
        if (distMat[ci][pi] < bestD) {
          bestD = distMat[ci][pi];
          bestP = pi;
        }
      }
      if (bestP >= 0 && bestD <= linkThreshold) {
        addLink(prevLoops[bestP], currLoops[ci]);
      }
    }

    for (let pi = 0; pi < prevLoops.length; pi++) {
      if (prevLoops[pi].childLoopIds.length > 0) continue;
      let bestC = -1;
      let bestD = Infinity;
      for (let ci = 0; ci < currLoops.length; ci++) {
        if (distMat[ci][pi] < bestD) {
          bestD = distMat[ci][pi];
          bestC = ci;
        }
      }
      if (bestC >= 0 && bestD <= linkThreshold) {
        addLink(prevLoops[pi], currLoops[bestC]);
      }
    }
  }

  // Normalized geometric persistence pruning (pure geometric scale, ZERO gauge dependence)
  const removeLoopIds = (idsToRemove: Set<number>) => {
    for (const remId of idsToRemove) {
      const rem = loopById.get(remId);
      if (!rem) continue;
      for (const pid of rem.parentLoopIds) {
        const p = loopById.get(pid);
        if (p) p.childLoopIds = p.childLoopIds.filter((id) => id !== remId);
      }
      for (const cid of rem.childLoopIds) {
        const c = loopById.get(cid);
        if (c) c.parentLoopIds = c.parentLoopIds.filter((id) => id !== remId);
      }
      loopById.delete(remId);
    }
    for (let k = 0; k < levels.length; k++) {
      levels[k] = levels[k].filter((l) => !idsToRemove.has(l.id));
    }
  };

  let prunedAny = true;
  let prunePass = 0;
  let prunedBubbleLoopCount = 0;
  let prunedStubLoopCount = 0;

  while (prunedAny && prunePass < 8) {
    prunedAny = false;
    prunePass++;

    // Pass A: Tiny geometric split->merge saddle bubbles (normalized isoSpan < 0.055 and arc < 0.08
    // and maxPerimeter < 0.30 of sibling contour; true handles like Mug have isoSpan ~0.26 & arc ~0.34!)
    const bubbleRemove = new Set<number>();
    for (let k = 0; k < levels.length; k++) {
      const lv = levels[k];
      if (lv.length <= 1) continue;
      const maxPerimAtStart = Math.max(...lv.map((l) => l.perimeterNorm));

      for (const startLoop of lv) {
        if (bubbleRemove.has(startLoop.id)) continue;
        if (startLoop.parentLoopIds.length !== 1) continue;
        const parent = loopById.get(startLoop.parentLoopIds[0]);
        if (!parent || parent.childLoopIds.length <= 1) continue;
        if (startLoop.perimeterNorm >= maxPerimAtStart * 0.30) continue;

        const chain: IsoLoop[] = [startLoop];
        let curr = startLoop;
        let remerged = false;

        while (chain.length <= 8) {
          if (curr.childLoopIds.length !== 1) break;
          const next = loopById.get(curr.childLoopIds[0]);
          if (!next) break;
          if (next.parentLoopIds.length > 1) {
            remerged = true;
            break;
          }
          chain.push(next);
          curr = next;
        }

        if (!remerged) continue;

        const isoSpan = chain[chain.length - 1].isoValue - chain[0].isoValue;
        let arcLen = 0;
        for (let i = 1; i < chain.length; i++) {
          arcLen += computeLoopMeridionalStep(chain[i - 1], chain[i]);
        }
        if (isoSpan >= 0.055 || arcLen >= 0.08) continue;

        let allMinor = true;
        for (const node of chain) {
          const nodeLevel = levels.find((arr) => arr.some((x) => x.id === node.id));
          if (!nodeLevel || nodeLevel.length <= 1) {
            allMinor = false;
            break;
          }
          const levelMax = Math.max(...nodeLevel.map((x) => x.perimeterNorm));
          if (node.perimeterNorm >= levelMax * 0.30) {
            allMinor = false;
            break;
          }
        }
        if (allMinor) {
          for (const node of chain) bubbleRemove.add(node.id);
        }
      }
    }

    if (bubbleRemove.size > 0) {
      prunedBubbleLoopCount += bubbleRemove.size;
      removeLoopIds(bubbleRemove);
      prunedAny = true;
      continue;
    }

    // Pass B: 1-level micro-stubs / micro-seeds at rims or smooth SDF shoulders
    for (let k = 0; k < levels.length; k++) {
      const lv = levels[k];
      if (lv.length <= 1) continue;
      const maxPerim = Math.max(...lv.map((l) => l.perimeterNorm));
      const toRemove = new Set<number>();

      for (const lp of lv) {
        if (lp.perimeterNorm >= maxPerim * 0.45) continue;
        const isOneLevelStub =
          lp.parentLoopIds.length <= 1 &&
          lp.childLoopIds.length === 0 &&
          (lp.parentLoopIds.length === 0 ||
            (loopById.get(lp.parentLoopIds[0])?.childLoopIds.length ?? 0) > 1);
        const isOneLevelSeed =
          lp.parentLoopIds.length === 0 &&
          lp.childLoopIds.length === 1 &&
          (loopById.get(lp.childLoopIds[0])?.parentLoopIds.length ?? 0) > 1;

        if (isOneLevelStub || isOneLevelSeed) {
          toRemove.add(lp.id);
        }
      }

      if (toRemove.size > 0 && toRemove.size < lv.length) {
        prunedStubLoopCount += toRemove.size;
        removeLoopIds(toRemove);
        prunedAny = true;
      }
    }
  }

  // Remove any empty levels after pruning
  const activeLevels = levels.filter((lv) => lv.length > 0);
  if (activeLevels.length < 4) {
    return null;
  }

  // Assign deterministic Reeb Branch IDs (order loops within each level by centroid.x for canonical left->right ordering)
  let nextBranchId = 0;
  const branchLoopsMap = new Map<number, IsoLoop[]>();
  const branchParentsMap = new Map<number, Set<number>>();
  const branchChildrenMap = new Map<number, Set<number>>();

  const ensureBranch = (bid: number) => {
    if (!branchLoopsMap.has(bid)) branchLoopsMap.set(bid, []);
    if (!branchParentsMap.has(bid)) branchParentsMap.set(bid, new Set());
    if (!branchChildrenMap.has(bid)) branchChildrenMap.set(bid, new Set());
  };

  for (const lv of activeLevels) {
    const sortedLv = [...lv].sort((a, b) => a.centroid.x - b.centroid.x || a.centroid.z - b.centroid.z);
    for (const lp of sortedLv) {
      if (lp.parentLoopIds.length === 0) {
        lp.branchId = nextBranchId++;
        ensureBranch(lp.branchId);
      } else if (lp.parentLoopIds.length === 1) {
        const p = loopById.get(lp.parentLoopIds[0])!;
        if (p.childLoopIds.length === 1) {
          lp.branchId = p.branchId;
        } else {
          lp.branchId = nextBranchId++;
          ensureBranch(lp.branchId);
          ensureBranch(p.branchId);
          branchParentsMap.get(lp.branchId)!.add(p.branchId);
          branchChildrenMap.get(p.branchId)!.add(lp.branchId);
        }
      } else {
        lp.branchId = nextBranchId++;
        ensureBranch(lp.branchId);
        for (const pid of lp.parentLoopIds) {
          const p = loopById.get(pid)!;
          ensureBranch(p.branchId);
          branchParentsMap.get(lp.branchId)!.add(p.branchId);
          branchChildrenMap.get(p.branchId)!.add(lp.branchId);
        }
      }
      branchLoopsMap.get(lp.branchId)!.push(lp);
    }
  }

  // Assemble GeometricReebBranch descriptors
  const branches: GeometricReebBranch[] = [];
  for (let bid = 0; bid < nextBranchId; bid++) {
    let bLoops = branchLoopsMap.get(bid) ?? [];
    if (bLoops.length === 0) continue;
    const pIds = Array.from(branchParentsMap.get(bid) ?? []).sort((a, b) => a - b);
    const cIds = Array.from(branchChildrenMap.get(bid) ?? []).sort((a, b) => a - b);

    // M3.2 / M3.2.1 Open-top vessel rim trimming:
    // When crocheting an open-top vessel bottom-up on a watertight solid mesh (e.g. a solid cylinder or mug),
    // trim trailing flat top-cap loops whose normals point steeply upward OR that lie flat on the top plane
    // (y >= 0.985, planar ySpread <= 0.015) while shrinking inward from the rim perimeter.
    if (openTop && direction === 'bottom-up' && cIds.length === 0 && bLoops.length > 5) {
      let maxUpperPerim = 0;
      for (const lp of bLoops) {
        if (lp.centroid.y >= 0.85 && lp.perimeterNorm > maxUpperPerim) {
          maxUpperPerim = lp.perimeterNorm;
        }
      }
      let cutIdx = bLoops.length;
      while (cutIdx > 4) {
        const lp = bLoops[cutIdx - 1];
        let avgNy = 0;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const pt of lp.points) {
          avgNy += pt.normal.y;
          if (pt.pos.y < minY) minY = pt.pos.y;
          if (pt.pos.y > maxY) maxY = pt.pos.y;
        }
        avgNy /= Math.max(1, lp.points.length);
        const isNormalTopCap = lp.centroid.y >= 0.92 && avgNy >= 0.65;
        const isPlanarShrinkingCap =
          lp.centroid.y >= 0.985 &&
          maxY - minY <= 0.015 &&
          lp.perimeterNorm < maxUpperPerim * 0.97;
        if (isNormalTopCap || isPlanarShrinkingCap) {
          cutIdx--;
        } else {
          break;
        }
      }
      if (cutIdx < bLoops.length) {
        bLoops = bLoops.slice(0, cutIdx);
      }
    }

    let arcLengthNorm = 0;
    let surfaceLengthNorm = 0;
    for (let i = 1; i < bLoops.length; i++) {
      const prev = bLoops[i - 1];
      const curr = bLoops[i];
      arcLengthNorm += Math.hypot(
        curr.centroid.x - prev.centroid.x,
        curr.centroid.y - prev.centroid.y,
        curr.centroid.z - prev.centroid.z,
      );
      surfaceLengthNorm += computeLoopMeridionalStep(prev, curr);
    }
    // Add half-step end margins so short terminal domes and split/merge branches reflect
    // their true physical geodesic span without counting discontinuous split/merge perimeter jumps.
    const perStepFallback = isoStep * maxGeodesicNorm;
    if (pIds.length === 1) {
      surfaceLengthNorm += perStepFallback * 0.5;
    }
    if (cIds.length === 1) {
      surfaceLengthNorm += perStepFallback * 0.5;
    }
    if (pIds.length === 0) {
      surfaceLengthNorm += perStepFallback;
    }
    if (cIds.length === 0) {
      surfaceLengthNorm += Math.max(
        perStepFallback,
        (bLoops[bLoops.length - 1].perimeterNorm / (Math.PI * 2)) * 0.55,
      );
    }

    const perims = bLoops.map((l) => l.perimeterNorm);
    const minPerimeterNorm = Math.min(...perims);
    const maxPerimeterNorm = Math.max(...perims);
    const meanPerimeterNorm = perims.reduce((s, v) => s + v, 0) / perims.length;

    const isoStart = bLoops[0].isoValue;
    const isoEnd = bLoops[bLoops.length - 1].isoValue;
    const isoSpan = Math.max(0, isoEnd - isoStart);

    // A branch is a handle-cycle member if its sole parent splits AND its sole child merges
    const isHandleCycle =
      pIds.length === 1 &&
      cIds.length === 1 &&
      (branchChildrenMap.get(pIds[0])?.size ?? 0) > 1 &&
      (branchParentsMap.get(cIds[0])?.size ?? 0) > 1;

    branches.push({
      id: bid,
      parentBranchIds: pIds,
      childBranchIds: cIds,
      loops: bLoops,
      arcLengthNorm,
      surfaceLengthNorm: Math.max(surfaceLengthNorm, isoSpan * maxGeodesicNorm, perStepFallback),
      isoStart,
      isoEnd,
      isoSpan,
      minPerimeterNorm,
      meanPerimeterNorm,
      maxPerimeterNorm,
      isHandleCycle,
      isTerminal: cIds.length === 0,
      isRoot: pIds.length === 0,
    });
  }

  const splitCount = branches.filter((b) => b.childBranchIds.length > 1).length;
  const mergeCount = branches.filter((b) => b.parentBranchIds.length > 1).length;

  return {
    welded,
    field,
    maxGeodesicNorm,
    geodesicPeakCount,
    highResLevelCount: K,
    prunedBubbleLoopCount,
    prunedStubLoopCount,
    branches,
    splitCount,
    mergeCount,
    geodesicOptimization,
  };
}
