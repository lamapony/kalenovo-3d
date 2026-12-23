import test from 'node:test';
import assert from 'node:assert/strict';
import { bakeSwardTile, coverBias, SWARD_SHARE } from '../src/swardTile.js';
import { swardCoverAt, swardDepth, tuftSpot, tuftBlades, cellHash, swardPlaces, createSwardGrass } from '../src/swardGrass.js';

const tile = bakeSwardTile({ size: 256 });
const bias = coverBias(tile, SWARD_SHARE.verge);

test('sward grass: the hex cover has about the share of snow asked for', () => {
  let c = 0, n = 0;
  for (let z = 0; z < 30; z += .11) for (let x = 0; x < 30; x += .11) { c += swardCoverAt(tile, x, z, bias); n++; }
  assert.ok(Math.abs(c / n - SWARD_SHARE.verge) < .08, `${c / n}`);
});

test('sward grass: every tuft stands on a brown spot inside a family, never where free() says no', () => {
  const cell = .62;
  let placed = 0;
  for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++) {
    const t = tuftSpot(tile, i, j, cell, () => bias, x => x > 5);
    if (t < 0) continue;
    placed++;
    const x = (i + .1 + cellHash(i, j, 11 + t) * .8) * cell, z = (j + .1 + cellHash(i, j, 23 + t) * .8) * cell;
    assert.ok(x > 5);
    assert.ok(swardCoverAt(tile, x, z, bias) < .25);
    assert.ok(swardDepth < .52, `tuft outside a family of grass: depth ${swardDepth}`); // swardDepth: a live binding
  }
  assert.ok(placed > 30 && placed < 1600, `${placed}`);
  assert.equal(tuftSpot(tile, 3, 3, cell, () => null, () => true), -1);
});

test('sward grass: blades and budget', () => {
  const { pos, blade } = tuftBlades(9);
  assert.equal(pos.length / 9, 10); // 9 blades + the tall stalk, one triangle each
  assert.equal(Math.max(...blade), 9);
  const slots = (Math.ceil(40 / .62) + 1) ** 2, low = (Math.ceil(20 / .62) + 1) ** 2;
  assert.ok(slots * 10 <= 80000 && slots <= 6000, `${slots}`);
  assert.ok(low * 8 <= 15000 && low <= 1200, `${low}`);
});

test('sward places: roads, rects and masks block', () => {
  const { biasAt, free } = swardPlaces({ tile, shares: SWARD_SHARE, roads: [{ a: [0, 0], b: [10, 0], radius: 3 }], rects: [{ x: 20, z: 20, w: 4, d: 4, angle: 0 }] });
  assert.equal(free(5, 1), false);
  assert.equal(free(5, 4), true);
  assert.equal(free(20, 21), false);
  assert.ok(Math.abs(biasAt(50, 50) - coverBias(tile, SWARD_SHARE.meadow)) < 1e-9);
});

test('sward grass: update fills slots round the camera with tufts on brown spots', () => {
  const g = createSwardGrass({ tile, biasAt: () => bias, free: () => true, height: () => 1 });
  g.update({ position: { x: 3.3, z: -7.1 } });
  const inst = g.mesh.geometry.getAttribute('tuft').array;
  let n = 0;
  for (let k = 0; k < g.slots; k++) if (inst[k * 4 + 3] > 0) {
    n++;
    assert.ok(Math.abs(inst[k * 4 + 1] - .995) < 1e-6);
    assert.ok(Math.abs(inst[k * 4] - 3.3) < 21 && Math.abs(inst[k * 4 + 2] + 7.1) < 21);
    assert.ok(swardCoverAt(tile, inst[k * 4], inst[k * 4 + 2], bias) < .25);
  }
  assert.ok(n > 300, `${n}`);
});
