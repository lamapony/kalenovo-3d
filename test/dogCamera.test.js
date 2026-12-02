import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORBIT, orbitOffset, targetAboveBack, createRayIndex, castCameraRay, resolveDistance } from '../src/life/dog/camera.js';
import { wrapAngle, headingOf, turnToward, smoothDamp, inputDirection, groundTilt } from '../src/life/dog/motion.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('orbit offset sits behind the view direction', () => {
  for (const yaw of [0, 1.75, -2.5]) {
    const [x, y, z] = orbitOffset(yaw, ORBIT.pitch, 2.6);
    near(Math.hypot(x, y, z), 2.6);
    // Behind = opposite of the walker forward (-sin yaw, -cos yaw).
    assert.ok(x * -Math.sin(yaw) + z * -Math.cos(yaw) < 0);
    assert.ok(y > 0);
  }
  // Default framing: camera about 1.4 m above the ground over a 0.55 m dog.
  near(.55 + targetAboveBack(ORBIT.distance) + orbitOffset(0, ORBIT.pitch, ORBIT.distance)[1], 1.4, .01);
  assert.ok(targetAboveBack(1.5) < targetAboveBack(2.6) && targetAboveBack(5) <= .85);
});

const fence = { a: [-5, -2], b: [5, -2] };
test('camera ray stops short of a fence', () => {
  const index = createRayIndex([], [fence]);
  near(castCameraRay(index, 0, 0, 0, -4), 2 - ORBIT.fenceMargin, .06);
  near(castCameraRay(index, 0, 0, 0, 4), 4);
  near(castCameraRay(index, 0, 0, 3, 0), 3);
  // A dog pressed against the fence keeps the camera on its own side, not through the fence.
  near(castCameraRay(index, 0, -1.9, 0, 1), 2.9);
  assert.ok(castCameraRay(index, 0, -1.9, 0, -4) <= .1 + 1e-9);
});

test('camera ray stops short of a rotated house rect', () => {
  const rect = { x: 0, z: 5, w: 4, d: 2, angle: Math.PI / 2 }; // 2 m wide along x after rotation
  const index = createRayIndex([rect], []);
  near(castCameraRay(index, 0, 0, 0, 8), 5 - 2 - ORBIT.rectMargin, .06);
  near(castCameraRay(index, 3, 0, 3, 8), 8);
  // A start inside the margin ignores that house.
  near(castCameraRay(index, 0, 3.9, 0, 0), 3.9, 1e-6);
  assert.equal(castCameraRay(index, 1, 1, 1, 1), 0);
});

test('distance resolution: pull in, then dog-eye view', () => {
  assert.deepEqual(resolveDistance(2.6, 3), { distance: 2.6, eye: false });
  assert.deepEqual(resolveDistance(2.6, 1.8), { distance: 1.8, eye: false });
  assert.deepEqual(resolveDistance(2.6, .65), { distance: .7, eye: false });
  assert.deepEqual(resolveDistance(2.6, .5), { distance: 0, eye: true });
});

test('heading smoothing turns the short way at the rate limit', () => {
  near(Math.abs(wrapAngle(3 * Math.PI)), Math.PI, 1e-9); near(wrapAngle(.5 - 4 * Math.PI), .5, 1e-9);
  near(headingOf(0, -1), 0); near(headingOf(-1, 0), Math.PI / 2);
  const rate = 540 * Math.PI / 180;
  near(turnToward(0, 1, rate, .001), rate * .001);
  near(turnToward(0, .1, rate, 1), .1);
  // From 170 deg to -170 deg goes through 180, not back through 0.
  const h = turnToward(170 * Math.PI / 180, -170 * Math.PI / 180, rate, .01);
  assert.ok(Math.abs(h) > 170 * Math.PI / 180);
  const d = inputDirection(1, 0, 1.75);
  near(headingOf(d.x, d.z), 1.75, 1e-9);
  assert.equal(inputDirection(0, 0, 1), null);
});

test('critically damped follow settles without overshoot', () => {
  let x = 0, v = 0, max = 0;
  for (let i = 0; i < 120; i++) { [x, v] = smoothDamp(x, 1, v, .12, 1 / 60); max = Math.max(max, x); }
  near(x, 1, 1e-3); assert.ok(max <= 1 + 1e-6);
  [x] = smoothDamp(0, 1, 0, .12, .12);
  assert.ok(x > .4 && x < .8);
});

test('ground-aligned pitch and roll', () => {
  const slope = (x, z) => -z * .1 + x * .05; // rises to the north (-z) and the east (+x)
  const north = groundTilt(slope, 0, 0, 0);
  near(north.pitch, Math.atan(.1), 1e-9); near(north.roll, Math.atan(.05), 1e-9);
  const south = groundTilt(slope, 0, 0, Math.PI);
  near(south.pitch, -Math.atan(.1), 1e-9);
  const flat = groundTilt(() => 2, 0, 0, 1);
  assert.equal(flat.pitch, 0); assert.equal(flat.y, 2);
  assert.ok(groundTilt((x, z) => -z * 10, 0, 0, 0).pitch <= .4);
});
