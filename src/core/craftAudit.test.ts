import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCrochetCraft } from './craftAudit';
import {
  compileCrochetPattern,
  compilePresetModel,
  profileToCrossSections,
} from './crochetEngine';
import { PRESET_MODELS, YARN_GAUGES } from './presets';
import type { ProfileControlPoint, StitchAnchor } from './types';

test('craftAudit flags stripe_jog on multi-color spiral presets and resolves it when switched to joined rounds', () => {
  const vase = PRESET_MODELS.find((p) => p.id === 'striped-vase') ?? PRESET_MODELS[0];
  const spiralPat = compilePresetModel(
    vase,
    YARN_GAUGES[1],
    vase.heightCm,
    true,
    'bottom-up',
    {},
    {},
    'spiral',
  );
  const jogIssue = spiralPat.craftAudit?.issues.find((i) => i.code === 'stripe_jog');
  assert.ok(jogIssue, 'Multi-color spiral pattern should flag stripe_jog');
  assert.equal(jogIssue.quickFixKind, 'switch_joined_rounds');

  const joinedPat = compilePresetModel(
    vase,
    YARN_GAUGES[1],
    vase.heightCm,
    true,
    'bottom-up',
    {},
    {},
    'joined',
  );
  assert.equal(
    joinedPat.craftAudit?.issues.some((i) => i.code === 'stripe_jog'),
    false,
    'Switching to joined rounds must resolve stripe_jog',
  );
});

test('craftAudit flags sharp cap-rim corner missing BLO crease and resolves when round is set to BLO', () => {
  const mushroom = PRESET_MODELS[0];
  const basePat = compilePresetModel(mushroom, YARN_GAUGES[1], mushroom.heightCm, true, 'bottom-up');
  const bloIssue = basePat.craftAudit?.issues.find((i) => i.code === 'missing_blo_crease');
  assert.ok(bloIssue && bloIssue.quickFixRound, 'Mushroom cap rim should recommend BLO crease on sharp corner round');

  const targetRd = basePat.rounds.find((r) => r.roundNumber === bloIssue.quickFixRound)!;
  const anchorOverrides: Record<number, StitchAnchor> = {};
  for (const st of targetRd.stitches) {
    anchorOverrides[st.id] = 'BLO';
  }
  const fixedPat = compilePresetModel(
    mushroom,
    YARN_GAUGES[1],
    mushroom.heightCm,
    true,
    'bottom-up',
    {},
    {},
    'spiral',
    anchorOverrides,
  );
  assert.equal(
    fixedPat.craftAudit?.issues.some(
      (i) => i.code === 'missing_blo_crease' && i.quickFixRound === bloIssue.quickFixRound,
    ),
    false,
    'Setting corner round to BLO must clear its missing_blo_crease issue',
  );
});

test('craftAudit detects long_float when two isolated stitches share an accent color across a wide round', () => {
  const preset = PRESET_MODELS[0];
  const base = compilePresetModel(preset, YARN_GAUGES[1], preset.heightCm, true, 'bottom-up');
  const wideRound = base.rounds.find((r) => r.stitchCount >= 24)!;
  assert.ok(wideRound);

  // Two opposite stitches colored with a contrasting accent -> float gap >= 10 stitches
  const s0 = wideRound.stitches[0].id;
  const sMid = wideRound.stitches[Math.floor(wideRound.stitches.length / 2)].id;
  const withFloats = compilePresetModel(
    preset,
    YARN_GAUGES[1],
    preset.heightCm,
    true,
    'bottom-up',
    { [s0]: '#2E4A8F', [sMid]: '#2E4A8F' },
  );
  const floatIssue = withFloats.craftAudit?.issues.find((i) => i.code === 'long_float');
  assert.ok(floatIssue, 'Long float span across opposite stitches must trigger long_float warning');
  assert.ok(floatIssue.roundNumbers.includes(wideRound.roundNumber));
});

test('craftAudit detects narrow_tube on thin elongated cylinders and ruffle_risk on hyperbolic flares', () => {
  // Narrow tube: radius = 0.055 * 12cm = 0.66cm -> perimeter ~4.1cm -> ~7 stitches across ~20 rounds
  const narrowProfile: ProfileControlPoint[] = [
    { r: 0.055, y: 0.0, color: '#3E6B5C' },
    { r: 0.055, y: 0.5, color: '#3E6B5C' },
    { r: 0.055, y: 1.0, color: '#3E6B5C' },
  ];
  const narrowPat = compileCrochetPattern({
    title: '细长管',
    subtitle: 'Narrow',
    sections: profileToCrossSections(narrowProfile, 12, 64),
    heightCm: 12,
    gauge: YARN_GAUGES[1],
    staggered: true,
    direction: 'bottom-up',
    openTop: true,
  });
  assert.ok(
    narrowPat.craftAudit?.issues.some((i) => i.code === 'narrow_tube'),
    'Narrow tube with <=7 sts across many rounds must trigger narrow_tube',
  );

  // Synthetic hyperbolic expansion rounds (18 -> 30 -> 50 sts in consecutive rounds -> >1.6x)
  const syntheticRuffle = {
    ...narrowPat,
    rounds: narrowPat.rounds.slice(0, 4).map((rd, idx) => ({
      ...rd,
      roundNumber: idx + 1,
      stitchCount: [12, 18, 30, 50][idx],
    })),
  };
  const report = auditCrochetCraft(syntheticRuffle);
  assert.ok(
    report.issues.some((i) => i.code === 'ruffle_risk'),
    'Consecutive steep >1.48x expansion must trigger ruffle_risk',
  );
});
