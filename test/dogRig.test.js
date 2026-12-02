import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaitTarget, gaitName, smoothGait, strideLength, advancePhase, blendOffsets, quadrupedRig, legAngles, bodyMotion, footHeight, GAIT_OFFSETS } from '../src/life/rig.js';

test('gait target follows speed thresholds', () => {
  assert.deepEqual(gaitTarget(0), { amount: 0, trot: 0, gallop: 0 });
  assert.equal(gaitTarget(.1).amount, 0);
  assert.equal(gaitName(gaitTarget(1.5)), 'walk');
  assert.equal(gaitName(gaitTarget(3.4)), 'trot');
  assert.equal(gaitName(gaitTarget(8)), 'gallop');
  assert.equal(gaitName(gaitTarget(0)), 'stand');
  const w = gaitTarget(1.5), t = gaitTarget(3.4), g = gaitTarget(8);
  assert.equal(w.trot, 0); assert.equal(t.trot, 1); assert.equal(t.gallop, 0); assert.equal(g.gallop, 1);
  for (let s = 0; s < 9; s += .25) assert.ok(gaitTarget(s + .25).gallop >= gaitTarget(s).gallop);
});

test('gait smoothing converges without overshoot', () => {
  const state = { amount: 0, trot: 0, gallop: 0 }, target = gaitTarget(8);
  smoothGait(state, target, .05);
  assert.ok(state.gallop > 0 && state.gallop < .5);
  for (let i = 0; i < 100; i++) smoothGait(state, target, .05);
  assert.ok(Math.abs(state.gallop - 1) < 1e-6 && state.gallop <= 1);
  smoothGait(state, target, 0);
  assert.ok(state.gallop <= 1);
});

test('stride and phase', () => {
  assert.ok(strideLength(1.5) < strideLength(3.4) && strideLength(3.4) < strideLength(8));
  assert.ok(Math.abs(strideLength(3.4) - 1.2) < 1e-9);
  assert.ok(strideLength(10) > strideLength(8));
  const p = advancePhase(.9, .6, 3.4);
  assert.ok(p >= 0 && p < 1 && Math.abs(p - .4) < 1e-9);
  assert.equal(advancePhase(.3, -1, 2), .3);
});

test('footfall offsets blend between gaits', () => {
  assert.deepEqual(blendOffsets(0, 0), GAIT_OFFSETS.walk);
  assert.deepEqual(blendOffsets(1, 0), GAIT_OFFSETS.trot);
  assert.deepEqual(blendOffsets(1, 1), GAIT_OFFSETS.gallop);
  const trot = GAIT_OFFSETS.trot;
  assert.equal(trot[0], trot[3]); assert.equal(trot[1], trot[2]);
});

test('rig stands on the ground and feet stay near or above it in every gait', () => {
  const rig = quadrupedRig({ height: .55, length: .65 });
  const stand = legAngles(rig, { phase: 0, amount: 0, trot: 0, gallop: 0 });
  stand.forEach((pose, leg) => assert.ok(Math.abs(footHeight(rig, leg, pose)) < .02, `leg ${leg} ${footHeight(rig, leg, pose)}`));
  for (const blend of [{ trot: 0, gallop: 0 }, { trot: 1, gallop: 0 }, { trot: 1, gallop: 1 }])
    for (let p = 0; p < 1; p += .05) {
      const poses = legAngles(rig, { phase: p, amount: 1, ...blend });
      poses.forEach((pose, leg) => assert.ok(footHeight(rig, leg, pose) > -.02));
      const m = bodyMotion(rig, { phase: p, amount: 1, ...blend });
      assert.ok(Math.abs(m.bob) <= .05 + 1e-9 && Math.abs(m.pitch) <= .13);
    }
  for (const v of Object.values(bodyMotion(rig, { phase: .3, amount: 0, trot: 0, gallop: 0 }))) assert.equal(Math.abs(v), 0);
});

test('rig scales with size', () => {
  const small = quadrupedRig({ height: .4, length: .5 }), big = quadrupedRig({ height: .8, length: 1 });
  assert.ok(big.shoulder.y > small.shoulder.y && big.hip.z > small.hip.z && big.frontUpper > small.frontUpper);
  const player = quadrupedRig({ height: .6, length: .72 });
  const stand = legAngles(player, { phase: 0, amount: 0, trot: 0, gallop: 0 });
  stand.forEach((pose, leg) => assert.ok(Math.abs(footHeight(player, leg, pose)) < .02, `leg ${leg}`));
  for (const blend of [{ trot: 0, gallop: 0 }, { trot: 1, gallop: 0 }, { trot: 1, gallop: 1 }])
    for (let p = 0; p < 1; p += .1)
      legAngles(player, { phase: p, amount: 1, ...blend }).forEach((pose, leg) => assert.ok(footHeight(player, leg, pose) > -.02));
});
