import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { followHeight, groundTilt } from '../src/life/dog/motion.js';
import { createDogPlayer } from '../src/life/dog/player.js';
import { createDogControls } from '../src/life/dog/controller.js';
import { ORBIT } from '../src/life/dog/camera.js';
import { createLife } from '../src/life/index.js';

const dt = 1 / 60;
const follow = (y, v, target, seconds, step = dt) => {
  const ys = [];
  for (let t = 0; t < seconds - 1e-9; t += step) { [y, v] = followHeight(y, v, target(t), step); ys.push(y); }
  return { y, v, ys };
};

test('followHeight: flat road stays exact, first frame and teleport land at once, dt 0 holds', () => {
  assert.deepEqual(follow(.12, 0, () => .12, 1).ys.filter(y => y !== .12), []);
  assert.deepEqual(followHeight(NaN, 0, .3, dt), [.3, 0]);
  assert.deepEqual(followHeight(0, 0, 5, dt), [5, 0]);
  assert.deepEqual(followHeight(.1, .4, .2, 0), [.1, .4]);
});

test('followHeight: a 10 cm step at a ribbon end is a ~0.1 s ramp without overshoot, then exact', () => {
  const { ys } = follow(0, 0, () => .1, .6);
  const at = s => ys[Math.round(s / dt) - 1];
  assert.ok(at(1 / 60) < .03, `first frame ${at(1 / 60)}`);
  assert.ok(at(.1) > .088, `after 0.1 s ${at(.1)}`);
  for (let i = 1; i < ys.length; i++) { assert.ok(ys[i] >= ys[i - 1] && ys[i] <= .1); assert.ok(ys[i] - ys[i - 1] < .03); }
  assert.equal(ys.at(-1), .1);
  // Stepping down off a 17 cm lip mirrors it.
  const down = follow(.17, 0, () => 0, .6).ys;
  assert.ok(down.every((y, i) => y <= (down[i - 1] ?? .17) && y >= 0)); assert.equal(down.at(-1), 0);
});

test('followHeight: crossing the verge lip keeps up with the slope, standing on a seam does not jitter', () => {
  // Trotting over the lip (0.6 s): the body lags the 17 cm rise by at most a few centimetres.
  const lip = t => .17 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - .1) / .6)));
  const { ys } = follow(0, 0, lip, 1.2);
  ys.forEach((y, i) => assert.ok(Math.abs(y - lip(i * dt)) < .05, `frame ${i}: ${y} vs ${lip(i * dt)}`));
  // Standing on a seam: the target stays put, the height converges to it and then never moves.
  const s = follow(.11, .5, () => .128, 1).ys;
  assert.equal(s.at(-1), .128);
  assert.deepEqual(s.slice(-30).filter(y => y !== .128), []);
});

test('followHeight: large frame times stay stable and land on the target', () => {
  for (const step of [.05, .2, .5, 2]) {
    const { ys } = follow(0, 0, () => .2, 3, step);
    assert.ok(ys.every(y => Number.isFinite(y) && y >= 0 && y <= .2), `dt ${step}`);
    assert.equal(ys.at(-1), .2);
  }
});

test('dog body rides a surface step on a short ramp and stands exactly on it', () => {
  // A 10 cm ribbon starting at z = -2 (the dog trots toward -z).
  const surface = (x, z) => (z < -2 ? .1 : 0);
  const p = createDogPlayer({ meta: { halfSizeM: 100 }, ground: surface });
  p.place(0, 0, 0);
  let prev = p.state.y, jump = 0, rising = 0;
  for (let t = 0; t < 1.5; t += dt) {
    p.step(dt, { dir: { x: 0, z: -1 } });
    jump = Math.max(jump, Math.abs(p.state.y - prev)); if (p.state.y > prev) rising++; prev = p.state.y;
  }
  for (let t = 0; t < 1.5; t += dt) p.step(dt, {});
  // Trotting (5.7 cm a frame) the 4 tilt samples cross the step one by one; the body rises over
  // many frames, never more than 3.5 cm in one.
  assert.ok(jump < .035 && rising >= 6, `largest frame jump ${jump}, rising frames ${rising}`);
  assert.equal(p.state.y, groundTilt(surface, p.state.x, p.state.z, p.state.heading, { halfLength: .65 * .32, halfWidth: .55 * .15 }).y);
  // place() (spawn, teleport, reset) lands at once.
  p.place(0, -10, 0); assert.equal(p.state.y, .1);
});

test('camera floor follows the surface step smoothly and resets at once', () => {
  const camera = new THREE.PerspectiveCamera();
  let raised = 0;
  const surface = () => raised;
  const player = createDogPlayer({ meta: { halfSizeM: 100, defaultSpawn: { x: 0, z: 0 } }, ground: surface });
  // Look up from low so the floor holds the camera.
  const c = createDogControls(camera, null, { player, meta: { defaultSpawn: { x: 0, z: 0 } }, ground: surface, doc: null, win: null, inspect: { x: 0, z: 0, yaw: 0, pitch: 30, height: 2 } });
  for (let i = 0; i < 60; i++) c.update(dt);
  const y0 = camera.position.y;
  assert.ok(Math.abs(y0 - ORBIT.groundClearance) < 1e-9, `${y0}`);
  raised = 2; // whole world two metres up: a teleport, lands at once
  c.update(dt); assert.ok(camera.position.y >= 2 + ORBIT.groundClearance - 1e-9);
  for (let i = 0; i < 60; i++) c.update(dt);
  const y1 = camera.position.y;
  raised = 2.1; c.update(dt); // a 10 cm step: eased
  assert.ok(camera.position.y > y1 && camera.position.y < 2.1 + ORBIT.groundClearance - .05);
  for (let i = 0; i < 30; i++) c.update(dt);
  assert.ok(camera.position.y >= 2.1 + ORBIT.groundClearance - 1e-6);
});

test('dog body follows a plain slope as it is while walking', () => {
  const slope = (x, z) => -.3 * z;
  const p = createDogPlayer({ meta: { halfSizeM: 100 }, ground: slope });
  p.place(0, 0, 0);
  let worst = 0;
  for (let t = 0; t < 2; t += dt) {
    p.step(dt, { dir: { x: 0, z: -1 } });
    worst = Math.max(worst, Math.abs(p.state.y - groundTilt(slope, p.state.x, p.state.z, p.state.heading, { halfLength: .65 * .32, halfWidth: .55 * .15 }).y));
  }
  assert.ok(worst < 1e-9, `lag on a 0.3 slope ${worst}`);
});

test('createLife: the dog stands on the given walk surface, the walker path ignores it', () => {
  const life = createLife({ params: { life: 1, player: 'dog' }, meta: { halfSizeM: 100, defaultSpawn: { x: 0, z: 0 } }, ground: () => 0, surface: () => .25 });
  assert.equal(life.player.state.y, .25);
  const controls = life.createControls(new THREE.PerspectiveCamera(), null, { doc: null, win: null });
  controls.update(dt);
  assert.equal(life.player.state.y, .25);
});
