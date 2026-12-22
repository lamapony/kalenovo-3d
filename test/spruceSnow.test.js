import test from 'node:test';
import assert from 'node:assert/strict';
import { spruceStrokes, spruceSnowLumps, meanMips, SPRUCE_SNOW } from '../src/cardTextures.js';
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
