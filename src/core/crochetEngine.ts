import { auditCrochetCraft } from './craftAudit';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from './crochetProgram';
import { buildCrochetExecutionPlan } from './executionPlanner';
import { analyzeRoundColorTransitions } from './yarnColorAnalysis';
import type {
  AccentPart,
  CSNContainer,
  CSNValidationReport,
  CrochetMode,
  CrochetPatternResult,
  CrochetRound,
  FoundationMode,
  GrowthDirection,
  LoopEdge,
  MeshCrossSection,
  ParsedMeshSummary,
  PresetModel,
  ProfileControlPoint,
  RoundJoinMode,
  StitchAnchor,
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
  startsAtOpenRim = false,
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
    // When starting at an open rim (top-down vase/cup), sample right at the rim (targetArc = 0);
    // otherwise sample slightly inside closed poles so Round 1 starts cleanly with a Magic Ring radius.
    const targetArc =
      r === 0
        ? startsAtOpenRim
          ? 0
          : Math.min(rowHeightCm * 0.45, totalArc * 0.04)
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
  openStart = false,
): { operations: StitchKind[]; actualCount: number; curvatureWarning: boolean; incCount: number; decCount: number } {
  if (roundIndex === 0) {
    const startCount = openStart
      ? Math.max(6, targetCount)
      : Math.max(6, Math.min(18, targetCount));
    return {
      operations: Array.from({ length: startCount }, () => 'MR' as StitchKind),
      actualCount: startCount,
      curvatureWarning: false,
      incCount: 0,
      decCount: 0,
    };
  }

  // Enforce standard amigurumi/vessel 1-to-2 / 2-to-1 per-round shaping bounds
  const safePrev = Math.max(1, prevCount);
  const maxAllowed = safePrev * 2;
  const minAllowed = Math.max(Math.min(6, safePrev), Math.ceil(safePrev / 2));
  const clamped = Math.max(minAllowed, Math.min(maxAllowed, targetCount));
  const curvatureWarning = Math.abs(targetCount - clamped) >= 2;

  const delta = clamped - safePrev;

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

interface SemanticOpToken {
  key: string;
  cn: string;
  us: string;
  isPlainSc: boolean;
}

function heightSymbol(op: StitchHeightOp, std: 'cn' | 'us'): string {
  if (std === 'cn') {
    if (op === 'slst') return 'SL';
    if (op === 'hdc') return 'T';
    if (op === 'dc') return 'F';
    return 'X';
  }
  if (op === 'slst') return 'sl st';
  if (op === 'hdc') return 'hdc';
  if (op === 'dc') return 'dc';
  return 'sc';
}

interface FormattedArm {
  heightOp: StitchHeightOp;
  effAnchorTag: string;
  colorTag: string;
  cn: string;
  us: string;
  sig: string;
}

function formatSingleArm(st: StitchNode | undefined, roundAnchor: StitchAnchor): FormattedArm {
  const h: StitchHeightOp = st?.heightOp ?? 'sc';
  const a: StitchAnchor = st?.anchor ?? 'both';
  const effAnchorTag = a !== roundAnchor && a !== 'both' ? `(${a})` : '';
  const c = st?.hasColorOverride ? st.color : '';
  const colorTag = c ? `[${c}]` : '';
  return {
    heightOp: h,
    effAnchorTag,
    colorTag,
    cn: `${heightSymbol(h, 'cn')}${effAnchorTag}${colorTag}`,
    us: `${heightSymbol(h, 'us')}${effAnchorTag}${colorTag}`,
    sig: `${h}|${effAnchorTag}|${colorTag}`,
  };
}

function buildSemanticOpToken(
  kind: StitchKind,
  st0: StitchNode | undefined,
  st1: StitchNode | undefined,
  roundAnchor: StitchAnchor,
): SemanticOpToken {
  const arm0 = formatSingleArm(st0, roundAnchor);

  if (kind === 'inc') {
    const arm1 = formatSingleArm(st1 ?? st0, roundAnchor);
    if (arm0.sig === arm1.sig) {
      let cnBase: string;
      let usBase: string;
      if (arm0.heightOp === 'sc') {
        cnBase = 'V';
        usBase = 'inc';
      } else {
        cnBase = arm0.heightOp === 'hdc' ? 'TV' : arm0.heightOp === 'dc' ? 'FV' : 'SL-V';
        usBase = `${heightSymbol(arm0.heightOp, 'us')} inc`;
      }
      return {
        key: `inc:${arm0.sig}`,
        cn: `${cnBase}${arm0.effAnchorTag}${arm0.colorTag}`,
        us: `${usBase}${arm0.effAnchorTag}${arm0.colorTag}`,
        isPlainSc: false,
      };
    }

    // Lossless compound notation whenever the two stitches inside one increase differ in height, anchor, or color
    return {
      key: `inc_cmp:${arm0.sig}:${arm1.sig}`,
      cn: `同针目(${arm0.cn}, ${arm1.cn})`,
      us: `[${arm0.us}, ${arm1.us}] in same st`,
      isPlainSc: false,
    };
  }

  if (kind === 'dec') {
    const cnBase =
      arm0.heightOp === 'sc'
        ? 'A'
        : arm0.heightOp === 'hdc'
          ? 'TA'
          : arm0.heightOp === 'dc'
            ? 'FA'
            : 'SL-A';
    const usBase = arm0.heightOp === 'sc' ? 'dec' : `${heightSymbol(arm0.heightOp, 'us')}2tog`;
    return {
      key: `dec:${arm0.sig}`,
      cn: `${cnBase}${arm0.effAnchorTag}${arm0.colorTag}`,
      us: `${usBase}${arm0.effAnchorTag}${arm0.colorTag}`,
      isPlainSc: false,
    };
  }

  // 'sc' or 'MR'
  return {
    key: `st:${arm0.sig}`,
    cn: arm0.cn,
    us: arm0.us,
    isPlainSc: arm0.heightOp === 'sc' && !arm0.colorTag && !arm0.effAnchorTag,
  };
}

function compressSemanticTokens(tokens: SemanticOpToken[], std: 'cn' | 'us'): string {
  const parts: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    let j = i + 1;
    while (j < tokens.length && tokens[j].key === tokens[i].key) j++;
    const count = j - i;
    const sym = std === 'cn' ? tokens[i].cn : tokens[i].us;
    if (count === 1) {
      parts.push(sym);
    } else if (std === 'cn') {
      // Avoid ambiguity like "2SL[...]" vs "2X" — use compact prefix for single-char symbols
      parts.push(/^[XVATFL]/.test(sym) && !sym.includes('(') ? `${count}${sym}` : `${count}×${sym}`);
    } else {
      parts.push(`${count} ${sym}`);
    }
    i = j;
  }
  return parts.join(', ');
}

function turningChainCountForRound(stitches: StitchNode[]): number {
  let dcCount = 0;
  let hdcCount = 0;
  for (const st of stitches) {
    if (st.heightOp === 'dc') dcCount++;
    else if (st.heightOp === 'hdc') hdcCount++;
  }
  const n = Math.max(1, stitches.length);
  if (dcCount / n >= 0.4) return 3;
  if (hdcCount / n >= 0.4) return 2;
  return 1;
}

/**
 * Single-source-of-truth formatter deriving CN/US instructions directly from the final StitchNode[]
 * (reflecting per-stitch heightOp mutations, auto adaptive heights, single-stitch color overrides,
 * BLO/FLO loop anchors, spiral vs joined rounds, and open-rim foundation chains).
 */
export function formatRoundFromStitches(
  operations: StitchKind[],
  stitches: StitchNode[],
  roundIndex: number,
  options?: {
    foundationMode?: FoundationMode;
    roundJoinMode?: RoundJoinMode;
    roundAnchor?: StitchAnchor;
  },
): { cnText: string; usText: string } {
  const stitchCount = stitches.length;
  const foundationMode = options?.foundationMode ?? 'magic_ring';
  const roundJoinMode = options?.roundJoinMode ?? 'spiral';
  const roundAnchor: StitchAnchor = options?.roundAnchor ?? 'both';

  // Walk operations in lockstep with generated stitches
  const tokens: SemanticOpToken[] = [];
  let cursor = 0;
  for (const op of operations) {
    if (op === 'inc') {
      tokens.push(buildSemanticOpToken('inc', stitches[cursor], stitches[cursor + 1], roundAnchor));
      cursor += 2;
    } else {
      tokens.push(buildSemanticOpToken(op, stitches[cursor], undefined, roundAnchor));
      cursor += 1;
    }
  }

  const allPlainSc = tokens.length > 0 && tokens.every((t) => t.isPlainSc);
  const anchorPrefixCn =
    roundAnchor === 'BLO' ? 'BLO(内半针) ' : roundAnchor === 'FLO' ? 'FLO(外半针) ' : '';
  const anchorPrefixUs =
    roundAnchor === 'BLO' ? 'BLO: ' : roundAnchor === 'FLO' ? 'FLO: ' : '';

  const wrapJoined = (bodyCn: string, bodyUs: string, isFoundation: boolean): { cnText: string; usText: string } => {
    if (roundJoinMode !== 'joined') {
      return {
        cnText: `${anchorPrefixCn}${bodyCn} [${stitchCount}]`,
        usText: `${anchorPrefixUs}${bodyUs} (${stitchCount})`,
      };
    }
    if (isFoundation) {
      return {
        cnText: `${anchorPrefixCn}${bodyCn}，首针引拔 [${stitchCount}]`,
        usText: `${anchorPrefixUs}${bodyUs}, sl st to join (${stitchCount})`,
      };
    }
    const ch = turningChainCountForRound(stitches);
    return {
      cnText: `${anchorPrefixCn}起${ch}锁针，${bodyCn}，首针引拔 [${stitchCount}]`,
      usText: `${anchorPrefixUs}ch ${ch}, ${bodyUs}, sl st to join (${stitchCount})`,
    };
  };

  if (roundIndex === 0) {
    if (foundationMode === 'open_chain') {
      const bodyCn = allPlainSc ? `不加不减 ${stitchCount}X` : compressSemanticTokens(tokens, 'cn');
      const bodyUs = allPlainSc ? `${stitchCount} sc` : compressSemanticTokens(tokens, 'us');
      return wrapJoined(
        `锁针起针 ${stitchCount}ch 引拔成环，${bodyCn}`,
        `ch ${stitchCount}, sl st to join, ${bodyUs}`,
        true,
      );
    }
    if (allPlainSc) {
      return wrapJoined(`环形起针 ${stitchCount}X`, `MR ${stitchCount} sc`, true);
    }
    return wrapJoined(
      `环形起针 ${compressSemanticTokens(tokens, 'cn')}`,
      `MR ${compressSemanticTokens(tokens, 'us')}`,
      true,
    );
  }

  if (allPlainSc) {
    return wrapJoined(`不加不减 ${stitchCount}X`, `${stitchCount} sc`, false);
  }

  const allSameKey = tokens.length > 0 && tokens.every((t) => t.key === tokens[0].key);
  if (allSameKey) {
    return wrapJoined(
      compressSemanticTokens(tokens, 'cn'),
      compressSemanticTokens(tokens, 'us'),
      false,
    );
  }

  // Detect exact periodic repeat over semantic tokens (preserving heights + anchors + color overrides!)
  for (let repeat = Math.floor(tokens.length / 2); repeat >= 2; repeat--) {
    if (tokens.length % repeat !== 0) continue;
    const chunkLen = tokens.length / repeat;
    let periodic = true;
    for (let i = chunkLen; i < tokens.length; i++) {
      if (tokens[i].key !== tokens[i % chunkLen].key) {
        periodic = false;
        break;
      }
    }
    if (periodic) {
      const chunk = tokens.slice(0, chunkLen);
      return wrapJoined(
        `(${compressSemanticTokens(chunk, 'cn')}) × ${repeat}`,
        `(${compressSemanticTokens(chunk, 'us')}) × ${repeat}`,
        false,
      );
    }
  }

  return wrapJoined(
    compressSemanticTokens(tokens, 'cn'),
    compressSemanticTokens(tokens, 'us'),
    false,
  );
}

/**
 * Pure helper to find the horizontally mirrored stitch ID in the same round
 * (useful for symmetrical eyes, cheeks, stripes, or ear/handle markings).
 */
export function getMirroredStitchId(round: CrochetRound, loopId: number): number | null {
  const idx = round.stitches.findIndex((s) => s.id === loopId);
  if (idx < 0 || round.stitches.length < 2) return null;
  const mirrorIdx = (round.stitches.length - 1 - idx) % round.stitches.length;
  if (mirrorIdx === idx) return null;
  return round.stitches[mirrorIdx]?.id ?? null;
}

/**
 * Pure state updater for stitch height overrides:
 * - Explicit `'sc'` is preserved so users can override auto-inferred geodesic `dc`/`hdc`/`slst` back to `sc`.
 * - Only `null` ("恢复自动") deletes the override key.
 */
export function applyHeightOpOverride(
  prev: Record<number, StitchHeightOp>,
  targetIds: number[],
  op: StitchHeightOp | null,
): Record<number, StitchHeightOp> {
  const next = { ...prev };
  for (const id of targetIds) {
    if (op === null) delete next[id];
    else next[id] = op;
  }
  return next;
}

/**
 * Pure state updater for stitch anchor overrides:
 * - Explicit `'both'` is preserved so users can override auto-inferred `BLO` creases back to regular full-loop.
 * - Only `null` ("恢复自动") deletes the override key.
 */
export function applyAnchorOverride(
  prev: Record<number, StitchAnchor>,
  targetIds: number[],
  anchor: StitchAnchor | null,
): Record<number, StitchAnchor> {
  const next = { ...prev };
  for (const id of targetIds) {
    if (anchor === null) delete next[id];
    else next[id] = anchor;
  }
  return next;
}

export interface OverrideMigrationResult {
  carrierOverrides: Record<number, string>;
  stitchOverrides: Record<number, StitchHeightOp>;
  anchorOverrides: Record<number, StitchAnchor>;
  migratedCount: number;
  droppedCount: number;
}

function circularAngleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

/**
 * Migrate per-stitch overrides across a geometry/profile recompilation using geometric spatial locators
 * (branchId, normalized height yNorm, angular azimuth) instead of raw sequential loop IDs.
 */
export function migrateOverridesByLocator(
  prevPattern: CrochetPatternResult,
  nextPattern: CrochetPatternResult,
  carrierOverrides: Record<number, string>,
  stitchOverrides: Record<number, StitchHeightOp>,
  anchorOverrides: Record<number, StitchAnchor>,
): OverrideMigrationResult {
  const affectedIds = new Set<number>([
    ...Object.keys(carrierOverrides).map(Number),
    ...Object.keys(stitchOverrides).map(Number),
    ...Object.keys(anchorOverrides).map(Number),
  ]);

  if (affectedIds.size === 0) {
    return {
      carrierOverrides: {},
      stitchOverrides: {},
      anchorOverrides: {},
      migratedCount: 0,
      droppedCount: 0,
    };
  }

  const prevLoops = prevPattern.csn.block2_structures.loops;
  const nextLoops = nextPattern.csn.block2_structures.loops;
  const prevById = new Map<number, StitchNode>();
  let prevMaxY = 0.01;
  for (const lp of prevLoops) {
    prevById.set(lp.id, lp);
    if (lp.position[1] > prevMaxY) prevMaxY = lp.position[1];
  }

  let nextMaxY = 0.01;
  for (const lp of nextLoops) {
    if (lp.position[1] > nextMaxY) nextMaxY = lp.position[1];
  }

  const nextLocators = nextLoops.map((lp) => ({
    id: lp.id,
    branchId: lp.branchId ?? 0,
    yNorm: lp.position[1] / nextMaxY,
    angle: Math.atan2(lp.position[2], lp.position[0]),
  }));

  const nextCarrier: Record<number, string> = {};
  const nextStitch: Record<number, StitchHeightOp> = {};
  const nextAnchor: Record<number, StitchAnchor> = {};
  const claimedNextIds = new Set<number>();
  let migratedCount = 0;
  let droppedCount = 0;

  for (const prevId of affectedIds) {
    const prevLp = prevById.get(prevId);
    if (!prevLp) {
      droppedCount++;
      continue;
    }
    const prevBranch = prevLp.branchId ?? 0;
    const prevY = prevLp.position[1] / prevMaxY;
    const prevAngle = Math.atan2(prevLp.position[2], prevLp.position[0]);

    let bestId: number | null = null;
    let bestCost = Infinity;
    for (const cand of nextLocators) {
      if (cand.branchId !== prevBranch) continue;
      const dy = Math.abs(cand.yNorm - prevY);
      const da = circularAngleDiff(cand.angle, prevAngle) / Math.PI;
      const claimPenalty = claimedNextIds.has(cand.id) ? 0.08 : 0;
      const cost = dy * 2.4 + da * 0.65 + claimPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        bestId = cand.id;
      }
    }

    if (bestId === null || bestCost > 0.45) {
      droppedCount++;
      continue;
    }

    claimedNextIds.add(bestId);
    if (prevId in carrierOverrides) nextCarrier[bestId] = carrierOverrides[prevId];
    if (prevId in stitchOverrides) nextStitch[bestId] = stitchOverrides[prevId];
    if (prevId in anchorOverrides) nextAnchor[bestId] = anchorOverrides[prevId];
    migratedCount++;
  }

  return {
    carrierOverrides: nextCarrier,
    stitchOverrides: nextStitch,
    anchorOverrides: nextAnchor,
    migratedCount,
    droppedCount,
  };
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
  roundJoinMode?: RoundJoinMode;
  openTop?: boolean;
  accents?: AccentPart[];
  referenceMeshPositions?: Float32Array;
  /** Block 1 per-loop color overrides (loop_id -> hex) */
  carrierOverrides?: Record<number, string>;
  /** Block 2 per-loop stitch height overrides (loop_id -> slst/sc/hdc/dc) */
  stitchOverrides?: Record<number, StitchHeightOp>;
  /** Block 2 per-loop top-V insertion anchor overrides (loop_id -> both/BLO/FLO) */
  anchorOverrides?: Record<number, StitchAnchor>;
}

/**
 * Strict Crochet Loop DAG & Stitch-Mesh Validator:
 * - No duplicate loop_ids
 * - Bidirectional consistency between parentIds and childIds
 * - Exact 1:1 correspondence between loopEdges and all (parentId -> childId) relationships (catches missing edges!)
 * - Acyclic Wale edges (parent.roundIndex < child.roundIndex)
 * - Physical parent/child fan-out bounds (<= 2) & stitch-kind parent expectations
 * - Stitch-Mesh face vertex existence & arity check (quad=4, pentagon=5, triangle=3)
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
  const expectedEdgeCounts = new Map<string, number>();

  for (const lp of loops) {
    if (lp.parentIds.length > maxParents) maxParents = lp.parentIds.length;
    if (lp.childIds.length > maxChildren) maxChildren = lp.childIds.length;
    if (lp.parentIds.length > 2) {
      errors.push(`线圈 #${lp.id} 父线圈数 (${lp.parentIds.length}) 超过物理上限 2`);
    }
    if (lp.childIds.length > 2) {
      errors.push(`线圈 #${lp.id} 子线圈扇出 (${lp.childIds.length}) 超过标准加针上限 2`);
    }
    if (lp.kind === 'MR' && lp.parentIds.length !== 0) {
      errors.push(`起针线圈 #${lp.id} 不应存在父线圈`);
    }
    if (lp.kind !== 'MR' && lp.parentIds.length === 0) {
      errors.push(`非起针线圈 #${lp.id} (R${lp.roundIndex + 1}) 缺少父线圈锚点`);
    }

    // Bidirectional parent -> child verification + expected Wale edge ledger
    for (const pid of lp.parentIds) {
      const parent = loopMap.get(pid);
      if (!parent) {
        errors.push(`线圈 #${lp.id} 引用了不存在的父线圈 #${pid}`);
        continue;
      }
      if (!parent.childIds.includes(lp.id)) {
        errors.push(`父子关系不对称：#${lp.id} 声明父线圈 #${pid}，但 #${pid}.childIds 未包含 #${lp.id}`);
      }
      const key = `${pid}->${lp.id}`;
      expectedEdgeCounts.set(key, (expectedEdgeCounts.get(key) ?? 0) + 1);
    }

    for (const cid of lp.childIds) {
      const child = loopMap.get(cid);
      if (!child) {
        errors.push(`线圈 #${lp.id} 引用了不存在的子线圈 #${cid}`);
      } else if (!child.parentIds.includes(lp.id)) {
        errors.push(`父子关系不对称：#${lp.id} 声明子线圈 #${cid}，但 #${cid}.parentIds 未包含 #${lp.id}`);
      }
    }
  }

  // Exact 1:1 edge correspondence check (catches deleted/empty loopEdges!)
  const actualEdgeCounts = new Map<string, number>();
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
    const key = `${edge.parentId}->${edge.childId}`;
    actualEdgeCounts.set(key, (actualEdgeCounts.get(key) ?? 0) + 1);
  }

  let missingEdgeCount = 0;
  for (const [key, expected] of expectedEdgeCounts.entries()) {
    const actual = actualEdgeCounts.get(key) ?? 0;
    if (actual < expected) missingEdgeCount += expected - actual;
  }
  if (missingEdgeCount > 0) {
    errors.push(`loopEdges 缺失 ${missingEdgeCount} 条应存在的 Wale 父子连接边`);
  }

  let extraEdgeCount = 0;
  for (const [key, actual] of actualEdgeCounts.entries()) {
    const expected = expectedEdgeCounts.get(key) ?? 0;
    if (actual > expected) extraEdgeCount += actual - expected;
  }
  if (extraEdgeCount > 0) {
    errors.push(`loopEdges 包含 ${extraEdgeCount} 条与线圈父子列表不对应的多余边`);
  }

  // Verify Stitch-Mesh face references and polygon vertex counts
  let quadCount = 0;
  let pentagonCount = 0;
  let triangleCount = 0;
  let invalidFaceCount = 0;
  for (const f of faces) {
    const expectedVerts = f.kind === 'pentagon' ? 5 : f.kind === 'triangle' ? 3 : 4;
    if (f.loopIds.length !== expectedVerts || !f.loopIds.every((id) => loopMap.has(id))) {
      invalidFaceCount++;
    }
    if (f.kind === 'quad') quadCount++;
    else if (f.kind === 'pentagon') pentagonCount++;
    else triangleCount++;
  }
  if (invalidFaceCount > 0) {
    errors.push(`Stitch-Mesh 中有 ${invalidFaceCount} 个面片顶点数量或引用无效`);
  }

  const expectedOpen = loops.filter((l) => l.childIds.length === 0).map((l) => l.id);
  const expectedOpenSet = new Set(expectedOpen);
  if (
    expectedOpen.length !== openLoops.length ||
    openLoops.some((id) => !expectedOpenSet.has(id))
  ) {
    errors.push(`open_loops 集合与未消费活线圈不一致`);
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
    roundJoinMode = 'spiral',
    openTop = false,
    accents = [],
    referenceMeshPositions,
    carrierOverrides = {},
    stitchOverrides = {},
    anchorOverrides = {},
  } = opts;

  const startsAtOpenRim = openTop && direction === 'top-down';
  const crochetMode: CrochetMode = openTop ? 'openVessel' : 'amigurumi';
  const foundationMode: FoundationMode = startsAtOpenRim ? 'open_chain' : 'magic_ring';

  const sampled = sampleSectionsByArcLength(sections, gauge.rowHeightCm, direction, startsAtOpenRim);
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
      if (startsAtOpenRim) {
        // Open-rim top-down vessel: start directly with a foundation chain ring matching actual rim circumference
        targetCount = Math.max(6, targetCount);
      } else {
        // Classic Amigurumi magic ring starts at 6 (or 8 for flatter base)
        targetCount = sec.perimeterCm > gauge.stitchWidthCm * 7.5 ? 8 : 6;
      }
    } else if (r === sampled.length - 1 && (!openTop || startsAtOpenRim)) {
      // Close the final pole neatly down to 6 stitches (either top of closed doll or bottom of top-down open vessel)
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
      startsAtOpenRim,
    );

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

    // Slight spiral vertical progression per stitch in spiral mode; flat horizontal course in joined mode
    const spiralDeltaY =
      roundJoinMode === 'joined' || r >= sampled.length - 1 ? 0 : (yNextScene - yBaseScene) * 0.85;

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
      const ny = r === 0 && !startsAtOpenRim ? -0.85 : nVert;
      const nz = rz * nHoriz;
      const nLen = Math.hypot(nx, ny, nz) || 1;

      const loopId = stitchGlobalId++;
      const overrideColor = carrierOverrides[loopId];
      const heightOp: StitchHeightOp = stitchOverrides[loopId] ?? 'sc';
      const anchor: StitchAnchor = anchorOverrides[loopId] ?? 'both';

      stitches.push({
        id: loopId,
        roundIndex: r,
        indexInRound: i,
        kind: expandedKinds[i] ?? 'sc',
        heightOp,
        anchor,
        position: [x, y, z],
        normal: [nx / nLen, ny / nLen, nz / nLen],
        tangent: [tx, 0, tz],
        parentIds: expandedParents[i] ?? [],
        childIds: [],
        color: overrideColor ?? sec.color,
        hasColorOverride: Boolean(overrideColor),
      });
    }

    const roundAnchor: StitchAnchor =
      stitches.length > 0 && stitches.every((s) => s.anchor === 'BLO')
        ? 'BLO'
        : stitches.length > 0 && stitches.every((s) => s.anchor === 'FLO')
          ? 'FLO'
          : 'both';

    // Derive human-readable notation directly from final StitchNodes so heightOp, anchor, joinMode & color overrides stay 100% synced!
    const { cnText, usText } = formatRoundFromStitches(operations, stitches, r, {
      foundationMode: r === 0 ? foundationMode : undefined,
      roundJoinMode,
      roundAnchor,
    });

    rounds.push({
      roundNumber: r + 1,
      stitchCount: actualCount,
      prevStitchCount: r === 0 ? 0 : prevStitchCount,
      yScene: yBaseScene,
      meanRadiusScene: sec.meanRadiusCm * sceneScale,
      perimeterCm: sec.perimeterCm,
      color: sec.color,
      anchor: roundAnchor,
      joinMode: roundJoinMode,
      foundationMode: r === 0 ? foundationMode : undefined,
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
      crochetMode,
      foundationMode,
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
    },
    validation,
  };

  const result: CrochetPatternResult = {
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

  const executionPlan = buildCrochetExecutionPlan(rounds, []);
  csn.executionPlan = executionPlan;
  result.executionPlan = executionPlan;

  const program = compileCrochetProgram(result);
  const replayVerification = replayAndVerifyCrochetProgram(program, result);
  result.program = program;
  result.replayVerification = replayVerification;
  result.csn.program = program;
  result.csn.replayVerification = replayVerification;
  result.craftAudit = auditCrochetCraft(result);
  return result;
}

export function compilePresetModel(
  preset: PresetModel,
  gauge: YarnGauge,
  heightCm: number,
  staggered: boolean,
  direction: GrowthDirection,
  carrierOverrides?: Record<number, string>,
  stitchOverrides?: Record<number, StitchHeightOp>,
  roundJoinMode: RoundJoinMode = 'spiral',
  anchorOverrides?: Record<number, StitchAnchor>,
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
    roundJoinMode,
    openTop: preset.openTop,
    accents: preset.accents,
    carrierOverrides,
    stitchOverrides,
    anchorOverrides,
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
  roundJoinMode: RoundJoinMode = 'spiral',
  anchorOverrides?: Record<number, StitchAnchor>,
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
    roundJoinMode,
    openTop,
    referenceMeshPositions: parsed.normalizedPositions,
    carrierOverrides,
    stitchOverrides,
    anchorOverrides,
  });
}

/**
 * Format the entire pattern as clean Markdown text for export/copying.
 */
export function exportPatternMarkdown(pattern: CrochetPatternResult, std: 'cn' | 'us'): string {
  const joinLabel =
    pattern.csn.block1_metadata.roundJoinMode === 'joined'
      ? '每圈引拔立起（齐平换色）'
      : '连续螺旋圈钩';
  const foundationLabel =
    pattern.csn.block1_metadata.foundationMode === 'open_chain'
      ? '开放口沿锁针起针成环'
      : '环形起针一体成型';

  const lines: string[] = [
    `# ${pattern.title} — 钩针图解`,
    ``,
    `- **尺寸**: 约高 ${pattern.heightCm} cm × 最大宽 ${pattern.maxWidthCm} cm`,
    `- **线材与钩针**: ${pattern.gauge.label} (${pattern.gauge.hookMm} mm)`,
    `- **编织方式**: ${foundationLabel} · ${joinLabel}（${pattern.direction === 'bottom-up' ? '自下而上' : '自上而下'}${pattern.staggered ? '，错位加减针' : ''}）`,
    `- **统计**: 共 ${pattern.rounds.length} 圈 / ${pattern.totalStitches} 针 / 约 ${pattern.estimatedYarnMeters} m (${pattern.estimatedYarnGrams} g) / 预计 ${pattern.estimatedMinutes} 分钟`,
    ``,
  ];

  if (pattern.executionPlan && pattern.executionPlan.segments.length > 1) {
    const ep = pattern.executionPlan;
    lines.push(
      `## 执行规划与断线衔接`,
      ``,
      `- **连续执行段**: ${ep.segments.length} 段（零分支交替，单勾线编织） · **断线次数**: ${ep.metrics.yarnCutCount} 次 · **重新接线**: ${ep.metrics.reattachCount} 次${ep.metrics.maxHeldLiveLoops > 0 ? ` · **最大暂存活线圈**: ${ep.metrics.maxHeldLiveLoops} 针` : ''}`,
      ...ep.segments.map((seg, idx) => `${idx + 1}. ${seg.summary}`),
      ``,
    );
  }

  lines.push(
    `## 逐圈图解 (${std === 'cn' ? '中文符号：X=短针 V=加针 A=减针 T=中长针 F=长针 SL=引拔 BLO=内半针 FLO=外半针' : 'US Notation: sc / inc / dec / hdc / dc / sl st / BLO / FLO'})`,
    ``,
  );

  // Index actionable Split/Merge construction steps by roundNumber
  const eventsByRound = new Map<number, string[]>();
  for (const ev of pattern.csn.block2_structures.events ?? []) {
    if (ev.kind === 'split' || ev.kind === 'merge') {
      const list = eventsByRound.get(ev.roundNumber) ?? [];
      list.push(ev.actionDetail ?? ev.note);
      eventsByRound.set(ev.roundNumber, list);
    }
  }

  const cutTransitionsByRound = new Map<number, string[]>();
  for (const tr of pattern.executionPlan?.transitions ?? []) {
    if (tr.requiresYarnCut) {
      const list = cutTransitionsByRound.get(tr.beforeRound) ?? [];
      list.push(std === 'cn' ? tr.instructionCn : tr.instructionUs);
      cutTransitionsByRound.set(tr.beforeRound, list);
    }
  }

  for (const rd of pattern.rounds) {
    const roundCuts = cutTransitionsByRound.get(rd.roundNumber);
    if (roundCuts) {
      for (const cue of roundCuts) {
        lines.push(`> **断线/换段提示（R${rd.roundNumber} 前）**：${cue}`);
      }
    }
    const roundEvents = eventsByRound.get(rd.roundNumber);
    if (roundEvents) {
      for (const detail of roundEvents) {
        lines.push(`> **结构节点（R${rd.roundNumber} 前）**：${detail}`);
      }
    }
    const colorTrans = analyzeRoundColorTransitions(pattern, rd.roundNumber);
    const colorNote = colorTrans.roundStartChange
      ? `  <!-- 换色 ${colorTrans.roundStartChange.to.toUpperCase()} -->`
      : '';
    const text = std === 'cn' ? rd.cnText : rd.usText;
    const warn = rd.curvatureWarning ? ' ⚠ 曲率较陡' : '';
    lines.push(`- **R${rd.roundNumber}**: ${text}${warn}${colorNote}`);
  }

  const notes = pattern.accents.map((a) => a.crochetNote).filter(Boolean);
  if (notes.length > 0) {
    lines.push(``, `## 配件与收尾建议`, ``);
    for (const n of notes) {
      lines.push(`- ${n}`);
    }
  }

  if (pattern.craftAudit && pattern.craftAudit.issues.length > 0) {
    lines.push(``, `## 工艺自检提醒`, ``);
    for (const issue of pattern.craftAudit.issues) {
      lines.push(`- **${issue.title}**：${issue.detail}`);
    }
  }

  return lines.join('\n');
}
