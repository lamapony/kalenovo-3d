import test from 'node:test';
import assert from 'node:assert/strict';
import { hazeDensity } from '../src/haze.js';

test('haze thins with camera height above the ground', () => {
  const look = { fogDensity: 1 / 1800, fogAloft: 1 / 5200 };
  assert.equal(hazeDensity(look, 1.6), 1 / 1800);
  assert.equal(hazeDensity(look, 20), 1 / 1800);
  assert.ok(Math.abs(hazeDensity(look, 300) - 1 / 5200) < 1e-12); // test look, not LOOKS.summer
  const mid = hazeDensity(look, 135);
  assert.ok(mid < 1 / 1800 && mid > 1 / 5200);
  assert.ok(hazeDensity(look, 100) > hazeDensity(look, 150));
});

test('looks without fogAloft keep one density', () => {
  assert.equal(hazeDensity({ fogDensity: 1 / 6500 }, 400), 1 / 6500);
});
