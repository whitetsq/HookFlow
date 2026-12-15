import React, { useMemo, useState } from 'react';
import type { CrochetPatternResult, StitchAnchor, StitchHeightOp, StitchKind, StitchNode } from '../core/types';

interface CircularSymbolChartProps {
  pattern: CrochetPatternResult;
  activeRound: number;
  selectedLoopId?: number | null;
  onSelectRound: (roundNumber: number) => void;
  onSelectLoopId?: (loopId: number, roundNumber: number) => void;
}

interface OpRenderMeta {
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  loopId: number | null;
  color: string;
  hasColorOverride: boolean;
}

function buildOpMetaList(ops: StitchKind[], stitches: StitchNode[], roundAnchor?: StitchAnchor): OpRenderMeta[] {
  const list: OpRenderMeta[] = [];
  let stCur = 0;
  for (const op of ops) {
    const st = stitches[stCur];
    const st2 = op === 'inc' ? stitches[stCur + 1] : undefined;
    const effAnchor =
      st?.anchor && st.anchor !== 'both'
        ? st.anchor
        : st2?.anchor && st2.anchor !== 'both'
          ? st2.anchor
          : roundAnchor ?? 'both';
    list.push({
      heightOp: st?.heightOp ?? 'sc',
      anchor: effAnchor,
      loopId: st?.id ?? null,
      color: st?.hasColorOverride ? st.color : st2?.hasColorOverride ? st2.color : st?.color ?? '#27272A',
      hasColorOverride: Boolean(st?.hasColorOverride || st2?.hasColorOverride),
    });
    stCur += op === 'inc' ? 2 : 1;
  }
  return list;
}

/**
 * Authentic JIS / Japanese & Craft Yarn Council Standard Crochet Symbol Renderer:
 *  - sc (短针): balanced cross ×
 *  - sc inc (加针 V): two slanted crossed-legs sharing ONE bottom insertion foot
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
) {
  const s = size;
  const opacity = dimmed ? 0.35 : 1;

  const anchorArc =
    anchor === 'BLO' ? (
      <path
        d={`M ${-s * 0.48} ${s * 0.96} Q 0 ${s * 1.28} ${s * 0.48} ${s * 0.96}`}
        fill="none"
        stroke="#2E4A8F"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    ) : anchor === 'FLO' ? (
      <path
        d={`M ${-s * 0.48} ${s * 1.24} Q 0 ${s * 0.92} ${s * 0.48} ${s * 1.24}`}
        fill="none"
        stroke="#B86B22"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    ) : null;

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

  // Height-mutated non-sc overrides (slst / hdc / dc) take their authentic JIS post shapes
  if (kind === 'sc' && heightOp === 'slst') {
    return wrap(<ellipse cx={0} cy={0} rx={s * 0.38} ry={s * 0.24} fill={overrideColor ?? '#18181B'} />);
  }

  if (kind === 'sc' && heightOp === 'hdc') {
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

  if (kind === 'sc' && heightOp === 'dc') {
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

  // JIS Standard Single Crochet Increase (2 sc in 1 st): V-frame with crossed ticks on both arms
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
}) => {
  const [chartLayout, setChartLayout] = useState<'strip' | 'radial'>('strip');
  const totalRounds = pattern.rounds.length;
  const isJoinedPattern = pattern.csn.block1_metadata.roundJoinMode === 'joined';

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
                {windowStart === 0 ? 'MR 环起' : `R${windowStart}↑`}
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

