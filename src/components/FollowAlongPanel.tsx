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
  Maximize2,
  RotateCcw,
  SkipForward,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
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
  toggleRoundCompleted,
} from '../core/followAlongEngine';
import { getRoundDominantYarnColor } from '../core/yarnColorAnalysis';
import type {
  CrochetPatternResult,
  FollowAlongGranularity,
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
  granularity: FollowAlongGranularity;
  onGranularityChange: (g: FollowAlongGranularity) => void;
  onOpenFocusMode?: () => void;
  onResetProgress?: () => void;
  onRestorePreviousDesign?: () => void;
  onExportOldProject?: () => void;
  canRestorePreviousDesign?: boolean;
  /** Set true when FocusFollowAlongView is open so keyboard listeners don't fire twice */
  suppressKeyboardShortcuts?: boolean;
}

export const FollowAlongPanel: React.FC<FollowAlongPanelProps> = ({
  pattern,
  notation,
  onNotationChange,
  progress,
  onProgressChange,
  onSyncActiveRound,
  granularity,
  onGranularityChange,
  onOpenFocusMode,
  onResetProgress,
  onRestorePreviousDesign,
  onExportOldProject,
  canRestorePreviousDesign = false,
  suppressKeyboardShortcuts = false,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const lastSpokenKeyRef = useRef<string>('');
  const activeStitchBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeRoundRowRef = useRef<HTMLDivElement | null>(null);
  const checklistContainerRef = useRef<HTMLDivElement | null>(null);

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

  const branchLabel = useMemo(() => {
    if (displayRoundObj?.branchId === undefined) return null;
    const br = pattern.csn.block2_structures.branches?.find(
      (b) => b.id === displayRoundObj.branchId,
    );
    return br ? br.label : null;
  }, [displayRoundObj, pattern]);

  const completedSet = useMemo(
    () => new Set(cleanProgress.completedRounds),
    [cleanProgress.completedRounds],
  );

  // Sync 3D viewport round to inspected round (if inspecting) or active work round
  useEffect(() => {
    onSyncActiveRound(displayRound);
  }, [displayRound, onSyncActiveRound]);

  // Smoothly keep active/inspected stitch button visible inside horizontal stitch strip
  useEffect(() => {
    activeStitchBtnRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [displayRound, cleanProgress.completedStitchesInRound, cleanProgress.viewCursor?.stitchIndex]);

  // Keep active/inspected round visible inside the checklist container ONLY (never scroll outer panel/page)
  useEffect(() => {
    const container = checklistContainerRef.current;
    const row = activeRoundRowRef.current;
    if (!container || !row) return;
    const rowTop = row.offsetTop - container.offsetTop;
    const rowBottom = rowTop + row.offsetHeight;
    if (rowTop < container.scrollTop) {
      container.scrollTop = Math.max(0, rowTop - 8);
    } else if (rowBottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = rowBottom - container.clientHeight + 8;
    }
  }, [displayRound]);

  const handlePrimaryAdvance = () => {
    if (!advanceGate.allowed) return;
    setConfirmReset(false);
    if (granularity === 'group') {
      onProgressChange(stepNextGroup(cleanProgress, pattern, notation));
    } else if (granularity === 'round') {
      onProgressChange(completeCurrentRound(cleanProgress, pattern));
    } else {
      onProgressChange(stepNextStitch(cleanProgress, pattern));
    }
  };

  const handleStepBack = () => {
    setConfirmReset(false);
    if (granularity === 'group') {
      onProgressChange(stepPrevGroup(cleanProgress, pattern, notation));
    } else {
      onProgressChange(stepPrevStitch(cleanProgress, pattern));
    }
  };

  const handleCompleteRound = () => {
    if (!advanceGate.allowed) return;
    setConfirmReset(false);
    onProgressChange(completeCurrentRound(cleanProgress, pattern));
  };

  const handleResetConfirm = () => {
    setConfirmReset(false);
    if (onResetProgress) {
      onResetProgress();
    } else {
      onProgressChange(createInitialFollowAlongProgress(pattern));
    }
  };

  // Optional Web Speech API voice readout for hands-free follow-along (StitchFlow workflow)
  useEffect(() => {
    if (!voiceEnabled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;

    const pendingAlert = alerts.find(
      (al) => al.requiresAck && getAlertResolutionState(al, cleanProgress) === 'pending',
    );
    const key = pendingAlert
      ? `alert:${pendingAlert.id}`
      : metrics.isFinished
        ? `finished:${pattern.rounds.length}`
        : `r${displayRound}:s${metrics.activeStitchGuide?.stitchNumber ?? 0}:${granularity}:${notation}`;
    if (key === lastSpokenKeyRef.current) return;
    lastSpokenKeyRef.current = key;

    let utteranceText = '';
    if (pendingAlert) {
      utteranceText =
        notation === 'us'
          ? `Checkpoint on round ${displayRound}: ${pendingAlert.title}`
          : `第 ${displayRound} 圈关键节点提醒，${pendingAlert.title}`;
    } else if (metrics.isFinished && !metrics.isInspecting) {
      utteranceText =
        notation === 'us'
          ? `All ${pattern.rounds.length} rounds complete.`
          : `恭喜，全部 ${pattern.rounds.length} 圈已跟钩完成。`;
    } else if (granularity === 'group' && metrics.activeGroup) {
      utteranceText =
        notation === 'us'
          ? `Round ${displayRound}, group ${metrics.activeGroup.groupIndex + 1}, ${metrics.activeGroup.label}`
          : `第 ${displayRound} 圈，第 ${metrics.activeGroup.groupIndex + 1} 组，${metrics.activeGroup.label}`;
    } else if (metrics.activeStitchGuide) {
      utteranceText =
        notation === 'us'
          ? `Round ${displayRound}, stitch ${metrics.activeStitchGuide.stitchNumber}, ${metrics.activeStitchGuide.shortToken}`
          : `第 ${displayRound} 圈，第 ${metrics.activeStitchGuide.stitchNumber} 针，${metrics.activeStitchGuide.actionLabel}`;
    }

    if (!utteranceText) return;
    try {
      synth.cancel();
      const u = new window.SpeechSynthesisUtterance(utteranceText);
      u.lang = notation === 'us' ? 'en-US' : 'zh-CN';
      u.rate = 1.05;
      synth.speak(u);
    } catch {
      // Ignore browser speech synthesis restrictions safely
    }
  }, [
    voiceEnabled,
    alerts,
    cleanProgress,
    metrics.isFinished,
    metrics.isInspecting,
    metrics.activeGroup,
    metrics.activeStitchGuide,
    displayRound,
    granularity,
    notation,
    pattern.rounds.length,
  ]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  // Unified hands-free keyboard shortcuts:
  // Space / ArrowRight = advance (respecting checkpoint & conflict gates!),
  // ArrowLeft / Backspace = step back, Enter = acknowledge pending structural checkpoint
  useEffect(() => {
    if (suppressKeyboardShortcuts) return;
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
        if (!advanceGate.allowed) return;
        setConfirmReset(false);
        if (granularity === 'group') {
          onProgressChange(stepNextGroup(cleanProgress, pattern, notation));
        } else if (granularity === 'round') {
          onProgressChange(completeCurrentRound(cleanProgress, pattern));
        } else {
          onProgressChange(stepNextStitch(cleanProgress, pattern));
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'Backspace') {
        e.preventDefault();
        setConfirmReset(false);
        if (granularity === 'group') {
          onProgressChange(stepPrevGroup(cleanProgress, pattern, notation));
        } else {
          onProgressChange(stepPrevStitch(cleanProgress, pattern));
        }
      } else if (e.key === 'Enter' && target?.tagName !== 'BUTTON') {
        const pendingAlert = alerts.find(
          (al) => al.requiresAck && getAlertResolutionState(al, cleanProgress) === 'pending',
        );
        if (pendingAlert) {
          e.preventDefault();
          onProgressChange(
            acknowledgeEventById(cleanProgress, pattern, pendingAlert.id, pendingAlert.roundNumber),
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    suppressKeyboardShortcuts,
    advanceGate.allowed,
    alerts,
    cleanProgress,
    pattern,
    notation,
    granularity,
    onProgressChange,
  ]);

  const structuralEventRounds = useMemo(() => {
    const map = new Map<number, string>();
    if (pattern.program) {
      for (const rp of pattern.program.rounds) {
        for (const inst of rp.instructions) {
          if (inst.op === 'split_branch') {
            map.set(rp.roundNumber, inst.bridgeRole === 'create' ? '分叉' : '接线');
          } else if (inst.op === 'merge_branches') {
            map.set(rp.roundNumber, '合流');
          }
        }
      }
    } else {
      for (const ev of pattern.csn.block2_structures.events ?? []) {
        if (ev.kind === 'split' || ev.kind === 'merge') {
          map.set(ev.roundNumber, ev.kind === 'split' ? '分叉' : '合流');
        }
      }
    }
    return map;
  }, [pattern]);

  const isConflict = metrics.compatibility.status === 'conflict';
  const isFutureChanged = metrics.compatibility.status === 'future_only_changed';
  const isCheckpointBlocked = advanceGate.reason === 'checkpoint_required';
  const displayDominantColor = displayRoundObj ? getRoundDominantYarnColor(displayRoundObj) : '#2E4A8F';

  const primaryAdvanceLabel =
    granularity === 'group' ? '+1 组' : granularity === 'round' ? '完成本圈' : '+1 针';
  const stepBackLabel = granularity === 'group' ? '-1 组' : '-1 针';

  const activeInspectedIndex = metrics.activeStitchGuide?.indexInRound ?? 0;

  return (
    <div
      className="flex flex-col gap-2.5 flex-1 min-h-0 overflow-y-auto pr-0.5"
      data-testid="follow-along-panel"
      data-current-round={cleanProgress.currentRound}
      data-display-round={displayRound}
      data-completed-in-round={cleanProgress.completedStitchesInRound}
      data-percent-complete={metrics.percentComplete}
      data-inspecting={metrics.isInspecting ? 'true' : 'false'}
      data-compat-status={metrics.compatibility.status}
    >
      {/* Top Progress Strip + Focus Mode & Notation Controls */}
      <div className="flex flex-col gap-1.5 shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs text-[#52525B]">
          <div className="flex items-center gap-1.5 font-mono tabular-nums whitespace-nowrap">
            <span className="font-semibold text-[#18181B]">
              {metrics.completedRoundsCount}/{metrics.totalRounds} 圈
            </span>
            <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
            <span>
              {metrics.completedStitchesTotal}/{metrics.totalStitches} 针
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="follow-voice-toggle"
              onClick={() => {
                setVoiceEnabled((prev) => {
                  const next = !prev;
                  if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                    try {
                      window.speechSynthesis.cancel();
                    } catch {
                      // Ignore
                    }
                  }
                  if (next) lastSpokenKeyRef.current = '';
                  return next;
                });
              }}
              aria-pressed={voiceEnabled}
              title={voiceEnabled ? '关闭语音播报' : '开启无手语音播报 (Web Speech)'}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                voiceEnabled
                  ? 'bg-[#2E4A8F] text-white'
                  : 'bg-[#F3F3EE] text-[#52525B] hover:bg-[#E7E7E0]'
              }`}
            >
              {voiceEnabled ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
              <span>语音</span>
            </button>
            {onOpenFocusMode && (
              <button
                type="button"
                data-testid="open-focus-follow-btn"
                onClick={onOpenFocusMode}
                title="进入全屏专注跟钩模式"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#EEF1F8] text-[#2E4A8F] hover:bg-[#E1E7F4] text-[11px] font-medium transition-colors whitespace-nowrap"
              >
                <Maximize2 className="w-3 h-3" />
                <span>专注跟钩</span>
              </button>
            )}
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
          <span className="text-[11px] font-mono tabular-nums font-semibold text-[#18181B] shrink-0">
            {metrics.percentComplete}%
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[#71717A] shrink-0 whitespace-nowrap">
            {metrics.isFinished ? '已完成' : `约${metrics.estimatedRemainingMinutes}m`}
          </span>
        </div>
      </div>

      {/* P0-02: Design-Version Conflict Guard Banner */}
      {isConflict && (
        <div
          role="alert"
          data-testid="follow-conflict-banner"
          className="rounded-lg border border-[#E5B8B8] bg-[#FDF2F2] px-3 py-2.5 text-xs flex flex-col gap-2 text-[#8E2A2A]"
        >
          <div className="flex items-start gap-1.5 font-semibold leading-snug">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#B83232]" />
            <span>设计版本已变更，原有跟钩进度已暂停</span>
          </div>
          <p className="text-[11px] text-[#5B2121] leading-relaxed">
            {metrics.compatibility.reason}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="follow-conflict-reset"
              onClick={handleResetConfirm}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#9B2C2C] text-white text-[11px] font-medium hover:bg-[#7F2323] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重置跟钩进度</span>
            </button>
            {canRestorePreviousDesign && onRestorePreviousDesign && (
              <button
                type="button"
                data-testid="follow-conflict-restore"
                onClick={onRestorePreviousDesign}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-[#C98E8E] text-[11px] font-medium text-[#7F2323] hover:bg-[#FAE6E6] transition-colors whitespace-nowrap"
              >
                <Undo2 className="w-3 h-3" />
                <span>撤销修改保留进度</span>
              </button>
            )}
            {onExportOldProject && (
              <button
                type="button"
                data-testid="follow-conflict-export-old"
                onClick={onExportOldProject}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-[#D8D8D2] text-[11px] font-medium text-[#3F3F46] hover:bg-[#F3F3EE] transition-colors whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                <span>保存旧进度副本</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* P0-02: Non-blocking info notice when only future unworked rounds changed */}
      {isFutureChanged && (
        <div
          data-testid="follow-future-changed-banner"
          className="rounded-lg border border-[#D8E0EE] bg-[#F5F7FA] px-3 py-2 text-[11px] text-[#2E4A8F] flex items-center justify-between gap-2"
        >
          <span className="leading-snug">{metrics.compatibility.reason}</span>
          <button
            type="button"
            data-testid="follow-sync-future-design"
            onClick={() => onProgressChange(bindProgressToPattern(cleanProgress, pattern))}
            className="px-2 py-1 rounded bg-white border border-[#2E4A8F]/30 font-medium hover:bg-[#EEF1F8] transition-colors shrink-0 whitespace-nowrap"
          >
            同步最新设计
          </button>
        </div>
      )}

      {/* P0-01: Non-Destructive Inspection Banner (viewCursor != workCursor) */}
      {metrics.isInspecting && !isConflict && (
        <div
          data-testid="follow-inspect-banner"
          className="rounded-lg border border-[#C8D4EA] bg-[#F2F5FB] px-3 py-2 text-xs flex flex-col gap-1.5 text-[#1F3A73]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Eye className="w-3.5 h-3.5 shrink-0 text-[#2E4A8F]" />
              <span>
                正在查看 R{displayRound}
                {metrics.activeStitchGuide ? ` 第 ${metrics.activeStitchGuide.stitchNumber} 针` : ''}
              </span>
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#52648A]">
              工作位 R{cleanProgress.currentRound} · {cleanProgress.completedStitchesInRound}针
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="follow-return-to-work"
              onClick={() => onProgressChange(clearViewCursor(cleanProgress, pattern))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#2E4A8F] text-white text-[11px] font-medium hover:bg-[#243B73] transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>返回当前进度</span>
            </button>
            <button
              type="button"
              data-testid="follow-continue-from-view"
              onClick={() => onProgressChange(commitViewCursorAsWork(cleanProgress, pattern))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-[#2E4A8F]/35 text-[11px] font-medium text-[#2E4A8F] hover:bg-[#E7EDF8] transition-colors whitespace-nowrap"
            >
              <Check className="w-3 h-3" />
              <span>从此处继续</span>
            </button>
          </div>
        </div>
      )}

      {/* P0-03: Structural / Craft Checkpoint Alerts (Unified Gate with Ack + Explicit Skip) */}
      {alerts.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="follow-alerts">
          {alerts.map((al) => {
            const state = getAlertResolutionState(al, cleanProgress);
            if (al.requiresAck && state === 'acknowledged') {
              return (
                <div
                  key={al.id}
                  data-testid={`follow-alert-acked-${al.kind}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#CFE2D8] bg-[#F4F8F6] px-2.5 py-1.5 text-[11px] text-[#2F5D4B]"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">已确认：{al.title}</span>
                  </span>
                </div>
              );
            }
            if (al.requiresAck && state === 'skipped') {
              return (
                <div
                  key={al.id}
                  data-testid={`follow-alert-skipped-${al.kind}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#E6DFC8] bg-[#FAF8F0] px-2.5 py-1.5 text-[11px] text-[#7D5B1C]"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <SkipForward className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">已跳过并记录：{al.title}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onProgressChange(
                        acknowledgeEventById(cleanProgress, pattern, al.id, al.roundNumber),
                      )
                    }
                    className="text-[11px] underline hover:opacity-80 shrink-0 whitespace-nowrap"
                  >
                    改为确认
                  </button>
                </div>
              );
            }
            return (
              <div
                key={al.id}
                data-testid={`follow-alert-${al.kind}`}
                data-alert-id={al.id}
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
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      data-testid="follow-ack-event"
                      onClick={() =>
                        onProgressChange(
                          acknowledgeEventById(cleanProgress, pattern, al.id, al.roundNumber),
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#2E4A8F] text-white text-[11px] font-medium hover:bg-[#243B73] transition-colors whitespace-nowrap"
                    >
                      <Check className="w-3 h-3" />
                      <span>已确认此节点</span>
                    </button>
                    <button
                      type="button"
                      data-testid="follow-skip-event"
                      onClick={() =>
                        onProgressChange(skipEventById(cleanProgress, pattern, al.id))
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-[#B86B22]/35 text-[11px] font-medium text-[#7D4E15] hover:bg-[#FAF1DC] transition-colors whitespace-nowrap"
                    >
                      <SkipForward className="w-3 h-3" />
                      <span>跳过并记录</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Primary Active Stitch / Group Focal Stage */}
      <div className="rounded-xl border border-[#E2E2DC] bg-[#FAFAF8] p-3 flex flex-col gap-2.5">
        {displayRoundObj && (
          <div className="flex flex-col gap-1 pb-2 border-b border-[#EAEAE4]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-black/15 shrink-0"
                  style={{ backgroundColor: displayDominantColor }}
                  title={`本圈最终毛线颜色 ${displayDominantColor}`}
                />
                <span className="text-sm font-mono font-bold text-[#18181B] tabular-nums">
                  R{displayRoundObj.roundNumber}
                </span>
                {branchLabel && (
                  <span className="text-xs text-[#2E4A8F] font-medium truncate">
                    {branchLabel}
                  </span>
                )}
              </div>
              <span className="text-xs font-mono tabular-nums text-[#52525B] shrink-0">
                共 {displayRoundObj.stitchCount} 针
              </span>
            </div>
            <p className="text-xs font-mono text-[#27272A] leading-relaxed break-words">
              {notation === 'cn' ? displayRoundObj.cnText : displayRoundObj.usText}
            </p>
          </div>
        )}

        {metrics.isFinished && !metrics.isInspecting ? (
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
            {/* Granularity Switcher: 逐针 | 逐组 | 逐圈 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-base font-mono font-bold text-[#18181B] tabular-nums whitespace-nowrap">
                  第 {metrics.activeStitchGuide.stitchNumber}/{metrics.currentRoundStitchCount} 针
                </span>
                <span className="text-xs font-mono font-semibold text-[#2E4A8F] truncate">
                  {metrics.activeStitchGuide.shortToken}
                </span>
              </div>

              <div
                className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md shrink-0"
                role="group"
                aria-label="推进粒度"
              >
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
                    data-testid={`follow-granularity-${item.id}`}
                    onClick={() => onGranularityChange(item.id)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                      granularity === item.id
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#52525B] hover:text-[#18181B]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Active Group Cue when in 逐组 mode */}
            {granularity === 'group' && metrics.activeGroup && (
              <div
                data-testid="follow-active-group"
                className="flex items-center justify-between gap-2 rounded-md border border-[#D8E0EE] bg-[#F5F7FA] px-2.5 py-1.5 text-xs"
              >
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

            {/* Compact Interactive Horizontal Stitch Strip (clicks inspect non-destructively!) */}
            <div
              className="flex items-center gap-1 overflow-x-auto pt-0.5 pb-0.5"
              aria-label="本圈逐针进度条"
            >
              {guides.map((g) => {
                const isDone =
                  displayRound === cleanProgress.currentRound
                    ? g.indexInRound < cleanProgress.completedStitchesInRound
                    : completedSet.has(displayRound);
                const isCurrent = g.indexInRound === activeInspectedIndex;
                const inActiveGroup =
                  granularity === 'group' &&
                  metrics.activeGroup &&
                  g.indexInRound >= metrics.activeGroup.startStitchIndex &&
                  g.indexInRound <= metrics.activeGroup.endStitchIndex;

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
                    title={`查看第 ${g.stitchNumber} 针 (${g.actionLabel})`}
                    aria-label={`查看第 ${g.stitchNumber} 针 ${g.shortToken}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`min-w-[34px] h-8 px-1.5 rounded-md font-mono text-[11px] tabular-nums transition-colors shrink-0 border ${
                      isCurrent
                        ? 'bg-[#2E4A8F] text-white border-[#2E4A8F] font-semibold'
                        : isDone
                          ? 'bg-[#E9F3EE] text-[#2F5D4B] border-[#C5DFD2]'
                          : inActiveGroup
                            ? 'bg-[#F2F5FB] text-[#2E4A8F] border-[#C2D0EA]'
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

        {/* Inline gate cue when blocked by structural checkpoint */}
        {isCheckpointBlocked && !isConflict && (
          <p
            data-testid="follow-gate-blocked-hint"
            className="text-[11px] text-[#8E5715] bg-[#FDF8EE] border border-[#EBD5A7] rounded-md px-2.5 py-1.5 leading-snug"
          >
            请先在上方「已确认此节点」或「跳过并记录」后再推进本圈针目。
          </p>
        )}

        {/* Ergonomic Counter Controls (≥46px primary target, centrally gated) */}
        <div className="flex flex-col gap-2 pt-0.5">
          <button
            type="button"
            data-testid="follow-next-stitch"
            onClick={handlePrimaryAdvance}
            disabled={!advanceGate.allowed}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#2E4A8F] text-white text-sm font-semibold hover:bg-[#243B73] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>{primaryAdvanceLabel}</span>
            <ChevronRight className="w-4 h-4" />
            <span className="hidden sm:inline text-[11px] font-normal text-white/75">
              空格 / →
            </span>
          </button>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              data-testid="follow-prev-stitch"
              onClick={handleStepBack}
              disabled={
                isConflict ||
                (cleanProgress.currentRound === 1 && cleanProgress.completedStitchesInRound === 0)
              }
              className="min-h-[40px] px-2.5 py-2 rounded-lg border border-[#D8D8D2] bg-white text-xs font-medium text-[#27272A] hover:bg-[#F3F3EE] disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>{stepBackLabel}</span>
            </button>

            <button
              type="button"
              data-testid="follow-complete-round"
              onClick={handleCompleteRound}
              disabled={!advanceGate.allowed}
              className="min-h-[40px] px-2.5 py-2 rounded-lg border border-[#C5DFD2] bg-[#F4F8F6] text-xs font-medium text-[#2F5D4B] hover:bg-[#E6F1EB] disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap"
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

      {/* Compact Round Checklist (clicking a round enters non-destructive inspection!) */}
      <div className="flex-1 min-h-[140px] flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#71717A]">
          <span className="whitespace-nowrap">逐圈清单</span>
          <span className="whitespace-nowrap">点击查看不丢进度 · 勾选标记完成</span>
        </div>

        <div
          ref={checklistContainerRef}
          className="relative flex-1 min-h-[116px] max-h-[240px] lg:max-h-none overflow-y-auto divide-y divide-[#F0F0EA] pr-1"
          data-testid="follow-round-checklist"
        >
          {pattern.rounds.map((rd) => {
            const isWorkRound = rd.roundNumber === cleanProgress.currentRound;
            const isViewedRound = metrics.isInspecting && rd.roundNumber === displayRound;
            const isDone = completedSet.has(rd.roundNumber);
            const evLabel = structuralEventRounds.get(rd.roundNumber);
            const swatchColor = getRoundDominantYarnColor(rd);

            return (
              <div
                key={rd.roundNumber}
                ref={rd.roundNumber === displayRound ? activeRoundRowRef : null}
                className={`flex items-center gap-2 py-1.5 px-2 rounded-md transition-colors ${
                  isViewedRound
                    ? 'bg-[#EEF1F8] ring-1 ring-inset ring-[#2E4A8F]/25'
                    : isWorkRound
                      ? 'bg-[#2E4A8F]/8'
                      : 'hover:bg-[#F7F7F5]'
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
                  data-testid={`follow-round-row-${rd.roundNumber}`}
                  onClick={() => {
                    setConfirmReset(false);
                    if (rd.roundNumber === cleanProgress.currentRound) {
                      onProgressChange(clearViewCursor(cleanProgress, pattern));
                    } else {
                      onProgressChange(setViewCursor(cleanProgress, pattern, rd.roundNumber, 0));
                    }
                  }}
                  className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left py-0.5"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs border border-black/15 shrink-0"
                      style={{ backgroundColor: swatchColor }}
                    />
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        isWorkRound
                          ? 'font-bold text-[#2E4A8F]'
                          : isDone
                            ? 'text-[#71717A] line-through'
                            : 'font-medium text-[#18181B]'
                      }`}
                    >
                      R{rd.roundNumber}
                    </span>
                    {evLabel && (
                      <span className="text-[11px] font-medium text-[#B86B22] shrink-0">
                        {evLabel}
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
