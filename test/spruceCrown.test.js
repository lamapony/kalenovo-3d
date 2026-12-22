import test from 'node:test';
import assert from 'node:assert/strict';
import { spruceCards, spruceReach, cardsOnRay, SPRUCE } from '../src/spruceSprays.js';
import { randomGenerator } from '../src/geo.js';

// Silhouette of the cards seen level from direction phi, rasterised on a 5 cm grid:
// -> share of the cone (mean reach, apex at H) below .85 H covered, and the width at H / 3.
function silhouette(cards, phi, crownBase, width) {
  const ex = -Math.sin(phi), ez = Math.cos(phi), C = .05, X = 90, Y = Math.ceil(SPRUCE.H / C) + 2;
  const grid = new Uint8Array(2 * X * Y);
  for (const { corners } of cards) {
    const p = corners.map(([x, y, z]) => [(x * ex + z * ez) / C + X, y / C]);
    const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    for (let gy = Math.max(0, Math.floor(Math.min(...ys))); gy <= Math.min(Y - 1, Math.ceil(Math.max(...ys))); gy++)
      for (let gx = Math.max(0, Math.floor(Math.min(...xs))); gx <= Math.min(2 * X - 1, Math.ceil(Math.max(...xs))); gx++) {
        const px = gx + .5, py = gy + .5;
        // Inside the convex quad: same side of all four edges.
        let pos = 0, neg = 0;
        for (let i = 0; i < 4; i++) { const [ax, ay] = p[i], [bx, by] = p[(i + 1) % 4]; const c = (bx - ax) * (py - ay) - (by - ay) * (px - ax); if (c > 0) pos++; else if (c < 0) neg++; }
        if (!pos || !neg) grid[gy * 2 * X + gx] = 1;
      }
  }
  let inCone = 0, hit = 0;
  for (let gy = Math.ceil(Math.max(crownBase + .4, 1.5) / C); gy < .85 * SPRUCE.H / C; gy++) {
    const y = gy * C, t = (y - crownBase) / (SPRUCE.H - SPRUCE.top - crownBase), r = spruceReach(Math.min(1, t), width) * .85 / C;
    for (let gx = Math.ceil(X - r); gx < X + r; gx++) { inCone++; hit += grid[gy * 2 * X + gx]; }
  }
  const row = Math.round(SPRUCE.H / 3 / C);
  let lo = Infinity, hi = -Infinity;
  for (let gx = 0; gx < 2 * X; gx++) if (grid[row * 2 * X + gx]) { lo = Math.min(lo, gx); hi = Math.max(hi, gx); }
  return { fill: hit / inCone, width: (hi - lo + 1) * C / SPRUCE.H };
}

test('spruce crown: from 12 directions it fills 80 % of its cone below .85 H; .38..0.5 H wide at a third', () => {
  for (const lite of [false, true]) for (const seed of [5100, 11, 12]) {
    const cards = spruceCards(randomGenerator(seed), { lite });
    for (let d = 0; d < 12; d++) {
      const { fill, width } = silhouette(cards, d / 12 * Math.PI * 2 + .1, .5, 1);
      assert.ok(fill >= .8, `lite ${lite} seed ${seed} direction ${d}: fill ${fill.toFixed(3)}`);
      assert.ok(width >= .38 && width <= .5, `lite ${lite} seed ${seed} direction ${d}: width ${width.toFixed(3)}`);
    }
  }
});

test('spruce crown: the trunk is covered, a level ray meets two cards from 12 directions, 1.5 m to .85 H', () => {
  for (const [base, width] of [[.5, 1], [.5, .8], [1.6, 1]]) for (const lite of [false, true]) {
    const cards = spruceCards(randomGenerator(5100), { crownBase: base, width, lite });
    for (let h = Math.max(1.5, base + .2); h <= SPRUCE.H * .85 + 1e-9; h += .25) {
      const trunk = .16 - (.16 - .012) * h / 11.85;
      for (let d = 0; d < 12; d++) {
        const hits = cardsOnRay(cards, d / 12 * Math.PI * 2 + .1, h, trunk);
        assert.ok(hits >= 2, `base ${base} width ${width} lite ${lite}: ${hits} cards at h ${h.toFixed(2)}, direction ${d}`);
      }
    }
  }
});

test('spruce crown: at most 6,000 triangles on the desktop, 2,600 on the phone; snow only on the roof of the outer boughs', () => {
  const desk = spruceCards(randomGenerator(5100)), phone = spruceCards(randomGenerator(5100), { lite: true });
  assert.ok(desk.length * 2 + 200 <= 6000, `desktop ${desk.length * 2}`);
  assert.ok(phone.length * 2 + 200 <= 2600, `phone ${phone.length * 2}`);
  for (const c of desk) {
    if (c.kind !== 'roof') assert.equal(c.snow, 0);
    for (const t of c.tone) assert.ok(t >= .25 && t <= 1);
  }
});
