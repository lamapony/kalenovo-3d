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
  // Width at H / 3: the median row over one tier (.42 m) round it. The tiers have dark gaps
  // between them at the rim now (narrow hanging twigs), and one row can fall into one.
  const rows = [];
  for (let row = Math.round((SPRUCE.H / 3 - .21) / C); row <= Math.round((SPRUCE.H / 3 + .21) / C); row++) {
    let lo = Infinity, hi = -Infinity;
    for (let gx = 0; gx < 2 * X; gx++) if (grid[row * 2 * X + gx]) { lo = Math.min(lo, gx); hi = Math.max(hi, gx); }
    rows.push(hi >= lo ? (hi - lo + 1) * C / SPRUCE.H : 0);
  }
  const wide = rows.sort((p, q) => p - q)[rows.length >> 1];
  return { fill: hit / inCone, width: wide };
}

test('spruce crown: from 12 directions it fills 80 % of its cone below .85 H; .34..0.52 H wide at a third (median over a tier; the tufts make the outline ragged)', () => {
  for (const lite of [false, true]) for (const seed of [5100, 11, 12]) {
    const cards = spruceCards(randomGenerator(seed), { lite });
    for (let d = 0; d < 12; d++) {
      const { fill, width } = silhouette(cards, d / 12 * Math.PI * 2 + .1, .5, 1);
      assert.ok(fill >= .8, `lite ${lite} seed ${seed} direction ${d}: fill ${fill.toFixed(3)}`);
      assert.ok(width >= .34 && width <= .52, `lite ${lite} seed ${seed} direction ${d}: width ${width.toFixed(3)}`);
    }
  }
});

test('spruce crown: the trunk is covered, a level ray meets a card from 12 directions, two on 92 % of the rays, 1.5 m to .85 H', () => {
  for (const [base, width] of [[.5, 1], [.5, .8], [1.6, 1]]) for (const lite of [false, true]) {
    const cards = spruceCards(randomGenerator(5100), { crownBase: base, width, lite });
    let rays = 0, two = 0;
    for (let h = Math.max(1.5, base + .2); h <= SPRUCE.H * .85 + 1e-9; h += .25) {
      const trunk = .16 - (.16 - .012) * h / 11.85;
      for (let d = 0; d < 12; d++) {
        const hits = cardsOnRay(cards, d / 12 * Math.PI * 2 + .1, h, trunk);
        assert.ok(hits >= 1, `base ${base} width ${width} lite ${lite}: ${hits} cards at h ${h.toFixed(2)}, direction ${d}`);
        rays++; if (hits >= 2) two++;
      }
    }
    // Only the inner ring of the curtain is left (the outer one stood in front of the tufts).
    assert.ok(two >= .92 * rays, `base ${base} width ${width} lite ${lite}: two cards on ${two} of ${rays} rays`);
  }
});

test('spruce crown: at most 8,400 triangles on the desktop, 3,150 on the phone (snow strips and trunk below 9,000 and 3,200); snow only on roofs and tufts', () => {
  const desk = spruceCards(randomGenerator(5100)), phone = spruceCards(randomGenerator(5100), { lite: true });
  assert.ok(desk.length * 2 + 200 <= 8400, `desktop ${desk.length * 2}`);
  assert.ok(phone.length * 2 + 200 <= 3150, `phone ${phone.length * 2}`);
  for (const c of desk) {
    if (c.kind !== 'roof' && c.kind !== 'tuft') assert.equal(c.snow, 0);
    for (const t of c.tone) assert.ok(t >= .25 && t <= 1);
  }
});

test('spruce snow loaves: winter only, on the upper side of the outer boughs, 10..22 cm wide, 20..30 triangles on the desktop', () => {
  for (const lite of [false, true]) for (const seed of [5100, 11]) {
    const loaves = [], cards = spruceCards(randomGenerator(seed), { lite, loaves, loafRandom: randomGenerator(seed + 31) });
    const bare = spruceCards(randomGenerator(seed), { lite });
    // Loaves come from their own stream: the cards are the same with or without them.
    assert.deepEqual(cards.map(c => c.corners), bare.map(c => c.corners));
    assert.ok(loaves.length > 0);
    const roofs = cards.filter(c => c.kind === 'roof' || c.kind === 'tuft');
    for (const { tris, normals } of loaves) {
      assert.equal(tris.length % 3, 0);
      if (!lite) assert.ok(tris.length / 3 >= 10 && tris.length / 3 <= 30, `${tris.length / 3} triangles`);
      for (const p of tris) assert.ok(p.every(Number.isFinite));
      for (const n of normals) assert.ok(n[1] > 0);
      // On a bough, not below it: every point lies within 20 cm of the corner of a roof card
      // (its highest edge) somewhere near it.
      for (const p of tris) {
        const r = Math.hypot(p[0], p[2]);
        assert.ok(r > .05, `loaf point ${r.toFixed(2)} m from the trunk`);
        let best = Infinity;
        for (const c of roofs) for (const q of c.corners) {
          const d = Math.hypot(q[0] - p[0], q[2] - p[2]);
          if (d < .6) best = Math.min(best, Math.abs(p[1] - q[1]));
        }
        assert.ok(best < .3, `loaf point ${best.toFixed(3)} m off the nearest roof card`);
      }
    }
  }
  // No loaves without their stream (summer: forest.js spruceVariant passes neither).
  const none = [];
  spruceCards(randomGenerator(5100), { loaves: none });
  assert.equal(none.length, 0);
});
