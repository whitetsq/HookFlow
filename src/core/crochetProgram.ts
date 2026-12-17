import type {
  BranchAttachment,
  CrochetPatternResult,
  CrochetProgram,
  CrochetProgramInstruction,
  CrochetReplayReport,
  CrochetRound,
  CrochetRoundProgram,
  ProgramStitchSpec,
  StitchAnchor,
  StitchHeightOp,
  StitchNode,
  TopologyEvent,
} from './types';

const VALID_HEIGHT_OPS = new Set<StitchHeightOp>(['slst', 'sc', 'hdc', 'dc']);
const VALID_ANCHORS = new Set<StitchAnchor>(['both', 'BLO', 'FLO']);

function stitchToSpec(st: StitchNode): ProgramStitchSpec {
  return {
    heightOp: st.heightOp,
    anchor: st.anchor ?? 'both',
    color: st.color,
    isColorOverride: Boolean(st.hasColorOverride),
  };
}

function resolveTurningChains(stitches: StitchNode[]): 1 | 2 | 3 {
  let hasDc = false;
  let hasHdc = false;
  for (const st of stitches) {
    if (st.heightOp === 'dc') {
      hasDc = true;
      break;
    }
    if (st.heightOp === 'hdc') {
      hasHdc = true;
    }
  }
  if (hasDc) return 3;
  if (hasHdc) return 2;
  return 1;
}

/**
 * Compile a CrochetPatternResult into an explicit, self-contained atomic hand-crochet
 * instruction program (`HookFlow-Program-v1`).
 *
 * Unlike CSN Block 2 graph edges, this program describes the exact sequence of actions
 * a human crocheter executes step-by-step (magic ring / open chain, branch split/reattach,
 * branch merge, turning chain + slip stitch join, sc / inc (two independent arms) / dec).
 */
export function compileCrochetProgram(pattern: CrochetPatternResult): CrochetProgram {
  const events = pattern.csn.block2_structures.events ?? [];
  const defaultJoinMode = pattern.csn.block1_metadata.roundJoinMode ?? 'spiral';

  // Index split attachments by childBranchId so the first round of each child branch
  // declares the exact parent round & 1-based cyclic parent stitch indices it works into.
  const splitByChildBranch = new Map<
    number,
    { event: TopologyEvent; attachment: BranchAttachment }
  >();
  for (const ev of events) {
    if (ev.kind === 'split' && ev.attachments) {
      for (const att of ev.attachments) {
        if (!splitByChildBranch.has(att.childBranchId)) {
          splitByChildBranch.set(att.childBranchId, { event: ev, attachment: att });
        }
      }
    }
  }

  // Index merge events by (targetBranchId, roundNumber)
  const mergeByTargetRound = new Map<string, TopologyEvent>();
  for (const ev of events) {
    if (ev.kind === 'merge') {
      mergeByTargetRound.set(`${ev.branchId}:${ev.roundNumber}`, ev);
    }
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
    const isSeedRound = rd.prevStitchCount === 0 && rd.stitches.every((s) => s.parentIds.length === 0);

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
          instructions.push({
            op: 'merge_branches',
            parentRoundNumbers,
            parentBranchIds,
            targetBranchId: branchId,
            targetBranchLabel: branchLabel,
            bridgeChains: mergeEv.bridgeStitches ?? 2,
          });
        } else {
          const splitEntry = splitByChildBranch.get(branchId);
          if (splitEntry) {
            instructions.push({
              op: 'split_branch',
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

function extractBracketCountCn(cnText: string): number | null {
  const m = cnText.match(/\[(\d+)\]\s*$/);
  return m ? Number(m[1]) : null;
}

function extractBracketCountUs(usText: string): number | null {
  const m = usText.match(/\((\d+)\)\s*$/);
  return m ? Number(m[1]) : null;
}

function isAsymmetricInc(arms: [ProgramStitchSpec, ProgramStitchSpec]): boolean {
  const [a, b] = arms;
  return (
    a.heightOp !== b.heightOp ||
    a.anchor !== b.anchor ||
    a.color.toLowerCase() !== b.color.toLowerCase() ||
    a.isColorOverride !== b.isColorOverride
  );
}

/**
 * Independent Virtual-Crocheter Replay Verifier (M3.1).
 *
 * Executes ONLY the explicit `CrochetProgram` instructions without trusting
 * `csn.block2_structures.loops`, `loopEdges`, or `validateCrochetGraph`.
 *
 * Strictly verifies:
 * 1. Exact parent-stitch accounting on every round (zero orphan parent stitches, zero over-consumption).
 * 2. Disjoint and 100% complete parent-round partitioning across all branch splits.
 * 3. Complete live-branch consumption across all branch merges.
 * 4. Valid atomic stitch specs (heightOp, anchor, real hex yarn color).
 * 5. Optional independent cross-check against human-readable CN/US round notation
 *    (`[N]` / `(N)` stitch count, BLO/FLO markers, joined-round markers, asymmetric compound `inc`).
 */
export function replayAndVerifyCrochetProgram(
  program: CrochetProgram,
  patternForCrossCheck?: CrochetPatternResult,
): CrochetReplayReport {
  const errors: string[] = [];

  if (!program || program.schemaVersion !== 'HookFlow-Program-v1' || !Array.isArray(program.rounds)) {
    return {
      valid: false,
      errors: ['无效的钩针操作程序结构'],
      roundsReplayed: 0,
      totalStitchesProduced: 0,
      totalParentConsumed: 0,
      splitChecksPassed: 0,
      mergeChecksPassed: 0,
      openEndBranches: 0,
      openEndStitches: 0,
      notationConsistencyPassed: false,
    };
  }

  // Live top-edge open stitch pool per active branch
  const liveByBranch = new Map<number, { roundNumber: number; slotCount: number }>();
  // History of every executed round for split lookups
  const executedRounds = new Map<number, { branchId: number; slotCount: number }>();
  // Split parent rounds tracked for disjointness + 100% partition completeness
  const splitParentClaims = new Map<
    number,
    { branchId: number; slotCount: number; claimedByChild: Map<number, number> }
  >();

  let totalStitchesProduced = 0;
  let totalParentConsumed = 0;
  let splitChecksPassed = 0;
  let mergeChecksPassed = 0;
  let notationConsistencyPassed = true;

  for (let idx = 0; idx < program.rounds.length; idx++) {
    const rp = program.rounds[idx];
    const expectedRoundNumber = idx + 1;
    if (rp.roundNumber !== expectedRoundNumber) {
      errors.push(`圈号不连续：期望 R${expectedRoundNumber}，实际为 R${rp.roundNumber}`);
    }

    const seedInsts = rp.instructions.filter(
      (i) => i.op === 'magic_ring' || i.op === 'open_chain_ring',
    );
    const splitInsts = rp.instructions.filter((i) => i.op === 'split_branch');
    const mergeInsts = rp.instructions.filter((i) => i.op === 'merge_branches');
    const turningInsts = rp.instructions.filter((i) => i.op === 'turning_chain');
    const workInsts = rp.instructions.filter(
      (i) => i.op === 'work_stitch' || i.op === 'work_inc' || i.op === 'work_dec',
    );

    if (seedInsts.length > 1) {
      errors.push(`R${rp.roundNumber}: 包含多个起针指令`);
    }
    if (splitInsts.length > 1 || mergeInsts.length > 1 || (splitInsts.length > 0 && mergeInsts.length > 0)) {
      errors.push(`R${rp.roundNumber}: 同一圈不能同时包含多个分叉/合流拓扑指令`);
    }

    let produced = 0;
    let consumed = 0;
    let activeParentPoolSize = 0;
    const allRoundSpecs: ProgramStitchSpec[] = [];
    let hasAsymmetricCompoundInc = false;

    if (seedInsts.length === 1) {
      const seed = seedInsts[0];
      if (workInsts.length > 0 || splitInsts.length > 0 || mergeInsts.length > 0) {
        errors.push(`R${rp.roundNumber}: 起针圈不应混入非起针/拓扑消耗指令`);
      }
      if (rp.expectedParentStitches !== 0) {
        errors.push(`R${rp.roundNumber}: 起针圈 expectedParentStitches 应为 0，实际 ${rp.expectedParentStitches}`);
      }
      if (seed.count < 3 || seed.count !== seed.stitches.length) {
        errors.push(`R${rp.roundNumber}: 起针针数声明 (${seed.count}) 与针目明细 (${seed.stitches.length}) 不一致`);
      }
      for (let k = 0; k < seed.stitches.length; k++) {
        validateStitchSpec(seed.stitches[k], rp.roundNumber, `起针#${k + 1}`, errors);
        allRoundSpecs.push(seed.stitches[k]);
      }
      if (liveByBranch.has(rp.branchId)) {
        errors.push(`R${rp.roundNumber}: 分支 B${rp.branchId} 已存在活口，不能重复起针`);
      }
      produced = seed.stitches.length;
      consumed = 0;
      activeParentPoolSize = 0;
    } else {
      // Determine parent stitch pool from split, merge, or same-branch continuation
      if (splitInsts.length === 1) {
        const sp = splitInsts[0];
        const parentInfo = executedRounds.get(sp.parentRoundNumber);
        if (!parentInfo) {
          errors.push(`R${rp.roundNumber}: 分叉引用了尚未执行的父圈 R${sp.parentRoundNumber}`);
        } else {
          if (parentInfo.branchId !== sp.parentBranchId) {
            errors.push(
              `R${rp.roundNumber}: 分叉父分支不匹配（R${sp.parentRoundNumber} 属于 B${parentInfo.branchId}，指令声明 B${sp.parentBranchId}）`,
            );
          }
          // Retire parent branch from standard same-branch continuation once split begins
          liveByBranch.delete(parentInfo.branchId);

          let tracker = splitParentClaims.get(sp.parentRoundNumber);
          if (!tracker) {
            tracker = {
              branchId: parentInfo.branchId,
              slotCount: parentInfo.slotCount,
              claimedByChild: new Map<number, number>(),
            };
            splitParentClaims.set(sp.parentRoundNumber, tracker);
          }

          if (sp.parentStitchIndices.length === 0) {
            errors.push(`R${rp.roundNumber}: 分叉子分支 B${sp.childBranchId} 分配的父针集合为空`);
          }
          const localSeen = new Set<number>();
          for (const slot1 of sp.parentStitchIndices) {
            if (!Number.isInteger(slot1) || slot1 < 1 || slot1 > tracker.slotCount) {
              errors.push(
                `R${rp.roundNumber}: 分叉父针索引 #${slot1} 越界（R${sp.parentRoundNumber} 共 ${tracker.slotCount} 针）`,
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
            }
          }
          activeParentPoolSize = sp.parentStitchIndices.length;
          splitChecksPassed += 1;
        }
      } else if (mergeInsts.length === 1) {
        const mg = mergeInsts[0];
        if (mg.parentBranchIds.length < 2) {
          errors.push(`R${rp.roundNumber}: 合流指令至少需要 2 条父分支`);
        }
        let sumSlots = 0;
        const seenParents = new Set<number>();
        for (let k = 0; k < mg.parentBranchIds.length; k++) {
          const pBid = mg.parentBranchIds[k];
          const declaredRound = mg.parentRoundNumbers[k];
          if (seenParents.has(pBid)) {
            errors.push(`R${rp.roundNumber}: 合流重复引用父分支 B${pBid}`);
            continue;
          }
          seenParents.add(pBid);
          const live = liveByBranch.get(pBid);
          if (!live) {
            errors.push(`R${rp.roundNumber}: 合流引用的父分支 B${pBid} 无可用活口针目`);
            continue;
          }
          if (declaredRound > 0 && live.roundNumber !== declaredRound) {
            errors.push(
              `R${rp.roundNumber}: 合流父分支 B${pBid} 活口圈号为 R${live.roundNumber}，但指令声明 R${declaredRound}`,
            );
          }
          sumSlots += live.slotCount;
          liveByBranch.delete(pBid);
        }
        activeParentPoolSize = sumSlots;
        mergeChecksPassed += 1;
      } else {
        const live = liveByBranch.get(rp.branchId);
        if (!live) {
          errors.push(`R${rp.roundNumber}: 分支 B${rp.branchId} 缺少可承接的上一圈活口针目`);
        } else {
          activeParentPoolSize = live.slotCount;
        }
      }

      if (workInsts.length === 0) {
        errors.push(`R${rp.roundNumber}: 非起针圈缺少实际编织针法指令`);
      }

      for (let k = 0; k < workInsts.length; k++) {
        const wi = workInsts[k];
        if (wi.op === 'work_stitch') {
          validateStitchSpec(wi.stitch, rp.roundNumber, `op#${k + 1}`, errors);
          allRoundSpecs.push(wi.stitch);
          consumed += wi.consumes;
          produced += wi.produces;
        } else if (wi.op === 'work_inc') {
          validateStitchSpec(wi.arms[0], rp.roundNumber, `inc#${k + 1}.arm1`, errors);
          validateStitchSpec(wi.arms[1], rp.roundNumber, `inc#${k + 1}.arm2`, errors);
          if (isAsymmetricInc(wi.arms)) {
            hasAsymmetricCompoundInc = true;
          }
          allRoundSpecs.push(wi.arms[0], wi.arms[1]);
          consumed += wi.consumes;
          produced += wi.produces;
        } else if (wi.op === 'work_dec') {
          validateStitchSpec(wi.stitch, rp.roundNumber, `dec#${k + 1}`, errors);
          allRoundSpecs.push(wi.stitch);
          consumed += wi.consumes;
          produced += wi.produces;
        }
      }

      if (consumed !== activeParentPoolSize) {
        errors.push(
          `R${rp.roundNumber} (${rp.branchLabel}): 父针消耗不守恒 — 活口共 ${activeParentPoolSize} 针，实际消耗 ${consumed} 针`,
        );
      }
      if (rp.expectedParentStitches !== activeParentPoolSize) {
        errors.push(
          `R${rp.roundNumber}: 声明期望父针 ${rp.expectedParentStitches} 与回放活口 ${activeParentPoolSize} 不一致`,
        );
      }
      if (rp.consumedParentStitches !== consumed) {
        errors.push(
          `R${rp.roundNumber}: 声明消耗父针 ${rp.consumedParentStitches} 与指令合计 ${consumed} 不一致`,
        );
      }
    }

    if (rp.producedStitches !== produced) {
      errors.push(
        `R${rp.roundNumber}: 声明产出针数 ${rp.producedStitches} 与指令合计 ${produced} 不一致`,
      );
    }
    if (produced < 3) {
      errors.push(`R${rp.roundNumber}: 产出针数过少 (${produced})`);
    }

    liveByBranch.set(rp.branchId, { roundNumber: rp.roundNumber, slotCount: produced });
    executedRounds.set(rp.roundNumber, { branchId: rp.branchId, slotCount: produced });
    totalStitchesProduced += produced;
    totalParentConsumed += consumed;

    // Optional independent cross-check against written CN/US notation on the pattern
    if (patternForCrossCheck) {
      const rd = patternForCrossCheck.rounds[idx];
      if (!rd) {
        notationConsistencyPassed = false;
        errors.push(`R${rp.roundNumber}: 模式图解缺少对应圈数据`);
      } else {
        const cnCount = extractBracketCountCn(rd.cnText);
        const usCount = extractBracketCountUs(rd.usText);
        if (cnCount !== produced) {
          notationConsistencyPassed = false;
          errors.push(`R${rp.roundNumber}: 中文图解针数 [${cnCount}] 与回放产出 ${produced} 不一致`);
        }
        if (usCount !== produced) {
          notationConsistencyPassed = false;
          errors.push(`R${rp.roundNumber}: 英文图解针数 (${usCount}) 与回放产出 ${produced} 不一致`);
        }

        if (allRoundSpecs.length > 0) {
          const allBlo = allRoundSpecs.every((s) => s.anchor === 'BLO');
          const allFlo = allRoundSpecs.every((s) => s.anchor === 'FLO');
          if (allBlo && (!rd.cnText.includes('BLO') || !rd.usText.includes('BLO'))) {
            notationConsistencyPassed = false;
            errors.push(`R${rp.roundNumber}: 整圈 BLO 锚点未同步写入中英文图解`);
          }
          if (allFlo && (!rd.cnText.includes('FLO') || !rd.usText.includes('FLO'))) {
            notationConsistencyPassed = false;
            errors.push(`R${rp.roundNumber}: 整圈 FLO 锚点未同步写入中英文图解`);
          }
          if (
            hasAsymmetricCompoundInc &&
            (!rd.cnText.includes('同针目(') || !rd.usText.includes('in same st'))
          ) {
            notationConsistencyPassed = false;
            errors.push(`R${rp.roundNumber}: 复合双臂加针语义未同步写入中英文图解`);
          }
        }

        if (turningInsts.length > 0 && turningInsts[0].joinSlipStitch) {
          if (!rd.cnText.includes('引拔') || !rd.usText.toLowerCase().includes('sl st')) {
            notationConsistencyPassed = false;
            errors.push(`R${rp.roundNumber}: 引拔立起模式未同步写入中英文图解`);
          }
        }
      }
    }
  }

  // Post-replay check: every split parent round must have 100% of its 1..N slots claimed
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

  let openEndStitches = 0;
  for (const live of liveByBranch.values()) {
    openEndStitches += live.slotCount;
  }

  return {
    valid: errors.length === 0,
    errors,
    roundsReplayed: program.rounds.length,
    totalStitchesProduced,
    totalParentConsumed,
    splitChecksPassed,
    mergeChecksPassed,
    openEndBranches: liveByBranch.size,
    openEndStitches,
    notationConsistencyPassed,
  };
}
