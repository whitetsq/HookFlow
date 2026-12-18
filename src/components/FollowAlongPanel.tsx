import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  RotateCcw,
  SkipForward,
} from 'lucide-react';
import {
  acknowledgeRoundEvent,
  buildRoundStitchGuides,
  completeCurrentRound,
  computeFollowAlongMetrics,
  createInitialFollowAlongProgress,
  getRoundStructuralAlerts,
  jumpToFollowAlongPosition,
  sanitizeFollowAlongProgress,
  stepNextStitch,
  stepPrevStitch,
  toggleRoundCompleted,
} from '../core/followAlongEngine';
import type {
  CrochetPatternResult,
  FollowAlongProgress,
  NotationStandard,
} from '../core/types';

interface FollowAlongPanelProps {
  pattern: CrochetPatternResult;
  notation: NotationStandard;
  onNotationChange: (std: NotationStandard) => void;
  progress: FollowAlongProgress;
  onProgressChange: (next: FollowAlongProgress) => void;
  onSyncActiveRound: (roundNumber: number) => void;
}

export const FollowAlongPanel: React.FC<FollowAlongPanelProps> = ({
  pattern,
  notation,
  onNotationChange,
  progress,
  onProgressChange,
  onSyncActiveRound,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);
  const activeStitchBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeRoundRowRef = useRef<HTMLDivElement | null>(null);

  const cleanProgress = useMemo(
    () => sanitizeFollowAlongProgress(progress, pattern),
    [progress, pattern],
  );

  const metrics = useMemo(
    () => computeFollowAlongMetrics(cleanProgress, pattern, notation),
    [cleanProgress, pattern, notation],
  );

  const currentRoundObj = pattern.rounds[cleanProgress.currentRound - 1];
  const guides = useMemo(
    () => buildRoundStitchGuides(pattern, cleanProgress.currentRound, notation),
    [pattern, cleanProgress.currentRound, notation],
  );
  const alerts = useMemo(
    () => getRoundStructuralAlerts(pattern, cleanProgress.currentRound),
    [pattern, cleanProgress.currentRound],
  );

  const branchLabel = useMemo(() => {
    if (currentRoundObj?.branchId === undefined) return null;
    const br = pattern.csn.block2_structures.branches?.find(
      (b) => b.id === currentRoundObj.branchId,
    );
    return br ? br.label : null;
  }, [currentRoundObj, pattern]);

  const completedSet = useMemo(
    () => new Set(cleanProgress.completedRounds),
    [cleanProgress.completedRounds],
  );
  const ackSet = useMemo(
    () => new Set(cleanProgress.acknowledgedEvents),
    [cleanProgress.acknowledgedEvents],
  );

  // Keep 3D viewport round synced to follow-along round
  useEffect(() => {
    onSyncActiveRound(cleanProgress.currentRound);
  }, [cleanProgress.currentRound, onSyncActiveRound]);

  // Smoothly keep active stitch button visible inside horizontal stitch strip
  useEffect(() => {
    activeStitchBtnRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [cleanProgress.currentRound, cleanProgress.completedStitchesInRound]);

  // Keep active round visible in compact round checklist
  useEffect(() => {
    activeRoundRowRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });
  }, [cleanProgress.currentRound]);

  // Ergonomic keyboard shortcuts while Follow-Along mode is active: Space / Right = +1, Left = -1
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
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
        setConfirmReset(false);
        onProgressChange(stepNextStitch(cleanProgress, pattern));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setConfirmReset(false);
        onProgressChange(stepPrevStitch(cleanProgress, pattern));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cleanProgress, pattern, onProgressChange]);

  const handleNextStitch = () => {
    setConfirmReset(false);
    onProgressChange(stepNextStitch(cleanProgress, pattern));
  };

  const handlePrevStitch = () => {
    setConfirmReset(false);
    onProgressChange(stepPrevStitch(cleanProgress, pattern));
  };

  const handleCompleteRound = () => {
    setConfirmReset(false);
    onProgressChange(completeCurrentRound(cleanProgress, pattern));
  };

  const handleResetConfirm = () => {
    setConfirmReset(false);
    onProgressChange(createInitialFollowAlongProgress());
  };

  const splitMergeEventRounds = useMemo(() => {
    const map = new Map<number, 'split' | 'merge'>();
    for (const ev of pattern.csn.block2_structures.events ?? []) {
      if (ev.kind === 'split' || ev.kind === 'merge') {
        map.set(ev.roundNumber, ev.kind);
      }
    }
    return map;
  }, [pattern]);

  return (
    <div
      className="flex flex-col gap-3 flex-1 min-h-0"
      data-testid="follow-along-panel"
      data-current-round={cleanProgress.currentRound}
      data-completed-in-round={cleanProgress.completedStitchesInRound}
      data-percent-complete={metrics.percentComplete}
    >
      {/* Top Progress Strip (Zero-Pill Clean Metadata + Linear Track) */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs text-[#52525B]">
          <div className="flex items-center gap-1.5 font-mono tabular-nums">
            <span className="font-semibold text-[#18181B]">
              {metrics.completedRoundsCount}/{metrics.totalRounds} 圈
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              {metrics.completedStitchesTotal}/{metrics.totalStitches} 针
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              {metrics.isFinished ? '全部完成' : `约剩 ${metrics.estimatedRemainingMinutes} 分钟`}
            </span>
          </div>
          <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md shrink-0">
            <button
              type="button"
              onClick={() => onNotationChange('cn')}
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                notation === 'cn' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
              }`}
            >
              中文
            </button>
            <button
              type="button"
              onClick={() => onNotationChange('us')}
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                notation === 'us' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B]'
              }`}
            >
              US
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-label="总跟钩进度"
            aria-valuenow={metrics.percentComplete}
            aria-valuemin={0}
            aria-valuemax={100}
            className="flex-1 h-1.5 rounded-full bg-[#ECECE6] overflow-hidden"
          >
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                metrics.isFinished ? 'bg-[#3E6B5C]' : 'bg-[#2E4A8F]'
              }`}
              style={{ width: `${metrics.percentComplete}%` }}
            />
          </div>
          <span className="text-[11px] font-mono tabular-nums font-semibold text-[#18181B] w-8 text-right">
            {metrics.percentComplete}%
          </span>
        </div>
      </div>

      {/* Structural / Craft Checkpoint Alerts (Clean All-Around Hairline Border, No Thick Left Stripe) */}
      {alerts.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="follow-alerts">
          {alerts.map((al) => {
            const isAcked = al.requiresAck && ackSet.has(cleanProgress.currentRound);
            if (isAcked) {
              return (
                <div
                  key={al.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#CFE2D8] bg-[#F4F8F6] px-2.5 py-1.5 text-[11px] text-[#2F5D4B]"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">已确认：{al.title}</span>
                  </span>
                </div>
              );
            }
            return (
              <div
                key={al.id}
                data-testid={`follow-alert-${al.kind}`}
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
                  <div>
                    <button
                      type="button"
                      data-testid="follow-ack-event"
                      onClick={() =>
                        onProgressChange(
                          acknowledgeRoundEvent(cleanProgress, pattern, cleanProgress.currentRound),
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-[#B86B22]/35 text-[11px] font-medium text-[#7D4E15] hover:bg-[#FAF1DC] transition-colors"
                    >
                      <Check className="w-3 h-3" />
                      <span>已确认此节点</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Primary Active Stitch Focal Stage */}
      <div className="rounded-xl border border-[#E2E2DC] bg-[#FAFAF8] p-3.5 flex flex-col gap-3">
        {currentRoundObj && (
          <div className="flex flex-col gap-1 pb-2.5 border-b border-[#EAEAE4]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-black/15 shrink-0"
                  style={{ backgroundColor: currentRoundObj.color }}
                  title={`本圈毛线颜色 ${currentRoundObj.color}`}
                />
                <span className="text-sm font-mono font-bold text-[#18181B] tabular-nums">
                  R{currentRoundObj.roundNumber}
                </span>
                {branchLabel && (
                  <span className="text-xs text-[#2E4A8F] font-medium truncate">
                    {branchLabel}
                  </span>
                )}
              </div>
              <span className="text-xs font-mono tabular-nums text-[#52525B] shrink-0">
                共 {currentRoundObj.stitchCount} 针
              </span>
            </div>
            <p className="text-xs font-mono text-[#27272A] leading-relaxed break-words">
              {notation === 'cn' ? currentRoundObj.cnText : currentRoundObj.usText}
            </p>
          </div>
        )}

        {metrics.isFinished ? (
          <div
            data-testid="follow-finished-banner"
            className="flex flex-col items-center text-center py-2 gap-1.5"
          >
            <CheckCircle2 className="w-7 h-7 text-[#3E6B5C]" />
            <div className="text-sm font-semibold text-[#18181B]">
              恭喜！全部 {pattern.rounds.length} 圈已跟钩完成
            </div>
            <p className="text-xs text-[#52525B]">
              共完成 {pattern.totalStitches} 针，可收尾藏线或导出归档工程。
            </p>
          </div>
        ) : metrics.activeStitchGuide ? (
          <div className="flex flex-col gap-2" data-testid="follow-active-stitch">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-xs text-[#646460]">当前针目</span>
                <span className="text-lg font-mono font-bold text-[#18181B] tabular-nums">
                  第 {metrics.activeStitchGuide.stitchNumber} / {metrics.currentRoundStitchCount} 针
                </span>
              </div>
              <span className="text-xs font-mono font-semibold text-[#2E4A8F]">
                {metrics.activeStitchGuide.shortToken}
              </span>
            </div>

            <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
              <span
                className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                style={{ backgroundColor: metrics.activeStitchGuide.yarnColor }}
              />
              <span>{metrics.activeStitchGuide.actionLabel}</span>
            </div>

            {metrics.activeStitchGuide.detailCue && (
              <p className="text-xs text-[#52525B] leading-relaxed">
                {metrics.activeStitchGuide.detailCue}
              </p>
            )}

            {/* Compact Interactive Horizontal Stitch Strip */}
            <div
              className="flex items-center gap-1 overflow-x-auto pt-1 pb-0.5"
              aria-label="本圈逐针进度条"
            >
              {guides.map((g) => {
                const isDone = g.indexInRound < cleanProgress.completedStitchesInRound;
                const isCurrent = g.indexInRound === cleanProgress.completedStitchesInRound;
                return (
                  <button
                    key={g.stitchId}
                    ref={isCurrent ? activeStitchBtnRef : null}
                    type="button"
                    onClick={() =>
                      onProgressChange(
                        jumpToFollowAlongPosition(
                          cleanProgress,
                          pattern,
                          cleanProgress.currentRound,
                          g.indexInRound,
                        ),
                      )
                    }
                    title={`跳到第 ${g.stitchNumber} 针 (${g.actionLabel})`}
                    aria-label={`跳到第 ${g.stitchNumber} 针 ${g.shortToken}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`min-w-[34px] h-8 px-1.5 rounded-md font-mono text-[11px] tabular-nums transition-colors shrink-0 border ${
                      isCurrent
                        ? 'bg-[#2E4A8F] text-white border-[#2E4A8F] font-semibold'
                        : isDone
                          ? 'bg-[#E9F3EE] text-[#2F5D4B] border-[#C5DFD2]'
                          : 'bg-white text-[#52525B] border-[#E2E2DC] hover:border-[#B8B8B0]'
                    }`}
                  >
                    {isDone ? `${g.stitchNumber}✓` : `${g.stitchNumber}`}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Large Ergonomic Crochet Counter Controls (≥44px touch targets) */}
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            data-testid="follow-next-stitch"
            onClick={handleNextStitch}
            disabled={metrics.isFinished}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#2E4A8F] text-white text-sm font-semibold hover:bg-[#243B73] active:scale-[0.99] disabled:opacity-40 transition-all flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>+1 针</span>
            <ChevronRight className="w-4 h-4" />
            <span className="hidden sm:inline text-[11px] font-normal text-white/75">
              空格 / →
            </span>
          </button>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              data-testid="follow-prev-stitch"
              onClick={handlePrevStitch}
              disabled={cleanProgress.currentRound === 1 && cleanProgress.completedStitchesInRound === 0}
              className="min-h-[40px] px-2.5 py-2 rounded-lg border border-[#D8D8D2] bg-white text-xs font-medium text-[#27272A] hover:bg-[#F3F3EE] disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>-1 针</span>
            </button>

            <button
              type="button"
              data-testid="follow-complete-round"
              onClick={handleCompleteRound}
              disabled={metrics.isFinished}
              className="min-h-[40px] px-2.5 py-2 rounded-lg border border-[#C5DFD2] bg-[#F4F8F6] text-xs font-medium text-[#2F5D4B] hover:bg-[#E6F1EB] disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>完成本圈</span>
            </button>

            {!confirmReset ? (
              <button
                type="button"
                data-testid="follow-reset-btn"
                onClick={() => setConfirmReset(true)}
                className="min-h-[40px] px-2.5 py-2 rounded-lg border border-[#E2E2DC] bg-white text-xs font-medium text-[#52525B] hover:bg-[#F3F3EE] transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重置</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="follow-reset-confirm"
                onClick={handleResetConfirm}
                className="min-h-[40px] px-2 py-2 rounded-lg border border-[#E0A3A3] bg-[#FDF2F2] text-xs font-semibold text-[#9B2C2C] hover:bg-[#FAE3E3] transition-colors inline-flex items-center justify-center whitespace-nowrap"
              >
                确认清零
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Compact Round Checklist */}
      <div className="flex-1 min-h-[110px] flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#71717A]">
          <span className="whitespace-nowrap">逐圈清单</span>
          <span className="whitespace-nowrap">点击跳转 · 勾选标记完成</span>
        </div>

        <div
          className="flex-1 min-h-0 max-h-[240px] lg:max-h-none overflow-y-auto divide-y divide-[#F0F0EA] pr-1"
          data-testid="follow-round-checklist"
        >
          {pattern.rounds.map((rd) => {
            const isCurrent = rd.roundNumber === cleanProgress.currentRound;
            const isDone = completedSet.has(rd.roundNumber);
            const evKind = splitMergeEventRounds.get(rd.roundNumber);

            return (
              <div
                key={rd.roundNumber}
                ref={isCurrent ? activeRoundRowRef : null}
                className={`flex items-center gap-2 py-1.5 px-2 rounded-md transition-colors ${
                  isCurrent ? 'bg-[#2E4A8F]/8' : 'hover:bg-[#F7F7F5]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onProgressChange(toggleRoundCompleted(cleanProgress, pattern, rd.roundNumber))
                  }
                  aria-label={`${isDone ? '取消完成' : '标记完成'} R${rd.roundNumber}`}
                  className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                    isDone
                      ? 'bg-[#3E6B5C] border-[#3E6B5C] text-white'
                      : 'bg-white border-[#C8C8C0] hover:border-[#2E4A8F]'
                  }`}
                >
                  {isDone && <Check className="w-3 h-3" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setConfirmReset(false);
                    onProgressChange(
                      jumpToFollowAlongPosition(cleanProgress, pattern, rd.roundNumber, 0),
                    );
                  }}
                  className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left py-0.5"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs border border-black/15 shrink-0"
                      style={{ backgroundColor: rd.color }}
                    />
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        isCurrent
                          ? 'font-bold text-[#2E4A8F]'
                          : isDone
                            ? 'text-[#71717A] line-through'
                            : 'font-medium text-[#18181B]'
                      }`}
                    >
                      R{rd.roundNumber}
                    </span>
                    {evKind && (
                      <span className="text-[11px] font-medium text-[#B86B22] shrink-0">
                        {evKind === 'split' ? '分叉' : '合流'}
                      </span>
                    )}
                    <span className="text-[11px] font-mono text-[#646460] truncate">
                      {notation === 'cn' ? rd.cnText : rd.usText}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#71717A] shrink-0">
                    {rd.stitchCount}针
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
