import {
  analyzeRoundColorTransitions,
  getRoundEntryYarnColor,
  getRoundExitYarnColor,
  normalizeYarnHex,
} from './yarnColorAnalysis';
import type {
  CrochetPatternResult,
  CrochetProgramInstruction,
  CrochetRound,
  FollowAlongCompatibilityReport,
  FollowAlongProgress,
  FollowAlongStitchGroup,
  FollowAlongStitchGuide,
  FollowAlongStructuralAlert,
  FollowAlongViewCursor,
  FollowAlongViewportFocus,
  NotationStandard,
  StitchAnchor,
  StitchHeightOp,
  StitchKind,
  StitchNode,
} from './types';

function uniqueSortedPositiveInts(values: number[], maxVal: number): number[] {
  const set = new Set<number>();
  for (const v of values) {
    if (Number.isInteger(v) && v >= 1 && v <= maxVal) {
      set.add(v);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

function uniqueSortedStrings(values: string[] | undefined): string[] {
  if (!Array.isArray(values)) return [];
  const set = new Set<string>();
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) set.add(v.trim());
  }
  return Array.from(set).sort();
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function serializeProgramInstruction(inst: CrochetProgramInstruction): string {
  switch (inst.op) {
    case 'magic_ring':
    case 'open_chain_ring':
      return `${inst.op}:${inst.count}:${inst.stitches
        .map((s) => `${s.heightOp}/${s.anchor}/${normalizeYarnHex(s.color)}`)
        .join(',')}`;
    case 'work_stitch':
      return `st:${inst.stitch.heightOp}/${inst.stitch.anchor}/${normalizeYarnHex(inst.stitch.color)}`;
    case 'work_inc':
      return `inc:${inst.arms
        .map((a) => `${a.heightOp}/${a.anchor}/${normalizeYarnHex(a.color)}`)
        .join('+')}`;
    case 'work_dec':
      return `dec:${inst.stitch.heightOp}/${inst.stitch.anchor}/${normalizeYarnHex(inst.stitch.color)}`;
    case 'turning_chain':
      return `tc:${inst.chains}:${inst.joinSlipStitch ? 1 : 0}`;
    case 'split_branch':
      return `split:${inst.bridgeId}:${inst.bridgeRole}:R${inst.parentRoundNumber}:B${inst.parentBranchId}->B${inst.childBranchId}:${inst.bridgeChains}ch:[${inst.parentStitchIndices.join(',')}]`;
    case 'merge_branches':
      return `merge:${inst.bridgeId}:[${inst.parentBranchIds.join(',')}]->B${inst.targetBranchId}:${inst.bridgeChains}ch`;
    case 'yarn_transition':
      return `yt:${inst.transitionKind}:B${inst.fromBranchId}->B${inst.toBranchId}:cut=${inst.requiresYarnCut ? 1 : 0}:hold=${inst.heldLiveLoopsCount}`;
    default:
      return 'unknown';
  }
}

/**
 * Compute deterministic design-version fingerprint directly from the compiled CrochetProgram
 * (ignoring display-only fields like title, subtitle, notation, or camera view).
 */
export function computeDesignFingerprint(pattern: CrochetPatternResult): {
  designFingerprint: string;
  roundFingerprints: string[];
} {
  const metaHeader = [
    pattern.direction,
    pattern.csn.block1_metadata.foundationMode ?? 'magic_ring',
    pattern.csn.block1_metadata.roundJoinMode ?? 'spiral',
    pattern.csn.block1_metadata.openTop ? 'open' : 'closed',
  ].join('|');

  const roundFingerprints: string[] = [];
  if (pattern.program && pattern.program.rounds.length === pattern.rounds.length) {
    for (const rp of pattern.program.rounds) {
      const payload = [
        metaHeader,
        `R${rp.roundNumber}`,
        `B${rp.branchId}`,
        `N${rp.producedStitches}`,
        rp.joinMode,
        rp.instructions.map(serializeProgramInstruction).join(';'),
      ].join('|');
      roundFingerprints.push(fnv1aHex(payload));
    }
  } else {
    for (const rd of pattern.rounds) {
      const payload = [
        metaHeader,
        `R${rd.roundNumber}`,
        `B${rd.branchId ?? 0}`,
        `N${rd.stitchCount}`,
        rd.operations.join(','),
        rd.stitches.map((s) => `${s.kind}/${s.heightOp}/${s.anchor ?? 'both'}/${normalizeYarnHex(s.color)}`).join(';'),
      ].join('|');
      roundFingerprints.push(fnv1aHex(payload));
    }
  }

  const designFingerprint = fnv1aHex(`${metaHeader}||${roundFingerprints.join('|')}`);
  return { designFingerprint, roundFingerprints };
}

/**
 * True if the user has recorded any real work progress beyond initial R1 stitch 0.
 */
export function hasActiveFollowAlongWork(progress: FollowAlongProgress | null | undefined): boolean {
  if (!progress) return false;
  const workRound = progress.workCursor?.roundNumber ?? progress.currentRound;
  const workSt = progress.workCursor?.completedStitchesInRound ?? progress.completedStitchesInRound;
  return (
    workRound > 1 ||
    workSt > 0 ||
    (progress.completedRounds?.length ?? 0) > 0 ||
    (progress.acknowledgedEventIds?.length ?? 0) > 0 ||
    (progress.skippedEventIds?.length ?? 0) > 0 ||
    (progress.acknowledgedEvents?.length ?? 0) > 0
  );
}

/**
 * Bind progress to a compiled pattern's design fingerprint without changing cursor positions.
 */
export function bindProgressToPattern(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);
  return {
    ...clean,
    designFingerprint,
    roundFingerprints,
  };
}

/**
 * Evaluate whether an existing FollowAlongProgress is compatible with a newly compiled pattern.
 * - Display-only edits (title/subtitle/view) -> 'compatible'
 * - Edits strictly affecting future unworked rounds -> 'future_only_changed'
 * - Edits affecting any completed round or the current active work round -> 'conflict'
 */
export function evaluateFollowAlongCompatibility(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongCompatibilityReport {
  const hasWork = hasActiveFollowAlongWork(progress);
  const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);

  if (!hasWork) {
    return {
      status: 'compatible',
      reason: '尚未开始跟钩，已自动同步最新设计。',
      changedCompletedRounds: [],
      workRoundChanged: false,
      hasWorkProgress: false,
    };
  }

  if (!progress.designFingerprint) {
    return {
      status: 'compatible',
      reason: '已将历史跟钩进度绑定到当前设计版本。',
      changedCompletedRounds: [],
      workRoundChanged: false,
      hasWorkProgress: true,
    };
  }

  if (progress.designFingerprint === designFingerprint) {
    return {
      status: 'compatible',
      reason: '编织程序未变化，跟钩进度完全兼容。',
      changedCompletedRounds: [],
      workRoundChanged: false,
      hasWorkProgress: true,
    };
  }

  const prevRounds = progress.roundFingerprints ?? [];
  const workRound = progress.workCursor?.roundNumber ?? progress.currentRound;
  const workSt = progress.workCursor?.completedStitchesInRound ?? progress.completedStitchesInRound;

  if (prevRounds.length === 0) {
    return {
      status: 'conflict',
      reason: '作品编织程序已发生变化，原有跟钩进度与新图解不兼容，请确认重置或恢复原设计。',
      changedCompletedRounds: [...progress.completedRounds],
      workRoundChanged: true,
      hasWorkProgress: true,
    };
  }

  const changedCompletedRounds: number[] = [];
  for (const rn of progress.completedRounds) {
    const oldFp = prevRounds[rn - 1];
    const newFp = roundFingerprints[rn - 1];
    if (!oldFp || !newFp || oldFp !== newFp) {
      changedCompletedRounds.push(rn);
    }
  }

  const oldWorkFp = prevRounds[workRound - 1];
  const newWorkFp = roundFingerprints[workRound - 1];
  const workRoundChanged =
    (workRound > 1 || workSt > 0) && (!oldWorkFp || !newWorkFp || oldWorkFp !== newWorkFp);

  if (changedCompletedRounds.length > 0 || workRoundChanged) {
    const detailParts: string[] = [];
    if (changedCompletedRounds.length > 0) {
      detailParts.push(
        `已完成圈（如 R${changedCompletedRounds.slice(0, 4).join('、R')}${changedCompletedRounds.length > 4 ? ' 等' : ''}）的针法或拓扑已改变`,
      );
    }
    if (workRoundChanged) {
      detailParts.push(`当前工作圈 R${workRound} 与原设计不再对应`);
    }
    return {
      status: 'conflict',
      reason: `${detailParts.join('；')}。为避免沿用错位进度，请选择重置跟钩或撤销参数修改。`,
      changedCompletedRounds,
      workRoundChanged,
      hasWorkProgress: true,
    };
  }

  return {
    status: 'future_only_changed',
    reason: '仅后续尚未钩织的圈发生了改动，已完成进度可安全保留。',
    changedCompletedRounds: [],
    workRoundChanged: false,
    hasWorkProgress: true,
  };
}

/**
 * Create a clean initial follow-along progress starting at Round 1, stitch 0.
 * When `pattern` is supplied, immediately binds the design fingerprint.
 */
export function createInitialFollowAlongProgress(
  pattern?: CrochetPatternResult,
): FollowAlongProgress {
  const base: FollowAlongProgress = {
    currentRound: 1,
    completedStitchesInRound: 0,
    workCursor: { roundNumber: 1, completedStitchesInRound: 0 },
    viewCursor: null,
    completedRounds: [],
    acknowledgedEvents: [],
    acknowledgedEventIds: [],
    skippedEventIds: [],
  };
  if (pattern) {
    const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);
    base.designFingerprint = designFingerprint;
    base.roundFingerprints = roundFingerprints;
  }
  return base;
}

/**
 * Clamp and normalize persisted progress against the currently compiled pattern,
 * keeping `currentRound`/`completedStitchesInRound` strictly mirrored with `workCursor`.
 */
export function sanitizeFollowAlongProgress(
  raw: Partial<FollowAlongProgress> | null | undefined,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const totalRounds = Math.max(1, pattern.rounds.length);
  if (!raw || typeof raw !== 'object') {
    return createInitialFollowAlongProgress(pattern);
  }

  const rawRoundSrc = raw.workCursor?.roundNumber ?? raw.currentRound;
  const rawRound =
    typeof rawRoundSrc === 'number' && Number.isFinite(rawRoundSrc)
      ? Math.round(rawRoundSrc)
      : 1;
  const currentRound = Math.max(1, Math.min(totalRounds, rawRound));
  const roundObj = pattern.rounds[currentRound - 1];
  const maxStitches = roundObj ? roundObj.stitches.length : 0;

  const rawStSrc = raw.workCursor?.completedStitchesInRound ?? raw.completedStitchesInRound;
  const rawCompletedInRound =
    typeof rawStSrc === 'number' && Number.isFinite(rawStSrc)
      ? Math.round(rawStSrc)
      : 0;
  const completedStitchesInRound = Math.max(0, Math.min(maxStitches, rawCompletedInRound));

  let viewCursor: FollowAlongViewCursor | null = null;
  if (raw.viewCursor && typeof raw.viewCursor === 'object') {
    const vRound = Math.max(1, Math.min(totalRounds, Math.round(raw.viewCursor.roundNumber)));
    const vRdObj = pattern.rounds[vRound - 1];
    const vMax = vRdObj ? Math.max(0, vRdObj.stitches.length - 1) : 0;
    const vSt =
      typeof raw.viewCursor.stitchIndex === 'number' && Number.isFinite(raw.viewCursor.stitchIndex)
        ? Math.max(0, Math.min(vMax, Math.round(raw.viewCursor.stitchIndex)))
        : undefined;
    viewCursor = vSt !== undefined ? { roundNumber: vRound, stitchIndex: vSt } : { roundNumber: vRound };
  }

  const completedRounds = Array.isArray(raw.completedRounds)
    ? uniqueSortedPositiveInts(raw.completedRounds, totalRounds)
    : [];
  const acknowledgedEvents = Array.isArray(raw.acknowledgedEvents)
    ? uniqueSortedPositiveInts(raw.acknowledgedEvents, totalRounds)
    : [];
  const acknowledgedEventIds = uniqueSortedStrings(raw.acknowledgedEventIds);
  const skippedEventIds = uniqueSortedStrings(raw.skippedEventIds);

  return {
    currentRound,
    completedStitchesInRound,
    workCursor: {
      roundNumber: currentRound,
      completedStitchesInRound,
    },
    viewCursor,
    completedRounds,
    acknowledgedEvents,
    acknowledgedEventIds,
    skippedEventIds,
    designFingerprint:
      typeof raw.designFingerprint === 'string' && raw.designFingerprint.length > 0
        ? raw.designFingerprint
        : undefined,
    roundFingerprints: Array.isArray(raw.roundFingerprints) ? [...raw.roundFingerprints] : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

/**
 * True when the user is currently previewing a different round or stitch than their real work cursor.
 */
export function isInspectingDifferentPosition(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): boolean {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  if (!clean.viewCursor) return false;
  if (clean.viewCursor.roundNumber !== clean.currentRound) return true;
  if (
    clean.viewCursor.stitchIndex !== undefined &&
    clean.viewCursor.stitchIndex !== clean.completedStitchesInRound
  ) {
    return true;
  }
  return false;
}

/**
 * Non-destructively inspect another round or stitch without modifying workCursor or completedRounds.
 */
export function setViewCursor(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  roundNumber: number,
  stitchIndex?: number,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const clampedRound = Math.max(1, Math.min(pattern.rounds.length, Math.round(roundNumber)));
  const rd = pattern.rounds[clampedRound - 1];
  const maxIdx = rd ? Math.max(0, rd.stitches.length - 1) : 0;
  const clampedIdx =
    stitchIndex !== undefined && Number.isFinite(stitchIndex)
      ? Math.max(0, Math.min(maxIdx, Math.round(stitchIndex)))
      : undefined;

  // Clicking back onto the exact active work position clears inspection mode cleanly
  if (
    clampedRound === clean.currentRound &&
    (clampedIdx === undefined || clampedIdx === clean.completedStitchesInRound)
  ) {
    return {
      ...clean,
      viewCursor: null,
    };
  }

  return {
    ...clean,
    viewCursor:
      clampedIdx !== undefined
        ? { roundNumber: clampedRound, stitchIndex: clampedIdx }
        : { roundNumber: clampedRound },
  };
}

/**
 * Return immediately from preview/inspection mode back to the untouched workCursor.
 */
export function clearViewCursor(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  return {
    ...clean,
    viewCursor: null,
  };
}

/**
 * Explicitly relocate workCursor to the currently inspected viewCursor ("从此处继续钩织").
 */
export function commitViewCursorAsWork(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  if (!clean.viewCursor) return clean;
  return jumpToFollowAlongPosition(
    clean,
    pattern,
    clean.viewCursor.roundNumber,
    clean.viewCursor.stitchIndex ?? 0,
  );
}

function heightOpNameCn(op: StitchHeightOp): string {
  if (op === 'slst') return '引拔针';
  if (op === 'ch') return '锁针';
  if (op === 'hdc') return '中长针';
  if (op === 'dc') return '长针';
  if (op === 'tr') return '长长针';
  return '短针';
}

function heightOpSymCn(op: StitchHeightOp): string {
  if (op === 'slst') return 'SL';
  if (op === 'ch') return 'ch';
  if (op === 'hdc') return 'T';
  if (op === 'dc') return 'F';
  if (op === 'tr') return 'E';
  return 'X';
}

function heightOpSymUs(op: StitchHeightOp): string {
  if (op === 'slst') return 'sl st';
  if (op === 'ch') return 'ch';
  if (op === 'hdc') return 'hdc';
  if (op === 'dc') return 'dc';
  if (op === 'tr') return 'tr';
  return 'sc';
}

function anchorSuffix(anchor: StitchAnchor): string {
  if (anchor === 'BLO') return '(BLO)';
  if (anchor === 'FLO') return '(FLO)';
  if (anchor === 'FP') return '(外钩FP)';
  if (anchor === 'BP') return '(内钩BP)';
  return '';
}

function anchorExplainCn(anchor: StitchAnchor): string {
  if (anchor === 'BLO') return '仅挑后半针 (BLO)';
  if (anchor === 'FLO') return '仅挑前半针 (FLO)';
  if (anchor === 'FP') return '由前绕过针柱外钩 (FP，形成凸起棱)';
  if (anchor === 'BP') return '由后绕过针柱内钩 (BP，形成凹陷槽)';
  return '挑完整两股辫子';
}

function formatContiguousRangesCn(indices: number[]): string {
  if (indices.length === 0) return '无';
  const runs: Array<{ start: number; end: number }> = [];
  let start = indices[0];
  let prev = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const cur = indices[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      runs.push({ start, end: prev });
      start = cur;
      prev = cur;
    }
  }
  runs.push({ start, end: prev });
  const text = runs
    .map((r) => (r.start === r.end ? `第 ${r.start} 针` : `第 ${r.start}–${r.end} 针`))
    .join('、');
  return runs.length > 1 ? `${text}（跨圈首尾，共 ${indices.length} 针）` : `${text}（共 ${indices.length} 针）`;
}

/**
 * Build exact stitch-by-stitch guided instructions for a round using final actual yarn colors
 * (including mid-round color switch cues and advance yarn-prep warnings on the preceding stitch).
 */
export function buildRoundStitchGuides(
  pattern: CrochetPatternResult,
  roundNumber: number,
  notation: NotationStandard,
): FollowAlongStitchGuide[] {
  const rd: CrochetRound | undefined = pattern.rounds[roundNumber - 1];
  if (!rd) return [];

  const stitchLocMap = new Map<number, { roundNumber: number; posInRound: number }>();
  for (const r of pattern.rounds) {
    for (let i = 0; i < r.stitches.length; i++) {
      stitchLocMap.set(r.stitches[i].id, { roundNumber: r.roundNumber, posInRound: i + 1 });
    }
  }

  const prevRd = roundNumber > 1 ? pattern.rounds[roundNumber - 2] : undefined;
  const nextRd = roundNumber < pattern.rounds.length ? pattern.rounds[roundNumber] : undefined;
  const prevRoundExitHex = prevRd ? getRoundExitYarnColor(prevRd) : null;
  const nextRoundEntryHex = nextRd ? getRoundEntryYarnColor(nextRd) : null;

  const guides: FollowAlongStitchGuide[] = [];
  const stitches = rd.stitches;

  for (let i = 0; i < stitches.length; i++) {
    const st: StitchNode = stitches[i];
    const anchor: StitchAnchor = st.anchor ?? rd.anchor ?? 'both';
    const isIncPairFirst =
      st.kind === 'inc' &&
      i + 1 < stitches.length &&
      stitches[i + 1].kind === 'inc' &&
      stitches[i + 1].parentIds[0] === st.parentIds[0];
    const isIncPairSecond =
      st.kind === 'inc' &&
      i > 0 &&
      stitches[i - 1].kind === 'inc' &&
      stitches[i - 1].parentIds[0] === st.parentIds[0];

    const sym = notation === 'cn' ? heightOpSymCn(st.heightOp) : heightOpSymUs(st.heightOp);
    const ancTag = anchorSuffix(anchor);

    let shortToken = `${sym}${ancTag}`;
    let actionLabel = '';
    const detailParts: string[] = [];

    if (st.kind === 'MR') {
      const foundationMode = pattern.csn.block1_metadata.foundationMode ?? 'magic_ring';
      if (foundationMode === 'open_chain' && roundNumber === 1) {
        shortToken = `${sym}${ancTag}`;
        actionLabel =
          notation === 'cn'
            ? `链条起针挑钩 · ${heightOpNameCn(st.heightOp)} ${sym}`
            : `Foundation chain · ${sym}`;
        detailParts.push(`第 ${i + 1} 针起针环`);
      } else {
        shortToken = `${sym}${ancTag}`;
        actionLabel =
          notation === 'cn'
            ? `环起内钩 · ${heightOpNameCn(st.heightOp)} ${sym}`
            : `Into Magic Ring · ${sym}`;
        detailParts.push(`环起第 ${i + 1}/${stitches.length} 针`);
      }
    } else if (st.kind === 'inc') {
      const armBadge = isIncPairFirst ? '①' : isIncPairSecond ? '②' : '';
      shortToken =
        notation === 'cn'
          ? st.heightOp === 'sc'
            ? `V${armBadge}${ancTag}`
            : `${sym}V${armBadge}${ancTag}`
          : `inc${armBadge}${ancTag}`;
      if (isIncPairFirst) {
        actionLabel =
          notation === 'cn'
            ? `加针第 1 枚 · ${heightOpNameCn(st.heightOp)} ${sym}`
            : `Increase (1 of 2) · ${sym}`;
        detailParts.push('同一父针将钩入 2 枚针目，这是第 1 枚');
      } else if (isIncPairSecond) {
        actionLabel =
          notation === 'cn'
            ? `加针第 2 枚 · ${heightOpNameCn(st.heightOp)} ${sym}`
            : `Increase (2 of 2) · ${sym}`;
        detailParts.push('仍在刚才同一父针目内钩入第 2 枚');
      } else {
        actionLabel =
          notation === 'cn'
            ? `加针 · ${heightOpNameCn(st.heightOp)} ${sym}`
            : `Increase · ${sym}`;
      }
    } else if (st.kind === 'dec') {
      shortToken =
        notation === 'cn'
          ? st.heightOp === 'sc'
            ? `A${ancTag}`
            : `${sym}A${ancTag}`
          : `dec${ancTag}`;
      actionLabel =
        notation === 'cn'
          ? `减针（2 并 1）· ${heightOpNameCn(st.heightOp)}`
          : `Decrease (2 tog) · ${sym}2tog`;
      detailParts.push('合并下方相邻 2 个父针目为 1 针');
    } else {
      actionLabel =
        notation === 'cn'
          ? `不加不减 · ${heightOpNameCn(st.heightOp)} ${sym}`
          : `Work 1 ${sym}`;
    }

    if (anchor !== 'both') {
      detailParts.push(anchorExplainCn(anchor));
    }

    let parentPositionsLabel: string | null = null;
    if (st.parentIds.length > 0) {
      const parentRefs = st.parentIds
        .map((pid) => stitchLocMap.get(pid))
        .filter((loc): loc is { roundNumber: number; posInRound: number } => Boolean(loc));
      if (parentRefs.length === 1) {
        parentPositionsLabel = `R${parentRefs[0].roundNumber} 第 ${parentRefs[0].posInRound} 针`;
      } else if (parentRefs.length >= 2) {
        parentPositionsLabel = parentRefs
          .map((loc) => `R${loc.roundNumber}#${loc.posInRound}`)
          .join(' + ');
      }
      if (parentPositionsLabel) {
        detailParts.push(`入针位：${parentPositionsLabel}`);
      }
    }

    // Unified final yarn-color transitions (never trigger false change when overridden uniformly)
    const currHex = normalizeYarnHex(st.color);
    const prevHex = i > 0 ? normalizeYarnHex(stitches[i - 1].color) : prevRoundExitHex ?? currHex;
    if (currHex !== prevHex) {
      detailParts.push(`换线颜色 ${st.color.toUpperCase()}`);
    }

    // Advance yarn-prep warning on the stitch immediately before an actual color switch
    const nextHex =
      i + 1 < stitches.length ? normalizeYarnHex(stitches[i + 1].color) : nextRoundEntryHex;
    let upcomingColorChangeHex: string | null = null;
    if (nextHex && nextHex !== currHex) {
      upcomingColorChangeHex = nextHex.toUpperCase();
      detailParts.push(`本针收尾前提前换入 ${upcomingColorChangeHex}`);
    }

    guides.push({
      indexInRound: i,
      stitchNumber: i + 1,
      stitchId: st.id,
      kind: st.kind,
      heightOp: st.heightOp,
      anchor,
      yarnColor: st.color,
      isColorOverride: Boolean(st.hasColorOverride),
      shortToken,
      actionLabel,
      detailCue: detailParts.join(' · '),
      parentIds: [...st.parentIds],
      parentPositionsLabel,
      upcomingColorChangeHex,
    });
  }

  return guides;
}

/**
 * Format a slice of atomic operations (`sc`/`inc`/`dec`) into compact human-readable group notation.
 */
function formatOpSliceLabel(
  ops: StitchKind[],
  stitches: StitchNode[],
  startStitchIdx: number,
  notation: NotationStandard,
): string {
  const tokens: string[] = [];
  let sCur = startStitchIdx;
  for (const op of ops) {
    const st0 = stitches[sCur];
    const h: StitchHeightOp = st0?.heightOp ?? 'sc';
    if (op === 'inc') {
      tokens.push(
        notation === 'cn'
          ? h === 'sc'
            ? 'V'
            : `${heightOpSymCn(h)}V`
          : h === 'sc'
            ? 'inc'
            : `${heightOpSymUs(h)} inc`,
      );
      sCur += 2;
    } else if (op === 'dec') {
      tokens.push(
        notation === 'cn'
          ? h === 'sc'
            ? 'A'
            : `${heightOpSymCn(h)}A`
          : h === 'sc'
            ? 'dec'
            : `${heightOpSymUs(h)} dec`,
      );
      sCur += 1;
    } else {
      tokens.push(notation === 'cn' ? heightOpSymCn(h) : heightOpSymUs(h));
      sCur += 1;
    }
  }

  const parts: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    let j = i + 1;
    while (j < tokens.length && tokens[j] === tokens[i]) j++;
    const cnt = j - i;
    const tok = tokens[i];
    if (cnt === 1) {
      parts.push(tok);
    } else {
      parts.push(notation === 'cn' ? `${cnt}${tok}` : `${cnt} ${tok}`);
    }
    i = j;
  }
  return parts.join(', ');
}

/**
 * Decompose a round into ergonomic repeat/shaping groups directly from `rd.operations` & `rd.stitches`
 * so experienced crocheters can tap once per repeat group (e.g. `(4X, V) × 6` -> 6 taps instead of 36).
 */
export function buildRoundStitchGroups(
  pattern: CrochetPatternResult,
  roundNumber: number,
  notation: NotationStandard,
): FollowAlongStitchGroup[] {
  const rd = pattern.rounds[roundNumber - 1];
  if (!rd || rd.stitches.length === 0) return [];

  const ops = rd.operations;
  const stitches = rd.stitches;

  // Map each operation index to its produced stitch span [start, end]
  const opSpans: Array<{ op: StitchKind; start: number; end: number; sig: string }> = [];
  let sCursor = 0;
  for (const op of ops) {
    const count = op === 'inc' ? 2 : 1;
    const st0 = stitches[sCursor];
    const st1 = count === 2 ? stitches[sCursor + 1] : undefined;
    const sig = `${op}|${st0?.heightOp ?? 'sc'}|${st0?.anchor ?? 'both'}|${normalizeYarnHex(st0?.color ?? rd.color)}${
      st1 ? `|${st1.heightOp}|${st1.anchor ?? 'both'}|${normalizeYarnHex(st1.color)}` : ''
    }`;
    opSpans.push({
      op,
      start: sCursor,
      end: Math.min(stitches.length - 1, sCursor + count - 1),
      sig,
    });
    sCursor += count;
  }

  if (opSpans.length === 0) {
    return [
      {
        groupIndex: 0,
        totalGroups: 1,
        startStitchIndex: 0,
        endStitchIndex: stitches.length - 1,
        stitchCount: stitches.length,
        label: notation === 'cn' ? `${stitches.length}X` : `${stitches.length} sc`,
        isPeriodicRepeat: false,
      },
    ];
  }

  const allSameSig = opSpans.every((s) => s.sig === opSpans[0].sig);

  // 1. Exact periodic repeat unit (e.g. (4X, V) × 6, (X, V, X) × 6) when mixed ops repeat cleanly
  if (!allSameSig) {
    for (let repeat = Math.floor(opSpans.length / 2); repeat >= 2; repeat--) {
      if (opSpans.length % repeat !== 0) continue;
      const chunkLen = opSpans.length / repeat;
      let periodic = true;
      for (let i = chunkLen; i < opSpans.length; i++) {
        if (opSpans[i].sig !== opSpans[i % chunkLen].sig) {
          periodic = false;
          break;
        }
      }
      if (periodic) {
        const groups: FollowAlongStitchGroup[] = [];
        for (let g = 0; g < repeat; g++) {
          const first = opSpans[g * chunkLen];
          const last = opSpans[(g + 1) * chunkLen - 1];
          const sliceOps = ops.slice(g * chunkLen, (g + 1) * chunkLen);
          groups.push({
            groupIndex: g,
            totalGroups: repeat,
            startStitchIndex: first.start,
            endStitchIndex: last.end,
            stitchCount: last.end - first.start + 1,
            label: formatOpSliceLabel(sliceOps, stitches, first.start, notation),
            isPeriodicRepeat: true,
          });
        }
        return groups;
      }
    }
  }

  // 2. Uniform round (e.g. 6V, 36X, 6MR) -> split into rhythmic chunks (e.g. 6 stitches or 1 V per tap)
  if (allSameSig) {
    const op0 = opSpans[0].op;
    if (op0 === 'inc' || op0 === 'dec') {
      return opSpans.map((sp, idx) => ({
        groupIndex: idx,
        totalGroups: opSpans.length,
        startStitchIndex: sp.start,
        endStitchIndex: sp.end,
        stitchCount: sp.end - sp.start + 1,
        label: formatOpSliceLabel([sp.op], stitches, sp.start, notation),
        isPeriodicRepeat: true,
      }));
    }
    const chunkSize = stitches.length <= 10 ? stitches.length : 6;
    const rawChunks: Array<{ start: number; end: number }> = [];
    for (let start = 0; start < stitches.length; start += chunkSize) {
      rawChunks.push({ start, end: Math.min(stitches.length - 1, start + chunkSize - 1) });
    }
    return rawChunks.map((ch, idx) => ({
      groupIndex: idx,
      totalGroups: rawChunks.length,
      startStitchIndex: ch.start,
      endStitchIndex: ch.end,
      stitchCount: ch.end - ch.start + 1,
      label: formatOpSliceLabel(
        ops.slice(ch.start, ch.end + 1),
        stitches,
        ch.start,
        notation,
      ),
      isPeriodicRepeat: rawChunks.length > 1 && rawChunks.every((c) => c.end - c.start === chunkSize - 1),
    }));
  }

  // 3. Non-periodic mixed round: group up through each shaping op (inc/dec) or color change
  const segments: Array<{ opStart: number; opEnd: number }> = [];
  let segStart = 0;
  for (let i = 0; i < opSpans.length; i++) {
    const cur = opSpans[i];
    const next = opSpans[i + 1];
    const isShapingEnd = cur.op === 'inc' || cur.op === 'dec';
    const nextColorDiff =
      next &&
      normalizeYarnHex(stitches[next.start].color) !== normalizeYarnHex(stitches[cur.end].color);
    const tooLong = i - segStart + 1 >= 8;
    if (isShapingEnd || nextColorDiff || tooLong || i === opSpans.length - 1) {
      segments.push({ opStart: segStart, opEnd: i });
      segStart = i + 1;
    }
  }

  return segments.map((seg, idx) => {
    const first = opSpans[seg.opStart];
    const last = opSpans[seg.opEnd];
    const sliceOps = ops.slice(seg.opStart, seg.opEnd + 1);
    return {
      groupIndex: idx,
      totalGroups: segments.length,
      startStitchIndex: first.start,
      endStitchIndex: last.end,
      stitchCount: last.end - first.start + 1,
      label: formatOpSliceLabel(sliceOps, stitches, first.start, notation),
      isPeriodicRepeat: false,
    };
  });
}

/**
 * Extract craft & structural checkpoint alerts that apply before/during `roundNumber`:
 * - Independent `split` (create bridge) AND `split_reattach` (consume_back re-attach) gates from CrochetProgram
 * - `merge` bridge gates from CrochetProgram
 * - Final-yarn-color transitions (round start & mid-round intra-color switches, zero false positives)
 * - Foundation ring / open chain, BLO/FLO fold lines, and joined-round turning chains
 */
export function getRoundStructuralAlerts(
  pattern: CrochetPatternResult,
  roundNumber: number,
): FollowAlongStructuralAlert[] {
  const rd = pattern.rounds[roundNumber - 1];
  if (!rd) return [];

  const alerts: FollowAlongStructuralAlert[] = [];
  const rp = pattern.program?.rounds[roundNumber - 1];
  const handledProgramStructural = new Set<string>();

  // 1. Authoritative Split / Split-Reattach / Merge checkpoints directly from CrochetProgram
  if (rp && rp.roundNumber === roundNumber) {
    for (const inst of rp.instructions) {
      if (inst.op === 'split_branch') {
        const rangeStr = formatContiguousRangesCn(inst.parentStitchIndices);
        const startIdx = inst.parentStitchIndices[0] ?? 1;
        if (inst.bridgeRole === 'create') {
          const id = `split-create:${inst.bridgeId}:B${inst.childBranchId}:R${roundNumber}`;
          handledProgramStructural.add(id);
          const matchingEv = (pattern.csn.block2_structures.events ?? []).find(
            (e) => e.kind === 'split' && e.roundNumber === roundNumber,
          );
          alerts.push({
            id,
            kind: 'split',
            severity: 'important',
            title: `分叉起针确认 · ${inst.childBranchLabel}（R${roundNumber} 开始前）`,
            detail:
              matchingEv?.actionDetail ??
              `在 R${inst.parentRoundNumber} 完成后，主线继续钩 ${inst.childBranchLabel}：承接 R${inst.parentRoundNumber} ${rangeStr}，加钩 ${inst.bridgeChains}ch 链桥成环。`,
            requiresAck: true,
            roundNumber,
            branchId: inst.childBranchId,
          });
        } else {
          const id = `split-reattach:${inst.bridgeId}:B${inst.childBranchId}:R${roundNumber}`;
          handledProgramStructural.add(id);
          alerts.push({
            id,
            kind: 'split_reattach',
            severity: 'important',
            title: `重新接线确认 · ${inst.childBranchLabel}（R${roundNumber} 开始前）`,
            detail: `于 R${inst.parentRoundNumber} 第 ${startIdx} 针处重新接线进入 ${inst.childBranchLabel}：承接 R${inst.parentRoundNumber} ${rangeStr}，并挑取对侧 ${inst.bridgeChains}ch 链桥背侧围合成环。`,
            requiresAck: true,
            roundNumber,
            branchId: inst.childBranchId,
          });
        }
      } else if (inst.op === 'merge_branches') {
        const id = `merge:${inst.bridgeId}:B${inst.targetBranchId}:R${roundNumber}`;
        handledProgramStructural.add(id);
        const matchingEv = (pattern.csn.block2_structures.events ?? []).find(
          (e) => e.kind === 'merge' && e.roundNumber === roundNumber,
        );
        const parentsDesc = inst.parentBranchIds
          .map((bid, i) => `B${bid} (R${inst.parentRoundNumbers[i] ?? '?'})`)
          .join(' 与 ');
        alerts.push({
          id,
          kind: 'merge',
          severity: 'important',
          title: `合流桥接确认 · ${inst.targetBranchLabel}（R${roundNumber} 开始前）`,
          detail:
            matchingEv?.actionDetail ??
            `将 ${parentsDesc} 贴合对齐，用 ${inst.bridgeChains} 针引拔/链桥桥接首尾，沿外圈连续挑钩合并为 ${inst.targetBranchLabel}（R${roundNumber}）。`,
          requiresAck: true,
          roundNumber,
          branchId: inst.targetBranchId,
        });
      }
    }
  }

  // Fallback if pattern.program was not attached
  if (handledProgramStructural.size === 0) {
    const events = pattern.csn.block2_structures.events ?? [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.roundNumber !== roundNumber) continue;
      if (ev.kind === 'split') {
        alerts.push({
          id: `split:B${ev.branchId}:R${roundNumber}:${i}`,
          kind: 'split',
          severity: 'important',
          title: `分叉节点（R${roundNumber} 开始前）`,
          detail: ev.actionDetail ?? ev.note,
          requiresAck: true,
          roundNumber,
          branchId: ev.branchId,
        });
      } else if (ev.kind === 'merge') {
        alerts.push({
          id: `merge:B${ev.branchId}:R${roundNumber}:${i}`,
          kind: 'merge',
          severity: 'important',
          title: `合流节点（R${roundNumber} 开始前）`,
          detail: ev.actionDetail ?? ev.note,
          requiresAck: true,
          roundNumber,
          branchId: ev.branchId,
        });
      }
    }
  }

  // 1B. M3.4 Explicit yarn-cut / hold-live-loops / independent-branch transition checkpoints
  const cutTransition = (pattern.executionPlan?.transitions ?? []).find(
    (t) => t.beforeRound === roundNumber && t.requiresYarnCut,
  );
  if (cutTransition) {
    const existingReattach = alerts.find((a) => a.kind === 'split_reattach');
    if (existingReattach) {
      existingReattach.detail = `${cutTransition.instructionCn} ${existingReattach.detail}`;
    } else {
      alerts.push({
        id: cutTransition.id,
        kind: 'execution_transition',
        severity: 'important',
        title: cutTransition.holdsLiveLoops
          ? `断线暂存并另起新段 · ${cutTransition.toBranchLabel}（R${roundNumber} 开始前）`
          : `断线换段确认 · ${cutTransition.toBranchLabel}（R${roundNumber} 开始前）`,
        detail: cutTransition.instructionCn,
        requiresAck: true,
        roundNumber,
        branchId: cutTransition.toBranchId,
      });
    }
  }

  // 2. Round 1 foundation instruction
  if (roundNumber === 1) {
    const mode = pattern.csn.block1_metadata.foundationMode ?? 'magic_ring';
    if (mode === 'open_chain') {
      alerts.push({
        id: 'foundation-open-chain',
        kind: 'foundation',
        severity: 'info',
        title: `开放口沿起针（锁针起 ${rd.stitchCount} 针成环）`,
        detail: `先钩 ${rd.stitchCount} 枚锁针 (ch)，首尾引拔围成不扭曲的闭合圆环，再在环上钩第 1 圈。`,
        requiresAck: false,
        roundNumber,
      });
    } else {
      alerts.push({
        id: 'foundation-magic-ring',
        kind: 'foundation',
        severity: 'info',
        title: `环形起针（MR ${rd.stitchCount} 针）`,
        detail: `打活结环形起针，在圈内钩完 ${rd.stitchCount} 针后拉紧线头闭合中心。`,
        requiresAck: false,
        roundNumber,
      });
    }
  }

  // 3. Unified final yarn-color change alerts (round-entry & intra-round switches)
  const colorTrans = analyzeRoundColorTransitions(pattern, roundNumber);
  if (colorTrans.roundStartChange) {
    alerts.push({
      id: `color-change-r${roundNumber}`,
      kind: 'color_change',
      severity: 'important',
      title: `本圈换色（${colorTrans.roundStartChange.from.toUpperCase()} → ${colorTrans.roundStartChange.to.toUpperCase()}）`,
      detail: `在上一圈最后一针未完成时换入 ${colorTrans.roundStartChange.to.toUpperCase()} 拉过线圈，可使换色接口更平整。`,
      requiresAck: false,
      roundNumber,
    });
  }
  if (colorTrans.intraRoundChanges.length > 0) {
    const spots = colorTrans.intraRoundChanges
      .slice(0, 4)
      .map((c) => `第 ${c.stitchNumber} 针→${c.to.toUpperCase()}`)
      .join('、');
    alerts.push({
      id: `intra-color-change-r${roundNumber}`,
      kind: 'intra_color_change',
      severity: 'info',
      title: `圈内换色（共 ${colorTrans.intraRoundChanges.length} 处）`,
      detail: `本圈内包含单针/分段换色：${spots}${colorTrans.intraRoundChanges.length > 4 ? ' 等' : ''}；上一针收尾前将自动提前提示换线。`,
      requiresAck: false,
      roundNumber,
    });
  }

  // 4. BLO / FLO fold round reminder
  if (rd.anchor && rd.anchor !== 'both') {
    alerts.push({
      id: `anchor-r${roundNumber}`,
      kind: 'anchor_round',
      severity: 'info',
      title: `整圈特殊入针：${rd.anchor}`,
      detail:
        rd.anchor === 'BLO'
          ? '本圈全部仅挑后半针 (BLO)，形成清晰的底面转折棱线。'
          : rd.anchor === 'FLO'
            ? '本圈全部仅挑前半针 (FLO)，营造外翻荷叶/帽檐效果。'
            : rd.anchor === 'FP'
              ? '本圈采用前套外钩立柱 (FP)，形成向外凸起的立体罗纹。'
              : '本圈采用后套内钩立柱 (BP)，形成向内凹陷的立体罗纹。',
      requiresAck: false,
      roundNumber,
    });
  } else {
    const fpCount = rd.stitches.filter((s) => s.anchor === 'FP').length;
    const bpCount = rd.stitches.filter((s) => s.anchor === 'BP').length;
    if (fpCount > 0 || bpCount > 0) {
      alerts.push({
        id: `post-ribbing-r${roundNumber}`,
        kind: 'anchor_round',
        severity: 'info',
        title: '外钩/内钩立体罗纹提醒 (FP/BP)',
        detail: `本圈包含 ${fpCount} 针前套外钩 (FP) 与 ${bpCount} 针后套内钩 (BP)，请按顺序绕过下圈针柱钩织以形成清晰凹凸罗纹。`,
        requiresAck: false,
        roundNumber,
      });
    }
  }

  const deepSpikes = rd.stitches.filter((s) => (s.spikeDepth ?? 1) > 1);
  if (deepSpikes.length > 0) {
    const maxDepth = Math.max(...deepSpikes.map((s) => s.spikeDepth ?? 1));
    alerts.push({
      id: `deep-spike-r${roundNumber}`,
      kind: 'anchor_round',
      severity: 'info',
      title: `跨圈深钩入针提醒 (@r-${maxDepth})`,
      detail: `本圈含 ${deepSpikes.length} 针跨圈深钩针，入针时请向下探入 R${Math.max(1, roundNumber - maxDepth)} 对应针目并适当拉长工作线圈以防收紧变形。`,
      requiresAck: false,
      roundNumber,
    });
  }

  // 5. Joined-round turning chain reminder
  const effectiveJoin = rd.joinMode ?? pattern.csn.block1_metadata.roundJoinMode ?? 'spiral';
  if (effectiveJoin === 'joined' && roundNumber > 1) {
    alerts.push({
      id: `joined-r${roundNumber}`,
      kind: 'joined_turning',
      severity: 'info',
      title: '引拔立起圈接提醒',
      detail: '本圈结束时与首针引拔 (SL) 闭合，并立起立针后再开始下一圈。',
      requiresAck: false,
      roundNumber,
    });
  }

  return alerts;
}

/**
 * Determine whether a structural checkpoint alert has been acknowledged or explicitly skipped.
 */
export function getAlertResolutionState(
  alert: FollowAlongStructuralAlert,
  progress: FollowAlongProgress,
): 'pending' | 'acknowledged' | 'skipped' {
  if (!alert.requiresAck) return 'acknowledged';
  if (progress.acknowledgedEventIds?.includes(alert.id)) return 'acknowledged';
  if (progress.skippedEventIds?.includes(alert.id)) return 'skipped';
  // Legacy fallback: only if acknowledgedEventIds was never populated for this older snapshot
  if (
    (!progress.acknowledgedEventIds || progress.acknowledgedEventIds.length === 0) &&
    progress.acknowledgedEvents.includes(alert.roundNumber)
  ) {
    return 'acknowledged';
  }
  return 'pending';
}

/**
 * Return all unconfirmed/unskipped `requiresAck` structural alerts blocking progression on `roundNumber`.
 */
export function getPendingRequiredAlerts(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  roundNumber?: number,
): FollowAlongStructuralAlert[] {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const targetRound = roundNumber ?? clean.currentRound;
  const alerts = getRoundStructuralAlerts(pattern, targetRound);
  return alerts.filter(
    (al) => al.requiresAck && getAlertResolutionState(al, clean) === 'pending',
  );
}

/**
 * Single authoritative readiness check shared by mouse, touch, keyboard, group-step, and round-complete controls.
 */
export function canAdvanceWork(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): {
  allowed: boolean;
  reason?: 'design_conflict' | 'checkpoint_required' | 'finished';
  blockingAlert?: FollowAlongStructuralAlert;
} {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const compat = evaluateFollowAlongCompatibility(clean, pattern);
  if (compat.status === 'conflict') {
    return { allowed: false, reason: 'design_conflict' };
  }

  const completedSet = new Set(clean.completedRounds);
  if (completedSet.size >= pattern.rounds.length) {
    return { allowed: false, reason: 'finished' };
  }

  const pending = getPendingRequiredAlerts(clean, pattern, clean.currentRound);
  if (pending.length > 0) {
    return { allowed: false, reason: 'checkpoint_required', blockingAlert: pending[0] };
  }

  return { allowed: true };
}

/**
 * Acknowledge a specific structural checkpoint by its stable ID.
 */
export function acknowledgeEventById(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  eventId: string,
  roundNumber: number,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const nextAckIds = uniqueSortedStrings([...(clean.acknowledgedEventIds ?? []), eventId]);
  const nextSkipIds = (clean.skippedEventIds ?? []).filter((id) => id !== eventId);
  const nextLegacy = uniqueSortedPositiveInts(
    [...clean.acknowledgedEvents, roundNumber],
    pattern.rounds.length,
  );
  return {
    ...clean,
    acknowledgedEvents: nextLegacy,
    acknowledgedEventIds: nextAckIds,
    skippedEventIds: nextSkipIds,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Explicitly skip a structural checkpoint while recording the skipped event ID for auditability.
 */
export function skipEventById(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  eventId: string,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const nextSkipIds = uniqueSortedStrings([...(clean.skippedEventIds ?? []), eventId]);
  const nextAckIds = (clean.acknowledgedEventIds ?? []).filter((id) => id !== eventId);
  return {
    ...clean,
    acknowledgedEventIds: nextAckIds,
    skippedEventIds: nextSkipIds,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Backward-compatible helper: acknowledge all `requiresAck` alerts on `roundNumber`.
 */
export function acknowledgeRoundEvent(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  roundNumber: number,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const roundAlertIds = getRoundStructuralAlerts(pattern, roundNumber)
    .filter((a) => a.requiresAck)
    .map((a) => a.id);
  const nextAckIds = uniqueSortedStrings([...(clean.acknowledgedEventIds ?? []), ...roundAlertIds]);
  return {
    ...clean,
    acknowledgedEvents: uniqueSortedPositiveInts(
      [...clean.acknowledgedEvents, roundNumber],
      pattern.rounds.length,
    ),
    acknowledgedEventIds: nextAckIds,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Advance follow-along workCursor by +1 stitch.
 * Centrally enforces structural checkpoint acknowledgment & design-version compatibility.
 */
export function stepNextStitch(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const gate = canAdvanceWork(clean, pattern);
  if (!gate.allowed) return clean;

  const totalRounds = pattern.rounds.length;
  const rd = pattern.rounds[clean.currentRound - 1];
  if (!rd) return clean;

  const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);
  const nextCompleted = clean.completedStitchesInRound + 1;
  const nowIso = new Date().toISOString();

  if (nextCompleted >= rd.stitches.length) {
    const completedRounds = uniqueSortedPositiveInts(
      [...clean.completedRounds, clean.currentRound],
      totalRounds,
    );
    if (clean.currentRound < totalRounds) {
      const nextRound = clean.currentRound + 1;
      return {
        ...clean,
        currentRound: nextRound,
        completedStitchesInRound: 0,
        workCursor: { roundNumber: nextRound, completedStitchesInRound: 0 },
        viewCursor: null,
        completedRounds,
        designFingerprint: clean.designFingerprint ?? designFingerprint,
        roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
        updatedAt: nowIso,
      };
    }
    return {
      ...clean,
      completedStitchesInRound: rd.stitches.length,
      workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: rd.stitches.length },
      viewCursor: null,
      completedRounds,
      designFingerprint: clean.designFingerprint ?? designFingerprint,
      roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
      updatedAt: nowIso,
    };
  }

  return {
    ...clean,
    completedStitchesInRound: nextCompleted,
    workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: nextCompleted },
    viewCursor: null,
    designFingerprint: clean.designFingerprint ?? designFingerprint,
    roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
    updatedAt: nowIso,
  };
}

/**
 * Advance follow-along workCursor by +1 repeat/shaping group (e.g. 1 repeat of `(4X, V) × 6`).
 * Centrally enforces the exact same checkpoint & design-version gates as `stepNextStitch`.
 */
export function stepNextGroup(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  notation: NotationStandard = 'cn',
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const gate = canAdvanceWork(clean, pattern);
  if (!gate.allowed) return clean;

  const rd = pattern.rounds[clean.currentRound - 1];
  if (!rd) return clean;
  const groups = buildRoundStitchGroups(pattern, clean.currentRound, notation);
  const currentGroup =
    groups.find(
      (g) =>
        clean.completedStitchesInRound >= g.startStitchIndex &&
        clean.completedStitchesInRound <= g.endStitchIndex,
    ) ?? groups[groups.length - 1];
  if (!currentGroup) return stepNextStitch(clean, pattern);

  const targetCompleted = currentGroup.endStitchIndex + 1;
  const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);
  const nowIso = new Date().toISOString();

  if (targetCompleted >= rd.stitches.length) {
    const totalRounds = pattern.rounds.length;
    const completedRounds = uniqueSortedPositiveInts(
      [...clean.completedRounds, clean.currentRound],
      totalRounds,
    );
    if (clean.currentRound < totalRounds) {
      const nextRound = clean.currentRound + 1;
      return {
        ...clean,
        currentRound: nextRound,
        completedStitchesInRound: 0,
        workCursor: { roundNumber: nextRound, completedStitchesInRound: 0 },
        viewCursor: null,
        completedRounds,
        designFingerprint: clean.designFingerprint ?? designFingerprint,
        roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
        updatedAt: nowIso,
      };
    }
    return {
      ...clean,
      completedStitchesInRound: rd.stitches.length,
      workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: rd.stitches.length },
      viewCursor: null,
      completedRounds,
      designFingerprint: clean.designFingerprint ?? designFingerprint,
      roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
      updatedAt: nowIso,
    };
  }

  return {
    ...clean,
    completedStitchesInRound: targetCompleted,
    workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: targetCompleted },
    viewCursor: null,
    designFingerprint: clean.designFingerprint ?? designFingerprint,
    roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
    updatedAt: nowIso,
  };
}

/**
 * Step back by -1 stitch cleanly.
 */
export function stepPrevStitch(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const nowIso = new Date().toISOString();

  if (clean.completedStitchesInRound > 0) {
    const rd = pattern.rounds[clean.currentRound - 1];
    const completedRounds =
      rd && clean.completedStitchesInRound === rd.stitches.length
        ? clean.completedRounds.filter((r) => r !== clean.currentRound)
        : clean.completedRounds;
    const nextSt = clean.completedStitchesInRound - 1;
    return {
      ...clean,
      completedStitchesInRound: nextSt,
      workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: nextSt },
      viewCursor: null,
      completedRounds,
      updatedAt: nowIso,
    };
  }

  if (clean.currentRound > 1) {
    const prevRound = clean.currentRound - 1;
    const prevRd = pattern.rounds[prevRound - 1];
    const prevCount = prevRd ? Math.max(0, prevRd.stitches.length - 1) : 0;
    return {
      ...clean,
      currentRound: prevRound,
      completedStitchesInRound: prevCount,
      workCursor: { roundNumber: prevRound, completedStitchesInRound: prevCount },
      viewCursor: null,
      completedRounds: clean.completedRounds.filter((r) => r !== prevRound),
      updatedAt: nowIso,
    };
  }

  return clean;
}

/**
 * Step back by -1 repeat/shaping group cleanly.
 */
export function stepPrevGroup(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  notation: NotationStandard = 'cn',
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const nowIso = new Date().toISOString();

  if (clean.completedStitchesInRound > 0) {
    const rd = pattern.rounds[clean.currentRound - 1];
    const groups = buildRoundStitchGroups(pattern, clean.currentRound, notation);
    // Find the latest group whose startStitchIndex < completedStitchesInRound
    let targetStart = 0;
    for (const g of groups) {
      if (g.startStitchIndex < clean.completedStitchesInRound) {
        targetStart = g.startStitchIndex;
      }
    }
    const completedRounds =
      rd && clean.completedStitchesInRound === rd.stitches.length
        ? clean.completedRounds.filter((r) => r !== clean.currentRound)
        : clean.completedRounds;
    return {
      ...clean,
      completedStitchesInRound: targetStart,
      workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: targetStart },
      viewCursor: null,
      completedRounds,
      updatedAt: nowIso,
    };
  }

  if (clean.currentRound > 1) {
    const prevRound = clean.currentRound - 1;
    const prevGroups = buildRoundStitchGroups(pattern, prevRound, notation);
    const lastGroup = prevGroups[prevGroups.length - 1];
    const targetStart = lastGroup ? lastGroup.startStitchIndex : 0;
    return {
      ...clean,
      currentRound: prevRound,
      completedStitchesInRound: targetStart,
      workCursor: { roundNumber: prevRound, completedStitchesInRound: targetStart },
      viewCursor: null,
      completedRounds: clean.completedRounds.filter((r) => r !== prevRound),
      updatedAt: nowIso,
    };
  }

  return clean;
}

/**
 * Mark the entire current round completed and advance to the next round.
 * Centrally enforces structural checkpoint acknowledgment & design-version compatibility.
 */
export function completeCurrentRound(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const gate = canAdvanceWork(clean, pattern);
  if (!gate.allowed) return clean;

  const totalRounds = pattern.rounds.length;
  const rd = pattern.rounds[clean.currentRound - 1];
  if (!rd) return clean;

  const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);
  const completedRounds = uniqueSortedPositiveInts(
    [...clean.completedRounds, clean.currentRound],
    totalRounds,
  );
  const nowIso = new Date().toISOString();

  if (clean.currentRound < totalRounds) {
    const nextRound = clean.currentRound + 1;
    return {
      ...clean,
      currentRound: nextRound,
      completedStitchesInRound: 0,
      workCursor: { roundNumber: nextRound, completedStitchesInRound: 0 },
      viewCursor: null,
      completedRounds,
      designFingerprint: clean.designFingerprint ?? designFingerprint,
      roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
      updatedAt: nowIso,
    };
  }

  return {
    ...clean,
    completedStitchesInRound: rd.stitches.length,
    workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: rd.stitches.length },
    viewCursor: null,
    completedRounds,
    designFingerprint: clean.designFingerprint ?? designFingerprint,
    roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
    updatedAt: nowIso,
  };
}

/**
 * Explicitly move the workCursor to a target 1-based round and stitch index (clearing viewCursor).
 */
export function jumpToFollowAlongPosition(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  targetRound: number,
  completedStitchesInRound = 0,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const clampedRound = Math.max(1, Math.min(pattern.rounds.length, Math.round(targetRound)));
  const rd = pattern.rounds[clampedRound - 1];
  const maxSt = rd ? rd.stitches.length : 0;
  const clampedSt = Math.max(0, Math.min(maxSt, Math.round(completedStitchesInRound)));
  const { designFingerprint, roundFingerprints } = computeDesignFingerprint(pattern);

  return {
    ...clean,
    currentRound: clampedRound,
    completedStitchesInRound: clampedSt,
    workCursor: { roundNumber: clampedRound, completedStitchesInRound: clampedSt },
    viewCursor: null,
    designFingerprint: clean.designFingerprint ?? designFingerprint,
    roundFingerprints: clean.roundFingerprints ?? roundFingerprints,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Toggle whether a specific round is checked off in the round checklist.
 */
export function toggleRoundCompleted(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  roundNumber: number,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const totalRounds = pattern.rounds.length;
  if (roundNumber < 1 || roundNumber > totalRounds) return clean;

  const isDone = clean.completedRounds.includes(roundNumber);
  const nextCompletedRounds = isDone
    ? clean.completedRounds.filter((r) => r !== roundNumber)
    : uniqueSortedPositiveInts([...clean.completedRounds, roundNumber], totalRounds);

  let nextInRound = clean.completedStitchesInRound;
  if (roundNumber === clean.currentRound) {
    const rd = pattern.rounds[roundNumber - 1];
    nextInRound = isDone ? 0 : rd ? rd.stitches.length : 0;
  }

  return {
    ...clean,
    completedRounds: nextCompletedRounds,
    completedStitchesInRound: nextInRound,
    workCursor: { roundNumber: clean.currentRound, completedStitchesInRound: nextInRound },
    updatedAt: new Date().toISOString(),
  };
}

export interface FollowAlongMetrics {
  completedStitchesTotal: number;
  totalStitches: number;
  percentComplete: number;
  completedRoundsCount: number;
  totalRounds: number;
  estimatedRemainingMinutes: number;
  isFinished: boolean;
  /** 1-based round currently displayed (viewCursor if inspecting, otherwise workCursor) */
  displayRound: number;
  /** True when viewCursor points to a different round/stitch than workCursor */
  isInspecting: boolean;
  currentRoundStitchCount: number;
  activeStitchGuide: FollowAlongStitchGuide | null;
  activeGroup: FollowAlongStitchGroup | null;
  groupsInDisplayRound: FollowAlongStitchGroup[];
  pendingRequiredAlerts: FollowAlongStructuralAlert[];
  compatibility: FollowAlongCompatibilityReport;
  viewportFocus: FollowAlongViewportFocus;
}

/**
 * Compute aggregate work-progress metrics, repeat-group context, checkpoint gate status,
 * compatibility report, and exact 3D viewport focus (respecting viewCursor when inspecting).
 */
export function computeFollowAlongMetrics(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  notation: NotationStandard,
): FollowAlongMetrics {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const completedSet = new Set(clean.completedRounds);

  let completedStitchesTotal = 0;
  for (const rd of pattern.rounds) {
    if (completedSet.has(rd.roundNumber)) {
      completedStitchesTotal += rd.stitches.length;
    } else if (rd.roundNumber === clean.currentRound) {
      completedStitchesTotal += Math.min(clean.completedStitchesInRound, rd.stitches.length);
    }
  }

  const totalStitches = Math.max(1, pattern.totalStitches);
  const percentComplete = Math.min(100, Math.round((completedStitchesTotal / totalStitches) * 100));
  const isFinished =
    completedSet.size >= pattern.rounds.length && completedStitchesTotal >= pattern.totalStitches;
  const remainingRatio = Math.max(0, 1 - completedStitchesTotal / totalStitches);
  const estimatedRemainingMinutes = isFinished
    ? 0
    : Math.max(1, Math.round(pattern.estimatedMinutes * remainingRatio));

  const isInspecting = isInspectingDifferentPosition(clean, pattern);
  const displayRound = clean.viewCursor?.roundNumber ?? clean.currentRound;

  const guides = buildRoundStitchGuides(pattern, displayRound, notation);
  const groupsInDisplayRound = buildRoundStitchGroups(pattern, displayRound, notation);

  let activeIdx: number;
  if (isInspecting && clean.viewCursor) {
    activeIdx = Math.min(
      Math.max(0, clean.viewCursor.stitchIndex ?? 0),
      Math.max(0, guides.length - 1),
    );
  } else {
    activeIdx =
      clean.completedStitchesInRound < guides.length
        ? clean.completedStitchesInRound
        : Math.max(0, guides.length - 1);
  }

  const activeStitchGuide =
    guides.length > 0 && (!isFinished || isInspecting) ? guides[activeIdx] ?? null : null;

  const activeGroup =
    groupsInDisplayRound.find(
      (g) => activeIdx >= g.startStitchIndex && activeIdx <= g.endStitchIndex,
    ) ?? null;

  const completedInDisplayRound =
    displayRound === clean.currentRound
      ? clean.completedStitchesInRound
      : completedSet.has(displayRound)
        ? guides.length
        : 0;

  const viewportFocus: FollowAlongViewportFocus = {
    activeStitchId: activeStitchGuide ? activeStitchGuide.stitchId : null,
    parentStitchIds: activeStitchGuide ? activeStitchGuide.parentIds : [],
    completedCountInActiveRound: completedInDisplayRound,
  };

  const pendingRequiredAlerts = getPendingRequiredAlerts(clean, pattern, clean.currentRound);
  const compatibility = evaluateFollowAlongCompatibility(clean, pattern);

  return {
    completedStitchesTotal,
    totalStitches: pattern.totalStitches,
    percentComplete,
    completedRoundsCount: completedSet.size,
    totalRounds: pattern.rounds.length,
    estimatedRemainingMinutes,
    isFinished,
    displayRound,
    isInspecting,
    currentRoundStitchCount: guides.length,
    activeStitchGuide,
    activeGroup,
    groupsInDisplayRound,
    pendingRequiredAlerts,
    compatibility,
    viewportFocus,
  };
}
