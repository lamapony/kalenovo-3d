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

// Detail by quality: segments of a tree limb; a shrub's stems (from, to) and how many of them carry wood.
export const SHRUB = { high: { stems: [16, 22], wood: 4 }, low: { stems: [15, 17], wood: 2 } };
export const LIMB_SEGS = { high: 4, low: 2 };
// A limb's tip: radius at the very end (.5 cm thick), reached over at most its last LIMB_TIP m.
export const TIP_R = .0025, LIMB_TIP = .8;

// The point of a polyline nearest to q.
function nearestOn(pts, q) {
  let best = pts[0], bd = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], ab = sub(pts[i + 1], a), l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1] + (q[2] - a[2]) * ab[2]) / l2)), p = add(a, ab, t);
    const d = len(sub(p, q));
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// spec: { seed, kind: 'tree' | 'shrub' | 'old', x, z, ground, outline (gardenOutline(t, CROWN)), quality, foot }.
export function bareTree({ seed, kind = 'tree', x, z, ground, outline, quality = 'high', foot = null }) {
  const random = randomGenerator((seed >>> 0) || 7);
  const o = outline, limitOuter = { ...o, rh: o.rh * OUTLINE.rh / CROWN.rh, rv: o.rv * OUTLINE.rv / CROWN.rv };
  const branches = [], cards = [], snow = [];
  const size = Math.max(.2, o.rh);
  const push = (pts, r0, r1, gen, parent, at) => {
    const r = pts.map((_, i) => r0 + (r1 - r0) * i / (pts.length - 1));
    branches.push({ pts, r, gen, parent, at });
    return branches.length - 1;
  };
  // Cards draw from their own stream, so twigs can change without moving any branch.
  const crand = randomGenerator(((seed >>> 0) * 2654435761 + 40503 >>> 0) || 11);
  // rollAngle: the card's side turned this far round d from the horizontal (trees); none: at random.
  // A shrub's stem cards (loose) may stand below the outline near its axis, as stems do.
  const fits = (q, loose) => ovalDistance(limitOuter, q) <= 1 || (loose && q[1] < limitOuter.cy && Math.hypot(q[0] - o.cx, q[2] - o.cz) <= limitOuter.rh * .6);
  const card = (p, d, h, rollAngle = null, cap = .45 * size, loose = false) => {
    const hl = Math.min(h, cap), hh = loose && fits(add(p, d, hl), true) ? hl : clampLength(limitOuter, p, d, hl, 1);
    if (hh < .05) return null;
    let s;
    if (rollAngle === null) s = norm(cross(d, turn([0, 1, 0], 1.2, crand() * 6.28, 0)));
    else {
      const e1 = norm(cross(d, Math.abs(d[1]) < .95 ? [0, 1, 0] : [1, 0, 0])), e2 = cross(d, e1);
      s = add(add([0, 0, 0], e1, Math.cos(rollAngle)), e2, Math.sin(rollAngle));
    }
    // Tree cards carry the 1.1 m garden twig (cardTextures.js) on u 1/8..1: .875 as wide as long keeps its texels square.
    // A shrub stem's card is narrower (its stems stand close).
    const c = { p, d, s: len(s) ? s : [1, 0, 0], w: hh * (rollAngle === null ? .42 + crand() * .16 : loose ? .5 + crand() * .12 : .8 + crand() * .15), h: hh };
    // Whole card inside the outer oval: shrink it about its base until every corner is.
    for (let k = 0; k < 12 && cardCorners(c).some(q => !fits(q, loose)); k++) { c.w *= .85; c.h *= .85; }
    if (cardCorners(c).every(q => fits(q, loose)) && c.h >= .04) { cards.push(c); return c; }
    return null;
  };
  if (kind === 'shrub') {
    // Currant or bird cherry: SHRUB stems of .6..1.4 cm from a foot of 20..40 cm, each leaning out
    // in its own soft curve (a steep lower card, a more open upper one), forking once or twice;
    // twigs on the cards, the tips at the summer outline (a rounded top); the thickest stems carry
    // real wood at the foot. Nothing straight like a stick, no tepee.
    const { stems, wood } = SHRUB[quality] ?? SHRUB.high;
    const n = stems[0] + Math.floor(random() * (stems[1] - stems[0] + 1)), footR = .1 + random() * .1;
    const H = Math.max(.3, o.cy + o.rv - ground), a0 = random() * 6.28;
    for (let i = 0; i < n; i++) {
      const az = a0 + i / n * 6.28 * 2.618 + (random() - .5) * .4; // golden turns: no two stems side by side
      const rf = footR * Math.sqrt(random()), base = [x + Math.cos(az) * rf, ground - .05, z + Math.sin(az) * rf];
      // Outer stems lean more: 8..40 degrees from the vertical at the foot, opening up higher.
      // ... but no further than keeps it near the axis until it reaches the outline (a tall bush leans little).
      const under = Math.max(.05, limitOuter.cy - limitOuter.rv - ground), room = Math.max(.02, limitOuter.rh * .5 - rf);
      let lean = Math.min((8 + 32 * (rf / footR) * (.6 + random() * .4)) * Math.PI / 180, Math.atan(room / under));
      const kL = .8 + random() * .2, k1 = .45 + random() * .15, r0 = .003 + .004 * random(), roll0 = random() * Math.PI;
      // A stem whose card does not fit the outline stands up straighter (once, then twice as much).
      let d0, L, l1;
      for (let tries = 0; tries < 3; tries++, lean *= .5) {
        d0 = [Math.sin(lean) * Math.cos(az), Math.cos(lean), Math.sin(lean) * Math.sin(az)];
        L = clampLength(limitOuter, base, d0, H * 1.3, .95) * kL; l1 = L * k1;
        if (card(base, d0, l1 * 1.05, roll0, H, true)) break;
      }
      if (i < wood) push([base, add(base, d0, l1 * .6)], r0 * 1.3, r0 * .8, 0, -1, 0);
      // The upper part bends further out; one fork, sometimes two.
      const top = add(base, d0, l1), forks = random() < .35 ? 2 : 1;
      for (let k = 0; k < forks; k++) {
        // Roll pi/2 about the stem is outwards and down in its own vertical plane (turn's frame).
        const d1 = turn(d0, .15 + random() * .3, Math.PI / 2 + (forks > 1 ? (k ? 1 : -1) * (.4 + random() * .5) : (random() - .5) * .8), .0);
        card(top, d1, (L - l1) * (1 + random() * .25), roll0 + Math.PI / 2 + (random() - .5) * .6, H, true);
      }
    }
    // A little snow caught between the stems at the foot: a low cone of 6 faces.
    snow.push({ x, z, y: ground - .02, h: .05 + random() * .05, r: footR + .12 });
    return { branches, cards, snow };
  }
  // Tree (this street's east/023 and an old apple in first snow): the trunk bare to .15..25 of
  // the height, then 4..6 crooked limbs at 35..60 degrees from the vertical that curve upwards;
  // side branches along every limb from .15 of its length on, alternating, 40..60 degrees off it,
  // .35..5 of it long, and a third order on them; a child never thicker than .65 of its parent at
  // that place (thickness as shares of the height: trunk .07, limbs .045, side branches .018, the
  // next .009). Twig cards along the outer .75 of the second and third order, rolled by turns so
  // no crown shows all its fans edge on. foot: [x, z] of a clump's common root (the parts of one
  // passport tree grow from one place), else the tree's own place.
  const old = kind === 'old', high = quality !== 'low';
  const H = Math.max(1, o.cy + o.rv - ground), baseY = ground - .05;
  const okPt = p => ovalDistance(limitOuter, p) <= .97 || (p[1] < limitOuter.cy && Math.hypot(p[0] - o.cx, p[2] - o.cz) <= limitOuter.rh * .55);
  // A crooked piece of wood from p along d: segs pieces of L / segs, each turned a little (kink)
  // and up (rise); it stops where the next point would leave the crown.
  const crooked = (p, d, L, segs, kink, rise) => {
    const pts = [p];
    let q = p, dd = d;
    for (let i = 0; i < segs; i++) {
      if (i) dd = turn(dd, kink * (random() - .5) * 2, random() * 6.28, rise);
      const nq = add(q, dd, L / segs);
      if (!okPt(nq)) {
        const l = clampLength(limitOuter, q, dd, L / segs, .97);
        if (l > L / segs * .3 && ovalDistance(limitOuter, q) <= .97) pts.push(add(q, dd, l));
        break;
      }
      pts.push(nq); q = nq;
    }
    return pts;
  };
  const pushR = (pts, rs, gen, parent, atIdx) => { branches.push({ pts, r: rs, gen, parent, at: atIdx }); return branches.length - 1; };
  let roll = 0;
  // Trunk: from the foot to the fork, crooked a little, hardly tapering.
  const fx = foot ? foot[0] : x, fz = foot ? foot[1] : z;
  const forkY = ground + H * (.18 + random() * .07), k = foot ? .45 : 1;
  const fork = [fx + (o.cx - fx) * k + (random() - .5) * size * .1, forkY, fz + (o.cz - fz) * k + (random() - .5) * size * .1];
  const r0 = Math.min(old ? .3 : .16, .035 * H);
  const tp = [[fx, baseY, fz]];
  for (const f of [.45, .85]) { tp.push([fx + (fork[0] - fx) * f + (random() - .5) * size * .04, baseY + (forkY - baseY) * f, fz + (fork[2] - fz) * f + (random() - .5) * size * .04]); }
  tp.push(fork);
  const trunk = pushR(tp, [r0, r0 * .97, r0 * .95, r0 * .93], 0, -1, 0);
  const nl = old ? 5 + Math.floor(random() * 3) : H < 3 ? 4 : 4 + Math.floor(random() * 3);
  const a0 = random() * 6.28;
  for (let i = 0; i < nl; i++) {
    const az = a0 + i / nl * 6.28 + (random() - .5) * .6;
    const lead = i === 0 && !old && random() < .7;
    const th = (lead ? 12 + random() * 13 : 35 + random() * 25) * Math.PI / 180;
    const ai = random() < .3 ? 2 : 3, start = tp[ai];
    // March out and up in fine steps until the crown's own depth (CROWN oval .8..95) is reached,
    // curving up and crooked; then keep every few points (the limb's segments, LIMB_SEGS).
    const stop = .8 + random() * .15, h = H * .03;
    let fine, inside = false;
    // A limb that cannot reach into the crown (blocked low down) tries once more, steeper.
    for (let attempt = 0; attempt < 2 && !inside; attempt++) {
    fine = [start];
    let q = start, theta = th * (attempt ? .55 : 1), phi = az;
    for (let s = 0; s < 80; s++) {
      let d = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)], nq = add(q, d, h);
      if (!okPt(nq)) { theta *= .5; d = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)]; nq = add(q, d, h); if (!okPt(nq)) break; }
      fine.push(nq); q = nq;
      const od = ovalDistance(o, q);
      if (od < stop) inside = true;
      if (inside && od >= stop) break;
      if (s % 3 === 2) { theta = Math.max(.12, theta * .96 + (random() - .5) * .3); phi += (random() - .5) * .45; }
    }
    }
    if (!inside || fine.length < 6) continue;
    // At least LIMB_SEGS pieces, on high at most about 70 cm each: side branches at every joint.
    // The tube: LIMB_SEGS pieces (on high one per joint, at most 6, so side wood starts at a joint);
    // the side branches sit at joints every 70 cm (high) or 1 m (low) along the limb's real path.
    const limbLen = (fine.length - 1) * h, nj = Math.min(6, Math.max(LIMB_SEGS[high ? 'high' : 'low'], Math.ceil(limbLen / (high ? .7 : 1))));
    const segs = nj, pts = [];
    for (let j = 0; j <= segs; j++) pts.push(fine[Math.round(j / segs * (fine.length - 1))]);
    // The limb ends inside a twig card that goes on in its own direction (at most 10 degrees off);
    // a tip where no card fits is pulled back (the last piece shortened, then dropped).
    let tipCard = null;
    for (let tries = 0; tries < 10 && !tipCard; tries++) {
      const mm = pts.length - 1, tdir = norm(sub(pts[mm], pts[mm - 1]));
      tipCard = card(pts[mm], turn(tdir, .05 + crand() * .12, crand() * 6.28, 0), limbLen * (.3 + crand() * .15), roll++ % 2 ? Math.PI / 2 + (crand() - .5) * .5 : (crand() - .5) * .5);
      if (tipCard) break;
      const seg = len(sub(pts[mm], pts[mm - 1]));
      if (seg > .2) pts[mm] = add(pts[mm - 1], tdir, seg * .6); else if (pts.length > 2) pts.pop(); else break;
    }
    if (!tipCard) continue;
    // Thinner out along the limb, and over the last piece (at most .8 m, LIMB_TIP) down to TIP_R.
    const m0 = pts.length - 1, rb = Math.min(.0225 * H, .65 * branches[trunk].r[ai]);
    const radii = pts.map((_, j) => (j === m0 ? Math.min(TIP_R, rb * .2) : rb * (1 - .8 * j / m0)));
    const last = len(sub(pts[m0], pts[m0 - 1]));
    if (last > LIMB_TIP) {
      const k = 1 - LIMB_TIP / last;
      pts.splice(m0, 0, add(pts[m0 - 1], sub(pts[m0], pts[m0 - 1]), k));
      radii.splice(m0, 0, rb * (1 - .8 * (m0 - 1 + k) / m0));
    }
    const limb = pushR(pts, radii, 0, trunk, ai);
    tipCard.on = { branch: limb };
    const onFine = f => { const g = f * (fine.length - 1), i0 = Math.min(fine.length - 2, Math.floor(g)), u = g - i0; return fine[i0].map((v, k) => v + (fine[i0 + 1][k] - v) * u); };
    // Side branches at the joints from .15 of the limb on, alternating: a short first piece of wood
    // (high, where thick enough to read), then the twig card carries it on; a third order as cards.
    for (let j = 1; j < nj; j++) {
      if (high && j >= m0) break;
      const f = j / nj, p = nearestOn(pts, onFine(f)), side = j % 2 ? 1 : -1, pd = norm(sub(onFine(Math.min(1, f + .5 / nj)), onFine(Math.max(0, f - .5 / nj))));
      const dir = turn(pd, (40 + random() * 20) * Math.PI / 180, (side > 0 ? 0 : Math.PI) + (random() - .5) * 1.2, .15);
      const L = limbLen * (.35 + random() * .15) * (1 - .35 * f);
      const rHere = rb * (1 - .8 * f), rs = Math.min(.009 * H, .65 * rHere);
      let base = p, owner = limb, wood = 0;
      const bd = dir;
      if (high && rs >= .016 && f < .6) {
        const sp = crooked(pts[j], dir, L * .45, 1, 0, 0);
        if (sp.length > 1) { owner = pushR(sp, [Math.min(rs, .65 * branches[limb].r[j]), rs * .7], 1, limb, j); base = sp[1]; wood = len(sub(sp[1], sp[0])); }
      }
      // The rest of the side branch: a card along it, one or two more turned off it (the third order).
      const sc = card(base, turn(bd, (random() - .5) * .2, random() * 6.28, .05), L * (high ? .95 : 1.2), roll++ % 2 ? Math.PI / 2 : 0);
      if (sc) sc.on = { branch: owner };
      for (const sgn of high && f < .7 ? [1, -1] : [side]) {
        const d3 = turn(bd, (40 + random() * 20) * Math.PI / 180, (sgn > 0 ? 0 : Math.PI) + (random() - .5) * 1.2, .12);
        // The third order sits on wood: back along the side branch's wood, or along the side card's own twig.
        const k3 = random();
        const p3 = wood ? add(base, bd, -Math.min(wood, L * .2) * k3) : sc ? add(sc.p, sc.d, Math.min(sc.h * .8, L * (.2 + k3 * .25))) : p;
        const c3 = card(p3, d3, L * (.65 + random() * .25), roll++ % 2 ? Math.PI / 2 + (crand() - .5) * .5 : (crand() - .5) * .5);
        if (c3) c3.on = wood ? { branch: owner } : sc ? { card: cards.indexOf(sc) } : { branch: limb };
      }
    }
  }
  return { branches, cards, snow };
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
// v0..v1: the drawing of the twig atlas (apple 0..0.5, rods .5..1).
export function emitCard(c, centre, color, out, u0 = .125, u1 = 1, v0 = 0, v1 = 1) {
  const n = norm(add(norm(sub(add(c.p, c.d, c.h * .5), centre)), [0, 1, 0], .8));
  const corner = (u, v) => add(add(c.p, c.s, (u - .5) * c.w), c.d, v * c.h);
  const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => ({ p: corner(u, v), u: u0 + (u1 - u0) * u, v: v0 + (v1 - v0) * v }));
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const v = q[i];
    out.pos.push(v.p[0], v.p[1], v.p[2]); out.nor.push(n[0], n[1], n[2]); out.col.push(color[0], color[1], color[2]); out.uv.push(v.u, v.v);
  }
}

// Snow at a shrub's foot: a low cone (6 faces) from the ring r round (x, y, z) to h above it,
// normals up and out, wood uv (the bare material turns faces looking up into snow).
export function emitFootSnow(f, out, uvAt = [.03, .5]) {
  const apex = [f.x, f.y + f.h, f.z];
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2, b = (k + 1) / 6 * Math.PI * 2;
    const p = [f.x + Math.cos(a) * f.r, f.y, f.z + Math.sin(a) * f.r], q = [f.x + Math.cos(b) * f.r, f.y, f.z + Math.sin(b) * f.r];
    const n = norm([Math.cos((a + b) / 2) * f.h, f.r, Math.sin((a + b) / 2) * f.h]);
    for (const v of [p, apex, q]) { out.pos.push(v[0], v[1], v[2]); out.nor.push(n[0], n[1], n[2]); out.col.push(1, 1, 1); out.uv.push(uvAt[0], uvAt[1]); }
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
// the limb; none on near-vertical wood. broken (a seed): each piece keeps only a stretch of its
// length, about a third of the pieces none (a hash of the seed and the piece, no random stream).
export function emitSnowLine(b, color, out, uvAt = [.03, .5], broken = null) {
  for (let i = 0; i + 1 < b.pts.length; i++) {
    let a = b.pts[i], c = b.pts[i + 1];
    const d = norm(sub(c, a)), flat = 1 - Math.abs(d[1]);
    if (flat < .2) continue;
    let ra = b.r[i], rc = b.r[i + 1];
    if (broken !== null) {
      const h = k => { const v = Math.sin((broken * 12.9898 + i * 78.233 + k * 37.719)) * 43758.5453; return v - Math.floor(v); };
      if (h(0) < .33) continue;
      const t0 = h(1) * .4, t1 = t0 + .3 + h(2) * (.7 - t0 - .0);
      const e = Math.min(1, t1), lerp = (p, q, t) => p.map((v, k) => v + (q[k] - v) * t);
      const na = lerp(a, c, t0), nc = lerp(a, c, e);
      ra = b.r[i] + (b.r[i + 1] - b.r[i]) * t0; rc = b.r[i] + (b.r[i + 1] - b.r[i]) * e;
      a = na; c = nc;
    }
    const side = norm(cross(d, [0, 1, 0])), wa = ra * (broken !== null ? .6 : .9) * flat, wc = rc * (broken !== null ? .6 : .9) * flat;
    const lift = r => [0, r * 1.02, 0];
    const q = [add(add(a, lift(ra)), side, -wa), add(add(a, lift(ra)), side, wa), add(add(c, lift(rc)), side, wc), add(add(c, lift(rc)), side, -wc)];
    for (const k of [0, 1, 2, 0, 2, 3]) { // wound to face up
      const v = q[k];
      out.pos.push(v[0], v[1], v[2]); out.nor.push(0, 1, 0); out.col.push(color[0], color[1], color[2]); out.uv.push(uvAt[0], uvAt[1]);
    }
  }
}
