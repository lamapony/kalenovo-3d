import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COAT_SCALE, drawCoatTile, meanMips } from '../src/cardTextures.js';
import { coatTextureQualities, createAnimalMesh, drawHorseCoat, horseCoatTexture, HORSE_HAIR } from '../src/life/animals/mesh.js';
import { buildHorseGeometry, HORSE_COATS, horseRig } from '../src/life/animals/horse.js';
import { randomGenerator } from '../src/geo.js';

// The horse's winter coat tile (cardTextures.js drawCoatTile, animals/mesh.js horseCoatTexture).
const W = 512, H = 256;
const { data, hairs } = drawCoatTile(W, H, randomGenerator(5077));
const ch = (k, x, y) => data[(((y + H) % H) * W + ((x + W) % W)) * 4 + k] / 255 * COAT_SCALE;

test('coat tile: thousands of hairs, plush (gaps .85, tips to 1.15, no dark roots), the mean exactly the coat colour', () => {
  assert.ok(hairs > 2000 && hairs < 30000, `${hairs} hairs`);
  const r = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) r.push(ch(0, x, y));
  r.sort((a, b) => a - b);
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  assert.ok(Math.abs(mean - 1) < .01, `mean ${mean}`);
  const p5 = r[Math.floor(r.length * .05)], p95 = r[Math.floor(r.length * .95)];
  assert.ok(p5 > .8 && p5 < .92 && p95 > 1.08 && p95 < 1.25, `p5 ${r[Math.floor(r.length * .05)]} p95 ${r[Math.floor(r.length * .95)]}`);
});

test('coat tile: seamless on all sides (the step over an edge no larger than inside)', () => {
  const step = (dx, dy, x0, y0, n) => { let s = 0; for (let i = 0; i < n; i++) { const x = x0 + (dy ? i : 0), y = y0 + (dx ? i : 0); s += Math.abs(ch(0, x + dx, y + dy) - ch(0, x, y)); } return s / n; };
  let insideX = 0, insideY = 0;
  for (const c of [100, 200, 300, 400]) insideX += step(1, 0, c, 0, H) / 4;
  for (const c of [50, 100, 150, 200]) insideY += step(0, 1, 0, c, W) / 4;
  assert.ok(step(1, 0, W - 1, 0, H) < insideX * 1.3, `left/right ${step(1, 0, W - 1, 0, H)} vs ${insideX}`);
  assert.ok(step(0, 1, 0, H - 1, W) < insideY * 1.3, `top/bottom ${step(0, 1, 0, H - 1, W)} vs ${insideY}`);
});

test('coat tile mips: every level keeps the mean (the hair fades with distance, no flicker)', () => {
  const mean = d => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
  const m0 = mean(data);
  for (const m of meanMips(data, W, H)) assert.ok(Math.abs(mean(m.data) - m0) < 1.5, `${m.width}: ${mean(m.data)} vs ${m0}`);
});

test('coat texture: neutral (factor 1) until drawn, then the tile with its mips, in steps; summer a quarter of the winter contrast', async () => {
  const tex = horseCoatTexture('low');
  assert.equal(tex.image.width, 512);
  assert.equal(Math.round(tex.image.data[0] / 255 * COAT_SCALE * 100), 100);
  let steps = 0;
  const ms = await drawHorseCoat('low', { schedule: f => { steps++; setImmediate(f); } });
  assert.ok(tex.userData.drawn && steps > 3 && ms >= 0);
  assert.equal(tex.mipmaps.length, 10);
  assert.ok(Math.abs(HORSE_HAIR.coat.summer / HORSE_HAIR.coat.winter - .25) < 1e-9);
});

test('coat texture on low quality: the skin and the points both take the low tile, no high one is allocated', () => {
  createAnimalMesh({ name: 'test horses', data: buildHorseGeometry(), rig: horseRig(), coats: HORSE_COATS, hair: HORSE_HAIR, coatQuality: 'low' });
  assert.deepEqual(coatTextureQualities(), ['low']);
});
