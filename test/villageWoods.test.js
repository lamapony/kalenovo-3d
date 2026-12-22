import test from 'node:test';
import assert from 'node:assert/strict';
import { createVillageWoods, rectDistance, VILLAGE } from '../src/villageWoods.js';

// 10 m cells over a 1 km square, all trees: a village in the middle, a wood to the east.
function layer(fill) {
  const n = 100, cell = 10, half = 500, cells = new Uint8Array(n * n);
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) cells[row * n + col] = fill(-half + (col + .5) * cell, -half + (row + .5) * cell) ? 1 : 0;
  return { n, cell, half, levels: 4, cells };
}
const house = (x, z) => ({ x, z, w: 8, d: 6, angle: .3 });

test('rectDistance is 0 inside and euclidean outside a turned rect', () => {
  const r = { x: 10, z: 0, w: 4, d: 2, angle: Math.PI / 2 };
  assert.equal(rectDistance(10, 0, r), 0);
  assert.ok(Math.abs(rectDistance(10, 5, r) - 3) < 1e-9);
  assert.ok(Math.abs(rectDistance(14, 0, r) - 3) < 1e-9);
});

test('no stand tree within 90 m of a building or plot except in a real wood', () => {
  const houses = [house(0, 0), house(30, 10), house(-40, -20)];
  const plots = [{ x: 0, z: 40, w: 20, d: 40, angle: 0 }, { x: 250, z: -150, w: 10, d: 10, angle: 0 }];
  // Garden cells round the houses, a big wood east of x = 120 and a small copse (1 ha) by the second plot.
  const big = (x, z) => x > 120 && x < 400 && Math.abs(z) < 150;
  const copse = (x, z) => x > 200 && x < 300 && z < -200 && z > -300;
  const L = layer((x, z) => big(x, z) || copse(x, z) || Math.hypot(x, z) < 110);
  const woods = createVillageWoods(L, houses, plots);
  let checked = 0;
  for (let z = -495; z < 500; z += 3.7) for (let x = -495; x < 500; x += 3.7) {
    if (!woods.keep(x, z)) continue;
    const dB = Math.min(...houses.map(r => rectDistance(x, z, r)));
    const dP = Math.min(dB, ...plots.map(r => rectDistance(x, z, r)));
    if (dP > VILLAGE.reach) continue;
    checked++;
    assert.ok(woods.inWood(x, z), `kept at ${x},${z} inside the village`);
    assert.ok(dB > VILLAGE.woodGap, `wood tree ${dB.toFixed(1)} m from a building`);
  }
  assert.ok(checked > 50, 'the big wood reaches into the 90 m band');
  // The big wood is kept inside the band, the garden cells and the copse (too close / too small) are not.
  assert.ok(woods.inWood(150, 0) && woods.keep(150, 0));
  assert.ok(!woods.keep(60, 0) && !woods.keep(-90, 0) && !woods.keep(250, -210));
  // Beyond the village everything is kept as mapped.
  assert.ok(woods.keep(-300, 300) && woods.keep(450, 450));
});

test('a 1.5 ha patch far from houses is a wood, a smaller one is a garden', () => {
  const houses = [house(-300, 0)];
  const plots = [{ x: 0, z: 0, w: 300, d: 300, angle: 0 }];
  const L = layer((x, z) => (x > -100 && x < 50 && z > 0 && z < 100) || (x > 100 && x < 200 && z > 0 && z < 100));
  const woods = createVillageWoods(L, houses, plots);
  assert.ok(woods.inWood(0, 50), '150 cells');
  assert.ok(!woods.inWood(150, 50), '100 cells');
  assert.ok(!woods.keep(150, 50));
});
