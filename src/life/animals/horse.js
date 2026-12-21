// Procedural low-poly village horse (651 triangles) for the life layer (free-roaming, no tack), drawn like the cow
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
// and 1 for the second colour (mane, forelock, tail, lower legs). Hooves, eyes and the muzzle are
// real colours in their own closed pieces, so no triangle mixes a marker with a real colour.
import { createPartBuilder, PART } from '../dog/model.js';
import { quadrupedRig } from '../rig.js';
import { hexToLinear } from '../vehicles/model.js';

// Withers height and body length (point of shoulder to buttock), metres: a sturdy village horse.
export const HORSE_DIMS = Object.freeze({ height: 1.4, length: 1.6 });
// Winter coats [body, mane / tail / lower legs] (linear): bay, chestnut, dark brown, light grey.
export const HORSE_COATS = Object.freeze([
  ['#5e3a25', '#181513'],
  ['#7d4a2a', '#5c3219'],
  ['#35261c', '#191411'],
  ['#9d9a94', '#5f5c58'],
].map(c => Object.freeze(c.map(hexToLinear))));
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

export function buildHorseGeometry() {
  const b = createPartBuilder();
  const sec = (x, y, z, hw, hh, o = {}) => ({ c: [x, y, z], hw, hh, right: X, ...o });
  // Section by top and bottom line heights (trunk).
  const band = (z, top, bottom, hw) => sec(0, (top + bottom) / 2, z, hw, (top - bottom) / 2);

  // Trunk rear -> front: buttock, croup, flank, barrel, girth, withers, shoulder, chest. High
  // withers, nearly level back, deep chest, the belly line rising to the flank.
  b.setPart(PART.body, [0, 1.1, 0]);
  b.loft([
    band(.84, 1.28, 1.04, .13),
    band(.7, 1.37, .95, .23),
    band(.42, 1.37, .9, .28),
    band(.08, 1.34, .82, .3),
    band(-.28, 1.38, .77, .29),
    band(-.5, 1.42, .8, .25),
    band(-.68, 1.33, .9, .21),
    band(-.79, 1.2, .99, .14),
  ], { sides: 10, color: (t, up) => coat(up < -.55 ? .85 : 1), capTip: [[0, 1.18, .88], [0, 1.1, -.84]] });

  // Neck (PART.head): from inside the chest up and forward at ~48 degrees to the poll; the crest
  // meets the withers. Pivot at the neck base, so lowering it keeps the base inside the chest.
  const neckPivot = [0, 1.12, -.52], dir = norm([0, .74, -.67]);
  const up = [0, -dir[2], dir[1]];
  b.setPart(PART.head, neckPivot);
  // [along the axis, half width, crest side, throat side]: deep at the base, the crest arched.
  const neck = [[0, .19, .27, .3], [.25, .17, .24, .26], [.5, .135, .2, .18], [.72, .105, .155, .13], [.86, .09, .13, .11]];
  b.loft(neck.map(([s, hw, hhUp, hhDown]) => sec(...add(neckPivot, dir, s), hw, hhUp, { hhUp, hhDown })), {
    sides: 8, color: (t, u) => coat(u < -.5 ? .9 : .97), caps: [false, false],
  });
  // Mane: a ridge along the crest from the withers to the poll.
  const crest = [[.36, .215], [.5, .2], [.72, .155], [.86, .13]].map(([s, hh]) => add(add(neckPivot, dir, s), up, hh + .015));
  crest.push(add(add(neckPivot, dir, .95), up, .1));
  b.loft(crest.map((c, i) => ({ c, hw: .032 - i * .003, hh: .055, right: X, up })), {
    sides: 3, color: () => coat(1, 1), caps: [true, true],
  });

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
  b.loft([{ c: fl0, hw: .045, hh: .02, right: X, up: hUp }, { c: fl1, hw: .03, hh: .012, right: X, up: hUp }], {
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

  // Legs: slim, a knee in front and a hock behind (the gaskin slopes back to it), dark lower legs
  // (mask 1), round hooves.
  const lower = (x, z0, rings) => b.loft(rings.map(([y, dz, hw, hh]) => sec(x, y, z0 + dz, hw, hh)), { sides: 6, color: t => coat(.9, t < .2 ? .85 : 1), caps: [false, false] });
  const hoof = (x, z) => b.loft([sec(x, .085, z, .05, .055), sec(x, 0, z, .062, .07)], { sides: 6, color: () => C.hoof, caps: [false, true] });
  for (const [up, low, s] of [[PART.legFLu, PART.legFLl, -1], [PART.legFRu, PART.legFRl, 1]]) {
    const x = s * FRONT.x, z = FRONT.z;
    b.setPart(up, [x, FRONT.top, z]);
    b.loft([sec(x, FRONT.top, z, .095, .12), sec(x, FRONT.joint + .02, z, .055, .06)], {
      sides: 6, color: t => coat(.95, t > .7 ? .5 : 0), caps: [false, false],
    });
    b.setPart(low, [x, FRONT.joint, z], [x, FRONT.top, z]);
    lower(x, z, [[FRONT.joint + .03, 0, .058, .064], [.16, .005, .052, .06], [.08, -.012, .044, .05]]);
    hoof(x, z - .015);
  }
  for (const [up, low, s] of [[PART.legHLu, PART.legHLl, -1], [PART.legHRu, PART.legHRl, 1]]) {
    const x = s * HIND.x;
    b.setPart(up, [x, HIND.top, HIND.z]);
    b.loft([sec(x, HIND.top + .04, HIND.z - .02, .11, .2), sec(x, .82, HIND.z + .08, .085, .12), sec(x, HIND.joint + .02, HIND.hockZ, .05, .075)], {
      sides: 6, color: t => coat(.95, t > .7 ? .5 : 0), caps: [false, false],
    });
    b.setPart(low, [x, HIND.joint, HIND.hockZ], [x, HIND.top, HIND.z]);
    lower(x, HIND.hockZ, [[HIND.joint + .03, .015, .05, .08], [.16, -.035, .052, .06], [.08, -.05, .044, .05]]);
    hoof(x, HIND.hockZ - .055);
  }

  // Tail: from the top of the croup, a full fall of hair down to the hocks.
  const root = [0, 1.3, .82];
  b.setPart(PART.tail, root);
  b.loft([
    sec(0, 1.3, .8, .05, .05),
    sec(0, 1.25, .9, .075, .06),
    sec(0, 1.0, .95, .1, .065),
    sec(0, .74, .965, .095, .06),
    sec(0, .55, .95, .06, .04),
  ], { sides: 5, color: () => coat(1, 1), caps: [false, true], capTip: [null, [0, .48, .94]] });

  return b.build();
}

