// Procedural village cow for the life layer, drawn with the dog's quadruped rig (dog/rigNode.js):
// the same parts (body, head, jaw, ears, two-segment legs, tail), joint pivots and vertex layout, so
// walk, grazing (head down: the rig's sniff), chewing (jaw) and the tail swish come from one gait
// code. Pure, no three.js. Frame: facing -Z, +X right, ground y = 0, legs straight down.
// Three levels of detail from one description (COW_LEVELS). Measured off side photographs as
// shares of the withers height (COW_MEASURE): body from the point of the shoulder to the pin bones
// 1.14, chest depth .53, head .34, udder .39 above the ground, cannon .065, thigh at the stifle
// .30, the tail's switch down to .11. Hip bones, a hollow flank, a full belly; a real head with a
// broad pale muzzle, nostrils, eyes on the sides, ears standing out sideways and horns (shown per
// animal: the instance's horn flag, mesh.js); knees and hocks as one skin (ringParts), split
// hooves; a soft udder; a tail with a long switch. Coat vertices carry a paint marker instead of a
// colour (red -1, green the shade); the coat itself (colours, sharp patches, a white belly) is drawn
// by the shader from the rest position (mesh.js), so the patches keep a sharp ragged edge at any
// distance. Real colours (muzzle, nostrils, eyes, horns, hooves, udder) are pieces of their own,
// so no triangle mixes a marker with a real colour. Horn vertices carry their base in pivot2 (the
// head part has no parent joint), so the rig can fold them into the skull for a hornless cow.
import { createPartBuilder, PART, packGeometry } from '../dog/model.js';
import { quadrupedRig } from '../rig.js';
import { hexToLinear } from '../vehicles/model.js';
import { smoothPieces } from '../people/model.js';

export const COW_DIMS = Object.freeze({ height: 1.32, length: 1.55 });
export const COW_MEASURE = Object.freeze({ body: 1.14, chest: .53, head: .34, udder: .39, cannon: .065, thigh: .3, switch: .11 });
// Coats [base, second colour, patches 0..1, white belly and blaze 0..1] (linear): black and white,
// red and white, plain red, brown, black with a white belly and blaze, pale fawn.
export const COW_COATS = Object.freeze([
  ['#d9d3c9', '#1b1a19', .55, 0],
  ['#e2dacd', '#7d4f33', .6, 0],
  ['#7d4f33', '#7d4f33', 0, 0],
  ['#5b3b25', '#5b3b25', 0, 0],
  ['#1d1b1a', '#e0d8cc', 0, 1],
  ['#b88d68', '#b88d68', 0, 0],
].map(([a, b, p, w]) => Object.freeze([hexToLinear(a), hexToLinear(b), p, w])));
// Head down to the grass at sniff 2 (the rig pitches the head by -0.7 x sniff).
export const COW_GRAZE = 2;
export const COW_LEVELS = Object.freeze({
  near: { budget: 4500, trunk: 24, leg: 12, head: 14, small: 8, rings: 2 },
  mid: { budget: 1200, trunk: 10, leg: 6, head: 7, small: 5, rings: 1 },
  far: { budget: 356, trunk: 6, leg: 4, head: 5, small: 3, rings: 0 },
});

// The cow's rig: the dog's gait scaled to a slow, short-stepping walk.
export function cowRig() {
  const rig = quadrupedRig({
    height: COW_DIMS.height, length: COW_DIMS.length,
    amps: { walk: { upper: .2, lowerFront: .4, lowerHind: .25, bob: .012, pitch: 0, flex: 0 }, trot: { upper: .3, lowerFront: .6, lowerHind: .35, bob: .02, pitch: .01, flex: 0 } },
  });
  rig.stand = { hindUpper: -.08, hindLower: .12 };
  return rig;
}

const C = Object.fromEntries(Object.entries({
  hoof: '#2a2622', muzzle: '#9c8a80', nostril: '#2e2624', horn: '#9e9385', hornTip: '#756e64', udder: '#b8928a', eye: '#141312',
}).map(([k, v]) => [k, hexToLinear(v)]));
const coat = (shade = 1) => [-1, shade, 0];
const X = [1, 0, 0];

// Kept for the old callers: the patch mask is drawn by the shader now (mesh.js cowCoat).
export function patchMask(x, y, z) {
  const v = Math.sin(x * 6.1 + z * 3.7) + Math.sin(z * 5.3 - y * 4.1 + 1.3) + Math.sin(y * 7.7 + x * 2.9 + 2.1);
  return v > .15 ? 1 : 0;
}

export function buildCowGeometry({ level = 'near' } = {}) {
  const L = COW_LEVELS[level] ?? COW_LEVELS.near;
  const b = createPartBuilder(), pieces = [];
  const piece = (sections, opts, softCaps = true) => {
    const from = b.vertexCount();
    b.loft(sections, opts);
    const sideEnd = from + (sections.length - 1) * opts.sides * 6;
    pieces.push([from, sideEnd], [sideEnd, b.vertexCount(), softCaps ? pieces.length : -1]);
  };
  const keep = list => list.filter(r => (r.d ?? 0) <= L.rings);
  const sec = (x, y, z, hw, hh, o = {}) => ({ c: [x, y, z], hw, hh, right: X, ...o });
  const band = (z, top, bottom, hw, o = {}) => sec(0, (top + bottom) / 2, z, hw, (top - bottom) / 2, o);

  // Trunk rear -> front: pin bones, hook bones (wide at the top), the hollow flank, a full belly,
  // the girth, withers, the point of the shoulder and the brisket.
  b.setPart(PART.body, [0, 1, 0]);
  piece(keep([
    band(.77, 1.27, 1.0, .1),
    band(.72, 1.31, .9, .2, { pear: -.1 }),
    band(.6, 1.34, .78, .27, { pear: -.15, d: 1 }),
    band(.46, 1.32, .68, .28, { pear: .06 }),
    band(.3, 1.3, .62, .32, { pear: .14, d: 2 }),
    band(.1, 1.29, .6, .34, { pear: .12 }),
    band(-.12, 1.29, .6, .34, { pear: .08, d: 2 }),
    band(-.32, 1.31, .62, .3),
    band(-.5, 1.33, .67, .26, { d: 1 }),
    band(-.62, 1.26, .73, .22),
    band(-.7, 1.12, .8, .14, { d: 1 }),
  ]), { sides: L.trunk, caps: [true, true], capTip: [[0, 1.13, .8], [0, .97, -.73]], color: (t, up) => coat(up < -.6 ? .86 : up > .7 ? .95 : 1) });
  // Udder: a soft bag between the hind legs, its underside .39 x the withers height above ground.
  const udderY = COW_MEASURE.udder * COW_DIMS.height;
  piece(keep([
    sec(0, .72, .44, .13, .15, { d: 0 }),
    sec(0, .6, .45, .15, .17, { d: 1 }),
    sec(0, udderY + .03, .46, .12, .14),
  ]), { sides: L.small + 2, caps: [false, true], capTip: [null, [0, udderY, .46]], up: [0, 0, 1], color: () => C.udder });
  if (L.rings) for (const [x, z] of [[.06, .38], [-.06, .38], [.06, .52], [-.06, .52]]) {
    piece([sec(x, udderY + .02, z, .014, .014), sec(x, udderY - .035, z, .011, .011)], { sides: 4, caps: [false, true], color: () => C.udder });
  }

  // Neck (the head part, pivot at the shoulder point, so grazing reaches the ground) and the head:
  // a long face from the poll down to a broad muzzle, the head .34 x the withers height.
  const neck = [0, .98, -.55];
  b.setPart(PART.head, neck);
  piece(keep([
    // Deep, with the dewlap hanging from the throat to the brisket (hhDown: below the neck's line).
    sec(0, 1.08, -.5, .2, .24, { hhDown: .33 }),
    sec(0, 1.1, -.7, .17, .21, { hhDown: .29, d: 1 }),
    sec(0, 1.14, -.86, .14, .17, { hhDown: .22 }),
    sec(0, 1.17, -.96, .12, .13, { hhDown: .15 }),
  ]), { sides: L.head, caps: [false, false], color: (t, up) => coat(up < -.5 ? .9 : 1) });
  // Head along its own axis: poll (forehead) to the muzzle, down and forward.
  const poll = [0, 1.2, -.95], hDir = norm3([0, -.62, -.78]), hUp = [0, .78, -.62];
  const along = (s, u = 0) => [poll[0] + hDir[0] * s + hUp[0] * u, poll[1] + hDir[1] * s + hUp[1] * u, poll[2] + hDir[2] * s + hUp[2] * u];
  const headLen = COW_MEASURE.head * COW_DIMS.height;
  const hs = (s, hw, hhUp, hhDown, o = {}) => ({ c: along(s), hw, hh: hhUp, hhUp, hhDown, right: X, up: hUp, ...o });
  piece(keep([
    hs(-.03, .1, .09, .1),
    hs(.04, .115, .085, .12),
    hs(.14, .105, .07, .11, { d: 2 }),
    hs(.24, .085, .06, .09),
    hs(.32, .08, .055, .075, { d: 1 }),
  ]), { sides: L.head, caps: [true, false], capTip: [along(-.07, .02), null], color: (t, up) => coat(up < -.5 ? .9 : 1) });
  // Muzzle: broad and pale with dark nostrils.
  piece(keep([
    hs(.32, .08, .055, .075),
    hs(.38, .09, .058, .072, { d: 1 }),
    hs(headLen - .02, .085, .05, .06),
  ]), { sides: L.head, caps: [false, true], capTip: [null, along(headLen, -.005)], color: () => C.muzzle });
  if (L.rings) for (const s of [1, -1]) {
    const n = along(headLen - .005, .015);
    piece([sec(s * .038, n[1], n[2] + .012, .015, .012, { up: hUp }), sec(s * .04, n[1] + hDir[1] * .012, n[2] + hDir[2] * .012, .012, .009, { up: hUp })], { sides: 5, caps: [false, true], color: () => C.nostril });
  }
  // Eyes on the sides of the head.
  for (const s of L.rings ? [1, -1] : []) {
    const e = along(.07, .035);
    piece([
      { c: [s * .1, e[1], e[2]], hw: .018, hh: .014, right: [0, 0, 1], up: [0, 1, 0] },
      { c: [s * .116, e[1], e[2]], hw: .013, hh: .01, right: [0, 0, 1], up: [0, 1, 0] },
    ], { sides: L.small, caps: [false, true], color: () => C.eye });
  }
  // Horns: from the sides of the skull above the ears, out sideways and turning up; .9..1.0 of the
  // forehead's width along the curve, a base .22 of it thick, grey-cream darker at the tip.
  const forehead = .23, base = forehead * .22 / 2;
  const hornLen = forehead * .95;
  for (const s of L.rings ? [1, -1] : []) {
    const root = along(-.02, .05);
    const r0 = [s * .085, root[1], root[2]];
    const pts = [[0, 0, 0], [.35, .02, -.01], [.65, .12, -.03], [.85, .3, -.04], [1, .5, -.03]].map(([o, u, f]) => [r0[0] + s * o * hornLen * .82, r0[1] + u * hornLen * .9, r0[2] + f * hornLen]);
    const radii = [base, base * .85, base * .62, base * .4, base * .2];
    const hornRings = pts.map((c, i) => ({ c, hw: radii[i], hh: radii[i] * .9, i })).filter((r, i) => L.rings > 1 || i % 2 === 0);
    const from = b.vertexCount();
    piece(hornRings.map(({ c, hw, hh }) => ({ c, hw, hh })), {
      sides: L.small, caps: [false, true], capTip: [null, [pts[4][0] + s * .012, pts[4][1] + .02, pts[4][2]]],
      color: t => C.horn.map((v, k) => v + (C.hornTip[k] - v) * t * t),
    });
    // Mark the horn: base point in pivot2 (read by the hornless fold, mesh.js).
    hornMarks.push([from, b.vertexCount(), r0]);
  }
  // Jaw: the lower lip under the muzzle, hinged under the cheek.
  b.setPart(PART.jaw, along(.2, -.08), neck);
  piece([hs(.22, .055, .02, .03, { c: along(.22, -.07) }), hs(headLen - .04, .06, .018, .025, { c: along(headLen - .04, -.06) })], { sides: L.small, caps: [true, true], color: () => C.muzzle });
  // Ears: stand out sideways under the horns, broad and a little drooping.
  for (const [part, s] of [[PART.earL, -1], [PART.earR, 1]]) {
    const e0 = along(.02, -.0);
    const p0 = [s * .1, e0[1] - .01, e0[2] + .02];
    b.setPart(part, p0, neck);
    piece(keep([
      { c: p0, hw: .03, hh: .02, right: [0, 0, 1], up: [0, 1, 0] },
      { c: [s * .19, p0[1] - .015, p0[2] + .005], hw: .06, hh: .016, right: [0, 0, 1], up: [0, 1, 0], d: 1 },
      { c: [s * .26, p0[1] - .03, p0[2]], hw: .045, hh: .012, right: [0, 0, 1], up: [0, 1, 0] },
    ]), { sides: L.small, caps: [false, true], capTip: [null, [s * .3, p0[1] - .04, p0[2]]], color: () => coat(.92) });
  }

  // Legs: one skin over the knee or hock (ringParts), a thick thigh at the stifle (.30), cannons
  // .065 wide, a fetlock and split hooves .05 high.
  const cannon = COW_MEASURE.cannon * COW_DIMS.height / 2, thigh = COW_MEASURE.thigh * COW_DIMS.height / 2;
  const hoofH = .05 * COW_DIMS.height;
  const legs = [
    [PART.legFLu, PART.legFLl, -1, -.47, 1.0, .46],
    [PART.legFRu, PART.legFRl, 1, -.47, 1.0, .46],
    [PART.legHLu, PART.legHLl, -1, .52, 1.03, .5],
    [PART.legHRu, PART.legHRl, 1, .52, 1.03, .5],
  ];
  for (const [up, low, s, z, top, joint] of legs) {
    const x = s * .17, hind = z > 0;
    const upper = { part: up, pivot: [x, top, z], pivot2: [x, top, z] }, lower = { part: low, pivot: [x, joint, z], pivot2: [x, top, z] };
    const rings = keep([
      { s: sec(x, top, z, .12, hind ? thigh : .14), p: upper },
      { s: sec(x, hind ? .78 : .76, hind ? z + .02 : z, hind ? .1 : .085, hind ? thigh * .95 : .1), p: upper, d: 1 },
      // Hind: the gaskin slopes back to the hock, whose point stands out behind (hhDown: +Z, the
      // back); the cannon below it upright over the hoof.
      { s: sec(x, joint + .16, hind ? z + .035 : z, .07, .08), p: upper },
      { s: sec(x, joint, hind ? z + .02 : z, .058, hind ? .075 : .065, hind ? { hhUp: .06, hhDown: .1 } : {}), p: lower },
      { s: sec(x, joint - .12, z - .005, cannon + .004, cannon + .01), p: lower, d: 2 },
      { s: sec(x, hoofH + .06, z - .01, cannon, cannon + .006), p: lower },
      { s: sec(x, hoofH + .01, z - .014, cannon + .006, cannon + .014), p: lower, d: 1 },
    ]);
    piece(rings.map(r => r.s), { sides: L.leg, caps: [false, false], ringParts: rings.map(r => r.p), color: t => coat(t > .4 ? .9 : .97) });
    b.setPart(low, lower.pivot, lower.pivot2);
    // Split hoof: two claws with a cleft, lidded at the coronet.
    for (const c of L.rings ? [-1, 1] : [0]) {
      const cx = x + c * (cannon * .55), w = L.rings ? cannon * .62 : cannon * 1.15;
      piece([sec(cx, hoofH + .012, z - .02, w * .95, cannon + .006), sec(cx, 0, z - .02, w, cannon + .022)], { sides: Math.max(L.rings ? 4 : 3, L.small - 2), caps: [true, true], color: () => C.hoof });
    }
  }

  // Tail: from the tail head down past the hocks, a long switch to .11 x the withers height.
  b.setPart(PART.tail, [0, 1.24, .82]);
  const tip = COW_MEASURE.switch * COW_DIMS.height;
  piece(keep([sec(0, 1.24, .82, .035, .035), sec(0, .9, .87, .024, .024, { d: 1 }), sec(0, .58, .87, .02, .02)]), { sides: L.small, caps: [false, false], color: () => coat(.92) });
  piece(keep([sec(0, .58, .87, .02, .02), sec(0, .4, .87, .05, .045, { d: 1 }), sec(0, .24, .87, .055, .05), sec(0, tip + .02, .87, .03, .03)]), {
    sides: L.small, caps: [false, true], capTip: [null, [0, tip, .87]], color: () => coat(.75),
  });

  let g = smoothPieces(b.build(), pieces);
  const pivot2 = new Float32Array(g.pivot2);
  for (const [from, to, r0] of hornMarks.splice(0)) for (let i = from; i < to; i++) pivot2.set(r0, i * 3);
  g = { ...g, pivot2 };
  return packGeometry({ position: g.position, normal: g.normal, color: g.color, part: g.part, pivot: g.pivot, pivot2: g.pivot2 });
}
const hornMarks = [];
const norm3 = d => { const l = Math.hypot(...d); return d.map(v => v / l); };
