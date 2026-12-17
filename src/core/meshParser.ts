import type { MeshCrossSection, ParsedMeshSummary } from './types';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Parse a Wavefront .obj file string into triangle vertices.
 */
export function parseObjTriangles(objText: string): { vertices: Vec3[]; triangles: Array<[number, number, number]> } {
  const vertices: Vec3[] = [];
  const triangles: Array<[number, number, number]> = [];
  const lines = objText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v' && parts.length >= 4) {
      const x = parseFloat(parts[1]);
      const y = parseFloat(parts[2]);
      const z = parseFloat(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        vertices.push({ x, y, z });
      }
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const indices: number[] = [];
      for (let i = 1; i < parts.length; i++) {
        const token = parts[i].split('/')[0];
        let idx = parseInt(token, 10);
        if (!Number.isFinite(idx) || idx === 0) continue;
        if (idx < 0) idx = vertices.length + idx;
        else idx = idx - 1;
        if (idx >= 0 && idx < vertices.length) {
          indices.push(idx);
        }
      }
      // Fan-triangulate polygon faces
      for (let i = 1; i + 1 < indices.length; i++) {
        triangles.push([indices[0], indices[i], indices[i + 1]]);
      }
    }
  }

  return { vertices, triangles };
}

/**
 * Parse an ASCII or binary .stl buffer into triangle vertices.
 */
export function parseStlTriangles(buffer: ArrayBuffer): { vertices: Vec3[]; triangles: Array<[number, number, number]> } {
  const view = new DataView(buffer);
  const isBinary = (() => {
    if (buffer.byteLength < 84) return false;
    const triCount = view.getUint32(80, true);
    const expectedSize = 84 + triCount * 50;
    if (expectedSize === buffer.byteLength) return true;
    const header = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(80, buffer.byteLength)));
    return !header.trimStart().startsWith('solid');
  })();

  const vertices: Vec3[] = [];
  const triangles: Array<[number, number, number]> = [];

  if (isBinary) {
    const triCount = view.getUint32(80, true);
    const maxTris = Math.min(triCount, Math.floor((buffer.byteLength - 84) / 50));
    for (let i = 0; i < maxTris; i++) {
      const offset = 84 + i * 50;
      const base = vertices.length;
      for (let v = 0; v < 3; v++) {
        const vOff = offset + 12 + v * 12;
        vertices.push({
          x: view.getFloat32(vOff, true),
          y: view.getFloat32(vOff + 4, true),
          z: view.getFloat32(vOff + 8, true),
        });
      }
      triangles.push([base, base + 1, base + 2]);
    }
  } else {
    const text = new TextDecoder().decode(buffer);
    const vertexRegex = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
    let match: RegExpExecArray | null;
    while ((match = vertexRegex.exec(text)) !== null) {
      vertices.push({
        x: parseFloat(match[1]),
        y: parseFloat(match[2]),
        z: parseFloat(match[3]),
      });
    }
    for (let i = 0; i + 2 < vertices.length; i += 3) {
      triangles.push([i, i + 1, i + 2]);
    }
  }

  return { vertices, triangles };
}

/**
 * Intersect a triangle with horizontal plane y = planeY, returning a 2D segment in XZ if crossed.
 */
function intersectTrianglePlaneY(
  a: Vec3,
  b: Vec3,
  c: Vec3,
  planeY: number,
): [[number, number], [number, number]] | null {
  const pts: Array<[number, number]> = [];
  const edges: Array<[Vec3, Vec3]> = [
    [a, b],
    [b, c],
    [c, a],
  ];

  for (const [p0, p1] of edges) {
    const d0 = p0.y - planeY;
    const d1 = p1.y - planeY;
    if ((d0 <= 0 && d1 > 0) || (d1 <= 0 && d0 > 0)) {
      const t = (planeY - p0.y) / (p1.y - p0.y);
      pts.push([p0.x + t * (p1.x - p0.x), p0.z + t * (p1.z - p0.z)]);
    }
  }

  if (pts.length >= 2) {
    return [pts[0], pts[1]];
  }
  return null;
}

/**
 * Order sliced intersection points radially around their centroid into a clean closed contour
 * and compute exact perimeter + mean radius.
 */
function buildContourFromPoints(points: Array<[number, number]>): {
  cx: number;
  cz: number;
  contour: Array<[number, number]>;
  perimeter: number;
  meanRadius: number;
} {
  if (points.length < 3) {
    return { cx: 0, cz: 0, contour: [], perimeter: 0, meanRadius: 0 };
  }

  let sx = 0;
  let sz = 0;
  for (const [x, z] of points) {
    sx += x;
    sz += z;
  }
  const cx = sx / points.length;
  const cz = sz / points.length;

  // Bucket into 48 angular bins to smooth noisy non-convex mesh slices while preserving ovality/shape
  const bins = 48;
  const maxR = new Float64Array(bins);
  const hasBin = new Uint8Array(bins);

  for (const [x, z] of points) {
    const dx = x - cx;
    const dz = z - cz;
    const r = Math.hypot(dx, dz);
    let ang = Math.atan2(dz, dx);
    if (ang < 0) ang += Math.PI * 2;
    const bin = Math.min(bins - 1, Math.floor((ang / (Math.PI * 2)) * bins));
    if (!hasBin[bin] || r > maxR[bin]) {
      maxR[bin] = r;
      hasBin[bin] = 1;
    }
  }

  // Fill any empty bins by circular linear interpolation
  const filledR = new Float64Array(bins);
  const validIndices: number[] = [];
  for (let i = 0; i < bins; i++) {
    if (hasBin[i]) validIndices.push(i);
  }
  if (validIndices.length === 0) {
    return { cx, cz, contour: [], perimeter: 0, meanRadius: 0 };
  }

  for (let i = 0; i < bins; i++) {
    if (hasBin[i]) {
      filledR[i] = maxR[i];
    } else {
      // Find nearest previous and next valid bins
      let prev = validIndices[validIndices.length - 1];
      let next = validIndices[0];
      for (const vi of validIndices) {
        if (vi < i) prev = vi;
      }
      for (const vi of validIndices) {
        if (vi > i) {
          next = vi;
          break;
        }
      }
      const span = (next - prev + bins) % bins || 1;
      const dist = (i - prev + bins) % bins;
      const t = dist / span;
      filledR[i] = maxR[prev] * (1 - t) + maxR[next] * t;
    }
  }

  // Smooth one pass to prevent micro-jaggedness
  const contour: Array<[number, number]> = [];
  let sumR = 0;
  for (let i = 0; i < bins; i++) {
    const rSmooth = 0.25 * filledR[(i - 1 + bins) % bins] + 0.5 * filledR[i] + 0.25 * filledR[(i + 1) % bins];
    const ang = ((i + 0.5) / bins) * Math.PI * 2;
    contour.push([Math.cos(ang) * rSmooth, Math.sin(ang) * rSmooth]);
    sumR += rSmooth;
  }

  let perimeter = 0;
  for (let i = 0; i < contour.length; i++) {
    const [x0, z0] = contour[i];
    const [x1, z1] = contour[(i + 1) % contour.length];
    perimeter += Math.hypot(x1 - x0, z1 - z0);
  }

  return {
    cx,
    cz,
    contour,
    perimeter,
    meanRadius: sumR / bins,
  };
}

/**
 * Normalize raw mesh triangles and extract height-sliced cross-sections ready for crochet compilation.
 */
export function analyzeMeshForCrochet(
  name: string,
  format: 'obj' | 'stl',
  rawVertices: Vec3[],
  rawTriangles: Array<[number, number, number]>,
  targetHeightCm: number,
  defaultColor = '#4D6B9E',
  sliceSamples = 40,
): ParsedMeshSummary {
  if (rawVertices.length === 0 || rawTriangles.length === 0) {
    throw new Error('网格文件缺少有效的顶点或三角面片。');
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const v of rawVertices) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
  }

  const sizeX = Math.max(maxX - minX, 1e-5);
  const sizeY = Math.max(maxY - minY, 1e-5);
  const sizeZ = Math.max(maxZ - minZ, 1e-5);

  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;

  // Normalize so height along Y is 0..1 (preserving true aspect ratio).
  // If vertices are already normalized (e.g. restored from .hookflow geometrySource), preserve exact floats to avoid 1-ULP drift.
  const alreadyNormalized =
    Math.abs(minY) < 1e-12 &&
    Math.abs(maxY - 1) < 1e-12 &&
    Math.abs(centerX) < 1e-12 &&
    Math.abs(centerZ) < 1e-12;
  const scale = 1 / sizeY;
  const normVerts: Vec3[] = alreadyNormalized
    ? rawVertices.map((v) => ({ x: v.x, y: v.y, z: v.z }))
    : rawVertices.map((v) => ({
        x: (v.x - centerX) * scale,
        y: (v.y - minY) * scale,
        z: (v.z - centerZ) * scale,
      }));

  // Build flat Float32Array for Three.js ghost overlay (cap at 30k triangles for perf)
  const maxRenderTris = Math.min(rawTriangles.length, 30000);
  const stride = Math.max(1, Math.floor(rawTriangles.length / maxRenderTris));
  const outPositions: number[] = [];
  for (let i = 0; i < rawTriangles.length; i += stride) {
    const [i0, i1, i2] = rawTriangles[i];
    const a = normVerts[i0];
    const b = normVerts[i1];
    const c = normVerts[i2];
    if (!a || !b || !c) continue;
    outPositions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }

  // Slice horizontal cross-sections along Y in [0.02 .. 0.98]
  const sections: MeshCrossSection[] = [];
  for (let s = 0; s <= sliceSamples; s++) {
    const yNorm = 0.015 + (s / sliceSamples) * 0.97;
    const slicePts: Array<[number, number]> = [];
    for (const [i0, i1, i2] of rawTriangles) {
      const a = normVerts[i0];
      const b = normVerts[i1];
      const c = normVerts[i2];
      if (!a || !b || !c) continue;
      const seg = intersectTrianglePlaneY(a, b, c, yNorm);
      if (seg) {
        slicePts.push(seg[0], seg[1]);
      }
    }

    if (slicePts.length >= 3) {
      const { cx, cz, contour, perimeter, meanRadius } = buildContourFromPoints(slicePts);
      sections.push({
        yNorm,
        yCm: yNorm * targetHeightCm,
        perimeterCm: perimeter * targetHeightCm,
        meanRadiusCm: meanRadius * targetHeightCm,
        cx,
        cz,
        contour: contour.map(([x, z]) => [x * targetHeightCm, z * targetHeightCm]),
        color: defaultColor,
      });
    }
  }

  if (sections.length < 3) {
    throw new Error('未能从该 3D 网格切出足够的封闭截面，请确认模型包含三角面片。');
  }

  return {
    name,
    format,
    vertexCount: rawVertices.length,
    triangleCount: rawTriangles.length,
    normalizedPositions: new Float32Array(outPositions),
    normalizedVertices: normVerts,
    triangles: rawTriangles,
    aspectRatio: {
      width: sizeX / sizeY,
      depth: sizeZ / sizeY,
      height: 1,
    },
    sections,
  };
}
