// The snow remembers (pure, no three.js): where the village walks and drives every day, from the
// passport layout (gates and wickets of the main-street plots, their front fences and posts).
//   tyre:  one or two pairs of tyre tracks swinging from the near wheel lane into a gate with the
//          turning circle of a car (about 5 to 6 m);
//   path:  a trodden footpath .4 to .6 m wide from each wicket (or gate) to the road, not straight,
//          and along the front fences where the street has no pavement;
//   cow:   a cow trail over the verge and out over the meadow;
//   dog:   dog trails wandering from post to post along the fences.
// Every stroke is { kind, points: [[x, z], ...], width, seed } (width in metres, the whole strip).
// Random draws come from their own generator (seed), so no other stream moves.
import { randomGenerator } from '../geo.js';

export const KINDS = { path: 0, tyre: 1, cow: 2, dog: 3 };

// Chainage s along a polyline and signed offset (left of the direction of travel positive) of (x, z).
export function project(points, x, z) {
  let best = { dist: Infinity, s: 0, off: 0, dir: [1, 0], point: points[0] }, acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (!len) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (len * len)));
    const px = a[0] + dx * t, pz = a[1] + dz * t, dist = Math.hypot(x - px, z - pz);
    if (dist < best.dist) {
      const ux = dx / len, uz = dz / len;
      best = { dist, s: acc + t * len, off: (x - px) * -uz + (z - pz) * ux, dir: [ux, uz], point: [px, pz] };
    }
    acc += len;
  }
  return best;
}

// Point and direction at chainage s along a polyline.
export function pointAt(points, s) {
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    if (acc + len >= s || i === points.length - 1) {
      const t = Math.max(0, Math.min(1, (s - acc) / len)), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [ux, uz] };
    }
    acc += len;
  }
  return { p: points[0], dir: [1, 0] };
}

// Gates and wickets on the street-facing fences of the main-street plots: position, width, kind,
// the unit normal towards the street, and their chainage and side on the street's line.
export function streetGates(plots, street) {
  const out = [];
  for (const plot of plots) {
    if (plot.filler || !plot.fences) continue;
    for (const f of plot.fences) {
      if (!f.gates?.length || ['side', 'back', 'return', 'filler'].includes(f.role)) continue;
      const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
      for (const g of f.gates) {
        const x = f.a[0] + dx * g.t / len, z = f.a[1] + dz * g.t / len, pr = project(street, x, z);
        if (pr.dist > 30) continue;
        const nx = (pr.point[0] - x) / (pr.dist || 1), nz = (pr.point[1] - z) / (pr.dist || 1);
        out.push({ x, z, width: g.width ?? 1, wicket: g.type === 'wicket', nx, nz, s: pr.s, side: Math.sign(pr.off) || 1, dist: pr.dist, plot: plot.id });
      }
    }
  }
  return out;
}

// A cubic Bezier sampled every `step` m (about): p0 -> p3 with control points p1, p2.
function bezier(p0, p1, p2, p3, step = 1) {
  const est = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) + Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * .5;
  const n = Math.max(4, Math.ceil(est / step)), out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([0, 1].map(k => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
  }
  return out;
}

// A path that is not straight: from a to b, its middle points pushed sideways by up to `wander` m.
function wandering(a, b, random, wander, step = 1.2) {
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1, n = Math.max(2, Math.ceil(len / step));
  const sx = -dz / len, sz = dx / len, k1 = random() * 6.28, k2 = random() * 6.28, out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, w = Math.sin(t * Math.PI) * wander * (Math.sin(t * 3.1 + k1) * .7 + Math.sin(t * 7.3 + k2) * .3);
    out.push([a[0] + dx * t + sx * w, a[1] + dz * t + sz * w]);
  }
  return out;
}

// All strokes of the street. street: the main street's centreline; roadHalf its half width;
// noPavement(s): true where the street has no pavement at chainage s; posts: [[x, z]] fence posts.
export function troddenStrokes(gates, street, { roadHalf = 5, lane = roadHalf * .38, noPavement = () => true, posts = [], patches = [], seed = 2611 } = {}) {
  const random = randomGenerator(seed), strokes = [];
  const edge = roadHalf + .4;
  // People walk through the wicket where a plot has one; else through the gate.
  const wicketPlots = new Set(gates.filter(g => g.wicket).map(g => g.plot));
  for (const g of gates) {
    const r = random(), r2 = random(), r3 = random();
    // Footpath: from the wicket or gate out to the road edge, wandering a little.
    const out = Math.max(.5, g.dist - edge);
    const end = [g.x + g.nx * out + g.nz * (r - .5) * 1.2, g.z + g.nz * out - g.nx * (r - .5) * 1.2];
    if (g.wicket || !wicketPlots.has(g.plot) || r2 < .6) strokes.push({ kind: KINDS.path, points: wandering([g.x - g.nx * .6, g.z - g.nz * .6], end, random, .25 + r3 * .2), width: .9 + r3 * .3, seed: r });
    if (g.wicket || g.width < 2.2) continue;
    // Tyre tracks: from the near wheel lane, 7 to 10 m along the street, turning into the gate.
    const pairs = r2 < .45 ? [1, -1] : [r < .5 ? 1 : -1];
    for (const along of pairs) {
      const on = pointAt(street, g.s - along * (7 + r3 * 3));
      const [ux, uz] = on.dir, lx = -uz * g.side, lz = ux * g.side;
      const p0 = [on.p[0] + lx * lane, on.p[1] + lz * lane];
      const inYard = [g.x - g.nx * 2.5, g.z - g.nz * 2.5];
      const t0 = [ux * along, uz * along];
      const p1 = [p0[0] + t0[0] * 3.8, p0[1] + t0[1] * 3.8];
      const p2 = [g.x + g.nx * 4, g.z + g.nz * 4];
      strokes.push({ kind: KINDS.tyre, points: bezier(p0, p1, p2, inYard, 1), width: 2.2, seed: random() });
    }
  }
  // Trodden patches where people stand (patches: [{ x, z, nx, nz, len, width }], street.js).
  // Own random stream, so no other stroke moves.
  const patchRandom = randomGenerator(seed + 5);
  for (const q of patches) {
    const c = [q.x + q.nx * 1.1, q.z + q.nz * 1.1], tx = q.nz, tz = -q.nx, h = q.len / 2;
    strokes.push({ kind: KINDS.path, points: wandering([c[0] - tx * h, c[1] - tz * h], [c[0] + tx * h, c[1] + tz * h], patchRandom, .3, .5), width: q.width, seed: patchRandom() });
  }
  // Along the front fences where there is no pavement: one path linking the footpaths, about 1.3 m
  // on the street side of the fence line (gates sorted along the street, per side).
  for (const side of [-1, 1]) {
    const row = gates.filter(g => g.side === side).sort((a, b) => a.s - b.s);
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1], b = row[i];
      if (b.s - a.s > 60 || !noPavement((a.s + b.s) / 2)) continue;
      const pa = [a.x + a.nx * 1.3, a.z + a.nz * 1.3], pb = [b.x + b.nx * 1.3, b.z + b.nz * 1.3];
      strokes.push({ kind: KINDS.path, points: wandering(pa, pb, random, .35, 1.5), width: .85, seed: random() });
    }
  }
  // Dog trails: from post to post along the fences, wandering out and back.
  for (let i = 1; i < posts.length; i++) {
    const a = posts[i - 1], b = posts[i];
    if (random() > .12 || Math.hypot(b[0] - a[0], b[1] - a[1]) > 25) continue;
    strokes.push({ kind: KINDS.dog, points: wandering(a, b, random, 1.2 + random(), 1), width: .4, seed: random() });
  }
  // A cow trail on one verge for a few hundred metres, then out over the meadow.
  const len = street.reduce((acc, p, i) => i ? acc + Math.hypot(p[0] - street[i - 1][0], p[1] - street[i - 1][1]) : 0, 0);
  const s0 = len * (.25 + random() * .2), side = random() < .5 ? -1 : 1, pts = [];
  for (let s = s0; s < Math.min(len, s0 + 260); s += 2) {
    const on = pointAt(street, s), [ux, uz] = on.dir, off = roadHalf + 2.2 + Math.sin(s * .07) * .5 + Math.sin(s * .23) * .25;
    pts.push([on.p[0] - uz * side * off, on.p[1] + ux * side * off]);
  }
  if (pts.length > 2) {
    strokes.push({ kind: KINDS.cow, points: pts, width: .55, seed: random() });
    const last = pts.at(-1), on = pointAt(street, Math.min(len, s0 + 260)), [ux, uz] = on.dir;
    const meadow = [last[0] - uz * side * 120 + ux * 40, last[1] + ux * side * 120 + uz * 40];
    strokes.push({ kind: KINDS.cow, points: wandering(last, meadow, random, 6, 2), width: .55, seed: random() });
  }
  return strokes;
}

// Openness of the roadside ridge at chainage s on side `side` (sign of the offset): 1 within a
// gate's width plus 1.5 m either side, easing out over 2 m.
export function ridgeOpen(gates, s, side) {
  let v = 0;
  for (const g of gates) {
    if (g.wicket || g.side !== side) continue;
    const d = Math.abs(s - g.s) - (g.width / 2 + 1.5);
    v = Math.max(v, d <= 0 ? 1 : Math.max(0, 1 - d / 2));
  }
  return v;
}

// Is (x, z) in the trodden middle of a footpath or a tyre track (packed snow: live prints there are
// flat, as on a road)? One query hashes 4 m cells; mid share of the stroke's half width.
export function strokeMask(strokes, { share = .8, cell = 4 } = {}) {
  const grid = new Map(), key = (i, j) => i * 73856093 ^ j * 19349663;
  for (const st of strokes) {
    if (st.kind !== KINDS.path && st.kind !== KINDS.tyre) continue;
    const r = st.width * .5 * share;
    for (let k = 1; k < st.points.length; k++) {
      const a = st.points[k - 1], b = st.points[k], seg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], r };
      const i0 = Math.floor((Math.min(a[0], b[0]) - r) / cell), i1 = Math.floor((Math.max(a[0], b[0]) + r) / cell);
      const j0 = Math.floor((Math.min(a[1], b[1]) - r) / cell), j1 = Math.floor((Math.max(a[1], b[1]) + r) / cell);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const q = key(i, j);
        if (!grid.has(q)) grid.set(q, []);
        grid.get(q).push(seg);
      }
    }
  }
  return (x, z) => {
    const list = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)));
    if (!list) return false;
    for (const s of list) {
      const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz;
      const t = l2 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2)) : 0;
      if ((x - s.ax - dx * t) ** 2 + (z - s.az - dz * t) ** 2 < s.r * s.r) return true;
    }
    return false;
  };
}
