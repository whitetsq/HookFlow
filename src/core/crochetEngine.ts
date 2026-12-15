import type {
  AccentPart,
  CSNContainer,
  CSNValidationReport,
  CrochetPatternResult,
  CrochetRound,
  GrowthDirection,
  LoopEdge,
  MeshCrossSection,
  ParsedMeshSummary,
  PresetModel,
  ProfileControlPoint,
  StitchHeightOp,
  StitchKind,
  StitchMeshFace,
  StitchNode,
  YarnGauge,
} from './types';

interface SampledMeridianPoint {
  arcLengthCm: number;
  yNorm: number;
  yCm: number;
  perimeterCm: number;
  meanRadiusCm: number;
  cx: number;
  cz: number;
  contourCm: Array<[number, number]>;
  color: string;
}

/**
 * Generate a closed oval/circular contour for a profile control point.
 */
function buildEllipticalContour(radiusCm: number, zRatio = 1, samples = 48): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    pts.push([Math.cos(a) * radiusCm, Math.sin(a) * radiusCm * zRatio]);
  }
  return pts;
}

function contourPerimeter(contour: Array<[number, number]>): number {
  if (contour.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < contour.length; i++) {
    const [x0, z0] = contour[i];
    const [x1, z1] = contour[(i + 1) % contour.length];
    total += Math.hypot(x1 - x0, z1 - z0);
  }
  return total;
}

/**
 * Convert a parametric profile curve into dense cross-sections.
 */
export function profileToCrossSections(
  profile: ProfileControlPoint[],
  heightCm: number,
  samples = 80,
): MeshCrossSection[] {
  const sorted = [...profile].sort((a, b) => a.y - b.y);
  const sections: MeshCrossSection[] = [];

  for (let i = 0; i <= samples; i++) {
    const yNorm = i / samples;
    // Find enclosing segment
    let segIdx = 0;
    while (segIdx < sorted.length - 2 && sorted[segIdx + 1].y < yNorm) {
      segIdx++;
    }
    const p0 = sorted[segIdx];
    const p1 = sorted[Math.min(segIdx + 1, sorted.length - 1)];
    const span = Math.max(p1.y - p0.y, 1e-5);
    const rawT = Math.min(1, Math.max(0, (yNorm - p0.y) / span));
    // Smooth Hermite interpolation for organic yarn silhouette
    const t = rawT * rawT * (3 - 2 * rawT);

    const rNorm = p0.r + (p1.r - p0.r) * t;
    const zRatio = (p0.zRatio ?? 1) + ((p1.zRatio ?? 1) - (p0.zRatio ?? 1)) * t;
    const rCm = rNorm * heightCm;
    const contour = buildEllipticalContour(rCm, zRatio, 48);
    const perimeterCm = contourPerimeter(contour);
    // Keep discrete band color transitions sharp so stripes stay clean
    const color = rawT < 0.5 ? p0.color : p1.color;

    sections.push({
      yNorm,
      yCm: yNorm * heightCm,
      perimeterCm,
      meanRadiusCm: rCm * (0.5 + 0.5 * zRatio),
      cx: 0,
      cz: 0,
      contour,
      color,
    });
  }

  return sections;
}

/**
 * Sample cross-sections at uniform meridian arc-length intervals (ds = sqrt(dr^2 + dy^2) = rowHeightCm).
 * This mirrors AmiGo / geodesic level-set slicing so polar caps stay spherical instead of collapsing.
 */
export function sampleSectionsByArcLength(
  rawSections: MeshCrossSection[],
  rowHeightCm: number,
  direction: GrowthDirection,
): SampledMeridianPoint[] {
  const ordered = direction === 'bottom-up' ? [...rawSections] : [...rawSections].reverse();
  const cumulativeArc: number[] = [0];

  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    const dy = curr.yCm - prev.yCm;
    const dr = curr.meanRadiusCm - prev.meanRadiusCm;
    const ds = Math.hypot(dy, dr);
    cumulativeArc.push(cumulativeArc[i - 1] + ds);
  }

  const totalArc = cumulativeArc[cumulativeArc.length - 1];
  const roundCount = Math.max(5, Math.round(totalArc / rowHeightCm));
  const result: SampledMeridianPoint[] = [];

  for (let r = 0; r <= roundCount; r++) {
    // Sample slightly inside poles so Round 1 starts cleanly with a Magic Ring radius
    const targetArc =
      r === 0
        ? Math.min(rowHeightCm * 0.45, totalArc * 0.04)
        : r === roundCount
          ? Math.max(totalArc - rowHeightCm * 0.35, totalArc * 0.96)
          : (r / roundCount) * totalArc;

    let idx = 0;
    while (idx < cumulativeArc.length - 2 && cumulativeArc[idx + 1] < targetArc) {
      idx++;
    }
    const a0 = cumulativeArc[idx];
    const a1 = cumulativeArc[idx + 1] ?? a0;
    const span = Math.max(a1 - a0, 1e-5);
    const t = Math.min(1, Math.max(0, (targetArc - a0) / span));

    const s0 = ordered[idx];
    const s1 = ordered[Math.min(idx + 1, ordered.length - 1)];
    const contourLen = Math.min(s0.contour.length, s1.contour.length);
    const contourCm: Array<[number, number]> = [];
    for (let k = 0; k < contourLen; k++) {
      contourCm.push([
        s0.contour[k][0] + (s1.contour[k][0] - s0.contour[k][0]) * t,
        s0.contour[k][1] + (s1.contour[k][1] - s0.contour[k][1]) * t,
      ]);
    }

    const perimeterCm = contourLen > 2 ? contourPerimeter(contourCm) : s0.perimeterCm + (s1.perimeterCm - s0.perimeterCm) * t;
    result.push({
      arcLengthCm: targetArc,
      yNorm: s0.yNorm + (s1.yNorm - s0.yNorm) * t,
      yCm: s0.yCm + (s1.yCm - s0.yCm) * t,
      perimeterCm,
      meanRadiusCm: s0.meanRadiusCm + (s1.meanRadiusCm - s0.meanRadiusCm) * t,
      cx: s0.cx + (s1.cx - s0.cx) * t,
      cz: s0.cz + (s1.cz - s0.cz) * t,
      contourCm,
      color: t < 0.5 ? s0.color : s1.color,
    });
  }

  return result;
}

/**
 * Distribute increases ('inc'), decreases ('dec'), and single crochets ('sc') evenly across a round
 * using Bresenham-style error diffusion, with optional staggering on even rounds to avoid hexagonal seams.
 */
export function scheduleRoundOperations(
  prevCount: number,
  targetCount: number,
  roundIndex: number,
  staggered: boolean,
): { operations: StitchKind[]; actualCount: number; curvatureWarning: boolean; incCount: number; decCount: number } {
  if (roundIndex === 0) {
    const startCount = Math.max(6, Math.min(18, targetCount));
    return {
      operations: Array.from({ length: startCount }, () => 'MR' as StitchKind),
      actualCount: startCount,
      curvatureWarning: false,
      incCount: 0,
      decCount: 0,
    };
  }

  // Enforce physical crochet curvature constraints:
  // Cannot increase more than 2x previous stitches (every stitch = inc)
  // Cannot decrease below ceil(prevCount / 2) (every pair = dec)
  const maxAllowed = prevCount * 2;
  const minAllowed = Math.max(6, Math.ceil(prevCount / 2));
  const clamped = Math.max(minAllowed, Math.min(maxAllowed, targetCount));
  const curvatureWarning = Math.abs(targetCount - clamped) >= 2;

  const delta = clamped - prevCount;

  if (delta === 0) {
    return {
      operations: Array.from({ length: prevCount }, () => 'sc' as StitchKind),
      actualCount: prevCount,
      curvatureWarning,
      incCount: 0,
      decCount: 0,
    };
  }

  if (delta > 0) {
    // Distribute `delta` increases across `prevCount` parent stitches
    const ops: StitchKind[] = [];
    let err = 0;
    for (let i = 0; i < prevCount; i++) {
      err += delta;
      if (err >= prevCount) {
        ops.push('inc');
        err -= prevCount;
      } else {
        ops.push('sc');
      }
    }
    const rotated = rotateForStagger(ops, roundIndex, staggered);
    return {
      operations: rotated,
      actualCount: prevCount + delta,
      curvatureWarning,
      incCount: delta,
      decCount: 0,
    };
  } else {
    // Distribute `absDelta` decreases (each consumes 2 parent stitches, yields 1 stitch)
    const decCount = Math.min(-delta, Math.floor(prevCount / 2));
    const scCount = prevCount - decCount * 2;
    const totalOps = decCount + scCount;
    const ops: StitchKind[] = [];
    let err = 0;
    for (let i = 0; i < totalOps; i++) {
      err += decCount;
      if (err >= totalOps) {
        ops.push('dec');
        err -= totalOps;
      } else {
        ops.push('sc');
      }
    }
    const rotated = rotateForStagger(ops, roundIndex, staggered);
    return {
      operations: rotated,
      actualCount: scCount + decCount,
      curvatureWarning,
      incCount: 0,
      decCount,
    };
  }
}

function rotateForStagger(ops: StitchKind[], roundIndex: number, staggered: boolean): StitchKind[] {
  if (!staggered || ops.length < 4 || roundIndex % 2 === 1) return ops;
  // Find first special op (inc/dec) and rotate by half-period so seams don't stack vertically
  const firstSpecial = ops.findIndex((o) => o !== 'sc');
  if (firstSpecial <= 0) return ops;
  const shift = Math.floor(firstSpecial / 2);
  if (shift === 0) return ops;
  return [...ops.slice(shift), ...ops.slice(0, shift)];
}

/**
 * Compress a list of StitchKind operations into idiomatic Chinese (X/V/A) and US (sc/inc/dec) pattern notation.
 */
export function formatRoundNotation(
  operations: StitchKind[],
  stitchCount: number,
  roundIndex: number,
): { cnText: string; usText: string } {
  if (roundIndex === 0) {
    return {
      cnText: `环形起针 ${stitchCount}X [${stitchCount}]`,
      usText: `MR ${stitchCount} sc (${stitchCount})`,
    };
  }

  const allSame = operations.every((op) => op === operations[0]);
  if (allSame) {
    const op = operations[0];
    if (op === 'sc') {
      return {
        cnText: `不加不减 ${stitchCount}X [${stitchCount}]`,
        usText: `${stitchCount} sc (${stitchCount})`,
      };
    }
    if (op === 'inc') {
      return {
        cnText: `${operations.length}V [${stitchCount}]`,
        usText: `${operations.length} inc (${stitchCount})`,
      };
    }
    if (op === 'dec') {
      return {
        cnText: `${operations.length}A [${stitchCount}]`,
        usText: `${operations.length} dec (${stitchCount})`,
      };
    }
  }

  // Try to detect exact periodic repeat (e.g., (2X, V)*6)
  for (let repeat = Math.floor(operations.length / 2); repeat >= 2; repeat--) {
    if (operations.length % repeat !== 0) continue;
    const chunkLen = operations.length / repeat;
    let periodic = true;
    for (let i = chunkLen; i < operations.length; i++) {
      if (operations[i] !== operations[i % chunkLen]) {
        periodic = false;
        break;
      }
    }
    if (periodic) {
      const chunk = operations.slice(0, chunkLen);
      const cnChunk = compressRunLength(chunk, 'cn');
      const usChunk = compressRunLength(chunk, 'us');
      return {
        cnText: `(${cnChunk}) × ${repeat} [${stitchCount}]`,
        usText: `(${usChunk}) × ${repeat} (${stitchCount})`,
      };
    }
  }

  // Fallback: run-length compress whole sequence
  return {
    cnText: `${compressRunLength(operations, 'cn')} [${stitchCount}]`,
    usText: `${compressRunLength(operations, 'us')} (${stitchCount})`,
  };
}

function compressRunLength(ops: StitchKind[], std: 'cn' | 'us'): string {
  const token = (k: StitchKind, count: number): string => {
    if (std === 'cn') {
      const sym = k === 'inc' ? 'V' : k === 'dec' ? 'A' : 'X';
      return count === 1 ? sym : `${count}${sym}`;
    } else {
      const sym = k === 'inc' ? 'inc' : k === 'dec' ? 'dec' : 'sc';
      return count === 1 ? sym : `${count} ${sym}`;
    }
  };

  const parts: string[] = [];
  let i = 0;
  while (i < ops.length) {
    let j = i + 1;
    while (j < ops.length && ops[j] === ops[i]) j++;
    parts.push(token(ops[i], j - i));
    i = j;
  }
  return parts.join(', ');
}

/**
 * Sample a point along a closed 2D contour at fraction u in [0, 1).
 */
function sampleContourPoint(
  contour: Array<[number, number]>,
  u: number,
  fallbackRadius: number,
): [number, number] {
  if (contour.length < 3) {
    const a = u * Math.PI * 2;
    return [Math.cos(a) * fallbackRadius, Math.sin(a) * fallbackRadius];
  }
  const wrapped = ((u % 1) + 1) % 1;
  const fIdx = wrapped * contour.length;
  const i0 = Math.floor(fIdx) % contour.length;
  const i1 = (i0 + 1) % contour.length;
  const t = fIdx - Math.floor(fIdx);
  return [
    contour[i0][0] + (contour[i1][0] - contour[i0][0]) * t,
    contour[i0][1] + (contour[i1][1] - contour[i0][1]) * t,
  ];
}

export interface CompileOptions {
  title: string;
  subtitle: string;
  sections: MeshCrossSection[];
  heightCm: number;
  gauge: YarnGauge;
  staggered: boolean;
  direction: GrowthDirection;
  openTop?: boolean;
  accents?: AccentPart[];
  referenceMeshPositions?: Float32Array;
  /** Block 1 per-loop color overrides (loop_id -> hex) */
  carrierOverrides?: Record<number, string>;
  /** Block 2 per-loop stitch height overrides (loop_id -> sc/hdc/dc) */
  stitchOverrides?: Record<number, StitchHeightOp>;
}

/**
 * Validate Crochet Loop DAG invariants (inspired by KSN v1 validate_snapshot_model):
 * - Every Wale edge references valid existing loops and strictly advances roundIndex (DAG acyclic)
 * - Every loop has <= 2 real parents (sc=1, inc-half=1, dec=2, MR=0)
 * - Every parent loop hosts <= 2 child stitches (standard sc/inc physical bound)
 * - openLoops matches exact set of unconsumed active loops (childIds.length === 0)
 */
export function validateCrochetGraph(
  loops: StitchNode[],
  loopEdges: LoopEdge[],
  faces: StitchMeshFace[],
  openLoops: number[],
): CSNValidationReport {
  const errors: string[] = [];
  const loopMap = new Map<number, StitchNode>();
  for (const lp of loops) {
    if (loopMap.has(lp.id)) {
      errors.push(`重复的 loop_id: ${lp.id}`);
    }
    loopMap.set(lp.id, lp);
  }

  let maxParents = 0;
  let maxChildren = 0;
  for (const lp of loops) {
    if (lp.parentIds.length > maxParents) maxParents = lp.parentIds.length;
    if (lp.childIds.length > maxChildren) maxChildren = lp.childIds.length;
    if (lp.parentIds.length > 2) {
      errors.push(`线圈 #${lp.id} 父线圈数 (${lp.parentIds.length}) 超过物理上限 2`);
    }
    if (lp.childIds.length > 2) {
      errors.push(`线圈 #${lp.id} 子线圈扇出 (${lp.childIds.length}) 超过标准加针上限 2`);
    }
  }

  for (const edge of loopEdges) {
    const p = loopMap.get(edge.parentId);
    const c = loopMap.get(edge.childId);
    if (!p || !c) {
      errors.push(`Wale 边 (${edge.parentId} -> ${edge.childId}) 引用了不存在的线圈`);
      continue;
    }
    if (p.roundIndex >= c.roundIndex) {
      errors.push(`Wale 边 (${edge.parentId} -> ${edge.childId}) 违反有向无环约束`);
    }
  }

  const expectedOpen = loops.filter((l) => l.childIds.length === 0).map((l) => l.id);
  if (
    expectedOpen.length !== openLoops.length ||
    expectedOpen.some((id, idx) => openLoops[idx] !== id)
  ) {
    errors.push(`open_loops 集合与未消费活线圈不一致`);
  }

  let quadCount = 0;
  let pentagonCount = 0;
  let triangleCount = 0;
  for (const f of faces) {
    if (f.kind === 'quad') quadCount++;
    else if (f.kind === 'pentagon') pentagonCount++;
    else triangleCount++;
  }

  const curvatureNet = pentagonCount - triangleCount;
  const eulerNote =
    curvatureNet > 4
      ? `扩张主导（五边形 ${pentagonCount} > 三角形 ${triangleCount}，正周长扩张）`
      : curvatureNet < -4
        ? `收敛主导（三角形 ${triangleCount} > 五边形 ${pentagonCount}，向极点收口）`
        : `曲率均衡（五边形 ${pentagonCount} ≈ 三角形 ${triangleCount}）`;

  return {
    valid: errors.length === 0,
    errors,
    maxParentsPerLoop: maxParents,
    maxChildrenPerLoop: maxChildren,
    quadCount,
    pentagonCount,
    triangleCount,
    openLoopCount: openLoops.length,
    eulerNote,
  };
}

/**
 * Compile cross-sections into a full CSN v1 Crochet Graph + Stitch Mesh + 3D Geometry + CN/US pattern.
 */
export function compileCrochetPattern(opts: CompileOptions): CrochetPatternResult {
  const {
    title,
    subtitle,
    sections,
    heightCm,
    gauge,
    staggered,
    direction,
    openTop = false,
    accents = [],
    referenceMeshPositions,
    carrierOverrides = {},
    stitchOverrides = {},
  } = opts;

  const sampled = sampleSectionsByArcLength(sections, gauge.rowHeightCm, direction);
  const sceneScale = 2.2 / Math.max(heightCm, 1); // Normalize 3D viewport height to ~2.2 units
  const rounds: CrochetRound[] = [];
  let stitchGlobalId = 0;
  let prevStitchCount = 6;
  let prevRoundFirstId = 0;
  let maxWidthCm = 0;

  for (let r = 0; r < sampled.length; r++) {
    const sec = sampled[r];
    if (sec.meanRadiusCm * 2 > maxWidthCm) {
      maxWidthCm = sec.meanRadiusCm * 2;
    }

    // Ideal stitch count from cross-section perimeter / stitch width
    let targetCount = Math.round(sec.perimeterCm / gauge.stitchWidthCm);

    if (r === 0) {
      // Classic Amigurumi magic ring starts at 6 (or 8 for flatter base)
      targetCount = sec.perimeterCm > gauge.stitchWidthCm * 7.5 ? 8 : 6;
    } else if (r === sampled.length - 1 && !openTop) {
      // Close the top neatly down to 6 stitches; skip redundant trailing 6X if already closed
      if (prevStitchCount <= 6) {
        continue;
      }
      targetCount = Math.min(targetCount, 6);
    }

    // Encourage clean 6-multiple progression when close to target for readable patterns
    if (r > 0 && Math.abs(targetCount - prevStitchCount) >= 3) {
      const snapped6 = Math.round(targetCount / 6) * 6;
      if (snapped6 >= 6 && Math.abs(snapped6 - targetCount) <= 1) {
        targetCount = snapped6;
      }
    }
    targetCount = Math.max(6, targetCount);

    const { operations, actualCount, curvatureWarning, incCount, decCount } = scheduleRoundOperations(
      prevStitchCount,
      targetCount,
      r,
      staggered,
    );

    const { cnText, usText } = formatRoundNotation(operations, actualCount, r);

    // Build 3D stitch nodes along the spiral contour
    const stitches: StitchNode[] = [];
    const roundStartId = stitchGlobalId;
    const prevSec = sampled[Math.max(0, r - 1)];
    const nextSec = sampled[Math.min(sampled.length - 1, r + 1)];

    // Map each generated stitch to its operation kind and parent stitch ID(s)
    const expandedKinds: StitchKind[] = [];
    const expandedParents: number[][] = [];

    if (r === 0) {
      for (let i = 0; i < actualCount; i++) {
        expandedKinds.push('MR');
        expandedParents.push([]);
      }
    } else {
      let parentCursor = 0;
      for (const op of operations) {
        const pId = prevRoundFirstId + (parentCursor % prevStitchCount);
        if (op === 'inc') {
          expandedKinds.push('inc', 'inc');
          expandedParents.push([pId], [pId]);
          parentCursor += 1;
        } else if (op === 'dec') {
          const pId2 = prevRoundFirstId + ((parentCursor + 1) % prevStitchCount);
          expandedKinds.push('dec');
          expandedParents.push([pId, pId2]);
          parentCursor += 2;
        } else {
          expandedKinds.push('sc');
          expandedParents.push([pId]);
          parentCursor += 1;
        }
      }
    }

    const yBaseScene = sec.yCm * sceneScale;
    const yNextScene = nextSec.yCm * sceneScale;
    const radialSlopeY = (nextSec.yCm - prevSec.yCm) * sceneScale;
    const radialSlopeR = (nextSec.meanRadiusCm - prevSec.meanRadiusCm) * sceneScale;

    // Slight spiral vertical progression per stitch (except final closing round)
    const spiralDeltaY = r < sampled.length - 1 ? (yNextScene - yBaseScene) * 0.85 : 0;

    for (let i = 0; i < actualCount; i++) {
      const u = i / actualCount;
      const uNext = ((i + 1) % actualCount) / actualCount;
      const [xCm, zCm] = sampleContourPoint(sec.contourCm, u, Math.max(sec.meanRadiusCm, gauge.stitchWidthCm * 0.5));
      const [xNextCm, zNextCm] = sampleContourPoint(
        sec.contourCm,
        uNext,
        Math.max(sec.meanRadiusCm, gauge.stitchWidthCm * 0.5),
      );

      const x = (xCm + sec.cx * heightCm) * sceneScale;
      const z = (zCm + sec.cz * heightCm) * sceneScale;
      const y = Math.max(0.025, yBaseScene + spiralDeltaY * u);

      const txRaw = (xNextCm - xCm) * sceneScale;
      const tzRaw = (zNextCm - zCm) * sceneScale;
      const tLen = Math.hypot(txRaw, tzRaw) || 1;
      const tx = txRaw / tLen;
      const tz = tzRaw / tLen;

      // Outward horizontal radial direction
      const rLen = Math.hypot(x, z) || 1;
      const rx = x / rLen;
      const rz = z / rLen;

      // Tilt normal according to meridian slope
      const slopeLen = Math.hypot(radialSlopeY, radialSlopeR) || 1;
      const nHoriz = Math.abs(radialSlopeY) / slopeLen;
      const nVert = -radialSlopeR / slopeLen;
      const nx = rx * nHoriz;
      const ny = r === 0 ? -0.85 : nVert;
      const nz = rz * nHoriz;
      const nLen = Math.hypot(nx, ny, nz) || 1;

      const loopId = stitchGlobalId++;
      const overrideColor = carrierOverrides[loopId];
      const heightOp: StitchHeightOp = stitchOverrides[loopId] ?? 'sc';

      stitches.push({
        id: loopId,
        roundIndex: r,
        indexInRound: i,
        kind: expandedKinds[i] ?? 'sc',
        heightOp,
        position: [x, y, z],
        normal: [nx / nLen, ny / nLen, nz / nLen],
        tangent: [tx, 0, tz],
        parentIds: expandedParents[i] ?? [],
        childIds: [],
        color: overrideColor ?? sec.color,
        hasColorOverride: Boolean(overrideColor),
      });
    }

    rounds.push({
      roundNumber: r + 1,
      stitchCount: actualCount,
      prevStitchCount: r === 0 ? 0 : prevStitchCount,
      yScene: yBaseScene,
      meanRadiusScene: sec.meanRadiusCm * sceneScale,
      perimeterCm: sec.perimeterCm,
      color: sec.color,
      operations,
      cnText,
      usText,
      curvatureWarning,
      incCount,
      decCount,
      stitches,
    });

    prevRoundFirstId = roundStartId;
    prevStitchCount = actualCount;
  }

  // Build explicit CSN v1 Block 2 structures: loops, Wale loopEdges, Course yarnPath, Stitch-Mesh faces, openLoops
  const allLoops: StitchNode[] = [];
  const loopById = new Map<number, StitchNode>();
  const yarnPath: number[] = [];
  for (const rd of rounds) {
    for (const st of rd.stitches) {
      allLoops.push(st);
      loopById.set(st.id, st);
      yarnPath.push(st.id);
    }
  }

  const loopEdges: LoopEdge[] = [];
  for (const lp of allLoops) {
    for (const pid of lp.parentIds) {
      const parent = loopById.get(pid);
      if (parent) {
        parent.childIds.push(lp.id);
      }
      const edgeKind = lp.kind === 'inc' ? 'inc' : lp.kind === 'dec' ? 'dec' : 'sc';
      loopEdges.push({ parentId: pid, childId: lp.id, kind: edgeKind });
    }
  }

  // Derive Stitch-Mesh polygonal faces (Quad = 1->1 sc, Pentagon = 1->2 inc, Triangle = 2->1 dec)
  const faces: StitchMeshFace[] = [];
  let faceId = 0;
  for (let r = 1; r < rounds.length; r++) {
    const rd = rounds[r];
    const prevRd = rounds[r - 1];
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
            roundIndex: r,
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
            roundIndex: r,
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
            roundIndex: r,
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

  const totalStitches = allLoops.length;
  const heightYarnMultiplier = (op: StitchHeightOp) => (op === 'dc' ? 1.55 : op === 'hdc' ? 1.28 : 1.0);
  const totalYarnCm = allLoops.reduce(
    (sum, lp) => sum + gauge.yarnPerStitchCm * heightYarnMultiplier(lp.heightOp),
    0,
  );
  const estimatedYarnMeters = Number((totalYarnCm / 100).toFixed(1));
  const estimatedYarnGrams = Number((estimatedYarnMeters * gauge.gramsPerMeter).toFixed(1));
  // Average casual hand-crocheter speed: ~14 stitches/min including counting/stuffing
  const estimatedMinutes = Math.max(8, Math.round(totalStitches / 14));
  const warningRounds = rounds.filter((r) => r.curvatureWarning).map((r) => r.roundNumber);

  // Aggregate yarn usage by actual final per-loop color (reflects carrierOverrides!)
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

  const diagnostics: string[] = [];
  if (warningRounds.length > 0) {
    diagnostics.push(`第 ${warningRounds.join('、')} 圈触发物理曲率夹紧（0.5×~2.0×）`);
  }
  const overrideColorCount = Object.keys(carrierOverrides).length;
  const overrideOpCount = Object.keys(stitchOverrides).length;
  if (overrideColorCount > 0) {
    diagnostics.push(`已应用 ${overrideColorCount} 处单针换色写回 (carrier_overrides)`);
  }
  if (overrideOpCount > 0) {
    diagnostics.push(`已应用 ${overrideOpCount} 处针法高度变异 (T/F 写回)`);
  }

  const csn: CSNContainer = {
    block1_metadata: {
      schemaVersion: 'CSN-v1',
      constructionMode: 'spiral_round',
      direction,
      openTop,
      gaugeId: gauge.id,
      carrierOverrides: { ...carrierOverrides },
      stitchOverrides: { ...stitchOverrides },
      diagnostics,
    },
    block2_structures: {
      loops: allLoops,
      loopEdges,
      yarnPath,
      faces,
      openLoops,
    },
    validation,
  };

  return {
    title,
    subtitle,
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
    accents,
    referenceMeshPositions,
    csn,
  };
}

export function compilePresetModel(
  preset: PresetModel,
  gauge: YarnGauge,
  heightCm: number,
  staggered: boolean,
  direction: GrowthDirection,
  carrierOverrides?: Record<number, string>,
  stitchOverrides?: Record<number, StitchHeightOp>,
): CrochetPatternResult {
  const sections = profileToCrossSections(preset.profile, heightCm, 84);
  return compileCrochetPattern({
    title: preset.name,
    subtitle: `${preset.englishName} · ${preset.category}`,
    sections,
    heightCm,
    gauge,
    staggered,
    direction,
    openTop: preset.openTop,
    accents: preset.accents,
    carrierOverrides,
    stitchOverrides,
  });
}

export function compileParsedMesh(
  parsed: ParsedMeshSummary,
  gauge: YarnGauge,
  heightCm: number,
  staggered: boolean,
  direction: GrowthDirection,
  yarnColor: string,
  openTop: boolean,
  carrierOverrides?: Record<number, string>,
  stitchOverrides?: Record<number, StitchHeightOp>,
): CrochetPatternResult {
  // Rescale sections to requested target heightCm and apply yarnColor
  const baseHeight = parsed.sections[parsed.sections.length - 1]?.yCm || 12;
  const scale = heightCm / Math.max(baseHeight, 0.1);
  const rescaled: MeshCrossSection[] = parsed.sections.map((s) => ({
    ...s,
    yCm: s.yNorm * heightCm,
    perimeterCm: s.perimeterCm * scale,
    meanRadiusCm: s.meanRadiusCm * scale,
    contour: s.contour.map(([x, z]) => [x * scale, z * scale]),
    color: yarnColor,
  }));

  return compileCrochetPattern({
    title: parsed.name,
    subtitle: `自定义 ${parsed.format.toUpperCase()} 网格 · ${parsed.triangleCount.toLocaleString()} 三角面`,
    sections: rescaled,
    heightCm,
    gauge,
    staggered,
    direction,
    openTop,
    referenceMeshPositions: parsed.normalizedPositions,
    carrierOverrides,
    stitchOverrides,
  });
}

/**
 * Format the entire pattern as clean Markdown text for export/copying.
 */
export function exportPatternMarkdown(pattern: CrochetPatternResult, std: 'cn' | 'us'): string {
  const lines: string[] = [
    `# ${pattern.title} — 钩针一体成型图解`,
    ``,
    `- **尺寸**: 约高 ${pattern.heightCm} cm × 最大宽 ${pattern.maxWidthCm} cm`,
    `- **线材与钩针**: ${pattern.gauge.label} (${pattern.gauge.hookMm} mm)`,
    `- **编织方式**: 连续螺旋一体成型 (${pattern.direction === 'bottom-up' ? '自下而上' : '自上而下'}${pattern.staggered ? '，已启用错位加减针' : ''})`,
    `- **统计**: 共 ${pattern.rounds.length} 圈 / ${pattern.totalStitches} 针 / 约 ${pattern.estimatedYarnMeters} m (${pattern.estimatedYarnGrams} g) / 预计 ${pattern.estimatedMinutes} 分钟`,
    ``,
    `## 逐圈图解 (${std === 'cn' ? '中文符号：X=短针 V=加针 A=减针' : 'US Notation: sc / inc / dec'})`,
    ``,
  ];

  let lastColor = '';
  for (const rd of pattern.rounds) {
    const colorNote = rd.color !== lastColor ? `  <!-- 换色 ${rd.color} -->` : '';
    const text = std === 'cn' ? rd.cnText : rd.usText;
    const warn = rd.curvatureWarning ? ' ⚠ 曲率较陡' : '';
    lines.push(`- **R${rd.roundNumber}**: ${text}${warn}${colorNote}`);
    lastColor = rd.color;
  }

  const notes = pattern.accents.map((a) => a.crochetNote).filter(Boolean);
  if (notes.length > 0) {
    lines.push(``, `## 配件与收尾建议`, ``);
    for (const n of notes) {
      lines.push(`- ${n}`);
    }
  }

  return lines.join('\n');
}
