import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { inflateForestMap, parseForestMap, forestAt, layerValue, leaflessShare, coverTexture } from '../src/forestMap.js';

const FILE = new URL('../public/data/forest-map.bin', import.meta.url);
const map = parseForestMap(new Uint8Array(gunzipSync(readFileSync(FILE))));

test('forest map: one compact file, both layers centred on the scene', () => {
  assert.ok(statSync(FILE).size <= 60 * 1024, `${statSync(FILE).size} bytes`);
  assert.deepEqual([map.near.n, map.near.cell, map.near.half, map.near.levels], [360, 10, 1800, 8]);
  assert.deepEqual([map.far.n, map.far.cell, map.far.half, map.far.levels], [500, 30, 7500, 4]);
  const share = l => l.cells.reduce((s, v) => s + (v > 0), 0) / l.cells.length;
  // WorldCover 2021: about half of the walkable tile and two thirds of the land out to 7.5 km is forest.
  assert.ok(share(map.near) > .45 && share(map.near) < .6, `near ${share(map.near)}`);
  assert.ok(share(map.far) > .6 && share(map.far) < .7, `far ${share(map.far)}`);
  let leafless = 0, n = 0;
  for (const v of map.near.cells) if (v) { leafless += leaflessShare(map.near, v); n++; }
  // About 40 % of the tree cover is leafless in winter (Sentinel-2, late autumn).
  assert.ok(leafless / n > .3 && leafless / n < .5, `leafless ${leafless / n}`);
});

test('forest map: inflate handles gzip and plain bytes alike', async () => {
  const gz = readFileSync(FILE);
  const a = await inflateForestMap(gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength));
  const plain = gunzipSync(gz);
  const b = await inflateForestMap(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength));
  assert.deepEqual(parseForestMap(a).near.cells, parseForestMap(b).near.cells);
  assert.throws(() => parseForestMap(new Uint8Array(16)), /not a forest map/);
});

test('forest map: lookups use the near layer inside the tile and the far layer beyond', () => {
  // Row 0 is north: z = -half + (row + .5) * cell.
  const n = map.near;
  for (const [row, col] of [[0, 0], [100, 250], [359, 359], [180, 3]]) {
    const x = -n.half + (col + .5) * n.cell, z = -n.half + (row + .5) * n.cell, v = n.cells[row * n.n + col];
    assert.equal(layerValue(n, x, z), v);
    assert.equal(forestAt(map, x, z).trees, v > 0);
  }
  const f = map.far, x = 3000, z = -4000, v = f.cells[Math.floor((z + f.half) / f.cell) * f.n + Math.floor((x + f.half) / f.cell)];
  assert.equal(forestAt(map, x, z).trees, v > 0);
  assert.equal(forestAt(map, 9000, 0).trees, false);
  const c = coverTexture(n, x => x > 0);
  for (let i = 0; i < n.n * n.n; i++) {
    const col = i % n.n, keep = -n.half + (col + .5) * n.cell > 0;
    assert.equal(c.data[i * 4] === 255, n.cells[i] > 0 && keep);
  }
});

test('review: a missing, corrupt or truncated forest map reads as null, not a failed start', async () => {
  const { readForestMap } = await import('../src/forestMap.js');
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await readForestMap(new ArrayBuffer(0)), null);
    assert.equal(await readForestMap(new TextEncoder().encode('<!doctype html>').buffer), null);
    assert.equal(await readForestMap(new Uint8Array([0x1f, 0x8b, 1, 2, 3]).buffer), null);
  } finally { console.warn = warn; }
});
