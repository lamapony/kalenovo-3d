import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { installCaptureClock, poseAngles } from '../src/capture.js';
import { parseParams } from '../src/params.js';
import { createDogPlayer } from '../src/life/dog/player.js';
import { createDogControls } from '../src/life/dog/controller.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('?capture=1 is off by default and parsed as a flag', () => {
  assert.equal(parseParams('').capture, false);
  assert.equal(parseParams('?capture=1').capture, true);
  assert.equal(parseParams('?capture=0').capture, false);
});

test('capture clock follows real time until frozen, then moves only by advance', () => {
  let real = 100;
  const perf = { now: () => real };
  const clock = installCaptureClock(perf);
  assert.equal(perf.now(), 100);
  real = 250;
  assert.equal(perf.now(), 250);
  assert.equal(clock.advance(10), null); // ignored before freeze
  assert.equal(clock.freeze(), 250);
  real = 9000;
  assert.equal(perf.now(), 250);
  clock.advance(1000 / 30); clock.advance(1000 / 30); clock.advance(-5);
  near(perf.now(), 250 + 2000 / 30);
  assert.equal(clock.freeze(), perf.now()); // idempotent
  assert.equal(clock.frozen, true);
});

test('pose angles follow the walker convention (forward = -sin yaw, -cos yaw)', () => {
  const a = poseAngles({ position: [0, 10, 0], target: [0, 10, -5] });
  near(a.yaw, 0); near(a.pitch, 0); assert.equal(a.fov, null);
  const b = poseAngles({ position: [0, 10, 0], target: [-5, 5, 0], fov: 40 });
  near(b.yaw, Math.PI / 2); near(b.pitch, -Math.PI / 4); assert.equal(b.fov, 40);
  // The camera built from the angles looks at the target.
  const camera = new THREE.PerspectiveCamera();
  const c = poseAngles({ position: [3, 4, 5], target: [-7, 1, 2] });
  camera.position.set(...c.position); camera.rotation.order = 'YXZ'; camera.rotation.set(c.pitch, c.yaw, 0);
  const dir = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
  const want = new THREE.Vector3(-10, -3, -3).normalize();
  near(dir.x, want.x, 1e-6); near(dir.y, want.y, 1e-6); near(dir.z, want.z, 1e-6);
});

test('dog controller takes scripted drive input instead of keys', () => {
  const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } }, flat = () => 0;
  const camera = new THREE.PerspectiveCamera();
  const player = createDogPlayer({ meta, ground: flat });
  const c = createDogControls(camera, null, { player, meta, ground: flat, doc: null, win: null });
  const x0 = player.state.x;
  let barks = 0;
  player.on('bark', () => barks++);
  for (let i = 0; i < 60; i++) c.update(1 / 30, { dir: { x: 1, z: 0 }, run: true, bark: i === 10 });
  assert.ok(player.state.x > x0 + 8, `${player.state.x}`);
  assert.equal(player.gait(), 'gallop');
  assert.equal(barks, 1);
  // Without drive the keys rule again: nothing pressed, the dog slows down.
  for (let i = 0; i < 60; i++) c.update(1 / 30);
  assert.ok(player.state.speed < .01);
});
