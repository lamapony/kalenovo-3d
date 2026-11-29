import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanopyGrid, fillCanopy } from '../src/canopy.js';

test('canopy cover is dense in a stand, zero in open ground, garden trees ignored', () => {
  const grid = createCanopyGrid({ halfSizeM: 500 });
  assert.equal(grid.width, 100);
  const trees = [];
  for (let x = 100; x < 300; x += 10) for (let z = 100; z < 300; z += 10) trees.push({ x: x + 5, z: z + 5, scale: 1 });
  trees.push({ x: -300, z: -300, scale: 1, garden: true });
  fillCanopy(grid, trees);
  const at = (x, z) => grid.data[(Math.floor((z + 500) / 10) * 100 + Math.floor((x + 500) / 10)) * 4];
  assert.ok(at(200, 200) > 180);
  assert.equal(at(-200, 200), 0);
  assert.equal(at(-300, -300), 0);
  assert.ok(at(95, 200) > 0 && at(95, 200) < at(200, 200)); // soft edge
});
