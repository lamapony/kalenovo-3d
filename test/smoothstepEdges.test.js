import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// smoothstep(e0, e1, x) with e0 > e1 is undefined in GLSL (WGSL defines it by the formula).
// The ones already in src draw the same on WebGPU and WebGL2; new code writes
// 1 - smoothstep(lo, hi, x). This keeps their number from growing.
const BASELINE = 39;
const files = dir => readdirSync(dir).flatMap(f => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
});

test('no new smoothstep with descending literal edges in src', () => {
  const found = [];
  for (const f of files('src')) {
    const re = /smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g;
    for (const m of readFileSync(f, 'utf8').matchAll(re)) if (+m[1] > +m[2]) found.push(`${f}: ${m[0]}`);
  }
  assert.ok(found.length <= BASELINE, `${found.length} > ${BASELINE}:\n${found.join('\n')}`);
});

test('the road relief fades with distance by an ascending smoothstep', () => {
  const src = readFileSync('src/paths.js', 'utf8');
  assert.match(src, /nearGrain = mix\(float\(\.35\), float\(1\), float\(1\)\.sub\(smoothstep\(5, 14, camDist\)\)\)/);
  assert.match(src, /greyed = float\(1\)\.sub\(smoothstep\(hw\.mul\(\.2\), hw, a\)\)/);
});
