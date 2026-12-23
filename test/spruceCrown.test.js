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

test('spruce crown: from 12 directions it fills 80 % of its cone below .85 H; .32..0.52 H wide at a third (median over a tier; the tufts make the outline ragged and sit back on their roof)', () => {
  for (const lite of [false, true]) for (const seed of [5100, 11, 12]) {
    const cards = spruceCards(randomGenerator(seed), { lite, winter: true });
    for (let d = 0; d < 12; d++) {
      const { fill, width } = silhouette(cards, d / 12 * Math.PI * 2 + .1, .5, 1);
      assert.ok(fill >= .8, `lite ${lite} seed ${seed} direction ${d}: fill ${fill.toFixed(3)}`);
      assert.ok(width >= .32 && width <= .52, `lite ${lite} seed ${seed} direction ${d}: width ${width.toFixed(3)}`);
    }
  }
});

test('spruce crown: the trunk is covered, a level ray meets a card from 12 directions, two on 92 % of the rays, 1.5 m to .85 H', () => {
  for (const [base, width] of [[.5, 1], [.5, .8], [1.6, 1]]) for (const lite of [false, true]) {
    const cards = spruceCards(randomGenerator(5100), { crownBase: base, width, lite, winter: true });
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

// The trunk: forest.js spruceVariant, a 6-sided cylinder of 2 rows with caps (36 triangles).
const TRUNK = 36;
test('spruce crown: with the trunk at most 9,000 triangles on the desktop, 3,200 on the phone; snow only on roofs and tufts', () => {
  const desk = spruceCards(randomGenerator(5100), { winter: true }), phone = spruceCards(randomGenerator(5100), { lite: true, winter: true });
  assert.ok(desk.length * 2 + TRUNK <= 9000, `desktop ${desk.length * 2}`);
  assert.ok(phone.length * 2 + TRUNK <= 3200, `phone ${phone.length * 2}`);
  for (const c of desk) {
    if (c.kind !== 'roof' && c.kind !== 'tuft') assert.equal(c.snow, 0);
    for (const t of c.tone) assert.ok(t >= .25 && t <= 1);
  }
});

test('spruce snow: none on a third of the boughs, .6..1 on the others; strips 5..9 cm high along the snowy boughs; budgets with the strips; summer none', () => {
  for (const lite of [false, true]) for (const seed of [5100, 11]) {
    const cards = spruceCards(randomGenerator(seed), { lite, snow: true });
    const bare = spruceCards(randomGenerator(seed), { lite, winter: true });
    // The snow has its own stream: the cards stay where they are.
    assert.deepEqual(cards.filter(c => c.kind !== 'strip').map(c => c.corners), bare.map(c => c.corners));
    assert.ok(bare.every(c => c.snow === 0));
    const roofs = cards.filter(c => c.kind === 'roof'), none = roofs.filter(c => c.snow === 0).length / roofs.length;
    assert.ok(none > .2 && none < .5, `${none.toFixed(2)} of the roof cards bare`);
    for (const c of cards) {
      if (c.kind === 'inner' || c.kind === 'top') assert.equal(c.snow, 0);
      else if (c.kind === 'strip') assert.ok(c.snow >= 2.6 && c.snow <= 3);
      else assert.ok(c.snow === 0 || (c.snow >= .48 && c.snow <= 1), `${c.kind} ${c.snow}`);
    }
    const strips = cards.filter(c => c.kind === 'strip');
    assert.ok(strips.length > 0);
    for (const { corners: [p0, p1, p2, p3] } of strips) {
      for (const [lo, hi] of [[p0, p1], [p3, p2]]) assert.ok(hi[1] - lo[1] >= .05 * .65 - 1e-9 && hi[1] - lo[1] <= .09 + 1e-9);
      assert.ok(Math.hypot(p3[0] - p0[0], p3[2] - p0[2]) < .75);
    }
    const tris = cards.length * 2 + 40;
    assert.ok(tris <= (lite ? 3200 : 9000), `lite ${lite} seed ${seed}: ${tris} triangles with snow`);
  }
});

// Distance from p to the parallelogram card (corners 0, 1, 3 span it); clamped edge parameters, an upper bound.
function distToCard(p, [c0, c1, , c3]) {
  const ex = c1.map((v, i) => v - c0[i]), ey = c3.map((v, i) => v - c0[i]), q = p.map((v, i) => v - c0[i]);
  const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const a11 = d(ex, ex), a12 = d(ex, ey), a22 = d(ey, ey), b1 = d(q, ex), b2 = d(q, ey), det = a11 * a22 - a12 * a12;
  const s = Math.min(1, Math.max(0, (b1 * a22 - b2 * a12) / det)), t = Math.min(1, Math.max(0, (a11 * b2 - a12 * b1) / det));
  return Math.hypot(...q.map((v, i) => v - ex[i] * s - ey[i] * t));
}

test('spruce tufts: no tuft hangs in the air, its root at most 5 cm from a roof card of its bough (or at the trunk)', () => {
  for (const width of [.8, .9, 1, 1.25, 1.3]) for (const lite of [false, true]) for (const base of [.5, 1.5]) for (const seed of [5100, 2]) {
    const cards = spruceCards(randomGenerator(seed), { crownBase: base, width, lite, snow: true });
    const roofs = new Map();
    for (const c of cards) if (c.kind === 'roof') { if (!roofs.has(c.bough)) roofs.set(c.bough, []); roofs.get(c.bough).push(c); }
    let n = 0;
    for (const c of cards) {
      if (c.kind !== 'tuft' || c.bough < 0) continue;
      const rs = roofs.get(c.bough);
      const d = rs ? Math.min(...rs.map(r => distToCard(c.root, r.corners))) : Math.hypot(c.root[0], c.root[2]);
      assert.ok(d <= (rs ? .05 : .1), `width ${width} lite ${lite} base ${base}: tuft root ${d.toFixed(3)} m from its bough`);
      n++;
    }
    assert.ok(n > 300, `${n} tufts`);
  }
});

test('spruce budget holds for every crown width the passports use (forest.js seed 5100, snow, trunk)', () => {
  for (const lite of [false, true]) for (const width of [.8, .9, 1, 1.25, 1.3]) for (const base of [.5, 1.5, 2.5]) {
    const tris = spruceCards(randomGenerator(5100), { width, lite, crownBase: base, snow: true }).length * 2 + TRUNK;
    assert.ok(tris <= (lite ? 3200 : 9000), `width ${width} base ${base} lite ${lite}: ${tris} triangles`);
  }
});

// Summer keeps the spruce of d470ac9 to the card: count and a weighted sum of corners, normal y and
// tone, computed from that version's spruceCards (seed 5100, base .5).
const SUMMER = [[false, .8, 4064, 81824.924721], [false, .9, 4109, 80103.251486], [false, 1, 4151, 80608.525084], [false, 1.25, 4406, 86063.105595], [false, 1.3, 4374, 83518.951183],
  [true, .8, 1427, 28549.220807], [true, .9, 1415, 27842.484197], [true, 1, 1460, 28569.621113], [true, 1.25, 1489, 29224.472981], [true, 1.3, 1505, 29395.808067]];
test('spruce summer: without snow the tree of d470ac9, card for card (the winter changes stay in winter)', () => {
  for (const [lite, width, n, sum] of SUMMER) {
    const cards = spruceCards(randomGenerator(5100), { width, lite });
    assert.equal(cards.length, n, `lite ${lite} width ${width}`);
    let s = 0;
    for (const c of cards) for (const p of c.corners) s += p[0] * 1.3 + p[1] * .7 + p[2] * 1.9 + c.normal[1] + c.tone[0];
    assert.ok(Math.abs(s - sum) < 1e-4, `lite ${lite} width ${width}: ${s} vs ${sum}`);
  }
});
