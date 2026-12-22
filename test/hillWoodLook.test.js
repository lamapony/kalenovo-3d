import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HILL_WOOD } from '../src/hillWood.js';

const lum = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
const lstar = y => (y > .008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);

test('hill wood: snow between the crowns covers 25 to 35 % and is dim, at most 2.5 times the crowns in L', () => {
  const W = HILL_WOOD;
  for (const s of W.share) assert.ok(s >= .25 && s <= .35, `share ${s}`);
  for (const kind of ['pine', 'leafless', 'larch']) {
    const c = W[kind], snow = c.map((v, i) => Math.min(W.snow[i], v * W.dimSnow));
    // Same light on both: compare L at a few light levels (shade to sun).
    for (const light of [.3, .6, 1]) {
      const ratio = lstar(lum(snow) * light) / lstar(lum(c) * light);
      assert.ok(ratio <= 2.5, `${kind} light ${light}: ${ratio.toFixed(2)}`);
    }
  }
});

test('hill wood: a gap under a pixel is a soft smear (edge at least half a pixel), not a bright dot', () => {
  const src = readFileSync(new URL('../src/hillWood.js', import.meta.url), 'utf8');
  assert.match(src, /const soft = pixel\.div\(W\.crown\)\.mul\(\.5\)\.max\(\.06\)/);
  assert.match(src, /smoothstep\(t\.sub\(soft\), t\.add\(soft\), f1\)/);
});
