import type {
  CrochetPatternResult,
  CrochetRound,
  FollowAlongProgress,
  FollowAlongStitchGuide,
  FollowAlongStructuralAlert,
  FollowAlongViewportFocus,
  NotationStandard,
  StitchAnchor,
  StitchHeightOp,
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

/**
 * Create a clean initial follow-along progress starting at Round 1, stitch 0.
 */
export function createInitialFollowAlongProgress(): FollowAlongProgress {
  return {
    currentRound: 1,
    completedStitchesInRound: 0,
    completedRounds: [],
    acknowledgedEvents: [],
  };
}

/**
 * Clamp and validate persisted progress against the currently compiled pattern.
 * Safe against round-count or stitch-count changes after gauge/height edits.
 */
export function sanitizeFollowAlongProgress(
  raw: Partial<FollowAlongProgress> | null | undefined,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const totalRounds = Math.max(1, pattern.rounds.length);
  if (!raw || typeof raw !== 'object') {
    return createInitialFollowAlongProgress();
  }

  const rawRound =
    typeof raw.currentRound === 'number' && Number.isFinite(raw.currentRound)
      ? Math.round(raw.currentRound)
      : 1;
  const currentRound = Math.max(1, Math.min(totalRounds, rawRound));
  const roundObj = pattern.rounds[currentRound - 1];
  const maxStitches = roundObj ? roundObj.stitches.length : 0;

  const rawCompletedInRound =
    typeof raw.completedStitchesInRound === 'number' && Number.isFinite(raw.completedStitchesInRound)
      ? Math.round(raw.completedStitchesInRound)
      : 0;
  const completedStitchesInRound = Math.max(0, Math.min(maxStitches, rawCompletedInRound));

  const completedRounds = Array.isArray(raw.completedRounds)
    ? uniqueSortedPositiveInts(raw.completedRounds, totalRounds)
    : [];
  const acknowledgedEvents = Array.isArray(raw.acknowledgedEvents)
    ? uniqueSortedPositiveInts(raw.acknowledgedEvents, totalRounds)
    : [];

  return {
    currentRound,
    completedStitchesInRound,
    completedRounds,
    acknowledgedEvents,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

function heightOpNameCn(op: StitchHeightOp): string {
  if (op === 'slst') return '引拔针';
  if (op === 'hdc') return '中长针';
  if (op === 'dc') return '长针';
  return '短针';
}

function heightOpSymCn(op: StitchHeightOp): string {
  if (op === 'slst') return 'SL';
  if (op === 'hdc') return 'T';
  if (op === 'dc') return 'F';
  return 'X';
}

function heightOpSymUs(op: StitchHeightOp): string {
  if (op === 'slst') return 'sl st';
  if (op === 'hdc') return 'hdc';
  if (op === 'dc') return 'dc';
  return 'sc';
}

function anchorSuffix(anchor: StitchAnchor): string {
  if (anchor === 'BLO') return '(BLO)';
  if (anchor === 'FLO') return '(FLO)';
  return '';
}

function anchorExplainCn(anchor: StitchAnchor): string {
  if (anchor === 'BLO') return '仅挑后半针 (BLO)';
  if (anchor === 'FLO') return '仅挑前半针 (FLO)';
  return '挑完整两股辫子';
}

/**
 * Build exact stitch-by-stitch guided instructions for a round, pairing each stitch with
 * its real parent-stitch coordinates in the previous round, inc-arm role, anchor, and yarn color.
 */
export function buildRoundStitchGuides(
  pattern: CrochetPatternResult,
  roundNumber: number,
  notation: NotationStandard,
): FollowAlongStitchGuide[] {
  const rd: CrochetRound | undefined = pattern.rounds[roundNumber - 1];
  if (!rd) return [];

  // Map every stitch ID in the pattern to (roundNumber, 1-based indexInRound) for exact parent readouts
  const stitchLocMap = new Map<number, { roundNumber: number; posInRound: number }>();
  for (const r of pattern.rounds) {
    for (let i = 0; i < r.stitches.length; i++) {
      stitchLocMap.set(r.stitches[i].id, { roundNumber: r.roundNumber, posInRound: i + 1 });
    }
  }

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

    const prevStitchColor =
      i > 0
        ? stitches[i - 1].color
        : roundNumber > 1
          ? pattern.rounds[roundNumber - 2]?.color ?? rd.color
          : rd.color;
    if (st.hasColorOverride || st.color.toLowerCase() !== prevStitchColor.toLowerCase()) {
      detailParts.push(`换线颜色 ${st.color.toUpperCase()}`);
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
    });
  }

  return guides;
}

/**
 * Extract craft & structural checkpoint alerts that apply before/during `roundNumber`:
 * split/merge branch junctions, yarn color changes, foundation rings, BLO/FLO fold lines,
 * and joined-round turning chains.
 */
export function getRoundStructuralAlerts(
  pattern: CrochetPatternResult,
  roundNumber: number,
): FollowAlongStructuralAlert[] {
  const rd = pattern.rounds[roundNumber - 1];
  if (!rd) return [];

  const alerts: FollowAlongStructuralAlert[] = [];

  // 1. Structural Split / Merge events attached to this round
  const events = pattern.csn.block2_structures.events ?? [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.roundNumber !== roundNumber) continue;
    if (ev.kind === 'split') {
      alerts.push({
        id: `split-r${roundNumber}-${i}`,
        kind: 'split',
        severity: 'important',
        title: `分叉节点（R${roundNumber} 开始前）`,
        detail: ev.actionDetail ?? ev.note,
        requiresAck: true,
      });
    } else if (ev.kind === 'merge') {
      alerts.push({
        id: `merge-r${roundNumber}-${i}`,
        kind: 'merge',
        severity: 'important',
        title: `合流节点（R${roundNumber} 开始前）`,
        detail: ev.actionDetail ?? ev.note,
        requiresAck: true,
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
      });
    } else {
      alerts.push({
        id: 'foundation-magic-ring',
        kind: 'foundation',
        severity: 'info',
        title: `环形起针（MR ${rd.stitchCount} 针）`,
        detail: `打活结环形起针，在圈内钩完 ${rd.stitchCount} 针后拉紧线头闭合中心。`,
        requiresAck: false,
      });
    }
  }

  // 3. Round-level color change alert
  if (roundNumber > 1) {
    const prevRd = pattern.rounds[roundNumber - 2];
    if (prevRd && prevRd.color.toLowerCase() !== rd.color.toLowerCase()) {
      alerts.push({
        id: `color-change-r${roundNumber}`,
        kind: 'color_change',
        severity: 'important',
        title: `本圈换色（${prevRd.color.toUpperCase()} → ${rd.color.toUpperCase()}）`,
        detail: `在上一圈最后一针未完成时换入新色线拉过线圈，可使换色接口更平整。`,
        requiresAck: false,
      });
    }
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
          : '本圈全部仅挑前半针 (FLO)，营造外翻荷叶/帽檐效果。',
      requiresAck: false,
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
    });
  }

  return alerts;
}

/**
 * Advance follow-along progress by +1 stitch, auto-completing the round and advancing to the
 * next round when the last stitch of the current round is checked off.
 */
export function stepNextStitch(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const totalRounds = pattern.rounds.length;
  const rd = pattern.rounds[clean.currentRound - 1];
  if (!rd) return clean;

  const nextCompleted = clean.completedStitchesInRound + 1;
  const nowIso = new Date().toISOString();

  if (nextCompleted >= rd.stitches.length) {
    const completedRounds = uniqueSortedPositiveInts(
      [...clean.completedRounds, clean.currentRound],
      totalRounds,
    );
    if (clean.currentRound < totalRounds) {
      return {
        ...clean,
        currentRound: clean.currentRound + 1,
        completedStitchesInRound: 0,
        completedRounds,
        updatedAt: nowIso,
      };
    }
    // Final stitch of the final round reached
    return {
      ...clean,
      completedStitchesInRound: rd.stitches.length,
      completedRounds,
      updatedAt: nowIso,
    };
  }

  return {
    ...clean,
    completedStitchesInRound: nextCompleted,
    updatedAt: nowIso,
  };
}

/**
 * Step back by -1 stitch, cleanly returning to the previous round's last stitch when at 0.
 */
export function stepPrevStitch(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const nowIso = new Date().toISOString();

  if (clean.completedStitchesInRound > 0) {
    // If stepping back from the finished final round, remove it from completedRounds
    const rd = pattern.rounds[clean.currentRound - 1];
    const completedRounds =
      rd && clean.completedStitchesInRound === rd.stitches.length
        ? clean.completedRounds.filter((r) => r !== clean.currentRound)
        : clean.completedRounds;
    return {
      ...clean,
      completedStitchesInRound: clean.completedStitchesInRound - 1,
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
      completedRounds: clean.completedRounds.filter((r) => r !== prevRound),
      updatedAt: nowIso,
    };
  }

  return clean;
}

/**
 * Mark the entire current round completed and advance to the next round (if any).
 */
export function completeCurrentRound(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  const totalRounds = pattern.rounds.length;
  const rd = pattern.rounds[clean.currentRound - 1];
  if (!rd) return clean;

  const completedRounds = uniqueSortedPositiveInts(
    [...clean.completedRounds, clean.currentRound],
    totalRounds,
  );
  const nowIso = new Date().toISOString();

  if (clean.currentRound < totalRounds) {
    return {
      ...clean,
      currentRound: clean.currentRound + 1,
      completedStitchesInRound: 0,
      completedRounds,
      updatedAt: nowIso,
    };
  }

  return {
    ...clean,
    completedStitchesInRound: rd.stitches.length,
    completedRounds,
    updatedAt: nowIso,
  };
}

/**
 * Jump directly to a specific 1-based round and optional stitch index (default 0).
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

  return {
    ...clean,
    currentRound: clampedRound,
    completedStitchesInRound: clampedSt,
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
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Acknowledge a structural checkpoint (split/merge) on a given round.
 */
export function acknowledgeRoundEvent(
  progress: FollowAlongProgress,
  pattern: CrochetPatternResult,
  roundNumber: number,
): FollowAlongProgress {
  const clean = sanitizeFollowAlongProgress(progress, pattern);
  return {
    ...clean,
    acknowledgedEvents: uniqueSortedPositiveInts(
      [...clean.acknowledgedEvents, roundNumber],
      pattern.rounds.length,
    ),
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
  currentRoundStitchCount: number;
  activeStitchGuide: FollowAlongStitchGuide | null;
  viewportFocus: FollowAlongViewportFocus;
}

/**
 * Compute aggregate progress metrics and the exact 3D viewport focus target
 * (current stitch + parent anchor stitches) for the active round.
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

  const guides = buildRoundStitchGuides(pattern, clean.currentRound, notation);
  const activeIdx =
    clean.completedStitchesInRound < guides.length
      ? clean.completedStitchesInRound
      : guides.length - 1;
  const activeStitchGuide =
    guides.length > 0 && !isFinished ? guides[activeIdx] ?? null : null;

  const viewportFocus: FollowAlongViewportFocus = {
    activeStitchId: activeStitchGuide ? activeStitchGuide.stitchId : null,
    parentStitchIds: activeStitchGuide ? activeStitchGuide.parentIds : [],
    completedCountInActiveRound: clean.completedStitchesInRound,
  };

  return {
    completedStitchesTotal,
    totalStitches: pattern.totalStitches,
    percentComplete,
    completedRoundsCount: completedSet.size,
    totalRounds: pattern.rounds.length,
    estimatedRemainingMinutes,
    isFinished,
    currentRoundStitchCount: guides.length,
    activeStitchGuide,
    viewportFocus,
  };
}
