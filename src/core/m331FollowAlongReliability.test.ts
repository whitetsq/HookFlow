import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileCrochetPattern,
  exportPatternMarkdown,
  profileToCrossSections,
} from './crochetEngine';
import { compileCrochetProgram, replayAndVerifyCrochetProgram } from './crochetProgram';
import {
  acknowledgeEventById,
  bindProgressToPattern,
  buildRoundStitchGroups,
  buildRoundStitchGuides,
  canAdvanceWork,
  clearViewCursor,
  commitViewCursorAsWork,
  completeCurrentRound,
  computeFollowAlongMetrics,
  createInitialFollowAlongProgress,
  evaluateFollowAlongCompatibility,
  getPendingRequiredAlerts,
  getRoundStructuralAlerts,
  jumpToFollowAlongPosition,
  setViewCursor,
  skipEventById,
  stepNextGroup,
  stepNextStitch,
  stepPrevGroup,
} from './followAlongEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { PRESET_MODELS, YARN_GAUGES } from './presets';
import {
  parseProjectFile,
  serializeProjectFile,
  type HookFlowProjectSnapshot,
} from './projectPersistence';
import { buildBranchingBunnyObj, buildHandledMugObj } from './sampleMeshes';

function compilePresetById(
  presetId: string,
  opts?: {
    title?: string;
    direction?: 'bottom-up' | 'top-down';
    carrierOverrides?: Record<number, string>;
    stitchOverrides?: Record<number, 'slst' | 'sc' | 'hdc' | 'dc'>;
  },
) {
  const preset = PRESET_MODELS.find((p) => p.id === presetId) ?? PRESET_MODELS[0];
  const sections = profileToCrossSections(preset.profile, preset.heightCm, 84);
  return compileCrochetPattern({
    title: opts?.title ?? preset.name,
    subtitle: `${preset.englishName} · ${preset.category}`,
    sections,
    heightCm: preset.heightCm,
    gauge: YARN_GAUGES[1],
    staggered: true,
    direction: opts?.direction ?? 'bottom-up',
    openTop: Boolean(preset.openTop),
    accents: preset.accents,
    carrierOverrides: opts?.carrierOverrides,
    stitchOverrides: opts?.stitchOverrides,
  });
}

test('M3.3.1-1 (P0-01): Inspecting other rounds or 3D stitches via viewCursor never overwrites workCursor or completed progress', () => {
  const mushroom = compilePresetById('mushroom');
  let prog = createInitialFollowAlongProgress(mushroom);

  // Complete R1, complete R2, and complete 1st arm of R3 (6V) so next stitch is V②
  prog = completeCurrentRound(prog, mushroom);
  prog = completeCurrentRound(prog, mushroom);
  prog = stepNextStitch(prog, mushroom);

  const beforeInspect = computeFollowAlongMetrics(prog, mushroom, 'cn');
  assert.equal(prog.currentRound, 3);
  assert.equal(prog.completedStitchesInRound, 1);
  assert.equal(beforeInspect.activeStitchGuide?.shortToken, 'V②');
  assert.equal(beforeInspect.isInspecting, false);

  // Click R5 to inspect future instructions -> viewCursor changes, workCursor stays intact!
  prog = setViewCursor(prog, mushroom, 5);
  const inspectingR5 = computeFollowAlongMetrics(prog, mushroom, 'cn');
  assert.equal(inspectingR5.isInspecting, true);
  assert.equal(inspectingR5.displayRound, 5);
  assert.equal(prog.currentRound, 3, 'workCursor round must remain R3');
  assert.equal(prog.completedStitchesInRound, 1, 'workCursor completed stitch count must remain 1');
  assert.deepEqual(prog.completedRounds, [1, 2], 'completedRounds must remain untouched');
  assert.equal(
    inspectingR5.viewportFocus.activeStitchId,
    mushroom.rounds[4].stitches[0].id,
    '3D viewport focus must follow inspected round while inspecting',
  );

  // Click R3 again or clearViewCursor -> returns directly to R3 V② without losing progress!
  prog = clearViewCursor(prog, mushroom);
  const afterReturn = computeFollowAlongMetrics(prog, mushroom, 'cn');
  assert.equal(afterReturn.isInspecting, false);
  assert.equal(afterReturn.displayRound, 3);
  assert.equal(prog.completedStitchesInRound, 1);
  assert.equal(afterReturn.activeStitchGuide?.shortToken, 'V②');

  // Inspecting a specific 3D stitch on R6 and clicking back onto R3 also preserves progress
  prog = setViewCursor(prog, mushroom, 6, 4);
  assert.equal(computeFollowAlongMetrics(prog, mushroom, 'cn').activeStitchGuide?.stitchNumber, 5);
  prog = setViewCursor(prog, mushroom, 3);
  assert.equal(prog.completedStitchesInRound, 1, 'Clicking work round R3 must return to saved stitch 1');
  assert.equal(computeFollowAlongMetrics(prog, mushroom, 'cn').activeStitchGuide?.shortToken, 'V②');

  // Explicit "Continue from here" commits viewCursor into workCursor cleanly
  prog = setViewCursor(prog, mushroom, 5, 2);
  prog = commitViewCursorAsWork(prog, mushroom);
  assert.equal(prog.currentRound, 5);
  assert.equal(prog.completedStitchesInRound, 2);
  assert.equal(prog.viewCursor, null);
});

test('M3.3.1-2 (P0-02): Design-version fingerprint detects incompatible direction/parameter changes and preserves compatible edits', () => {
  const bunnyRaw = parseObjTriangles(buildBranchingBunnyObj());
  const bunnySum = analyzeMeshForCrochet('Bunny.obj', 'obj', bunnyRaw.vertices, bunnyRaw.triangles, 15, '#DDD4C3');
  const bunnyBottomUp = compileMeshGeodesicReeb(
    bunnySum,
    YARN_GAUGES[1],
    15,
    true,
    'bottom-up',
    '#DDD4C3',
    false,
  )!;
  const bunnyTopDown = compileMeshGeodesicReeb(
    bunnySum,
    YARN_GAUGES[1],
    15,
    true,
    'top-down',
    '#DDD4C3',
    false,
  )!;

  // Work to R31 (with R30 completed) on bottom-up Bunny
  let prog = bindProgressToPattern(
    jumpToFollowAlongPosition(createInitialFollowAlongProgress(bunnyBottomUp), bunnyBottomUp, 30, 0),
    bunnyBottomUp,
  );
  const r30Alerts = getRoundStructuralAlerts(bunnyBottomUp, 30).filter((a) => a.requiresAck);
  for (const al of r30Alerts) {
    prog = acknowledgeEventById(prog, bunnyBottomUp, al.id, 30);
  }
  prog = completeCurrentRound(prog, bunnyBottomUp);
  assert.equal(prog.currentRound, 31);
  assert.ok(prog.completedRounds.includes(30));

  // Switching growth direction to top-down MUST trigger conflict (never silently inherit R31/R30!)
  const conflict = evaluateFollowAlongCompatibility(prog, bunnyTopDown);
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.workRoundChanged, true);
  assert.ok(conflict.changedCompletedRounds.includes(30));
  assert.equal(canAdvanceWork(prog, bunnyTopDown).allowed, false);
  assert.equal(canAdvanceWork(prog, bunnyTopDown).reason, 'design_conflict');

  // Display-only edit (renaming title) stays 100% compatible
  const mushroomA = compilePresetById('mushroom', { title: '原名蘑菇' });
  const mushroomRenamed = compilePresetById('mushroom', { title: '改名后的蘑菇' });
  let mProg = createInitialFollowAlongProgress(mushroomA);
  mProg = completeCurrentRound(mProg, mushroomA);
  assert.equal(evaluateFollowAlongCompatibility(mProg, mushroomRenamed).status, 'compatible');

  // Editing ONLY a future unworked round (R10 stitch height) classifies as future_only_changed (not conflict)
  const r10StitchId = mushroomA.rounds[9].stitches[0].id;
  const mushroomFutureEdit = compilePresetById('mushroom', {
    stitchOverrides: { [r10StitchId]: 'hdc' },
  });
  const futureReport = evaluateFollowAlongCompatibility(mProg, mushroomFutureEdit);
  assert.equal(futureReport.status, 'future_only_changed');
  assert.deepEqual(futureReport.changedCompletedRounds, []);
  assert.equal(futureReport.workRoundChanged, false);

  // Editing an already-completed round (R1) triggers conflict
  const r1StitchId = mushroomA.rounds[0].stitches[0].id;
  const mushroomPastEdit = compilePresetById('mushroom', {
    stitchOverrides: { [r1StitchId]: 'hdc' },
  });
  const pastReport = evaluateFollowAlongCompatibility(mProg, mushroomPastEdit);
  assert.equal(pastReport.status, 'conflict');
  assert.ok(pastReport.changedCompletedRounds.includes(1));
});

test('M3.3.1-3 (P0-03): Unified checkpoint gate blocks all advancement on both B1 split (R30) and B2 re-attach (R31) until acknowledged or explicitly skipped', () => {
  const bunnyRaw = parseObjTriangles(buildBranchingBunnyObj());
  const bunnySum = analyzeMeshForCrochet('Bunny.obj', 'obj', bunnyRaw.vertices, bunnyRaw.triangles, 15, '#DDD4C3');
  const bunny = compileMeshGeodesicReeb(
    bunnySum,
    YARN_GAUGES[1],
    15,
    true,
    'bottom-up',
    '#DDD4C3',
    false,
  )!;

  // Locate both child branches' start rounds from program instructions
  const splitCreateRound = bunny.program!.rounds.find((rp) =>
    rp.instructions.some((i) => i.op === 'split_branch' && i.bridgeRole === 'create'),
  )!;
  const splitReattachRound = bunny.program!.rounds.find((rp) =>
    rp.instructions.some((i) => i.op === 'split_branch' && i.bridgeRole === 'consume_back'),
  )!;
  assert.ok(splitCreateRound, 'Bunny must have split create round (B1)');
  assert.ok(splitReattachRound, 'Bunny must have split re-attach round (B2)');
  assert.notEqual(splitCreateRound.roundNumber, splitReattachRound.roundNumber);

  // Verify independent stable-ID checkpoints exist on BOTH branch start rounds
  const b1Alerts = getRoundStructuralAlerts(bunny, splitCreateRound.roundNumber).filter((a) => a.requiresAck);
  const b2Alerts = getRoundStructuralAlerts(bunny, splitReattachRound.roundNumber).filter((a) => a.requiresAck);
  assert.equal(b1Alerts.length, 1);
  assert.equal(b1Alerts[0].kind, 'split');
  assert.equal(b2Alerts.length, 1);
  assert.equal(b2Alerts[0].kind, 'split_reattach');
  assert.notEqual(b1Alerts[0].id, b2Alerts[0].id);

  // Position on B1 split round WITHOUT acknowledging
  let prog = jumpToFollowAlongPosition(
    createInitialFollowAlongProgress(bunny),
    bunny,
    splitCreateRound.roundNumber,
    0,
  );
  assert.equal(getPendingRequiredAlerts(prog, bunny).length, 1);
  assert.equal(canAdvanceWork(prog, bunny).allowed, false);
  assert.equal(canAdvanceWork(prog, bunny).reason, 'checkpoint_required');

  // ALL advance paths (+1 stitch, +1 group, complete round) MUST be blocked!
  const afterBlockedStitch = stepNextStitch(prog, bunny);
  assert.equal(afterBlockedStitch.completedStitchesInRound, 0);
  assert.equal(afterBlockedStitch.currentRound, splitCreateRound.roundNumber);

  const afterBlockedGroup = stepNextGroup(prog, bunny, 'cn');
  assert.equal(afterBlockedGroup.completedStitchesInRound, 0);
  assert.equal(afterBlockedGroup.currentRound, splitCreateRound.roundNumber);

  const afterBlockedRound = completeCurrentRound(prog, bunny);
  assert.equal(afterBlockedRound.currentRound, splitCreateRound.roundNumber);
  assert.equal(afterBlockedRound.completedRounds.includes(splitCreateRound.roundNumber), false);

  // Acknowledge B1 via stable ID -> unblocks progression across all consecutive rounds of B1!
  prog = acknowledgeEventById(prog, bunny, b1Alerts[0].id, splitCreateRound.roundNumber);
  assert.ok(prog.acknowledgedEventIds?.includes(b1Alerts[0].id));
  assert.equal(canAdvanceWork(prog, bunny).allowed, true);
  while (prog.currentRound < splitReattachRound.roundNumber) {
    const prevR = prog.currentRound;
    prog = completeCurrentRound(prog, bunny);
    assert.equal(prog.currentRound, prevR + 1, 'B1 rounds must progress continuously without blocking');
  }
  assert.equal(prog.currentRound, splitReattachRound.roundNumber);

  // Now on B2 re-attach round -> MUST be blocked again by B2's independent checkpoint!
  assert.equal(canAdvanceWork(prog, bunny).allowed, false);
  assert.equal(canAdvanceWork(prog, bunny).blockingAlert?.id, b2Alerts[0].id);
  const blockedB2 = stepNextStitch(prog, bunny);
  assert.equal(blockedB2.completedStitchesInRound, 0);

  // Explicitly skipping B2 records skippedEventIds and unblocks progression
  prog = skipEventById(prog, bunny, b2Alerts[0].id);
  assert.ok(prog.skippedEventIds?.includes(b2Alerts[0].id));
  assert.equal(canAdvanceWork(prog, bunny).allowed, true);
  prog = stepNextStitch(prog, bunny);
  assert.equal(prog.completedStitchesInRound, 1);

  // Verify stable IDs & skippedEventIds round-trip cleanly through .hookflow persistence
  const snap: HookFlowProjectSnapshot = {
    sourceKind: 'mesh',
    selectedPresetId: 'mushroom',
    selectedBenchmarkId: 'branching-bunny',
    geometrySource: { kind: 'benchmark', benchmarkId: 'branching-bunny' },
    editableProfile: PRESET_MODELS[0].profile,
    customTitle: 'Bunny',
    customSubtitle: 'Benchmark',
    openTop: false,
    meshColor: '#DDD4C3',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: 15,
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'spiral',
    notation: 'cn',
    carrierOverrides: {},
    stitchOverrides: {},
    anchorOverrides: {},
    followAlongProgress: prog,
  };
  const restored = parseProjectFile(serializeProjectFile(snap));
  assert.deepEqual(restored.followAlongProgress?.acknowledgedEventIds, prog.acknowledgedEventIds);
  assert.deepEqual(restored.followAlongProgress?.skippedEventIds, prog.skippedEventIds);
  assert.equal(restored.followAlongProgress?.designFingerprint, prog.designFingerprint);
});

test('M3.3.1-4 (P0-04): Uniform color override emits zero false color-change alerts/Markdown notes; real intra-round switches emit advance prep cues', () => {
  // Replicate reviewer scenario: Green Pear with ALL stitches overridden to #FF0000
  const basePear = compilePresetById('pear');
  const allRedOverrides: Record<number, string> = {};
  for (const rd of basePear.rounds) {
    for (const st of rd.stitches) {
      allRedOverrides[st.id] = '#FF0000';
    }
  }
  const solidRedPear = compilePresetById('pear', { carrierOverrides: allRedOverrides });

  assert.equal(solidRedPear.colorSummary.length, 1);
  assert.equal(solidRedPear.colorSummary[0].color.toUpperCase(), '#FF0000');

  for (const rd of solidRedPear.rounds) {
    const alerts = getRoundStructuralAlerts(solidRedPear, rd.roundNumber);
    assert.equal(
      alerts.filter((a) => a.kind === 'color_change' || a.kind === 'intra_color_change').length,
      0,
      `Solid red pear R${rd.roundNumber} must not emit any false color-change alerts`,
    );
    const guides = buildRoundStitchGuides(solidRedPear, rd.roundNumber, 'cn');
    for (const g of guides) {
      assert.equal(
        g.detailCue.includes('换线颜色'),
        false,
        `Solid red pear R${rd.roundNumber}#${g.stitchNumber} must not emit false yarn switch cue`,
      );
      assert.equal(g.upcomingColorChangeHex, null);
    }
  }

  const md = exportPatternMarkdown(solidRedPear, 'cn');
  assert.equal(md.includes('<!-- 换色'), false, 'Solid red pear Markdown must have zero color-change comments');

  // Now verify REAL intra-round color switch: override stitch #4 of R4 to #1D4ED8 on solid red pear
  const r4St4 = basePear.rounds[3].stitches[3];
  const withMidSwitch = compilePresetById('pear', {
    carrierOverrides: { ...allRedOverrides, [r4St4.id]: '#1D4ED8' },
  });
  const r4Alerts = getRoundStructuralAlerts(withMidSwitch, 4);
  assert.ok(
    r4Alerts.some((a) => a.kind === 'intra_color_change'),
    'R4 with mid-round color override must emit intra_color_change alert',
  );
  const r4Guides = buildRoundStitchGuides(withMidSwitch, 4, 'cn');
  // Stitch #3 (index 2) MUST warn ahead of time to prepare #1D4ED8 before finishing stitch #3
  assert.equal(r4Guides[2].upcomingColorChangeHex, '#1D4ED8');
  assert.ok(r4Guides[2].detailCue.includes('提前换入 #1D4ED8'));
  // Stitch #4 (index 3) shows the switch to #1D4ED8 and warns ahead to return to #FF0000 for stitch #5
  assert.ok(r4Guides[3].detailCue.includes('换线颜色 #1D4ED8'));
  assert.equal(r4Guides[3].upcomingColorChangeHex, '#FF0000');
});

test('M3.3.1-5 (P1-01): Strict Markdown structural verification catches parent index 999, stripped detail with only 2ch, 2ch->12ch, and wrong re-attach position', () => {
  const bunnyRaw = parseObjTriangles(buildBranchingBunnyObj());
  const bunnySum = analyzeMeshForCrochet('Bunny.obj', 'obj', bunnyRaw.vertices, bunnyRaw.triangles, 15, '#DDD4C3');
  const bunny = compileMeshGeodesicReeb(
    bunnySum,
    YARN_GAUGES[1],
    15,
    true,
    'bottom-up',
    '#DDD4C3',
    false,
  )!;
  const prog = bunny.program ?? compileCrochetProgram(bunny);
  const validMdCn = exportPatternMarkdown(bunny, 'cn');
  const validMdUs = exportPatternMarkdown(bunny, 'us');

  // Baseline valid exported Markdown must pass cleanly
  const baseline = replayAndVerifyCrochetProgram(prog, bunny, { cn: validMdCn, us: validMdUs });
  assert.equal(baseline.valid, true, `Baseline Bunny Markdown should pass: ${baseline.errors.join('; ')}`);

  // Attack 1: Tamper split parent stitch index to "第 999 针"
  const attackParent999 = validMdCn.replace(/第 \d+–\d+ 针/, '第 999 针');
  assert.notEqual(attackParent999, validMdCn);
  const r1 = replayAndVerifyCrochetProgram(prog, bunny, { cn: attackParent999 });
  assert.equal(r1.valid, false, 'Attack 1 (parent stitch 999) MUST be rejected');
  assert.equal(r1.tutorialConsistency.valid, false);

  // Attack 2: Strip all split details leaving only "2ch"
  const attackStrippedOnly2ch = validMdCn.replace(
    /^> \*\*结构节点（R\d+ 前）\*\*：.+$/m,
    '> **结构节点（R30 前）**：2ch',
  );
  const r2 = replayAndVerifyCrochetProgram(prog, bunny, { cn: attackStrippedOnly2ch });
  assert.equal(r2.valid, false, 'Attack 2 (stripped structural note keeping only 2ch) MUST be rejected');

  // Attack 3: Change "2ch" to "12ch" (defeating substring includes!)
  const attack12ch = validMdCn.replace(/2ch/g, '12ch');
  const r3 = replayAndVerifyCrochetProgram(prog, bunny, { cn: attack12ch });
  assert.equal(r3.valid, false, 'Attack 3 (2ch -> 12ch) MUST be rejected');

  // Attack 4: Tamper B2 re-attach stitch index
  const attackWrongReattach = validMdCn.replace(/第 (\d+) 针处重新接线/, '第 99 针处重新接线');
  assert.notEqual(attackWrongReattach, validMdCn);
  const r4 = replayAndVerifyCrochetProgram(prog, bunny, { cn: attackWrongReattach });
  assert.equal(r4.valid, false, 'Attack 4 (wrong re-attach stitch index) MUST be rejected');

  // Also test Handled Mug (Split + Merge) baseline & tampered merge bridge count (2 -> 12)
  const mugRaw = parseObjTriangles(buildHandledMugObj());
  const mugSum = analyzeMeshForCrochet('Mug.obj', 'obj', mugRaw.vertices, mugRaw.triangles, 12, '#3B5582');
  const mug = compileMeshGeodesicReeb(mugSum, YARN_GAUGES[1], 12, true, 'bottom-up', '#3B5582', true)!;
  const mugMd = exportPatternMarkdown(mug, 'cn');
  const mugBase = replayAndVerifyCrochetProgram(mug.program!, mug, { cn: mugMd });
  assert.equal(mugBase.valid, true, `Baseline Mug Markdown should pass: ${mugBase.errors.join('; ')}`);

  const attackMugMerge = mugMd.replace('2 针引拔/链桥', '12 针引拔/链桥');
  assert.notEqual(attackMugMerge, mugMd);
  const mugFail = replayAndVerifyCrochetProgram(mug.program!, mug, { cn: attackMugMerge });
  assert.equal(mugFail.valid, false, 'Tampered merge bridge 2 -> 12 MUST be rejected');
});

test('M3.3.1-6 (P1-02): Step-by-group decomposes periodic repeats cleanly and advances/reverses accurately', () => {
  const mushroom = compilePresetById('mushroom');
  // R5 on Mushroom is (X, V, X) × 6 [24] -> 6 periodic repeat groups of 4 stitches each
  const r5Groups = buildRoundStitchGroups(mushroom, 5, 'cn');
  assert.equal(r5Groups.length, 6, 'R5 (X, V, X) × 6 must produce exactly 6 repeat groups');
  assert.equal(r5Groups[0].isPeriodicRepeat, true);
  assert.equal(r5Groups[0].stitchCount, 4);
  assert.equal(r5Groups[0].label, 'X, V, X');

  let prog = jumpToFollowAlongPosition(createInitialFollowAlongProgress(mushroom), mushroom, 5, 0);
  // 5 group taps -> 20 stitches done in R5
  for (let i = 0; i < 5; i++) {
    prog = stepNextGroup(prog, mushroom, 'cn');
  }
  assert.equal(prog.currentRound, 5);
  assert.equal(prog.completedStitchesInRound, 20);

  // Step back 1 group -> 16 stitches done
  prog = stepPrevGroup(prog, mushroom, 'cn');
  assert.equal(prog.completedStitchesInRound, 16);

  // 2 more group taps -> completes R5 and advances to R6 stitch 0
  prog = stepNextGroup(prog, mushroom, 'cn');
  prog = stepNextGroup(prog, mushroom, 'cn');
  assert.equal(prog.currentRound, 6);
  assert.equal(prog.completedStitchesInRound, 0);
  assert.ok(prog.completedRounds.includes(5));
});
