import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCrochetDsl, DSL_TEMPLATES } from './crochetDslCompiler';
import { relaxCrochetPatternPBD } from './pbdPhysics';
import { YARN_GAUGES } from './presets';
import { exportStitchMeshObj, generateFullCrochetSvg, generateRadialCrochetSvg } from './svgExporter';

test('M4.0 DSL Compiler: all 6 curated templates compile cleanly with zero errors and finite 3D XPBD geometry', () => {
  for (const tpl of DSL_TEMPLATES) {
    const res = compileCrochetDsl(tpl.source, YARN_GAUGES[1]);
    assert.equal(res.ok, true, `Template ${tpl.id} failed: ${res.errors.map((e) => e.message).join('; ')}`);
    assert.equal(res.errors.length, 0, `Template ${tpl.id} should have 0 errors`);
    assert.ok(res.pattern, `Template ${tpl.id} must produce a pattern`);
    assert.ok(res.physics, `Template ${tpl.id} must produce XPBD physics result`);
    assert.equal(res.physics.mode, 'free', `DSL template ${tpl.id} must solve in target-free mode`);
    assert.ok(res.pattern.totalStitches > 20, `Template ${tpl.id} should have > 20 stitches`);
    assert.ok(res.pattern.csn.block2_structures.faces.length > 0, `Template ${tpl.id} should generate Stitch-Mesh faces`);

    for (const lp of res.pattern.csn.block2_structures.loops) {
      assert.ok(
        Number.isFinite(lp.position[0]) &&
          Number.isFinite(lp.position[1]) &&
          Number.isFinite(lp.position[2]),
        `Loop ${lp.id} in ${tpl.id} has non-finite position`,
      );
    }
  }
});

test('M4.0 Target-Free XPBD Physics: hyperbolic excess-increase disk spontaneously buckles into 3D ruffles far more than a flat Euclidean disk', () => {
  const flatCircleDsl = `@title Flat Euclidean Circle
@open
@join joined
R1: MR 6X [6]
R2: 6V [12]
R3: (X, V) * 6 [18]
R4: (2X, V) * 6 [24]
R5: (3X, V) * 6 [30]
R6: (4X, V) * 6 [36]`;

  const flatRes = compileCrochetDsl(flatCircleDsl, YARN_GAUGES[1]);
  assert.equal(flatRes.ok, true);
  assert.ok(flatRes.physics);

  const hyperbolicTpl = DSL_TEMPLATES.find((t) => t.id === 'hyperbolic-ruffle')!;
  const hypRes = compileCrochetDsl(hyperbolicTpl.source, YARN_GAUGES[1]);
  assert.equal(hypRes.ok, true);
  assert.ok(hypRes.physics);

  const flatAmp = flatRes.physics.outOfPlaneAmplitudeMm ?? 0;
  const hypAmp = hypRes.physics.outOfPlaneAmplitudeMm ?? 0;

  assert.ok(
    hypAmp > 8.0,
    `Hyperbolic plane must buckle into 3D waves in target-free XPBD mode (got ${hypAmp}mm)`,
  );
  assert.ok(
    hypAmp > flatAmp * 2.0,
    `Hyperbolic amplitude (${hypAmp}mm) must significantly exceed Euclidean flat circle (${flatAmp}mm)`,
  );
});

test('M4.0 Target-Free XPBD Physics: closed amigurumi sphere inflates to plump 3D volume with zero target tethering', () => {
  const sphereTpl = DSL_TEMPLATES.find((t) => t.id === 'classic-amigurumi-sphere')!;
  const res = compileCrochetDsl(sphereTpl.source, YARN_GAUGES[1]);
  assert.equal(res.ok, true);
  assert.ok(res.pattern && res.physics);

  const bbox = res.physics.boundingBoxCm!;
  assert.ok(bbox.width > 3.5 && bbox.depth > 3.5 && bbox.height > 3.5, `Sphere bbox too flat: ${JSON.stringify(bbox)}`);
  assert.ok(
    res.pattern.replayVerification?.valid === true,
    'Standard closed sphere DSL must pass full 3-layer crochetProgram replay verification',
  );
});

test('M4.0 Spatial-Hash Self-Collision: prevents overlapping stitches when two rounds are initialized collapsed', () => {
  const sphereTpl = DSL_TEMPLATES.find((t) => t.id === 'classic-amigurumi-sphere')!;
  const res = compileCrochetDsl(sphereTpl.source, YARN_GAUGES[1]);
  assert.ok(res.pattern);

  // Artificially collapse all vertices near the origin and run XPBD with self-collision enabled
  const collapsed = structuredClone(res.pattern);
  for (const lp of collapsed.csn.block2_structures.loops) {
    lp.position = [lp.position[0] * 0.05, lp.position[1] * 0.05, lp.position[2] * 0.05];
  }
  const sim = relaxCrochetPatternPBD(collapsed, 90, {
    mode: 'free',
    enableSelfCollision: true,
    bendingStiffness: 0.3,
  });

  assert.ok(
    (sim.collisionResolvedCount ?? 0) > 0,
    'Spatial-hash self-collision must detect and resolve overlapping stitches',
  );
  assert.ok(
    (sim.boundingBoxCm?.width ?? 0) > 2.5,
    'Collapsed mesh must expand back to valid physical size via XPBD + self-collision',
  );
});

test('M4.0 Complex Stitch-Mesh Grammar: shells [2F, E, 2F], skips sk 1, chain bridges ch 1, and tr/E parse into exact DAG topology', () => {
  const coasterTpl = DSL_TEMPLATES.find((t) => t.id === 'shell-lace-coaster')!;
  const res = compileCrochetDsl(coasterTpl.source, YARN_GAUGES[1]);
  assert.equal(res.ok, true);
  assert.ok(res.pattern);

  assert.equal(res.stats.shellCount, 12, 'Coaster R4 + R5 should contain 12 shell fans');
  assert.ok(res.stats.chainBridgeCount >= 24, 'Coaster should contain >= 24 chain bridge stitches');
  assert.ok(res.stats.skipCount >= 24, 'Coaster should contain >= 24 skipped stitches');
  assert.equal(res.stats.hasTallStitches, true);

  const loops = res.pattern.csn.block2_structures.loops;
  assert.ok(loops.some((l) => l.heightOp === 'tr'), 'Must contain treble (tr / E) stitches');
  assert.ok(loops.some((l) => l.heightOp === 'ch' && l.parentIds.length === 0), 'Floating ch stitches must have 0 parentIds');
  assert.ok(
    res.pattern.csn.validation.maxChildrenPerLoop >= 5,
    `Shell parent must fan out to >= 5 child stitches (got ${res.pattern.csn.validation.maxChildrenPerLoop})`,
  );
});

test('M4.0 Bilingual CN/US Equivalence: Chinese and US syntax produce identical stitch counts and topology', () => {
  const cn = compileCrochetDsl(`R1: MR 6X\nR2: 6V\nR3: (X, V) * 6\nR4: (X, A) * 6`, YARN_GAUGES[1]);
  const us = compileCrochetDsl(`R1: MR 6 sc\nR2: 6 inc\nR3: (sc, inc) x6\nR4: (sc, dec) * 6`, YARN_GAUGES[1]);

  assert.equal(cn.ok, true);
  assert.equal(us.ok, true);
  assert.equal(cn.pattern!.totalStitches, us.pattern!.totalStitches);
  assert.deepEqual(
    cn.pattern!.rounds.map((r) => r.stitchCount),
    us.pattern!.rounds.map((r) => r.stitchCount),
  );
});

test('M4.0 DSL Error Diagnostics: rejects parent-count mismatch and unknown stitch tokens with accurate line numbers', () => {
  const badMismatch = compileCrochetDsl(`R1: MR 6X\nR2: 8V`, YARN_GAUGES[1]);
  assert.equal(badMismatch.ok, false);
  assert.equal(badMismatch.errors[0].line, 2);
  assert.ok(badMismatch.errors[0].message.includes('8') && badMismatch.errors[0].message.includes('6'));

  const badSyntax = compileCrochetDsl(`R1: MR 6X\nR2: 6FOOBAR`, YARN_GAUGES[1]);
  assert.equal(badSyntax.ok, false);
  assert.equal(badSyntax.errors[0].line, 2);
});

test('M4.0 Radial JIS SVG & Stitch-Mesh OBJ Exporters: emit complete well-formed vector radial chart and OBJ geometry', () => {
  const coasterTpl = DSL_TEMPLATES.find((t) => t.id === 'shell-lace-coaster')!;
  const res = compileCrochetDsl(coasterTpl.source, YARN_GAUGES[1]);
  assert.ok(res.pattern && res.physics);

  const radialSvg = generateRadialCrochetSvg(res.pattern);
  assert.ok(radialSvg.startsWith('<?xml version="1.0"'));
  assert.ok(radialSvg.includes('同心圆放射 JIS 钩针符号图解'));
  assert.ok(radialSvg.includes('R1') && radialSvg.includes('R5'), 'Radial SVG must include every round without truncation');
  assert.ok(radialSvg.includes('E 长长针') && radialSvg.includes('ch 锁针'), 'Radial SVG legend must include tr and ch');
  assert.ok(radialSvg.endsWith('</svg>'));

  const stripSvg = generateFullCrochetSvg(res.pattern);
  assert.ok(stripSvg.startsWith('<?xml version="1.0"') && stripSvg.endsWith('</svg>'));

  const obj = exportStitchMeshObj(res.pattern, res.physics.relaxedPositions);
  const vCount = (obj.match(/^v /gm) ?? []).length;
  const fCount = (obj.match(/^f /gm) ?? []).length;
  const lCount = (obj.match(/^l /gm) ?? []).length;
  assert.equal(vCount, res.pattern.totalStitches, 'OBJ vertex count must match total stitches');
  assert.equal(fCount, res.pattern.csn.block2_structures.faces.length, 'OBJ face count must match Stitch-Mesh faces');
  assert.ok(lCount >= 1, 'OBJ must include yarn path polylines');
});
