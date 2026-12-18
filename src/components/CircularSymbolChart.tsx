import React, { useMemo, useState } from 'react';
import type { CrochetPatternResult, StitchAnchor, StitchHeightOp, StitchKind, StitchNode } from '../core/types';

interface CircularSymbolChartProps {
  pattern: CrochetPatternResult;
  activeRound: number;
  selectedLoopId?: number | null;
  onSelectRound: (roundNumber: number) => void;
  onSelectLoopId?: (loopId: number, roundNumber: number) => void;
  defaultLayout?: 'strip' | 'radial';
}

interface ArmRenderMeta {
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  loopId: number | null;
  color: string;
  hasColorOverride: boolean;
}

interface OpRenderMeta {
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  loopId: number | null;
  color: string;
  hasColorOverride: boolean;
  arm0?: ArmRenderMeta;
  arm1?: ArmRenderMeta;
}

function toArmMeta(st: StitchNode | undefined, roundAnchor?: StitchAnchor): ArmRenderMeta {
  const effAnchor: StitchAnchor =
    st?.anchor && st.anchor !== 'both' ? st.anchor : roundAnchor ?? 'both';
  return {
    heightOp: st?.heightOp ?? 'sc',
    anchor: effAnchor,
    loopId: st?.id ?? null,
    color: st?.color ?? '#3E6B5C',
    hasColorOverride: Boolean(st?.hasColorOverride),
  };
}

function buildOpMetaList(ops: StitchKind[], stitches: StitchNode[], roundAnchor?: StitchAnchor): OpRenderMeta[] {
  const list: OpRenderMeta[] = [];
  let stCur = 0;
  for (const op of ops) {
    const st = stitches[stCur];
    if (op === 'inc') {
      const st2 = stitches[stCur + 1];
      const arm0 = toArmMeta(st, roundAnchor);
      const arm1 = toArmMeta(st2 ?? st, roundAnchor);
      list.push({
        heightOp: arm0.heightOp,
        anchor: arm0.anchor !== 'both' ? arm0.anchor : arm1.anchor,
        loopId: arm0.loopId,
        color: arm0.hasColorOverride ? arm0.color : arm1.hasColorOverride ? arm1.color : arm0.color,
        hasColorOverride: arm0.hasColorOverride || arm1.hasColorOverride,
        arm0,
        arm1,
      });
      stCur += 2;
    } else {
      const effAnchor = st?.anchor && st.anchor !== 'both' ? st.anchor : roundAnchor ?? 'both';
      list.push({
        heightOp: st?.heightOp ?? 'sc',
        anchor: effAnchor,
        loopId: st?.id ?? null,
        color: st?.color ?? '#27272A',
        hasColorOverride: Boolean(st?.hasColorOverride),
      });
      stCur += 1;
    }
  }
  return list;
}

function renderSmallAnchorArc(cx: number, yBase: number, halfSpan: number, anchor: StitchAnchor, key: string) {
  if (anchor === 'BLO') {
    return (
      <path
        key={key}
        d={`M ${cx - halfSpan} ${yBase} Q ${cx} ${yBase + halfSpan * 0.62} ${cx + halfSpan} ${yBase}`}
        fill="none"
        stroke="#2E4A8F"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    );
  }
  if (anchor === 'FLO') {
    return (
      <path
        key={key}
        d={`M ${cx - halfSpan} ${yBase + halfSpan * 0.5} Q ${cx} ${yBase - halfSpan * 0.12} ${cx + halfSpan} ${yBase + halfSpan * 0.5}`}
        fill="none"
        stroke="#B86B22"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    );
  }
  if (anchor === 'FP') {
    const r = halfSpan * 0.88;
    return (
      <path
        key={key}
        d={`M ${cx + r * 0.55} ${yBase - r * 0.7} C ${cx - r * 0.92} ${yBase - r * 0.65} ${cx - r * 0.92} ${yBase + r * 0.68} ${cx + r * 0.55} ${yBase + r * 0.72}`}
        fill="none"
        stroke="#3E6B5C"
        strokeWidth={1.35}
        strokeLinecap="round"
      />
    );
  }
  if (anchor === 'BP') {
    const r = halfSpan * 0.88;
    return (
      <path
        key={key}
        d={`M ${cx - r * 0.55} ${yBase - r * 0.7} C ${cx + r * 0.92} ${yBase - r * 0.65} ${cx + r * 0.92} ${yBase + r * 0.68} ${cx - r * 0.55} ${yBase + r * 0.72}`}
        fill="none"
        stroke="#9A4A3A"
        strokeWidth={1.35}
        strokeLinecap="round"
      />
    );
  }
  return null;
}

function renderIncArmNode(
  s: number,
  side: -1 | 1,
  arm: ArmRenderMeta,
  stroke: string,
  key: string,
) {
  const spread = s * 0.62 * side;
  const topY = -s * 0.68;
  const botY = s * 0.72;
  if (arm.heightOp === 'slst') {
    return (
      <g key={key}>
        <line
          x1={0}
          y1={botY}
          x2={spread * 0.72}
          y2={-s * 0.28}
          stroke={stroke}
          strokeWidth={1.3}
          strokeLinecap="round"
        />
        <circle cx={spread * 0.82} cy={-s * 0.42} r={s * 0.24} fill={stroke} />
      </g>
    );
  }
  if (arm.heightOp === 'ch') {
    return (
      <g key={key}>
        <ellipse
          cx={spread * 0.55}
          cy={-s * 0.08}
          rx={s * 0.36}
          ry={s * 0.22}
          fill="none"
          stroke={stroke}
          strokeWidth={1.3}
        />
      </g>
    );
  }
  return (
    <g key={key}>
      <path
        d={`M 0 ${botY} L ${spread} ${topY}`}
        fill="none"
        stroke={stroke}
        strokeWidth={1.45}
        strokeLinecap="round"
      />
      {arm.heightOp === 'hdc' || arm.heightOp === 'dc' || arm.heightOp === 'tr' ? (
        <>
          <line
            x1={spread - s * 0.28}
            y1={topY}
            x2={spread + s * 0.28}
            y2={topY}
            stroke={stroke}
            strokeWidth={1.3}
            strokeLinecap="round"
          />
          {(arm.heightOp === 'dc' || arm.heightOp === 'tr') && (
            <line
              x1={spread * 0.52 - s * 0.22}
              y1={s * 0.04}
              x2={spread * 0.52 + s * 0.22}
              y2={-s * 0.18}
              stroke={stroke}
              strokeWidth={1.2}
              strokeLinecap="round"
            />
          )}
          {arm.heightOp === 'tr' && (
            <line
              x1={spread * 0.34 - s * 0.22}
              y1={s * 0.34}
              x2={spread * 0.34 + s * 0.22}
              y2={s * 0.12}
              stroke={stroke}
              strokeWidth={1.2}
              strokeLinecap="round"
            />
          )}
        </>
      ) : (
        <path
          d={`M ${spread * 1.03} ${-s * 0.16} L ${spread * 0.19} ${-s * 0.34}`}
          fill="none"
          stroke={stroke}
          strokeWidth={1.2}
          strokeLinecap="round"
        />
      )}
    </g>
  );
}

/**
 * Authentic JIS / Japanese & Craft Yarn Council Standard Crochet Symbol Renderer:
 *  - sc (短针): balanced cross ×
 *  - sc inc (加针 V): two slanted crossed-legs sharing ONE bottom insertion foot (supports per-arm color/height/anchor!)
 *  - sc2tog (减针 A): two slanted crossed-legs rising from TWO feet and merging at ONE top apex
 *  - hdc (中长针 T): T-post
 *  - dc (长针 F): T-post with central diagonal slash
 *  - slst (引拔): solid oval dot ●
 *  - BLO (后半针): upward-concave arc ⌣ beneath the stitch foot
 *  - FLO (外半针): downward-concave arc ⌢ beneath the stitch foot
 */
function renderJisSymbol(
  kind: StitchKind,
  heightOp: StitchHeightOp,
  anchor: StitchAnchor | undefined,
  x: number,
  y: number,
  angleDeg: number,
  size: number,
  key: string,
  dimmed = false,
  isSelectedLoop = false,
  overrideColor?: string,
  onClick?: (e: React.MouseEvent) => void,
  incArms?: {
    arm0: ArmRenderMeta;
    arm1: ArmRenderMeta;
    selectedLoopId?: number | null;
    onSelectArm?: (loopId: number, e: React.MouseEvent) => void;
  },
) {
  const s = size;
  const opacity = dimmed ? 0.35 : 1;

  if (kind === 'inc' && incArms) {
    const { arm0, arm1, selectedLoopId, onSelectArm } = incArms;
    const sel0 = selectedLoopId != null && arm0.loopId === selectedLoopId;
    const sel1 = selectedLoopId != null && arm1.loopId === selectedLoopId;
    const leftStroke = arm0.hasColorOverride
      ? arm0.color
      : arm0.heightOp === 'dc' || arm0.heightOp === 'hdc'
        ? '#2E4A8F'
        : '#3E6B5C';
    const rightStroke = arm1.hasColorOverride
      ? arm1.color
      : arm1.heightOp === 'dc' || arm1.heightOp === 'hdc'
        ? '#2E4A8F'
        : '#3E6B5C';

    const anchorsEl =
      arm0.anchor === arm1.anchor ? (
        renderSmallAnchorArc(0, s * 0.96, s * 0.48, arm0.anchor, `${key}-a`)
      ) : (
        <>
          {renderSmallAnchorArc(-s * 0.36, s * 0.96, s * 0.32, arm0.anchor, `${key}-a0`)}
          {renderSmallAnchorArc(s * 0.36, s * 0.96, s * 0.32, arm1.anchor, `${key}-a1`)}
        </>
      );

    return (
      <g
        key={key}
        opacity={opacity}
        transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)})`}
        className={onSelectArm ? 'cursor-pointer' : undefined}
      >
        {(sel0 || sel1) && (
          <circle
            cx={sel0 && !sel1 ? -s * 0.3 : sel1 && !sel0 ? s * 0.3 : 0}
            cy={0}
            r={s * 0.95}
            fill="#2E4A8F"
            fillOpacity={0.14}
            stroke="#2E4A8F"
            strokeWidth={1.3}
          />
        )}
        {arm0.hasColorOverride && (
          <circle cx={-s * 0.3} cy={-s * 0.15} r={s * 0.52} fill={arm0.color} fillOpacity={0.22} />
        )}
        {arm1.hasColorOverride && (
          <circle cx={s * 0.3} cy={-s * 0.15} r={s * 0.52} fill={arm1.color} fillOpacity={0.22} />
        )}
        {renderIncArmNode(s, -1, arm0, leftStroke, `${key}-l`)}
        {renderIncArmNode(s, 1, arm1, rightStroke, `${key}-r`)}
        {anchorsEl}
        {onSelectArm && arm0.loopId != null && (
          <rect
            x={-Math.max(s * 1.1, 6)}
            y={-Math.max(s * 1.1, 6)}
            width={Math.max(s * 1.1, 6)}
            height={Math.max(s * 2.2, 12)}
            fill="transparent"
            onClick={(e) => onSelectArm(arm0.loopId!, e)}
          />
        )}
        {onSelectArm && arm1.loopId != null && (
          <rect
            x={0}
            y={-Math.max(s * 1.1, 6)}
            width={Math.max(s * 1.1, 6)}
            height={Math.max(s * 2.2, 12)}
            fill="transparent"
            onClick={(e) => onSelectArm(arm1.loopId!, e)}
          />
        )}
      </g>
    );
  }

  const anchorArc = renderSmallAnchorArc(0, s * 0.96, s * 0.48, anchor ?? 'both', `${key}-arc`);

  const halo = isSelectedLoop ? (
    <circle
      cx={0}
      cy={0}
      r={s * 1.12}
      fill="#2E4A8F"
      fillOpacity={0.14}
      stroke="#2E4A8F"
      strokeWidth={1.35}
    />
  ) : overrideColor ? (
    <circle cx={0} cy={0} r={s * 0.82} fill={overrideColor} fillOpacity={0.22} />
  ) : null;

  const hitTarget = onClick ? (
    <circle cx={0} cy={0} r={Math.max(s * 1.15, 6)} fill="transparent" />
  ) : null;

  const wrap = (children: React.ReactNode) => (
    <g
      key={key}
      opacity={opacity}
      transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)})`}
      onClick={onClick}
      className={onClick ? 'cursor-pointer' : undefined}
    >
      {hitTarget}
      {halo}
      {children}
      {anchorArc}
    </g>
  );

  // Height-mutated non-sc overrides (slst / ch / hdc / dc / tr) take their authentic JIS post shapes
  if ((kind === 'sc' || kind === 'MR') && heightOp === 'slst') {
    return wrap(<ellipse cx={0} cy={0} rx={s * 0.38} ry={s * 0.24} fill={overrideColor ?? '#18181B'} />);
  }

  if ((kind === 'sc' || kind === 'MR') && heightOp === 'ch') {
    return wrap(
      <ellipse
        cx={0}
        cy={0}
        rx={s * 0.54}
        ry={s * 0.32}
        fill="none"
        stroke={overrideColor ?? '#2E4A8F'}
        strokeWidth={1.35}
      />,
    );
  }

  if ((kind === 'sc' || kind === 'MR') && heightOp === 'hdc') {
    return wrap(
      <path
        d={`M 0 ${s * 0.72} L 0 ${-s * 0.72} M ${-s * 0.56} ${-s * 0.72} L ${s * 0.56} ${-s * 0.72}`}
        fill="none"
        stroke={overrideColor ?? '#2E4A8F'}
        strokeWidth={1.4}
        strokeLinecap="round"
      />,
    );
  }

  if ((kind === 'sc' || kind === 'MR') && heightOp === 'dc') {
    return wrap(
      <path
        d={`M 0 ${s * 0.82} L 0 ${-s * 0.82} M ${-s * 0.56} ${-s * 0.82} L ${s * 0.56} ${-s * 0.82} M ${-s * 0.36} ${s * 0.14} L ${s * 0.36} ${-s * 0.18}`}
        fill="none"
        stroke={overrideColor ?? '#2E4A8F'}
        strokeWidth={1.4}
        strokeLinecap="round"
      />,
    );
  }

  if ((kind === 'sc' || kind === 'MR') && heightOp === 'tr') {
    return wrap(
      <path
        d={`M 0 ${s * 0.92} L 0 ${-s * 0.92} M ${-s * 0.56} ${-s * 0.92} L ${s * 0.56} ${-s * 0.92} M ${-s * 0.36} ${-s * 0.04} L ${s * 0.36} ${-s * 0.32} M ${-s * 0.36} ${s * 0.38} L ${s * 0.36} ${s * 0.1}`}
        fill="none"
        stroke={overrideColor ?? '#2E4A8F'}
        strokeWidth={1.4}
        strokeLinecap="round"
      />,
    );
  }

  // Fallback Legend JIS Single Crochet Increase (2 sc in 1 st)
  if (kind === 'inc') {
    const stroke = overrideColor ?? '#3E6B5C';
    return wrap(
      <>
        <path
          d={`M ${-s * 0.62} ${-s * 0.68} L 0 ${s * 0.72} L ${s * 0.62} ${-s * 0.68}`}
          fill="none"
          stroke={stroke}
          strokeWidth={1.45}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={`M ${-s * 0.64} ${-s * 0.16} L ${-s * 0.12} ${-s * 0.34} M ${s * 0.12} ${-s * 0.34} L ${s * 0.64} ${-s * 0.16}`}
          fill="none"
          stroke={stroke}
          strokeWidth={1.2}
          strokeLinecap="round"
        />
      </>,
    );
  }

  // JIS Standard Single Crochet Decrease (sc2tog): inverted V meeting at top apex with crossed ticks
  if (kind === 'dec') {
    const stroke = overrideColor ?? '#B86B22';
    return wrap(
      <>
        <path
          d={`M ${-s * 0.64} ${s * 0.72} L 0 ${-s * 0.72} L ${s * 0.64} ${s * 0.72}`}
          fill="none"
          stroke={stroke}
          strokeWidth={1.45}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={`M ${-s * 0.62} ${s * 0.18} L ${-s * 0.12} ${s * 0.34} M ${s * 0.12} ${s * 0.34} L ${s * 0.62} ${s * 0.18}`}
          fill="none"
          stroke={stroke}
          strokeWidth={1.2}
          strokeLinecap="round"
        />
      </>,
    );
  }

  // Standard JIS Single Crochet (×) or Magic Ring base stitch
  return wrap(
    <path
      d={`M ${-s * 0.54} ${-s * 0.54} L ${s * 0.54} ${s * 0.54} M ${s * 0.54} ${-s * 0.54} L ${-s * 0.54} ${s * 0.54}`}
      fill="none"
      stroke={overrideColor ?? (kind === 'MR' ? '#2E4A8F' : '#27272A')}
      strokeWidth={1.35}
      strokeLinecap="round"
    />,
  );
}

/**
 * Standard Japanese / JIS Crochet Symbol Diagram with two views:
 *  1. Unrolled Standard JIS Strip Chart (default — accurately handles 3D shrinking rounds, multi-branch Reeb rounds, and BLO/FLO anchors)
 *  2. Zoomed Radial Chart (7-ring high-clarity window around activeRound)
 * Clicking any individual JIS stitch selects that stitch and syncs with 3D viewport + topology panel.
 */
export const CircularSymbolChart: React.FC<CircularSymbolChartProps> = ({
  pattern,
  activeRound,
  selectedLoopId,
  onSelectRound,
  onSelectLoopId,
  defaultLayout = 'strip',
}) => {
  const [chartLayout, setChartLayout] = useState<'strip' | 'radial'>(defaultLayout);
  const totalRounds = pattern.rounds.length;
  const isJoinedPattern = pattern.csn.block1_metadata.roundJoinMode === 'joined';
  const hasTrStitches = useMemo(
    () => pattern.csn.block2_structures.loops.some((l) => l.heightOp === 'tr'),
    [pattern],
  );
  const hasChStitches = useMemo(
    () => pattern.csn.block2_structures.loops.some((l) => l.heightOp === 'ch'),
    [pattern],
  );
  const hasPostStitches = useMemo(
    () => pattern.csn.block2_structures.loops.some((l) => l.anchor === 'FP' || l.anchor === 'BP'),
    [pattern],
  );

  // Compact 6-7 round high-legibility sliding window centered around activeRound
  const windowSize = chartLayout === 'strip' ? Math.min(6, totalRounds) : Math.min(7, totalRounds);
  const windowStart = useMemo(() => {
    if (totalRounds <= windowSize) return 0;
    const half = Math.floor(windowSize / 2);
    return Math.max(0, Math.min(totalRounds - windowSize, activeRound - 1 - half));
  }, [totalRounds, windowSize, activeRound]);

  const displayRounds = pattern.rounds.slice(windowStart, windowStart + windowSize);
  const isShrinkingWindow =
    displayRounds.length > 1 &&
    displayRounds[displayRounds.length - 1].stitchCount < displayRounds[0].stitchCount;

  // Strip view geometry (bottom-to-top rows matching real crochet growth!)
  const stripW = 460;
  const stripH = 310;
  const padL = isJoinedPattern ? 54 : 44;
  const padR = isJoinedPattern ? 52 : 44;
  const padT = 22;
  const padB = 22;
  const innerW = stripW - padL - padR;
  const innerH = stripH - padT - padB;
  const rowPitch = displayRounds.length > 1 ? innerH / (displayRounds.length - 1) : 48;

  // Radial view geometry (large readable rings, never >7 rings)
  const radSize = 460;
  const cx = radSize / 2;
  const cy = radSize / 2;
  const innerR = 36;
  const outerR = 208;
  const ringStep = displayRounds.length > 0 ? (outerR - innerR) / displayRounds.length : 28;

  return (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0" data-testid="jis-symbol-chart">
      {/* Header Controls: Chart Layout Toggle + Window Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
          <button
            type="button"
            onClick={() => setChartLayout('strip')}
            className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
              chartLayout === 'strip' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
            }`}
          >
            展开标准符号图
          </button>
          <button
            type="button"
            onClick={() => setChartLayout('radial')}
            className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
              chartLayout === 'radial' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
            }`}
          >
            局部环形图 (7圈)
          </button>
        </div>

        <span className="font-mono text-[#71717A] tabular-nums">
          JIS 视窗 R{windowStart + 1}–R{windowStart + displayRounds.length} / {totalRounds}
        </span>
      </div>

      {/* Authentic Vector JIS Legend Bar */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#52525B]">
        <span className="inline-flex items-center gap-1">
          <svg width="13" height="13" viewBox="-10 -10 20 20">
            {renderJisSymbol('sc', 'sc', undefined, 0, 0, 0, 7, 'leg-sc')}
          </svg>
          <span>短针 X</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[#3E6B5C]">
          <svg width="15" height="15" viewBox="-10 -10 20 20">
            {renderJisSymbol('inc', 'sc', undefined, 0, 0, 0, 7.5, 'leg-inc')}
          </svg>
          <span>加针 V</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[#B86B22]">
          <svg width="15" height="15" viewBox="-10 -10 20 20">
            {renderJisSymbol('dec', 'sc', undefined, 0, 0, 0, 7.5, 'leg-dec')}
          </svg>
          <span>减针 A</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[#2E4A8F]">
          <svg width="13" height="15" viewBox="-10 -10 20 20">
            {renderJisSymbol('sc', 'dc', undefined, 0, 0, 0, 7.5, 'leg-dc')}
          </svg>
          <span>长针 F</span>
        </span>
        {hasTrStitches && (
          <span className="inline-flex items-center gap-1 text-[#2E4A8F]">
            <svg width="13" height="15" viewBox="-10 -10 20 20">
              {renderJisSymbol('sc', 'tr', undefined, 0, 0, 0, 7.5, 'leg-tr')}
            </svg>
            <span>长长针 E</span>
          </span>
        )}
        {hasChStitches && (
          <span className="inline-flex items-center gap-1 text-[#2E4A8F]">
            <svg width="13" height="15" viewBox="-10 -10 20 20">
              {renderJisSymbol('sc', 'ch', undefined, 0, 0, 0, 7.5, 'leg-ch')}
            </svg>
            <span>锁针 ch</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1 text-[#2E4A8F]">
          <svg width="13" height="15" viewBox="-10 -10 20 20">
            {renderJisSymbol('sc', 'sc', 'BLO', 0, -1, 0, 6, 'leg-blo')}
          </svg>
          <span>BLO</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[#B86B22]">
          <svg width="13" height="15" viewBox="-10 -10 20 20">
            {renderJisSymbol('sc', 'sc', 'FLO', 0, -1, 0, 6, 'leg-flo')}
          </svg>
          <span>FLO</span>
        </span>
        {hasPostStitches && (
          <>
            <span className="inline-flex items-center gap-1 text-[#3E6B5C]">
              <svg width="14" height="16" viewBox="-10 -10 20 20">
                {renderJisSymbol('sc', 'dc', 'FP', 0, -1, 0, 6.2, 'leg-fp')}
              </svg>
              <span>外钩 FP</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[#9A4A3A]">
              <svg width="14" height="16" viewBox="-10 -10 20 20">
                {renderJisSymbol('sc', 'dc', 'BP', 0, -1, 0, 6.2, 'leg-bp')}
              </svg>
              <span>内钩 BP</span>
            </span>
          </>
        )}
        {isJoinedPattern && (
          <span className="inline-flex items-center gap-1 text-[#2E4A8F]">
            <svg width="14" height="12" viewBox="-8 -6 16 12">
              <ellipse cx={-3} cy={0} rx={3.6} ry={2.1} fill="none" stroke="#2E4A8F" strokeWidth={1.2} />
              <circle cx={4.5} cy={0} r={2} fill="#2E4A8F" />
            </svg>
            <span>起立/引拔</span>
          </span>
        )}
      </div>

      {/* Main SVG Diagram Container */}
      <div className="w-full flex-1 min-h-[260px] bg-[#FAFAF8] border border-[#E4E4DE] rounded-xl p-2 flex items-center justify-center overflow-hidden">
        {chartLayout === 'strip' ? (
          <svg
            id="crochet-symbol-svg"
            viewBox={`0 0 ${stripW} ${stripH}`}
            className="w-full h-full max-h-[340px] select-none"
            role="img"
            aria-label={`${pattern.title} JIS 展开钩针符号图解`}
          >
            {displayRounds.map((rd, idx) => {
              // Bottom-to-top row ordering matching physical bottom-up crochet
              const y = padT + innerH - idx * rowPitch;
              const isSelected = rd.roundNumber === activeRound;
              const isFuture = rd.roundNumber > activeRound;
              const ops = rd.operations;
              const opCount = ops.length;
              const maxDisplayOps = Math.min(opCount, 34);
              const truncated = opCount > maxDisplayOps;
              const cellW = innerW / Math.max(maxDisplayOps, 6);
              const symSize = Math.max(4.4, Math.min(8.4, cellW * 0.44, rowPitch * 0.25));
              const opMeta = buildOpMetaList(ops, rd.stitches, rd.anchor);
              const rowIsJoined = rd.joinMode === 'joined' && rd.roundNumber > 1;

              return (
                <g
                  key={rd.roundNumber}
                  onClick={() => onSelectRound(rd.roundNumber)}
                  className="cursor-pointer"
                >
                  {/* Selected row highlight band */}
                  {isSelected && (
                    <rect
                      x={4}
                      y={y - rowPitch * 0.42}
                      width={stripW - 8}
                      height={rowPitch * 0.84}
                      rx={6}
                      fill="#2E4A8F"
                      fillOpacity={0.07}
                      stroke="#2E4A8F"
                      strokeOpacity={0.35}
                      strokeWidth={1}
                    />
                  )}

                  {/* Baseline horizontal course rail */}
                  <line
                    x1={padL}
                    y1={y + symSize * 0.82}
                    x2={stripW - padR}
                    y2={y + symSize * 0.82}
                    stroke={isSelected ? '#2E4A8F' : '#DFDFD8'}
                    strokeWidth={isSelected ? 1.1 : 0.75}
                    strokeDasharray={isSelected ? undefined : '2 2'}
                  />

                  {/* Left: Color swatch + Round label */}
                  <rect
                    x={8}
                    y={y - 4.5}
                    width={7}
                    height={7}
                    rx={1.5}
                    fill={rd.color}
                    stroke="#00000025"
                    strokeWidth={0.6}
                  />
                  <text
                    x={19}
                    y={y + 3}
                    fontSize={9.2}
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight={isSelected ? 700 : 500}
                    fill={isSelected ? '#2E4A8F' : '#52525B'}
                  >
                    R{rd.roundNumber}
                  </text>

                  {/* Joined-round JIS starting chain oval ○ */}
                  {rowIsJoined && (
                    <ellipse
                      cx={padL - 8}
                      cy={y}
                      rx={3.8}
                      ry={2.2}
                      fill="none"
                      stroke="#2E4A8F"
                      strokeWidth={1.25}
                      opacity={isFuture ? 0.35 : 0.9}
                    />
                  )}

                  {/* Symbols spaced evenly left-to-right; clicking a symbol selects that stitch */}
                  {ops.slice(0, maxDisplayOps).map((op, opIdx) => {
                    const x = padL + (opIdx + 0.5) * (innerW / maxDisplayOps);
                    const meta = opMeta[opIdx];
                    const isSelectedLoop =
                      selectedLoopId != null && meta?.loopId != null && meta.loopId === selectedLoopId;
                    return renderJisSymbol(
                      op,
                      meta?.heightOp ?? 'sc',
                      meta?.anchor ?? rd.anchor,
                      x,
                      y,
                      0,
                      symSize,
                      `s-${rd.roundNumber}-${opIdx}`,
                      isFuture,
                      isSelectedLoop,
                      meta?.hasColorOverride ? meta.color : undefined,
                      meta?.loopId != null
                        ? (e) => {
                            e.stopPropagation();
                            onSelectRound(rd.roundNumber);
                            onSelectLoopId?.(meta.loopId!, rd.roundNumber);
                          }
                        : undefined,
                      op === 'inc' && meta?.arm0 && meta?.arm1
                        ? {
                            arm0: meta.arm0,
                            arm1: meta.arm1,
                            selectedLoopId,
                            onSelectArm: (loopId, e) => {
                              e.stopPropagation();
                              onSelectRound(rd.roundNumber);
                              onSelectLoopId?.(loopId, rd.roundNumber);
                            },
                          }
                        : undefined,
                    );
                  })}

                  {/* Joined-round closing slip-stitch dot ● */}
                  {rowIsJoined && (
                    <circle
                      cx={stripW - padR + 7}
                      cy={y}
                      r={2.3}
                      fill="#2E4A8F"
                      opacity={isFuture ? 0.35 : 0.9}
                    />
                  )}

                  {/* Right: Stitch count */}
                  <text
                    x={stripW - 8}
                    y={y + 3}
                    textAnchor="end"
                    fontSize={8.8}
                    fontFamily="JetBrains Mono, monospace"
                    fill={isSelected ? '#2E4A8F' : '#71717A'}
                  >
                    {truncated ? `…${rd.stitchCount}针` : `[${rd.stitchCount}]`}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : (
          <svg
            id="crochet-symbol-svg"
            viewBox={`0 0 ${radSize} ${radSize}`}
            className="w-full h-full max-h-[340px] select-none"
            role="img"
            aria-label={`${pattern.title} 局部环形钩针符号图解`}
          >
            {/* Center Magic Ring or Inner Window Indicator */}
            <g>
              <circle
                cx={cx}
                cy={cy}
                r={24}
                fill="none"
                stroke="#2E4A8F"
                strokeWidth={1.4}
                strokeDasharray="3 2"
              />
              <text
                x={cx}
                y={cy + 3.5}
                textAnchor="middle"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
                fill="#2E4A8F"
                fontWeight="600"
              >
                {windowStart === 0
                  ? pattern.csn.block1_metadata.foundationMode === 'open_chain'
                    ? 'ch 起圈'
                    : 'MR 环起'
                  : `R${windowStart}↑`}
              </text>
            </g>

            {displayRounds.map((rd, idx) => {
              const radius = innerR + (idx + 0.55) * ringStep;
              const isSelected = rd.roundNumber === activeRound;
              const isFuture = rd.roundNumber > activeRound;
              const ops = rd.operations;
              const opCount = ops.length;
              const symSize = Math.max(
                4.2,
                Math.min(ringStep * 0.34, ((2 * Math.PI * radius) / Math.max(opCount, 6)) * 0.38, 8.2),
              );
              const opMeta = buildOpMetaList(ops, rd.stitches, rd.anchor);
              const rowIsJoined = rd.joinMode === 'joined' && rd.roundNumber > 1;

              return (
                <g
                  key={rd.roundNumber}
                  onClick={() => onSelectRound(rd.roundNumber)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={radius}
                    fill="none"
                    stroke={isSelected ? '#2E4A8F' : rd.color}
                    strokeWidth={isSelected ? ringStep * 0.78 : 0.85}
                    strokeOpacity={isSelected ? 0.12 : 0.32}
                  />
                  {isSelected && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={radius}
                      fill="none"
                      stroke="#2E4A8F"
                      strokeWidth={1.3}
                    />
                  )}

                  {/* Joined-round slip-stitch dot near 12 o'clock */}
                  {rowIsJoined && (
                    <circle
                      cx={cx + 12}
                      cy={cy - radius}
                      r={2.2}
                      fill="#2E4A8F"
                      opacity={isFuture ? 0.35 : 0.9}
                    />
                  )}

                  {ops.map((op, opIdx) => {
                    const angle = -Math.PI / 2 - (opIdx / opCount) * Math.PI * 2;
                    const x = cx + Math.cos(angle) * radius;
                    const y = cy + Math.sin(angle) * radius;
                    const angleDeg = (angle * 180) / Math.PI + 90;
                    const meta = opMeta[opIdx];
                    const isSelectedLoop =
                      selectedLoopId != null && meta?.loopId != null && meta.loopId === selectedLoopId;
                    return renderJisSymbol(
                      op,
                      meta?.heightOp ?? 'sc',
                      meta?.anchor ?? rd.anchor,
                      x,
                      y,
                      angleDeg,
                      symSize,
                      `r-${rd.roundNumber}-${opIdx}`,
                      isFuture,
                      isSelectedLoop,
                      meta?.hasColorOverride ? meta.color : undefined,
                      meta?.loopId != null
                        ? (e) => {
                            e.stopPropagation();
                            onSelectRound(rd.roundNumber);
                            onSelectLoopId?.(meta.loopId!, rd.roundNumber);
                          }
                        : undefined,
                      op === 'inc' && meta?.arm0 && meta?.arm1
                        ? {
                            arm0: meta.arm0,
                            arm1: meta.arm1,
                            selectedLoopId,
                            onSelectArm: (loopId, e) => {
                              e.stopPropagation();
                              onSelectRound(rd.roundNumber);
                              onSelectLoopId?.(loopId, rd.roundNumber);
                            },
                          }
                        : undefined,
                    );
                  })}

                  <text
                    x={cx}
                    y={cy - radius + 3}
                    textAnchor="middle"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight={isSelected ? '700' : '600'}
                    fill={isSelected ? '#2E4A8F' : '#52525B'}
                    stroke="#FAFAF8"
                    strokeWidth="4"
                    paintOrder="stroke"
                  >
                    R{rd.roundNumber}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      <p className="text-[11px] text-[#71717A] leading-relaxed">
        {chartLayout === 'radial' && isShrinkingWindow
          ? '提示：当前视窗处于 3D 收口减针段，外圈针数少于内圈，切换为「展开标准符号图」阅读更符合立体玩偶 JIS 图解规范。'
          : '采用国际 JIS 钩针标准符号：点击单针符号可直接选中该针并与 3D 视图联动，BLO (⌣) / FLO (⌢) 与起立引拔实时同步。'}
      </p>
    </div>
  );
};

