// Procedural low-poly village horse (977 triangles) for the life layer (free-roaming, no tack), drawn like the cow
// (model.js) through createAnimalMesh with the dog's quadruped rig (dog/rigNode.js): the same parts,
// joint pivots and vertex layout. Pure, no three.js. Frame: facing -Z, +X right, ground y = 0.
// Parts used differently from the dog and the cow:
// - PART.head is the neck (and mane), pivoted inside the chest at the neck base: the rig's head
//   pitch (sniff, bark) lowers or raises the whole neck.
// - PART.jaw is the head itself, hinged at the poll under the neck: the rig turns it by -0.5 x jaw,
//   so a negative jaw lifts the head against the lowered neck (grazing: the muzzle reaches the
//   ground with the face near vertical, not folded back under the chest).
// - Ears sit at the poll on the ear parts (they follow the neck, and the head's poll hinge is only
//   a few centimetres from them).
// Coat vertices carry the cow's paint markers: red -1, green the shade, blue 0 for the body coat
// and 1 for the second colour (mane, forelock, tail, lower legs). Normals are smooth over each part
// (and the neck base takes the chest's normal, so it grows out of the shoulder without a ridge);
// the shade models the body (modelCoat): lighter flank and belly line, darker groin, elbow and
// throat, soft shoulder and thigh muscle, a paler muzzle ring. Hooves, eyes and the muzzle are
// real colours in their own closed pieces, so no triangle mixes a marker with a real colour.
import { createPartBuilder, packGeometry, PART } from '../dog/model.js';
import { quadrupedRig } from '../rig.js';
import { hexToLinear } from '../vehicles/model.js';

// Withers height and body length (point of shoulder to buttock), metres: a sturdy village horse.
export const HORSE_DIMS = Object.freeze({ height: 1.4, length: 1.6 });
// Winter coats [body, mane / tail / lower legs] (linear): bay, chestnut, dark brown, light grey.
// Bay: a warm brown body (hue about 60, measured off winter photographs) with black mane, forelock,
// tail, ear rims and legs to the knee and hock; each animal lighter or darker (mesh.js shade, the
// look's seed: HORSE_SHADE).
export const HORSE_COATS = Object.freeze([
  ['#7d5a3c', '#1d1a18'],
  ['#7a4a2c', '#5a3420'],
  ['#45301f', '#14100d'],
  ['#9d9a94', '#5f5c58'],
].map(c => Object.freeze(c.map(hexToLinear))));
// Light to dark by the animal: the body colour times HORSE_SHADE[0] .. [1].
export const HORSE_SHADE = Object.freeze([1.18, .78]);
// Winter coat, shares of the withers height (measured): body length 1.05, depth .58, neck at its
// base .46 and at the throat .26, head .42, cannon with its coat .115, hoof .15, the tail down to .26.
export const HORSE_MEASURE = Object.freeze({ length: 1.05, depth: .58, neckBase: .46, throat: .26, head: .42, cannon: .115, hoof: .15, tail: .26 });
// Grazing pose (rig inputs): sniff lowers the neck by 0.7 rad each, jaw -1 lifts the head 0.5 rad.
export const HORSE_GRAZE = Object.freeze({ sniff: 2.08, jaw: -1.8 });
// Distance from the leg pivots to the hoof soles (m), for the stride.
export const HORSE_LEG = 1.05;
// Leg pivots (shoulder / hip, knee / hock).
const FRONT = { x: .16, top: 1.02, z: -.46, joint: .49 };
const HIND = { x: .165, top: 1.08, z: .5, joint: .53, hockZ: .66 };

// The horse's rig: its own leg amplitudes (long, slow legs), level stance (the hind leg shape is
// modelled), a little body motion.
export function horseRig() {
  const rig = quadrupedRig({
    height: HORSE_DIMS.height, length: HORSE_DIMS.length,
    amps: {
      walk: { upper: .32, lowerFront: .55, lowerHind: .5, bob: .012, pitch: 0, flex: 0 },
      trot: { upper: .5, lowerFront: .9, lowerHind: .5, bob: .03, pitch: .015, flex: 0 },
      gallop: { upper: .62, lowerFront: .95, lowerHind: .5, bob: .05, pitch: .06, flex: .02 },
    },
  });
  rig.stand = { hindUpper: 0, hindLower: 0 };
  return rig;
}

// Gait weights of a horse at a ground speed (m/s): walk up to ~1.7, trot by 2.5, canter from
// 3 to 4 (the rig's transverse gallop footfalls).
export const HORSE_GAIT = Object.freeze({ walkFull: .5, trot: [1.7, 2.5], gallop: [3, 4] });
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export function horseGait(speed, out = {}) {
  const s = Math.max(0, speed);
  out.amount = Math.min(1, s / HORSE_GAIT.walkFull);
  out.trot = smooth(...HORSE_GAIT.trot, s);
  out.gallop = smooth(...HORSE_GAIT.gallop, s);
  return out;
}

// Metres per gait cycle for the drawn leg swing: a leg sweeps 2 L sin(A) back during the half
// cycle it stands, so a stride of 4 L sin(A) keeps the hooves from sliding (A: the blended upper leg
// amplitude times amount, as on the GPU). Never under 0.3 m.
export function horseStride(rig, amount, trot, gallop) {
  const { walk: w, trot: t, gallop: g } = rig.amps, up = w.upper + (t.upper - w.upper) * trot;
  const A = (up + (g.upper - up) * gallop) * Math.max(0, Math.min(1, amount));
  return Math.max(.3, 4 * HORSE_LEG * Math.sin(A));
}

const C = Object.fromEntries(Object.entries({ hoof: '#262220', muzzle: '#2f2825', eye: '#0f0e0d' }).map(([k, v]) => [k, hexToLinear(v)]));
const coat = (shade = 1, mask = 0) => [-1, shade, mask];
const X = [1, 0, 0];
const add = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
const norm = d => { const l = Math.hypot(...d); return d.map(v => v / l); };

// Summer coat (season summer): the lower legs without the winter hair, the cannon and the fetlock
// this share of the winter rings (the fetlock had the long hair), still inside the hoof's lid.
export const HORSE_SUMMER_LEG = Object.freeze({ cannon: .85, fetlock: .72 });

export function buildHorseGeometry({ summer = false } = {}) {
  const b = createPartBuilder();
  const sec = (x, y, z, hw, hh, o = {}) => ({ c: [x, y, z], hw, hh, right: X, ...o });
  // Section by top and bottom line heights (trunk).
  // Winter shape: the trunk shorter (.88 of the old length) and deeper (1.33 x).
  const band = (z, top, bottom, hw) => { const b2 = top - (top - bottom) * 1.33; return sec(0, (top + b2) / 2, z * .88, hw * 1.08, (top - b2) / 2); };

  // Trunk rear -> front: buttock, croup, flank, barrel, girth, withers, shoulder, chest. High
  // withers, nearly level back, deep chest, the belly line rising to the flank.
  // Twelve sides and extra rings over the croup and the buttock (round, no facet edges there), a
  // fuller shoulder and a rounder chest that cover the neck base.
  const bodyPart = { part: PART.body, pivot: [0, 1.1, 0], pivot2: [0, 1.1, 0] };
  b.setPart(PART.body, bodyPart.pivot);
  b.loft([
    band(.86, 1.25, 1.06, .1),
    band(.8, 1.32, .99, .19),
    band(.7, 1.37, .95, .245),
    band(.57, 1.38, .92, .275),
    band(.42, 1.37, .9, .285),
    band(.08, 1.34, .82, .3),
    band(-.28, 1.38, .77, .29),
    band(-.5, 1.42, .79, .27),
    band(-.66, 1.36, .86, .245),
    band(-.77, 1.26, .94, .19),
    band(-.83, 1.17, 1.0, .12),
  ], { sides: 12, color: (t, up) => coat(up < -.55 ? .85 : 1), capTip: [[0, 1.1, .8], [0, 1.0, -.77]] });

  // Neck (PART.head): from inside the chest up and forward at ~48 degrees to the poll; the crest
  // meets the withers. Pivot at the neck base, so lowering it keeps the base inside the chest.
  const neckPivot = [0, 1.12, -.52], dir = norm([0, .74, -.67]);
  const up = [0, -dir[2], dir[1]];
  b.setPart(PART.head, neckPivot);
  const headPart = { part: PART.head, pivot: neckPivot, pivot2: neckPivot };
  // [along the axis, half width, crest side, throat side]: deep at the base, the crest arched. The
  // first two rings belong to the body (they stay with the chest and the shoulders), the rest to
  // the neck: the triangles between them stretch like skin when the neck is raised or lowered, so
  // it grows out of the chest in every pose.
  const neck = [[-.06, .26, .32, .36], [0, .22, .3, .33], [.25, .19, .27, .29], [.5, .15, .23, .22], [.72, .115, .19, .17], [.86, .095, .15, .13]];
  const neckFrom = b.vertexCount();
  b.loft(neck.map(([s, hw, hhUp, hhDown]) => sec(...add(neckPivot, dir, s), hw, hhUp, { hhUp, hhDown })), {
    sides: 8, color: (t, u) => coat(u < -.5 ? .9 : .97), caps: [false, false], ringParts: neck.map((r, i) => (i < 2 ? bodyPart : headPart)),
  });
  const neckTo = b.vertexCount();
  // Mane: a ridge along the crest from the withers to the poll, and a full fall of hair hanging on
  // the left side of the neck (the side the start view sees) with an uneven lower edge.
  const crest = [[.36, .245], [.5, .23], [.72, .19], [.86, .15]].map(([s, hh]) => add(add(neckPivot, dir, s), up, hh + .04));
  crest.push(add(add(neckPivot, dir, .95), up, .1));
  b.loft(crest.map((c, i) => ({ c, hw: .045 - i * .004, hh: .1, right: X, up })), {
    sides: 4, color: () => coat(1, 1), caps: [true, true],
  });
  const neckAt = sv => {
    const k = neck.findIndex(r => r[0] >= sv), r1 = neck[Math.max(1, k)], r0 = neck[Math.max(0, k - 1)];
    const t = (sv - r0[0]) / (r1[0] - r0[0] || 1);
    return [1, 2].map(j => r0[j] + (r1[j] - r0[j]) * t);
  };
  const fall = [[.3, .16], [.4, .24], [.5, .19], [.6, .25], [.7, .18], [.8, .21], [.88, .14]].map(([sv, depth]) => {
    const [hw, hhUp] = neckAt(sv), mid = hhUp + .02 - depth / 2;
    const sin = Math.min(.98, Math.max(0, mid / hhUp));
    const x = hw * Math.sqrt(1 - sin * sin) + .012;
    return { c: add(add(add(neckPivot, dir, sv), up, mid), X, -x), hw: .045, hh: depth / 2 + .035, right: norm([1, 0, 0]), up };
  });
  b.loft(fall, { sides: 6, color: () => coat(1, 1), caps: [true, true] });

  // Head (PART.jaw): a long wedge from the poll forward and down at ~50 degrees, straight profile,
  // deep round jowl, the muzzle a little wider; hinged at the poll.
  const poll = add(neckPivot, dir, .86);
  const hDir = norm([0, -.766, -.643]), hUp = [0, -hDir[2], hDir[1]];
  b.setPart(PART.jaw, poll, neckPivot);
  const h0 = add(poll, hUp, -.01);
  const hs = (s, hw, hhUp, hhDown) => sec(...add(h0, hDir, s), hw, hhUp, { hhUp, hhDown });
  b.loft([
    hs(-.02, .075, .09, .1),
    hs(.12, .1, .095, .15),
    hs(.3, .085, .085, .1),
    hs(.47, .072, .075, .075),
    hs(.59, .075, .066, .072),
  ], {
    sides: 8, color: t => coat(t > .7 ? .82 : .95), caps: [false, true], capColor: [null, C.muzzle],
    capTip: [null, add(h0, hDir, .63)],
  });
  // Eyes on the sides of the forehead.
  for (const s of [1, -1]) {
    const e = add(add(h0, hDir, .13), hUp, .05);
    b.box([s * .098, e[1], e[2]], [.012, .035, .045], C.eye, s > 0 ? 'px' : 'nx');
  }
  // Forelock over the forehead.
  const fl0 = add(add(h0, hDir, -.02), hUp, .1), fl1 = add(add(h0, hDir, .16), hUp, .1);
  b.loft([{ c: fl0, hw: .07, hh: .04, right: X, up: hUp }, { c: fl1, hw: .055, hh: .022, right: X, up: hUp }], {
    sides: 4, color: () => coat(1, 1), caps: [false, true],
  });

  // Ears: small, upright, pointed, at the poll.
  for (const [part, s] of [[PART.earL, -1], [PART.earR, 1]]) {
    const base = [s * .055, poll[1] + .07, poll[2] + .02];
    b.setPart(part, base, neckPivot);
    b.loft([
      { c: base, hw: .03, hh: .022, right: X, up: [0, 0, 1] },
      { c: [s * .065, base[1] + .08, base[2] + .005], hw: .022, hh: .016, right: X, up: [0, 0, 1] },
    ], { sides: 4, color: (t) => coat(.92, t > .5 ? .5 : 0), caps: [false, true], capTip: [null, [s * .07, base[1] + .14, base[2] + .015]] });
  }

  // Legs: slim, a knee in front and a hock behind (the gaskin slopes back to it), dark lower legs,
  // round hooves. Each leg is one loft, one skin over the knee or hock: the rings above the joint
  // belong to the upper leg, the joint ring and the rings below to the lower leg (ringParts), so the
  // band above the joint stretches when the rig bends it and no open ring ever shows the snow. The
  // fade ring 18 cm above the joint keeps the band long enough that the inside of a bend never
  // folds through it. The dark of the lower leg (mask 1) fades into the coat between the joint ring
  // and the fade ring. The hock ring is deeper at the back (its point).
  const FADE = .18;
  const { cannon, fetlock } = summer ? HORSE_SUMMER_LEG : { cannon: 1, fetlock: 1 };
  const leg = (rings, upperPart, lowerPart) => b.loft(rings.map(r => r.s), {
    sides: 7, caps: [false, false], ringParts: rings.map(r => (r.low ? lowerPart : upperPart)),
    color: t => { const r = rings[Math.round(t * (rings.length - 1))]; return coat(r.shade, r.mask); },
  });
  // Hoof: closed at the top (a lid at the coronet, the lower leg's open end inside it), so the
  // culled back faces never show the snow through a gap between leg and hoof.
  const hoof = (x, z) => b.loft([sec(x, .085, z, .07, .072), sec(x, 0, z, .095, .088)], { sides: 6, color: () => C.hoof, caps: [true, true] });
  for (const [up, low, s] of [[PART.legFLu, PART.legFLl, -1], [PART.legFRu, PART.legFRl, 1]]) {
    const x = s * FRONT.x, z = FRONT.z;
    const upperPart = { part: up, pivot: [x, FRONT.top, z], pivot2: [x, FRONT.top, z] };
    const lowerPart = { part: low, pivot: [x, FRONT.joint, z], pivot2: [x, FRONT.top, z] };
    leg([
      { s: sec(x, FRONT.top, z, .11, .14), shade: .95, mask: 0 },
      { s: sec(x, FRONT.joint + FADE, z, .085, .1), shade: .95, mask: 0 },
      { s: sec(x, FRONT.joint, z, .075 * cannon, .085 * cannon), shade: .9, mask: .9, low: true },
      { s: sec(x, .1, z - .013, .085 * fetlock, .095 * fetlock), shade: .9, mask: 1, low: true },
      { s: sec(x, .06, z - .015, .08 * fetlock, .088 * fetlock), shade: .9, mask: 1, low: true },
    ], upperPart, lowerPart);
    b.setPart(low, lowerPart.pivot, lowerPart.pivot2);
    hoof(x, z - .015);
  }
  for (const [up, low, s] of [[PART.legHLu, PART.legHLl, -1], [PART.legHRu, PART.legHRl, 1]]) {
    const x = s * HIND.x, hz = HIND.hockZ;
    const upperPart = { part: up, pivot: [x, HIND.top, HIND.z], pivot2: [x, HIND.top, HIND.z] };
    const lowerPart = { part: low, pivot: [x, HIND.joint, hz], pivot2: [x, HIND.top, HIND.z] };
    // Thigh: round, the stifle and the gaskin a ring each, then the hock (its point at the back:
    // the ring's +Z half is deeper), the cannon and the pastern sloping forward into the hoof.
    leg([
      { s: sec(x, HIND.top + .04, HIND.z - .02, .13, .23), shade: .95, mask: 0 },
      { s: sec(x, .93, HIND.z + .03, .115, .18), shade: .95, mask: 0 },
      { s: sec(x, HIND.joint + FADE, hz - .045, .085, .115), shade: .95, mask: 0 },
      { s: sec(x, HIND.joint, hz + .005, .066 * cannon, .08 * cannon, { hhUp: .08 * cannon, hhDown: .1 * cannon }), shade: .9, mask: .9, low: true },
      { s: sec(x, .1, hz - .048, .085 * fetlock, .095 * fetlock), shade: .9, mask: 1, low: true },
      { s: sec(x, .06, hz - .055, .08 * fetlock, .088 * fetlock), shade: .9, mask: 1, low: true },
    ], upperPart, lowerPart);
    b.setPart(low, lowerPart.pivot, lowerPart.pivot2);
    hoof(x, hz - .055);
  }

  // Tail: from the top of the croup, a full fall of hair down to the hocks.
  const root = [0, 1.3, .74];
  b.setPart(PART.tail, root);
  b.loft([
    sec(0, 1.3, .72, .06, .06),
    sec(0, 1.24, .8, .09, .075),
    sec(0, 1.0, .85, .15, .1),
    sec(0, .7, .865, .15, .095),
    sec(0, .45, .85, .1, .07),
  ], { sides: 5, color: () => coat(1, 1), caps: [false, true], capTip: [null, [0, HORSE_MEASURE.tail * HORSE_DIMS.height, .84]] });

  return modelCoat(b.build(), { neckPivot, neckDir: dir, neckUp: up, muzzle: add(h0, hDir, .55), neck: [neckFrom, neckTo] });
}

const gauss = (v, c, w) => Math.exp(-(((v - c) / w) ** 2));
const COAT_PARTS = new Set([PART.body, PART.head, PART.jaw, PART.tail, PART.legFLu, PART.legFRu, PART.legHLu, PART.legHRu, PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl]);
const UPPER = new Set([PART.legFLu, PART.legFRu, PART.legHLu, PART.legHRu]);

// Smooth normals per part (summed over every vertex of the part at one place), the neck base bent
// to the chest's normal, and the coat shade modelled by place and normal. Real colours (hooves,
// eyes, muzzle cap) keep their colour; the mask channel is unchanged.
function modelCoat(g, { neckPivot, neckDir, neckUp, muzzle, neck: [neckFrom, neckTo] }) {
  const { position: P, normal: N, color: C, part: T, vertices } = g;
  const key = i => `${T[i]}|${Math.round(P[i * 3] * 1e3)},${Math.round(P[i * 3 + 1] * 1e3)},${Math.round(P[i * 3 + 2] * 1e3)}`;
  const sums = new Map();
  for (let i = 0; i < vertices; i++) {
    if (!COAT_PARTS.has(T[i])) continue;
    const id = key(i), s = sums.get(id) ?? [0, 0, 0];
    for (let c = 0; c < 3; c++) s[c] += N[i * 3 + c];
    sums.set(id, s);
  }
  const normal = new Float32Array(N), color = new Float32Array(C);
  for (let i = 0; i < vertices; i++) {
    const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    let n = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
    if (COAT_PARTS.has(T[i])) n = norm(sums.get(key(i)));
    const isNeck = i >= neckFrom && i < neckTo;
    if (T[i] === PART.head || isNeck) {
      // Neck base: the normal of the chest's ellipse (centre y 1.11, half width .25, half height
      // .31) near the base, blending to the neck's own over its first 40 cm.
      const along = (p[0] - neckPivot[0]) * neckDir[0] + (p[1] - neckPivot[1]) * neckDir[1] + (p[2] - neckPivot[2]) * neckDir[2];
      const chest = norm([p[0] / (.25 * .25), (p[1] - 1.11) / (.31 * .31), -.25]);
      const w = smooth(.42, .08, along);
      n = norm(n.map((v, c) => v + (chest[c] - v) * w));
    }
    normal.set(n, i * 3);
    if (C[i * 3] !== -1) continue;
    const [x, y, z] = p, side = Math.abs(n[0]);
    let shade = 1;
    if (T[i] === PART.body && !isNeck) {
      // Flank and shoulder/thigh muscle catch the light; a paler line along the lower barrel.
      shade += .1 * smooth(.35, .85, side) * gauss(y, 1.08, .16) * gauss(z, .05, .35);
      shade += .06 * smooth(.4, .8, side) * gauss(y, 1.12, .12) * (gauss(z, -.52, .12) + gauss(z, .58, .13));
      shade -= .05 * smooth(.4, .8, side) * gauss(z, -.36, .06) * gauss(y, 1.06, .16);
      shade += .07 * gauss(n[1], -.42, .16) * gauss(z, 0, .4);
      // Dark groin under the rear belly, dark elbow behind the forearm, dark underside.
      shade -= .26 * smooth(-.35, -.75, n[1]) * gauss(z, .4, .16);
      shade -= .16 * smooth(-.25, -.65, n[1]) * gauss(z, -.42, .1);
      shade -= .08 * smooth(-.6, -.95, n[1]);
      // Top line a touch darker (dorsal shading of a winter coat).
      shade -= .04 * smooth(.6, .95, n[1]);
    } else if (T[i] === PART.head || isNeck) {
      // Neck: dark throat latch and underside, lighter crest side.
      const u = n[0] * neckUp[0] + n[1] * neckUp[1] + n[2] * neckUp[2];
      shade -= .2 * smooth(-.15, -.7, u);
      shade += .04 * smooth(.3, .8, side) * smooth(-.2, .4, u);
    } else if (T[i] === PART.jaw) {
      // Head: a paler muzzle ring, a darker jowl.
      const dm = Math.hypot(x - muzzle[0], y - muzzle[1], z - muzzle[2]);
      shade += .16 * smooth(.16, .05, dm);
      shade -= .08 * smooth(-.2, -.7, n[1]) * smooth(.12, .3, dm);
    } else if (UPPER.has(T[i])) {
      // Upper legs: darker inside, the forearm and gaskin muscle a bit lighter outside.
      const inward = -Math.sign(x) * n[0];
      shade -= .12 * smooth(.2, .7, inward);
      shade += .04 * smooth(.3, .8, -inward);
    } else if (T[i] !== PART.tail) {
      shade = C[i * 3 + 1];
    }
    if (T[i] === PART.tail || C[i * 3 + 2] > .99) shade = 1;
    color[i * 3 + 1] = Math.max(.6, Math.min(1.2, shade));
  }
  return packGeometry({ ...g, normal, color });
}

