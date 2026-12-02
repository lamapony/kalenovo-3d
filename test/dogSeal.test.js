import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealGaps } from '../src/life/dog/seal.js';
import { createDogPlayer } from '../src/life/dog/player.js';

const house = { x: 0, z: 0, w: 4, d: 4, angle: 0 }; // walls at x = +-2

test('fence end to wall gaps the walker cannot pass are sealed', () => {
  const near = sealGaps([house], [{ a: [2.7, 0], b: [8, 0] }]); // 0.7 m: walker needs 0.8
  assert.equal(near.length, 1);
  assert.deepEqual(near[0].a, [2.7, 0]);
  assert.ok(Math.abs(near[0].b[0] - 2) < 1e-9 && Math.abs(near[0].b[1]) < 1e-9);
  assert.equal(sealGaps([house], [{ a: [3, 0], b: [8, 0] }]).length, 0); // 1 m: walker passes
  assert.equal(sealGaps([house], [{ a: [2.4, 0], b: [8, 0] }]).length, 0); // 0.4 m: closed for the dog anyway
  assert.equal(sealGaps([house], [{ a: [2, 0], b: [8, 0] }]).length, 0); // touching
});

test('fence to fence and house to shed gaps', () => {
  assert.ok(sealGaps([], [{ a: [0, 0], b: [5, 0] }, { a: [5.65, 0], b: [9, 0] }]).length > 0); // 0.65 < 0.7
  assert.equal(sealGaps([], [{ a: [0, 0], b: [5, 0] }, { a: [5.8, 0], b: [9, 0] }]).length, 0);
  const shed = { x: 3.85, z: 0, w: 2, d: 2, angle: 0 }; // 0.85 m from the house, walker needs 0.9
  assert.ok(sealGaps([house, shed], []).length > 0);
  assert.equal(sealGaps([house, { ...shed, x: 4.1 }], []).length, 0);
});

test('the sealed dog cannot slip through a gap the walker cannot pass', () => {
  const meta = { halfSizeM: 1000 }, ground = () => 0;
  // Yard closed by a wall on the left and a fence ending 0.7 m short of it.
  const fences = [{ a: [2.7, 0], b: [8, 0] }];
  const dog = createDogPlayer({ meta, ground, rects: [house], fences });
  assert.ok(dog.seals.length >= 1);
  dog.place(2.35, 1.5, 0);
  for (let i = 0; i < 180; i++) dog.step(1 / 60, { dir: { x: 0, z: -1 } });
  assert.ok(dog.state.z > 0, `dog crossed to ${dog.state.z}`);
});
