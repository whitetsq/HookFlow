import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Build a TopoKnit / Stitch-Mesh inspired interlocking single-crochet (sc) 3D yarn loop tile.
 *
 * Unlike primitive capsules, a real single crochet stitch consists of 4 curved interlocking yarn paths:
 *  1. Left & Right twisted post legs emerging from the parent stitch below (forming the signature "X / tilted-V" body)
 *  2. Horizontal cinched collar wrap binding the two post legs across the front waist (the unmistakable tell of crochet vs knit)
 *  3. Top braided V-chain (FLO front arch + BLO back arch) leaning diagonally along the Course direction
 *     so adjacent stitches physically kiss and interlock around the circumference.
 *
 * Local coordinate frame:
 *  X = tangent along round (Course direction)
 *  Y = upward along meridian (Wale direction)
 *  Z = outward surface normal
 */
export function createRealisticCrochetStitchGeometry(highDetail = true): THREE.BufferGeometry {
  const tubSegs = highDetail ? 12 : 8;
  const radSegs = highDetail ? 6 : 5;
  const yarnRadius = 0.182;

  // 1. Left-to-right front post loop (curves down into parent anchor, twists slightly across front)
  const leftPostCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, -0.44, -0.08),
    new THREE.Vector3(-0.24, -0.18, 0.12),
    new THREE.Vector3(-0.14, 0.10, 0.15),
    new THREE.Vector3(-0.04, 0.30, 0.04),
  ]);

  // 2. Right front post leg (slightly asymmetric yarn-over twist that hugs the left leg)
  const rightPostCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.28, -0.44, -0.06),
    new THREE.Vector3(0.22, -0.16, 0.14),
    new THREE.Vector3(0.14, 0.12, 0.16),
    new THREE.Vector3(0.06, 0.30, 0.03),
  ]);

  // 3. Signature horizontal crochet collar / neck wrap cinching across the front waist of the post
  const collarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.46, 0.16, -0.02),
    new THREE.Vector3(-0.18, 0.13, 0.21),
    new THREE.Vector3(0.18, 0.15, 0.21),
    new THREE.Vector3(0.46, 0.20, -0.02),
  ]);

  // 4. Top FLO (front loop) braided V-chain arch leaning along Course (+X)
  const topFloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.52, 0.28, 0.02),
    new THREE.Vector3(-0.18, 0.42, 0.16),
    new THREE.Vector3(0.20, 0.40, 0.14),
    new THREE.Vector3(0.52, 0.28, 0.00),
  ]);

  // 5. Top BLO (back loop) companion chain arch forming the crisp V-groove on top of each stitch
  const topBloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.50, 0.30, -0.12),
    new THREE.Vector3(-0.14, 0.44, -0.04),
    new THREE.Vector3(0.22, 0.42, -0.06),
    new THREE.Vector3(0.52, 0.30, -0.12),
  ]);

  const parts = [
    new THREE.TubeGeometry(leftPostCurve, tubSegs, yarnRadius, radSegs, false),
    new THREE.TubeGeometry(rightPostCurve, tubSegs, yarnRadius, radSegs, false),
    new THREE.TubeGeometry(collarCurve, Math.max(6, tubSegs - 2), yarnRadius * 0.92, radSegs, false),
    new THREE.TubeGeometry(topFloCurve, tubSegs, yarnRadius * 0.95, radSegs, false),
    new THREE.TubeGeometry(topBloCurve, Math.max(6, tubSegs - 2), yarnRadius * 0.88, radSegs, false),
  ];

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

/**
 * Procedural 4-ply Z-twist cotton yarn bump texture for tactile yarn-strand micro-shading.
 */
export function createMultiPlyYarnBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#767676';
  ctx.fillRect(0, 0, size, size);

  // 4-ply helical cord ridges (high contrast rounded strands so grazing light catches each ply)
  const stride = 16;
  for (let i = -size; i < size * 2; i += stride) {
    const grad = ctx.createLinearGradient(i, 0, i + stride, stride * 0.7);
    grad.addColorStop(0.0, '#222222');
    grad.addColorStop(0.25, '#a8a8a8');
    grad.addColorStop(0.5, '#f2f2f2');
    grad.addColorStop(0.78, '#969696');
    grad.addColorStop(1.0, '#1e1e1e');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(i, -8);
    ctx.lineTo(i + size * 0.85, size + 8);
    ctx.stroke();
  }

  // Fine brushed cotton fiber fuzz noise
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  for (let p = 0; p < d.length; p += 4) {
    const noise = (((p * 1103515245 + 12345) >> 16) & 0x1f) - 16;
    const v = Math.max(0, Math.min(255, d[p] + noise));
    d[p] = v;
    d[p + 1] = v;
    d[p + 2] = v;
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 2);
  tex.anisotropy = Math.min(4, maxAnisotropy);
  return tex;
}
