import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseForestMap, layerValue, leaflessShare } from '../src/forestMap.js';
import { STAND, KIND, plantChunk, chunkDistance, chunkLevels, LEVELS, SURFACE, hash01 } from '../src/forestPlace.js';
import { addStandCover } from '../src/canopy.js';

const map = parseForestMap(new Uint8Array(gunzipSync(readFileSync(new URL('../public/data/forest-map.bin', import.meta.url)))));
const n = STAND.chunk / STAND.sub;

// A dense block of the near layer: chunks whose cells are nearly all trees.
function denseChunks(count) {
  const out = [];
  for (let cz = -18; cz < 18 && out.length < count; cz++) for (let cx = -18; cx < 18 && out.length < count; cx++) {
    let trees = 0;
    for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) trees += layerValue(map.near, cx * 100 + i * 10 + 5, cz * 100 + j * 10 + 5) > 0;
    if (trees === 100) out.push([cx, cz]);
  }
  return out;
}

test('stands: a chunk is the same whenever and in whatever order it is planted', () => {
  const [[cx, cz]] = denseChunks(1);
  const a = plantChunk(map, cx, cz), b = plantChunk(map, cx, cz);
  assert.deepEqual(a, b);
  assert.ok(a.length > 0);
  for (const t of a) {
    assert.ok(t.x >= cx * 100 && t.x < cx * 100 + 100 && t.z >= cz * 100 && t.z < cz * 100 + 100);
    assert.ok(t.seed >= 0 && t.seed < 1 && t.lean >= 0 && t.lean < 1);
  }
  assert.ok(hash01(3, 4, 5) !== hash01(4, 3, 5) && hash01(3, 4, 5) !== hash01(3, 4, 6));
});

test('stands: closed stands, a tree every 5 to 6 m, only in map cells with trees', () => {
  const chunks = denseChunks(6);
  assert.equal(chunks.length, 6);
  for (const [cx, cz] of chunks) {
    const trees = plantChunk(map, cx, cz);
    // 400 sub-cells of 5 m, about 84 % kept: mean spacing sqrt(10000 / count) 5..6 m.
    const spacing = Math.sqrt(1e4 / trees.length);
    assert.ok(spacing >= 5 && spacing <= 6, `spacing ${spacing}`);
  }
  for (let cz = -20; cz < 20; cz += 3) for (let cx = -20; cx < 20; cx += 3) {
    for (const t of plantChunk(map, cx, cz)) {
      const inNear = Math.abs(t.x) < map.near.half && Math.abs(t.z) < map.near.half;
      assert.ok(layerValue(inNear ? map.near : map.far, t.x, t.z) > 0);
    }
  }
});

test('stands: keep() is respected, heights and kinds by the map', () => {
  const chunks = denseChunks(12);
  const keep = (x, z) => (Math.floor(x / 7) + Math.floor(z / 7)) % 2 === 0;
  let pines = 0, leafless = 0, expected = 0, count = 0;
  for (const [cx, cz] of chunks) for (const t of plantChunk(map, cx, cz, { keep, ground: () => 7 })) {
    assert.ok(keep(t.x, t.z));
    assert.equal(t.y, 7);
    if (t.kind === KIND.pine) { pines++; assert.ok(t.h >= 14 * .9 && t.h <= 22, `pine ${t.h}`); }
    else leafless++;
    if (t.kind === KIND.birch) assert.ok(t.h >= 10 && t.h <= 16);
    if (t.kind === KIND.larch) assert.ok(t.h >= 12 && t.h <= 19);
    expected += leaflessShare(map.near, layerValue(map.near, t.x, t.z)); count++;
  }
  // The leafless share of the planted trees follows the map's leafless share.
  assert.ok(Math.abs(leafless / count - expected / count) < .05, `${leafless / count} vs ${expected / count}`);
  assert.ok(pines > 0 && leafless > 0);
});

test('stands: nothing past the planted reach, levels ordered with overlapping dither bands', () => {
  const edge = Math.ceil(STAND.reach / STAND.chunk);
  assert.deepEqual(plantChunk(map, edge + 1, 0), []);
  assert.ok(LEVELS.full[1] < LEVELS.reduced[0] && LEVELS.reduced[1] < LEVELS.impostor[0]);
  // The canopy surface stands at full height before the last impostors dither out.
  assert.ok(SURFACE[0] < LEVELS.impostor[0] && SURFACE[1] <= LEVELS.impostor[1]);
  const d = chunkDistance(0, 0, 50, 0, 50);
  assert.equal(d.near, 0);
  assert.ok(d.far > 70);
  assert.equal(chunkDistance(2, 0, 50, 0, 50).near, 150);
  assert.deepEqual(chunkLevels({ near: 0, far: 70 }), { full: true, reduced: true, impostor: false });
  assert.deepEqual(chunkLevels({ near: 300, far: 440 }), { full: false, reduced: false, impostor: true });
  assert.deepEqual(chunkLevels({ near: 600, far: 740 }), { full: false, reduced: false, impostor: false });
  assert.equal(n, 20);
});

test('canopy: stand cover marks the map cells that keep their trees', () => {
  const size = 64, cell = 10, x0 = -320, z0 = -320;
  const grid = { width: size, cell, x0, z0, data: new Uint8Array(size * size * 4) };
  addStandCover(grid, map.near, x => x < 0);
  for (let gz = 0; gz < size; gz++) for (let gx = 0; gx < size; gx++) {
    const x = x0 + (gx + .5) * cell, z = z0 + (gz + .5) * cell, k = (gz * size + gx) * 4;
    const v = layerValue(map.near, x, z);
    assert.equal(grid.data[k] === 255, v > 0 && x < 0);
    if (grid.data[k]) assert.equal(grid.data[k + 2], 255);
  }
});

test('review: the nearest bound counts the crowns, and chunks far behind are stale', async () => {
  const { chunkStale } = await import('../src/forestPlace.js');
  // A camera 20 m above the ground band is within the crowns (up to 22 m), not 20 m off.
  assert.equal(chunkDistance(0, 0, 50, 20, 50, 0, 0).near, 0);
  assert.equal(chunkDistance(0, 0, 50, 30, 50, 0, 0).near, 8);
  const c = { cx: 0, cz: 0, y0: 0, y1: 0 };
  assert.equal(chunkStale(c, 50, 0, 50), false);
  assert.equal(chunkStale(c, 100 + LEVELS.impostor[1] + STAND.evict - 1, 0, 50), false);
  assert.equal(chunkStale(c, 100 + LEVELS.impostor[1] + STAND.evict + 1, 0, 50), true);
});

test('chunkDistance and chunkLevels write into a given object (no allocation per frame)', () => {
  const out = { near: 0, far: 0 }, lv = {};
  assert.equal(chunkDistance(2, 0, 50, 0, 50, 0, 0, out), out);
  assert.equal(out.near, 150);
  assert.equal(chunkLevels(out, lv), lv);
  assert.deepEqual(lv, chunkLevels(chunkDistance(2, 0, 50, 0, 50)));
});

test('card mip chain keeps the covered share of level 0 at every level', async () => {
  const { coverageMips, coveredShare, halve } = await import('../src/cardTextures.js');
  // Thin soft strokes on 128 x 64 (one texel wide, every fifth row): a box filter alone thins them.
  const W = 128, H = 64, d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (y % 5 === 0) d[(y * W + x) * 4 + 3] = 160 + (x * 37 % 96);
  const share = coveredShare(d, .45), mips = coverageMips(d, W, H, .45);
  assert.equal(mips.length, 8);
  assert.equal(mips.at(-1).width, 1);
  for (const m of mips.slice(0, 3)) assert.ok(Math.abs(coveredShare(m.data, .45) - share) < .05, `level ${m.width}: ${coveredShare(m.data, .45)} vs ${share}`);
  assert.ok(coveredShare(halve(halve(d, W, H).data, W / 2, H / 2).data, .45) < share * .5, 'a plain box filter thins the strokes');
});
