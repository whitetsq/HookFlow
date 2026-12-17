import assert from 'node:assert/strict';
import test from 'node:test';
import { auditCrochetCraft } from './craftAudit';
import { compilePresetModel } from './crochetEngine';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from './crochetProgram';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { PRESET_MODELS, YARN_GAUGES } from './presets';
import {
  buildBranchingBunnyObj,
  buildHandledMugObj,
  buildStandingBearObj,
} from './sampleMeshes';
import type { CrochetProgram, GrowthDirection, RoundJoinMode } from './types';

function cloneProgram(program: CrochetProgram): CrochetProgram {
  return JSON.parse(JSON.stringify(program)) as CrochetProgram;
}

test('M3.1-1: Independent replay verifier validates all 5 presets across bottom-up/top-down and spiral/joined modes (20 combos)', () => {
  const directions: GrowthDirection[] = ['bottom-up', 'top-down'];
  const joinModes: RoundJoinMode[] = ['spiral', 'joined'];
  let verifiedCount = 0;

  for (const preset of PRESET_MODELS) {
    for (const dir of directions) {
      for (const joinMode of joinModes) {
        const res = compilePresetModel(
          preset,
          YARN_GAUGES[1],
          preset.heightCm,
          true,
          dir,
          undefined,
          undefined,
          joinMode,
          undefined,
        );
        assert.ok(res.program, `${preset.id} (${dir}, ${joinMode}) must attach CrochetProgram`);
        assert.ok(
          res.replayVerification,
          `${preset.id} (${dir}, ${joinMode}) must attach replayVerification`,
        );
        assert.equal(
          res.replayVerification.valid,
          true,
          `${preset.id} (${dir}, ${joinMode}) replay errors: ${res.replayVerification.errors.join(' | ')}`,
        );
        assert.equal(res.replayVerification.notationConsistencyPassed, true);
        assert.equal(res.replayVerification.totalStitchesProduced, res.totalStitches);
        assert.equal(res.replayVerification.roundsReplayed, res.rounds.length);

        if (joinMode === 'joined' && res.program.rounds.length > 1) {
          const r2 = res.program.rounds[1];
          assert.ok(
            r2.instructions.some((i) => i.op === 'turning_chain' && i.joinSlipStitch),
            `${preset.id} joined mode R2 must emit turning_chain`,
          );
        }
        verifiedCount++;
      }
    }
  }
  assert.equal(verifiedCount, 20);
});

test('M3.1-2: Independent replay verifier validates all 54 benchmark multi-branch combinations (split partitions, merges, notation parity)', () => {
  const models = [
    { name: 'BranchingBunny.obj', obj: buildBranchingBunnyObj(), openTop: false, heights: [8, 12, 16] },
    { name: 'HandledMug.obj', obj: buildHandledMugObj(), openTop: true, heights: [8, 12, 22] },
    { name: 'StandingBear.obj', obj: buildStandingBearObj(), openTop: false, heights: [8, 16, 22] },
  ];
  const directions: GrowthDirection[] = ['bottom-up', 'top-down'];

  let comboCount = 0;
  let totalSplitChecks = 0;
  let totalMergeChecks = 0;

  for (const m of models) {
    const { vertices, triangles } = parseObjTriangles(m.obj);
    for (const h of m.heights) {
      const summary = analyzeMeshForCrochet(m.name, 'obj', vertices, triangles, h, '#D97757');
      for (const gauge of YARN_GAUGES) {
        for (const dir of directions) {
          const res = compileMeshGeodesicReeb(
            summary,
            gauge,
            h,
            true,
            dir,
            '#D97757',
            m.openTop,
          )!;
          assert.ok(res, `${m.name} ${h}cm ${gauge.id} ${dir} must compile`);
          const replay = res.replayVerification!;
          assert.ok(replay, 'replayVerification must be attached');
          assert.equal(
            replay.valid,
            true,
            `${m.name} ${h}cm ${gauge.id} ${dir} replay failed: ${replay.errors.join(' | ')}`,
          );
          assert.equal(replay.notationConsistencyPassed, true);
          assert.equal(replay.totalStitchesProduced, res.totalStitches);
          assert.equal(replay.roundsReplayed, res.rounds.length);
          totalSplitChecks += replay.splitChecksPassed;
          totalMergeChecks += replay.mergeChecksPassed;
          comboCount++;
        }
      }
    }
  }

  assert.equal(comboCount, 54);
  assert.ok(totalSplitChecks >= 90, `Expected >= 90 split branch replay checks, got ${totalSplitChecks}`);
  assert.ok(totalMergeChecks >= 36, `Expected >= 36 merge replay checks, got ${totalMergeChecks}`);
});

test('M3.1-3: User-edited compound asymmetric inc (FLO + 2 colors + hdc/sc) and joined rounds replay cleanly', () => {
  const base = compilePresetModel(PRESET_MODELS[0], YARN_GAUGES[1], 12, true, 'bottom-up');
  // Find an inc pair on R3
  const r3 = base.rounds[2];
  let incPair: [number, number] | null = null;
  let cursor = 0;
  for (const op of r3.operations) {
    if (op === 'inc') {
      incPair = [r3.stitches[cursor].id, r3.stitches[cursor + 1].id];
      break;
    }
    cursor += 1;
  }
  assert.ok(incPair, 'R3 should contain an increase pair');
  const [arm1Id, arm2Id] = incPair;
  const r4BloOverrides: Record<number, 'BLO'> = {};
  for (const st of base.rounds[3].stitches) {
    r4BloOverrides[st.id] = 'BLO';
  }

  const edited = compilePresetModel(
    PRESET_MODELS[0],
    YARN_GAUGES[1],
    12,
    true,
    'bottom-up',
    { [arm1Id]: '#C84B31', [arm2Id]: '#2D5A7B' },
    { [arm1Id]: 'hdc', [arm2Id]: 'sc' },
    'joined',
    { ...r4BloOverrides, [arm2Id]: 'FLO' },
  );

  assert.equal(
    edited.replayVerification?.valid,
    true,
    `Edited pattern replay failed: ${edited.replayVerification?.errors.join(' | ')}`,
  );
  assert.equal(edited.replayVerification?.notationConsistencyPassed, true);

  const progR3 = edited.program!.rounds[2];
  const compoundInc = progR3.instructions.find(
    (inst) =>
      inst.op === 'work_inc' &&
      inst.arms[0].heightOp === 'hdc' &&
      inst.arms[1].heightOp === 'sc' &&
      inst.arms[1].anchor === 'FLO' &&
      inst.arms[0].color.toLowerCase() === '#c84b31' &&
      inst.arms[1].color.toLowerCase() === '#2d5a7b',
  );
  assert.ok(compoundInc, 'Compiled CrochetProgram must preserve independent two-arm compound inc semantics');
});

test('M3.1-4: Negative fault-injection — independent verifier catches orphan stitches, over-consumption, split overlap, missing split slots, broken merges, and notation lies', () => {
  const { vertices, triangles } = parseObjTriangles(buildHandledMugObj());
  const summary = analyzeMeshForCrochet('Mug.obj', 'obj', vertices, triangles, 12, '#D97757');
  const mug = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 12, true, 'bottom-up', '#D97757', true)!;
  const cleanProgram = compileCrochetProgram(mug);
  assert.equal(replayAndVerifyCrochetProgram(cleanProgram, mug).valid, true);

  // Fault A: Drop 1 work_stitch on R3 -> orphan unconsumed parent stitch
  const faultOrphan = cloneProgram(cleanProgram);
  const r3Idx = faultOrphan.rounds[2].instructions.findIndex((i) => i.op === 'work_stitch' || i.op === 'work_inc');
  assert.ok(r3Idx >= 0);
  faultOrphan.rounds[2].instructions.splice(r3Idx, 1);
  const resOrphan = replayAndVerifyCrochetProgram(faultOrphan);
  assert.equal(resOrphan.valid, false, 'Must reject unconsumed orphan parent stitch');
  assert.ok(resOrphan.errors.some((e) => e.includes('父针消耗不守恒')));

  // Fault B: Add an extra work_stitch on R3 -> over-consuming parent stitch pool
  const faultOver = cloneProgram(cleanProgram);
  faultOver.rounds[2].instructions.push({
    op: 'work_stitch',
    stitch: { heightOp: 'sc', anchor: 'both', color: '#D97757', isColorOverride: false },
    consumes: 1,
    produces: 1,
  });
  const resOver = replayAndVerifyCrochetProgram(faultOver);
  assert.equal(resOver.valid, false, 'Must reject over-consumption of parent stitch pool');
  assert.ok(resOver.errors.some((e) => e.includes('父针消耗不守恒')));

  // Fault C: Overlap two split child branches on the same parent stitch index
  const faultOverlap = cloneProgram(cleanProgram);
  const splitRounds = faultOverlap.rounds.filter((r) => r.instructions.some((i) => i.op === 'split_branch'));
  assert.equal(splitRounds.length, 2, 'Mug must have 2 split child branches');
  const sp0 = splitRounds[0].instructions.find((i) => i.op === 'split_branch')!;
  const sp1 = splitRounds[1].instructions.find((i) => i.op === 'split_branch')!;
  if (sp0.op === 'split_branch' && sp1.op === 'split_branch') {
    sp1.parentStitchIndices.push(sp0.parentStitchIndices[0]);
  }
  const resOverlap = replayAndVerifyCrochetProgram(faultOverlap);
  assert.equal(resOverlap.valid, false, 'Must reject overlapping parent stitch claim at split');
  assert.ok(resOverlap.errors.some((e) => e.includes('分叉重叠冲突')));

  // Fault D: Drop 1 parent stitch from a split child branch -> incomplete parent partition
  const faultMissingSplit = cloneProgram(cleanProgram);
  const splitRoundMissing = faultMissingSplit.rounds.find((r) =>
    r.instructions.some((i) => i.op === 'split_branch'),
  )!;
  const spMiss = splitRoundMissing.instructions.find((i) => i.op === 'split_branch')!;
  if (spMiss.op === 'split_branch') {
    spMiss.parentStitchIndices.pop();
  }
  const resMissingSplit = replayAndVerifyCrochetProgram(faultMissingSplit);
  assert.equal(resMissingSplit.valid, false, 'Must reject incomplete split partition leaving orphan parent stitch');
  assert.ok(resMissingSplit.errors.some((e) => e.includes('孤立父针')));

  // Fault E: Corrupt merge_branches to omit one parent branch
  const faultMerge = cloneProgram(cleanProgram);
  const mergeRound = faultMerge.rounds.find((r) => r.instructions.some((i) => i.op === 'merge_branches'))!;
  const mg = mergeRound.instructions.find((i) => i.op === 'merge_branches')!;
  if (mg.op === 'merge_branches') {
    mg.parentBranchIds.pop();
    mg.parentRoundNumbers.pop();
  }
  const resMerge = replayAndVerifyCrochetProgram(faultMerge);
  assert.equal(resMerge.valid, false, 'Must reject malformed merge missing a parent branch');
  assert.ok(resMerge.errors.some((e) => e.includes('合流指令至少需要 2 条父分支')));

  // Fault F: Corrupt CN notation bracket count while program is intact -> notation lie caught!
  const fakePattern = {
    ...mug,
    rounds: mug.rounds.map((rd, idx) =>
      idx === 4 ? { ...rd, cnText: rd.cnText.replace(/\[\d+\]\s*$/, '[999]') } : rd,
    ),
  };
  const resLie = replayAndVerifyCrochetProgram(cleanProgram, fakePattern);
  assert.equal(resLie.valid, false, 'Must catch CN text stitch count lying vs replayed program');
  assert.equal(resLie.notationConsistencyPassed, false);
  assert.ok(resLie.errors.some((e) => e.includes('中文图解针数')));

  // Also verify craftAudit surfaces program_replay_error when replayVerification fails
  const auditedBroken = auditCrochetCraft({
    ...mug,
    replayVerification: resOrphan,
  });
  assert.equal(auditedBroken.passed, false);
  assert.ok(auditedBroken.issues.some((i) => i.code === 'program_replay_error'));
});

test('M3.2-1: Open-top HandledMug bottom-up across all 9 height/gauge combos finishes at an open rim and starts from smooth center Magic Ring', () => {
  const { vertices, triangles } = parseObjTriangles(buildHandledMugObj());
  const heights = [8, 12, 22];

  for (const h of heights) {
    const summary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, h, '#D97757');
    for (const gauge of YARN_GAUGES) {
      const res = compileMeshGeodesicReeb(summary, gauge, h, true, 'bottom-up', '#D97757', true)!;
      const firstRound = res.rounds[0];
      const lastRound = res.rounds[res.rounds.length - 1];

      assert.equal(res.csn.block1_metadata.foundationMode, 'magic_ring');
      assert.ok(
        firstRound.stitchCount >= 6 && firstRound.stitchCount <= 12,
        `Mug ${h}cm ${gauge.id} R1 must start as center Magic Ring (6..12), got ${firstRound.stitchCount}`,
      );
      assert.ok(
        lastRound.stitchCount >= 20,
        `Open-top Mug ${h}cm ${gauge.id} must finish at open rim (>=20 sts, not closed lid), got ${lastRound.stitchCount}`,
      );
      assert.ok(
        res.csn.block2_structures.openLoops.length >= 20,
        `Open-top Mug ${h}cm ${gauge.id} openLoops must represent open rim (>=20), got ${res.csn.block2_structures.openLoops.length}`,
      );
    }
  }

  // Standard 12cm 3.5mm mug bottom-up must have zero ruffle_risk and pass craftAudit cleanly
  const stdSummary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, 12, '#D97757');
  const stdMug = compileMeshGeodesicReeb(stdSummary, YARN_GAUGES[1], 12, true, 'bottom-up', '#D97757', true)!;
  assert.equal(
    stdMug.craftAudit?.issues.some((i) => i.code === 'ruffle_risk'),
    false,
    'Center Magic Ring flat base must eliminate bottom ruffle_risk on 12cm 3.5mm mug',
  );
  assert.equal(stdMug.craftAudit?.passed, true, 'Standard 12cm 3.5mm mug should pass craftAudit with zero warnings');
});

test('M3.2-2: Open-rim cap trimming strictly respects openTop toggle (closed mode closes lid; top-down starts open rim & closes base)', () => {
  const { vertices, triangles } = parseObjTriangles(buildHandledMugObj());
  const summary = analyzeMeshForCrochet('HandledMug.obj', 'obj', vertices, triangles, 12, '#D97757');

  const closedMug = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 12, true, 'bottom-up', '#D97757', false)!;
  const closedLast = closedMug.rounds[closedMug.rounds.length - 1];
  assert.ok(
    closedLast.stitchCount <= 12,
    `Closed-top Mug (openTop=false) must still close the top lid (<=12 sts), got ${closedLast.stitchCount}`,
  );
  assert.equal(closedMug.replayVerification?.valid, true);

  const topDownMug = compileMeshGeodesicReeb(summary, YARN_GAUGES[1], 12, true, 'top-down', '#D97757', true)!;
  assert.equal(topDownMug.csn.block1_metadata.foundationMode, 'open_chain');
  assert.ok(
    topDownMug.rounds[0].stitchCount >= 30,
    `Top-down open-rim Mug must start at full open rim (>=30 sts), got ${topDownMug.rounds[0].stitchCount}`,
  );
  assert.ok(
    topDownMug.rounds[topDownMug.rounds.length - 1].stitchCount <= 12,
    `Top-down open-rim Mug must close cleanly at bottom center (<=12 sts), got ${topDownMug.rounds[topDownMug.rounds.length - 1].stitchCount}`,
  );
  assert.equal(topDownMug.replayVerification?.valid, true);
});
