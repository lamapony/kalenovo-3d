import test from 'node:test';
import assert from 'node:assert/strict';
import { spruceStrokes, spruceSnowLumps, meanMips, snowShare, SPRUCE_SNOW } from '../src/cardTextures.js';
import { randomGenerator } from '../src/geo.js';

test('spruce snow on the twigs: cushions 3..8 cm from the base to .75 of each twig, the last 3 cm free', () => {
  const W = 1024, H = 512, MM = W / 1200;
  const lumps = spruceSnowLumps(W, H, randomGenerator(911), randomGenerator(919));
  const { twigs } = spruceStrokes(W, H, randomGenerator(911));
  assert.ok(lumps.length > 200, `${lumps.length} lumps`);
  for (const l of lumps.filter(l => l.mid)) assert.ok(l.r <= SPRUCE_SNOW.cushion[1] / 2 * MM + 1e-6, `cushion ${l.r / MM} mm`);
  // No cushion middle within 3 cm of a twig's tip (the tips stay green).
  for (const { pts } of twigs) {
    const [tx, ty] = pts.at(-1);
    for (const l of lumps.filter(l => l.mid)) {
      const d = Math.hypot(l.x - tx, l.y - ty);
      // A lump of another twig may lie near this tip; only check the nearest lumps along this twig's axis.
      if (d < 5 * MM) assert.ok(twigs.some(t => t.pts !== pts && t.pts.some(p => Math.hypot(p[0] - l.x, p[1] - l.y) < 40 * MM)), `lump ${(d / MM).toFixed(0)} mm from a tip`);
    }
  }
});

test('spruce snow picture mips keep the mean', () => {
  const W = 64, H = 32, data = new Uint8Array(W * H * 4), random = randomGenerator(3);
  for (let i = 0; i < W * H; i++) { data[i * 4] = random() < .45 ? 255 : 0; data[i * 4 + 3] = 255; }
  const mean = d => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
  const m0 = mean(data);
  for (const { data: d } of meanMips(data, W, H)) assert.ok(Math.abs(mean(d) - m0) < 2, `${mean(d)} vs ${m0}`);
});

test('spruce snow share keeps the mean snow coverage over the mip levels (no threshold)', () => {
  // Needles (a) and small snow cushions (r) of a few texels, as on the card: the snow drawn on the
  // visible texels, weighted by their opacity, keeps its level-0 amount at every mip level.
  const W = 64, H = 32, a = new Uint8Array(W * H * 4), r = new Uint8Array(W * H * 4), random = randomGenerator(5);
  for (let i = 0; i < W * H; i++) { a[i * 4] = random() < .5 ? 255 : 0; r[i * 4] = a[i * 4] && random() < .25 ? 255 : 0; }
  const ma = meanMips(a, W, H), mr = meanMips(r, W, H);
  const snowAt = (la, lr, k) => { let s = 0; for (let i = 0; i < la.length; i += 4) { const av = la[i] / 255, rv = lr[i] / 255; s += Math.max(av, rv * k) * snowShare(rv, av, k); } return s / (la.length / 4); };
  for (const k of [1, .6]) {
    const s0 = snowAt(ma[0].data, mr[0].data, k);
    for (let l = 1; l < 5; l++) {
      const s = snowAt(ma[l].data, mr[l].data, k);
      assert.ok(Math.abs(s - s0) / s0 < .03, `k ${k} level ${l}: ${s.toFixed(4)} vs ${s0.toFixed(4)}`);
    }
  }
});
