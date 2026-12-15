import React, { useMemo, useState } from 'react';
import { CheckCircle2, RotateCcw } from 'lucide-react';
import type { CrochetPatternResult, StitchHeightOp, StitchNode } from '../core/types';

interface TopologyGraphViewProps {
  pattern: CrochetPatternResult;
  activeRound: number;
  onSelectRound: (roundNumber: number) => void;
  selectedLoopId: number | null;
  onSelectLoopId: (loopId: number) => void;
  carrierOverrides: Record<number, string>;
  stitchOverrides: Record<number, StitchHeightOp>;
  onSetLoopColor: (loopId: number, hex: string | null) => void;
  onSetLoopHeightOp: (loopId: number, op: StitchHeightOp) => void;
  onClearAllOverrides: () => void;
}

const YARN_SWATCHES = [
  { label: '靛蓝', hex: '#2E4A8F' },
  { label: '赤陶红', hex: '#C44B3B' },
  { label: '鼠尾草绿', hex: '#3E6B5C' },
  { label: '姜黄', hex: '#D49A3A' },
  { label: '燕麦白', hex: '#EDE6D6' },
  { label: '炭黑', hex: '#2A2B30' },
];

const KIND_LABELS: Record<StitchNode['kind'], string> = {
  MR: '环形起针 MR',
  sc: '短针基础 (1→1 Quad)',
  inc: '加针分叉 (1→2 Pentagon)',
  dec: '减针合拢 (2→1 Triangle)',
};

const HEIGHT_OP_OPTIONS: Array<{ op: StitchHeightOp; cn: string; us: string }> = [
  { op: 'slst', cn: '· 引拔', us: '0.5×' },
  { op: 'sc', cn: 'X 短针', us: '1.0×' },
  { op: 'hdc', cn: 'T 中长针', us: '1.28×' },
  { op: 'dc', cn: 'F 长针', us: '1.55×' },
];

export const TopologyGraphView: React.FC<TopologyGraphViewProps> = ({
  pattern,
  activeRound,
  onSelectRound,
  selectedLoopId,
  onSelectLoopId,
  carrierOverrides,
  stitchOverrides,
  onSetLoopColor,
  onSetLoopHeightOp,
  onClearAllOverrides,
}) => {
  const [showFaces, setShowFaces] = useState(true);
  const [showWale, setShowWale] = useState(true);
  const [showCourse, setShowCourse] = useState(true);

  const { csn } = pattern;
  const totalRounds = pattern.rounds.length;
  const windowSize = Math.min(7, totalRounds);

  // Sliding window of consecutive rounds centered around activeRound (1-based)
  const [winStartIdx, winEndIdx] = useMemo(() => {
    const center = Math.max(0, Math.min(activeRound - 1, totalRounds - 1));
    const half = Math.floor(windowSize / 2);
    let start = Math.max(0, center - half);
    let end = start + windowSize - 1;
    if (end >= totalRounds) {
      end = totalRounds - 1;
      start = Math.max(0, end - windowSize + 1);
    }
    return [start, end];
  }, [activeRound, totalRounds, windowSize]);

  // SVG canvas geometry (unrolled cylindrical strip: Y = bottom-to-top rounds, X = angular index)
  const svgW = 420;
  const svgH = 268;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 22;
  const innerW = svgW - padL - padR;
  const innerH = svgH - padT - padB;

  const { visibleLoops, posMap, visibleWaleEdges, visibleFaces, loopById } = useMemo(() => {
    const map = new Map<number, { x: number; y: number; loop: StitchNode }>();
    const allById = new Map<number, StitchNode>();
    for (const lp of csn.block2_structures.loops) {
      allById.set(lp.id, lp);
    }

    const rowSpan = Math.max(1, winEndIdx - winStartIdx);
    const visLoops: StitchNode[] = [];

    for (let r = winStartIdx; r <= winEndIdx; r++) {
      const rd = pattern.rounds[r];
      const yNorm = (r - winStartIdx) / rowSpan;
      // Bottom-to-top layout matching physical crochet growth
      const y = padT + innerH * (1 - yNorm);
      const count = Math.max(1, rd.stitches.length);
      for (let i = 0; i < rd.stitches.length; i++) {
        const lp = rd.stitches[i];
        const x = padL + ((i + 0.5) / count) * innerW;
        map.set(lp.id, { x, y, loop: lp });
        visLoops.push(lp);
      }
    }

    const visWale = csn.block2_structures.loopEdges.filter(
      (e) => map.has(e.parentId) && map.has(e.childId),
    );

    const visFaces = csn.block2_structures.faces.filter((f) => {
      if (f.roundIndex < winStartIdx + 1 || f.roundIndex > winEndIdx) return false;
      if (!f.loopIds.every((id) => map.has(id))) return false;
      // Skip seam wrap-around faces whose x-coordinates jump across >60% of the unrolled width
      const xs = f.loopIds.map((id) => map.get(id)!.x);
      return Math.max(...xs) - Math.min(...xs) < innerW * 0.58;
    });

    return {
      visibleLoops: visLoops,
      posMap: map,
      visibleWaleEdges: visWale,
      visibleFaces: visFaces,
      loopById: allById,
    };
  }, [csn, pattern.rounds, winStartIdx, winEndIdx, innerW, innerH]);

  // Default selected loop to the first stitch of activeRound if current selection is missing
  const activeLoop: StitchNode | null = useMemo(() => {
    if (selectedLoopId !== null && loopById.has(selectedLoopId)) {
      return loopById.get(selectedLoopId)!;
    }
    const rd = pattern.rounds[Math.max(0, Math.min(activeRound - 1, totalRounds - 1))];
    return rd?.stitches[0] ?? null;
  }, [selectedLoopId, loopById, pattern.rounds, activeRound, totalRounds]);

  const overrideTotal = Object.keys(carrierOverrides).length + Object.keys(stitchOverrides).length;

  return (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0" data-testid="topology-dag-panel">
      {/* Compact Unboxed CSN v1 Invariant Summary */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-[#52525B]">
        <div className="flex items-center gap-1.5">
          <CheckCircle2
            className={`w-3.5 h-3.5 shrink-0 ${
              csn.validation.valid ? 'text-[#3E6B5C]' : 'text-[#9B2C2C]'
            }`}
          />
          <span className="font-semibold text-[#18181B]">
            {csn.validation.valid ? 'CSN-v1 DAG 有效' : `发现 ${csn.validation.errors.length} 处冲突`}
          </span>
          <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
          <span>{csn.block2_structures.loops.length} 节点</span>
          <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
          <span>{csn.block2_structures.loopEdges.length} Wale 边</span>
        </div>
        <div className="text-[#71717A]">
          四边 {csn.validation.quadCount} · 五边 {csn.validation.pentagonCount} · 三角 {csn.validation.triangleCount} · 活口 {csn.validation.openLoopCount}
        </div>
      </div>

      <div className="text-[11px] text-[#646460]">
        左侧已联动切换为 <strong className="text-[#2E4A8F] font-medium">3D 立体拓扑图</strong>，可直接点选任意 3D 节点或下方局部展开节点编辑单针颜色与针法。
      </div>

      {/* Layer Toggles & Sliding Window Readout */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowFaces((v) => !v)}
            aria-pressed={showFaces}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              showFaces ? 'bg-[#2E4A8F] text-white' : 'bg-[#F3F3EE] text-[#52525B]'
            }`}
          >
            Stitch-Mesh 面片
          </button>
          <button
            type="button"
            onClick={() => setShowWale((v) => !v)}
            aria-pressed={showWale}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              showWale ? 'bg-[#2E4A8F] text-white' : 'bg-[#F3F3EE] text-[#52525B]'
            }`}
          >
            Wale 父子边
          </button>
          <button
            type="button"
            onClick={() => setShowCourse((v) => !v)}
            aria-pressed={showCourse}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              showCourse ? 'bg-[#2E4A8F] text-white' : 'bg-[#F3F3EE] text-[#52525B]'
            }`}
          >
            Course 走线
          </button>
        </div>
        <span className="font-mono text-[#71717A] tabular-nums">
          视窗 R{winStartIdx + 1}–R{winEndIdx + 1}
        </span>
      </div>

      {/* Unrolled Cylindrical Loop DAG + Stitch-Mesh SVG */}
      <div className="bg-[#FAFAF8] border border-[#E6E6E0] rounded-lg p-1.5 flex-1 min-h-[210px] flex items-center justify-center overflow-hidden">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-full max-h-[275px] select-none"
          role="img"
          aria-label="CSN v1 钩针线圈拓扑图与 Stitch-Mesh 展开视窗"
        >
          {/* Round horizontal guide lines & R# labels */}
          {Array.from({ length: winEndIdx - winStartIdx + 1 }, (_, offset) => {
            const rIdx = winStartIdx + offset;
            const rd = pattern.rounds[rIdx];
            const rowSpan = Math.max(1, winEndIdx - winStartIdx);
            const y = padT + innerH * (1 - offset / rowSpan);
            const isCurrent = rd.roundNumber === activeRound;
            return (
              <g key={rd.roundNumber} className="cursor-pointer" onClick={() => onSelectRound(rd.roundNumber)}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke={isCurrent ? '#2E4A8F' : '#E5E5DF'}
                  strokeWidth={isCurrent ? 1.2 : 0.7}
                  strokeDasharray={isCurrent ? undefined : '2 3'}
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize={9}
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight={isCurrent ? 700 : 500}
                  fill={isCurrent ? '#2E4A8F' : '#71717A'}
                >
                  R{rd.roundNumber}
                </text>
              </g>
            );
          })}

          {/* Layer 1: Stitch-Mesh Dual Polygons (Quad / Pentagon / Triangle) */}
          {showFaces &&
            visibleFaces.map((face) => {
              const pts = face.loopIds
                .map((id) => {
                  const p = posMap.get(id)!;
                  return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                })
                .join(' ');
              const fill =
                face.kind === 'pentagon'
                  ? 'rgba(62, 107, 92, 0.16)'
                  : face.kind === 'triangle'
                    ? 'rgba(184, 107, 34, 0.18)'
                    : 'rgba(46, 74, 143, 0.06)';
              const stroke =
                face.kind === 'pentagon'
                  ? 'rgba(62, 107, 92, 0.38)'
                  : face.kind === 'triangle'
                    ? 'rgba(184, 107, 34, 0.42)'
                    : 'rgba(113, 113, 122, 0.18)';
              return (
                <polygon
                  key={face.id}
                  points={pts}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={0.7}
                />
              );
            })}

          {/* Layer 2: Horizontal Course Yarn Path inside each visible round */}
          {showCourse &&
            Array.from({ length: winEndIdx - winStartIdx + 1 }, (_, offset) => {
              const rd = pattern.rounds[winStartIdx + offset];
              if (rd.stitches.length < 2) return null;
              const pts = rd.stitches
                .map((lp) => {
                  const p = posMap.get(lp.id)!;
                  return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <polyline
                  key={`course-${rd.roundNumber}`}
                  points={pts}
                  fill="none"
                  stroke="#94A3B8"
                  strokeWidth={0.95}
                  strokeOpacity={0.65}
                />
              );
            })}

          {/* Layer 3: Vertical / Forking Wale Parent->Child Edges */}
          {showWale &&
            visibleWaleEdges.map((edge, idx) => {
              const p = posMap.get(edge.parentId)!;
              const c = posMap.get(edge.childId)!;
              // Skip wrap-around edges spanning >65% of unrolled strip to keep graph crisp
              if (Math.abs(p.x - c.x) > innerW * 0.65) return null;
              const isRelated =
                activeLoop !== null &&
                (edge.parentId === activeLoop.id || edge.childId === activeLoop.id);
              const stroke = isRelated
                ? '#2E4A8F'
                : edge.kind === 'join'
                  ? '#C44B3B'
                  : edge.kind === 'inc'
                    ? '#3E6B5C'
                    : edge.kind === 'dec'
                      ? '#B86B22'
                      : '#A1A1AA';
              return (
                <line
                  key={`w-${idx}`}
                  x1={p.x}
                  y1={p.y}
                  x2={c.x}
                  y2={c.y}
                  stroke={stroke}
                  strokeWidth={isRelated ? 2.1 : 0.9}
                  strokeOpacity={isRelated ? 1 : 0.65}
                />
              );
            })}

          {/* Layer 4: Clickable 1:1 cell_loops Nodes */}
          {visibleLoops.map((lp) => {
            const p = posMap.get(lp.id)!;
            const isSelected = activeLoop?.id === lp.id;
            const isNeighbor =
              activeLoop !== null &&
              (activeLoop.parentIds.includes(lp.id) || activeLoop.childIds.includes(lp.id));
            const baseR = lp.heightOp === 'dc' ? 4.8 : lp.heightOp === 'hdc' ? 4.2 : 3.5;
            const r = isSelected ? baseR + 1.8 : isNeighbor ? baseR + 0.8 : baseR;

            return (
              <g
                key={lp.id}
                className="cursor-pointer"
                data-testid={`dag-node-${lp.id}`}
                onClick={() => {
                  onSelectLoopId(lp.id);
                  onSelectRound(lp.roundIndex + 1);
                }}
              >
                {isSelected && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r + 3.2}
                    fill="none"
                    stroke="#2E4A8F"
                    strokeWidth={1.6}
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={lp.color}
                  stroke={isSelected ? '#18181B' : lp.hasColorOverride ? '#2E4A8F' : '#FFFFFF'}
                  strokeWidth={isSelected || lp.hasColorOverride ? 1.5 : 0.9}
                />
                {lp.heightOp !== 'sc' && (
                  <text
                    x={p.x}
                    y={p.y - r - 2}
                    textAnchor="middle"
                    fontSize={7.5}
                    fontWeight={700}
                    fontFamily="JetBrains Mono, monospace"
                    fill="#2E4A8F"
                  >
                    {lp.heightOp === 'dc' ? 'F' : lp.heightOp === 'hdc' ? 'T' : '·'}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Legend strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#71717A]">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#2E4A8F]/15 border border-[#71717A]/40" />
            <span>四边 Quad (X)</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#3E6B5C]/25 border border-[#3E6B5C]/60" />
            <span>五边 Pentagon (V)</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#B86B22]/25 border border-[#B86B22]/60" />
            <span>三角 Triangle (A)</span>
          </span>
        </div>
        {overrideTotal > 0 && (
          <button
            type="button"
            onClick={onClearAllOverrides}
            className="inline-flex items-center gap-1 text-[#2E4A8F] hover:underline font-medium"
          >
            <RotateCcw className="w-3 h-3" />
            <span>重置写回 ({overrideTotal})</span>
          </button>
        )}
      </div>

      {/* 1:1 cell_loops Write-back Editor (Block 1 carrier_overrides + Block 2 heightOp) */}
      {activeLoop && (
        <div
          className="border-t border-[#ECECE6] pt-2.5 flex flex-col gap-2 text-xs"
          data-testid="dag-loop-inspector"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-mono tabular-nums">
              <span
                className="w-3 h-3 rounded-xs border border-black/15 shrink-0"
                style={{ backgroundColor: activeLoop.color }}
              />
              <span className="font-semibold text-[#18181B]">loop #{activeLoop.id}</span>
              <span className="text-[#71717A]">
                R{activeLoop.roundIndex + 1}[{activeLoop.indexInRound + 1}]
              </span>
            </div>
            <span className="text-[11px] text-[#52525B]">{KIND_LABELS[activeLoop.kind]}</span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-[#646460] tabular-nums">
            <span>
              父节点: {activeLoop.parentIds.length > 0 ? activeLoop.parentIds.map((id) => `#${id}`).join(', ') : '起针环'}
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              子节点: {activeLoop.childIds.length > 0 ? activeLoop.childIds.map((id) => `#${id}`).join(', ') : '活口 (open_loop)'}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {/* Block 1 single-loop color write-back */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#52525B] shrink-0">单针换色</span>
              {YARN_SWATCHES.map((sw) => {
                const isActive = activeLoop.color.toLowerCase() === sw.hex.toLowerCase();
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    aria-label={`单针换色 ${sw.label}`}
                    onClick={() => onSetLoopColor(activeLoop.id, sw.hex)}
                    className={`w-4 h-4 rounded-full border transition-transform ${
                      isActive
                        ? 'scale-115 ring-2 ring-[#2E4A8F] ring-offset-1 border-white'
                        : 'border-black/20 hover:scale-105'
                    }`}
                    style={{ backgroundColor: sw.hex }}
                  />
                );
              })}
              {activeLoop.hasColorOverride && (
                <button
                  type="button"
                  onClick={() => onSetLoopColor(activeLoop.id, null)}
                  className="text-[11px] text-[#71717A] hover:text-[#18181B] ml-0.5"
                >
                  恢复
                </button>
              )}
            </div>

            {/* Block 2 stitch height mutation */}
            <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
              {HEIGHT_OP_OPTIONS.map((item) => (
                <button
                  key={item.op}
                  type="button"
                  onClick={() => onSetLoopHeightOp(activeLoop.id, item.op)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                    activeLoop.heightOp === item.op
                      ? 'bg-white text-[#18181B] shadow-2xs'
                      : 'text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {item.cn}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
