import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGrid, rasterize, flood, diffMasks, cluster } from '../tools/reachGrid.mjs';

const segment = (x, z, a, b) => ({ a: [x, z], b: [a, b] });
function yard(gap) {
  return [segment(0, 0, 4, 0), segment(4, 0, 4, 4), segment(4, 4, 0, 4), segment(0, 4, 0, 2 + gap / 2), segment(0, 2 - gap / 2, 0, 0)];
}
function run(gap) {
  const grid = makeGrid([-2, -2, 6, 6], .1), fences = yard(gap), spawn = { x: -1, z: 2 };
  const walker = flood(grid, rasterize(grid, [], fences, .45, .35), spawn);
  const dog = flood(grid, rasterize(grid, [], fences, .28, .28), spawn);
  return { grid, walker, dog };
}
const at = (grid, x, z) => Math.floor((z - grid.z0) / grid.cell) * grid.width + Math.floor((x - grid.x0) / grid.cell);

test('narrow yard gap and wide gate distinguish reachability', () => {
  // A .5 m gap is physically narrower than the .56 m dog diameter too.
  const narrow = run(.68), inside = at(narrow.grid, 2, 2);
  assert.equal(narrow.walker.mask[inside], 0);
  assert.equal(narrow.dog.mask[inside], 1);
  const wide = run(1);
  assert.equal(wide.walker.mask[inside], 1);
  assert.equal(wide.dog.mask[inside], 1);
  const closed = run(.5);
  assert.equal(closed.dog.mask[inside], 0);
});

test('rotated rectangles, blocked spawn and deterministic nearest free cell', () => {
  const grid = makeGrid([-3, -3, 3, 3], .25), rects = [{ x: 0, z: 0, w: 2, d: .5, angle: Math.PI / 4 }];
  const blocked = rasterize(grid, rects, [], .45, .35);
  assert.equal(blocked[at(grid, .6, .6)], 1);
  assert.equal(blocked[at(grid, -.9, .9)], 0);
  const a = flood(grid, blocked, { x: 0, z: 0 }), b = flood(grid, blocked, { x: 0, z: 0 });
  assert.equal(a.moved, true); assert.equal(blocked[a.start], 0); assert.equal(a.start, b.start); assert.deepEqual(a.mask, b.mask);
});

test('diff and clustering report deterministic area and geographic centroid', () => {
  const grid = makeGrid([0, 0, 4, 4], 1), dog = new Uint8Array(16), walker = new Uint8Array(16);
  dog[0] = dog[1] = dog[15] = 1;
  const mask = diffMasks(dog, walker), meta = { centerLon: 10, centerLat: 20, metersPerDegLon: 100, metersPerDegLat: 100 };
  const pockets = cluster(grid, mask, meta);
  assert.deepEqual(pockets.map(p => p.area), [2, 1]);
  assert.deepEqual(pockets[0].centroid, { x: 1, z: .5 });
  assert.deepEqual(pockets[0].bbox, [0, 0, 2, 1]);
  assert.equal(pockets[0].lon, 10.01); assert.equal(pockets[0].lat, 19.995);
  assert.deepEqual(cluster(grid, mask, meta), pockets);
});
