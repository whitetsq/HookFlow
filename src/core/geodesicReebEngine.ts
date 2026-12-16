import { auditCrochetCraft } from './craftAudit';
import {
  formatRoundFromStitches,
  scheduleRoundOperations,
  validateCrochetGraph,
} from './crochetEngine';
import type {
  BranchAttachment,
  BranchAttachmentInterval,
  CrochetPatternResult,
  CrochetRound,
  CSNContainer,
  GrowthDirection,
  LoopEdge,
  ParsedMeshSummary,
  ReebBranchSummary,
  RoundJoinMode,
  StitchAnchor,
  StitchHeightOp,
  StitchKind,
  StitchMeshFace,
  StitchNode,
  TopologyEvent,
  YarnGauge,
} from './types';

/**
 * Convert a set of 1-based stitch indices on a circular parent round of length `totalParentCount`
 * into contiguous inclusive intervals ordered cyclically (handling wrap-around from N -> 1 cleanly).
 */
export function buildCircularParentIntervals(
  oneBasedIndices: number[],
  totalParentCount: number,
): {
  parentStitchIndices: number[];
  intervals: BranchAttachmentInterval[];
  wrapsAround: boolean;
} {
  const uniqueSorted = Array.from(
    new Set(oneBasedIndices.filter((n) => Number.isInteger(n) && n >= 1 && n <= totalParentCount)),
  ).sort((a, b) => a - b);

  if (uniqueSorted.length === 0) {
    return { parentStitchIndices: [], intervals: [], wrapsAround: false };
  }

  const runs: BranchAttachmentInterval[] = [];
  let start = uniqueSorted[0];
  let end = uniqueSorted[0];
  for (let i = 1; i < uniqueSorted.length; i++) {
    if (uniqueSorted[i] === end + 1) {
      end = uniqueSorted[i];
    } else {
      runs.push({ start, end });
      start = uniqueSorted[i];
      end = uniqueSorted[i];
    }
  }
  runs.push({ start, end });

  const wrapsAround =
    runs.length >= 2 && runs[0].start === 1 && runs[runs.length - 1].end === totalParentCount;

  const orderedIntervals = wrapsAround
    ? [runs[runs.length - 1], runs[0], ...runs.slice(1, -1)]
    : runs;

  const parentStitchIndices: number[] = [];
  for (const iv of orderedIntervals) {
    for (let k = iv.start; k <= iv.end; k++) {
      parentStitchIndices.push(k);
    }
  }

  return {
    parentStitchIndices,
    intervals: orderedIntervals,
    wrapsAround,
  };
}

function formatAttachmentIntervalsCn(
  intervals: BranchAttachmentInterval[],
  wrapsAround: boolean,
  stitchCount: number,
): string {
  if (intervals.length === 0) return '第 1 针';
  const segs = intervals.map((iv) =>
    iv.start === iv.end ? `第 ${iv.start} 针` : `第 ${iv.start}–${iv.end} 针`,
  );
  const joined = segs.join('、');
  if (wrapsAround) {
    return `${joined}（跨圈首尾，共 ${stitchCount} 针）`;
  }
  return intervals.length > 1 ? `${joined}（共 ${stitchCount} 针）` : `${joined}（共 ${stitchCount} 针）`;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface WeldedMesh {
  verts: Vec3[];
  normals: Vec3[];
  tris: Array<[number, number, number]>;
  adj: Array<Array<{ to: number; dist: number }>>;
}

interface IsoPoint {
  pos: Vec3;
  normal: Vec3;
}

interface IsoLoop {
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
}

const BRANCH_PALETTE = [
  '#3B5582', // Primary trunk (or user mesh color)
  '#3E6B5C', // Branch 1 (Sage)
  '#B86B22', // Branch 2 (Ochre)
  '#7D4E7D', // Branch 3 (Plum)
  '#4A7C8C', // Branch 4 (Teal)
  '#9E4B4B', // Branch 5 (Terracotta)
];

/**
 * Spatial vertex welding (merges duplicate STL/OBJ vertices within 1e-4 tolerance)
 * and builds surface adjacency + area-weighted vertex normals.
 */
function weldMeshAndBuildAdjacency(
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
  const edgeSet = new Set<string>();
  const adj: Array<Array<{ to: number; dist: number }>> = Array.from({ length: verts.length }, () => []);
  const normals: Vec3[] = Array.from({ length: verts.length }, () => ({ x: 0, y: 0, z: 0 }));

  const addEdge = (u: number, v: number) => {
    const a = Math.min(u, v);
    const b = Math.max(u, v);
    const k = `${a}_${b}`;
    if (edgeSet.has(k)) return;
    edgeSet.add(k);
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

    // Area-weighted face normal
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

  // Ensure normals point outward (check signed volume or radial alignment)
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

  return { verts, normals, tris, adj };
}

/**
 * Multi-source binary-heap Dijkstra geodesic field + umbrella Laplacian harmonic smoothing.
 * Seeds all vertices in the base band (bottom 4.5% for bottom-up, top 4.5% for top-down)
 * so both single-trunk AND two-legged meshes march naturally upward and merge/split cleanly.
 */
function computeGeodesicHarmonicField(
  mesh: WeldedMesh,
  direction: GrowthDirection,
): { field: Float64Array; maxGeodesicNorm: number } {
  const n = mesh.verts.length;
  const dist = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);

  // Binary min-heap of [distance, vertexIdx]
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

  // Seed base vertices (bottom band for bottom-up, top band for top-down)
  const seedBand = 0.045;
  const seeds: number[] = [];
  for (let i = 0; i < n; i++) {
    const y = mesh.verts[i].y;
    const isSeed = direction === 'bottom-up' ? y <= seedBand : y >= 1 - seedBand;
    if (isSeed) {
      seeds.push(i);
      dist[i] = 0;
      push(i, 0);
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

  // Handle any isolated components safely by falling back to height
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

  // Normalize to [0, 1] and apply 28 iterations of umbrella Laplacian harmonic smoothing
  // (eliminates flat-cap Surface-Nets voxel ripples while preserving true surface geodesic flow)
  const field = new Float64Array(n);
  const pinned = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    field[i] = dist[i] / maxGeodesic;
    if (field[i] <= 0.001 || field[i] >= 0.999) pinned[i] = 1;
  }

  const scratch = new Float64Array(n);
  for (let iter = 0; iter < 28; iter++) {
    for (let i = 0; i < n; i++) {
      if (pinned[i] || mesh.adj[i].length === 0) {
        scratch[i] = field[i];
        continue;
      }
      let sum = 0;
      const nb = mesh.adj[i];
      for (let k = 0; k < nb.length; k++) sum += field[nb[k].to];
      scratch[i] = field[i] * 0.4 + (sum / nb.length) * 0.6;
    }
    field.set(scratch);
  }

  // Re-normalize smoothed field strictly to [0, 1]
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
 * Marching Triangles multi-loop iso-contour extractor.
 * Uses canonical undirected mesh edge keys so disconnected branches (left ear vs right ear,
 * mug body vs handle) chain into 100% distinct closed 3D loops with zero spatial confusion.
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
    // Perturb exact ties to guarantee clean 2-edge crossings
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

  // Chain segments into closed loops via shared edge keys
  const loops: IsoLoop[] = [];
  for (let s = 0; s < segs.length; s++) {
    if (segs[s].used) continue;
    segs[s].used = true;
    const pts: IsoPoint[] = [segs[s].ptA, segs[s].ptB];
    let curKey = segs[s].keyB;
    const startKey = segs[s].keyA;

    let guard = 0;
    while (curKey !== startKey && guard++ < segs.length + 2) {
      const candidates = edgeToSegs.get(curKey);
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
      if (ns.keyA === curKey) {
        pts.push(ns.ptB);
        curKey = ns.keyB;
      } else {
        pts.push(ns.ptA);
        curKey = ns.keyA;
      }
    }

    // Remove duplicate closing point if closed
    if (curKey === startKey && pts.length > 3) {
      pts.pop();
    }
    if (pts.length < 4) continue;

    // Measure perimeter and centroid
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

    // Canonical winding orientation: ensure counter-clockwise around loop's main axis (positive Y / outward normal)
    let signedAreaY = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i].pos;
      const b = pts[(i + 1) % pts.length].pos;
      signedAreaY += (a.x - cx) * (b.z - cz) - (b.x - cx) * (a.z - cz);
    }
    if (signedAreaY > 0) {
      pts.reverse();
    }

    // Smooth polyline lightly (1 Laplacian pass) so Marching Triangles staircase vanishes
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

    loops.push({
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
    });
  }

  return loops;
}

/**
 * Compute minimum 3D Euclidean distance between two sampled closed iso-loops.
 */
function minDistanceBetweenLoops(a: IsoLoop, b: IsoLoop): number {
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
 * Resample a closed 3D polyline uniformly by arc length into exactly `count` points,
 * aligned so index 0 starts closest to `alignRef` (minimizes seam twist between consecutive rounds!).
 */
function resampleLoopUniform(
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

  // Pick arc-length offset minimizing distance to alignRef (keeps stitch seam aligned cleanly!)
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
    // Binary search segment containing target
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
 * Compile an arbitrary watertight 3D triangle mesh into a multi-branch CSN v1/v2 Crochet Pattern
 * via Geodesic/Harmonic Time Field + Marching Triangles + Reeb Graph Split/Merge + BLO & Adaptive HeightOps.
 */
export function compileMeshGeodesicReeb(
  parsed: ParsedMeshSummary,
  gauge: YarnGauge,
  heightCm: number,
  staggered: boolean,
  direction: GrowthDirection,
  baseYarnColor: string,
  openTop: boolean,
  carrierOverrides: Record<number, string> = {},
  stitchOverrides: Record<number, StitchHeightOp> = {},
  roundJoinMode: RoundJoinMode = 'spiral',
  anchorOverrides: Record<number, StitchAnchor> = {},
): CrochetPatternResult | null {
  if (!parsed.normalizedVertices || !parsed.triangles || parsed.triangles.length < 12) {
    return null;
  }

  const welded = weldMeshAndBuildAdjacency(parsed.normalizedVertices, parsed.triangles);
  if (welded.verts.length < 12 || welded.tris.length < 12) {
    return null;
  }

  const { field, maxGeodesicNorm } = computeGeodesicHarmonicField(welded, direction);
  const maxGeodesicCm = Math.max(maxGeodesicNorm * heightCm, heightCm * 0.9);
  const numLevels = Math.max(8, Math.min(48, Math.round(maxGeodesicCm / gauge.rowHeightCm)));
  const rowStepNorm = maxGeodesicNorm / numLevels;
  const minPerimeterNorm = (gauge.stitchWidthCm * 4.2) / Math.max(heightCm, 1);

  const nextLoopIdRef = { id: 0 };
  const levels: IsoLoop[][] = [];

  for (let lv = 0; lv < numLevels; lv++) {
    // Sample iso-values strictly inside (0.035 .. 0.975) so caps and rims yield crisp closed loops
    const isoVal = 0.035 + (lv / Math.max(1, numLevels - 1)) * (openTop ? 0.94 : 0.93);
    const extracted = extractIsoLoopsAtLevel(
      welded,
      field,
      isoVal,
      lv,
      nextLoopIdRef,
      minPerimeterNorm,
    );
    if (extracted.length > 0) {
      levels.push(extracted);
    }
  }

  if (levels.length < 4) {
    return null;
  }

  // 1. Build Reeb Graph level-to-level parent/child links (detecting Split & Merge!)
  const loopById = new Map<number, IsoLoop>();
  for (const lv of levels) {
    for (const lp of lv) loopById.set(lp.id, lp);
  }

  const linkThreshold = Math.max(rowStepNorm * 2.8, 0.14);
  for (let k = 1; k < levels.length; k++) {
    const prevLoops = levels[k - 1];
    const currLoops = levels[k];

    // Precompute distance matrix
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

    // Every curr connects to its closest prev within threshold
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

    // Every prev with no child connects to its closest curr within threshold (captures Merge!)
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

  // 1b. Reeb Graph Persistence Pruning:
  // Remove transient low-persistence saddle bubbles (chains of <= 3 levels that split from a parent
  // and immediately re-merge into a descendant while carrying < 28% of the sibling contour perimeter)
  // as well as 1-level micro-stubs/seeds at rims or smooth SDF junctions.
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
  while (prunedAny && prunePass < 6) {
    prunedAny = false;
    prunePass++;

    // Pass A: Multi-level low-persistence split->merge bubble chains (up to 3 levels)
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
        if (startLoop.perimeterNorm >= maxPerimAtStart * 0.32) continue;

        // Follow 1-to-1 chain forward up to 3 levels to see if it re-merges into a shared descendant
        const chain: IsoLoop[] = [startLoop];
        let curr = startLoop;
        let isShortBubble = false;

        while (chain.length <= 3) {
          if (curr.childLoopIds.length !== 1) break;
          const next = loopById.get(curr.childLoopIds[0]);
          if (!next) break;
          if (next.parentLoopIds.length > 1) {
            // Re-merged into a node with another incoming branch!
            isShortBubble = true;
            break;
          }
          if (chain.length === 3) break;
          chain.push(next);
          curr = next;
        }

        if (isShortBubble) {
          // Verify every level in the bubble has a larger surviving sibling contour
          let safeToPrune = true;
          for (const node of chain) {
            const nodeLevel = levels.find((arr) => arr.some((x) => x.id === node.id));
            if (!nodeLevel || nodeLevel.length <= 1) {
              safeToPrune = false;
              break;
            }
            const levelMax = Math.max(...nodeLevel.map((x) => x.perimeterNorm));
            if (node.perimeterNorm >= levelMax * 0.32) {
              safeToPrune = false;
              break;
            }
          }
          if (safeToPrune) {
            for (const node of chain) bubbleRemove.add(node.id);
          }
        }
      }
    }

    if (bubbleRemove.size > 0) {
      removeLoopIds(bubbleRemove);
      prunedAny = true;
      continue;
    }

    // Pass B: 1-level micro-stubs and isolated micro-seeds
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
        removeLoopIds(toRemove);
        prunedAny = true;
      }
    }
  }

  // 2. Assign Reeb Branch IDs cleanly
  let nextBranchId = 0;
  const branchParents = new Map<number, Set<number>>();
  const branchChildren = new Map<number, Set<number>>();
  const ensureBranch = (bid: number) => {
    if (!branchParents.has(bid)) branchParents.set(bid, new Set());
    if (!branchChildren.has(bid)) branchChildren.set(bid, new Set());
  };

  for (const lv of levels) {
    for (const lp of lv) {
      if (lp.parentLoopIds.length === 0) {
        // Root / new seed branch
        lp.branchId = nextBranchId++;
        ensureBranch(lp.branchId);
      } else if (lp.parentLoopIds.length === 1) {
        const p = loopById.get(lp.parentLoopIds[0])!;
        if (p.childLoopIds.length === 1) {
          // 1 -> 1 continuation
          lp.branchId = p.branchId;
        } else {
          // 1 -> N SPLIT: spawn distinct child branch IDs
          lp.branchId = nextBranchId++;
          ensureBranch(lp.branchId);
          ensureBranch(p.branchId);
          branchParents.get(lp.branchId)!.add(p.branchId);
          branchChildren.get(p.branchId)!.add(lp.branchId);
        }
      } else {
        // N -> 1 MERGE: spawn merged continuation branch (or adopt largest parent branch)
        lp.branchId = nextBranchId++;
        ensureBranch(lp.branchId);
        for (const pid of lp.parentLoopIds) {
          const p = loopById.get(pid)!;
          ensureBranch(p.branchId);
          branchParents.get(lp.branchId)!.add(p.branchId);
          branchChildren.get(p.branchId)!.add(lp.branchId);
        }
      }
    }
  }

  // Assign readable branch labels & subtle palette differentiation for secondary branches
  const branchCount = nextBranchId;
  const branchLabelMap = new Map<number, string>();
  const branchColorMap = new Map<number, string>();
  for (let b = 0; b < branchCount; b++) {
    const parents = branchParents.get(b)?.size ?? 0;
    const children = branchChildren.get(b)?.size ?? 0;
    if (b === 0) {
      branchLabelMap.set(b, branchCount === 1 ? '主体' : parents === 0 && children === 0 ? '主体' : '主干 B0');
      branchColorMap.set(b, baseYarnColor);
    } else if (parents > 1) {
      branchLabelMap.set(b, `合流躯干 B${b}`);
      branchColorMap.set(b, baseYarnColor);
    } else if (parents === 1) {
      branchLabelMap.set(b, `分支 B${b}`);
      branchColorMap.set(b, BRANCH_PALETTE[b % BRANCH_PALETTE.length]);
    } else {
      branchLabelMap.set(b, `起针枝 B${b}`);
      branchColorMap.set(b, BRANCH_PALETTE[b % BRANCH_PALETTE.length]);
    }
  }

  // 3. Compile IsoLoops (ordered by levelIndex asc, branchId asc) into CrochetRounds & StitchNodes
  const orderedLoops: IsoLoop[] = [];
  for (const lv of levels) {
    const sortedLv = [...lv].sort((a, b) => a.branchId - b.branchId || a.centroid.x - b.centroid.x);
    orderedLoops.push(...sortedLv);
  }

  const sceneScale = 2.2 / Math.max(heightCm, 1);
  const rounds: CrochetRound[] = [];
  const loopToRound = new Map<number, CrochetRound>();
  const events: TopologyEvent[] = [];
  const recordedSplits = new Set<number>();

  let stitchGlobalId = 0;
  let maxWidthCm = 0;

  for (let rIdx = 0; rIdx < orderedLoops.length; rIdx++) {
    const isoLoop = orderedLoops[rIdx];
    const perimCm = isoLoop.perimeterNorm * heightCm;
    const meanRadiusCm = perimCm / (Math.PI * 2);
    if (meanRadiusCm * 2 > maxWidthCm) maxWidthCm = meanRadiusCm * 2;

    const parentLoops = isoLoop.parentLoopIds
      .map((pid) => loopById.get(pid)!)
      .filter((p) => p && loopToRound.has(p.id));

    const branchColor = branchColorMap.get(isoLoop.branchId) ?? baseYarnColor;
    const branchLabel = branchLabelMap.get(isoLoop.branchId) ?? `B${isoLoop.branchId}`;

    // Gather parent stitch pool (ensuring strict DAG order: parent.roundIndex < rIdx)
    let parentStitchesPool: StitchNode[] = [];
    let isSplitChild = false;
    let isMergeChild = false;

    if (parentLoops.length === 1) {
      const pLoop = parentLoops[0];
      const pRound = loopToRound.get(pLoop.id)!;
      if (pLoop.childLoopIds.length > 1) {
        isSplitChild = true;
        // Partition parent stitches across sibling split branches by nearest 3D sample point (single source of truth)
        const siblings = pLoop.childLoopIds.map((cid) => loopById.get(cid)!).filter(Boolean);
        const partitionBySibling = new Map<number, StitchNode[]>();
        for (const sib of siblings) partitionBySibling.set(sib.id, []);

        for (const pst of pRound.stitches) {
          const pVec: Vec3 = {
            x: pst.position[0] / (heightCm * sceneScale),
            y: pst.position[1] / (heightCm * sceneScale),
            z: pst.position[2] / (heightCm * sceneScale),
          };
          let bestSibId = siblings[0]?.id ?? isoLoop.id;
          let bestD = Infinity;
          for (const sib of siblings) {
            const step = Math.max(1, Math.floor(sib.points.length / 12));
            for (let k = 0; k < sib.points.length; k += step) {
              const sp = sib.points[k].pos;
              const d = Math.hypot(pVec.x - sp.x, pVec.y - sp.y, pVec.z - sp.z);
              if (d < bestD) {
                bestD = d;
                bestSibId = sib.id;
              }
            }
          }
          partitionBySibling.get(bestSibId)?.push(pst);
        }

        // Order this sibling's parent pool cyclically so cross-seam attachments flow continuously (e.g. 27, 28, 1..11)
        const rawPool = partitionBySibling.get(isoLoop.id) ?? [];
        const stitchByOneBased = new Map<number, StitchNode>();
        for (const st of pRound.stitches) stitchByOneBased.set(st.indexInRound + 1, st);
        const ownCircular = buildCircularParentIntervals(
          rawPool.map((st) => st.indexInRound + 1),
          pRound.stitchCount,
        );
        parentStitchesPool = ownCircular.parentStitchIndices
          .map((idx1) => stitchByOneBased.get(idx1))
          .filter((st): st is StitchNode => Boolean(st));

        if (!recordedSplits.has(pLoop.id)) {
          recordedSplits.add(pLoop.id);
          const childBranches = siblings.map((s) => s.branchId);
          const attachments: BranchAttachment[] = siblings.map((sib) => {
            const pool = partitionBySibling.get(sib.id) ?? [];
            const circ = buildCircularParentIntervals(
              pool.map((st) => st.indexInRound + 1),
              pRound.stitchCount,
            );
            const lbl = branchLabelMap.get(sib.branchId) ?? `B${sib.branchId}`;
            return {
              childBranchId: sib.branchId,
              childBranchLabel: lbl,
              parentRoundNumber: pRound.roundNumber,
              parentRoundStitchCount: pRound.stitchCount,
              parentStitchIndices: circ.parentStitchIndices,
              intervals: circ.intervals,
              wrapsAround: circ.wrapsAround,
              stitchCount: circ.parentStitchIndices.length,
            };
          });

          const rangeParts = attachments.map((att, idx) => {
            const rangeStr = formatAttachmentIntervalsCn(
              att.intervals,
              att.wrapsAround,
              att.stitchCount,
            );
            const startIdx = att.intervals[0]?.start ?? 1;
            return idx === 0
              ? `主线继续钩 ${att.childBranchLabel}（承接 R${pRound.roundNumber} ${rangeStr} + 2ch 链桥成环）`
              : `${att.childBranchLabel} 留线后于 R${pRound.roundNumber} 第 ${startIdx} 针处重新接线（承接 R${pRound.roundNumber} ${rangeStr}，并挑 2ch 链桥背侧成环）`;
          });

          events.push({
            kind: 'split',
            roundNumber: rIdx + 1,
            branchId: pLoop.branchId,
            relatedBranchIds: childBranches,
            bridgeStitches: 2,
            attachments,
            note: `分叉 Split：${branchLabelMap.get(pLoop.branchId)} 分裂为 ${childBranches.map((cb) => branchLabelMap.get(cb)).join(' + ')}（链桥 2 ch 隔断）`,
            actionDetail: `在 R${pRound.roundNumber}（${pRound.stitchCount} 针）完成后：${rangeParts.join('；')}。`,
          });
        }
      } else {
        parentStitchesPool = pRound.stitches;
      }
    } else if (parentLoops.length > 1) {
      isMergeChild = true;
      const mergeParts: string[] = [];
      for (const pl of parentLoops) {
        const pr = loopToRound.get(pl.id)!;
        parentStitchesPool.push(...pr.stitches);
        mergeParts.push(`${branchLabelMap.get(pl.branchId) ?? `B${pl.branchId}`}（R${pr.roundNumber}，${pr.stitchCount} 针）`);
      }
      // Order merged parent pool around merged loop centroid so angular pairing stays coherent
      const cxScene = isoLoop.centroid.x * heightCm * sceneScale;
      const czScene = isoLoop.centroid.z * heightCm * sceneScale;
      parentStitchesPool.sort(
        (a, b) =>
          Math.atan2(a.position[2] - czScene, a.position[0] - cxScene) -
          Math.atan2(b.position[2] - czScene, b.position[0] - cxScene),
      );

      events.push({
        kind: 'merge',
        roundNumber: rIdx + 1,
        branchId: isoLoop.branchId,
        relatedBranchIds: parentLoops.map((p) => p.branchId),
        bridgeStitches: 2,
        note: `合流 Merge：${parentLoops.map((p) => branchLabelMap.get(p.branchId)).join(' + ')} 边钩边连合并为 ${branchLabel}`,
        actionDetail: `将 ${mergeParts.join(' 与 ')} 贴合对齐，用 2 针引拔/链桥桥接首尾，沿外圈连续挑钩合并为 ${branchLabel}（R${rIdx + 1}）。`,
      });
    }

    // Determine target stitch count
    let targetCount = Math.max(6, Math.round(perimCm / gauge.stitchWidthCm));
    const isSeedRound = parentStitchesPool.length === 0;
    const isOpenRimSeed = isSeedRound && openTop && direction === 'top-down';
    if (isSeedRound && !isOpenRimSeed) {
      targetCount = Math.max(6, Math.min(12, Math.round(perimCm / gauge.stitchWidthCm)));
    }
    // Use exact parent pool length so parent fan-out never exceeds 2x without silent edge stripping
    const prevCount = isSeedRound ? 0 : parentStitchesPool.length;

    // Detect sharp geometric crease (>55 deg meridional normal turn from parent) -> automatic BLO anchor!
    // Uses average per-point vertical normal turn (never cancels around circular cylinders like meanNormal)
    let anchor: StitchAnchor = 'both';
    if (parentLoops.length === 1 && !isSplitChild) {
      const pLoop = parentLoops[0];
      let pNy = 0;
      for (const pt of pLoop.points) pNy += pt.normal.y;
      pNy /= Math.max(1, pLoop.points.length);

      let cNy = 0;
      for (const pt of isoLoop.points) cNy += pt.normal.y;
      cNy /= Math.max(1, isoLoop.points.length);

      const pTilt = Math.asin(Math.max(-1, Math.min(1, pNy)));
      const cTilt = Math.asin(Math.max(-1, Math.min(1, cNy)));
      const angleDeg = (Math.abs(cTilt - pTilt) * 180) / Math.PI;
      if (angleDeg > 55) {
        anchor = 'BLO';
        events.push({
          kind: 'crease_blo',
          roundNumber: rIdx + 1,
          branchId: isoLoop.branchId,
          relatedBranchIds: [isoLoop.branchId],
          note: `法向折角 ${Math.round(angleDeg)}° → 自动切换 BLO（仅挑后半针）立起硬折角`,
        });
      }
    }

    const { operations, actualCount, curvatureWarning, incCount, decCount } = scheduleRoundOperations(
      prevCount,
      targetCount,
      isSeedRound ? 0 : rIdx,
      staggered,
      isOpenRimSeed,
    );

    const alignRef =
      parentStitchesPool.length > 0
        ? {
            x: parentStitchesPool[0].position[0] / (heightCm * sceneScale),
            y: parentStitchesPool[0].position[1] / (heightCm * sceneScale),
            z: parentStitchesPool[0].position[2] / (heightCm * sceneScale),
          }
        : undefined;

    const sampledPts = resampleLoopUniform(isoLoop.points, actualCount, alignRef);

    // Map each generated stitch to its parent(s) from parentStitchesPool
    const expandedKinds: StitchKind[] = [];
    const expandedParents: number[][] = [];
    if (isSeedRound) {
      for (let i = 0; i < actualCount; i++) {
        expandedKinds.push('MR');
        expandedParents.push([]);
      }
    } else {
      let pCur = 0;
      const pLen = parentStitchesPool.length;
      for (const op of operations) {
        const p0 = parentStitchesPool[pCur % pLen];
        if (op === 'inc') {
          expandedKinds.push('inc', 'inc');
          expandedParents.push([p0.id], [p0.id]);
          pCur += 1;
        } else if (op === 'dec') {
          const p1 = parentStitchesPool[(pCur + 1) % pLen];
          expandedKinds.push('dec');
          expandedParents.push(p0.id === p1.id ? [p0.id] : [p0.id, p1.id]);
          pCur += 2;
        } else {
          expandedKinds.push('sc');
          expandedParents.push([p0.id]);
          pCur += 1;
        }
      }
    }

    // Measure local 3D spacing to parents to detect curved sections needing adaptive heightOp (slst/sc/hdc/dc)
    const parentPosById = new Map<number, [number, number, number]>();
    for (const ps of parentStitchesPool) parentPosById.set(ps.id, ps.position);

    const ratios: number[] = [];
    const rawCoords: Array<[number, number, number]> = sampledPts.map((sp) => [
      sp.pos.x * heightCm * sceneScale,
      Math.max(0.025, sp.pos.y * heightCm * sceneScale),
      sp.pos.z * heightCm * sceneScale,
    ]);

    let minRatio = Infinity;
    let maxRatio = -Infinity;
    for (let i = 0; i < actualCount; i++) {
      const pids = expandedParents[i];
      if (pids.length > 0 && parentPosById.has(pids[0])) {
        const pp = parentPosById.get(pids[0])!;
        const cp = rawCoords[i];
        const distCm = Math.hypot(cp[0] - pp[0], cp[1] - pp[1], cp[2] - pp[2]) / sceneScale;
        const rVal = distCm / gauge.rowHeightCm;
        ratios.push(rVal);
        if (rVal < minRatio) minRatio = rVal;
        if (rVal > maxRatio) maxRatio = rVal;
      } else {
        ratios.push(1.0);
      }
    }
    const useAdaptiveHeight = !isSeedRound && !isSplitChild && !isMergeChild && maxRatio - minRatio > 0.42;

    const stitches: StitchNode[] = [];
    for (let i = 0; i < actualCount; i++) {
      const cur = rawCoords[i];
      const next = rawCoords[(i + 1) % actualCount];
      const txRaw = next[0] - cur[0];
      const tyRaw = next[1] - cur[1];
      const tzRaw = next[2] - cur[2];
      const tLen = Math.hypot(txRaw, tyRaw, tzRaw) || 1;

      const sp = sampledPts[i];
      const loopId = stitchGlobalId++;

      let autoHeightOp: StitchHeightOp = 'sc';
      if (useAdaptiveHeight) {
        const rv = ratios[i];
        if (rv < 0.62) autoHeightOp = 'slst';
        else if (rv > 1.52) autoHeightOp = 'dc';
        else if (rv > 1.24) autoHeightOp = 'hdc';
      }

      const finalHeightOp: StitchHeightOp = stitchOverrides[loopId] ?? autoHeightOp;
      const overrideColor = carrierOverrides[loopId];
      const finalAnchor: StitchAnchor = anchorOverrides[loopId] ?? anchor;

      stitches.push({
        id: loopId,
        roundIndex: rIdx,
        indexInRound: i,
        branchId: isoLoop.branchId,
        kind: expandedKinds[i] ?? 'sc',
        heightOp: finalHeightOp,
        anchor: finalAnchor,
        position: cur,
        normal: [sp.normal.x, sp.normal.y, sp.normal.z],
        tangent: [txRaw / tLen, tyRaw / tLen, tzRaw / tLen],
        parentIds: expandedParents[i] ?? [],
        childIds: [],
        color: overrideColor ?? branchColor,
        hasColorOverride: Boolean(overrideColor),
      });
    }

    const roundAnchor: StitchAnchor =
      stitches.length > 0 && stitches.every((s) => s.anchor === 'BLO')
        ? 'BLO'
        : stitches.length > 0 && stitches.every((s) => s.anchor === 'FLO')
          ? 'FLO'
          : 'both';

    // Single-source-of-truth notation directly from final StitchNodes (reflects adaptive T/F/SL, anchors, joinMode & user edits!)
    const baseNotation = formatRoundFromStitches(
      operations,
      stitches,
      isSeedRound ? 0 : rIdx,
      {
        foundationMode: isOpenRimSeed ? 'open_chain' : 'magic_ring',
        roundJoinMode,
        roundAnchor,
      },
    );
    const prefixCn = [
      branchCount > 1 ? `[${branchLabel}]` : '',
      isSplitChild ? '分叉起针:' : '',
      isMergeChild ? '边钩边连:' : '',
      useAdaptiveHeight ? '变高适配:' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const prefixUs = [
      branchCount > 1 ? `[${branchLabel}]` : '',
      isSplitChild ? 'Split:' : '',
      isMergeChild ? 'Join:' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const roundObj: CrochetRound = {
      roundNumber: rIdx + 1,
      stitchCount: actualCount,
      prevStitchCount: prevCount,
      yScene: isoLoop.centroid.y * heightCm * sceneScale,
      meanRadiusScene: meanRadiusCm * sceneScale,
      perimeterCm: Number(perimCm.toFixed(1)),
      color: branchColor,
      branchId: isoLoop.branchId,
      branchLabel,
      anchor: roundAnchor,
      joinMode: roundJoinMode,
      foundationMode: isSeedRound ? (isOpenRimSeed ? 'open_chain' : 'magic_ring') : undefined,
      operations,
      cnText: prefixCn ? `${prefixCn} ${baseNotation.cnText}` : baseNotation.cnText,
      usText: prefixUs ? `${prefixUs} ${baseNotation.usText}` : baseNotation.usText,
      curvatureWarning,
      incCount,
      decCount,
      stitches,
    };

    rounds.push(roundObj);
    loopToRound.set(isoLoop.id, roundObj);
  }

  // 4. Build explicit CSN Block 2 structures (loops, Wale loopEdges, Course yarnPath, Stitch-Mesh faces, openLoops)
  const allLoops: StitchNode[] = [];
  const stitchById = new Map<number, StitchNode>();
  const yarnPath: number[] = [];
  for (const rd of rounds) {
    for (const st of rd.stitches) {
      allLoops.push(st);
      stitchById.set(st.id, st);
      yarnPath.push(st.id);
    }
  }

  const loopEdges: LoopEdge[] = [];
  for (const lp of allLoops) {
    for (const pid of lp.parentIds) {
      const parent = stitchById.get(pid);
      if (!parent) continue;
      parent.childIds.push(lp.id);
      const isCrossBranch = parent.branchId !== lp.branchId;
      const edgeKind = isCrossBranch
        ? 'join'
        : lp.kind === 'inc'
          ? 'inc'
          : lp.kind === 'dec'
            ? 'dec'
            : 'sc';
      loopEdges.push({ parentId: pid, childId: lp.id, kind: edgeKind });
    }
  }

  // Derive Stitch-Mesh faces on 1->1 continuing rounds
  const faces: StitchMeshFace[] = [];
  let faceId = 0;
  for (const isoLoop of orderedLoops) {
    if (isoLoop.parentLoopIds.length !== 1) continue;
    const pLoop = loopById.get(isoLoop.parentLoopIds[0]);
    if (!pLoop || pLoop.childLoopIds.length !== 1) continue;
    const rd = loopToRound.get(isoLoop.id);
    const prevRd = loopToRound.get(pLoop.id);
    if (!rd || !prevRd) continue;

    let stCursor = 0;
    let pCursor = 0;
    for (const op of rd.operations) {
      if (op === 'inc') {
        const c0 = rd.stitches[stCursor];
        const c1 = rd.stitches[stCursor + 1];
        const cNext = rd.stitches[(stCursor + 2) % rd.stitches.length];
        const p0 = prevRd.stitches[pCursor % prevRd.stitches.length];
        const p1 = prevRd.stitches[(pCursor + 1) % prevRd.stitches.length];
        if (c0 && c1 && cNext && p0 && p1) {
          faces.push({
            id: faceId++,
            roundIndex: rd.roundNumber - 1,
            kind: 'pentagon',
            loopIds: [p0.id, p1.id, cNext.id, c1.id, c0.id],
          });
        }
        stCursor += 2;
        pCursor += 1;
      } else if (op === 'dec') {
        const c0 = rd.stitches[stCursor];
        const p0 = prevRd.stitches[pCursor % prevRd.stitches.length];
        const p1 = prevRd.stitches[(pCursor + 1) % prevRd.stitches.length];
        if (c0 && p0 && p1) {
          faces.push({
            id: faceId++,
            roundIndex: rd.roundNumber - 1,
            kind: 'triangle',
            loopIds: [p0.id, p1.id, c0.id],
          });
        }
        stCursor += 1;
        pCursor += 2;
      } else {
        const c0 = rd.stitches[stCursor];
        const cNext = rd.stitches[(stCursor + 1) % rd.stitches.length];
        const p0 = prevRd.stitches[pCursor % prevRd.stitches.length];
        const pNext = prevRd.stitches[(pCursor + 1) % prevRd.stitches.length];
        if (c0 && cNext && p0 && pNext) {
          faces.push({
            id: faceId++,
            roundIndex: rd.roundNumber - 1,
            kind: 'quad',
            loopIds: [p0.id, pNext.id, cNext.id, c0.id],
          });
        }
        stCursor += 1;
        pCursor += 1;
      }
    }
  }

  const openLoops = allLoops.filter((lp) => lp.childIds.length === 0).map((lp) => lp.id);
  const validation = validateCrochetGraph(allLoops, loopEdges, faces, openLoops);

  // Branch summaries
  const branches: ReebBranchSummary[] = [];
  for (let b = 0; b < branchCount; b++) {
    const bRounds = rounds.filter((r) => r.branchId === b);
    if (bRounds.length === 0) continue;
    branches.push({
      id: b,
      label: branchLabelMap.get(b) ?? `B${b}`,
      roundCount: bRounds.length,
      stitchCount: bRounds.reduce((s, r) => s + r.stitchCount, 0),
      parentBranchIds: Array.from(branchParents.get(b) ?? []),
      childBranchIds: Array.from(branchChildren.get(b) ?? []),
      color: branchColorMap.get(b) ?? baseYarnColor,
    });
  }

  const heightYarnMultiplier = (op: StitchHeightOp) =>
    op === 'slst' ? 0.52 : op === 'dc' ? 1.55 : op === 'hdc' ? 1.28 : 1.0;

  const totalStitches = allLoops.length;
  const totalYarnCm = allLoops.reduce(
    (sum, lp) => sum + gauge.yarnPerStitchCm * heightYarnMultiplier(lp.heightOp),
    0,
  );
  const estimatedYarnMeters = Number((totalYarnCm / 100).toFixed(1));
  const estimatedYarnGrams = Number((estimatedYarnMeters * gauge.gramsPerMeter).toFixed(1));
  const estimatedMinutes = Math.max(10, Math.round(totalStitches / 14));
  const warningRounds = rounds.filter((r) => r.curvatureWarning).map((r) => r.roundNumber);

  const colorMap = new Map<string, { stitches: number; cm: number }>();
  for (const lp of allLoops) {
    const prev = colorMap.get(lp.color) ?? { stitches: 0, cm: 0 };
    prev.stitches += 1;
    prev.cm += gauge.yarnPerStitchCm * heightYarnMultiplier(lp.heightOp);
    colorMap.set(lp.color, prev);
  }
  const colorSummary = Array.from(colorMap.entries()).map(([color, data]) => ({
    color,
    stitches: data.stitches,
    meters: Number((data.cm / 100).toFixed(1)),
  }));

  const splitCount = events.filter((e) => e.kind === 'split').length;
  const mergeCount = events.filter((e) => e.kind === 'merge').length;
  const bloCount = events.filter((e) => e.kind === 'crease_blo').length;
  const diagnostics: string[] = [
    `测地调和场 + Reeb Graph：识别 ${branches.length} 条分支（${splitCount} 处分叉 · ${mergeCount} 处合流 · ${bloCount} 处 BLO 折角）`,
  ];

  const csn: CSNContainer = {
    block1_metadata: {
      schemaVersion: 'CSN-v1',
      constructionMode: 'geodesic_reeb',
      crochetMode: openTop ? 'openVessel' : 'amigurumi',
      foundationMode: rounds[0]?.foundationMode ?? 'magic_ring',
      roundJoinMode,
      direction,
      openTop,
      gaugeId: gauge.id,
      carrierOverrides: { ...carrierOverrides },
      stitchOverrides: { ...stitchOverrides },
      anchorOverrides: { ...anchorOverrides },
      diagnostics,
    },
    block2_structures: {
      loops: allLoops,
      loopEdges,
      yarnPath,
      faces,
      openLoops,
      branches,
      events,
    },
    validation,
  };

  const result: CrochetPatternResult = {
    title: parsed.name.replace(/\.(obj|stl)$/i, ''),
    subtitle: `测地 Reeb 网格 · ${branches.length} 分支 · ${parsed.triangleCount.toLocaleString()} 面`,
    heightCm,
    maxWidthCm: Number(maxWidthCm.toFixed(1)),
    gauge,
    staggered,
    direction,
    rounds,
    totalStitches,
    estimatedYarnMeters,
    estimatedYarnGrams,
    estimatedMinutes,
    warningRounds,
    colorSummary,
    accents: [],
    referenceMeshPositions: parsed.normalizedPositions,
    csn,
  };

  result.craftAudit = auditCrochetCraft(result);
  return result;
}
