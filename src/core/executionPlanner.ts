/**
 * M3.4 AutoKnit-Inspired Continuous Execution Planning & Yarn-Path Tracing Engine.
 *
 * Decouples geometric/topological branch extraction from real hand-crochet execution order:
 *   Stage 1: Branch-level & loop-level dependency DAG analysis
 *   Stage 2: Zero-interleaving continuous branch-segment scheduling solver
 *   Stage 3: Multi-objective yarn continuity & held-live-loop minimization
 *   Stage 4: Explicit yarn carrier lifecycle planning (fasten-off, hold live loops, re-attach, independent start, merge-join)
 *   Stage 5: Formal invariant verification & counterfactual baseline comparison (vs naive isoValue Kahn order)
 */

import type {
  BranchAttachment,
  CrochetExecutionPlan,
  CrochetRound,
  ExecutionEntryAction,
  ExecutionExitAction,
  ExecutionPlanMetrics,
  ExecutionSegment,
  ExecutionTransition,
  ExecutionTransitionKind,
  TopologyEvent,
} from './types';

export interface PlannableLoopNode {
  id: number;
  branchId: number;
  isoValue: number;
  perimeterNorm: number;
  centroid: { x: number; y: number; z: number };
  parentLoopIds: number[];
  childLoopIds: number[];
}

export interface PlannableBranchInput {
  id: number;
  label: string;
  parentBranchIds: number[];
  childBranchIds: number[];
  loops: PlannableLoopNode[];
}

export interface BranchScheduleResult {
  /** Exact ordered branch IDs for unbroken, zero-interleaving execution */
  orderedBranchIds: number[];
  /** Exact ordered loop IDs matching orderedBranchIds (every parent loop strictly precedes every child loop) */
  orderedLoopIds: number[];
  /** Counterfactual switch & interleaving counts under naive isoValue-sorted Kahn order */
  baselineIsoValueSwitches: number;
  baselineInterleavedBranches: number;
}

/**
 * Compute counterfactual switch count & interleaved branch count under the legacy
 * naive isoValue-sorted Kahn queue, so execution quality gains are quantitatively measurable.
 */
export function computeNaiveIsoValueBaseline(allLoops: PlannableLoopNode[]): {
  switches: number;
  interleavedBranches: number;
} {
  if (allLoops.length === 0) return { switches: 0, interleavedBranches: 0 };

  const loopById = new Map<number, PlannableLoopNode>();
  const inDegree = new Map<number, number>();
  const ready: PlannableLoopNode[] = [];

  for (const lp of allLoops) {
    loopById.set(lp.id, lp);
    const deg = lp.parentLoopIds.length;
    inDegree.set(lp.id, deg);
    if (deg === 0) ready.push(lp);
  }

  const ordered: PlannableLoopNode[] = [];
  while (ready.length > 0) {
    ready.sort(
      (a, b) =>
        a.isoValue - b.isoValue || a.branchId - b.branchId || a.centroid.x - b.centroid.x || a.id - b.id,
    );
    const curr = ready.shift()!;
    ordered.push(curr);
    for (const cid of curr.childLoopIds) {
      const nextDeg = (inDegree.get(cid) ?? 1) - 1;
      inDegree.set(cid, nextDeg);
      if (nextDeg === 0) {
        const cl = loopById.get(cid);
        if (cl) ready.push(cl);
      }
    }
  }

  let switches = 0;
  const branchRunCount = new Map<number, number>();
  let prevBranch: number | null = null;
  for (const lp of ordered) {
    if (prevBranch !== lp.branchId) {
      if (prevBranch !== null) switches += 1;
      branchRunCount.set(lp.branchId, (branchRunCount.get(lp.branchId) ?? 0) + 1);
      prevBranch = lp.branchId;
    }
  }

  let interleavedBranches = 0;
  for (const runs of branchRunCount.values()) {
    if (runs > 1) interleavedBranches += 1;
  }

  return { switches, interleavedBranches };
}

/**
 * Stage 1–3: Plan an unbroken, DAG-valid branch & loop execution order that:
 *  1. Strictly respects every topological dependency (parent before child)
 *  2. Guarantees zero mid-branch interleaving (every branch runs as one continuous segment)
 *  3. Minimizes yarn cuts by continuing active yarn into direct split children & immediate merges
 *  4. Minimizes held live stitches on stitch markers by scheduling smaller merge-parent arms first
 *     so the largest / main-trunk arm flows directly into the merge round with 0 extra cut
 */
export function planBranchExecutionSchedule(
  branches: PlannableBranchInput[],
  heightCm: number,
  stitchWidthCm: number,
): BranchScheduleResult {
  const nonEmptyBranches = branches.filter((b) => b.loops.length > 0);
  const allLoops = nonEmptyBranches.flatMap((b) => b.loops);
  const baseline = computeNaiveIsoValueBaseline(allLoops);

  if (nonEmptyBranches.length === 0) {
    return {
      orderedBranchIds: [],
      orderedLoopIds: [],
      baselineIsoValueSwitches: 0,
      baselineInterleavedBranches: 0,
    };
  }

  if (nonEmptyBranches.length === 1) {
    const only = nonEmptyBranches[0];
    return {
      orderedBranchIds: [only.id],
      orderedLoopIds: only.loops.map((l) => l.id),
      baselineIsoValueSwitches: baseline.switches,
      baselineInterleavedBranches: baseline.interleavedBranches,
    };
  }

  const branchById = new Map<number, PlannableBranchInput>();
  for (const b of nonEmptyBranches) branchById.set(b.id, b);

  // Filter parent/child references strictly to present non-empty branches
  const parentsOf = new Map<number, number[]>();
  const childrenOf = new Map<number, number[]>();
  const endStitchesEst = new Map<number, number>();
  const meanXOf = new Map<number, number>();
  const startIsoOf = new Map<number, number>();

  for (const b of nonEmptyBranches) {
    parentsOf.set(
      b.id,
      b.parentBranchIds.filter((pid) => branchById.has(pid)),
    );
    childrenOf.set(
      b.id,
      b.childBranchIds.filter((cid) => branchById.has(cid)),
    );
    const lastLoop = b.loops[b.loops.length - 1];
    const estEnd = Math.max(6, Math.round((lastLoop.perimeterNorm * heightCm) / Math.max(0.1, stitchWidthCm)));
    endStitchesEst.set(b.id, estEnd);
    const avgX = b.loops.reduce((s, l) => s + l.centroid.x, 0) / b.loops.length;
    meanXOf.set(b.id, avgX);
    startIsoOf.set(b.id, b.loops[0].isoValue);
  }

  // Memoized structural metrics on the branch DAG
  const subtreeRoundsMemo = new Map<number, number>();
  const computeSubtreeRounds = (bid: number, visiting = new Set<number>()): number => {
    if (subtreeRoundsMemo.has(bid)) return subtreeRoundsMemo.get(bid)!;
    if (visiting.has(bid)) return 0;
    visiting.add(bid);
    const br = branchById.get(bid);
    if (!br) return 0;
    let total = br.loops.length;
    for (const cid of childrenOf.get(bid) ?? []) {
      total += computeSubtreeRounds(cid, visiting);
    }
    visiting.delete(bid);
    subtreeRoundsMemo.set(bid, total);
    return total;
  };
  for (const b of nonEmptyBranches) computeSubtreeRounds(b.id);

  const isMergeBranch = (bid: number) => (parentsOf.get(bid)?.length ?? 0) > 1;
  const mergeTargetOf = (bid: number): number | null => {
    for (const cid of childrenOf.get(bid) ?? []) {
      if (isMergeBranch(cid)) return cid;
    }
    return null;
  };
  const isTerminalBranch = (bid: number) => (childrenOf.get(bid)?.length ?? 0) === 0;

  // Initialize branch-level Kahn readiness
  const inDegree = new Map<number, number>();
  const ready = new Set<number>();
  for (const b of nonEmptyBranches) {
    const deg = parentsOf.get(b.id)?.length ?? 0;
    inDegree.set(b.id, deg);
    if (deg === 0) ready.add(b.id);
  }

  const completed = new Set<number>();
  const completedOrderIndex = new Map<number, number>();
  const orderedBranchIds: number[] = [];
  let activeBranchId: number | null = null;

  const pickSmallestHoldFirst = (a: number, b: number): number => {
    const endDiff = (endStitchesEst.get(a) ?? 0) - (endStitchesEst.get(b) ?? 0);
    if (endDiff !== 0) return endDiff;
    const subDiff = (subtreeRoundsMemo.get(a) ?? 0) - (subtreeRoundsMemo.get(b) ?? 0);
    if (subDiff !== 0) return subDiff;
    const xDiff = (meanXOf.get(a) ?? 0) - (meanXOf.get(b) ?? 0);
    if (Math.abs(xDiff) > 1e-4) return xDiff;
    return a - b;
  };

  while (orderedBranchIds.length < nonEmptyBranches.length) {
    const readyList = Array.from(ready);
    let chosen: number | null = null;

    if (readyList.length === 0) {
      // Defensive fallback (unreachable on valid acyclic Reeb DAG)
      const remaining = nonEmptyBranches
        .filter((b) => !completed.has(b.id))
        .sort((a, b) => (startIsoOf.get(a.id) ?? 0) - (startIsoOf.get(b.id) ?? 0) || a.id - b.id);
      chosen = remaining[0]?.id ?? null;
    } else if (readyList.length === 1) {
      chosen = readyList[0];
    } else {
      // Tier 1: Immediate merge continuation from activeBranchId (0 yarn cut + immediately consumes held loops!)
      const activeMergeContinuations = readyList.filter(
        (cid) =>
          isMergeBranch(cid) &&
          activeBranchId !== null &&
          (parentsOf.get(cid)?.includes(activeBranchId) ?? false),
      );
      if (activeMergeContinuations.length > 0) {
        activeMergeContinuations.sort((a, b) => a - b);
        chosen = activeMergeContinuations[0];
      }

      // Tier 2: Any ready merge node (closes held open live branches immediately)
      if (chosen === null) {
        const anyReadyMerges = readyList.filter((cid) => isMergeBranch(cid));
        if (anyReadyMerges.length > 0) {
          anyReadyMerges.sort(
            (a, b) =>
              (parentsOf.get(b)?.length ?? 0) - (parentsOf.get(a)?.length ?? 0) || a - b,
          );
          chosen = anyReadyMerges[0];
        }
      }

      // Tier 3: Direct child of activeBranchId (0 yarn cut continuous flow!)
      if (chosen === null && activeBranchId !== null) {
        const directChildren = readyList.filter((cid) =>
          parentsOf.get(cid)?.includes(activeBranchId!),
        );
        if (directChildren.length > 0) {
          // If siblings converge into a merge, pick the SMALLEST end-stitch branch FIRST so we hold fewer loops
          // and finish the largest main-trunk branch LAST (flowing directly into the merge with 0 cut!).
          const mergeFeeders = directChildren.filter((cid) => mergeTargetOf(cid) !== null);
          const terminals = directChildren.filter((cid) => isTerminalBranch(cid));

          if (mergeFeeders.length > 0 && mergeFeeders.length === directChildren.length) {
            mergeFeeders.sort(pickSmallestHoldFirst);
            chosen = mergeFeeders[0];
          } else if (terminals.length > 0 && terminals.length < directChildren.length) {
            // Close off a smaller terminal dead-end branch first (0 held loops) before deeper subtree
            terminals.sort(pickSmallestHoldFirst);
            chosen = terminals[0];
          } else {
            // Symmetric terminal siblings (e.g. Bunny ears) or general children: deterministic compact order
            directChildren.sort((a, b) => {
              const subDiff = (subtreeRoundsMemo.get(a) ?? 0) - (subtreeRoundsMemo.get(b) ?? 0);
              if (subDiff !== 0) return subDiff;
              const xDiff = (meanXOf.get(a) ?? 0) - (meanXOf.get(b) ?? 0);
              if (Math.abs(xDiff) > 1e-4) return xDiff;
              return a - b;
            });
            chosen = directChildren[0];
          }
        }
      }

      // Tier 4: Remaining prerequisite of an already-started merge (minimizes concurrent open branches & held loops!)
      if (chosen === null) {
        const urgentMergeFeeders = readyList.filter((cid) => {
          const mt = mergeTargetOf(cid);
          if (mt === null) return false;
          const mParents = parentsOf.get(mt) ?? [];
          return mParents.some((p) => completed.has(p));
        });
        if (urgentMergeFeeders.length > 0) {
          // Among remaining prerequisites for the merge, finish smaller-hold ones before the last largest arm
          urgentMergeFeeders.sort(pickSmallestHoldFirst);
          chosen = urgentMergeFeeders[0];
        }
      }

      // Tier 5: Sibling of the most recently completed split parent (depth-first locality)
      if (chosen === null) {
        const splitSiblings = readyList.filter((cid) => (parentsOf.get(cid)?.length ?? 0) > 0);
        if (splitSiblings.length > 0) {
          splitSiblings.sort((a, b) => {
            const pA = Math.max(...(parentsOf.get(a) ?? [-1]).map((p) => completedOrderIndex.get(p) ?? -1));
            const pB = Math.max(...(parentsOf.get(b) ?? [-1]).map((p) => completedOrderIndex.get(p) ?? -1));
            if (pB !== pA) return pB - pA; // LIFO: finish the most recent split first
            return pickSmallestHoldFirst(a, b);
          });
          chosen = splitSiblings[0];
        }
      }

      // Tier 6: Independent root branches (e.g. Standing Bear two legs)
      if (chosen === null) {
        readyList.sort((a, b) => {
          // If both feed a merge, start with smaller end-stitch leg so fewer loops are held during Leg 2
          const mA = mergeTargetOf(a) !== null ? 1 : 0;
          const mB = mergeTargetOf(b) !== null ? 1 : 0;
          if (mA !== mB) return mB - mA;
          const isoDiff = (startIsoOf.get(a) ?? 0) - (startIsoOf.get(b) ?? 0);
          if (Math.abs(isoDiff) > 0.08) return isoDiff;
          return pickSmallestHoldFirst(a, b);
        });
        chosen = readyList[0];
      }
    }

    if (chosen === null) break;

    ready.delete(chosen);
    completed.add(chosen);
    completedOrderIndex.set(chosen, orderedBranchIds.length);
    orderedBranchIds.push(chosen);
    activeBranchId = chosen;

    for (const cid of childrenOf.get(chosen) ?? []) {
      const nextDeg = (inDegree.get(cid) ?? 1) - 1;
      inDegree.set(cid, nextDeg);
      if (nextDeg === 0 && !completed.has(cid)) {
        ready.add(cid);
      }
    }
  }

  // Expand ordered branches into exact round-level loop sequence (strictly contiguous per branch)
  const orderedLoopIds: number[] = [];
  for (const bid of orderedBranchIds) {
    const br = branchById.get(bid);
    if (!br) continue;
    for (const lp of br.loops) {
      orderedLoopIds.push(lp.id);
    }
  }

  return {
    orderedBranchIds,
    orderedLoopIds,
    baselineIsoValueSwitches: baseline.switches,
    baselineInterleavedBranches: baseline.interleavedBranches,
  };
}

/**
 * Stage 4 & 5: Build the complete, verified `CrochetExecutionPlan` (segments, explicit yarn transitions,
 * hold-loop counts, re-attach anchors, and quantitative metrics) from compiled rounds & topology events.
 *
 * Works uniformly for BOTH multi-branch Reeb meshes AND single-branch parametric/preset models.
 */
export function buildCrochetExecutionPlan(
  rounds: CrochetRound[],
  events: TopologyEvent[],
  baselineMetrics?: { baselineIsoValueSwitches: number; baselineInterleavedBranches: number },
): CrochetExecutionPlan {
  if (rounds.length === 0) {
    return {
      schemaVersion: 'HookFlow-ExecPlan-v1',
      orderedBranchIds: [],
      segments: [],
      transitions: [],
      metrics: {
        segmentCount: 0,
        branchSwitchCount: 0,
        yarnCutCount: 0,
        reattachCount: 0,
        independentStartCount: 0,
        totalYarnStrands: 0,
        maxWorkingStrands: 0,
        maxConcurrentOpenBranches: 0,
        maxHeldLiveLoops: 0,
        meanContinuousSegmentRounds: 0,
        interleavedBranchCount: 0,
        baselineIsoValueSwitches: 0,
        baselineInterleavedBranches: 0,
        valid: true,
        errors: [],
      },
    };
  }

  // Group contiguous rounds into execution segments by branchId
  const rawRuns: Array<{
    branchId: number;
    branchLabel: string;
    rounds: CrochetRound[];
  }> = [];

  for (const rd of rounds) {
    const bid = rd.branchId ?? 0;
    const lbl = rd.branchLabel ?? (bid === 0 ? '主干 B0' : `分支 B${bid}`);
    const last = rawRuns[rawRuns.length - 1];
    if (last && last.branchId === bid) {
      last.rounds.push(rd);
    } else {
      rawRuns.push({ branchId: bid, branchLabel: lbl, rounds: [rd] });
    }
  }

  // Index stitch -> roundNumber & branchId to derive exact prerequisite branches per segment
  const stitchMeta = new Map<number, { roundNumber: number; branchId: number }>();
  for (const rd of rounds) {
    const bid = rd.branchId ?? 0;
    for (const st of rd.stitches) {
      stitchMeta.set(st.id, { roundNumber: rd.roundNumber, branchId: bid });
    }
  }

  // Index split attachment info per childBranchId
  const splitAttachmentByChild = new Map<number, BranchAttachment>();
  for (const ev of events) {
    if (ev.kind === 'split' && ev.attachments) {
      for (const att of ev.attachments) {
        if (!splitAttachmentByChild.has(att.childBranchId)) {
          splitAttachmentByChild.set(att.childBranchId, att);
        }
      }
    }
  }

  // Index which branches feed into any later segment (merge or split)
  const prerequisiteMap = new Map<number, number[]>();
  const childrenConsumedByLaterSeg = new Map<number, Set<number>>();
  for (let i = 0; i < rawRuns.length; i++) {
    const run = rawRuns[i];
    const firstRound = run.rounds[0];
    const prereqs = new Set<number>();
    for (const st of firstRound.stitches) {
      for (const pid of st.parentIds) {
        const pm = stitchMeta.get(pid);
        if (pm && pm.branchId !== run.branchId) {
          prereqs.add(pm.branchId);
        }
      }
    }
    const prereqArr = Array.from(prereqs);
    prerequisiteMap.set(i, prereqArr);
    for (const pb of prereqArr) {
      if (!childrenConsumedByLaterSeg.has(pb)) childrenConsumedByLaterSeg.set(pb, new Set());
      childrenConsumedByLaterSeg.get(pb)!.add(run.branchId);
    }
  }

  // Check if a branch feeds into a merge segment later
  const mergeTargetSegByParentBranch = new Map<number, number>();
  for (let i = 0; i < rawRuns.length; i++) {
    const prereqs = prerequisiteMap.get(i) ?? [];
    if (prereqs.length > 1) {
      for (const pb of prereqs) {
        mergeTargetSegByParentBranch.set(pb, i);
      }
    }
  }

  // Build segments & explicit yarn transitions
  const segments: ExecutionSegment[] = [];
  const transitions: ExecutionTransition[] = [];

  let currentYarnStrandId = 1;
  let yarnCutCount = 0;
  let reattachCount = 0;
  let independentStartCount = 0;

  // Simulate open live loops across segments to compute exact maxHeldLiveLoops & maxConcurrentOpenBranches
  const heldLiveByBranch = new Map<number, number>();
  const openBranchesWaitingChildren = new Map<number, Set<number>>();
  let maxHeldLiveLoops = 0;
  let maxConcurrentOpenBranches = 1;

  for (let i = 0; i < rawRuns.length; i++) {
    const run = rawRuns[i];
    const firstRd = run.rounds[0];
    const lastRd = run.rounds[run.rounds.length - 1];
    const prereqs = prerequisiteMap.get(i) ?? [];
    const totalSegStitches = run.rounds.reduce((s, r) => s + r.stitchCount, 0);
    const prevRun = i > 0 ? rawRuns[i - 1] : null;
    const nextRun = i + 1 < rawRuns.length ? rawRuns[i + 1] : null;
    const nextPrereqs = nextRun ? prerequisiteMap.get(i + 1) ?? [] : [];

    // Determine entryAction
    let entryAction: ExecutionEntryAction;
    let reattachParentRound: number | undefined;
    let reattachParentBranchId: number | undefined;
    let reattachParentStitchIndex: number | undefined;

    if (i === 0) {
      entryAction = firstRd.foundationMode === 'open_chain' ? 'start_open_chain' : 'start_magic_ring';
    } else if (prereqs.length === 0) {
      entryAction = 'start_independent_branch';
      independentStartCount += 1;
    } else if (prereqs.length > 1) {
      entryAction = 'merge_join_continue';
    } else {
      const parentBid = prereqs[0];
      if (prevRun && prevRun.branchId === parentBid) {
        entryAction = 'continue_split_branch';
      } else {
        entryAction = 'reattach_split_branch';
        reattachCount += 1;
        const att = splitAttachmentByChild.get(run.branchId);
        reattachParentBranchId = parentBid;
        if (att) {
          reattachParentRound = att.parentRoundNumber;
          reattachParentStitchIndex = att.parentStitchIndices[0] ?? 1;
        }
      }
    }

    // Consume held loops / waiting children when this segment starts
    for (const pb of prereqs) {
      heldLiveByBranch.delete(pb);
      const waiting = openBranchesWaitingChildren.get(pb);
      if (waiting) {
        waiting.delete(run.branchId);
        if (waiting.size === 0) openBranchesWaitingChildren.delete(pb);
      }
    }

    // Determine exitAction
    let exitAction: ExecutionExitAction;
    let heldLiveLoopsCount: number | undefined;
    const feedsMergeIdx = mergeTargetSegByParentBranch.get(run.branchId);
    const laterChildren = childrenConsumedByLaterSeg.get(run.branchId);

    if (!nextRun) {
      exitAction = 'finish_work';
    } else if (nextPrereqs.length === 1 && nextPrereqs[0] === run.branchId) {
      exitAction = 'continue_to_child';
    } else if (nextPrereqs.length > 1 && nextPrereqs.includes(run.branchId)) {
      exitAction = 'continue_to_merge';
    } else if (feedsMergeIdx !== undefined && feedsMergeIdx > i) {
      exitAction = 'fasten_off_hold_loops';
      heldLiveLoopsCount = lastRd.stitchCount;
    } else if (laterChildren && laterChildren.size > 0) {
      exitAction = 'fasten_off_hold_loops';
      heldLiveLoopsCount = lastRd.stitchCount;
    } else {
      exitAction = 'fasten_off_terminal';
    }

    // Create explicit transition from previous segment -> this segment
    if (i > 0 && prevRun) {
      const prevSeg = segments[i - 1];
      const prevLastRd = prevRun.rounds[prevRun.rounds.length - 1];
      const fromExit = prevSeg.exitAction;

      let kind: ExecutionTransitionKind;
      let requiresYarnCut = false;
      let holdsLiveLoops = false;
      let transHeldCount = 0;
      let requiresReattach = false;
      let instructionCn = '';
      let instructionUs = '';

      if (entryAction === 'continue_split_branch') {
        kind = 'continue_split';
        instructionCn = `主线不断线：R${prevLastRd.roundNumber} 完成后直接承接 ${run.branchLabel}（R${firstRd.roundNumber} 起）。`;
        instructionUs = `Keep active yarn attached: after R${prevLastRd.roundNumber}, continue directly into ${run.branchLabel} (R${firstRd.roundNumber}).`;
      } else if (entryAction === 'merge_join_continue') {
        kind = 'merge_join_continue';
        const mergedOtherNames = prereqs
          .filter((pb) => pb !== prevRun.branchId)
          .map((pb) => {
            const found = segments.find((s) => s.branchId === pb);
            return found ? `${found.branchLabel}（暂存 ${found.heldLiveLoopsCount ?? 0} 针）` : `B${pb}`;
          });
        instructionCn = `不断线直接合流：R${prevLastRd.roundNumber} 完成后保持主线在钩上，贴合并挑钩 ${mergedOtherNames.join('、')} 进入 ${run.branchLabel}（R${firstRd.roundNumber}）。`;
        instructionUs = `Join without cutting yarn: after R${prevLastRd.roundNumber}, keep hook live and join held branch(es) into ${run.branchLabel} (R${firstRd.roundNumber}).`;
      } else if (entryAction === 'start_independent_branch') {
        kind = 'hold_loops_and_start_independent';
        requiresYarnCut = true;
        holdsLiveLoops = fromExit === 'fasten_off_hold_loops';
        transHeldCount = prevSeg.heldLiveLoopsCount ?? 0;
        yarnCutCount += 1;
        currentYarnStrandId += 1;
        instructionCn = holdsLiveLoops
          ? `${prevRun.branchLabel} 钩至 R${prevLastRd.roundNumber} 后用记号扣暂存 ${transHeldCount} 枚活线圈并断线，再另起新线钩织 ${run.branchLabel}（R${firstRd.roundNumber} 起）。`
          : `${prevRun.branchLabel} 钩至 R${prevLastRd.roundNumber} 后收口断线，再另起新线钩织 ${run.branchLabel}（R${firstRd.roundNumber} 起）。`;
        instructionUs = holdsLiveLoops
          ? `After R${prevLastRd.roundNumber}, place ${transHeldCount} live loops of ${prevRun.branchLabel} on a stitch holder and cut yarn; start ${run.branchLabel} (R${firstRd.roundNumber}) with a new strand.`
          : `Fasten off ${prevRun.branchLabel} after R${prevLastRd.roundNumber}; start ${run.branchLabel} (R${firstRd.roundNumber}) with a new strand.`;
      } else {
        // reattach_split_branch
        requiresYarnCut = true;
        requiresReattach = true;
        holdsLiveLoops = fromExit === 'fasten_off_hold_loops';
        transHeldCount = prevSeg.heldLiveLoopsCount ?? 0;
        yarnCutCount += 1;
        currentYarnStrandId += 1;
        kind = holdsLiveLoops ? 'hold_loops_and_reattach' : 'fasten_off_and_reattach';
        const anchorLocCn =
          reattachParentRound !== undefined
            ? `R${reattachParentRound} 第 ${reattachParentStitchIndex ?? 1} 针处`
            : '分叉父圈对应针位处';
        const anchorLocUs =
          reattachParentRound !== undefined
            ? `R${reattachParentRound} st #${reattachParentStitchIndex ?? 1}`
            : 'the split parent junction';
        instructionCn = holdsLiveLoops
          ? `${prevRun.branchLabel} 钩至 R${prevLastRd.roundNumber} 后用记号扣暂存 ${transHeldCount} 枚活线圈并断线；随后于 ${anchorLocCn} 重新接线钩织 ${run.branchLabel}（R${firstRd.roundNumber} 起）。`
          : `${prevRun.branchLabel} 钩至 R${prevLastRd.roundNumber} 后收口断线藏线；随后于 ${anchorLocCn} 重新接线钩织 ${run.branchLabel}（R${firstRd.roundNumber} 起）。`;
        instructionUs = holdsLiveLoops
          ? `Place ${transHeldCount} live loops of ${prevRun.branchLabel} on a holder and cut yarn after R${prevLastRd.roundNumber}; re-attach yarn at ${anchorLocUs} to work ${run.branchLabel} (R${firstRd.roundNumber}).`
          : `Fasten off ${prevRun.branchLabel} after R${prevLastRd.roundNumber}; re-attach yarn at ${anchorLocUs} to work ${run.branchLabel} (R${firstRd.roundNumber}).`;
      }

      transitions.push({
        id: `exec-trans:${i - 1}->${i}:B${prevRun.branchId}->B${run.branchId}:R${firstRd.roundNumber}`,
        kind,
        fromSegmentIndex: i - 1,
        toSegmentIndex: i,
        fromBranchId: prevRun.branchId,
        toBranchId: run.branchId,
        fromBranchLabel: prevRun.branchLabel,
        toBranchLabel: run.branchLabel,
        afterRound: prevLastRd.roundNumber,
        beforeRound: firstRd.roundNumber,
        requiresYarnCut,
        holdsLiveLoops,
        heldLiveLoopsCount: transHeldCount,
        requiresReattach,
        reattachParentRound,
        reattachParentStitchIndex,
        instructionCn,
        instructionUs,
      });
    }

    const summary =
      rawRuns.length === 1
        ? `${run.branchLabel}：R${firstRd.roundNumber}–R${lastRd.roundNumber}（连续一体 ${run.rounds.length} 圈，${totalSegStitches} 针，全程不断线）`
        : `第 ${i + 1} 段 · ${run.branchLabel}：R${firstRd.roundNumber}–R${lastRd.roundNumber}（${run.rounds.length} 圈，${totalSegStitches} 针，线束 #${currentYarnStrandId}）`;

    segments.push({
      segmentIndex: i,
      branchId: run.branchId,
      branchLabel: run.branchLabel,
      startRound: firstRd.roundNumber,
      endRound: lastRd.roundNumber,
      roundCount: run.rounds.length,
      stitchCount: totalSegStitches,
      yarnStrandId: currentYarnStrandId,
      entryAction,
      exitAction,
      prerequisiteBranchIds: prereqs,
      reattachParentRound,
      reattachParentBranchId,
      reattachParentStitchIndex,
      heldLiveLoopsCount,
      summary,
    });

    // Update open-branch / held-loop high-water marks after finishing this segment
    if (exitAction === 'fasten_off_hold_loops' && heldLiveLoopsCount) {
      heldLiveByBranch.set(run.branchId, heldLiveLoopsCount);
    }
    if (laterChildren && laterChildren.size > 0) {
      const remainingLater = new Set<number>();
      for (const chBid of laterChildren) {
        // Check if chBid hasn't been executed yet
        const executed = segments.some((s) => s.branchId === chBid);
        if (!executed) remainingLater.add(chBid);
      }
      if (remainingLater.size > 0) {
        openBranchesWaitingChildren.set(run.branchId, remainingLater);
      }
    }

    let currentHeldTotal = 0;
    for (const cnt of heldLiveByBranch.values()) currentHeldTotal += cnt;
    if (currentHeldTotal > maxHeldLiveLoops) maxHeldLiveLoops = currentHeldTotal;

    const currentOpenCount = Math.max(1, openBranchesWaitingChildren.size);
    if (currentOpenCount > maxConcurrentOpenBranches) {
      maxConcurrentOpenBranches = currentOpenCount;
    }
  }

  // Formal execution-plan invariant verification
  const errors: string[] = [];
  const seenBranchRuns = new Map<number, number>();
  let coveredRounds = 0;
  for (const seg of segments) {
    seenBranchRuns.set(seg.branchId, (seenBranchRuns.get(seg.branchId) ?? 0) + 1);
    coveredRounds += seg.roundCount;
  }
  if (coveredRounds !== rounds.length) {
    errors.push(`执行段覆盖圈数 (${coveredRounds}) 与总圈数 (${rounds.length}) 不一致`);
  }

  let interleavedBranchCount = 0;
  for (const [bid, runCnt] of seenBranchRuns.entries()) {
    if (runCnt > 1) {
      interleavedBranchCount += 1;
      errors.push(`分支 B${bid} 被拆分成 ${runCnt} 个非连续执行段`);
    }
  }

  // Verify every stitch parent strictly precedes its child in scheduled round order
  for (const rd of rounds) {
    for (const st of rd.stitches) {
      for (const pid of st.parentIds) {
        const pm = stitchMeta.get(pid);
        if (pm && pm.roundNumber >= rd.roundNumber) {
          errors.push(`依赖违例：R${rd.roundNumber} 引用了未先执行的父圈 R${pm.roundNumber}`);
          break;
        }
      }
    }
  }

  const branchSwitchCount = Math.max(0, segments.length - 1);
  const meanContinuousSegmentRounds = Number((rounds.length / Math.max(1, segments.length)).toFixed(1));

  const metrics: ExecutionPlanMetrics = {
    segmentCount: segments.length,
    branchSwitchCount,
    yarnCutCount,
    reattachCount,
    independentStartCount,
    totalYarnStrands: currentYarnStrandId,
    maxWorkingStrands: 1,
    maxConcurrentOpenBranches,
    maxHeldLiveLoops,
    meanContinuousSegmentRounds,
    interleavedBranchCount,
    baselineIsoValueSwitches: baselineMetrics?.baselineIsoValueSwitches ?? branchSwitchCount,
    baselineInterleavedBranches: baselineMetrics?.baselineInterleavedBranches ?? 0,
    valid: errors.length === 0,
    errors,
  };

  return {
    schemaVersion: 'HookFlow-ExecPlan-v1',
    orderedBranchIds: segments.map((s) => s.branchId),
    segments,
    transitions,
    metrics,
  };
}
