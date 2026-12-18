import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Info,
  List,
  RotateCcw,
  SkipForward,
  Undo2,
  X,
} from 'lucide-react';
import { CrochetViewport3D } from './CrochetViewport3D';
import {
  acknowledgeEventById,
  bindProgressToPattern,
  buildRoundStitchGuides,
  canAdvanceWork,
  clearViewCursor,
  commitViewCursorAsWork,
  completeCurrentRound,
  computeFollowAlongMetrics,
  createInitialFollowAlongProgress,
  getAlertResolutionState,
  getRoundStructuralAlerts,
  sanitizeFollowAlongProgress,
  setViewCursor,
  skipEventById,
  stepNextGroup,
  stepNextStitch,
  stepPrevGroup,
  stepPrevStitch,
} from '../core/followAlongEngine';
import { getRoundDominantYarnColor } from '../core/yarnColorAnalysis';
import type {
  CrochetPatternResult,
  FollowAlongGranularity,
  FollowAlongProgress,
  NotationStandard,
  PBDSimulationResult,
} from '../core/types';

interface FocusFollowAlongViewProps {
  pattern: CrochetPatternResult;
  pbdSimulation: PBDSimulationResult | null;
  physicsRelaxed: boolean;
  onTogglePhysicsRelaxed: () => void;
  notation: NotationStandard;
  onNotationChange: (std: NotationStandard) => void;
  progress: FollowAlongProgress;
  onProgressChange: (next: FollowAlongProgress) => void;
  granularity: FollowAlongGranularity;
  onGranularityChange: (g: FollowAlongGranularity) => void;
  onSyncActiveRound: (roundNumber: number) => void;
  onClose: () => void;
  onResetProgress: () => void;
  onRestorePreviousDesign?: () => void;
  onExportOldProject?: () => void;
  canRestorePreviousDesign?: boolean;
}

export const FocusFollowAlongView: React.FC<FocusFollowAlongViewProps> = ({
  pattern,
  pbdSimulation,
  physicsRelaxed,
  onTogglePhysicsRelaxed,
  notation,
  onNotationChange,
  progress,
  onProgressChange,
  granularity,
  onGranularityChange,
  onSyncActiveRound,
  onClose,
  onResetProgress,
  onRestorePreviousDesign,
  onExportOldProject,
  canRestorePreviousDesign = false,
}) => {
  const [roundDrawerOpen, setRoundDrawerOpen] = useState(false);
  const activeStitchBtnRef = useRef<HTMLButtonElement | null>(null);

  const cleanProgress = useMemo(
    () => sanitizeFollowAlongProgress(progress, pattern),
    [progress, pattern],
  );
  const metrics = useMemo(
    () => computeFollowAlongMetrics(cleanProgress, pattern, notation),
    [cleanProgress, pattern, notation],
  );
  const advanceGate = useMemo(
    () => canAdvanceWork(cleanProgress, pattern),
    [cleanProgress, pattern],
  );

  const displayRound = metrics.displayRound;
  const displayRoundObj = pattern.rounds[displayRound - 1];
  const guides = useMemo(
    () => buildRoundStitchGuides(pattern, displayRound, notation),
    [pattern, displayRound, notation],
  );
  const alerts = useMemo(
    () => getRoundStructuralAlerts(pattern, displayRound),
    [pattern, displayRound],
  );
  const completedSet = useMemo(
    () => new Set(cleanProgress.completedRounds),
    [cleanProgress.completedRounds],
  );

  useEffect(() => {
    onSyncActiveRound(displayRound);
  }, [displayRound, onSyncActiveRound]);

  useEffect(() => {
    activeStitchBtnRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [displayRound, cleanProgress.completedStitchesInRound, cleanProgress.viewCursor?.stitchIndex]);

  const handlePrimaryAdvance = () => {
    if (!advanceGate.allowed) return;
    if (granularity === 'group') {
      onProgressChange(stepNextGroup(cleanProgress, pattern, notation));
    } else if (granularity === 'round') {
      onProgressChange(completeCurrentRound(cleanProgress, pattern));
    } else {
      onProgressChange(stepNextStitch(cleanProgress, pattern));
    }
  };

  const handleStepBack = () => {
    if (granularity === 'group') {
      onProgressChange(stepPrevGroup(cleanProgress, pattern, notation));
    } else {
      onProgressChange(stepPrevStitch(cleanProgress, pattern));
    }
  };

  const handleCompleteRound = () => {
    if (!advanceGate.allowed) return;
    onProgressChange(completeCurrentRound(cleanProgress, pattern));
  };

  // Keyboard shortcuts while Focus Follow-Along overlay is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (roundDrawerOpen) setRoundDrawerOpen(false);
        else onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight' || (e.key === ' ' && target?.tagName !== 'BUTTON')) {
        e.preventDefault();
        if (!advanceGate.allowed) return;
        if (granularity === 'group') {
          onProgressChange(stepNextGroup(cleanProgress, pattern, notation));
        } else if (granularity === 'round') {
          onProgressChange(completeCurrentRound(cleanProgress, pattern));
        } else {
          onProgressChange(stepNextStitch(cleanProgress, pattern));
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (granularity === 'group') {
          onProgressChange(stepPrevGroup(cleanProgress, pattern, notation));
        } else {
          onProgressChange(stepPrevStitch(cleanProgress, pattern));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    advanceGate.allowed,
    cleanProgress,
    pattern,
    notation,
    granularity,
    roundDrawerOpen,
    onProgressChange,
    onClose,
  ]);

  const handleSelectLoopFrom3D = (loopId: number) => {
    const targetLoop = pattern.csn.block2_structures.loops.find((l) => l.id === loopId);
    if (!targetLoop) return;
    const rn = targetLoop.roundIndex + 1;
    onProgressChange(setViewCursor(cleanProgress, pattern, rn, targetLoop.indexInRound));
  };

  const isConflict = metrics.compatibility.status === 'conflict';
  const isFutureChanged = metrics.compatibility.status === 'future_only_changed';
  const isCheckpointBlocked = advanceGate.reason === 'checkpoint_required';
  const displayDominantColor = displayRoundObj ? getRoundDominantYarnColor(displayRoundObj) : '#2E4A8F';
  const activeIdx = metrics.activeStitchGuide?.indexInRound ?? 0;

  const primaryAdvanceLabel =
    granularity === 'group' ? '+1 组' : granularity === 'round' ? '完成本圈' : '+1 针';
  const stepBackLabel = granularity === 'group' ? '-1 组' : '-1 针';

  return (
    <div
      data-testid="focus-follow-view"
      data-current-round={cleanProgress.currentRound}
      data-display-round={displayRound}
      data-percent-complete={metrics.percentComplete}
      className="fixed inset-0 z-50 bg-[#F7F7F5] text-[#18181B] flex flex-col h-[100dvh] w-full overflow-hidden"
    >
      {/* Compact Top Bar (48px) */}
      <header className="shrink-0 h-12 bg-white border-b border-[#E2E2DC] px-3 sm:px-5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-3 h-3 rounded-xs border border-black/15 shrink-0"
            style={{ backgroundColor: displayDominantColor }}
          />
          <span className="text-sm font-semibold text-[#18181B] truncate">{pattern.title}</span>
          <span className="text-xs font-mono tabular-nums text-[#2E4A8F] font-semibold shrink-0">
            R{displayRound}/{pattern.rounds.length}
          </span>
          <span className="text-xs font-mono tabular-nums text-[#71717A] shrink-0">
            {metrics.percentComplete}%
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setRoundDrawerOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              roundDrawerOpen
                ? 'bg-[#2E4A8F] text-white'
                : 'bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E7E7E0]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>圈目</span>
          </button>

          <button
            type="button"
            onClick={() => onNotationChange(notation === 'cn' ? 'us' : 'cn')}
            className="px-2 py-1.5 rounded-md bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E7E7E0] text-xs font-mono font-medium transition-colors whitespace-nowrap"
          >
            {notation === 'cn' ? '中文' : 'US'}
          </button>

          <button
            type="button"
            data-testid="exit-focus-follow-btn"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#D8D8D2] bg-white text-xs font-medium text-[#18181B] hover:bg-[#F3F3EE] transition-colors whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>退出专注</span>
          </button>
        </div>
      </header>

      {/* Main Responsive Focus Body: Mobile = Top 3D + Middle Guide + Fixed Thumb Dock; Desktop = Split 2-Col */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_420px] overflow-hidden">
        {/* Live 3D Viewport (compact height on mobile so entire view fits 100dvh cleanly) */}
        <div className="shrink-0 h-[27vh] min-h-[172px] max-h-[224px] lg:h-full lg:max-h-none p-2 sm:p-3 lg:p-4 bg-[#F2F2EE] border-b lg:border-b-0 lg:border-r border-[#E2E2DC]">
          <CrochetViewport3D
            pattern={pattern}
            pbdSimulation={pbdSimulation}
            physicsRelaxed={physicsRelaxed}
            onTogglePhysicsRelaxed={onTogglePhysicsRelaxed}
            activeRound={displayRound}
            onActiveRoundChange={(rn) =>
              onProgressChange(
                rn === cleanProgress.currentRound
                  ? clearViewCursor(cleanProgress, pattern)
                  : setViewCursor(cleanProgress, pattern, rn, 0),
              )
            }
            highlightStitchTypes={false}
            onToggleHighlightStitchTypes={() => {}}
            viewMode="yarn"
            onViewModeChange={() => {}}
            selectedLoopId={metrics.activeStitchGuide?.stitchId ?? null}
            onSelectLoopId={handleSelectLoopFrom3D}
            followAlongFocus={metrics.viewportFocus}
            compact
          />
        </div>

        {/* Right / Middle Scrollable Focused Craft Guide + Fixed Bottom Thumb Dock */}
        <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden">
          {/* Linear Progress Hairline */}
          <div className="shrink-0 h-1 bg-[#ECECE6] w-full">
            <div
              className={`h-full transition-all duration-200 ${
                metrics.isFinished ? 'bg-[#3E6B5C]' : 'bg-[#2E4A8F]'
              }`}
              style={{ width: `${metrics.percentComplete}%` }}
            />
          </div>

          {/* Scrollable Middle Instruction Stack */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 flex flex-col gap-2.5">
            {roundDrawerOpen ? (
              <div className="flex flex-col gap-1.5" data-testid="focus-round-picker">
                <div className="flex items-center justify-between text-xs text-[#52525B] pb-1 border-b border-[#ECECE6]">
                  <span className="font-semibold text-[#18181B]">选择任意一圈查看（不丢进度）</span>
                  <button
                    type="button"
                    onClick={() => setRoundDrawerOpen(false)}
                    className="text-[#2E4A8F] font-medium"
                  >
                    返回当前针
                  </button>
                </div>
                <div className="divide-y divide-[#F0F0EA]">
                  {pattern.rounds.map((rd) => {
                    const isWork = rd.roundNumber === cleanProgress.currentRound;
                    const isDone = completedSet.has(rd.roundNumber);
                    return (
                      <button
                        key={rd.roundNumber}
                        type="button"
                        onClick={() => {
                          if (rd.roundNumber === cleanProgress.currentRound) {
                            onProgressChange(clearViewCursor(cleanProgress, pattern));
                          } else {
                            onProgressChange(
                              setViewCursor(cleanProgress, pattern, rd.roundNumber, 0),
                            );
                          }
                          setRoundDrawerOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 py-2 px-2 rounded-md text-left ${
                          isWork ? 'bg-[#2E4A8F]/8' : 'hover:bg-[#F7F7F5]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-xs border border-black/15 shrink-0"
                            style={{ backgroundColor: getRoundDominantYarnColor(rd) }}
                          />
                          <span
                            className={`text-xs font-mono tabular-nums ${
                              isWork
                                ? 'font-bold text-[#2E4A8F]'
                                : isDone
                                  ? 'text-[#71717A] line-through'
                                  : 'font-medium text-[#18181B]'
                            }`}
                          >
                            R{rd.roundNumber}
                          </span>
                          <span className="text-xs font-mono text-[#52525B] truncate">
                            {notation === 'cn' ? rd.cnText : rd.usText}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[#71717A] shrink-0">
                          {rd.stitchCount}针
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                {/* Design Conflict Banner */}
                {isConflict && (
                  <div
                    role="alert"
                    data-testid="focus-conflict-banner"
                    className="rounded-lg border border-[#E5B8B8] bg-[#FDF2F2] px-3 py-2 text-xs flex flex-col gap-2 text-[#8E2A2A]"
                  >
                    <div className="flex items-start gap-1.5 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#B83232]" />
                      <span>设计已变更，跟钩已暂停</span>
                    </div>
                    <p className="text-[11px] text-[#5B2121] leading-relaxed">
                      {metrics.compatibility.reason}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={onResetProgress}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#9B2C2C] text-white text-[11px] font-medium"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>重置进度</span>
                      </button>
                      {canRestorePreviousDesign && onRestorePreviousDesign && (
                        <button
                          type="button"
                          onClick={onRestorePreviousDesign}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-[#C98E8E] text-[11px] font-medium text-[#7F2323]"
                        >
                          <Undo2 className="w-3 h-3" />
                          <span>撤销修改</span>
                        </button>
                      )}
                      {onExportOldProject && (
                        <button
                          type="button"
                          onClick={onExportOldProject}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-[#D8D8D2] text-[11px] font-medium text-[#3F3F46]"
                        >
                          <Download className="w-3 h-3" />
                          <span>存旧副本</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {isFutureChanged && (
                  <div className="rounded-lg border border-[#D8E0EE] bg-[#F5F7FA] px-3 py-2 text-[11px] text-[#2E4A8F] flex items-center justify-between gap-2">
                    <span>{metrics.compatibility.reason}</span>
                    <button
                      type="button"
                      onClick={() => onProgressChange(bindProgressToPattern(cleanProgress, pattern))}
                      className="px-2 py-1 rounded bg-white border border-[#2E4A8F]/30 font-medium shrink-0"
                    >
                      同步
                    </button>
                  </div>
                )}

                {/* Non-Destructive Inspection Banner */}
                {metrics.isInspecting && !isConflict && (
                  <div
                    data-testid="focus-inspect-banner"
                    className="rounded-lg border border-[#C8D4EA] bg-[#F2F5FB] px-3 py-2 text-xs flex flex-col gap-1.5 text-[#1F3A73]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <Eye className="w-3.5 h-3.5 shrink-0 text-[#2E4A8F]" />
                        <span>查看中 R{displayRound}</span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-[#52648A]">
                        工作位 R{cleanProgress.currentRound} · {cleanProgress.completedStitchesInRound}针
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onProgressChange(clearViewCursor(cleanProgress, pattern))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#2E4A8F] text-white text-[11px] font-medium"
                      >
                        <ArrowLeft className="w-3 h-3" />
                        <span>返回当前进度</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onProgressChange(commitViewCursorAsWork(cleanProgress, pattern))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-[#2E4A8F]/35 text-[11px] font-medium text-[#2E4A8F]"
                      >
                        <Check className="w-3 h-3" />
                        <span>从此处继续</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Structural Checkpoint Alerts */}
                {alerts.map((al) => {
                  const state = getAlertResolutionState(al, cleanProgress);
                  if (al.requiresAck && state === 'acknowledged') {
                    return (
                      <div
                        key={al.id}
                        className="flex items-center gap-1.5 rounded-lg border border-[#CFE2D8] bg-[#F4F8F6] px-2.5 py-1.5 text-[11px] text-[#2F5D4B]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">已确认：{al.title}</span>
                      </div>
                    );
                  }
                  if (al.requiresAck && state === 'skipped') {
                    return (
                      <div
                        key={al.id}
                        className="flex items-center gap-1.5 rounded-lg border border-[#E6DFC8] bg-[#FAF8F0] px-2.5 py-1.5 text-[11px] text-[#7D5B1C]"
                      >
                        <SkipForward className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">已跳过并记录：{al.title}</span>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={al.id}
                      className={`rounded-lg border px-3 py-2 text-xs flex flex-col gap-1.5 ${
                        al.severity === 'important'
                          ? 'bg-[#FDF8EE] border-[#EBD5A7] text-[#7D4E15]'
                          : 'bg-[#F5F7FA] border-[#D8E0EE] text-[#2E4A8F]'
                      }`}
                    >
                      <div className="flex items-start gap-1.5 font-semibold leading-snug">
                        {al.severity === 'important' ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#B86B22]" />
                        ) : (
                          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#2E4A8F]" />
                        )}
                        <span>{al.title}</span>
                      </div>
                      <p className="text-[11px] text-[#3F3F46] leading-relaxed">{al.detail}</p>
                      {al.requiresAck && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              onProgressChange(
                                acknowledgeEventById(cleanProgress, pattern, al.id, al.roundNumber),
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#2E4A8F] text-white text-[11px] font-medium"
                          >
                            <Check className="w-3 h-3" />
                            <span>已确认此节点</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onProgressChange(skipEventById(cleanProgress, pattern, al.id))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white border border-[#B86B22]/35 text-[11px] font-medium text-[#7D4E15]"
                          >
                            <SkipForward className="w-3 h-3" />
                            <span>跳过并记录</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Round Text + Granularity Selector */}
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-mono text-[#3F3F46] truncate">
                    {displayRoundObj
                      ? notation === 'cn'
                        ? displayRoundObj.cnText
                        : displayRoundObj.usText
                      : ''}
                  </div>
                  <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md shrink-0">
                    {(
                      [
                        { id: 'stitch', label: '逐针' },
                        { id: 'group', label: '逐组' },
                        { id: 'round', label: '逐圈' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onGranularityChange(item.id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                          granularity === item.id
                            ? 'bg-white text-[#18181B] shadow-2xs'
                            : 'text-[#52525B]'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Big Focal Active Stitch Card */}
                {metrics.isFinished && !metrics.isInspecting ? (
                  <div className="rounded-xl border border-[#CFE2D8] bg-[#F4F8F6] p-4 flex flex-col items-center text-center gap-1.5">
                    <CheckCircle2 className="w-7 h-7 text-[#3E6B5C]" />
                    <div className="text-sm font-semibold text-[#18181B]">
                      全部 {pattern.rounds.length} 圈已跟钩完成
                    </div>
                    <button
                      type="button"
                      onClick={() => onProgressChange(createInitialFollowAlongProgress(pattern))}
                      className="mt-1 px-3 py-1.5 rounded-md bg-white border border-[#C5DFD2] text-xs font-medium text-[#2F5D4B]"
                    >
                      重新开始新一轮
                    </button>
                  </div>
                ) : metrics.activeStitchGuide ? (
                  <div className="rounded-xl border border-[#E2E2DC] bg-[#FAFAF8] p-3.5 flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xl font-mono font-bold text-[#18181B] tabular-nums">
                        第 {metrics.activeStitchGuide.stitchNumber} / {metrics.currentRoundStitchCount} 针
                      </span>
                      <span className="text-sm font-mono font-bold text-[#2E4A8F]">
                        {metrics.activeStitchGuide.shortToken}
                      </span>
                    </div>

                    {granularity === 'group' && metrics.activeGroup && (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-[#D8E0EE] bg-white px-2.5 py-1.5 text-xs">
                        <span className="font-mono font-semibold text-[#2E4A8F] tabular-nums">
                          第 {metrics.activeGroup.groupIndex + 1}/{metrics.activeGroup.totalGroups} 组
                        </span>
                        <span className="font-mono text-[#18181B] truncate">
                          {metrics.activeGroup.label}（{metrics.activeGroup.stitchCount}针）
                        </span>
                      </div>
                    )}

                    <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: metrics.activeStitchGuide.yarnColor }}
                      />
                      <span>{metrics.activeStitchGuide.actionLabel}</span>
                    </div>

                    {metrics.activeStitchGuide.detailCue && (
                      <p className="text-xs text-[#52525B] leading-relaxed">
                        {metrics.activeStitchGuide.detailCue}
                      </p>
                    )}

                    {/* Horizontal Stitch Strip */}
                    <div className="flex items-center gap-1 overflow-x-auto pt-1 pb-0.5">
                      {guides.map((g) => {
                        const isDone =
                          displayRound === cleanProgress.currentRound
                            ? g.indexInRound < cleanProgress.completedStitchesInRound
                            : completedSet.has(displayRound);
                        const isCurrent = g.indexInRound === activeIdx;
                        return (
                          <button
                            key={g.stitchId}
                            ref={isCurrent ? activeStitchBtnRef : null}
                            type="button"
                            onClick={() =>
                              onProgressChange(
                                setViewCursor(cleanProgress, pattern, displayRound, g.indexInRound),
                              )
                            }
                            className={`min-w-[36px] h-8 px-1.5 rounded-md font-mono text-xs tabular-nums transition-colors shrink-0 border ${
                              isCurrent
                                ? 'bg-[#2E4A8F] text-white border-[#2E4A8F] font-semibold'
                                : isDone
                                  ? 'bg-[#E9F3EE] text-[#2F5D4B] border-[#C5DFD2]'
                                  : 'bg-white text-[#52525B] border-[#E2E2DC]'
                            }`}
                          >
                            {isDone ? `${g.stitchNumber}✓` : `${g.stitchNumber}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {isCheckpointBlocked && !isConflict && (
                  <p className="text-[11px] text-[#8E5715] bg-[#FDF8EE] border border-[#EBD5A7] rounded-md px-2.5 py-1.5">
                    请先确认或跳过上方关键结构节点后再继续推进。
                  </p>
                )}
              </>
            )}
          </div>

          {/* Fixed Bottom Thumb Dock (≥48px touch targets, always reachable without page scroll) */}
          <div
            data-testid="focus-thumb-dock"
            className="shrink-0 bg-white border-t border-[#E2E2DC] px-3 py-2.5 flex items-center gap-2"
          >
            <button
              type="button"
              data-testid="focus-prev-btn"
              onClick={handleStepBack}
              disabled={
                isConflict ||
                (cleanProgress.currentRound === 1 && cleanProgress.completedStitchesInRound === 0)
              }
              className="min-h-[48px] px-3 rounded-xl border border-[#D8D8D2] bg-white text-xs font-medium text-[#27272A] hover:bg-[#F3F3EE] disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{stepBackLabel}</span>
            </button>

            <button
              type="button"
              data-testid="focus-next-btn"
              onClick={handlePrimaryAdvance}
              disabled={!advanceGate.allowed}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#2E4A8F] text-white text-sm font-semibold hover:bg-[#243B73] active:scale-[0.99] disabled:opacity-40 transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <span>{primaryAdvanceLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              data-testid="focus-complete-round-btn"
              onClick={handleCompleteRound}
              disabled={!advanceGate.allowed}
              className="min-h-[48px] px-3 rounded-xl border border-[#C5DFD2] bg-[#F4F8F6] text-xs font-medium text-[#2F5D4B] hover:bg-[#E6F1EB] disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap"
            >
              <SkipForward className="w-4 h-4" />
              <span>完圈</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
