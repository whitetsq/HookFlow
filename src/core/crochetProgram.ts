import type {
  BranchAttachment,
  CrochetPatternResult,
  CrochetProgram,
  CrochetProgramInstruction,
  CrochetReplayReport,
  CrochetRound,
  CrochetRoundProgram,
  ExecutionTransition,
  FoundationMode,
  ProgramStitchSpec,
  ReplayBridge,
  ReplayLayerResult,
  ReplayLoop,
  StitchAnchor,
  StitchHeightOp,
  StitchKind,
  StitchNode,
  TopologyEvent,
} from './types';

const VALID_HEIGHT_OPS = new Set<StitchHeightOp>(['slst', 'sc', 'hdc', 'dc', 'tr', 'ch']);
const VALID_ANCHORS = new Set<StitchAnchor>(['both', 'BLO', 'FLO', 'FP', 'BP']);
const MIN_BRIDGE_CHAINS = 1;
const MAX_BRIDGE_CHAINS = 12;

export interface ReplayState {
  activeBranchId: number;
  activeYarnColor: string;
  liveLoops: Map<number, ReplayLoop[]>;
  producedLoops: ReplayLoop[];
  loopsByRound: Map<number, ReplayLoop[]>;
  bridges: Map<string, ReplayBridge>;
}

export interface SelfValidityExecutionResult extends ReplayLayerResult {
  state: ReplayState;
  roundsReplayed: number;
  totalStitchesProduced: number;
  totalParentConsumed: number;
  splitChecksPassed: number;
  mergeChecksPassed: number;
  bridgesVerified: number;
  openEndBranches: number;
  openEndStitches: number;
}

function stitchToSpec(st: StitchNode): ProgramStitchSpec {
  return {
    heightOp: st.heightOp,
    anchor: st.anchor ?? 'both',
    color: st.color,
    isColorOverride: Boolean(st.hasColorOverride),
  };
}

function resolveTurningChains(stitches: StitchNode[]): 1 | 2 | 3 {
  let dcCount = 0;
  let hdcCount = 0;
  for (const st of stitches) {
    if (st.heightOp === 'dc') dcCount++;
    else if (st.heightOp === 'hdc') hdcCount++;
  }
  const n = Math.max(1, stitches.length);
  if (dcCount / n >= 0.4) return 3;
  if (hdcCount / n >= 0.4) return 2;
  return 1;
}

/**
 * Compile a CrochetPatternResult into an explicit, self-contained atomic hand-crochet
 * instruction program (`HookFlow-Program-v1`).
 *
 * Includes first-class bridge IDs & producer/consumer roles for split/merge chain bridges,
 * ordered parent stitch mappings, and independent two-arm compound increase specs.
 */
export function compileCrochetProgram(pattern: CrochetPatternResult): CrochetProgram {
  const events = pattern.csn.block2_structures.events ?? [];
  const defaultJoinMode = pattern.csn.block1_metadata.roundJoinMode ?? 'spiral';

  // Index stitch lookup by global loop id for exact merge parent-order emission
  const stitchById = new Map<number, StitchNode>();
  for (const rd of pattern.rounds) {
    for (const st of rd.stitches) {
      stitchById.set(st.id, st);
    }
  }

  // Index split attachments by childBranchId along with explicit bridgeId & creator/consumer role
  const splitByChildBranch = new Map<
    number,
    { event: TopologyEvent; attachment: BranchAttachment; bridgeId: string; isCreator: boolean }
  >();
  for (const ev of events) {
    if (ev.kind === 'split' && ev.attachments && ev.attachments.length > 0) {
      const parentRoundNum = ev.attachments[0].parentRoundNumber;
      const bridgeId = `split-R${parentRoundNum}-B${ev.branchId}`;
      ev.attachments.forEach((att, idx) => {
        if (!splitByChildBranch.has(att.childBranchId)) {
          splitByChildBranch.set(att.childBranchId, {
            event: ev,
            attachment: att,
            bridgeId,
            isCreator: idx === 0,
          });
        }
      });
    }
  }

  // Index merge events by (targetBranchId, roundNumber)
  const mergeByTargetRound = new Map<string, TopologyEvent>();
  for (const ev of events) {
    if (ev.kind === 'merge') {
      mergeByTargetRound.set(`${ev.branchId}:${ev.roundNumber}`, ev);
    }
  }

  // Index explicit M3.4 execution yarn transitions by target roundNumber
  const transitionByBeforeRound = new Map<number, ExecutionTransition>();
  for (const tr of pattern.executionPlan?.transitions ?? []) {
    transitionByBeforeRound.set(tr.beforeRound, tr);
  }

  const startedBranches = new Set<number>();
  const lastRoundByBranch = new Map<number, CrochetRound>();
  const roundPrograms: CrochetRoundProgram[] = [];

  for (const rd of pattern.rounds) {
    const branchId = rd.branchId ?? 0;
    const branchLabel = rd.branchLabel ?? (branchId === 0 ? '主干 B0' : `分支 B${branchId}`);
    const joinMode = rd.joinMode ?? defaultJoinMode;
    const isFirstRoundOfBranch = !startedBranches.has(branchId);
    startedBranches.add(branchId);

    const instructions: CrochetProgramInstruction[] = [];
    const execTransition = transitionByBeforeRound.get(rd.roundNumber);
    if (execTransition) {
      instructions.push({
        op: 'yarn_transition',
        transitionKind: execTransition.kind,
        fromBranchId: execTransition.fromBranchId,
        toBranchId: execTransition.toBranchId,
        requiresYarnCut: execTransition.requiresYarnCut,
        holdsLiveLoops: execTransition.holdsLiveLoops,
        heldLiveLoopsCount: execTransition.heldLiveLoopsCount,
        requiresReattach: execTransition.requiresReattach,
        reattachParentRound: execTransition.reattachParentRound,
        reattachParentStitchIndex: execTransition.reattachParentStitchIndex,
      });
    }
    const isSeedRound =
      rd.prevStitchCount === 0 && rd.stitches.every((s) => s.parentIds.length === 0);

    let consumedParentStitches = 0;
    let producedStitches = 0;

    if (isSeedRound) {
      const foundationMode = rd.foundationMode ?? 'magic_ring';
      const specs = rd.stitches.map(stitchToSpec);
      instructions.push(
        foundationMode === 'open_chain'
          ? { op: 'open_chain_ring', count: specs.length, stitches: specs }
          : { op: 'magic_ring', count: specs.length, stitches: specs },
      );
      producedStitches = specs.length;
    } else {
      if (isFirstRoundOfBranch) {
        const mergeEv = mergeByTargetRound.get(`${branchId}:${rd.roundNumber}`);
        if (mergeEv) {
          const parentBranchIds = [...mergeEv.relatedBranchIds];
          const parentRoundNumbers = parentBranchIds.map(
            (pBid) => lastRoundByBranch.get(pBid)?.roundNumber ?? 0,
          );

          // Reconstruct exact consumed parent stitch order from this round's stitches + operations
          const mergedParentOrder: Array<{ branchId: number; stitchIndex1: number }> = [];
          let sCursor = 0;
          for (const op of rd.operations) {
            if (op === 'inc') {
              const st0 = rd.stitches[sCursor];
              if (st0 && st0.parentIds[0] !== undefined) {
                const pst = stitchById.get(st0.parentIds[0]);
                if (pst) {
                  mergedParentOrder.push({
                    branchId: pst.branchId ?? 0,
                    stitchIndex1: pst.indexInRound + 1,
                  });
                }
              }
              sCursor += 2;
            } else if (op === 'dec') {
              const st0 = rd.stitches[sCursor];
              if (st0) {
                for (const pid of st0.parentIds) {
                  const pst = stitchById.get(pid);
                  if (pst) {
                    mergedParentOrder.push({
                      branchId: pst.branchId ?? 0,
                      stitchIndex1: pst.indexInRound + 1,
                    });
                  }
                }
              }
              sCursor += 1;
            } else {
              const st0 = rd.stitches[sCursor];
              if (st0 && st0.parentIds[0] !== undefined) {
                const pst = stitchById.get(st0.parentIds[0]);
                if (pst) {
                  mergedParentOrder.push({
                    branchId: pst.branchId ?? 0,
                    stitchIndex1: pst.indexInRound + 1,
                  });
                }
              }
              sCursor += 1;
            }
          }

          instructions.push({
            op: 'merge_branches',
            bridgeId: `merge-R${rd.roundNumber}-B${branchId}`,
            parentRoundNumbers,
            parentBranchIds,
            mergedParentOrder: mergedParentOrder.length > 0 ? mergedParentOrder : undefined,
            targetBranchId: branchId,
            targetBranchLabel: branchLabel,
            bridgeChains: mergeEv.bridgeStitches ?? 2,
          });
        } else {
          const splitEntry = splitByChildBranch.get(branchId);
          if (splitEntry) {
            instructions.push({
              op: 'split_branch',
              bridgeId: splitEntry.bridgeId,
              bridgeRole: splitEntry.isCreator ? 'create' : 'consume_back',
              parentRoundNumber: splitEntry.attachment.parentRoundNumber,
              parentBranchId: splitEntry.event.branchId,
              parentStitchIndices: [...splitEntry.attachment.parentStitchIndices],
              childBranchId: branchId,
              childBranchLabel: branchLabel,
              bridgeChains: splitEntry.event.bridgeStitches ?? 2,
            });
          }
        }
      }

      if (joinMode === 'joined') {
        instructions.push({
          op: 'turning_chain',
          chains: resolveTurningChains(rd.stitches),
          joinSlipStitch: true,
        });
      }

      let sCur = 0;
      for (const op of rd.operations) {
        if (op === 'inc') {
          const st0 = rd.stitches[sCur];
          const st1 = rd.stitches[sCur + 1];
          if (st0 && st1) {
            instructions.push({
              op: 'work_inc',
              arms: [stitchToSpec(st0), stitchToSpec(st1)],
              consumes: 1,
              produces: 2,
            });
            consumedParentStitches += 1;
            producedStitches += 2;
          }
          sCur += 2;
        } else if (op === 'dec') {
          const st0 = rd.stitches[sCur];
          if (st0) {
            instructions.push({
              op: 'work_dec',
              stitch: stitchToSpec(st0),
              consumes: 2,
              produces: 1,
            });
            consumedParentStitches += 2;
            producedStitches += 1;
          }
          sCur += 1;
        } else {
          const st0 = rd.stitches[sCur];
          if (st0) {
            instructions.push({
              op: 'work_stitch',
              stitch: stitchToSpec(st0),
              consumes: 1,
              produces: 1,
            });
            consumedParentStitches += 1;
            producedStitches += 1;
          }
          sCur += 1;
        }
      }
    }

    roundPrograms.push({
      roundNumber: rd.roundNumber,
      branchId,
      branchLabel,
      joinMode,
      foundationMode: isSeedRound ? (rd.foundationMode ?? 'magic_ring') : undefined,
      expectedParentStitches: rd.prevStitchCount,
      consumedParentStitches,
      producedStitches,
      instructions,
    });

    lastRoundByBranch.set(branchId, rd);
  }

  return {
    schemaVersion: 'HookFlow-Program-v1',
    rounds: roundPrograms,
  };
}

function validateStitchSpec(
  spec: ProgramStitchSpec,
  roundNumber: number,
  label: string,
  errors: string[],
): void {
  if (!VALID_HEIGHT_OPS.has(spec.heightOp)) {
    errors.push(`R${roundNumber} ${label}: 无效针高类型 "${String(spec.heightOp)}"`);
  }
  if (!VALID_ANCHORS.has(spec.anchor)) {
    errors.push(`R${roundNumber} ${label}: 无效入针位置 "${String(spec.anchor)}"`);
  }
  if (typeof spec.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(spec.color)) {
    errors.push(`R${roundNumber} ${label}: 无效纱线颜色 "${String(spec.color)}"`);
  }
}

function isCyclicForwardOrder(indices1Based: number[], ringSize: number): boolean {
  if (indices1Based.length <= 1 || ringSize <= 2) return true;
  let totalForwardSweep = 0;
  for (let i = 1; i < indices1Based.length; i++) {
    const prev = indices1Based[i - 1];
    const curr = indices1Based[i];
    const step = ((curr - prev) % ringSize + ringSize) % ringSize;
    if (step === 0) return false;
    totalForwardSweep += step;
  }
  if (indices1Based.length >= 3) {
    return totalForwardSweep < ringSize;
  }
  // For exactly 2 indices, reject an obviously reversed adjacent pair like [20, 19] on ringSize >= 4
  const step01 = totalForwardSweep;
  const reverseStep = ringSize - step01;
  if (ringSize >= 4 && step01 > ringSize / 2 && reverseStep <= 2) {
    return false;
  }
  return true;
}

/**
 * LAYER A: Independent Program Self-Validity Verification.
 *
 * Executes ONLY the explicit `CrochetProgram` instructions using real ordered virtual
 * stitches (`ReplayLoop`) and first-class chain bridges (`ReplayBridge`).
 * Does NOT read `pattern`, `csn.block2_structures.loops`, or `loopEdges`.
 */
export function verifyProgramSelfValidity(program: CrochetProgram): SelfValidityExecutionResult {
  const errors: string[] = [];
  const state: ReplayState = {
    activeBranchId: 0,
    activeYarnColor: '',
    liveLoops: new Map<number, ReplayLoop[]>(),
    producedLoops: [],
    loopsByRound: new Map<number, ReplayLoop[]>(),
    bridges: new Map<string, ReplayBridge>(),
  };

  if (!program || program.schemaVersion !== 'HookFlow-Program-v1' || !Array.isArray(program.rounds)) {
    return {
      valid: false,
      errors: ['无效的钩针操作程序结构'],
      state,
      roundsReplayed: 0,
      totalStitchesProduced: 0,
      totalParentConsumed: 0,
      splitChecksPassed: 0,
      mergeChecksPassed: 0,
      bridgesVerified: 0,
      openEndBranches: 0,
      openEndStitches: 0,
    };
  }

  const splitParentClaims = new Map<
    number,
    { branchId: number; slotCount: number; claimedByChild: Map<number, number> }
  >();
  const roundBranchMap = new Map<number, number>();
  const fastenedOffBranches = new Set<number>();
  const heldLiveBranches = new Map<number, number>();
  let prevActiveBranchId: number | null = null;

  let nextVirtualLoopId = 0;
  let totalParentConsumed = 0;
  let splitChecksPassed = 0;
  let mergeChecksPassed = 0;

  for (let idx = 0; idx < program.rounds.length; idx++) {
    const rp = program.rounds[idx];
    const expectedRoundNumber = idx + 1;
    if (rp.roundNumber !== expectedRoundNumber) {
      errors.push(`圈号不连续：期望 R${expectedRoundNumber}，实际为 R${rp.roundNumber}`);
    }

    state.activeBranchId = rp.branchId;

    const transInsts = rp.instructions.filter((i) => i.op === 'yarn_transition');
    const seedInsts = rp.instructions.filter(
      (i) => i.op === 'magic_ring' || i.op === 'open_chain_ring',
    );
    const splitInsts = rp.instructions.filter((i) => i.op === 'split_branch');
    const mergeInsts = rp.instructions.filter((i) => i.op === 'merge_branches');
    const workInsts = rp.instructions.filter(
      (i) => i.op === 'work_stitch' || i.op === 'work_inc' || i.op === 'work_dec',
    );

    if (transInsts.length > 1) {
      errors.push(`R${rp.roundNumber}: 同一圈不能包含多个纱线衔接指令`);
    }
    if (seedInsts.length > 1) {
      errors.push(`R${rp.roundNumber}: 包含多个起针指令`);
    }
    if (
      splitInsts.length > 1 ||
      mergeInsts.length > 1 ||
      (splitInsts.length > 0 && mergeInsts.length > 0)
    ) {
      errors.push(`R${rp.roundNumber}: 同一圈不能同时包含多个分叉/合流拓扑指令`);
    }

    // M3.4 Single-hook yarn carrier & segment continuity verification
    if (fastenedOffBranches.has(rp.branchId)) {
      errors.push(
        `R${rp.roundNumber}: 分支 B${rp.branchId} 已在前面收口断线，不能再次交替恢复编织`,
      );
    }

    if (prevActiveBranchId !== null) {
      const isCrossBranch = rp.branchId !== prevActiveBranchId;
      if (transInsts.length === 1) {
        const tr = transInsts[0];
        if (tr.fromBranchId !== prevActiveBranchId) {
          errors.push(
            `R${rp.roundNumber}: 纱线衔接来源分支不匹配（上一圈在 B${prevActiveBranchId}，指令声明 B${tr.fromBranchId}）`,
          );
        }
        if (tr.toBranchId !== rp.branchId) {
          errors.push(
            `R${rp.roundNumber}: 纱线衔接目标分支不匹配（本圈在 B${rp.branchId}，指令声明 B${tr.toBranchId}）`,
          );
        }
        if (tr.requiresYarnCut) {
          if (tr.holdsLiveLoops) {
            const actualLiveLen = state.liveLoops.get(tr.fromBranchId)?.length ?? 0;
            if (tr.heldLiveLoopsCount <= 0 || actualLiveLen !== tr.heldLiveLoopsCount) {
              errors.push(
                `R${rp.roundNumber}: 暂存活线圈计数不一致（声明 ${tr.heldLiveLoopsCount} 针，B${tr.fromBranchId} 实际活口 ${actualLiveLen} 针）`,
              );
            }
            heldLiveBranches.set(tr.fromBranchId, tr.heldLiveLoopsCount);
          } else {
            fastenedOffBranches.add(tr.fromBranchId);
          }
        } else if (isCrossBranch) {
          const isDirectSplitChild =
            splitInsts.length === 1 &&
            splitInsts[0].bridgeRole === 'create' &&
            splitInsts[0].parentBranchId === prevActiveBranchId;
          const isDirectMergeTarget =
            mergeInsts.length === 1 &&
            mergeInsts[0].parentBranchIds.includes(prevActiveBranchId);
          if (!isDirectSplitChild && !isDirectMergeTarget) {
            errors.push(
              `R${rp.roundNumber}: 从 B${prevActiveBranchId} 跨分支跳转至 B${rp.branchId} 缺少断线/接线声明`,
            );
          }
        }
        if (tr.requiresReattach && tr.reattachParentRound !== undefined) {
          if (!state.loopsByRound.has(tr.reattachParentRound)) {
            errors.push(
              `R${rp.roundNumber}: 接线指令引用了尚未执行的父圈 R${tr.reattachParentRound}`,
            );
          }
        }
      } else if (isCrossBranch) {
        const isDirectSplitChild =
          splitInsts.length === 1 &&
          splitInsts[0].bridgeRole === 'create' &&
          splitInsts[0].parentBranchId === prevActiveBranchId;
        const isDirectMergeTarget =
          mergeInsts.length === 1 &&
          mergeInsts[0].parentBranchIds.includes(prevActiveBranchId);
        if (!isDirectSplitChild && !isDirectMergeTarget) {
          errors.push(
            `R${rp.roundNumber}: 从 B${prevActiveBranchId} 跨分支跳转至 B${rp.branchId} 缺少显式纱线断线/换段指令 (yarn_transition)`,
          );
        }
      }
    } else if (transInsts.length === 1) {
      errors.push(`R${rp.roundNumber}: 首圈之前不应存在跨分支纱线衔接指令`);
    }

    const roundLoops: ReplayLoop[] = [];
    let consumed = 0;
    let activeParentPool: ReplayLoop[] = [];

    if (seedInsts.length === 1) {
      const seed = seedInsts[0];
      if (workInsts.length > 0 || splitInsts.length > 0 || mergeInsts.length > 0) {
        errors.push(`R${rp.roundNumber}: 起针圈不应混入非起针/拓扑消耗指令`);
      }
      if (rp.expectedParentStitches !== 0) {
        errors.push(
          `R${rp.roundNumber}: 起针圈 expectedParentStitches 应为 0，实际 ${rp.expectedParentStitches}`,
        );
      }
      if (seed.count < 3 || seed.count !== seed.stitches.length) {
        errors.push(
          `R${rp.roundNumber}: 起针针数声明 (${seed.count}) 与针目明细 (${seed.stitches.length}) 不一致`,
        );
      }
      if (state.liveLoops.has(rp.branchId)) {
        errors.push(`R${rp.roundNumber}: 分支 B${rp.branchId} 已存在活口，不能重复起针`);
      }

      for (let k = 0; k < seed.stitches.length; k++) {
        const spec = seed.stitches[k];
        validateStitchSpec(spec, rp.roundNumber, `起针#${k + 1}`, errors);
        state.activeYarnColor = spec.color;
        const vLoop: ReplayLoop = {
          id: nextVirtualLoopId++,
          roundNumber: rp.roundNumber,
          indexInRound: k,
          branchId: rp.branchId,
          kind: 'MR',
          parentIds: [],
          heightOp: spec.heightOp,
          anchor: spec.anchor,
          yarnColor: spec.color,
          isColorOverride: spec.isColorOverride,
          createdByOpIndex: 0,
        };
        roundLoops.push(vLoop);
        state.producedLoops.push(vLoop);
      }
    } else {
      // Resolve ordered parent ReplayLoop pool
      if (splitInsts.length === 1) {
        const sp = splitInsts[0];
        const parentLoops = state.loopsByRound.get(sp.parentRoundNumber);
        const parentBranchId = roundBranchMap.get(sp.parentRoundNumber);

        // Validate bridge chain count and explicit bridge lifecycle
        if (
          !Number.isInteger(sp.bridgeChains) ||
          sp.bridgeChains < MIN_BRIDGE_CHAINS ||
          sp.bridgeChains > MAX_BRIDGE_CHAINS
        ) {
          errors.push(
            `R${rp.roundNumber}: 分叉链桥针数 ${sp.bridgeChains}ch 超出有效范围（${MIN_BRIDGE_CHAINS}–${MAX_BRIDGE_CHAINS}ch）`,
          );
        }
        if (!sp.bridgeId || typeof sp.bridgeId !== 'string') {
          errors.push(`R${rp.roundNumber}: 分叉指令缺少明确的链桥标识 bridgeId`);
        } else if (sp.bridgeRole === 'create') {
          if (state.bridges.has(sp.bridgeId)) {
            errors.push(`R${rp.roundNumber}: 链桥 ${sp.bridgeId} 重复创建`);
          } else {
            state.bridges.set(sp.bridgeId, {
              id: sp.bridgeId,
              kind: 'split',
              chainCount: sp.bridgeChains,
              createdAtRound: rp.roundNumber,
              createdByBranchId: sp.childBranchId,
              consumedByBranchIds: [],
              anchorParentRound: sp.parentRoundNumber,
            });
          }
        } else if (sp.bridgeRole === 'consume_back') {
          const existingBridge = state.bridges.get(sp.bridgeId);
          if (!existingBridge) {
            errors.push(`R${rp.roundNumber}: 尝试挑钩尚未创建的分叉链桥 ${sp.bridgeId}`);
          } else {
            if (existingBridge.chainCount !== sp.bridgeChains) {
              errors.push(
                `R${rp.roundNumber}: 分叉链桥 ${sp.bridgeId} 针数前后不一致（创建 ${existingBridge.chainCount}ch vs 挑钩 ${sp.bridgeChains}ch）`,
              );
            }
            existingBridge.consumedByBranchIds.push(sp.childBranchId);
          }
        } else {
          errors.push(`R${rp.roundNumber}: 分叉链桥角色 bridgeRole 无效`);
        }

        if (!parentLoops || parentBranchId === undefined) {
          errors.push(`R${rp.roundNumber}: 分叉引用了尚未执行的父圈 R${sp.parentRoundNumber}`);
        } else {
          if (parentBranchId !== sp.parentBranchId) {
            errors.push(
              `R${rp.roundNumber}: 分叉父分支不匹配（R${sp.parentRoundNumber} 属于 B${parentBranchId}，指令声明 B${sp.parentBranchId}）`,
            );
          }
          // Retire parent branch from standard same-branch continuation
          state.liveLoops.delete(parentBranchId);

          let tracker = splitParentClaims.get(sp.parentRoundNumber);
          if (!tracker) {
            tracker = {
              branchId: parentBranchId,
              slotCount: parentLoops.length,
              claimedByChild: new Map<number, number>(),
            };
            splitParentClaims.set(sp.parentRoundNumber, tracker);
          }

          if (sp.parentStitchIndices.length === 0) {
            errors.push(`R${rp.roundNumber}: 分叉子分支 B${sp.childBranchId} 分配的父针集合为空`);
          }

          const localSeen = new Set<number>();
          for (const slot1 of sp.parentStitchIndices) {
            if (!Number.isInteger(slot1) || slot1 < 1 || slot1 > parentLoops.length) {
              errors.push(
                `R${rp.roundNumber}: 分叉父针索引 #${slot1} 越界（R${sp.parentRoundNumber} 共 ${parentLoops.length} 针）`,
              );
              continue;
            }
            if (localSeen.has(slot1)) {
              errors.push(
                `R${rp.roundNumber}: 分叉子分支 B${sp.childBranchId} 重复引用父针 R${sp.parentRoundNumber}#${slot1}`,
              );
              continue;
            }
            localSeen.add(slot1);
            const prevOwner = tracker.claimedByChild.get(slot1);
            if (prevOwner !== undefined) {
              errors.push(
                `R${rp.roundNumber}: 分叉重叠冲突 — 父针 R${sp.parentRoundNumber}#${slot1} 同时被 B${prevOwner} 与 B${sp.childBranchId} 占用`,
              );
            } else {
              tracker.claimedByChild.set(slot1, sp.childBranchId);
              activeParentPool.push(parentLoops[slot1 - 1]);
            }
          }

          if (
            sp.parentStitchIndices.length >= 2 &&
            !isCyclicForwardOrder(sp.parentStitchIndices, parentLoops.length)
          ) {
            errors.push(
              `R${rp.roundNumber}: 分叉父针连接顺序违反环形正向约束（B${sp.childBranchId}: [${sp.parentStitchIndices.slice(0, 6).join(', ')}...]）`,
            );
          }

          splitChecksPassed += 1;
        }
      } else if (mergeInsts.length === 1) {
        const mg = mergeInsts[0];
        if (
          !Number.isInteger(mg.bridgeChains) ||
          mg.bridgeChains < MIN_BRIDGE_CHAINS ||
          mg.bridgeChains > MAX_BRIDGE_CHAINS
        ) {
          errors.push(
            `R${rp.roundNumber}: 合流链桥针数 ${mg.bridgeChains}ch 超出有效范围（${MIN_BRIDGE_CHAINS}–${MAX_BRIDGE_CHAINS}ch）`,
          );
        }
        if (!mg.bridgeId || typeof mg.bridgeId !== 'string') {
          errors.push(`R${rp.roundNumber}: 合流指令缺少链桥标识 bridgeId`);
        } else {
          state.bridges.set(mg.bridgeId, {
            id: mg.bridgeId,
            kind: 'merge',
            chainCount: mg.bridgeChains,
            createdAtRound: rp.roundNumber,
            createdByBranchId: mg.targetBranchId,
            consumedByBranchIds: [...mg.parentBranchIds],
            anchorParentRound: rp.roundNumber,
          });
        }

        if (mg.parentBranchIds.length < 2) {
          errors.push(`R${rp.roundNumber}: 合流指令至少需要 2 条父分支`);
        }

        const availableByBranch = new Map<number, ReplayLoop[]>();
        const seenParents = new Set<number>();
        let totalIncomingCount = 0;

        for (let k = 0; k < mg.parentBranchIds.length; k++) {
          const pBid = mg.parentBranchIds[k];
          const declaredRound = mg.parentRoundNumbers[k];
          if (seenParents.has(pBid)) {
            errors.push(`R${rp.roundNumber}: 合流重复引用父分支 B${pBid}`);
            continue;
          }
          seenParents.add(pBid);
          const live = state.liveLoops.get(pBid);
          if (!live || live.length === 0) {
            errors.push(`R${rp.roundNumber}: 合流引用的父分支 B${pBid} 无可用活口针目`);
            continue;
          }
          const liveRoundNum = live[0].roundNumber;
          if (declaredRound > 0 && liveRoundNum !== declaredRound) {
            errors.push(
              `R${rp.roundNumber}: 合流父分支 B${pBid} 活口圈号为 R${liveRoundNum}，但指令声明 R${declaredRound}`,
            );
          }
          availableByBranch.set(pBid, live);
          totalIncomingCount += live.length;
          state.liveLoops.delete(pBid);
          heldLiveBranches.delete(pBid);
        }

        if (mg.mergedParentOrder && mg.mergedParentOrder.length > 0) {
          const usedIds = new Set<number>();
          for (const ref of mg.mergedParentOrder) {
            const branchPool = availableByBranch.get(ref.branchId);
            const lp = branchPool?.[ref.stitchIndex1 - 1];
            if (!lp) {
              errors.push(
                `R${rp.roundNumber}: 合流父针映射 B${ref.branchId}#${ref.stitchIndex1} 无效`,
              );
              continue;
            }
            if (usedIds.has(lp.id)) {
              errors.push(
                `R${rp.roundNumber}: 合流父针映射重复引用 B${ref.branchId}#${ref.stitchIndex1}`,
              );
              continue;
            }
            usedIds.add(lp.id);
            activeParentPool.push(lp);
          }
          if (usedIds.size !== totalIncomingCount) {
            errors.push(
              `R${rp.roundNumber}: 合流父针映射未覆盖全部父分支活口（映射 ${usedIds.size} vs 活口 ${totalIncomingCount}）`,
            );
          }
        } else {
          for (const pBid of mg.parentBranchIds) {
            const live = availableByBranch.get(pBid);
            if (live) activeParentPool.push(...live);
          }
        }

        mergeChecksPassed += 1;
      } else {
        const live = state.liveLoops.get(rp.branchId);
        if (!live || live.length === 0) {
          errors.push(`R${rp.roundNumber}: 分支 B${rp.branchId} 缺少可承接的上一圈活口针目`);
        } else {
          activeParentPool = live;
        }
      }

      if (workInsts.length === 0) {
        errors.push(`R${rp.roundNumber}: 非起针圈缺少实际编织针法指令`);
      }

      let pCur = 0;
      for (let opIdx = 0; opIdx < rp.instructions.length; opIdx++) {
        const inst = rp.instructions[opIdx];
        if (inst.op === 'work_stitch') {
          validateStitchSpec(inst.stitch, rp.roundNumber, `op#${opIdx + 1}`, errors);
          const p0 = activeParentPool[pCur];
          pCur += 1;
          consumed += inst.consumes;
          state.activeYarnColor = inst.stitch.color;
          const vLoop: ReplayLoop = {
            id: nextVirtualLoopId++,
            roundNumber: rp.roundNumber,
            indexInRound: roundLoops.length,
            branchId: rp.branchId,
            kind: 'sc',
            parentIds: p0 ? [p0.id] : [],
            heightOp: inst.stitch.heightOp,
            anchor: inst.stitch.anchor,
            yarnColor: inst.stitch.color,
            isColorOverride: inst.stitch.isColorOverride,
            createdByOpIndex: opIdx,
          };
          roundLoops.push(vLoop);
          state.producedLoops.push(vLoop);
        } else if (inst.op === 'work_inc') {
          validateStitchSpec(inst.arms[0], rp.roundNumber, `inc#${opIdx + 1}.arm1`, errors);
          validateStitchSpec(inst.arms[1], rp.roundNumber, `inc#${opIdx + 1}.arm2`, errors);
          const p0 = activeParentPool[pCur];
          pCur += 1;
          consumed += inst.consumes;
          for (const arm of inst.arms) {
            state.activeYarnColor = arm.color;
            const vLoop: ReplayLoop = {
              id: nextVirtualLoopId++,
              roundNumber: rp.roundNumber,
              indexInRound: roundLoops.length,
              branchId: rp.branchId,
              kind: 'inc',
              parentIds: p0 ? [p0.id] : [],
              heightOp: arm.heightOp,
              anchor: arm.anchor,
              yarnColor: arm.color,
              isColorOverride: arm.isColorOverride,
              createdByOpIndex: opIdx,
            };
            roundLoops.push(vLoop);
            state.producedLoops.push(vLoop);
          }
        } else if (inst.op === 'work_dec') {
          validateStitchSpec(inst.stitch, rp.roundNumber, `dec#${opIdx + 1}`, errors);
          const p0 = activeParentPool[pCur];
          const p1 = activeParentPool[pCur + 1];
          pCur += 2;
          consumed += inst.consumes;
          state.activeYarnColor = inst.stitch.color;
          const pids =
            p0 && p1 ? (p0.id === p1.id ? [p0.id] : [p0.id, p1.id]) : p0 ? [p0.id] : [];
          const vLoop: ReplayLoop = {
            id: nextVirtualLoopId++,
            roundNumber: rp.roundNumber,
            indexInRound: roundLoops.length,
            branchId: rp.branchId,
            kind: 'dec',
            parentIds: pids,
            heightOp: inst.stitch.heightOp,
            anchor: inst.stitch.anchor,
            yarnColor: inst.stitch.color,
            isColorOverride: inst.stitch.isColorOverride,
            createdByOpIndex: opIdx,
          };
          roundLoops.push(vLoop);
          state.producedLoops.push(vLoop);
        }
      }

      if (consumed !== activeParentPool.length) {
        errors.push(
          `R${rp.roundNumber} (${rp.branchLabel}): 父针消耗不守恒 — 活口共 ${activeParentPool.length} 针，实际消耗 ${consumed} 针`,
        );
      }
      if (rp.expectedParentStitches !== activeParentPool.length) {
        errors.push(
          `R${rp.roundNumber}: 声明期望父针 ${rp.expectedParentStitches} 与回放活口 ${activeParentPool.length} 不一致`,
        );
      }
      if (rp.consumedParentStitches !== consumed) {
        errors.push(
          `R${rp.roundNumber}: 声明消耗父针 ${rp.consumedParentStitches} 与指令合计 ${consumed} 不一致`,
        );
      }
    }

    if (rp.producedStitches !== roundLoops.length) {
      errors.push(
        `R${rp.roundNumber}: 声明产出针数 ${rp.producedStitches} 与指令合计 ${roundLoops.length} 不一致`,
      );
    }
    if (roundLoops.length < 3) {
      errors.push(`R${rp.roundNumber}: 产出针数过少 (${roundLoops.length})`);
    }

    state.liveLoops.set(rp.branchId, roundLoops);
    state.loopsByRound.set(rp.roundNumber, roundLoops);
    roundBranchMap.set(rp.roundNumber, rp.branchId);
    prevActiveBranchId = rp.branchId;
    totalParentConsumed += consumed;
  }

  // Post-replay check 1: 100% of every split parent round's slots must be claimed
  for (const [parentRoundNumber, tracker] of splitParentClaims.entries()) {
    if (tracker.claimedByChild.size !== tracker.slotCount) {
      const missing: number[] = [];
      for (let s = 1; s <= tracker.slotCount; s++) {
        if (!tracker.claimedByChild.has(s)) missing.push(s);
      }
      errors.push(
        `分叉父圈 R${parentRoundNumber} 存在未分配的孤立父针（缺失 ${missing.length}/${tracker.slotCount} 针：#${missing.slice(0, 8).join(', #')}）`,
      );
    }
  }

  // Post-replay check 2: every split bridge created must be consumed by at least one sibling branch
  for (const bridge of state.bridges.values()) {
    if (bridge.kind === 'split' && bridge.consumedByBranchIds.length === 0) {
      errors.push(`分叉链桥 ${bridge.id} 已创建（${bridge.chainCount}ch），但未被任何兄弟分支挑钩引用`);
    }
  }

  let openEndStitches = 0;
  for (const live of state.liveLoops.values()) {
    openEndStitches += live.length;
  }

  return {
    valid: errors.length === 0,
    errors,
    state,
    roundsReplayed: program.rounds.length,
    totalStitchesProduced: state.producedLoops.length,
    totalParentConsumed,
    splitChecksPassed,
    mergeChecksPassed,
    bridgesVerified: state.bridges.size,
    openEndBranches: state.liveLoops.size,
    openEndStitches,
  };
}

/**
 * LAYER B: Program vs Original Design Consistency Verification.
 *
 * Compares the independently reconstructed `ReplayState` (real virtual stitches & bridges)
 * stitch-by-stitch against the original `CrochetPatternResult` design.
 */
export function verifyProgramAgainstDesign(
  program: CrochetProgram,
  state: ReplayState,
  design: CrochetPatternResult,
): ReplayLayerResult {
  const errors: string[] = [];
  const defaultJoinMode = design.csn.block1_metadata.roundJoinMode ?? 'spiral';

  // 1. Complete round count parity (catches dropped last round or any omitted/extra round)
  if (program.rounds.length !== design.rounds.length) {
    errors.push(
      `程序圈数与原设计不一致：程序共 ${program.rounds.length} 圈，原设计共 ${design.rounds.length} 圈`,
    );
  }

  // 2. Total produced stitch count parity
  if (state.producedLoops.length !== design.totalStitches) {
    errors.push(
      `程序重建总针数 (${state.producedLoops.length}) 与原设计总针数 (${design.totalStitches}) 不一致`,
    );
  }

  // 3. Round-by-round and stitch-by-stitch structural & semantic parity
  const minRounds = Math.min(program.rounds.length, design.rounds.length);
  for (let rIdx = 0; rIdx < minRounds; rIdx++) {
    const rp = program.rounds[rIdx];
    const dr = design.rounds[rIdx];
    const replayedRound = state.loopsByRound.get(rp.roundNumber) ?? [];

    const expectedBranchId = dr.branchId ?? 0;
    if (rp.branchId !== expectedBranchId) {
      errors.push(`R${rp.roundNumber}: 分支归属不一致（程序 B${rp.branchId} vs 设计 B${expectedBranchId}）`);
    }
    const expectedJoinMode = dr.joinMode ?? defaultJoinMode;
    if (rp.joinMode !== expectedJoinMode) {
      errors.push(`R${rp.roundNumber}: 圈接方式不一致（程序 ${rp.joinMode} vs 设计 ${expectedJoinMode}）`);
    }
    if (replayedRound.length !== dr.stitches.length) {
      errors.push(
        `R${rp.roundNumber}: 重建针数 (${replayedRound.length}) 与设计针数 (${dr.stitches.length}) 不一致`,
      );
      continue;
    }

    for (let sIdx = 0; sIdx < dr.stitches.length; sIdx++) {
      const rl = replayedRound[sIdx];
      const dl = dr.stitches[sIdx];
      const loc = `R${rp.roundNumber}#${sIdx + 1}`;

      if (rl.id !== dl.id) {
        errors.push(`${loc}: 针目全局 ID 不一致（回放 ${rl.id} vs 设计 ${dl.id}）`);
      }
      if (rl.kind !== dl.kind) {
        errors.push(`${loc}: 针目操作类型不一致（回放 ${rl.kind} vs 设计 ${dl.kind}）`);
      }
      if (rl.heightOp !== dl.heightOp) {
        errors.push(`${loc}: 针高类型不一致（回放 ${rl.heightOp} vs 设计 ${dl.heightOp}）`);
      }
      const designAnchor = dl.anchor ?? 'both';
      if (rl.anchor !== designAnchor) {
        errors.push(`${loc}: 入针位不一致（回放 ${rl.anchor} vs 设计 ${designAnchor}）`);
      }
      if (rl.yarnColor.toLowerCase() !== dl.color.toLowerCase()) {
        errors.push(`${loc}: 实际纱线颜色不一致（回放 ${rl.yarnColor} vs 设计 ${dl.color}）`);
      }
      if (rl.isColorOverride !== Boolean(dl.hasColorOverride)) {
        errors.push(`${loc}: 单针换色覆盖标记不一致`);
      }
      if (
        rl.parentIds.length !== dl.parentIds.length ||
        rl.parentIds.some((pid, k) => pid !== dl.parentIds[k])
      ) {
        errors.push(
          `${loc}: 父针连接身份/顺序不一致（回放 [${rl.parentIds.join(',')}] vs 设计 [${dl.parentIds.join(',')}]）`,
        );
      }
      if (errors.length >= 24) {
        errors.push('已达到差异报告上限，后续逐针差异已省略');
        return { valid: false, errors };
      }
    }
  }

  // 4. Split & Merge bridge count and attachment sequence parity vs design events
  const events = design.csn.block2_structures.events ?? [];
  const splitInstByChild = new Map<
    number,
    Extract<CrochetProgramInstruction, { op: 'split_branch' }>
  >();
  const mergeInstByTarget = new Map<
    string,
    Extract<CrochetProgramInstruction, { op: 'merge_branches' }>
  >();

  for (const rp of program.rounds) {
    for (const inst of rp.instructions) {
      if (inst.op === 'split_branch') splitInstByChild.set(inst.childBranchId, inst);
      if (inst.op === 'merge_branches') {
        mergeInstByTarget.set(`${inst.targetBranchId}:${rp.roundNumber}`, inst);
      }
    }
  }

  for (const ev of events) {
    if (ev.kind === 'split' && ev.attachments) {
      const expectedBridge = ev.bridgeStitches ?? 2;
      for (const att of ev.attachments) {
        const sp = splitInstByChild.get(att.childBranchId);
        if (!sp) {
          errors.push(`设计分叉子分支 B${att.childBranchId} 在程序中缺失`);
          continue;
        }
        if (sp.bridgeChains !== expectedBridge) {
          errors.push(
            `分叉 B${att.childBranchId} 链桥针数不一致（程序 ${sp.bridgeChains}ch vs 设计 ${expectedBridge}ch）`,
          );
        }
        if (
          sp.parentStitchIndices.length !== att.parentStitchIndices.length ||
          sp.parentStitchIndices.some((val, k) => val !== att.parentStitchIndices[k])
        ) {
          errors.push(
            `分叉 B${att.childBranchId} 父针索引序列与设计不一致（程序 [${sp.parentStitchIndices.slice(0, 6).join(',')}] vs 设计 [${att.parentStitchIndices.slice(0, 6).join(',')}]）`,
          );
        }
      }
    } else if (ev.kind === 'merge') {
      const expectedBridge = ev.bridgeStitches ?? 2;
      const mg = mergeInstByTarget.get(`${ev.branchId}:${ev.roundNumber}`);
      if (!mg) {
        errors.push(`设计合流节点 R${ev.roundNumber} (B${ev.branchId}) 在程序中缺失`);
      } else if (mg.bridgeChains !== expectedBridge) {
        errors.push(
          `合流 R${ev.roundNumber} 链桥针数不一致（程序 ${mg.bridgeChains}ch vs 设计 ${expectedBridge}ch）`,
        );
      }
    }
  }

  // 5. M3.4 Execution plan & yarn_transition parity
  if (design.executionPlan) {
    if (!design.executionPlan.metrics.valid) {
      errors.push(...design.executionPlan.metrics.errors.map((e) => `执行规划异常：${e}`));
    }
    const progTransByRound = new Map<
      number,
      Extract<CrochetProgramInstruction, { op: 'yarn_transition' }>
    >();
    for (const rp of program.rounds) {
      for (const inst of rp.instructions) {
        if (inst.op === 'yarn_transition') {
          progTransByRound.set(rp.roundNumber, inst);
        }
      }
    }
    for (const tr of design.executionPlan.transitions) {
      const pTr = progTransByRound.get(tr.beforeRound);
      if (!pTr) {
        errors.push(`设计执行规划在 R${tr.beforeRound} 前的纱线衔接 (${tr.kind}) 在程序中缺失`);
      } else if (
        pTr.transitionKind !== tr.kind ||
        pTr.fromBranchId !== tr.fromBranchId ||
        pTr.toBranchId !== tr.toBranchId ||
        pTr.requiresYarnCut !== tr.requiresYarnCut
      ) {
        errors.push(
          `R${tr.beforeRound}: 纱线衔接指令与执行规划不一致（程序 ${pTr.transitionKind}/cut=${pTr.requiresYarnCut} vs 规划 ${tr.kind}/cut=${tr.requiresYarnCut}）`,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// ---------------------------------------------------------------------------
// LAYER C: Independent CN / US & Exported Markdown Notation Parser & Verifier
// ---------------------------------------------------------------------------

interface ParsedArm {
  heightOp: StitchHeightOp;
  anchor: StitchAnchor;
  colorOverride: string | null;
}

interface ParsedOp {
  kind: 'sc' | 'inc' | 'dec';
  arms: ParsedArm[];
}

interface ParsedRoundText {
  declaredCount: number | null;
  roundAnchor: StitchAnchor;
  foundationMode?: FoundationMode;
  openChainCount?: number;
  joined: boolean;
  turningChains?: number;
  ops: ParsedOp[];
  parseError?: string;
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === ',' && depthParen === 0 && depthBracket === 0) {
      const slice = input.slice(start, i).trim();
      if (slice) parts.push(slice);
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseCnArm(raw: string, roundAnchor: StitchAnchor): ParsedArm | null {
  const m = raw.trim().match(/^(SL|X|T|F|E)(?:\((BLO|FLO|FP|BP)\))?(?:\[(#[0-9a-fA-F]{6})\])?$/);
  if (!m) return null;
  const sym = m[1];
  const heightOp: StitchHeightOp =
    sym === 'SL' ? 'slst' : sym === 'T' ? 'hdc' : sym === 'F' ? 'dc' : sym === 'E' ? 'tr' : 'sc';
  const anchor: StitchAnchor = (m[2] as StitchAnchor | undefined) ?? roundAnchor;
  const colorOverride = m[3] ? m[3].toLowerCase() : null;
  return { heightOp, anchor, colorOverride };
}

function parseUsArm(raw: string, roundAnchor: StitchAnchor): ParsedArm | null {
  const m = raw.trim().match(/^(sl st|sc|hdc|dc|tr)(?:\((BLO|FLO|FP|BP)\))?(?:\[(#[0-9a-fA-F]{6})\])?$/);
  if (!m) return null;
  const sym = m[1];
  const heightOp: StitchHeightOp =
    sym === 'sl st' ? 'slst' : sym === 'hdc' ? 'hdc' : sym === 'dc' ? 'dc' : sym === 'tr' ? 'tr' : 'sc';
  const anchor: StitchAnchor = (m[2] as StitchAnchor | undefined) ?? roundAnchor;
  const colorOverride = m[3] ? m[3].toLowerCase() : null;
  return { heightOp, anchor, colorOverride };
}

function parseCnToken(raw: string, roundAnchor: StitchAnchor): ParsedOp[] | null {
  const token = raw.trim();
  if (!token) return [];

  // Compound increase: optional "<count>×" + "同针目(arm0, arm1)" (supports nested (BLO)/(FLO)/(FP)/(BP) and [#HEX])
  const cmpMatch = token.match(/^(?:(\d+)×)?同针目\((.+)\)$/);
  if (cmpMatch) {
    const repeat = cmpMatch[1] ? Number(cmpMatch[1]) : 1;
    const armParts = splitTopLevelCommas(cmpMatch[2]);
    if (armParts.length !== 2 || repeat < 1) return null;
    const arm0 = parseCnArm(armParts[0], roundAnchor);
    const arm1 = parseCnArm(armParts[1], roundAnchor);
    if (!arm0 || !arm1) return null;
    const out: ParsedOp[] = [];
    for (let i = 0; i < repeat; i++) out.push({ kind: 'inc', arms: [arm0, arm1] });
    return out;
  }

  // Standard CN op: optional "<count>" + optional "×" + symbol + optional (BLO|FLO|FP|BP) + optional [#HEX]
  const m = token.match(
    /^(?:(\d+)×?)?(SL-V|SL-A|SL|TV|FV|EV|TA|FA|EA|X|T|F|E|V|A)(?:\((BLO|FLO|FP|BP)\))?(?:\[(#[0-9a-fA-F]{6})\])?$/,
  );
  if (!m) return null;
  const repeat = m[1] ? Number(m[1]) : 1;
  const sym = m[2];
  const anchor: StitchAnchor = (m[3] as StitchAnchor | undefined) ?? roundAnchor;
  const colorOverride = m[4] ? m[4].toLowerCase() : null;

  let kind: 'sc' | 'inc' | 'dec' = 'sc';
  let heightOp: StitchHeightOp = 'sc';
  if (sym === 'X') { kind = 'sc'; heightOp = 'sc'; }
  else if (sym === 'T') { kind = 'sc'; heightOp = 'hdc'; }
  else if (sym === 'F') { kind = 'sc'; heightOp = 'dc'; }
  else if (sym === 'E') { kind = 'sc'; heightOp = 'tr'; }
  else if (sym === 'SL') { kind = 'sc'; heightOp = 'slst'; }
  else if (sym === 'V') { kind = 'inc'; heightOp = 'sc'; }
  else if (sym === 'TV') { kind = 'inc'; heightOp = 'hdc'; }
  else if (sym === 'FV') { kind = 'inc'; heightOp = 'dc'; }
  else if (sym === 'EV') { kind = 'inc'; heightOp = 'tr'; }
  else if (sym === 'SL-V') { kind = 'inc'; heightOp = 'slst'; }
  else if (sym === 'A') { kind = 'dec'; heightOp = 'sc'; }
  else if (sym === 'TA') { kind = 'dec'; heightOp = 'hdc'; }
  else if (sym === 'FA') { kind = 'dec'; heightOp = 'dc'; }
  else if (sym === 'EA') { kind = 'dec'; heightOp = 'tr'; }
  else if (sym === 'SL-A') { kind = 'dec'; heightOp = 'slst'; }

  const arm: ParsedArm = { heightOp, anchor, colorOverride };
  const op: ParsedOp = kind === 'inc' ? { kind, arms: [arm, arm] } : { kind, arms: [arm] };
  const out: ParsedOp[] = [];
  for (let i = 0; i < repeat; i++) out.push(op);
  return out;
}

function parseUsToken(raw: string, roundAnchor: StitchAnchor): ParsedOp[] | null {
  const token = raw.trim();
  if (!token) return [];

  // Compound increase: optional "<count> " + "[arm0, arm1] in same st" (supports nested [#HEX] and (FLO)/(FP)/(BP))
  const cmpMatch = token.match(/^(?:(\d+)\s+)?\[(.+)\]\s+in same st$/);
  if (cmpMatch) {
    const repeat = cmpMatch[1] ? Number(cmpMatch[1]) : 1;
    const armParts = splitTopLevelCommas(cmpMatch[2]);
    if (armParts.length !== 2 || repeat < 1) return null;
    const arm0 = parseUsArm(armParts[0], roundAnchor);
    const arm1 = parseUsArm(armParts[1], roundAnchor);
    if (!arm0 || !arm1) return null;
    const out: ParsedOp[] = [];
    for (let i = 0; i < repeat; i++) out.push({ kind: 'inc', arms: [arm0, arm1] });
    return out;
  }

  const m = token.match(
    /^(?:(\d+)\s+)?(sl st inc|hdc inc|dc inc|tr inc|sl st2tog|hdc2tog|dc2tog|tr2tog|sl st|hdc|dc|tr|sc|inc|dec)(?:\((BLO|FLO|FP|BP)\))?(?:\[(#[0-9a-fA-F]{6})\])?$/,
  );
  if (!m) return null;
  const repeat = m[1] ? Number(m[1]) : 1;
  const sym = m[2];
  const anchor: StitchAnchor = (m[3] as StitchAnchor | undefined) ?? roundAnchor;
  const colorOverride = m[4] ? m[4].toLowerCase() : null;

  let kind: 'sc' | 'inc' | 'dec' = 'sc';
  let heightOp: StitchHeightOp = 'sc';
  if (sym === 'sc') { kind = 'sc'; heightOp = 'sc'; }
  else if (sym === 'hdc') { kind = 'sc'; heightOp = 'hdc'; }
  else if (sym === 'dc') { kind = 'sc'; heightOp = 'dc'; }
  else if (sym === 'tr') { kind = 'sc'; heightOp = 'tr'; }
  else if (sym === 'sl st') { kind = 'sc'; heightOp = 'slst'; }
  else if (sym === 'inc') { kind = 'inc'; heightOp = 'sc'; }
  else if (sym === 'hdc inc') { kind = 'inc'; heightOp = 'hdc'; }
  else if (sym === 'dc inc') { kind = 'inc'; heightOp = 'dc'; }
  else if (sym === 'tr inc') { kind = 'inc'; heightOp = 'tr'; }
  else if (sym === 'sl st inc') { kind = 'inc'; heightOp = 'slst'; }
  else if (sym === 'dec') { kind = 'dec'; heightOp = 'sc'; }
  else if (sym === 'hdc2tog') { kind = 'dec'; heightOp = 'hdc'; }
  else if (sym === 'dc2tog') { kind = 'dec'; heightOp = 'dc'; }
  else if (sym === 'tr2tog') { kind = 'dec'; heightOp = 'tr'; }
  else if (sym === 'sl st2tog') { kind = 'dec'; heightOp = 'slst'; }

  const arm: ParsedArm = { heightOp, anchor, colorOverride };
  const op: ParsedOp = kind === 'inc' ? { kind, arms: [arm, arm] } : { kind, arms: [arm] };
  const out: ParsedOp[] = [];
  for (let i = 0; i < repeat; i++) out.push(op);
  return out;
}

function parseOpBody(body: string, std: 'cn' | 'us', roundAnchor: StitchAnchor): ParsedOp[] | null {
  const trimmed = body.trim();
  if (!trimmed) return null;

  // Check outer periodic repeat: "(...) × N"
  const repMatch = trimmed.match(/^\((.+)\)\s*×\s*(\d+)$/);
  if (repMatch) {
    const innerOps = parseOpBody(repMatch[1], std, roundAnchor);
    const repeat = Number(repMatch[2]);
    if (!innerOps || repeat < 1) return null;
    const out: ParsedOp[] = [];
    for (let r = 0; r < repeat; r++) out.push(...innerOps);
    return out;
  }

  const parts = splitTopLevelCommas(trimmed);
  const ops: ParsedOp[] = [];
  for (const part of parts) {
    const parsed = std === 'cn' ? parseCnToken(part, roundAnchor) : parseUsToken(part, roundAnchor);
    if (!parsed) return null;
    ops.push(...parsed);
  }
  return ops;
}

export function parseRoundNotationText(text: string, std: 'cn' | 'us'): ParsedRoundText {
  let s = text.trim();
  let declaredCount: number | null = null;
  let roundAnchor: StitchAnchor = 'both';
  let foundationMode: FoundationMode | undefined;
  let openChainCount: number | undefined;
  let joined = false;
  let turningChains: number | undefined;

  if (std === 'cn') {
    const countMatch = s.match(/\[(\d+)\]\s*$/);
    if (countMatch) {
      declaredCount = Number(countMatch[1]);
      s = s.slice(0, countMatch.index).trim();
    }
    // Strip optional branch / topology / adaptive prefixes
    s = s.replace(/^\[[^\]]+\]\s*/, '');
    s = s.replace(/^(?:分叉起针:|边钩边连:|变高适配:)\s*/g, '');
    s = s.replace(/^(?:分叉起针:|边钩边连:|变高适配:)\s*/g, '');
    if (s.startsWith('BLO(内半针)')) {
      roundAnchor = 'BLO';
      s = s.slice('BLO(内半针)'.length).trim();
    } else if (s.startsWith('FLO(外半针)')) {
      roundAnchor = 'FLO';
      s = s.slice('FLO(外半针)'.length).trim();
    }

    const turnMatch = s.match(/^起(\d+)锁针，(.+)，首针引拔$/);
    if (turnMatch) {
      joined = true;
      turningChains = Number(turnMatch[1]);
      s = turnMatch[2].trim();
    } else if (s.endsWith('，首针引拔')) {
      joined = true;
      s = s.slice(0, -'，首针引拔'.length).trim();
    }

    const openChainMatch = s.match(/^锁针起针\s+(\d+)ch\s+引拔成环，(.+)$/);
    if (openChainMatch) {
      foundationMode = 'open_chain';
      openChainCount = Number(openChainMatch[1]);
      s = openChainMatch[2].trim();
    } else if (s.startsWith('环形起针 ')) {
      foundationMode = 'magic_ring';
      s = s.slice('环形起针 '.length).trim();
    }

    if (s.startsWith('不加不减 ')) {
      s = s.slice('不加不减 '.length).trim();
    }
  } else {
    const countMatch = s.match(/\((\d+)\)\s*$/);
    if (countMatch) {
      declaredCount = Number(countMatch[1]);
      s = s.slice(0, countMatch.index).trim();
    }
    s = s.replace(/^\[[^\]]+\]\s*/, '');
    s = s.replace(/^(?:Split:|Join:)\s*/g, '');
    s = s.replace(/^(?:Split:|Join:)\s*/g, '');
    if (s.startsWith('BLO:')) {
      roundAnchor = 'BLO';
      s = s.slice('BLO:'.length).trim();
    } else if (s.startsWith('FLO:')) {
      roundAnchor = 'FLO';
      s = s.slice('FLO:'.length).trim();
    }

    const openChainJoinedMatch = s.match(/^ch\s+(\d+),\s*sl st to join,\s*(.+),\s*sl st to join$/);
    const openChainSpiralMatch = s.match(/^ch\s+(\d+),\s*sl st to join,\s*(.+)$/);
    if (openChainJoinedMatch) {
      foundationMode = 'open_chain';
      openChainCount = Number(openChainJoinedMatch[1]);
      joined = true;
      s = openChainJoinedMatch[2].trim();
    } else if (openChainSpiralMatch) {
      foundationMode = 'open_chain';
      openChainCount = Number(openChainSpiralMatch[1]);
      s = openChainSpiralMatch[2].trim();
    } else {
      const turnMatch = s.match(/^ch\s+(\d+),\s*(.+),\s*sl st to join$/);
      if (turnMatch) {
        joined = true;
        turningChains = Number(turnMatch[1]);
        s = turnMatch[2].trim();
      } else if (s.endsWith(', sl st to join')) {
        joined = true;
        s = s.slice(0, -', sl st to join'.length).trim();
      }
      if (s.startsWith('MR ')) {
        foundationMode = 'magic_ring';
        s = s.slice('MR '.length).trim();
      }
    }
  }

  const ops = parseOpBody(s, std, roundAnchor);
  if (!ops) {
    return {
      declaredCount,
      roundAnchor,
      foundationMode,
      openChainCount,
      joined,
      turningChains,
      ops: [],
      parseError: `无法解析图解正文 "${s}"`,
    };
  }

  return {
    declaredCount,
    roundAnchor,
    foundationMode,
    openChainCount,
    joined,
    turningChains,
    ops,
  };
}

function compareParsedNotationToRoundProgram(
  parsed: ParsedRoundText,
  rp: CrochetRoundProgram,
  replayedLoops: ReplayLoop[],
  stdLabel: string,
  errors: string[],
): void {
  const prefix = `R${rp.roundNumber} (${stdLabel})`;
  if (parsed.parseError) {
    errors.push(`${prefix}: ${parsed.parseError}`);
    return;
  }

  if (parsed.declaredCount !== replayedLoops.length) {
    const label = stdLabel.includes('CN') ? '中文图解针数' : '图解括号针数';
    errors.push(`${prefix}: ${label} (${parsed.declaredCount}) 与回放产出 (${replayedLoops.length}) 不一致`);
  }

  // Foundation mode check
  if (rp.foundationMode) {
    if (parsed.foundationMode !== rp.foundationMode) {
      errors.push(`${prefix}: 起针方式不一致（图解 ${parsed.foundationMode ?? '无'} vs 程序 ${rp.foundationMode}）`);
    }
    if (rp.foundationMode === 'open_chain' && parsed.openChainCount !== replayedLoops.length) {
      errors.push(`${prefix}: 锁针起针数 (${parsed.openChainCount}ch) 与首圈针数 (${replayedLoops.length}) 不一致`);
    }
  }

  // Joined-round & turning chain check
  const turnInst = rp.instructions.find((i) => i.op === 'turning_chain');
  if (rp.joinMode === 'joined') {
    if (!parsed.joined) {
      errors.push(`${prefix}: 缺少引拔成圈标记`);
    }
    if (turnInst && turnInst.op === 'turning_chain' && parsed.turningChains !== turnInst.chains) {
      errors.push(`${prefix}: 起立锁针数不一致（图解 ${parsed.turningChains}ch vs 程序 ${turnInst.chains}ch）`);
    }
  }

  // Expand parsed ops into flat stitch expectations and compare stitch-by-stitch against replayedLoops!
  const expectedOps: Array<{
    kind: 'sc' | 'inc' | 'dec';
    arms: Array<{ heightOp: StitchHeightOp; anchor: StitchAnchor; colorOverride: string | null }>;
  }> = [];

  for (const inst of rp.instructions) {
    if (inst.op === 'magic_ring' || inst.op === 'open_chain_ring') {
      for (const st of inst.stitches) {
        expectedOps.push({
          kind: 'sc',
          arms: [
            {
              heightOp: st.heightOp,
              anchor: st.anchor,
              colorOverride: st.isColorOverride ? st.color.toLowerCase() : null,
            },
          ],
        });
      }
    } else if (inst.op === 'work_stitch') {
      expectedOps.push({
        kind: 'sc',
        arms: [
          {
            heightOp: inst.stitch.heightOp,
            anchor: inst.stitch.anchor,
            colorOverride: inst.stitch.isColorOverride ? inst.stitch.color.toLowerCase() : null,
          },
        ],
      });
    } else if (inst.op === 'work_inc') {
      expectedOps.push({
        kind: 'inc',
        arms: [
          {
            heightOp: inst.arms[0].heightOp,
            anchor: inst.arms[0].anchor,
            colorOverride: inst.arms[0].isColorOverride ? inst.arms[0].color.toLowerCase() : null,
          },
          {
            heightOp: inst.arms[1].heightOp,
            anchor: inst.arms[1].anchor,
            colorOverride: inst.arms[1].isColorOverride ? inst.arms[1].color.toLowerCase() : null,
          },
        ],
      });
    } else if (inst.op === 'work_dec') {
      expectedOps.push({
        kind: 'dec',
        arms: [
          {
            heightOp: inst.stitch.heightOp,
            anchor: inst.stitch.anchor,
            colorOverride: inst.stitch.isColorOverride ? inst.stitch.color.toLowerCase() : null,
          },
        ],
      });
    }
  }

  if (parsed.ops.length !== expectedOps.length) {
    errors.push(
      `${prefix}: 展开针法操作数不一致（图解解析 ${parsed.ops.length} 步 vs 程序 ${expectedOps.length} 步）`,
    );
    return;
  }

  for (let i = 0; i < expectedOps.length; i++) {
    const po = parsed.ops[i];
    const eo = expectedOps[i];
    if (po.kind !== eo.kind) {
      errors.push(`${prefix} 操作#${i + 1}: 针法类型不一致（图解 ${po.kind} vs 程序 ${eo.kind}）`);
      return;
    }
    for (let a = 0; a < eo.arms.length; a++) {
      const pa = po.arms[a];
      const ea = eo.arms[a];
      if (!pa) {
        errors.push(`${prefix} 操作#${i + 1}: 缺少第 ${a + 1} 臂针法`);
        return;
      }
      if (pa.heightOp !== ea.heightOp) {
        errors.push(
          `${prefix} 操作#${i + 1}: 针高不一致（图解解析为 ${pa.heightOp} vs 程序为 ${ea.heightOp}）`,
        );
        return;
      }
      if (pa.anchor !== ea.anchor) {
        errors.push(
          `${prefix} 操作#${i + 1}: 入针位不一致（图解 ${pa.anchor} vs 程序 ${ea.anchor}）`,
        );
        return;
      }
      if (pa.colorOverride !== ea.colorOverride) {
        errors.push(
          `${prefix} 操作#${i + 1}: 单针换色标签不一致（图解 ${pa.colorOverride ?? '无'} vs 程序 ${ea.colorOverride ?? '无'}）`,
        );
        return;
      }
    }
  }
}

function parseStitchIndexSequenceFromClause(text: string): number[] {
  const result: number[] = [];
  const tokenRe = /第\s*(\d+)\s*(?:[–-]\s*(\d+)\s*)?针/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    const start = Number(m[1]);
    const end = m[2] !== undefined ? Number(m[2]) : start;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 2000) {
      return [];
    }
    for (let idx = start; idx <= end; idx++) {
      result.push(idx);
    }
  }
  return result;
}

function extractExactChainCounts(text: string): number[] {
  const counts: number[] = [];
  const re = /(?:^|[^\d])(\d+)\s*ch(?:\b|(?=[^a-zA-Z0-9]))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    counts.push(Number(m[1]));
  }
  return counts;
}

function extractExactMergeBridgeCounts(text: string): number[] {
  const counts: number[] = [];
  const re = /(?:^|[^\d])(\d+)\s*(?:针引拔\/链桥|ch(?:\b|(?=[^a-zA-Z0-9])))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    counts.push(Number(m[1]));
  }
  return counts;
}

function hasExactBranchToken(text: string, branchId: number): boolean {
  return new RegExp(`(?:^|[^A-Za-z0-9])B${branchId}(?!\\d)`).test(text);
}

function hasExactRoundToken(text: string, roundNumber: number): boolean {
  return new RegExp(`(?:^|[^A-Za-z0-9])R${roundNumber}(?!\\d)`).test(text);
}

function verifyMarkdownDocumentAgainstProgram(
  markdown: string,
  std: 'cn' | 'us',
  program: CrochetProgram,
  state: ReplayState,
  errors: string[],
): void {
  const stdLabel = std === 'cn' ? '导出Markdown-CN' : '导出Markdown-US';
  const roundLineMap = new Map<number, string>();
  const parsedEventNotes: Array<{ roundNumber: number; text: string }> = [];

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    const rdMatch = line.match(/^- \*\*R(\d+)\*\*:\s*(.+)$/);
    if (rdMatch) {
      const rNum = Number(rdMatch[1]);
      // Strip optional trailing curvature warning and HTML color comment
      const cleaned = rdMatch[2]
        .replace(/\s*<!--.*?-->\s*$/, '')
        .replace(/\s*⚠\s*曲率较陡\s*$/, '')
        .trim();
      roundLineMap.set(rNum, cleaned);
    } else if (line.startsWith('> **结构节点')) {
      const noteMatch = line.match(/^>\s*\*\*结构节点（R(\d+)\s*前）\*\*：(.+)$/);
      if (!noteMatch) {
        errors.push(`${stdLabel}: 结构节点行格式不合法，无法解析圈号与说明（${line}）`);
      } else {
        parsedEventNotes.push({
          roundNumber: Number(noteMatch[1]),
          text: noteMatch[2].trim(),
        });
      }
    }
  }

  if (roundLineMap.size !== program.rounds.length) {
    errors.push(
      `${stdLabel}: 导出圈数 (${roundLineMap.size}) 与程序圈数 (${program.rounds.length}) 不一致`,
    );
  }

  for (const rp of program.rounds) {
    const lineText = roundLineMap.get(rp.roundNumber);
    if (!lineText) {
      errors.push(`${stdLabel}: 缺少 R${rp.roundNumber} 行`);
      continue;
    }
    const replayedLoops = state.loopsByRound.get(rp.roundNumber) ?? [];
    const parsed = parseRoundNotationText(lineText, std);
    compareParsedNotationToRoundProgram(parsed, rp, replayedLoops, stdLabel, errors);
  }

  // Build expected structural split & merge events strictly from program instructions
  interface ExpectedSplit {
    bridgeId: string;
    triggerRound: number;
    parentRoundNumber: number;
    bridgeChains: number;
    children: Array<{
      childBranchId: number;
      bridgeRole: 'create' | 'consume_back';
      parentStitchIndices: number[];
    }>;
  }
  interface ExpectedMerge {
    bridgeId: string;
    triggerRound: number;
    targetBranchId: number;
    parentBranchIds: number[];
    parentRoundNumbers: number[];
    bridgeChains: number;
  }

  const splitByBridge = new Map<string, ExpectedSplit>();
  const expectedMerges: ExpectedMerge[] = [];

  for (const rp of program.rounds) {
    for (const inst of rp.instructions) {
      if (inst.op === 'split_branch') {
        const existing = splitByBridge.get(inst.bridgeId);
        const childEntry = {
          childBranchId: inst.childBranchId,
          bridgeRole: inst.bridgeRole,
          parentStitchIndices: [...inst.parentStitchIndices],
        };
        if (existing) {
          existing.triggerRound = Math.min(existing.triggerRound, rp.roundNumber);
          existing.children.push(childEntry);
        } else {
          splitByBridge.set(inst.bridgeId, {
            bridgeId: inst.bridgeId,
            triggerRound: rp.roundNumber,
            parentRoundNumber: inst.parentRoundNumber,
            bridgeChains: inst.bridgeChains,
            children: [childEntry],
          });
        }
      } else if (inst.op === 'merge_branches') {
        expectedMerges.push({
          bridgeId: inst.bridgeId,
          triggerRound: rp.roundNumber,
          targetBranchId: inst.targetBranchId,
          parentBranchIds: [...inst.parentBranchIds],
          parentRoundNumbers: [...inst.parentRoundNumbers],
          bridgeChains: inst.bridgeChains,
        });
      }
    }
  }

  const matchedNoteIndices = new Set<number>();

  // Strict Split structural-note verification
  for (const expSplit of splitByBridge.values()) {
    const candidates = parsedEventNotes
      .map((note, idx) => ({ note, idx }))
      .filter(({ note }) => note.roundNumber === expSplit.triggerRound && note.text.includes('承接'));

    if (candidates.length === 0) {
      errors.push(
        `${stdLabel}: 缺少 R${expSplit.triggerRound} 前的分叉结构节点说明（桥 ${expSplit.bridgeId}，须明确父针集合、分支编号与 ${expSplit.bridgeChains}ch 链桥）`,
      );
      continue;
    }
    if (candidates.length > 1) {
      errors.push(`${stdLabel}: R${expSplit.triggerRound} 前存在重复的分叉结构节点说明`);
    }

    const { note, idx } = candidates[0];
    matchedNoteIndices.add(idx);

    if (!hasExactRoundToken(note.text, expSplit.parentRoundNumber)) {
      errors.push(
        `${stdLabel}: R${expSplit.triggerRound} 分叉说明缺少父圈标识 R${expSplit.parentRoundNumber}`,
      );
    }

    // Check every chain count in the split note strictly equals expected bridgeChains
    const allSplitChCounts = extractExactChainCounts(note.text);
    if (allSplitChCounts.length === 0) {
      errors.push(
        `${stdLabel}: R${expSplit.triggerRound} 分叉说明缺少 ${expSplit.bridgeChains}ch 链桥数量`,
      );
    } else if (allSplitChCounts.some((c) => c !== expSplit.bridgeChains)) {
      errors.push(
        `${stdLabel}: R${expSplit.triggerRound} 分叉说明链桥针数 (${allSplitChCounts.join(',')}ch) 与程序 (${expSplit.bridgeChains}ch) 不一致`,
      );
    }

    const clauses = note.text.split(/[；;]/).map((c) => c.trim()).filter(Boolean);

    for (const child of expSplit.children) {
      const clause = clauses.find((c) => hasExactBranchToken(c, child.childBranchId));
      if (!clause) {
        errors.push(
          `${stdLabel}: R${expSplit.triggerRound} 分叉说明缺少子分支 B${child.childBranchId} 的分配条款`,
        );
        continue;
      }

      // Verify exact chain bridge count inside this child's clause
      const clauseCh = extractExactChainCounts(clause);
      if (clauseCh.length === 0 || clauseCh.some((c) => c !== expSplit.bridgeChains)) {
        errors.push(
          `${stdLabel}: R${expSplit.triggerRound} 分支 B${child.childBranchId} 条款链桥数 (${clauseCh.join(',') || '缺失'}ch) 与程序 (${expSplit.bridgeChains}ch) 不一致`,
        );
      }

      // Verify exact parent round and exact ordered parent stitch sequence inside "承接 R{p} ..."
      const inheritMatch = clause.match(/承接\s*R(\d+)\s+([^+，,。]+?)(?=（(?:跨圈首尾，)?共\s*\d+\s*针）|\s*\+|\s*，|$)/);
      if (!inheritMatch) {
        errors.push(
          `${stdLabel}: R${expSplit.triggerRound} 分支 B${child.childBranchId} 缺少合法的父针范围声明（承接 R${expSplit.parentRoundNumber} 第...针）`,
        );
        continue;
      }
      const parsedParentRound = Number(inheritMatch[1]);
      if (parsedParentRound !== expSplit.parentRoundNumber) {
        errors.push(
          `${stdLabel}: R${expSplit.triggerRound} 分支 B${child.childBranchId} 承接父圈 R${parsedParentRound} 与程序 R${expSplit.parentRoundNumber} 不一致`,
        );
      }
      const parsedSeq = parseStitchIndexSequenceFromClause(inheritMatch[2]);
      const seqMatches =
        parsedSeq.length === child.parentStitchIndices.length &&
        parsedSeq.every((v, k) => v === child.parentStitchIndices[k]);
      if (!seqMatches) {
        errors.push(
          `${stdLabel}: R${expSplit.triggerRound} 分支 B${child.childBranchId} 父针集合 [${parsedSeq.join(',')}] 与程序真实父针 [${child.parentStitchIndices.join(',')}] 不一致`,
        );
      }

      // Verify exact re-attach stitch index for secondary (consume_back) branches
      if (child.bridgeRole === 'consume_back') {
        const reattachMatch = clause.match(/于\s*R(\d+)\s*第\s*(\d+)\s*针处重新接线/);
        const expectedStart = child.parentStitchIndices[0];
        if (!reattachMatch) {
          errors.push(
            `${stdLabel}: R${expSplit.triggerRound} 分支 B${child.childBranchId} 缺少重新接线针位说明（应为 R${expSplit.parentRoundNumber} 第 ${expectedStart} 针）`,
          );
        } else {
          const rRound = Number(reattachMatch[1]);
          const rStitch = Number(reattachMatch[2]);
          if (rRound !== expSplit.parentRoundNumber || rStitch !== expectedStart) {
            errors.push(
              `${stdLabel}: R${expSplit.triggerRound} 分支 B${child.childBranchId} 重新接线位置 R${rRound} 第 ${rStitch} 针 与程序 R${expSplit.parentRoundNumber} 第 ${expectedStart} 针 不一致`,
            );
          }
        }
      }
    }
  }

  // Strict Merge structural-note verification
  for (const expMerge of expectedMerges) {
    const candidates = parsedEventNotes
      .map((note, idx) => ({ note, idx }))
      .filter(
        ({ note }) =>
          note.roundNumber === expMerge.triggerRound &&
          (note.text.includes('合并为') || note.text.includes('桥接')),
      );

    if (candidates.length === 0) {
      errors.push(
        `${stdLabel}: 缺少 R${expMerge.triggerRound} 前的合流结构节点说明（桥 ${expMerge.bridgeId}）`,
      );
      continue;
    }
    if (candidates.length > 1) {
      errors.push(`${stdLabel}: R${expMerge.triggerRound} 前存在重复的合流结构节点说明`);
    }

    const { note, idx } = candidates[0];
    matchedNoteIndices.add(idx);

    if (!hasExactBranchToken(note.text, expMerge.targetBranchId)) {
      errors.push(
        `${stdLabel}: R${expMerge.triggerRound} 合流说明缺少目标分支 B${expMerge.targetBranchId}`,
      );
    }
    if (!hasExactRoundToken(note.text, expMerge.triggerRound)) {
      errors.push(
        `${stdLabel}: R${expMerge.triggerRound} 合流说明缺少目标圈号 R${expMerge.triggerRound}`,
      );
    }
    for (let i = 0; i < expMerge.parentBranchIds.length; i++) {
      const pBid = expMerge.parentBranchIds[i];
      const pRound = expMerge.parentRoundNumbers[i];
      if (!hasExactBranchToken(note.text, pBid)) {
        errors.push(
          `${stdLabel}: R${expMerge.triggerRound} 合流说明缺少来源分支 B${pBid}`,
        );
      }
      if (pRound > 0 && !hasExactRoundToken(note.text, pRound)) {
        errors.push(
          `${stdLabel}: R${expMerge.triggerRound} 合流说明缺少来源圈号 R${pRound}`,
        );
      }
    }

    const mergeBridgeCounts = extractExactMergeBridgeCounts(note.text);
    if (mergeBridgeCounts.length === 0) {
      errors.push(
        `${stdLabel}: R${expMerge.triggerRound} 合流说明缺少 ${expMerge.bridgeChains} 针引拔/链桥指令`,
      );
    } else if (mergeBridgeCounts.some((c) => c !== expMerge.bridgeChains)) {
      errors.push(
        `${stdLabel}: R${expMerge.triggerRound} 合流说明桥接针数 (${mergeBridgeCounts.join(',')}) 与程序 (${expMerge.bridgeChains}) 不一致`,
      );
    }
  }

  // Reject any unmatched/spurious structural notes (catches stripped/malformed or duplicate notes)
  for (let i = 0; i < parsedEventNotes.length; i++) {
    if (!matchedNoteIndices.has(i)) {
      errors.push(
        `${stdLabel}: 存在未对应任何程序分叉/合流指令或格式不完整的结构节点说明（R${parsedEventNotes[i].roundNumber} 前）`,
      );
    }
  }
}

/**
 * LAYER C: Independent Tutorial / Notation Consistency Verification.
 *
 * Independently parses CN and US round text (and optional exported Markdown documents)
 * back into atomic stitch operations and verifies exact stitch-by-stitch fidelity against
 * the replayed `CrochetProgram`.
 */
export function verifyExportedTutorialAgainstProgram(
  program: CrochetProgram,
  state: ReplayState,
  pattern?: CrochetPatternResult,
  exportedMarkdown?: { cn?: string; us?: string },
): ReplayLayerResult {
  const errors: string[] = [];

  if (pattern) {
    if (pattern.rounds.length !== program.rounds.length) {
      errors.push(
        `图解圈数 (${pattern.rounds.length}) 与程序圈数 (${program.rounds.length}) 不一致`,
      );
    }
    const minLen = Math.min(pattern.rounds.length, program.rounds.length);
    for (let idx = 0; idx < minLen; idx++) {
      const rp = program.rounds[idx];
      const rd = pattern.rounds[idx];
      const replayedLoops = state.loopsByRound.get(rp.roundNumber) ?? [];

      const parsedCn = parseRoundNotationText(rd.cnText, 'cn');
      compareParsedNotationToRoundProgram(parsedCn, rp, replayedLoops, 'CN图解', errors);

      const parsedUs = parseRoundNotationText(rd.usText, 'us');
      compareParsedNotationToRoundProgram(parsedUs, rp, replayedLoops, 'US图解', errors);

      if (errors.length >= 24) {
        errors.push('已达到图解解析差异上限，后续差异已省略');
        break;
      }
    }
  }

  if (exportedMarkdown?.cn !== undefined) {
    verifyMarkdownDocumentAgainstProgram(exportedMarkdown.cn, 'cn', program, state, errors);
  }
  if (exportedMarkdown?.us !== undefined) {
    verifyMarkdownDocumentAgainstProgram(exportedMarkdown.us, 'us', program, state, errors);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Unified 3-Layer Independent Virtual-Crocheter Replay Verifier (M3.2.1 / V4):
 * - Layer A: `verifyProgramSelfValidity(program)`
 * - Layer B: `verifyProgramAgainstDesign(program, state, patternForCrossCheck)`
 * - Layer C: `verifyExportedTutorialAgainstProgram(program, state, patternForCrossCheck, exportedMarkdown)`
 */
export function replayAndVerifyCrochetProgram(
  program: CrochetProgram,
  patternForCrossCheck?: CrochetPatternResult,
  exportedMarkdown?: { cn?: string; us?: string },
): CrochetReplayReport {
  const layerA = verifyProgramSelfValidity(program);
  const layerB: ReplayLayerResult = patternForCrossCheck
    ? verifyProgramAgainstDesign(program, layerA.state, patternForCrossCheck)
    : { valid: true, errors: [] };
  const layerC: ReplayLayerResult =
    patternForCrossCheck || exportedMarkdown
      ? verifyExportedTutorialAgainstProgram(program, layerA.state, patternForCrossCheck, exportedMarkdown)
      : { valid: true, errors: [] };

  const allErrors = [...layerA.errors, ...layerB.errors, ...layerC.errors];

  return {
    valid: layerA.valid && layerB.valid && layerC.valid,
    errors: allErrors,
    selfValidity: { valid: layerA.valid, errors: layerA.errors },
    designConsistency: layerB,
    tutorialConsistency: layerC,
    roundsReplayed: layerA.roundsReplayed,
    totalStitchesProduced: layerA.totalStitchesProduced,
    totalParentConsumed: layerA.totalParentConsumed,
    splitChecksPassed: layerA.splitChecksPassed,
    mergeChecksPassed: layerA.mergeChecksPassed,
    bridgesVerified: layerA.bridgesVerified,
    openEndBranches: layerA.openEndBranches,
    openEndStitches: layerA.openEndStitches,
    notationConsistencyPassed: layerC.valid,
  };
}
