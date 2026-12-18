import assert from 'node:assert/strict';
import test from 'node:test';
import { compileCrochetPattern, profileToCrossSections } from './crochetEngine';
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
} from './followAlongEngine';
import { compileMeshGeodesicReeb } from './geodesicReebEngine';
import { analyzeMeshForCrochet, parseObjTriangles } from './meshParser';
import { PRESET_MODELS, YARN_GAUGES } from './presets';
import { parseProjectFile, serializeProjectFile, type HookFlowProjectSnapshot } from './projectPersistence';
import { buildBranchingBunnyObj, buildStandingBearObj } from './sampleMeshes';

test('M3.3-1: Full stitch-by-stitch walk, round auto-advance, reverse step, and completion metrics on Mushroom preset', () => {
  const preset = PRESET_MODELS[0];
  const sections = profileToCrossSections(preset.profile, preset.heightCm, 84);
  const pattern = compileCrochetPattern({
    title: preset.name,
    subtitle: preset.englishName,
    sections,
    heightCm: preset.heightCm,
    gauge: YARN_GAUGES[1],
    staggered: true,
    direction: 'bottom-up',
    openTop: Boolean(preset.openTop),
    accents: preset.accents,
  });

  let prog = createInitialFollowAlongProgress();
  const initialMetrics = computeFollowAlongMetrics(prog, pattern, 'cn');
  assert.equal(initialMetrics.completedStitchesTotal, 0);
  assert.equal(initialMetrics.isFinished, false);
  assert.equal(initialMetrics.activeStitchGuide?.stitchId, pattern.rounds[0].stitches[0].id);

  // Step through every single stitch from start to finish
  for (let i = 0; i < pattern.totalStitches; i++) {
    const before = computeFollowAlongMetrics(prog, pattern, 'cn');
    assert.equal(before.completedStitchesTotal, i, `Expected ${i} completed stitches before step ${i + 1}`);
    assert.ok(before.activeStitchGuide, `Step ${i + 1} must expose an active stitch guide`);
    prog = stepNextStitch(prog, pattern);
  }

  const endMetrics = computeFollowAlongMetrics(prog, pattern, 'cn');
  assert.equal(endMetrics.isFinished, true, 'Must reach finished state after stepping through all stitches');
  assert.equal(endMetrics.completedStitchesTotal, pattern.totalStitches);
  assert.equal(endMetrics.percentComplete, 100);
  assert.equal(endMetrics.completedRoundsCount, pattern.rounds.length);
  assert.equal(endMetrics.estimatedRemainingMinutes, 0);

  // Stepping back from finished state should cleanly un-finish final round & decrement by 1 stitch
  prog = stepPrevStitch(prog, pattern);
  const afterBack = computeFollowAlongMetrics(prog, pattern, 'cn');
  assert.equal(afterBack.isFinished, false);
  assert.equal(afterBack.completedStitchesTotal, pattern.totalStitches - 1);

  // Complete-round & jump-to-round + toggle-round round-trips
  let p2 = jumpToFollowAlongPosition(createInitialFollowAlongProgress(), pattern, 2, 0);
  assert.equal(p2.currentRound, 2);
  p2 = stepPrevStitch(p2, pattern);
  assert.equal(p2.currentRound, 1, 'Stepping back from R2 stitch 0 must land on R1 last stitch');
  assert.equal(p2.completedStitchesInRound, pattern.rounds[0].stitches.length - 1);

  p2 = completeCurrentRound(p2, pattern);
  assert.equal(p2.currentRound, 2);
  assert.ok(p2.completedRounds.includes(1));

  p2 = toggleRoundCompleted(p2, pattern, 1);
  assert.equal(p2.completedRounds.includes(1), false);
});

test('M3.3-2: Multi-branch Bunny & Standing Bear surface exact Split/Merge checkpoint alerts and real parent stitch anchor IDs', () => {
  const bunnyRaw = parseObjTriangles(buildBranchingBunnyObj());
  const bunnySum = analyzeMeshForCrochet('Bunny.obj', 'obj', bunnyRaw.vertices, bunnyRaw.triangles, 12, '#D97757');
  const bunny = compileMeshGeodesicReeb(bunnySum, YARN_GAUGES[1], 12, true, 'bottom-up', '#D97757', false)!;

  const splitEvent = (bunny.csn.block2_structures.events ?? []).find((e) => e.kind === 'split');
  assert.ok(splitEvent, 'Bunny must have a split event');

  const splitAlerts = getRoundStructuralAlerts(bunny, splitEvent.roundNumber);
  const splitCard = splitAlerts.find((a) => a.kind === 'split');
  assert.ok(splitCard, `R${splitEvent.roundNumber} must surface a split checkpoint alert`);
  assert.equal(splitCard.requiresAck, true);
  assert.ok(splitCard.detail.includes('2ch'), 'Split checkpoint detail must carry concrete bridge chain count');

  // Verify parent stitch IDs & human parent coordinates on split round's first stitch
  const splitGuides = buildRoundStitchGuides(bunny, splitEvent.roundNumber, 'cn');
  assert.equal(splitGuides.length, bunny.rounds[splitEvent.roundNumber - 1].stitches.length);
  assert.ok(splitGuides[0].parentIds.length >= 1, 'Split round stitch must expose exact parent loop IDs');
  assert.ok(splitGuides[0].parentPositionsLabel, 'Split round stitch must expose human-readable parent position');

  // Acknowledge split checkpoint
  let bunnyProg = jumpToFollowAlongPosition(createInitialFollowAlongProgress(), bunny, splitEvent.roundNumber, 0);
  bunnyProg = acknowledgeRoundEvent(bunnyProg, bunny, splitEvent.roundNumber);
  assert.ok(bunnyProg.acknowledgedEvents.includes(splitEvent.roundNumber));

  // Verify Standing Bear surfaces both Merge and Split alerts
  const bearRaw = parseObjTriangles(buildStandingBearObj());
  const bearSum = analyzeMeshForCrochet('Bear.obj', 'obj', bearRaw.vertices, bearRaw.triangles, 16, '#B87B4B');
  const bear = compileMeshGeodesicReeb(bearSum, YARN_GAUGES[1], 16, true, 'bottom-up', '#B87B4B', false)!;
  const mergeEv = (bear.csn.block2_structures.events ?? []).find((e) => e.kind === 'merge');
  assert.ok(mergeEv, 'Standing Bear must have a merge event');
  const mergeAlerts = getRoundStructuralAlerts(bear, mergeEv.roundNumber);
  assert.ok(mergeAlerts.some((a) => a.kind === 'merge' && a.requiresAck), 'Merge round must surface merge checkpoint');
});

test('M3.3-3: Asymmetric compound inc, BLO/FLO anchors, color overrides, joined rounds, and .hookflow progress persistence', () => {
  const preset = PRESET_MODELS[0];
  const sections = profileToCrossSections(preset.profile, preset.heightCm, 84);
  const basePattern = compileCrochetPattern({
    title: preset.name,
    subtitle: preset.englishName,
    sections,
    heightCm: preset.heightCm,
    gauge: YARN_GAUGES[1],
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'joined',
    openTop: false,
    accents: preset.accents,
  });

  // Override second arm of the first increase round's first increase pair with FLO, hdc, and custom color
  const incRound = basePattern.rounds.find((r) => r.incCount > 0)!;
  assert.ok(incRound, 'Mushroom preset must have an increase round');
  const firstIncIdx = incRound.stitches.findIndex((s) => s.kind === 'inc');
  assert.ok(firstIncIdx >= 0 && firstIncIdx + 1 < incRound.stitches.length);
  const incSecond = incRound.stitches[firstIncIdx + 1];
  const edited = compileCrochetPattern({
    title: preset.name,
    subtitle: preset.englishName,
    sections,
    heightCm: preset.heightCm,
    gauge: YARN_GAUGES[1],
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'joined',
    openTop: false,
    accents: preset.accents,
    carrierOverrides: { [incSecond.id]: '#1F6F78' },
    stitchOverrides: { [incSecond.id]: 'hdc' },
    anchorOverrides: { [incSecond.id]: 'FLO' },
  });

  const cnGuides = buildRoundStitchGuides(edited, incRound.roundNumber, 'cn');
  const usGuides = buildRoundStitchGuides(edited, incRound.roundNumber, 'us');
  assert.ok(cnGuides[firstIncIdx].shortToken.includes('①'), 'First arm of inc should be labeled ①');
  assert.ok(
    cnGuides[firstIncIdx + 1].shortToken.includes('②') &&
      cnGuides[firstIncIdx + 1].shortToken.includes('(FLO)'),
    'Second arm should reflect FLO & ②',
  );
  assert.ok(
    cnGuides[firstIncIdx + 1].detailCue.includes('#1F6F78'),
    'Second arm cue must surface per-stitch yarn color override',
  );
  assert.ok(usGuides[firstIncIdx + 1].actionLabel.includes('hdc'), 'US guide must reflect hdc height override');

  // Joined round alert must appear on R2
  const r2Alerts = getRoundStructuralAlerts(edited, 2);
  assert.ok(r2Alerts.some((a) => a.kind === 'joined_turning'), 'Joined mode must display turning-chain reminder');

  // Project .hookflow serialization preserves followAlongProgress & sanitization clamps safely
  const snapshot: HookFlowProjectSnapshot = {
    sourceKind: 'preset',
    selectedPresetId: preset.id,
    selectedBenchmarkId: null,
    editableProfile: preset.profile,
    customTitle: preset.name,
    customSubtitle: preset.englishName,
    openTop: false,
    meshColor: '#3B5582',
    gaugeId: YARN_GAUGES[1].id,
    heightCm: preset.heightCm,
    staggered: true,
    direction: 'bottom-up',
    roundJoinMode: 'joined',
    notation: 'cn',
    carrierOverrides: {},
    stitchOverrides: {},
    anchorOverrides: {},
    followAlongProgress: {
      currentRound: 4,
      completedStitchesInRound: 7,
      completedRounds: [1, 2, 3],
      acknowledgedEvents: [2],
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  };

  const restored = parseProjectFile(serializeProjectFile(snapshot));
  assert.deepEqual(restored.followAlongProgress, snapshot.followAlongProgress);

  // Out-of-bounds progress safely clamps against smaller pattern
  const clamped = sanitizeFollowAlongProgress(
    { currentRound: 999, completedStitchesInRound: 500, completedRounds: [1, 999], acknowledgedEvents: [500] },
    edited,
  );
  assert.equal(clamped.currentRound, edited.rounds.length);
  assert.equal(clamped.completedStitchesInRound, edited.rounds[edited.rounds.length - 1].stitches.length);
  assert.deepEqual(clamped.completedRounds, [1]);
  assert.deepEqual(clamped.acknowledgedEvents, []);
});
