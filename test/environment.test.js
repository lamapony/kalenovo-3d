import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { FloatType } from 'three';

// public/env: the 512x256 Radiance HDRI (lighting only, public/env/CREDITS.md).
test('environment HDRI: 512x256, the sun peak where atmosphere.js expects it, glow kept after the clamp', () => {
  const file = readFileSync(new URL('../public/env/stierberg_sunrise_512.hdr', import.meta.url));
  const loader = new HDRLoader().setDataType(FloatType);
  const { width, height, data } = loader.parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  assert.equal(width, 512); assert.equal(height, 256);
  let peak = 0, at = 0, clamped = 0;
  for (let i = 0; i < width * height; i++) {
    const m = Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    clamped += Math.min(m, 24);
    if (m > peak) { peak = m; at = i; }
  }
  assert.ok(peak > 1e4, 'sun disc present before the clamp');
  const u = (at % width + .5) / width;
  const atmosphere = readFileSync(new URL('../src/atmosphere.js', import.meta.url), 'utf8');
  const sunU = Number(atmosphere.match(/HDRI_SUN_U = ([\d.]+)/)[1]);
  assert.ok(Math.abs(u - sunU) < 1.5 / width, `peak u ${u} vs HDRI_SUN_U ${sunU}`);
  // Mean of max(r, g, b) after the radiance-24 clamp: 0.6249 for the 1K original.
  assert.ok(Math.abs(clamped / (width * height) / .6249 - 1) < .01);
  assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /env\/stierberg_sunrise_512\.hdr/);
});
