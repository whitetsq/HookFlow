import React, { useMemo, useState } from 'react';
import { CheckCircle2, FlipHorizontal2, RotateCcw } from 'lucide-react';
import { getMirroredStitchId } from '../core/crochetEngine';
import type { CrochetPatternResult, StitchAnchor, StitchHeightOp, StitchNode } from '../core/types';

interface TopologyGraphViewProps {
  pattern: CrochetPatternResult;
  activeRound: number;
  onSelectRound: (roundNumber: number) => void;
  selectedLoopId: number | null;
  onSelectLoopId: (loopId: number) => void;
  carrierOverrides: Record<number, string>;
  stitchOverrides: Record<number, StitchHeightOp>;
  anchorOverrides: Record<number, StitchAnchor>;
  onSetLoopColor: (loopId: number, hex: string | null, mirror?: boolean) => void;
  onSetLoopHeightOp: (loopId: number, op: StitchHeightOp | null, mirror?: boolean) => void;
  onSetLoopAnchor: (loopId: number, anchor: StitchAnchor | null, mirror?: boolean) => void;
  onBatchRoundColor: (roundNumber: number, hex: string | null) => void;
  onBatchRoundHeightOp: (roundNumber: number, op: StitchHeightOp | null) => void;
  onBatchRoundAnchor: (roundNumber: number, anchor: StitchAnchor | null) => void;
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

const ANCHOR_OPTIONS: Array<{ value: StitchAnchor; label: string }> = [
  { value: 'both', label: '常规' },
  { value: 'BLO', label: 'BLO' },
  { value: 'FLO', label: 'FLO' },
  { value: 'FP', label: '外钩FP' },
  { value: 'BP', label: '内钩BP' },
];

export const TopologyGraphView: React.FC<TopologyGraphViewProps> = ({
  pattern,
  activeRound,
  onSelectRound,
  selectedLoopId,
  onSelectLoopId,
  carrierOverrides,
  stitchOverrides,
  anchorOverrides,
  onSetLoopColor,
  onSetLoopHeightOp,
  onSetLoopAnchor,
  onBatchRoundColor,
  onBatchRoundHeightOp,
  onBatchRoundAnchor,
  onClearAllOverrides,
}) => {
  const [showFaces, setShowFaces] = useState(true);
  const [showWale, setShowWale] = useState(true);
  const [showCourse, setShowCourse] = useState(true);
  const [showBranchTint, setShowBranchTint] = useState(true);
  const [editScope, setEditScope] = useState<'single' | 'round'>('single');
  const [mirrorMode, setMirrorMode] = useState(false);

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
  const svgH = 250;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 20;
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

  const currentRoundObj =
    pattern.rounds[Math.max(0, Math.min(activeRound - 1, totalRounds - 1))] ?? null;

  // Default selected loop to the first stitch of activeRound if current selection is missing
  const activeLoop: StitchNode | null = useMemo(() => {
    if (selectedLoopId !== null && loopById.has(selectedLoopId)) {
      return loopById.get(selectedLoopId)!;
    }
    return currentRoundObj?.stitches[0] ?? null;
  }, [selectedLoopId, loopById, currentRoundObj]);

  const activeLoopRound = useMemo(() => {
    if (!activeLoop) return null;
    return pattern.rounds[activeLoop.roundIndex] ?? null;
  }, [activeLoop, pattern.rounds]);

  const mirroredLoopId = useMemo(() => {
    if (!mirrorMode || !activeLoop || !activeLoopRound) return null;
    const mid = getMirroredStitchId(activeLoopRound, activeLoop.id);
    return mid !== null && mid !== activeLoop.id ? mid : null;
  }, [mirrorMode, activeLoop, activeLoopRound]);

  const overrideTotal =
    Object.keys(carrierOverrides).length +
    Object.keys(stitchOverrides).length +
    Object.keys(anchorOverrides).length;

  const currentRoundAnchor: StitchAnchor = currentRoundObj?.anchor ?? 'both';
  const currentRoundDominantHeight: StitchHeightOp = useMemo(() => {
    if (!currentRoundObj || currentRoundObj.stitches.length === 0) return 'sc';
    const first = currentRoundObj.stitches[0].heightOp;
    return currentRoundObj.stitches.every((s) => s.heightOp === first) ? first : 'sc';
  }, [currentRoundObj]);

  return (
    <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto pr-0.5" data-testid="topology-dag-panel">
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

      {/* M4.1 AmiGo Cotangent Heat-Method Candidate Seed Evaluation Readout */}
      {pattern.geodesicOptimization && (() => {
        const opt = pattern.geodesicOptimization;
        const sel = opt.candidates.find((c) => c.id === opt.selectedCandidateId) ?? opt.candidates[0];
        const base = opt.candidates[0];
        return (
          <div
            className="rounded-lg border border-[#D8E0EE] bg-[#F5F7FA] px-2.5 py-2 text-[11px] flex flex-col gap-1"
            data-testid="topology-heat-opt-card"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#1F3A73]">
                AmiGo 余切热传导起针寻优
              </span>
              <span className="font-mono text-[#52648A] tabular-nums">
                {opt.candidates.length} 候选 · {opt.solveTimeMs}ms
              </span>
            </div>
            {sel && (
              <div className="text-[#3F4D6B] leading-snug">
                选中「{sel.label}」：分叉 {sel.splitCount + sel.mergeCount} 处 · 能量{' '}
                <span className="font-mono font-semibold tabular-nums">
                  {sel.totalScore.toFixed(1)}
                </span>
                {base && base.id !== sel.id && (
                  <span>
                    （对比基准「{base.label}」分叉 {base.splitCount + base.mergeCount} 处 / 能量{' '}
                    {base.totalScore.toFixed(1)}）
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })()}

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
            面片
          </button>
          <button
            type="button"
            onClick={() => setShowWale((v) => !v)}
            aria-pressed={showWale}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              showWale ? 'bg-[#2E4A8F] text-white' : 'bg-[#F3F3EE] text-[#52525B]'
            }`}
          >
            Wale 边
          </button>
          <button
            type="button"
            onClick={() => setShowCourse((v) => !v)}
            aria-pressed={showCourse}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              showCourse ? 'bg-[#2E4A8F] text-white' : 'bg-[#F3F3EE] text-[#52525B]'
            }`}
          >
            Course 线
          </button>
          {(csn.block2_structures.branches?.length ?? 0) > 1 && (
            <button
              type="button"
              onClick={() => setShowBranchTint((v) => !v)}
              aria-pressed={showBranchTint}
              className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                showBranchTint ? 'bg-[#2E4A8F] text-white' : 'bg-[#F3F3EE] text-[#52525B]'
              }`}
            >
              分支辅助色
            </button>
          )}
        </div>
        <span className="font-mono text-[#71717A] tabular-nums">
          视窗 R{winStartIdx + 1}–R{winEndIdx + 1}
        </span>
      </div>

      {/* Unrolled Cylindrical Loop DAG + Stitch-Mesh SVG */}
      <div className="bg-[#FAFAF8] border border-[#E6E6E0] rounded-lg p-1.5 flex-1 min-h-[145px] flex items-center justify-center overflow-hidden">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-full max-h-[250px] select-none"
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

          {/* Layer 1: Stitch-Mesh Dual Polygons */}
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

          {/* Layer 2: Horizontal Course Yarn Path */}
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
            const isMirrored = mirroredLoopId === lp.id;
            const isNeighbor =
              activeLoop !== null &&
              (activeLoop.parentIds.includes(lp.id) || activeLoop.childIds.includes(lp.id));
            const baseR = lp.heightOp === 'dc' ? 4.8 : lp.heightOp === 'hdc' ? 4.2 : 3.5;
            const r = isSelected ? baseR + 1.8 : isMirrored ? baseR + 1.3 : isNeighbor ? baseR + 0.8 : baseR;
            const effAnchor = lp.anchor && lp.anchor !== 'both' ? lp.anchor : undefined;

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
                {isMirrored && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r + 2.8}
                    fill="none"
                    stroke="#3E6B5C"
                    strokeWidth={1.4}
                    strokeDasharray="2 2"
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={
                    lp.hasColorOverride
                      ? lp.color
                      : showBranchTint && lp.branchDisplayColor
                        ? lp.branchDisplayColor
                        : lp.color
                  }
                  stroke={
                    isSelected
                      ? '#18181B'
                      : effAnchor === 'BLO'
                        ? '#2E4A8F'
                        : effAnchor === 'FLO'
                          ? '#B86B22'
                          : lp.hasColorOverride
                            ? '#2E4A8F'
                            : '#FFFFFF'
                  }
                  strokeWidth={isSelected || lp.hasColorOverride || effAnchor ? 1.5 : 0.9}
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

      {/* Legend strip + Reset Overrides */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#71717A]">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#2E4A8F]/15 border border-[#71717A]/40" />
            <span>四边 X</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#3E6B5C]/25 border border-[#3E6B5C]/60" />
            <span>五边 V</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#B86B22]/25 border border-[#B86B22]/60" />
            <span>三角 A</span>
          </span>
        </div>
        {overrideTotal > 0 && (
          <button
            type="button"
            onClick={onClearAllOverrides}
            className="inline-flex items-center gap-1 text-[#2E4A8F] hover:underline font-medium"
          >
            <RotateCcw className="w-3 h-3" />
            <span>重置修改 ({overrideTotal})</span>
          </button>
        )}
      </div>

      {/* Single-Stitch (+ Mirror) / Whole-Round Batch Write-back Editor */}
      <div
        className="border-t border-[#ECECE6] pt-2.5 flex flex-col gap-2 text-xs"
        data-testid="dag-loop-inspector"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md text-[11px]">
            <button
              type="button"
              data-testid="edit-scope-single"
              onClick={() => setEditScope('single')}
              className={`px-2 py-0.5 rounded font-medium transition-colors whitespace-nowrap ${
                editScope === 'single' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
              }`}
            >
              单针编辑
            </button>
            <button
              type="button"
              data-testid="edit-scope-round"
              onClick={() => setEditScope('round')}
              className={`px-2 py-0.5 rounded font-medium transition-colors whitespace-nowrap ${
                editScope === 'round' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
              }`}
            >
              整圈 R{activeRound}
            </button>
          </div>

          {editScope === 'single' && activeLoop ? (
            <button
              type="button"
              data-testid="mirror-mode-toggle"
              aria-pressed={mirrorMode}
              onClick={() => setMirrorMode((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                mirrorMode
                  ? 'bg-[#3E6B5C] text-white'
                  : 'bg-[#F3F3EE] text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              <FlipHorizontal2 className="w-3 h-3" />
              <span>圈内镜像{mirroredLoopId !== null ? ` (#${mirroredLoopId})` : ''}</span>
            </button>
          ) : currentRoundObj ? (
            <span className="text-[11px] font-mono text-[#71717A] tabular-nums">
              共 {currentRoundObj.stitchCount} 针 · 一次生效
            </span>
          ) : null}
        </div>

        {editScope === 'single' && activeLoop ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px]">
                <span
                  className="w-3 h-3 rounded-xs border border-black/15 shrink-0"
                  style={{ backgroundColor: activeLoop.color }}
                />
                <span className="font-semibold text-[#18181B]">loop #{activeLoop.id}</span>
                <span className="text-[#71717A]">
                  R{activeLoop.roundIndex + 1}[{activeLoop.indexInRound + 1}]
                </span>
              </div>
              <span className="text-[11px] text-[#52525B] truncate">{KIND_LABELS[activeLoop.kind]}</span>
            </div>

            {/* Single-loop color */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#52525B] shrink-0">换色</span>
                {YARN_SWATCHES.map((sw) => {
                  const isActive = activeLoop.color.toLowerCase() === sw.hex.toLowerCase();
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      aria-label={`单针换色 ${sw.label}`}
                      onClick={() => onSetLoopColor(activeLoop.id, sw.hex, mirrorMode)}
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
                    onClick={() => onSetLoopColor(activeLoop.id, null, mirrorMode)}
                    className="text-[11px] text-[#71717A] hover:text-[#18181B] ml-0.5"
                  >
                    恢复
                  </button>
                )}
              </div>

              {/* Single-loop heightOp */}
              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
                  {HEIGHT_OP_OPTIONS.map((item) => (
                    <button
                      key={item.op}
                      type="button"
                      data-testid={`single-height-${item.op}`}
                      onClick={() => onSetLoopHeightOp(activeLoop.id, item.op, mirrorMode)}
                      className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                        activeLoop.heightOp === item.op
                          ? 'bg-white text-[#18181B] shadow-2xs'
                          : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {item.cn}
                    </button>
                  ))}
                </div>
                {activeLoop.id in stitchOverrides && (
                  <button
                    type="button"
                    data-testid="single-height-reset-auto"
                    onClick={() => onSetLoopHeightOp(activeLoop.id, null, mirrorMode)}
                    className="text-[11px] text-[#71717A] hover:text-[#18181B] whitespace-nowrap"
                  >
                    恢复自动
                  </button>
                )}
              </div>
            </div>

            {/* Single-loop anchor (both / BLO / FLO) */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#52525B] shrink-0">入针位置</span>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
                  {ANCHOR_OPTIONS.map((opt) => {
                    const activeAnchor = activeLoop.anchor ?? 'both';
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={`single-anchor-${opt.value}`}
                        onClick={() => onSetLoopAnchor(activeLoop.id, opt.value, mirrorMode)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                          activeAnchor === opt.value
                            ? 'bg-white text-[#18181B] shadow-2xs'
                            : 'text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {activeLoop.id in anchorOverrides && (
                  <button
                    type="button"
                    data-testid="single-anchor-reset-auto"
                    onClick={() => onSetLoopAnchor(activeLoop.id, null, mirrorMode)}
                    className="text-[11px] text-[#71717A] hover:text-[#18181B] whitespace-nowrap"
                  >
                    恢复自动
                  </button>
                )}
              </div>
            </div>
          </>
        ) : currentRoundObj ? (
          <>
            {/* Whole-round batch color */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#52525B] shrink-0">整圈换色</span>
                {YARN_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    aria-label={`整圈换色 ${sw.label}`}
                    onClick={() => onBatchRoundColor(currentRoundObj.roundNumber, sw.hex)}
                    className="w-4 h-4 rounded-full border border-black/20 hover:scale-110 transition-transform"
                    style={{ backgroundColor: sw.hex }}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => onBatchRoundColor(currentRoundObj.roundNumber, null)}
                  className="text-[11px] text-[#71717A] hover:text-[#18181B] ml-0.5"
                >
                  恢复
                </button>
              </div>
            </div>

            {/* Whole-round batch heightOp */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#52525B] shrink-0">整圈针法</span>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
                  {HEIGHT_OP_OPTIONS.map((item) => (
                    <button
                      key={item.op}
                      type="button"
                      data-testid={`batch-height-${item.op}`}
                      onClick={() => onBatchRoundHeightOp(currentRoundObj.roundNumber, item.op)}
                      className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                        currentRoundDominantHeight === item.op
                          ? 'bg-white text-[#18181B] shadow-2xs'
                          : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {item.cn}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="batch-height-reset-auto"
                  onClick={() => onBatchRoundHeightOp(currentRoundObj.roundNumber, null)}
                  className="text-[11px] text-[#71717A] hover:text-[#18181B] whitespace-nowrap"
                >
                  恢复自动
                </button>
              </div>
            </div>

            {/* Whole-round batch anchor (both / BLO / FLO) */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#52525B] shrink-0">整圈入针</span>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md">
                  {ANCHOR_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`batch-anchor-${opt.value}`}
                      onClick={() => onBatchRoundAnchor(currentRoundObj.roundNumber, opt.value)}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                        currentRoundAnchor === opt.value
                          ? 'bg-white text-[#18181B] shadow-2xs'
                          : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="batch-anchor-reset-auto"
                  onClick={() => onBatchRoundAnchor(currentRoundObj.roundNumber, null)}
                  className="text-[11px] text-[#71717A] hover:text-[#18181B] whitespace-nowrap"
                >
                  恢复自动
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};

