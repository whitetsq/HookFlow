/**
 * Procedural watertight 3D benchmark meshes built via Surface Nets over Signed Distance Fields (SDF).
 * Generates authentic Wavefront .OBJ strings for testing real multi-branch (Split) and Genus-1 (Split+Merge)
 * geodesic Reeb Graph crochet algorithms without requiring external mesh assets.
 */

type SdfFn = (x: number, y: number, z: number) => number;

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function sdEllipsoid(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  const pz = (z - cz) / rz;
  const k0 = Math.hypot(px, py, pz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / rx, py / ry, pz / rz);
  return (k0 * (k0 - 1)) / Math.max(k1, 1e-6);
}

function sdCapsule(
  x: number,
  y: number,
  z: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const pax = x - ax;
  const pay = y - ay;
  const paz = z - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz || 1e-6;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / denom));
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdCylinder(
  x: number,
  y: number,
  z: number,
  cx: number,
  cz: number,
  yMin: number,
  yMax: number,
  r: number,
): number {
  const dr = Math.hypot(x - cx, z - cz) - r;
  const dy = Math.max(yMin - y, y - yMax);
  const outside = Math.hypot(Math.max(dr, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dr, dy), 0);
  return outside + inside;
}

function sdTorusArcXY(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  majorR: number,
  minorR: number,
  backLimitX = cx - 0.14,
): number {
  // Half-torus handle protruding toward +X in XY plane, capped cleanly inside the cup wall at backLimitX
  const dx = Math.max(0, x - cx);
  const backExcess = Math.max(0, backLimitX - x);
  const dy = y - cy;
  const qx = Math.hypot(dx, dy) - majorR;
  return Math.hypot(qx, z, backExcess) - minorR;
}

/**
 * Naive Surface Nets isosurface extractor: produces a guaranteed watertight manifold triangle mesh
 * from any smooth 3D signed distance field (negative inside, positive outside).
 */
function extractSurfaceNetsObj(
  sdf: SdfFn,
  bounds: { min: [number, number, number]; max: [number, number, number] },
  res: [number, number, number],
  headerName: string,
): string {
  const [nx, ny, nz] = res;
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  const dz = (maxZ - minZ) / (nz - 1);

  const gridIdx = (ix: number, iy: number, iz: number) => (iz * ny + iy) * nx + ix;
  const vals = new Float32Array(nx * ny * nz);

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * dz;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * dy;
      for (let ix = 0; ix < nx; ix++) {
        const x = minX + ix * dx;
        vals[gridIdx(ix, iy, iz)] = sdf(x, y, z);
      }
    }
  }

  const cellIdx = (ix: number, iy: number, iz: number) => (iz * (ny - 1) + iy) * (nx - 1) + ix;
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const vertices: Array<[number, number, number]> = [];

  const cubeCorners: Array<[number, number, number]> = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const cubeEdges: Array<[number, number]> = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  // 1. Place one dual vertex per sign-changing cell at average edge-crossing point
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        let mask = 0;
        const cv = new Float32Array(8);
        for (let c = 0; c < 8; c++) {
          const [ox, oy, oz] = cubeCorners[c];
          const v = vals[gridIdx(ix + ox, iy + oy, iz + oz)];
          cv[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (const [e0, e1] of cubeEdges) {
          const v0 = cv[e0];
          const v1 = cv[e1];
          if ((v0 < 0) === (v1 < 0)) continue;
          const t = v0 / (v0 - v1);
          const c0 = cubeCorners[e0];
          const c1 = cubeCorners[e1];
          sx += ix + c0[0] + (c1[0] - c0[0]) * t;
          sy += iy + c0[1] + (c1[1] - c0[1]) * t;
          sz += iz + c0[2] + (c1[2] - c0[2]) * t;
          count++;
        }
        if (count > 0) {
          cellVert[cellIdx(ix, iy, iz)] = vertices.length;
          vertices.push([
            minX + (sx / count) * dx,
            minY + (sy / count) * dy,
            minZ + (sz / count) * dz,
          ]);
        }
      }
    }
  }

  // 2. Emit 1 quad (2 triangles) per interior sign-changing grid edge
  const triangles: Array<[number, number, number]> = [];
  const emitQuad = (v0: number, v1: number, v2: number, v3: number, flip: boolean) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (flip) {
      triangles.push([v0, v2, v1], [v0, v3, v2]);
    } else {
      triangles.push([v0, v1, v2], [v0, v2, v3]);
    }
  };

  for (let iz = 1; iz < nz - 1; iz++) {
    for (let iy = 1; iy < ny - 1; iy++) {
      for (let ix = 1; ix < nx - 1; ix++) {
        const vBase = vals[gridIdx(ix, iy, iz)];
        const insideBase = vBase < 0;

        // X-edge: (ix, iy, iz) -> (ix+1, iy, iz)
        if (ix < nx - 2) {
          const insideNext = vals[gridIdx(ix + 1, iy, iz)] < 0;
          if (insideBase !== insideNext) {
            emitQuad(
              cellVert[cellIdx(ix, iy - 1, iz - 1)],
              cellVert[cellIdx(ix, iy, iz - 1)],
              cellVert[cellIdx(ix, iy, iz)],
              cellVert[cellIdx(ix, iy - 1, iz)],
              !insideBase,
            );
          }
        }

        // Y-edge: (ix, iy, iz) -> (ix, iy+1, iz)
        if (iy < ny - 2) {
          const insideNext = vals[gridIdx(ix, iy + 1, iz)] < 0;
          if (insideBase !== insideNext) {
            emitQuad(
              cellVert[cellIdx(ix - 1, iy, iz - 1)],
              cellVert[cellIdx(ix - 1, iy, iz)],
              cellVert[cellIdx(ix, iy, iz)],
              cellVert[cellIdx(ix, iy, iz - 1)],
              !insideBase,
            );
          }
        }

        // Z-edge: (ix, iy, iz) -> (ix, iy, iz+1)
        if (iz < nz - 2) {
          const insideNext = vals[gridIdx(ix, iy, iz + 1)] < 0;
          if (insideBase !== insideNext) {
            emitQuad(
              cellVert[cellIdx(ix - 1, iy - 1, iz)],
              cellVert[cellIdx(ix, iy - 1, iz)],
              cellVert[cellIdx(ix, iy, iz)],
              cellVert[cellIdx(ix - 1, iy, iz)],
              !insideBase,
            );
          }
        }
      }
    }
  }

  const lines: string[] = [`# ${headerName} (Watertight Surface-Nets Benchmark Mesh)`];
  for (const [x, y, z] of vertices) {
    lines.push(`v ${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)}`);
  }
  for (const [a, b, c] of triangles) {
    lines.push(`f ${a + 1} ${b + 1} ${c + 1}`);
  }
  return lines.join('\n');
}

export interface BenchmarkMeshDescriptor {
  id: string;
  name: string;
  filename: string;
  badge: string;
  heightCm: number;
  defaultColor: string;
  openTop: boolean;
  defaultUseHeatAutoSeed?: boolean;
  buildObj: () => string;
}

/**
 * Multi-branch Genus-0 Bunny Doll (.OBJ):
 * Flat plush belly -> round head -> splits cleanly into Left Ear + Right Ear (1 -> 2 Reeb Split).
 */
export function buildBranchingBunnyObj(): string {
  const sdf: SdfFn = (x, y, z) => {
    const body = sdEllipsoid(x, y, z, 0, 0.28, 0, 0.30, 0.28, 0.27);
    const head = sdEllipsoid(x, y, z, 0, 0.62, 0.01, 0.24, 0.20, 0.22);
    const earL = sdCapsule(x, y, z, -0.14, 0.72, 0, -0.22, 1.08, 0, 0.088);
    const earR = sdCapsule(x, y, z, 0.14, 0.72, 0, 0.22, 1.08, 0, 0.088);
    const torso = smin(body, head, 0.09);
    const ears = Math.min(earL, earR);
    return smin(torso, ears, 0.055);
  };
  return extractSurfaceNetsObj(
    sdf,
    { min: [-0.45, -0.08, -0.4], max: [0.45, 1.24, 0.4] },
    [24, 34, 22],
    'BranchingBunny.obj',
  );
}

/**
 * Genus-1 Handled Mug (.OBJ):
 * Flat-base cylinder mug + curved side handle -> tests BLO sharp base crease,
 * Reeb Split (handle branches off side), AND Reeb Merge (handle rejoins upper wall)!
 */
export function buildHandledMugObj(): string {
  const sdf: SdfFn = (x, y, z) => {
    const cup = sdCylinder(x, y, z, -0.06, 0, 0.04, 0.92, 0.30);
    // Smooth slight bevel on cylinder edges
    const handle = sdTorusArcXY(x, y, z, 0.18, 0.49, 0.24, 0.075);
    return smin(cup, handle, 0.045);
  };
  return extractSurfaceNetsObj(
    sdf,
    { min: [-0.48, -0.06, -0.44], max: [0.60, 1.02, 0.44] },
    [28, 28, 22],
    'HandledMug.obj',
  );
}

/**
 * Two-Legged + Two-Eared Plush Cub (.OBJ):
 * Tests bottom Merge (left leg + right leg merge into torso) AND top Split (head splits into two ears)!
 */
export function buildStandingBearObj(): string {
  const sdf: SdfFn = (x, y, z) => {
    const legL = sdCapsule(x, y, z, -0.17, 0.08, 0, -0.15, 0.30, 0, 0.115);
    const legR = sdCapsule(x, y, z, 0.17, 0.08, 0, 0.15, 0.30, 0, 0.115);
    const belly = sdEllipsoid(x, y, z, 0, 0.46, 0, 0.30, 0.25, 0.25);
    const head = sdEllipsoid(x, y, z, 0, 0.78, 0.01, 0.24, 0.21, 0.22);
    const earL = sdEllipsoid(x, y, z, -0.18, 0.99, 0, 0.095, 0.105, 0.085);
    const earR = sdEllipsoid(x, y, z, 0.18, 0.99, 0, 0.095, 0.105, 0.085);
    const legs = Math.min(legL, legR);
    const body = smin(legs, belly, 0.06);
    const upper = smin(body, head, 0.07);
    return smin(upper, Math.min(earL, earR), 0.045);
  };
  return extractSurfaceNetsObj(
    sdf,
    { min: [-0.44, -0.08, -0.38], max: [0.44, 1.16, 0.38] },
    [24, 34, 20],
    'StandingBear.obj',
  );
}

/**
 * Curved C-Shaped Plush Croissant / Crescent (.OBJ):
 * Horizontal U/C-curved organic body whose belly sits at yMin while both tapered tips curl upward.
 * Demonstrates AmiGo Heat-Method Seed Optimization: naive Y-axis slicing splits through the belly
 * into 2 awkward sideways halves, whereas Heat-Method Auto-Seed discovers the curled tip and
 * slices zero-split circular concentric rounds cleanly from tip to tip along the curved spine.
 */
export function buildCurvedCroissantObj(): string {
  const spinePts: Array<[number, number, number, number]> = [];
  const samples = 22;
  for (let i = 0; i <= samples; i++) {
    const u = i / samples; // 0..1
    const theta = (0.12 + u * 0.76) * Math.PI; // ~21.6deg .. 158.4deg
    const x = Math.cos(theta) * 0.56;
    const y = 0.62 - Math.sin(theta) * 0.38;
    const z = Math.sin((u - 0.5) * Math.PI) * 0.04;
    // Smooth tapered croissant profile: plump middle (r=0.175), rounded tips (r=0.068)
    const taper = Math.sin(u * Math.PI);
    const r = 0.068 + 0.112 * Math.pow(Math.max(0, taper), 0.75);
    spinePts.push([x, y, z, r]);
  }

  const sdf: SdfFn = (x, y, z) => {
    let best = Infinity;
    for (let i = 0; i < spinePts.length - 1; i++) {
      const [ax, ay, az, ar] = spinePts[i];
      const [bx, by, bz, br] = spinePts[i + 1];
      const pax = x - ax;
      const pay = y - ay;
      const paz = z - az;
      const bax = bx - ax;
      const bay = by - ay;
      const baz = bz - az;
      const denom = bax * bax + bay * bay + baz * baz || 1e-6;
      const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / denom));
      const r = ar + (br - ar) * h;
      const d = Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
      if (d < best) best = d;
    }
    return best;
  };

  return extractSurfaceNetsObj(
    sdf,
    { min: [-0.72, 0.0, -0.32], max: [0.72, 0.74, 0.32] },
    [32, 22, 18],
    'CurvedCroissant.obj',
  );
}

export const BENCHMARK_MESHES: BenchmarkMeshDescriptor[] = [
  {
    id: 'branching-bunny',
    name: '双耳小兔',
    filename: 'BranchingBunny.obj',
    badge: '双耳分叉',
    heightCm: 15,
    defaultColor: '#D6B89C',
    openTop: false,
    buildObj: buildBranchingBunnyObj,
  },
  {
    id: 'handled-mug',
    name: '带把马克杯',
    filename: 'HandledMug.obj',
    badge: '杯身+把手',
    heightCm: 12,
    defaultColor: '#3B5582',
    openTop: true,
    buildObj: buildHandledMugObj,
  },
  {
    id: 'standing-bear',
    name: '站立小熊',
    filename: 'StandingBear.obj',
    badge: '双腿+双耳',
    heightCm: 16,
    defaultColor: '#B87B4B',
    openTop: false,
    buildObj: buildStandingBearObj,
  },
  {
    id: 'curved-croissant',
    name: '弯月牛角包',
    filename: 'CurvedCroissant.obj',
    badge: '测地自动寻优',
    heightCm: 11,
    defaultColor: '#C88D4B',
    openTop: false,
    defaultUseHeatAutoSeed: true,
    buildObj: buildCurvedCroissantObj,
  },
];
