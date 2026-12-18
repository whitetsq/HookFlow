import test from 'node:test';
import assert from 'node:assert/strict';
import { exportPatternMarkdown } from './crochetEngine';
import {
  compileCrochetProgram,
  replayAndVerifyCrochetProgram,
  verifyProgramSelfValidity,
} from './crochetProgram';
import {
  canAdvanceWork,
  createInitialFollowAlongProgress,
  getRoundStructuralAlerts,
  jumpToFollowAlongPosition,
} from './followAlongEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { YARN_GAUGES } from './presets';
import { RESEARCH_PAPERS } from './researchData';
import {
  BENCHMARK_MESHES,
  buildBranchingBunnyObj,
  buildHandledMugObj,
  buildStandingBearObj,
} from './sampleMeshes';
import type { CrochetProgram, GrowthDirection } from './types';

function compileBenchmark(
  id: 'branching-bunny' | 'handled-mug' | 'standing-bear',
  gaugeIdx = 1,
  heightCm = 15,
  direction: GrowthDirection = 'bottom-up',
) {
  const objText =
    id === 'branching-bunny'
      ? buildBranchingBunnyObj()
      : id === 'handled-mug'
        ? buildHandledMugObj()
        : buildStandingBearObj();
  const parsed = parseObjTriangles(objText);
  const openTop = id === 'handled-mug';
  const sum = analyzeMeshForCrochet(
    `${id}.obj`,
    'obj',
    parsed.vertices,
    parsed.triangles,
    heightCm,
    '#DDD4C3',
  );
  const pattern = compileMeshGeodesicReeb(
    sum,
    YARN_GAUGES[gaugeIdx],
    heightCm,
    true,
    direction,
    '#DDD4C3',
    openTop,
  );
  assert.ok(pattern, `Expected compiled pattern for ${id}`);
  return pattern;
}

test('M3.4-1: Branching Bunny eliminates ear interleaving into 3 unbroken segments with 1 cut & full 3-layer replay', () => {
  const bunny = compileBenchmark('branching-bunny', 1, 15, 'bottom-up');
  const plan = bunny.executionPlan;
  assert.ok(plan, 'executionPlan must be attached to compiled Bunny');

  assert.equal(plan.metrics.valid, true, `Errors: ${plan.metrics.errors.join('; ')}`);
  assert.equal(plan.metrics.interleavedBranchCount, 0, 'Zero branch interleaving required');
  assert.equal(plan.metrics.segmentCount, 3, 'Bunny must schedule as 3 continuous segments (trunk + ear1 + ear2)');
  assert.equal(plan.metrics.branchSwitchCount, 2);
  assert.ok(
    plan.metrics.baselineIsoValueSwitches > plan.metrics.branchSwitchCount,
    `Expected planner switches (${plan.metrics.branchSwitchCount}) < legacy isoValue switches (${plan.metrics.baselineIsoValueSwitches})`,
  );
  assert.ok(
    plan.metrics.baselineInterleavedBranches >= 2,
    'Legacy isoValue baseline should detect interleaved bunny ears',
  );
  assert.equal(plan.metrics.yarnCutCount, 1, 'Only 1 yarn cut needed (after Ear 1 before re-attaching Ear 2)');
  assert.equal(plan.metrics.reattachCount, 1);
  assert.equal(plan.metrics.maxWorkingStrands, 1);
  assert.equal(plan.metrics.maxHeldLiveLoops, 0, 'Terminal ears require 0 held live loops');

  // Verify round order is strictly contiguous per segment
  const [seg0, seg1, seg2] = plan.segments;
  assert.equal(seg0.entryAction, 'start_magic_ring');
  assert.equal(seg0.exitAction, 'continue_to_child');
  assert.equal(seg1.entryAction, 'continue_split_branch');
  assert.equal(seg1.exitAction, 'fasten_off_terminal');
  assert.equal(seg2.entryAction, 'reattach_split_branch');
  assert.equal(seg2.exitAction, 'finish_work');
  assert.equal(seg1.startRound, seg0.endRound + 1);
  assert.equal(seg2.startRound, seg1.endRound + 1);

  // Verify 3-layer + CN/US Markdown export verification passes 100%
  const mdCn = exportPatternMarkdown(bunny, 'cn');
  const mdUs = exportPatternMarkdown(bunny, 'us');
  assert.ok(mdCn.includes('## 执行规划与断线衔接'));
  assert.ok(mdCn.includes('断线/换段提示'));
  const report = replayAndVerifyCrochetProgram(bunny.program!, bunny, {
    cn: mdCn,
    us: mdUs,
  });
  assert.equal(report.valid, true, `Replay errors: ${report.errors.join('; ')}`);
});

test('M3.4-2: Handled Mug (Genus-1) holds smaller handle loops first so main mug body flows into rim merge with 0 extra cut', () => {
  const mug = compileBenchmark('handled-mug', 1, 14, 'bottom-up');
  const plan = mug.executionPlan;
  assert.ok(plan, 'executionPlan must be attached to compiled Mug');

  assert.equal(plan.metrics.valid, true, `Errors: ${plan.metrics.errors.join('; ')}`);
  assert.equal(plan.metrics.interleavedBranchCount, 0);
  assert.equal(plan.metrics.segmentCount, 4, 'Mug must have 4 unbroken segments: base -> handle -> body -> rim');
  assert.equal(plan.metrics.yarnCutCount, 1, 'Only 1 cut after handle; body flows directly into upper rim merge');
  assert.equal(plan.metrics.reattachCount, 1);
  assert.equal(plan.metrics.maxWorkingStrands, 1);

  const [baseSeg, firstArmSeg, secondArmSeg, rimSeg] = plan.segments;
  assert.equal(baseSeg.exitAction, 'continue_to_child');
  assert.equal(firstArmSeg.entryAction, 'continue_split_branch');
  assert.equal(firstArmSeg.exitAction, 'fasten_off_hold_loops');
  assert.equal(secondArmSeg.entryAction, 'reattach_split_branch');
  assert.equal(secondArmSeg.exitAction, 'continue_to_merge');
  assert.equal(rimSeg.entryAction, 'merge_join_continue');
  assert.equal(rimSeg.exitAction, 'finish_work');

  // Verify the held arm is strictly the smaller-perimeter branch (handle) rather than the wide mug body!
  const firstArmEndStitches = mug.rounds[firstArmSeg.endRound - 1].stitchCount;
  const secondArmEndStitches = mug.rounds[secondArmSeg.endRound - 1].stitchCount;
  assert.ok(
    firstArmEndStitches <= secondArmEndStitches,
    `Expected smaller handle (${firstArmEndStitches} sts) held before wider body (${secondArmEndStitches} sts)`,
  );
  assert.equal(plan.metrics.maxHeldLiveLoops, firstArmEndStitches);

  // Verify split bridge ordering: firstArmSeg creates bridge, secondArmSeg consumes bridge back
  const firstArmProg = mug.program!.rounds[firstArmSeg.startRound - 1];
  const secondArmProg = mug.program!.rounds[secondArmSeg.startRound - 1];
  assert.ok(
    firstArmProg.instructions.some((i) => i.op === 'split_branch' && i.bridgeRole === 'create'),
    'First executed arm must create split bridge',
  );
  assert.ok(
    secondArmProg.instructions.some((i) => i.op === 'split_branch' && i.bridgeRole === 'consume_back'),
    'Second executed arm must consume split bridge back',
  );

  // Full 3-layer + Markdown replay verification
  const report = replayAndVerifyCrochetProgram(mug.program!, mug, {
    cn: exportPatternMarkdown(mug, 'cn'),
    us: exportPatternMarkdown(mug, 'us'),
  });
  assert.equal(report.valid, true, `Mug replay errors: ${report.errors.join('; ')}`);
});

test('M3.4-3: Standing Bear (Multi-Root + Merge + Split) produces 5 unbroken real-world amigurumi segments & Follow-Along Leg-2 gate', () => {
  const bear = compileBenchmark('standing-bear', 1, 18, 'bottom-up');
  const plan = bear.executionPlan;
  assert.ok(plan, 'executionPlan must be attached to Standing Bear');

  assert.equal(plan.metrics.valid, true, `Errors: ${plan.metrics.errors.join('; ')}`);
  assert.equal(plan.metrics.interleavedBranchCount, 0);
  assert.equal(plan.metrics.segmentCount, 5, 'Bear must schedule as Leg1 -> Leg2 -> Torso -> Ear1 -> Ear2');
  assert.equal(plan.metrics.independentStartCount, 1, 'Leg 2 is an independent magic-ring root start');
  assert.equal(plan.metrics.yarnCutCount, 2, '1 cut after Leg 1 (hold loops) + 1 cut after Ear 1 (fasten off)');
  assert.equal(plan.metrics.reattachCount, 1, '1 re-attach for Ear 2');
  assert.equal(plan.metrics.maxWorkingStrands, 1);

  const [leg1, leg2, torso, ear1, ear2] = plan.segments;
  assert.equal(leg1.entryAction, 'start_magic_ring');
  assert.equal(leg1.exitAction, 'fasten_off_hold_loops');
  assert.equal(leg2.entryAction, 'start_independent_branch');
  assert.equal(leg2.exitAction, 'continue_to_merge');
  assert.equal(torso.entryAction, 'merge_join_continue');
  assert.equal(torso.exitAction, 'continue_to_child');
  assert.equal(ear1.entryAction, 'continue_split_branch');
  assert.equal(ear1.exitAction, 'fasten_off_terminal');
  assert.equal(ear2.entryAction, 'reattach_split_branch');
  assert.equal(ear2.exitAction, 'finish_work');

  // Verify Follow-Along surfaces explicit execution_transition gate on Leg 2 start!
  const leg2Alerts = getRoundStructuralAlerts(bear, leg2.startRound).filter((a) => a.requiresAck);
  assert.equal(leg2Alerts.length, 1);
  assert.equal(leg2Alerts[0].kind, 'execution_transition');
  const progAtLeg2 = jumpToFollowAlongPosition(
    createInitialFollowAlongProgress(bear),
    bear,
    leg2.startRound,
    0,
  );
  assert.equal(canAdvanceWork(progAtLeg2, bear).allowed, false);
  assert.equal(canAdvanceWork(progAtLeg2, bear).blockingAlert?.kind, 'execution_transition');

  // Verify Ear 2 split_reattach alert incorporates fasten-off cue
  const ear2Alerts = getRoundStructuralAlerts(bear, ear2.startRound).filter((a) => a.requiresAck);
  assert.equal(ear2Alerts.length, 1);
  assert.equal(ear2Alerts[0].kind, 'split_reattach');
  assert.ok(ear2Alerts[0].detail.includes('收口断线'));

  // Full 3-layer + Markdown replay verification
  const report = replayAndVerifyCrochetProgram(bear.program!, bear, {
    cn: exportPatternMarkdown(bear, 'cn'),
    us: exportPatternMarkdown(bear, 'us'),
  });
  assert.equal(report.valid, true, `Bear replay errors: ${report.errors.join('; ')}`);
});

test('M3.4-4: All 54 benchmark parameter combinations maintain zero interleaving, single working strand, and 3-layer replay validity', () => {
  const heights = [10, 15, 22];
  const dirs: GrowthDirection[] = ['bottom-up', 'top-down'];
  let verified = 0;

  for (const bm of BENCHMARK_MESHES) {
    const raw = parseObjTriangles(bm.buildObj());
    for (const gauge of YARN_GAUGES) {
      for (const h of heights) {
        for (const dir of dirs) {
          const sum = analyzeMeshForCrochet(`${bm.id}.obj`, 'obj', raw.vertices, raw.triangles, h, '#D8CFC0');
          const pat = compileMeshGeodesicReeb(sum, gauge, h, true, dir, '#D8CFC0', bm.openTop);
          assert.ok(pat, `Failed compile for ${bm.id}/${gauge.id}/${h}/${dir}`);
          assert.ok(pat.executionPlan, `Missing executionPlan for ${bm.id}/${gauge.id}/${h}/${dir}`);
          assert.equal(
            pat.executionPlan.metrics.valid,
            true,
            `Invalid executionPlan for ${bm.id}/${gauge.id}/${h}/${dir}: ${pat.executionPlan.metrics.errors.join('; ')}`,
          );
          assert.equal(
            pat.executionPlan.metrics.interleavedBranchCount,
            0,
            `Interleaved branches found in ${bm.id}/${gauge.id}/${h}/${dir}`,
          );
          assert.equal(pat.executionPlan.metrics.maxWorkingStrands, 1);

          const report = replayAndVerifyCrochetProgram(pat.program!, pat, {
            cn: exportPatternMarkdown(pat, 'cn'),
            us: exportPatternMarkdown(pat, 'us'),
          });
          assert.equal(
            report.valid,
            true,
            `Replay failed for ${bm.id}/${gauge.id}/${h}/${dir}: ${report.errors.join('; ')}`,
          );
          verified += 1;
        }
      }
    }
  }

  assert.equal(verified, BENCHMARK_MESHES.length * 18);
});

test('M3.4-5: Layer A & Layer B adversarial execution fault injection catches illegal cross-branch jumps, bad hold counts, and resumed fastened-off branches', () => {
  const bunny = compileBenchmark('branching-bunny', 1, 15, 'bottom-up');
  const mug = compileBenchmark('handled-mug', 1, 14, 'bottom-up');
  const cloneProg = (p: CrochetProgram): CrochetProgram => JSON.parse(JSON.stringify(p));

  // Fault A: Strip yarn_transition before Ear 2 re-attach -> Layer A MUST reject!
  const fA = cloneProg(compileCrochetProgram(bunny));
  const ear2Seg = bunny.executionPlan!.segments[2];
  fA.rounds[ear2Seg.startRound - 1].instructions = fA.rounds[ear2Seg.startRound - 1].instructions.filter(
    (i) => i.op !== 'yarn_transition',
  );
  const resA = verifyProgramSelfValidity(fA);
  assert.equal(resA.valid, false, 'Fault A (missing yarn_transition on cross-branch jump) must fail Layer A');

  // Fault B: Flip requiresYarnCut to false on Ear 2 re-attach -> Layer A MUST reject!
  const fB = cloneProg(compileCrochetProgram(bunny));
  for (const inst of fB.rounds[ear2Seg.startRound - 1].instructions) {
    if (inst.op === 'yarn_transition') inst.requiresYarnCut = false;
  }
  const resB = verifyProgramSelfValidity(fB);
  assert.equal(resB.valid, false, 'Fault B (requiresYarnCut=false on re-attach) must fail Layer A');

  // Fault C: Wrong heldLiveLoopsCount on Mug handle hold -> Layer A MUST reject!
  const fC = cloneProg(compileCrochetProgram(mug));
  const mugBodySeg = mug.executionPlan!.segments[2];
  for (const inst of fC.rounds[mugBodySeg.startRound - 1].instructions) {
    if (inst.op === 'yarn_transition') inst.heldLiveLoopsCount = 999;
  }
  const resC = verifyProgramSelfValidity(fC);
  assert.equal(resC.valid, false, 'Fault C (mismatched heldLiveLoopsCount) must fail Layer A');

  // Fault D: Resume a fastened-off branch (append an extra round on Ear 1 after Ear 2) -> Layer A MUST reject!
  const fD = cloneProg(compileCrochetProgram(bunny));
  const ear1Seg = bunny.executionPlan!.segments[1];
  const lastEar1Round = fD.rounds[ear1Seg.endRound - 1];
  fD.rounds.push({
    ...JSON.parse(JSON.stringify(lastEar1Round)),
    roundNumber: fD.rounds.length + 1,
    instructions: [
      {
        op: 'yarn_transition',
        transitionKind: 'fasten_off_and_reattach',
        fromBranchId: ear2Seg.branchId,
        toBranchId: ear1Seg.branchId,
        requiresYarnCut: true,
        holdsLiveLoops: false,
        heldLiveLoopsCount: 0,
        requiresReattach: false,
      },
      ...JSON.parse(JSON.stringify(lastEar1Round.instructions)).filter(
        (i: { op: string }) => i.op !== 'yarn_transition' && i.op !== 'split_branch',
      ),
    ],
  });
  const resD = verifyProgramSelfValidity(fD);
  assert.equal(resD.valid, false, 'Fault D (resuming fastened-off branch) must fail Layer A');

  // Fault E: Layer B rejects mismatched yarn_transition kind vs design executionPlan
  const fE = cloneProg(compileCrochetProgram(bunny));
  for (const inst of fE.rounds[ear2Seg.startRound - 1].instructions) {
    if (inst.op === 'yarn_transition') inst.transitionKind = 'hold_loops_and_reattach';
  }
  const repE = replayAndVerifyCrochetProgram(fE, bunny);
  assert.equal(repE.designConsistency.valid, false, 'Fault E must fail Layer B');
});

test('M3.4-6: Research baseline citations are accurate and carry transparent implementation status', () => {
  const knitty = RESEARCH_PAPERS.find((p) => p.id === 'knitty');
  assert.ok(knitty);
  assert.equal(knitty.year, 2008);
  assert.ok(knitty.venue.includes('EUROGRAPHICS'));

  const bench = RESEARCH_PAPERS.find((p) => p.id === 'crochetbench');
  assert.ok(bench);
  assert.ok(bench.authors.includes('Peiyu Li'));
  assert.ok(bench.authors.includes('Nitesh V. Chawla'));

  for (const paper of RESEARCH_PAPERS) {
    assert.ok(
      typeof paper.implementationStatus === 'string' && paper.implementationStatus.length > 0,
      `Missing implementationStatus on ${paper.id}`,
    );
    assert.ok(!paper.takeawayForUs.includes('轻量 10 倍'), `Unbenchmarked claim left in ${paper.id}`);
  }
});
