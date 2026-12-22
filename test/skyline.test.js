import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseForestMap, layerValue } from '../src/forestMap.js';
import { createGroundSampler, parseHeightmap } from '../src/heightfield.js';
import { SKYLINE, pickSkylineTrees } from '../src/skyline.js';

const data = name => readFileSync(new URL(`../public/data/${name}`, import.meta.url));
const map = parseForestMap(new Uint8Array(gunzipSync(data('forest-map.bin'))));
const dem = JSON.parse(data('dem-info.json')), meta = JSON.parse(data('meta.json'));
const farBuf = data('heightmap-far-7500m-257.f32');
const far = parseHeightmap(farBuf.buffer.slice(farBuf.byteOffset, farBuf.byteOffset + farBuf.byteLength), dem.far.gridSize);
const ground = createGroundSampler({ gridSize: dem.far.gridSize, halfSizeM: dem.far.halfSizeM, centerElev: meta.centerElev }, far);
const args = quality => ({ map, ground, origin: { x: 252, z: 273, eye: 1.5 }, nearHalf: dem.near.halfSizeM, quality });

test('skyline trees: on wood cells of the far map, on the far ground, none on the near tile', () => {
  const t0 = performance.now(), trees = pickSkylineTrees(args('high')), ms = performance.now() - t0;
  const count = trees.length / 5;
  assert.ok(count > 5000 && count < 60000, `${count} trees`); // budget: 2 triangles a tree, +0.12 M
  for (let i = 0; i < trees.length; i += 5) {
    const [x, y, z, h, leafless] = trees.subarray(i, i + 5);
    assert.ok(Math.max(Math.abs(x), Math.abs(z)) > dem.near.halfSizeM + SKYLINE.margin, `near tile ${x} ${z}`);
    assert.ok(layerValue(map.far, x, z) > 0, `no wood at ${x} ${z}`);
    assert.ok(Math.abs(y - (ground(x, z) - SKYLINE.sink)) < 1e-3);
    assert.ok(SKYLINE.sink >= 1.9 + 1.5, 'base below the drawn far mesh (bilinear vs triangles up to 1.9 m)');
    assert.ok(h >= SKYLINE.height[0] * .85 + SKYLINE.sink - 1.5 && h <= SKYLINE.height[1] + SKYLINE.sink - 1.5);
    assert.ok(leafless === 0 || leafless === 1);
  }
  console.log(`skyline: ${count} trees in ${ms.toFixed(0)} ms`);
});

test('skyline trees: the same every time, fewer on the phone, none without a forest map', () => {
  assert.deepEqual(pickSkylineTrees(args('high')), pickSkylineTrees(args('high')));
  const low = pickSkylineTrees(args('low')).length / 5;
  assert.ok(low > 500 && low <= 10000, `${low} trees on the phone`); // +0.02 M triangles
  assert.equal(pickSkylineTrees({ ...args('high'), map: null }).length, 0);
});

test('hill wood and skyline shaders: smoothstep edges ascending, fwidth kept off zero', () => {
  for (const f of ['src/hillWood.js', 'src/skylineMesh.js']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) assert.ok(Number(m[1]) < Number(m[2]), `${f}: ${m[0]}`);
  }
  const mesh = readFileSync(new URL('../src/skylineMesh.js', import.meta.url), 'utf8');
  assert.match(mesh, /max\(fwidth\(w\), 1e-4\)/);
});
