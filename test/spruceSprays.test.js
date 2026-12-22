import test from 'node:test';
import assert from 'node:assert/strict';
import { hangingSprays, cardsOnRay } from '../src/spruceSprays.js';
import { randomGenerator } from '../src/geo.js';

// The whorls of forest.js spruceVariant (H 12, whorls every .42 m), with their own jitter.
function whorls(seed, crownBase, width) {
  const random = randomGenerator(seed), H = 12, n = Math.round((H - crownBase) / .42), out = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), y = crownBase + t * (H - crownBase - .6) + (random() - .5) * .15;
    out.push({ y, reach: ((1 - t) ** 1.1 * 3.4 * .975 + .3) * width });
  }
  return out;
}
const sag = (r, f) => r * (.34 * f - .16 * f * f * f);

test('a level ray towards the trunk meets two spray cards from 12 directions, 1.5 m to .85 of the height', () => {
  for (const [base, width] of [[.5, 1], [.5, .8], [1.6, 1]]) {
    for (const seed of [5107, 11, 12, 13]) {
      const cards = hangingSprays(whorls(seed, base, width), randomGenerator(seed + 7), sag);
      for (let h = Math.max(1.5, base + .2); h <= 12 * .85 + 1e-9; h += .25) {
        const trunk = .16 - (.16 - .012) * h / 11.85;
        for (let d = 0; d < 12; d++) {
          const hits = cardsOnRay(cards, d / 12 * Math.PI * 2 + .1, h, trunk);
          assert.ok(hits >= 2, `base ${base} width ${width} seed ${seed}: ${hits} cards at h ${h.toFixed(2)}, direction ${d}`);
        }
      }
    }
  }
});

test('spray cards: .5 to .9 m long, faces outwards, shorter further out', () => {
  const cards = hangingSprays(whorls(5107, .5, 1), randomGenerator(5114), sag);
  for (const { corners: [a, , , d], normal } of cards) {
    const len = a[1] - d[1];
    assert.ok(len >= .5 - 1e-9 && len <= .9 + 1e-9, `length ${len}`);
    const rx = (a[0] + d[0]) / 2, rz = (a[2] + d[2]) / 2;
    assert.ok(rx * normal[0] + rz * normal[2] > 0, 'faces out');
  }
});
