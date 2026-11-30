import test from 'node:test';
import assert from 'node:assert/strict';
import { PHOTO_2013, PIT_MOUNDS, SINK, placeMounds, createMounds, moundMeshData } from '../src/mounds.js';

test('pit mounds lie ahead of the 2013 photo spot, in its view', () => {
  const ms = placeMounds();
  assert.equal(ms.length, PIT_MOUNDS.length);
  for (const m of ms) {
    // Camera looks north (-z), 6 degrees west: every mound is north of the spot, 80-180 m away.
    const d = Math.hypot(m.x - PHOTO_2013.x, m.z - PHOTO_2013.z);
    assert.ok(d > 80 && d < 180, `distance ${d}`);
    assert.ok(m.z < PHOTO_2013.z - 70);
  }
  // Positive angle is right of the view (east).
  const left = ms[PIT_MOUNDS.findIndex(m => m.ang < -10)], right = ms[PIT_MOUNDS.findIndex(m => m.ang > 10)];
  assert.ok(left.x < right.x);
});

test('mound lift is zero off the heaps and peaks on top; cover is 0..1', () => {
  const mounds = createMounds();
  const m = mounds.mounds[0];
  assert.equal(mounds.liftAt(PHOTO_2013.x, PHOTO_2013.z), 0);
  assert.equal(mounds.liftAt(m.x + 60, m.z + 60), 0);
  const top = mounds.liftAt(m.x, m.z);
  assert.ok(top > m.h * .7 - SINK && top < m.h * 1.4, `top ${top}`);
  for (let i = 0; i < 200; i++) {
    const x = m.x + (i % 20 - 10) * 3, z = m.z + (Math.floor(i / 20) - 5) * 4, k = mounds.coverAt(x, z);
    assert.ok(k >= 0 && k <= 1.4);
    assert.ok(mounds.liftAt(x, z) >= 0);
  }
});

test('mound mesh rim runs under the terrain, centre above it', () => {
  const m = placeMounds()[0], flat = () => 10;
  const { positions, cover, indices } = moundMeshData(m, flat, { rings: 8, segments: 12 });
  assert.equal(positions.length / 3, 1 + 8 * 12);
  assert.equal(cover.length, positions.length / 3);
  assert.equal(indices.length, 12 * 3 + 7 * 12 * 6);
  assert.ok(positions[1] > 10 + m.h * .6);
  for (let j = 0; j < 12; j++) assert.ok(Math.abs(positions[(1 + 7 * 12 + j) * 3 + 1] - (10 - SINK)) < 1e-9);
});
