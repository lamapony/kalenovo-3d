import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseForestMap } from '../src/forestMap.js';
import { addStandCover, addStandRamp, createCanopyGrid, EDGE_RAMP } from '../src/canopy.js';
import { EDGE_TREES, pickEdgeTrees } from '../src/skyline.js';

const data = name => readFileSync(new URL(`../public/data/${name}`, import.meta.url));
const map = parseForestMap(new Uint8Array(gunzipSync(data('forest-map.bin'))));
const meta = JSON.parse(data('meta.json'));
// Stand-ins for roads, plots and the street: a strip and a rectangle where no stand may stand.
const road = (x, z) => Math.abs(x - z * .3 - 120) < 6;
const plot = (x, z) => x > -600 && x < -300 && z > 200 && z < 700;
const street = (x, z) => Math.abs(z - 250) < 25 && Math.abs(x) < 900;
const keep = (x, z) => !road(x, z) && !plot(x, z) && !street(x, z);
const grid = () => addStandRamp(addStandCover(createCanopyGrid(meta), map.near, keep));
const cellOf = (g, x, z) => Math.floor((z - g.z0) / g.cell) * g.width + Math.floor((x - g.x0) / g.cell);

test('edge trees stand on wood cells only, never on the roads, plots or the street', () => {
  const g = grid(), t = pickEdgeTrees({ grid: g, ground: () => 0 });
  assert.ok(t.length / 5 > 500, `${t.length / 5} trees`);
  for (let i = 0; i < t.length; i += 5) {
    const x = t[i], z = t[i + 2];
    assert.equal(g.data[cellOf(g, x, z) * 4 + 2], 255, `tree at ${x}, ${z} off the wood`);
    assert.ok(!road(x, z) && !plot(x, z) && !street(x, z));
    assert.ok(t[i + 3] >= EDGE_TREES.height[0] * .85 && t[i + 3] <= EDGE_TREES.height[1] + 1);
  }
});

test('edge trees: the same input gives the same trees, none twice, 8 m apart at least', () => {
  const a = pickEdgeTrees({ grid: grid(), ground: (x, z) => x * .01 + z * .02 });
  const b = pickEdgeTrees({ grid: grid(), ground: (x, z) => x * .01 + z * .02 });
  assert.deepEqual(a, b);
  const cells = new Map();
  for (let i = 0; i < a.length; i += 5) {
    const x = a[i], z = a[i + 2], kx = Math.floor(x / 10), kz = Math.floor(z / 10);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      for (const [ox, oz] of cells.get(`${kx + dx},${kz + dz}`) ?? []) assert.ok(Math.hypot(x - ox, z - oz) >= 7.9, `trees at ${x}, ${z} and ${ox}, ${oz}`);
    }
    const k = `${kx},${kz}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push([x, z]);
  }
});

test('edge trees: rows behind the edge, thinning to the field; fewer on the phone; within the budget', () => {
  const g = grid(), high = pickEdgeTrees({ grid: g, ground: () => 0 }), low = pickEdgeTrees({ grid: g, ground: () => 0, quality: 'low' });
  for (let i = 0; i < high.length; i += 5) {
    const c = cellOf(g, high[i], high[i + 2]);
    assert.ok(g.edge.small[c] || g.edge.dist[c] - 5 <= EDGE_TREES.depth);
  }
  assert.ok(low.length < high.length * .6);
  // Two triangles a tree: +0.06 M desktop, +0.012 M phone at most.
  assert.ok(high.length / 5 * 2 <= 50000, `${high.length / 5} trees`);
  assert.ok(low.length / 5 * 2 <= 11000, `${low.length / 5} trees on the phone`);
  assert.equal(pickEdgeTrees({ grid: createCanopyGrid(meta), ground: () => 0 }).length, 0);
});

test('the canopy surface rises behind the edge, not at it; small stands get none', () => {
  const g = grid(), n = g.width;
  let edgeCells = 0, deep = 0, smallCells = 0;
  for (let i = 0; i < n * n; i++) {
    if (!g.data[i * 4 + 2]) { assert.equal(g.data[i * 4 + 3], 0); continue; }
    if (g.edge.small[i]) { smallCells++; assert.equal(g.data[i * 4 + 3], 0); continue; }
    if (g.edge.dist[i] <= EDGE_RAMP.start) { edgeCells++; assert.equal(g.data[i * 4 + 3], 0); }
    if (g.edge.dist[i] >= EDGE_RAMP.start + EDGE_RAMP.length) { deep++; assert.equal(g.data[i * 4 + 3], 255); }
  }
  assert.ok(edgeCells > 100 && deep > 100 && smallCells > 0, `${edgeCells} ${deep} ${smallCells}`);
  // A lone 100 x 100 m block (1 ha) in an empty grid has no surface, a 130 x 130 m one (1.69 ha) has.
  for (const [side, any] of [[10, false], [13, true]]) {
    const lone = createCanopyGrid({ halfSizeM: 300 });
    for (let z = 10; z < 10 + side; z++) for (let x = 10; x < 10 + side; x++) lone.data[(z * lone.width + x) * 4 + 2] = 255;
    addStandRamp(lone);
    assert.equal(lone.data.some((v, i) => i % 4 === 3 && v > 0), any);
  }
});
