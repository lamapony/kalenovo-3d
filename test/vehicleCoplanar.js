// Surfaces of two different classes that lie in one plane on top of each other (or less than
// `near` apart): in the game they fight for the same depth, so one flickers or vanishes (the Niva's
// grille sank into its face that way). Pure: builder-shaped geometry (glb.js) -> places, each
// { key, area (m2), gap (m), lo, hi }. Wheels turn, so they are left out.
import { SURFACE } from '../src/life/vehicles/glb.js';

const NAMES = Object.fromEntries(Object.entries(SURFACE).map(([k, v]) => [v, k]));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const area2 = poly => poly.reduce((s, [x, y], i) => { const [a, b] = poly[(i + 1) % poly.length]; return s + x * b - a * y; }, 0) / 2;

function triangles(g) {
  const out = [];
  for (let i = 0; i < g.triangles * 3; i += 3) {
    if (g.pivot[i * 3] || g.pivot[i * 3 + 1] || g.pivot[i * 3 + 2]) continue;
    const p = [0, 1, 2].map(k => [g.position[(i + k) * 3], g.position[(i + k) * 3 + 1], g.position[(i + k) * 3 + 2]]);
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0])), l = Math.hypot(...c);
    if (l < 1e-8) continue;
    const n = c.map(v => v / l), a = n.map(Math.abs), axis = a.indexOf(Math.max(...a));
    const [u, v] = [0, 1, 2].filter(k => k !== axis);
    const q = p.map(w => [w[u], w[v]]);
    out.push({ n, d: dot(n, p[0]), s: g.surface[i], axis, u, v, sign: Math.sign(n[axis]), q, lo: [0, 1].map(k => Math.min(...q.map(w => w[k]))), hi: [0, 1].map(k => Math.max(...q.map(w => w[k]))) });
  }
  return out;
}

// The part of triangle a inside triangle b, both projected on the plane of the dominant axis.
function clip(a, b) {
  let poly = a;
  const w = Math.sign(area2(b)) || 1;
  for (let i = 0; i < 3 && poly.length; i++) {
    const [x0, y0] = b[i], [x1, y1] = b[(i + 1) % 3];
    const side = ([x, y]) => w * ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0));
    const next = [];
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k], q = poly[(k + 1) % poly.length], sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) { const t = sp / (sp - sq); next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    poly = next;
  }
  return poly;
}

const along = (t, x, y) => (t.d - t.n[t.u] * x - t.n[t.v] * y) / t.n[t.axis];

export function coplanarPlaces(g, { near = .003, minArea = 2e-4 } = {}) {
  const groups = new Map(), hits = new Map();
  for (const t of triangles(g)) { const k = `${t.axis}${t.sign}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  for (const list of groups.values()) {
    list.sort((a, b) => a.lo[0] - b.lo[0]);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length && list[j].lo[0] < a.hi[0]; j++) {
        const b = list[j];
        if (a.s === b.s || b.lo[1] >= a.hi[1] || a.lo[1] >= b.hi[1] || dot(a.n, b.n) < .999) continue;
        const poly = clip(a.q, b.q);
        if (poly.length < 3) continue;
        const area = Math.abs(area2(poly)) / Math.abs(a.n[a.axis]);
        const x = poly.reduce((s, p) => s + p[0], 0) / poly.length, y = poly.reduce((s, p) => s + p[1], 0) / poly.length;
        const ha = along(a, x, y), gap = Math.abs(ha - along(b, x, y)) * Math.abs(a.n[a.axis]);
        if (gap >= near) continue;
        const at = [0, 0, 0]; at[a.axis] = ha; at[a.u] = x; at[a.v] = y;
        const key = `${[NAMES[a.s], NAMES[b.s]].sort().join(' on ')} facing ${a.sign > 0 ? '+' : '-'}${'xyz'[a.axis]}`;
        const h = hits.get(key) || { key, area: 0, gap: Infinity, lo: [9, 9, 9], hi: [-9, -9, -9] };
        h.area += area; h.gap = Math.min(h.gap, gap);
        for (let k = 0; k < 3; k++) { h.lo[k] = Math.min(h.lo[k], at[k]); h.hi[k] = Math.max(h.hi[k], at[k]); }
        hits.set(key, h);
      }
    }
  }
  return [...hits.values()].filter(h => h.area >= minArea).sort((a, b) => b.area - a.area);
}
