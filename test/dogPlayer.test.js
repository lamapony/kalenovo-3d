import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createDogPlayer, DOG_MOVE } from '../src/life/dog/player.js';
import { createDogControls } from '../src/life/dog/controller.js';
import { ORBIT } from '../src/life/dog/camera.js';

const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } };
const flat = () => 0;
const run = (player, seconds, input) => { for (let t = 0; t < seconds; t += 1 / 60) player.step(1 / 60, input); };

test('dog walks, trots and gallops toward the input direction', () => {
  const p = createDogPlayer({ meta, ground: flat });
  p.place(0, 0, 0);
  run(p, 2, { dir: { x: 0, z: -1 } });
  assert.ok(Math.abs(p.state.speed - DOG_MOVE.trot) < 1e-6);
  assert.equal(p.gait(), 'trot');
  assert.ok(p.state.z < -4 && Math.abs(p.state.x) < 1e-6);
  run(p, 2, { dir: { x: 0, z: -1 }, run: true });
  assert.equal(p.gait(), 'gallop');
  run(p, 2, { dir: { x: 0, z: -1 }, walk: true });
  assert.equal(p.gait(), 'walk');
  run(p, 2, {});
  assert.equal(p.gait(), 'stand'); assert.equal(p.state.speed, 0);
});

test('dog turns at most 540 deg/s and slows while turning round', () => {
  const p = createDogPlayer({ meta, ground: flat });
  p.place(0, 0, 0);
  p.step(.1, { dir: { x: 0, z: 1 } }); // behind it
  assert.ok(Math.abs(Math.abs(p.state.heading) - DOG_MOVE.turnRate * .1) < 1e-9);
  assert.ok(p.state.speed < DOG_MOVE.trot * .3);
});

test('a fence stops the 0.28 m dog and the gait drops to stand', () => {
  const p = createDogPlayer({ meta, ground: flat, fences: [{ a: [-5, -1], b: [5, -1] }] });
  p.place(0, 0, 0);
  run(p, 3, { dir: { x: 0, z: -1 } });
  assert.ok(p.state.z > -1 + DOG_MOVE.radius - 1e-6, `${p.state.z}`);
  assert.equal(p.gait(), 'stand');
});

test('houses and dynamic blockers stop the dog', () => {
  const p = createDogPlayer({ meta, ground: flat, rects: [{ x: 0, z: -3, w: 4, d: 2, angle: 0 }], dynamicBlockers: x => x > 1.5 });
  p.place(0, 0, 0);
  run(p, 3, { dir: { x: 0, z: -1 } });
  assert.ok(p.state.z > -2 + DOG_MOVE.houseMargin - 1e-6);
  run(p, 3, { dir: { x: 1, z: 0 } });
  assert.ok(p.state.x <= 1.5);
});

test('bark is a 0.5 s one-shot with an event', () => {
  const p = createDogPlayer({ meta, ground: flat }), heard = [];
  const off = p.on('bark', e => heard.push(e));
  p.place(1, 2, 0);
  p.step(1 / 60, { bark: true });
  p.step(1 / 60, { bark: true });
  assert.equal(heard.length, 1); assert.deepEqual([heard[0].x, heard[0].z], [1, 2]);
  run(p, .2, {});
  assert.ok(p.state.bark > .5 && p.state.jaw > 0);
  run(p, .4, {});
  assert.equal(p.state.bark, 0);
  off(); p.step(1 / 60, { bark: true });
  assert.equal(heard.length, 1);
});

test('idle dog sniffs after a while; instance state is complete', () => {
  const p = createDogPlayer({ meta, ground: (x, z) => 3 - z * .1 });
  p.place(0, 0, 0);
  run(p, 7, {});
  assert.ok(p.state.sniff > .9);
  const s = p.instance({}, false);
  assert.equal(s.scale, 0); assert.ok(Math.abs(s.pitch - Math.atan(.1)) < 1e-3); assert.ok(Math.abs(s.y - 3) < 1e-9);
  for (const v of Object.values(s)) assert.ok(Number.isFinite(v));
});

test('controller places the camera behind the dog without a DOM', () => {
  const camera = new THREE.PerspectiveCamera();
  const player = createDogPlayer({ meta, ground: flat });
  const c = createDogControls(camera, null, { player, meta, ground: flat, doc: null, win: null });
  // Start: dog ahead of the spawn along yaw 1.75, camera near the spawn at about 1.4 m.
  assert.ok(Math.hypot(camera.position.x, camera.position.z) < .3);
  assert.ok(Math.abs(camera.position.y - 1.4) < .02);
  assert.ok(Math.abs(player.state.heading - 1.75) < 1e-9);
  for (let i = 0; i < 30; i++) c.update(1 / 60);
  assert.equal(c.camera.eye, false);
  // Inspection point: the dog stands there facing the yaw, the camera behind it.
  const inspect = { x: 10, z: 5, yaw: 90, pitch: 0, height: 2.5 };
  const d = createDogControls(camera, null, { player, meta, ground: flat, inspect, doc: null, win: null });
  assert.deepEqual([player.state.x, player.state.z], [10, 5]);
  assert.ok(camera.position.x > 10 + ORBIT.distance * .9);
  d.reset();
});

test('controller drops to the dog-eye view when a wall is right behind', () => {
  const camera = new THREE.PerspectiveCamera();
  const wall = [{ x: 0, z: .9, w: 6, d: .4, angle: 0 }];
  const player = createDogPlayer({ meta, ground: flat, rects: wall });
  const c = createDogControls(camera, null, { player, meta, ground: flat, rects: wall, inspect: { x: 0, z: 0, yaw: 0, pitch: 0 }, doc: null, win: null });
  c.update(1 / 60);
  assert.equal(c.camera.eye, true);
  assert.ok(camera.position.z < 0 && Math.abs(camera.position.y - .55 * 1.24) < 1e-6);
  // Resized player dog scales camera follow and eye height cleanly.
  const scaledDog = { heightM: .6, lengthM: .72 };
  const sp = createDogPlayer({ meta, ground: flat, rects: wall, dog: scaledDog });
  const sc = createDogControls(camera, null, { player: sp, meta, ground: flat, rects: wall, dog: scaledDog, inspect: { x: 0, z: 0, yaw: 0, pitch: 0 }, doc: null, win: null });
  sc.update(1 / 60);
  assert.equal(sc.camera.eye, true);
  assert.ok(Math.abs(camera.position.y - .6 * 1.24) < 1e-6);
});
