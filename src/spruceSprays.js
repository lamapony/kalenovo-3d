// Winter garden spruce: the curtains of twigs that hang from every bough (Siberian spruce,
// Street View east/033). Without them the flat sprays along the boughs are seen edge-on from
// wherever a bough points at the viewer and the trunk shows all the way up.
// Pure: whorls in, upright cards out. Two rings per whorl, at .3 and .55 of the whorl's reach,
// all the way round, each card overlapping its neighbours by a third sideways and the ring of the
// next whorl below by a third in height; the outer ring shorter. Cards hang from the bough (top
// edge) with their faces turned outwards, the foot a little further out.

export const SPRAY_RINGS = [
  // f: share of the reach, len: hang length range (m), wide: width / length
  { f: .3, len: [.72, .9], wide: 1.15 },
  { f: .55, len: [.5, .68], wide: 1.2 },
];

/**
 * whorls: [{ y, reach }] bottom-up (y the bough's height at the trunk, reach its mean reach).
 * sag(reach, f): how far the bough has sunk at share f of its reach.
 * Returns [{ corners: [top-left, top-right, bottom-right, bottom-left] as [x, y, z], normal }].
 */
export function hangingSprays(whorls, random, sag = () => 0, rings = SPRAY_RINGS) {
  const cards = [];
  for (let i = 0; i < whorls.length; i++) {
    const { y, reach } = whorls[i];
    for (const ring of rings) {
      const r = reach * ring.f;
      if (r < .08) continue;
      // The same ring of the next whorl down: reach a third into it (the lower bough sags more).
      const top = y - sag(reach, ring.f) + .04;
      const gap = i > 0 ? top - (whorls[i - 1].y - sag(whorls[i - 1].reach, ring.f) + .04) : .42;
      const lo = Math.max(ring.len[0], gap * 1.36);
      const len = Math.min(.9, lo + random() * Math.max(0, ring.len[1] - lo));
      const w = len * ring.wide;
      // A flat card covers 2 atan(w / 2r) of the round (less than w / r near the trunk).
      const n = Math.max(3, Math.ceil(2 * Math.PI / (2 * Math.atan(w / (2 * r)) * 2 / 3)));
      const spin = random() * Math.PI * 2, step = 2 * Math.PI / n;
      for (let k = 0; k < n; k++) {
        const a = spin + (k + (random() - .5) * .2) * step;
        const ca = Math.cos(a), sa = Math.sin(a);
        // Tangent half width, the foot .12 of the length further out than the top.
        const hx = -sa * w / 2, hz = ca * w / 2, out = len * .12;
        const tx = ca * r, tz = sa * r, bx = ca * (r + out), bz = sa * (r + out);
        cards.push({
          corners: [[tx - hx, top, tz - hz], [tx + hx, top, tz + hz], [bx + hx, top - len, bz + hz], [bx - hx, top - len, bz - hz]],
          normal: normalise([ca, .5, sa]),
        });
      }
    }
  }
  return cards;
}

function normalise([x, y, z]) {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

// How many cards a level ray from far out at angle phi and height h meets before it reaches
// radius stop (the trunk). For the tests.
export function cardsOnRay(cards, phi, h, stop) {
  const dx = -Math.cos(phi), dz = -Math.sin(phi), ox = Math.cos(phi) * 50, oz = Math.sin(phi) * 50;
  let hits = 0;
  for (const { corners: [p0, p1, , p3] } of cards) {
    const ex = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], ey = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
    const nx = ex[1] * ey[2] - ex[2] * ey[1], ny = ex[2] * ey[0] - ex[0] * ey[2], nz = ex[0] * ey[1] - ex[1] * ey[0];
    const den = nx * dx + nz * dz;
    if (Math.abs(den) < 1e-9) continue;
    const s = (nx * (p0[0] - ox) + ny * (p0[1] - h) + nz * (p0[2] - oz)) / den;
    const q = [ox + dx * s - p0[0], h - p0[1], oz + dz * s - p0[2]];
    if (50 - s < stop) continue;
    // Coordinates along the two edges (they are square to each other).
    const u = (q[0] * ex[0] + q[1] * ex[1] + q[2] * ex[2]) / (ex[0] ** 2 + ex[1] ** 2 + ex[2] ** 2);
    const v = (q[0] * ey[0] + q[1] * ey[1] + q[2] * ey[2]) / (ey[0] ** 2 + ey[1] ** 2 + ey[2] ** 2);
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) hits++;
  }
  return hits;
}

// The whole winter garden spruce crown as cards (forest.js spruceVariant): a closed cone, .5..0.6
// as wide at its foot as it is high, of boughs built as bodies. Every bough sinks 10..25 degrees
// from the trunk and lifts at its tip; from .2 to 1.0 of its reach cards lie over it like a small
// roof falling to both sides, and others hang from it, longest at .5..0.8 of the reach. Reach
// differs by .75..1.1 from bough to bough, so the outline is ragged; tiers every .42 m overlap
// by a third in height; an inner curtain (hangingSprays' inner ring) closes the dark hollows round
// the trunk. Each card carries tone (.35 at the trunk .. 1 at the tips, per corner), snow (1 on
// the upper side of the outer half of a bough, 0 on hanging twigs) and a hash 0..1.
// lite: the phone (fewer, larger cards). Pure.
export const SPRUCE = { H: 12, step: .42, foot: .325, top: .6 };
export function spruceReach(t, width = 1) { return ((1 - t) ** .75 * SPRUCE.foot * SPRUCE.H + .25) * width; }
export function spruceCards(random, { crownBase = .5, width = 1, lite = false } = {}) {
  const { H } = SPRUCE, step = lite ? .5 : SPRUCE.step;
  const cards = [], whorls = [];
  const n = Math.round((H - crownBase) / step);
  const card = (corners, normal, tone, snow, kind) => cards.push({ corners, normal: normalise(normal), tone, snow, hash: random(), kind });
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), y = crownBase + t * (H - crownBase - SPRUCE.top) + (random() - .5) * .12;
    const nb = t > .85 ? 4 : lite ? 5 : 5 + Math.floor(random() * 2), spin = random() * Math.PI * 2;
    whorls.push({ y, reach: spruceReach(t, width) * .93 });
    for (let k = 0; k < nb; k++) {
      const a = spin + (k + (random() - .5) * .5) / nb * Math.PI * 2;
      const R = spruceReach(t, width) * (.75 + random() * .35);
      const sink = Math.tan((10 + random() * 15) * Math.PI / 180), lift = sink * (.45 + random() * .2);
      const ca = Math.cos(a), sa = Math.sin(a);
      const at = f => [ca * R * f, y - R * (sink * f - lift * f * f * f), sa * R * f];
      const slope = f => -(sink - 3 * lift * f * f); // dy / d(radius)
      // Roof: cards along the bough from .2 to 1, overlapping a third, a pair falling to both sides.
      const len = Math.min(lite ? 1.2 : .8, Math.max(.35, R * .8)), wide = len * .55;
      const m = Math.max(1, Math.round((.8 * R - len) / (len * (lite ? .75 : .62))) + 1);
      for (let j = 0; j < m; j++) {
        const f1 = m === 1 ? 1 : .2 + (.8 - len / R) * j / (m - 1) + len / R, f0 = Math.max(.05, f1 - len / R);
        const p0 = at(f0), p1 = at(f1), s = slope((f0 + f1) / 2);
        for (const side of [-1, 1]) {
          // Falls 25..45 degrees to its side, inner edge a little over the ridge.
          const fall = (25 + random() * 20) * Math.PI / 180, cw = wide * (.85 + random() * .3);
          const ox = -sa * side, oz = ca * side, over = cw * .12;
          const e0 = [ox * -over, Math.sin(fall) * over, oz * -over], e1 = [ox * Math.cos(fall) * cw, -Math.sin(fall) * cw, oz * Math.cos(fall) * cw];
          const q0 = [p0[0] + e0[0], p0[1] + e0[1] + .03, p0[2] + e0[2]], q1 = [p1[0] + e0[0], p1[1] + e0[1] + .03, p1[2] + e0[2]];
          const corners = [q0, [q0[0] + e1[0], q0[1] + e1[1], q0[2] + e1[2]], [q1[0] + e1[0], q1[1] + e1[1], q1[2] + e1[2]], q1];
          if (side > 0) { const c = corners; [c[0], c[1], c[2], c[3]] = [c[1], c[0], c[3], c[2]]; }
          const toneA = .35 + .65 * f0 ** .8, toneB = .35 + .65 * f1 ** .8;
          card(corners, [ca * .5 + ox * .5 * Math.cos(fall), 1 - s * 0, sa * .5 + oz * .5 * Math.cos(fall)], [toneA, toneA * .8, toneB * .8, toneB], f1 > .55 ? 1 : 0, 'roof');
        }
      }
      // Hanging twigs: from .35 to .95 of the reach, on both sides of the bough, longest at .5..0.8.
      const h = Math.max(1, Math.round(R * .6 / (lite ? .75 : .4)));
      for (let j = 0; j < h; j++) {
        const f = .35 + .6 * (j + .5 + (random() - .5) * .5) / h, p = at(f), side = j % 2 ? 1 : -1;
        const hl = Math.min(.8, .25 + .2 * R) * (.55 + .45 * Math.sin(Math.PI * Math.min(1, Math.max(0, (f - .2) / .8)))) * (.85 + random() * .3);
        const yaw = a + side * (.35 + random() * .4), cy = Math.cos(yaw), sy = Math.sin(yaw), hw = hl * .35;
        const bx = p[0] - sa * side * .06, bz = p[2] + ca * side * .06, out = hl * .18;
        const corners = [[bx - cy * hw, p[1], bz - sy * hw], [bx + cy * hw, p[1], bz + sy * hw], [bx + cy * hw + ca * out, p[1] - hl, bz + sy * hw + sa * out], [bx - cy * hw + ca * out, p[1] - hl, bz - sy * hw + sa * out]];
        const tone = .3 + .6 * f;
        card(corners, [ca, .45, sa], [tone, tone, tone * .7, tone * .7], 0, 'hang');
      }
    }
  }
  // The inner curtain round the trunk, dark.
  const inner = hangingSprays(whorls, random, (r, f) => r * (.3 * f - .12 * f * f * f), SPRAY_RINGS);
  for (const c of inner) cards.push({ corners: c.corners, normal: c.normal, tone: [.32, .32, .26, .26], snow: 0, hash: random(), kind: 'inner' });
  // The leader: a few small cards round the top.
  for (let k = 0; k < 4; k++) {
    const a = k / 4 * Math.PI * 2 + random() * .5, ca = Math.cos(a), sa = Math.sin(a), y0 = H - SPRUCE.top - .3;
    card([[-sa * .12, y0, ca * .12], [sa * .12, y0, -ca * .12], [sa * .05 + ca * .05, H, -ca * .05 + sa * .05], [-sa * .05 + ca * .05, H, ca * .05 + sa * .05]], [ca, .4, sa], [.6, .6, 1, 1], 0, 'top');
  }
  return cards;
}
