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

function lcg(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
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
// The inner curtain: the near ring only (the hanging fringe of the boughs covers the outer one).
// Only the near ring (inside .35 of the reach): the outer one stood in front of the tufts and caught the sun.
const INNER_RINGS = [{ ...SPRAY_RINGS[0], wide: 1.7 }];
export const SPRUCE = { H: 12, step: .42, foot: .325, top: .6 };
export function spruceReach(t, width = 1) { return ((1 - t) ** .75 * SPRUCE.foot * SPRUCE.H + .25) * width; }
// snow (winter): every bough gets an amount of snow (none on a third, .6..1 on the others, its own
// stream sr, so the cards stay where they are), carried by its roof and tuft cards (the material
// multiplies the snow drawn on the twigs by it), and the snowy ones a low upright strip along the
// ridge (kind 'strip', snow = 2 + amount, uv metres along x 0..1 up), 5..9 cm high, its edges
// broken in the material. Without snow every card has snow 0 (summer).
export const SNOW_STRIP = { high: [.05, .09], from: .28, to: .9, none: 1 / 3 };
// winter: the winter tree (tufts rooted on their roof, wider crowns' longer cards, the inner curtain's
// outside normal, no hanging comb on the phone); without it (summer) the tree of d470ac9, to the card.
export function spruceCards(random, { crownBase = .5, width = 1, lite = false, snow = false, winter = snow, twigRandom = null, tuftRandom = null, snowRandom = null } = {}) {
  const tw = twigRandom ?? lcg(Math.round(crownBase * 1000 + width * 100) + (lite ? 7 : 0) + 4099);
  // Tufts and the short boughs have a stream of their own (tr), so the long boughs stay where they were.
  const sr = snowRandom ?? lcg(Math.round(crownBase * 1000 + width * 100) + (lite ? 7 : 0) + 3301);
  const amount = () => { const none = sr() < SNOW_STRIP.none, v = .6 + .4 * sr(); return snow && !none ? v : 0; };
  const tr = tuftRandom ?? lcg(Math.round(crownBase * 1000 + width * 100) + (lite ? 7 : 0) + 7717);
  const { H } = SPRUCE, step = lite ? .5 : SPRUCE.step;
  const cards = [], whorls = [];
  const n = Math.round((H - crownBase) / step);
  let bough = 0;
  const card = (corners, normal, tone, snow, kind) => cards.push({ corners, normal: normalise(normal), tone, snow, hash: random(), kind, bough });
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), y = crownBase + t * (H - crownBase - SPRUCE.top) + (random() - .5) * .12;
    const nb = t > .85 ? 4 : lite ? 5 : 5 + Math.floor(random() * 2), spin = random() * Math.PI * 2;
    whorls.push({ y, reach: spruceReach(t, width) * .93 });
    // Short boughs (.5..0.75 of the reach) between the long ones, a little lower: no sky between the tiers.
    if (t < .85 && !(lite && i % 2)) for (let k = 0; k < nb; k++) {
      const a = spin + (k + .5 + (tr() - .5) * .3) / nb * Math.PI * 2, R = spruceReach(t, width) * (.5 + tr() * .25);
      const sink = Math.tan((15 + tr() * 15) * Math.PI / 180), ys = y - .1 - tr() * .12, ca = Math.cos(a), sa = Math.sin(a);
      tufts(cards, tr, f => [ca * R * f, ys - R * sink * f, sa * R * f], a, R, ys, lite, true, amount() * .8);
    }
    for (let k = 0; k < nb; k++) {
      const a = spin + (k + (random() - .5) * .5) / nb * Math.PI * 2;
      const R = spruceReach(t, width) * (.75 + random() * .35);
      const sink = Math.tan((10 + random() * 15) * Math.PI / 180), lift = sink * (.45 + random() * .2);
      const ca = Math.cos(a), sa = Math.sin(a), sn = amount();
      bough++;
      let roofFrom = 1, roofEnd = 0;
      const segs = [];
      const at = f => [ca * R * f, y - R * (sink * f - lift * f * f * f), sa * R * f];
      const slope = f => -(sink - 3 * lift * f * f); // dy / d(radius)
      // Roof: cards along the bough from .2 to 1, overlapping a third, a pair falling to both sides.
      // Wider crowns (passport crownWidth over 1) take longer cards, not more: the same budget.
      const wk = winter ? Math.max(1, width) : 1, len = Math.min((lite ? 1.2 : .8) * wk, Math.max(.35, R * .8)), wide = len * .55 / Math.sqrt(wk);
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
          // A bough of one roof card keeps it (else its tufts would have nothing to hang from).
          if (f0 > (lite ? (winter ? .65 : .25) : TUFT.roofTo) && (m > 1 || !winter)) { random(); continue; }
          if (side < 0) { roofFrom = Math.min(roofFrom, f0); roofEnd = Math.max(roofEnd, f1); segs.push([f0, f1, p0, p1]); }
          card(corners, [ca * .5 + ox * .5 * Math.cos(fall), 1 - s * 0, sa * .5 + oz * .5 * Math.cos(fall)], [toneA, toneA * .8, toneB * .8, toneB], sn, 'roof');
        }
      }
      // Tufts: one at the end, two or three on the outer 60 %, left and right by turns.
      // Their roots on the drawn roof (none hangs in the sky beyond it).
      tufts(cards, tr, at, a, R, y, lite, false, sn, !winter ? null : roofEnd > 0 ? { from: roofFrom, to: roofEnd, ridge: ridgeOf(segs) } : { from: .05, to: .05, ridge: at }, bough);
      // The snow's thickness seen from the side: a low upright strip along the ridge.
      if (sn > (lite ? (winter ? .9 : .8) : 0)) {
        const segs = Math.max(lite ? 2 : 3, Math.ceil((SNOW_STRIP.to - SNOW_STRIP.from) * R / (.7 * (winter ? Math.max(1, width) : 1)))), high = SNOW_STRIP.high[0] + sr() * (SNOW_STRIP.high[1] - SNOW_STRIP.high[0]), hash = sr();
        const f0 = SNOW_STRIP.from + sr() * .06, f1 = SNOW_STRIP.to - sr() * .08;
        for (let j = 0; j < segs; j++) {
          const fa = f0 + (f1 - f0) * j / segs, fb = f0 + (f1 - f0) * (j + 1) / segs, pa = at(fa), pb = at(fb), lift = .025;
          const ma = R * fa, mb = R * fb, hb = high * (1 - .35 * (j + 1) / segs), ha = high * (1 - .35 * j / segs);
          cards.push({
            corners: [[pa[0], pa[1] + lift, pa[2]], [pa[0], pa[1] + lift + ha, pa[2]], [pb[0], pb[1] + lift + hb, pb[2]], [pb[0], pb[1] + lift, pb[2]]],
            normal: normalise([-sa * .5, .85, ca * .5]), tone: [1, 1, 1, 1], snow: 2 + sn, hash, kind: 'strip', uv: [[ma, 0], [ma, 1], [mb, 1], [mb, 0]],
          });
        }
      }
      // Hanging twigs: a fringe from .4 to .95 of the reach, on both sides of the bough: narrow
      // (8..14 cm) and long (25..45 cm), each a different length from its neighbour.
      const h = !winter && lite ? Math.max(1, Math.round(R * .55 / 2.4)) : 0;
      // Their own stream (tw), so the boughs stay where they were: the main stream takes the draws
      // of the old twigs (four each).
      for (let j = Math.max(1, Math.round(R * .6 / (lite ? .75 : .4))) * 4; j > 0; j--) random();
      let u = tw();
      for (let j = 0; j < h; j++) {
        const f = .4 + .63 * (j + .5 + (tw() - .5) * .5) / h, p = at(f), side = j % 2 ? 1 : -1;
        u = (u + .3 + .4 * tw()) % 1;
        const hl = (lite ? 1.4 : 1) * (.25 + .2 * (.45 * u + .55 * Math.min(1, (f - .4) / .45))), hw = (lite ? 1.4 : 1) * (.08 + .06 * tw()) / 2;
        const yaw = a + side * (.35 + tw() * .4), cy = Math.cos(yaw), sy = Math.sin(yaw);
        const bx = p[0] - sa * side * .05, bz = p[2] + ca * side * .05, out = hl * (.18 + .8 * Math.max(0, f - .75));
        const corners = [[bx - cy * hw, p[1], bz - sy * hw], [bx + cy * hw, p[1], bz + sy * hw], [bx + cy * hw + ca * out, p[1] - hl, bz + sy * hw + sa * out], [bx - cy * hw + ca * out, p[1] - hl, bz - sy * hw + sa * out]];
        // The whole card picture (a strip of it was all needle core: solid dark pennants).
        const tone = .3 + .6 * f;
        tw(); tw();
        cards.push({ corners, normal: normalise([ca, .45, sa]), tone: [tone, tone, tone * .7, tone * .7], snow: 0, hash: tw(), kind: 'hang' });
      }
    }
  }
  // The inner curtain round the trunk: the shaded needles between the boughs.
  const inner = hangingSprays(whorls, random, (r, f) => r * (.3 * f - .12 * f * f * f), winter && width > 1 ? [{ ...INNER_RINGS[0], wide: INNER_RINGS[0].wide * width }] : INNER_RINGS);
  // Never one surface: each card's radius .7..1.1 of its ring, turned up to 25 degrees out of the
  // round and tilted up to 15, its own tone .5..0.65, the picture at its true scale (1.2 m a card).
  for (const c of inner) {
    const k = .7 + tw() * .4, yaw = (tw() - .5) * 2 * 25 * Math.PI / 180, tilt = (tw() - .5) * 2 * 15 * Math.PI / 180, tone = winter ? .5 + tw() * .15 : .8 + tw() * .2;
    const [p0, p1, , p3] = c.corners;
    const cx = (p0[0] + p1[0]) / 2, cy = p0[1], cz = (p0[2] + p1[2]) / 2;
    const ex = p1[0] - p0[0], ez = p1[2] - p0[2], el = Math.hypot(ex, ez), w = el, len = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
    const ux = ex / el, uz = ez / el, cyw = Math.cos(yaw), syw = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    const corners = c.corners.map(([x, y, z]) => {
      // Tilt about the top edge (axis u), then turn about the vertical through its middle.
      let dx = x - cx, dy = y - cy, dz = z - cz;
      const along = dx * ux + dz * uz, ox = dx - along * ux, oz = dz - along * uz;
      const no = ox * -uz + oz * ux; // outwards from the edge (u turned a quarter)
      const no2 = no * ct - dy * st, dy2 = no * st + dy * ct;
      dx = along * ux + no2 * -uz; dz = along * uz + no2 * ux; dy = dy2;
      const rx = dx * cyw - dz * syw, rz = dx * syw + dz * cyw;
      return [cx * k + rx, cy + dy, cz * k + rz];
    });
    // The crown's outside normal (away from the trunk, a third upwards), tone .5..0.65: needles in
    // the shade between the boughs, dark green, not a hole (looking down they drew black).
    const ol = Math.hypot(cx, cz) || 1, [nx, , nz] = c.normal;
    const normal = winter ? normalise([cx / ol, 1 / 3, cz / ol]) : normalise([(nx * cyw - nz * syw) * .3, -1, (nx * syw + nz * cyw) * .3]);
    const us = Math.min(1, len / 1.2), vs = Math.min(1, w / 1.2), u0 = tw() * (1 - us), v0 = tw() * (1 - vs);
    cards.push({ corners, normal, tone: [tone, tone, tone, tone], snow: 0, hash: random(), kind: 'inner', uv: [[u0, v0], [u0, v0 + vs], [u0 + us, v0 + vs], [u0 + us, v0]] });
  }
  // The leader: a few small cards round the top.
  for (let k = 0; k < 4; k++) {
    const a = k / 4 * Math.PI * 2 + random() * .5, ca = Math.cos(a), sa = Math.sin(a), y0 = H - SPRUCE.top - .3;
    card([[-sa * .12, y0, ca * .12], [sa * .12, y0, -ca * .12], [sa * .05 + ca * .05, H, -ca * .05 + sa * .05], [-sa * .05 + ca * .05, H, ca * .05 + sa * .05]], [ca, .4, sa], [.6, .6, 1, 1], 0, 'top');
  }
  return cards;
}

// Tufts: every bough ends in a round hanging brush and carries two or three more on its outer 60 %,
// to the left and the right by turns (a short side bough each). A tuft is 3..5 cards of 35..60 cm
// leaving one point, fanned over about 100 degrees, drooping 20..60 degrees, each rolled about its
// axis so that from the front it is a round brush; faces outwards and upwards; tone light at the
// point and on the upper edge, dark below. Each card takes another part of the picture.
export const TUFT = { len: [.35, .6], fan: 100, droop: [20, 60], roofTo: .65 };
// on: { from, to, ridge(f) } the part of the bough its roof cards cover and their ridge (the cards
// are chords of the curved bough): every root lies on it, at most 2 cm to the side, the end tuft
// set back by half its length. A bough without roof cards (small ones on the phone) has its tufts
// start at the trunk (from = to = .05).
function ridgeOf(segs) {
  return f => {
    const [f0, f1, p0, p1] = segs.find(([a, b]) => f >= a - 1e-9 && f <= b + 1e-9) ?? segs.at(-1), t = Math.min(1, Math.max(0, (f - f0) / (f1 - f0)));
    return p0.map((v, i) => v + (p1[i] - v) * t);
  };
}
function tufts(cards, r, at, a, R, y0, lite, short, sn = 0, on = null, bough = -1) {
  const sides = short ? (lite ? 0 : 1) : (lite ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 2));
  let side = r() < .5 ? -1 : 1;
  const spots = [];
  // The end tuft sits back so its tip lands about at the reach.
  const lenTip = TUFT.len[0] + r() * (TUFT.len[1] - TUFT.len[0]);
  spots.push({ f: Math.max(.6, 1 - lenTip * (on ? .5 : .4) / R), heading: a, len: lenTip, off: 0 });
  for (let j = 0; j < sides; j++) {
    const f = .4 + .5 * (j + .3 + r() * .5) / sides, turn = side * (45 + r() * 25) * Math.PI / 180;
    spots.push({ f, heading: a + turn, len: (TUFT.len[0] + r() * (TUFT.len[1] - TUFT.len[0])) * .9, off: .1 + r() * .15 });
    side = -side;
  }
  // One more near the trunk on the long boughs (desktop): the curtain behind is covered.
  if (!short && !lite) for (const s of [side]) spots.push({ f: .22 + r() * .14, heading: a + s * (55 + r() * 30) * Math.PI / 180, len: TUFT.len[0] + r() * .1, off: .05 + r() * .1, few: true });
  for (const spot of spots) {
    const { heading, len, few } = spot;
    const f = on ? Math.min(on.to, Math.max(on.from, spot.f)) : spot.f, off = on ? Math.min(.02, spot.off) : spot.off;
    const p = on ? on.ridge(f) : at(f), px = p[0] + Math.cos(heading) * off, pz = p[2] + Math.sin(heading) * off, py = p[1] - off * .2 + (on ? .025 : 0);
    const m = lite || few || short ? 3 : 3 + Math.floor(r() * 3), spin = (r() - .5) * .4;
    for (let k = 0; k < m; k++) {
      const az = heading + spin + ((k + .5) / m - .5) * TUFT.fan * Math.PI / 180 + (r() - .5) * .2;
      const dr = (TUFT.droop[0] + r() * (TUFT.droop[1] - TUFT.droop[0])) * Math.PI / 180, l = len * (.85 + r() * .3) * (lite ? 1.2 : 1);
      const d = [Math.cos(az) * Math.cos(dr), -Math.sin(dr), Math.sin(az) * Math.cos(dr)];
      const h = [-Math.sin(az), 0, Math.cos(az)];
      // d x h (points up and out of the card), the roll mixes it into the width.
      const up = [d[1] * h[2] - d[2] * h[1], d[2] * h[0] - d[0] * h[2], d[0] * h[1] - d[1] * h[0]];
      const roll = (r() - .5) * 2 * 50 * Math.PI / 180, cr = Math.cos(roll), sr = Math.sin(roll);
      const w = [h[0] * cr + up[0] * sr, h[1] * cr + up[1] * sr, h[2] * cr + up[2] * sr];
      const wt = l * (.45 + r() * .1) / 2, wb = wt * .8;
      const tip = [px + d[0] * l, py + d[1] * l, pz + d[2] * l];
      const corners = [
        [px - w[0] * wb, py - w[1] * wb, pz - w[2] * wb], [px + w[0] * wb, py + w[1] * wb, pz + w[2] * wb],
        [tip[0] + w[0] * wt, tip[1] + w[1] * wt, tip[2] + w[2] * wt], [tip[0] - w[0] * wt, tip[1] - w[1] * wt, tip[2] - w[2] * wt],
      ];
      // Light at the point and on the upper edge, dark at the lower edge of the tip.
      const base = .55 + .35 * f, hi = Math.min(1, .8 + .25 * f), lo = .45;
      const tone = [base, base, w[1] > 0 ? hi : lo, w[1] > 0 ? lo : hi];
      // The whole picture (scaled to the card): its own ragged ends all round; mirrored by turns.
      const m0 = r() < .5 ? 0 : 1, m1 = 1 - m0;
      const uv = [[0, m0], [0, m1], [1, m1], [1, m0]];
      const nrm = up[1] < 0 ? up.map(v => -v) : up;
      cards.push({ corners, normal: normalise([nrm[0] + Math.cos(az) * .3, nrm[1] + .6, nrm[2] + Math.sin(az) * .3]), tone, snow: sn, hash: r(), kind: 'tuft', uv, bough, root: [px, py, pz] });
    }
  }
}
