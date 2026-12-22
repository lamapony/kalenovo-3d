// Bare winter crowns of the main-street garden trees and shrubs (pure, no three.js).
// In summer forest.js lays leaf cards over an oval dome (gardenCrownVariant) and yardBuild.js
// draws a trunk and four or five straight limbs under it. In winter the same trees are bare:
// a slightly bent trunk, 4 to 6 curved limbs that fork two or three times, each generation
// thinner, ending in alpha-tested twig cards; a shrub is many stems from the ground fanning out.
// Every crown fills the outline of its own summer crown (gardenOutline): same place, size and
// squash. An old street tree (layout.js `old`) is one big tree filling the whole dome.
//
// Output is in world coordinates: branches [{ pts, r, gen, parent, at }] (pts: polyline,
// r: radius per point, parent: index of the branch it grows from, at: the point index on the
// parent it starts at) and cards [{ p, d, s, w, h }] (base point, unit direction out along the
// twig, unit side, width, length).
import { randomGenerator } from '../../geo.js';

// Summer garden crown (forest.js gardenCrownVariant) in model units: card centres lie in an oval
// dome around (0, CY, 0), cards reach about half a card further. The bare crown fills the inner
// oval (CROWN) and stays inside the outer one (OUTLINE).
export const CROWN = { cy: 2.75, rh: 1.75, rv: 1.25 };
export const OUTLINE = { cy: 2.75, rh: 2.05, rv: 1.5 };

// The summer instance transform of forest.js (makeMesh) for a garden record
// { x, y, z, scale, angle, shrub, bush }: shrubs and bushes are squashed and sunk.
export function gardenTransform(t) {
  let scale = t.scale, sy = 1, dy = 0;
  if (t.bush) { sy = 1.15; dy = -.18; scale *= .36; } else if (t.shrub) { sy = .55; dy = -.3; scale *= .72; }
  const squash = .85 + ((t.angle * 7.31) % 1) * .3;
  return { x: t.x, y: t.y + dy, z: t.z, sx: scale * squash, sy: scale * sy };
}

// World oval of a summer crown (o = CROWN or OUTLINE): centre and radii.
export function gardenOutline(t, o = OUTLINE) {
  const m = gardenTransform(t);
  return { cx: m.x, cy: m.y + o.cy * m.sy, cz: m.z, rh: o.rh * m.sx, rv: o.rv * m.sy };
}

// 0 at the centre, 1 on the oval.
export function ovalDistance(o, p) {
  return ((p[0] - o.cx) ** 2 + (p[2] - o.cz) ** 2) / (o.rh * o.rh) + ((p[1] - o.cy) / o.rv) ** 2;
}

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Quadratic curve from a to b through a bend control point, n segments.
function curve(a, c, b, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1], u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]]);
  }
  return pts;
}

// Shorten a branch from p along d so its end stays inside the oval at `limit`.
function clampLength(o, p, d, l, limit) {
  if (ovalDistance(o, add(p, d, l)) <= limit) return l;
  let lo = 0, hi = l;
  for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (ovalDistance(o, add(p, d, m)) <= limit) lo = m; else hi = m; }
  return lo;
}

// A direction turned from d by angle a about an axis at roll phi round d, bent up by `up`.
function turn(d, a, phi, up) {
  const ref = Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = norm(cross(d, ref)), e2 = cross(d, e1);
  const side = add(add([0, 0, 0], e1, Math.cos(phi)), e2, Math.sin(phi));
  return norm(add(add(add([0, 0, 0], d, Math.cos(a)), side, Math.sin(a)), [0, 1, 0], up));
}

// Detail by quality: wood generations drawn and the generation that ends in twig cards.
export const DETAIL = { high: { gens: 2 }, low: { gens: 1 } };

// spec: { seed, kind: 'tree' | 'shrub' | 'old', x, z, ground, outline (gardenOutline(t, CROWN)), quality }.
export function bareTree({ seed, kind = 'tree', x, z, ground, outline, quality = 'high' }) {
  const random = randomGenerator((seed >>> 0) || 7);
  const o = outline, limitOuter = { ...o, rh: o.rh * OUTLINE.rh / CROWN.rh, rv: o.rv * OUTLINE.rv / CROWN.rv };
  const { gens } = DETAIL[quality] ?? DETAIL.high;
  const branches = [], cards = [];
  const size = Math.max(.2, o.rh);
  const push = (pts, r0, r1, gen, parent, at) => {
    const r = pts.map((_, i) => r0 + (r1 - r0) * i / (pts.length - 1));
    branches.push({ pts, r, gen, parent, at });
    return branches.length - 1;
  };
  // Children of branch bi from its end: forks, each generation shorter and thinner, curved.
  const grow = (bi, gen, length) => {
    const b = branches[bi], end = b.pts.at(-1), d = norm(sub(end, b.pts.at(-2))), rEnd = b.r.at(-1);
    if (gen >= gens) {
      // Twig sprays (own stream, see sprays): the old tuft's draws are still taken from the
      // branch stream, so every branch keeps its shape and place.
      const mid = b.pts.length > 2 ? b.pts[1] : b.pts[0].map((v, i) => (v + end[i]) / 2);
      let count = 0;
      if (random() < .45) count += legacy(mid, turn(d, .55 + random() * .3, random() * 6.28, .2), length * (.8 + random() * .3));
      for (let k = 0, n = kind !== 'shrub' && length > .45 ? 2 : 1; k < n; k++) count += legacy(end, turn(d, (random() - .5) * .6, random() * 6.28, .15), length * (1.2 + random() * .5));
      sprays(bi, count, length);
      return;
    }
    const n = random() < .08 ? 3 : 2, phi0 = random() * 6.28;
    for (let k = 0; k < n; k++) {
      const dir = turn(d, (.4 + random() * .35) * (k === 0 && n === 3 ? .4 : 1), phi0 + k * 6.28 / n + (random() - .5) * .8, .1);
      const l = clampLength(o, end, dir, length * (.62 + random() * .14), .97);
      if (l < .04 * size) { sprays(bi, legacy(end, dir, length * 1.2), length, dir); continue; }
      const bend = add(add(end, dir, l * .5), [random() - .5, random() - .2, random() - .5], l * .12);
      const pts = curve(end, bend, add(end, dir, l), 1);
      const ci = push(pts, rEnd * .9, rEnd * .58, gen, bi, b.pts.length - 1);
      grow(ci, gen + 1, l);
    }
    // A side shoot from the middle of thicker branches.
    if (gen <= 1 && random() < .3) {
      const mid = Math.floor(b.pts.length / 2), p = b.pts[mid];
      const dir = turn(d, .7 + random() * .3, random() * 6.28, .3);
      const l = clampLength(o, p, dir, length * .5, .97);
      if (l > .04 * size) {
        const ci = push(curve(p, add(add(p, dir, l * .5), [0, .05, 0], l), add(p, dir, l), 1), b.r[mid] * .6, b.r[mid] * .35, gen, bi, mid);
        grow(ci, gen + 1, l * .8);
      }
    }
  };
  // Cards draw from their own stream, so twigs can change without moving any branch.
  const crand = randomGenerator(((seed >>> 0) * 2654435761 + 40503 >>> 0) || 11);
  const card = (p, d, h) => {
    const hh = clampLength(limitOuter, p, d, Math.min(h, .45 * size), 1);
    if (hh < .05) return;
    const s = norm(cross(d, turn([0, 1, 0], 1.2, crand() * 6.28, 0)));
    const c = { p, d, s: len(s) ? s : [1, 0, 0], w: hh * (.42 + crand() * .16), h: hh };
    // Whole card inside the outer oval: shrink it about its base until every corner is.
    for (let k = 0; k < 12 && cardCorners(c).some(q => ovalDistance(limitOuter, q) > 1); k++) { c.w *= .85; c.h *= .85; }
    if (cardCorners(c).every(q => ovalDistance(limitOuter, q) <= 1) && c.h >= .04) cards.push(c);
  };
  // The branch stream's draws of the old tip tuft (one card): 1 if it would have been drawn.
  const legacy = (p, d, h) => {
    if (clampLength(limitOuter, p, d, Math.min(h, .45 * size), 1) < .05) return 0;
    random(); random();
    return 1;
  };
  // n thin twig sprays (length about the branch's) spread along the outer third of branch bi (or one past its end along
  // dir): each sits on the wood and reaches out at a narrow angle, longer towards the tip, so
  // the outer crown reads as one net instead of tufts at the tips.
  const sprays = (bi, n, length, dir = null) => {
    const b = branches[bi], pts = b.pts, m = pts.length - 1;
    const at = t => { const f = t * m, i = Math.min(m - 1, Math.floor(f)), u = f - i; return pts[i].map((v, k) => v + (pts[i + 1][k] - v) * u); };
    const bd = norm(sub(pts[m], pts[0]));
    for (let k = 0; k < n; k++) {
      const tip = k === n - 1;
      const t = dir ? 1 : tip ? .9 + crand() * .1 : .62 + (k + crand() * .8) / n * .3;
      const d = turn(dir ?? bd, tip ? crand() * .25 : .3 + crand() * .35, crand() * 6.28, .12);
      card(at(t), d, length * (tip ? 1.15 + crand() * .4 : .75 + crand() * .3));
    }
  };
  if (kind === 'shrub') {
    // Stems from the ground, fanning out to the summer outline.
    const n = (quality === 'low' ? 4 : 5) + Math.floor(random() * (quality === 'low' ? 3 : 4));
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.28 + random() * .6, rb = size * .12 * random();
      const base = [x + Math.cos(a) * rb, ground - .05, z + Math.sin(a) * rb];
      const u = .35 + random() * .5, v = .05 + random() * .65;
      let tip = [o.cx + Math.cos(a) * o.rh * u, o.cy + v * o.rv, o.cz + Math.sin(a) * o.rh * u];
      const d = norm(sub(tip, base));
      tip = add(base, d, clampLength(o, base, d, len(sub(tip, base)), .9));
      const bend = add(add(base, sub(tip, base), .45), [Math.cos(a), 0, Math.sin(a)], size * .08);
      const r0 = Math.min(.02, .012 * size + .004);
      const bi = push(curve(base, bend, tip, 2), r0, r0 * .55, 0, -1, 0);
      // Twigs: two crossed cards at the tip, one from the upper middle of the stem.
      const sl = len(sub(tip, base));
      grow(bi, gens, sl * .35);
    }
    return { branches, cards };
  }
  // Tree: a slightly bent trunk up into the lower crown, limbs from its upper part.
  const old = kind === 'old';
  const topY = o.cy - o.rv * (old ? .75 : .85), baseY = ground - .05;
  const lean = [(random() - .5) * size * .08, 0, (random() - .5) * size * .08];
  const top = [o.cx + lean[0], topY, o.cz + lean[2]];
  const r0 = old ? size * .055 : Math.min(.14, size * .05), rt = r0 * .72;
  const trunk = push(curve([x, baseY, z], add([(x + top[0]) / 2, (baseY + topY) / 2, (z + top[2]) / 2], [random() - .5, 0, random() - .5], size * .05), top, 2), r0, rt, 0, -1, 0);
  const nl = old ? 5 + Math.floor(random() * 2) : size < 1.3 ? 3 + Math.floor(random() * 2) : 4 + Math.floor(random() * 3);
  const a0 = random() * 6.28;
  for (let i = 0; i < nl; i++) {
    const a = a0 + i / nl * 6.28 + (random() - .5) * .7;
    const at = 1 + (random() < .6 ? 1 : 0), start = branches[trunk].pts[at];
    const u = (old ? .62 : .58) + random() * .25, v = -.45 + random() * .55;
    const target = [o.cx + Math.cos(a) * o.rh * u, o.cy + v * o.rv, o.cz + Math.sin(a) * o.rh * u];
    const d = norm(sub(target, start)), l = clampLength(o, start, d, len(sub(target, start)), .9);
    const end = add(start, d, l);
    // Curved: out first, rising towards the end.
    const bend = add(add(start, d, l * .5), [Math.cos(a), -.35, Math.sin(a)], l * .14);
    const bi = push(curve(start, bend, end, 2), rt * .78, rt * .42, 0, trunk, at);
    grow(bi, 1, l * .8);
  }
  // Leader: a short limb up out of the trunk top.
  {
    const d = turn([0, 1, 0], .25, random() * 6.28, 0), l = clampLength(o, top, d, o.rv * .75, .9);
    const bi = push(curve(top, add(add(top, d, l * .5), [random() - .5, 0, random() - .5], l * .1), add(top, d, l), 2), rt * .7, rt * .35, 0, trunk, branches[trunk].pts.length - 1);
    grow(bi, 1, l * .7);
  }
  return { branches, cards };
}

// Tube of a branch: rings along the polyline (parallel transport), sides by generation.
// out: { pos, nor, col, uv } plain arrays (triangles, non-indexed); colour per vertex.
// uvAt null: uv in metres, u along the branch, v round it (bark grain along the wood).
export function emitTube(b, sides, color, out, uvAt = [.03, .5]) {
  const n = b.pts.length;
  let d = norm(sub(b.pts[1], b.pts[0]));
  let e1 = norm(cross(d, Math.abs(d[1]) < .95 ? [0, 1, 0] : [1, 0, 0]));
  const rings = [];
  let along = 0;
  for (let i = 0; i < n; i++) {
    if (i) along += len(sub(b.pts[i], b.pts[i - 1]));
    const t = i === 0 ? d : i === n - 1 ? norm(sub(b.pts[i], b.pts[i - 1])) : norm(sub(b.pts[i + 1], b.pts[i - 1]));
    // Parallel transport: remove the new tangent's part from the previous side vector.
    const k = e1[0] * t[0] + e1[1] * t[1] + e1[2] * t[2];
    e1 = norm([e1[0] - t[0] * k, e1[1] - t[1] * k, e1[2] - t[2] * k]);
    const e2 = cross(t, e1);
    const ring = [];
    for (let s = 0; s < sides; s++) {
      const a = s / sides * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      const nrm = [e1[0] * c + e2[0] * sn, e1[1] * c + e2[1] * sn, e1[2] * c + e2[2] * sn];
      ring.push({ p: add(b.pts[i], nrm, b.r[i]), n: nrm, u: along, v: s / sides * 2 * Math.PI * b.r[i] });
    }
    ring.push({ ...ring[0], v: 2 * Math.PI * b.r[i] }); // the seam closes at a full turn
    rings.push(ring);
    d = t;
  }
  for (let i = 0; i + 1 < n; i++) for (let s = 0; s < sides; s++) {
    // Wound outwards (counter-clockwise seen from outside), so front faces are the bark.
    const a = rings[i][s], b2 = rings[i][s + 1], c = rings[i + 1][s + 1], e = rings[i + 1][s];
    for (const v of [a, c, e, a, b2, c]) {
      out.pos.push(v.p[0], v.p[1], v.p[2]); out.nor.push(v.n[0], v.n[1], v.n[2]); out.col.push(color[0], color[1], color[2]);
      if (uvAt) out.uv.push(uvAt[0], uvAt[1]); else out.uv.push(v.u, v.v);
    }
  }
}

// Twig card: base at p, out along d (uv v 0 -> 1), across along s (u 0 -> 1); the normal points
// out of the crown and up so the crown lights as a volume and its sunny edge is lighter.
export function emitCard(c, centre, color, out, u0 = .125, u1 = 1) {
  const n = norm(add(norm(sub(add(c.p, c.d, c.h * .5), centre)), [0, 1, 0], .8));
  const corner = (u, v) => add(add(c.p, c.s, (u - .5) * c.w), c.d, v * c.h);
  const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => ({ p: corner(u, v), u: u0 + (u1 - u0) * u, v }));
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const v = q[i];
    out.pos.push(v.p[0], v.p[1], v.p[2]); out.nor.push(n[0], n[1], n[2]); out.col.push(color[0], color[1], color[2]); out.uv.push(v.u, v.v);
  }
}

// Corners of a card (for tests).
export function cardCorners(c) {
  return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => add(add(c.p, c.s, (u - .5) * c.w), c.d, v * c.h));
}

// Sides of a tube by generation and quality.
export function tubeSides(gen, quality = 'high', trunk = false) {
  if (trunk) return quality === 'high' ? 5 : 4;
  return quality === 'high' ? [4, 3, 3][Math.min(gen, 2)] : [3, 3, 3][Math.min(gen, 2)];
}

// The first snow on a limb: a thin strip along its upper side (normal up), narrower the steeper
// the limb; none on near-vertical wood.
export function emitSnowLine(b, color, out, uvAt = [.03, .5]) {
  for (let i = 0; i + 1 < b.pts.length; i++) {
    const a = b.pts[i], c = b.pts[i + 1], d = norm(sub(c, a)), flat = 1 - Math.abs(d[1]);
    if (flat < .2) continue;
    const side = norm(cross(d, [0, 1, 0])), wa = b.r[i] * .9 * flat, wc = b.r[i + 1] * .9 * flat;
    const lift = r => [0, r * 1.02, 0];
    const q = [add(add(a, lift(b.r[i])), side, -wa), add(add(a, lift(b.r[i])), side, wa), add(add(c, lift(b.r[i + 1])), side, wc), add(add(c, lift(b.r[i + 1])), side, -wc)];
    for (const k of [0, 1, 2, 0, 2, 3]) { // wound to face up
      const v = q[k];
      out.pos.push(v[0], v[1], v[2]); out.nor.push(0, 1, 0); out.col.push(color[0], color[1], color[2]); out.uv.push(uvAt[0], uvAt[1]);
    }
  }
}
