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
export function hangingSprays(whorls, random, sag = () => 0) {
  const cards = [];
  for (let i = 0; i < whorls.length; i++) {
    const { y, reach } = whorls[i];
    for (const ring of SPRAY_RINGS) {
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
