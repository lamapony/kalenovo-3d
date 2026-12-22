// Procedural villager in winter clothes for the life layer (one geometry for adults, children,
// grandmothers and the tipsy walker: they differ by instance scale, paints and the headwear / long
// coat parts). Pure, no three.js. Frame: facing +Z, +X is the person's left, feet on y = 0, adult
// 1.73 m to the crown, arms and legs modelled hanging straight. Three levels of detail from one
// description (LEVELS: near within about 12 m, mid to about 35 m and the phone's near, far beyond):
// lofts of the dog's part builder with smooth normals per piece (smoothPieces: cloth is soft, the
// hems, cuffs and soles are separate pieces, so their edges stay hard). Measured off winter street
// photographs as shares of the full height with headwear (about 1.77 m): shoulder line .83, padded
// jacket hem .33, long coat hem .27, width over the sleeves .37, fur hat .14 wide, boot tops .16.
// Every vertex carries `part` (PART) and `slot`: 0 keeps the vertex colour, 1 coat, 2 trousers,
// 3 headwear take the instance's paint times the vertex shade (the colour's green channel).
// Joints are constants of the rig (JOINTS), mirrored by x for the right side, so no pivot attributes.
import { createPartBuilder } from '../dog/model.js';
import { hexToLinear } from '../vehicles/model.js';

export const PART = Object.freeze({ torso: 0, head: 1, armL: 2, armR: 3, thighL: 4, shinL: 5, thighR: 6, shinR: 7, scarf: 8, cap: 9, hat: 10, skirt: 11 });
// Headwear parts by HEADWEAR flag (actors/kinds.js): scarf 1, cap 2, hat 3.
export const HEADWEAR_PART = Object.freeze({ 1: PART.scarf, 2: PART.cap, 3: PART.hat });
export const SLOT = Object.freeze({ fixed: 0, coat: 1, legs: 2, hat: 3 });
// One interleaved vertex buffer: position 3, normal 3, color 3, part 1, slot 1.
export const VERTEX_STRIDE = 11;
export const VERTEX_OFFSETS = Object.freeze({ position: [0, 3], normal: [3, 3], color: [6, 3], part: [9, 1], slot: [10, 1] });
// Joints of the left side (x > 0); the right side mirrors x.
export const JOINTS = Object.freeze({ hip: [0, .92, 0], hipJoint: [.1, .92, 0], knee: [.1, .5, 0], shoulder: [.235, 1.38, 0], neck: [0, 1.45, 0] });
export const PERSON_HEIGHT = 1.73;
// Heights the rig and the tests share: the padded jacket's hem, the long coat's hem, the boot tops,
// the waist where the grandmother's back starts to bend and the shoulder line where it is full.
export const CLOTHES = Object.freeze({ jacketHem: .575, coatHem: .47, bootTop: .29, waist: 1.0, shoulderLine: 1.46, sleeveOut: .335 });
// Triangle budgets per level (tests): near within ~12 m, mid to ~35 m (the phone's near), far.
export const LEVELS = Object.freeze({
  near: { budget: 4000, torso: 16, limb: 12, head: 14, hat: 14, boot: 12, quilt: true, face: true, rings: 2 },
  mid: { budget: 1200, torso: 9, limb: 6, head: 8, hat: 6, boot: 6, quilt: false, face: true, rings: 1 },
  far: { budget: 355, torso: 6, limb: 4, head: 5, hat: 4, boot: 4, quilt: false, face: false, rings: 0 },
});

const C = Object.fromEntries(Object.entries({
  skin: '#b08670', frost: '#c98476', lip: '#9a6a62', brow: '#5a4436', eye: '#1c1714', hair: '#3b2d24', mitten: '#34302c',
  felt: '#4a4640', feltSole: '#262422', boot: '#1f1d1b', sole: '#121110',
}).map(([k, v]) => [k, hexToLinear(v)]));
// Paint slot vertex colour: slot in red (negative marks it), shade in green.
const paint = (slot, shade = 1) => [-slot, shade, 0];
const X = [1, 0, 0], Z = [0, 0, 1];
const mixC = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t)));
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function buildPersonGeometry({ level = 'near' } = {}) {
  const L = LEVELS[level] ?? LEVELS.near;
  const b = createPartBuilder(), pieces = [];
  // A loft as its own smoothing piece (caps a second one, so hems and lids keep a hard edge).
  const piece = (sections, opts, softCaps = false) => {
    const from = b.vertexCount();
    b.loft(sections, opts);
    const sideEnd = from + (sections.length - 1) * opts.sides * 6;
    pieces.push([from, sideEnd], [sideEnd, b.vertexCount(), softCaps ? pieces.length : -1]);
  };
  // Vertical lofts: right X, up Z, so hh is the depth: hhUp the front (+Z), hhDown the back.
  const ring = (y, hw, front, back, z = 0, o = {}) => ({ c: [0, y, z], hw, hh: front, hhUp: front, hhDown: back, right: X, up: Z, ...o });
  const at = (x, y, z, hw, hh, o = {}) => ({ c: [x, y, z], hw, hh, right: X, up: Z, ...o });
  const keep = list => list.filter(r => (r.d ?? 0) <= L.rings);

  // Torso: the padded jacket (or the upper part of the long coat) from a hem with thickness over
  // the hips, a soft waist, a full chest, round padded shoulders to a raised collar; on the near
  // level quilting channels every ~12 cm (rings pinched by 1 cm, soft in the normals).
  const hem = CLOTHES.jacketHem;
  const torso = keep([
    ring(hem, .2, .145, .15, 0, { d: 1 }),
    ring(hem + .006, .228, .168, .172),
    ring(.62, .226, .166, .17, 0, { d: 1 }),
    ring(.76, .218, .16, .166),
    ring(.9, .212, .156, .162, 0, { d: 2 }),
    ring(CLOTHES.waist, .205, .152, .158),
    ring(1.1, .212, .158, .164, 0, { d: 2 }),
    ring(1.2, .228, .168, .17),
    ring(1.29, .236, .17, .168, 0, { d: 2 }),
    ring(1.36, .234, .16, .158),
    ring(1.415, .205, .14, .145, 0, { d: 1 }),
    ring(CLOTHES.shoulderLine, .15, .112, .12),
    ring(1.478, .104, .088, .098, -.005),
  ]);
  if (L.quilt) {
    // Quilting: insert pinched rings between the plain ones from the hem to the chest.
    for (const y of [.69, .83, .96, 1.06, 1.16, 1.25, 1.33]) {
      const k = torso.findIndex(r => r.c[1] > y), r0 = torso[k - 1], r1 = torso[k], t = (y - r0.c[1]) / (r1.c[1] - r0.c[1]);
      const lerp = (a, c) => a + (c - a) * t;
      torso.splice(k, 0, ring(y, lerp(r0.hw, r1.hw) - .009, lerp(r0.hhUp, r1.hhUp) - .009, lerp(r0.hhDown, r1.hhDown) - .009, 0, { quilt: 1 }));
    }
  }
  b.setPart(PART.torso, JOINTS.hip);
  piece(torso, {
    sides: L.torso, caps: [true, !L.rings],
    color: (t, up) => paint(SLOT.coat, (torso[Math.round(t * (torso.length - 1))].quilt ? .86 : 1) * (t < .05 ? .8 : 1) * (1 - .06 * Math.max(0, -up))),
  });
  // Raised collar: a band standing from the shoulders, higher at the back, closed down to the neck
  // inside by a dark funnel (no hole, no bare neck).
  // Tilted so its front edge passes under the chin (the chin stays free, the neck inside), higher at
  // the back; the top edge rounded by a rim ring 1 cm in (cloth about 1.5 cm thick).
  const collarUp = [0, -.35, .94];
  if (L.rings) piece([
    { c: [0, 1.47, -.005], hw: .108, hh: .095, hhUp: .092, hhDown: .1, right: X, up: Z },
    { c: [0, 1.535, -.012], hw: .1, hh: .09, hhUp: .084, hhDown: .096, right: X, up: collarUp },
    { c: [0, 1.555, -.016], hw: .104, hh: .094, hhUp: .088, hhDown: .1, right: X, up: collarUp },
    { c: [0, 1.551, -.016], hw: .094, hh: .084, hhUp: .078, hhDown: .09, right: X, up: collarUp },
  ], { sides: L.torso, caps: [false, true], capTip: [null, [0, 1.47, -.01]], capColor: [null, paint(SLOT.coat, .45)], color: t => paint(SLOT.coat, t > .9 ? .92 : .97) });

  // Head: neck, chin, mouth, cheeks, eye line with sockets, brow, forehead, crown. The face is
  // vertex shading (frost on the cheeks and the nose tip, a darker mouth, eye sockets and brows),
  // a nose of its own and dark eyes set in the sockets; ears at the sides under the headwear.
  b.setPart(PART.head, JOINTS.neck);
  const head = keep([
    ring(1.45, .05, .05, .052, .0),
    ring(1.5, .056, .06, .058, .005, { d: 1 }),
    ring(1.53, .064, .086, .066, .004),
    ring(1.565, .074, .096, .08, .002, { d: 2 }),
    ring(1.6, .081, .1, .092),
    ring(1.637, .084, .09, .1, 0, { socket: 1, d: 1 }),
    ring(1.665, .085, .101, .103, -.002),
    ring(1.7, .079, .092, .098, -.004, { d: 2 }),
    ring(1.722, .062, .068, .08, -.006),
  ]);
  const faceColor = (y, front, side) => {
    // front: 1 on the face's middle line, side: -1..1 across.
    if (front < .2) return y > 1.6 ? C.hair : C.skin;
    const across = Math.abs(side);
    let c = C.skin;
    c = mixC(c, C.frost, .55 * smooth(.25, .55, across) * smooth(.9, .55, across) * Math.exp(-(((y - 1.592) / .025) ** 2)));
    c = mixC(c, C.lip, .6 * smooth(.35, .05, across) * Math.exp(-(((y - 1.556) / .012) ** 2)));
    c = mixC(c, C.brow, .55 * smooth(.15, .3, across) * smooth(.85, .5, across) * Math.exp(-(((y - 1.664) / .01) ** 2)));
    if (y > 1.69 && front < .6) c = C.hair;
    return c;
  };
  piece(head, {
    sides: L.head, caps: [false, true], capTip: [null, [0, PERSON_HEIGHT, -.012]], capColor: [null, C.hair],
    color: (t, up, side) => {
      const r = head[Math.round(t * (head.length - 1))];
      let c = faceColor(r.c[1], up, side);
      // Eye sockets: a soft shadow round the eyes.
      if (r.socket && up > .5 && Math.abs(side) > .2 && Math.abs(side) < .7) c = c.map(v => v * .72);
      return c;
    },
  }, true);
  if (L.face) {
    // Nose: a short wedge from between the eyes to a rounded tip with a touch of frost.
    piece([
      at(0, 1.64, .087, .011, .008),
      at(0, 1.605, .107, .016, .012),
      at(0, 1.589, .104, .017, .01),
    ], { sides: Math.max(4, L.head - 6), caps: [true, true], capTip: [null, [0, 1.582, .097]], color: t => mixC(C.skin, C.frost, .45 * t) }, true);
    // Eyes: small dark lenses a few millimetres proud of the sockets.
    for (const s of [1, -1]) {
      const x = s * .033, z = .092;
      piece([at(x, 1.637, z - .004, .011, .0035, { up: [0, 1, 0], right: X }), at(x, 1.637, z + .0012, .009, .0025, { up: [0, 1, 0], right: X })],
        { sides: 6, caps: [false, true], color: () => C.eye });
    }
    // Ears: flat ovals at the sides of the head under the hat.
    for (const s of [1, -1]) {
      piece([at(s * .08, 1.615, -.01, .012, .028, { right: [s, 0, 0], up: [0, 1, 0] }), at(s * .093, 1.615, -.012, .008, .024, { right: [s, 0, 0], up: [0, 1, 0] })].map(r => ({ ...r, c: r.c })),
        { sides: 6, caps: [false, true], color: () => mixC(C.skin, C.frost, .35) }, true);
    }
  }

  // Arms: thick sleeves from the round shoulder over a soft elbow (the fold bulges at the back) to a
  // cuff with thickness, then a mitten with a thumb.
  for (const [part, s] of [[PART.armL, 1], [PART.armR, -1]]) {
    const [sx, sy] = JOINTS.shoulder;
    b.setPart(part, [s * sx, sy, 0]);
    // The sleeve grows out of the padded shoulder (its first rings inside the torso, so the top
    // is one falling line from the collar, no cut end), narrows by about a quarter to the wrist and
    // bends 15 degrees forward at the elbow (FORE: z per metre below it). With a cuff (near, mid)
    // it ends above it and the cuff, narrower, gathers in under its end.
    const FORE = .27, fz = y => .008 + (1.1 - y) * FORE, end = L.rings ? .9 : .86;
    // Measured off a woman in a black coat seen from behind (LOOK-FIXES 1a): the width over both
    // sleeves grows from the shoulder (.24 to .27 of the full height) over the upper arm (.29 to
    // .31) and the elbow (.33 to .36) to the cuff (.36 to .38): slim at the shoulder, thickest
    // between elbow and forearm, the arm hanging a little away from the body.
    const sleeve = keep([
      at(s * .16, 1.45, 0, .06, .062, { d: 1 }),
      at(s * .2, 1.4, 0, .066, .08),
      at(s * .21, 1.3, 0, .064, .084, { d: 2 }),
      at(s * .228, 1.2, .002, .068, .086, { d: 2 }),
      at(s * .242, 1.09, .008, .072, .088, { hhDown: .094 }),
      at(s * .254, .98, fz(.98), .075, .08, { d: 2 }),
      at(s * .262, end, fz(end), .07, .074),
      at(s * .262, end - .005, fz(end), .052, .056, { d: 1 }),
    ]);
    if (L.quilt) {
      // The jacket's quilting runs on across the sleeve at the same heights.
      for (const y of [1.33, 1.25, 1.16, 1.06, .96]) {
        const k = sleeve.findIndex(r => r.c[1] < y), r0 = sleeve[k - 1], r1 = sleeve[k], t = (r0.c[1] - y) / (r0.c[1] - r1.c[1]);
        const lerp = (a, c) => a + (c - a) * t;
        sleeve.splice(k, 0, at(lerp(r0.c[0], r1.c[0]), y, lerp(r0.c[2], r1.c[2]), lerp(r0.hw, r1.hw) - .006, lerp(r0.hh, r1.hh) - .006, { quilt: 1, hhDown: lerp(r0.hhDown ?? r0.hh, r1.hhDown ?? r1.hh) - .006 }));
      }
    }
    piece(sleeve, { sides: L.limb, caps: [false, true], capColor: [null, L.rings ? null : C.mitten], color: (t, up) => paint(SLOT.coat, (t > .95 ? .7 : (1 - .08 * t) * (sleeve[Math.round(t * (sleeve.length - 1))].quilt ? .86 : 1)) * (1 - .05 * Math.max(0, up))) });
    // Cuff band (hard edges) and mitten.
    if (L.rings) piece([at(s * .265, .897, fz(.897), .06, .064), at(s * .265, .855, fz(.855), .057, .061)], { sides: L.limb, caps: [false, false], color: () => paint(SLOT.coat, .88) });
    if (L.rings) piece([
      at(s * .265, .87, fz(.87), .045, .05),
      at(s * .266, .8, fz(.8) + .004, .05, .056),
      at(s * .265, .74, fz(.74) + .005, .044, .05),
    ], { sides: Math.max(4, L.limb - 2), caps: [false, true], capTip: [null, [s * .265, .71, fz(.71) + .005]], color: () => C.mitten }, true);
    if (L.face) piece([at(s * .244, .82, fz(.82) + .039, .016, .018, { right: [0, 1, 0], up: [s, 0, 0] }), at(s * .237, .77, fz(.77) + .047, .015, .016, { right: [0, 1, 0], up: [s, 0, 0] })].map(r => ({ ...r, right: X, up: Z })),
      { sides: 4, caps: [false, true], color: () => C.mitten }, true);
  }

  // Legs: trousers as one loft over the knee (the thigh rings on the thigh, the knee ring and below
  // on the shin: ringParts, so a bent knee stretches the cloth, no gap), tucked into felt boots
  // (on the shin: they move with it, so no daylight between boot and leg in any phase). A boot is a
  // shaft with a turned lip, an ankle and a foot with a rounded toe on a sole of its own.
  for (const [thigh, shin, s] of [[PART.thighL, PART.shinL, 1], [PART.thighR, PART.shinR, -1]]) {
    const x = s * .1;
    const thighP = { part: thigh, pivot: [x, .92, 0], pivot2: [x, .92, 0] }, shinP = { part: shin, pivot: [x, .5, 0], pivot2: [x, .5, 0] };
    b.setPart(thigh, thighP.pivot);
    const legRings = keep([
      { r: at(x, .93, 0, .094, .105), p: thighP },
      { r: at(x, .75, .004, .094, .098), p: thighP, d: 2 },
      { r: at(x, .62, .008, .085, .088), p: thighP, d: 1 },
      { r: at(x, .5, .014, .08, .086, { hhUp: .092 }), p: shinP },
      { r: at(x, .4, .008, .074, .078), p: shinP, d: 2 },
      { r: at(x, .24, 0, .068, .072), p: shinP },
    ].map(o => ({ ...o, detail: o.detail })));
    piece(legRings.map(o => o.r), { sides: L.limb, caps: [false, false], ringParts: legRings.map(o => o.p), color: t => paint(SLOT.legs, 1 - .1 * t) });
    b.setPart(shin, shinP.pivot);
    // Boot shaft: lip (thickness) at the top, down to the ankle (on the far level a little wider,
    // so its four flat sides never lie on the trousers').
    const top = CLOTHES.bootTop, wide = L.rings ? 0 : .012;
    piece(keep([
      at(x, top - .012, .004, .066, .07, { d: 1 }),
      at(x, top, .004, .076 + wide, .08 + wide),
      at(x, top - .03, .004, .077, .081, { d: 1 }),
      at(x, .16, .006, .068, .073, { d: 2 }),
      at(x, .085, .01, .061 + wide, .067 + wide),
    ]), { sides: L.boot, caps: [L.rings > 0, false], color: (t, up) => C.felt.map(v => v * (t < .2 ? .85 : 1) * (1 - .1 * Math.max(0, -up))) });
    // Foot: heel to a round toe, lying along +Z; its bottom a hand's breadth of sole.
    const foot = keep([
      { c: [x, .075, -.065], hw: .058, hh: .062, right: X, up: [0, 1, 0], d: 1 },
      { c: [x, .07, -.02], hw: .064, hh: .07, right: X, up: [0, 1, 0] },
      { c: [x, .062, .05], hw: .062, hh: .058, right: X, up: [0, 1, 0], d: 1 },
      { c: [x, .054, .11], hw: .054, hh: .044, right: X, up: [0, 1, 0] },
    ]);
    piece(foot, { sides: L.boot, caps: [true, true], capTip: [[x, .08, -.09], [x, .05, .152]], color: (t, up) => (up < -.75 ? C.feltSole : C.felt) });
    // Sole: one solid with the boot, at most 5 mm proud of it, 2.4 cm thick, heel and toe rounded
    // in plan, the toe bent up a little.
    if (L.rings) piece(keep([
      { c: [x, .012, -.08], hw: .04, hh: .011, right: X, up: [0, 1, 0], d: 2 },
      { c: [x, .012, -.06], hw: .056, hh: .012, right: X, up: [0, 1, 0] },
      { c: [x, .012, .05], hw: .064, hh: .012, right: X, up: [0, 1, 0] },
      { c: [x, .016, .12], hw: .048, hh: .011, right: X, up: [0, 1, 0] },
      { c: [x, .022, .145], hw: .03, hh: .009, right: X, up: [0, 1, 0], d: 2 },
    ]), { sides: Math.max(4, L.boot - 4), caps: [true, true], capTip: [[x, .012, -.091], [x, .026, .155]], color: () => C.sole });
  }

  // Headscarf: a large hood of soft cloth over the crown, the sides and the back, under the chin;
  // the face stays open in front (the hood's front sits behind the cheeks).
  b.setPart(PART.scarf, JOINTS.neck);
  piece(keep([
    ring(1.49, .1, .075, .125, -.02, { d: 1 }),
    ring(1.55, .118, .07, .14, -.025),
    ring(1.62, .132, .088, .142, -.022),
    ring(1.69, .124, .1, .135, -.02, { d: 2 }),
    ring(1.745, .095, .078, .108, -.022),
  ]), { sides: L.hat, caps: [false, true], capTip: [null, [0, 1.785, -.03]], color: (t, up) => paint(SLOT.hat, (t < .1 ? .82 : .92 + .08 * t) * (up > .6 && t < .5 ? .8 : 1)) }, true);
  // The face opening's own rounded rim (near): a soft band of cloth about 1.5 cm thick round the
  // face, standing about 2.2 cm in front of the cheeks, over the hairline, the temples and the sides
  // of the cheeks down under the chin, sloping back into the hood, so the hood's cut through the
  // face never shows (LOOK-FIXES 1b).
  if (L.rings > 1) {
    const HEAD = [[1.45, .05, .05, 0], [1.5, .056, .06, .005], [1.53, .064, .086, .004], [1.565, .074, .096, .002], [1.6, .081, .1, 0],
      [1.637, .084, .09, 0], [1.665, .085, .101, -.002], [1.7, .079, .092, -.004], [1.722, .062, .068, -.006]];
    const front = (x, y) => {
      const k = Math.max(1, Math.min(HEAD.length - 1, HEAD.findIndex(r => r[0] >= y))), a = HEAD[k - 1], c = HEAD[k];
      const t = Math.max(0, Math.min(1, (y - a[0]) / (c[0] - a[0]))), l = (i) => a[i] + (c[i] - a[i]) * t;
      return l(3) + l(2) * Math.sqrt(Math.max(0, 1 - (x / l(1)) ** 2));
    };
    const N = 18, rim = [], back = .866, out = .5;
    for (let i = 0; i <= N; i++) {
      const th = (i % N) / N * Math.PI * 2, cx = Math.cos(th), sy = Math.sin(th);
      const x = .066 * cx, y = 1.6025 + .0975 * sy, z = front(x, y) + .022;
      const rad = [cx, sy, 0], right = [cx * out, sy * out, -back], hw = .026;
      rim.push({ c: [x + right[0] * (hw - .006), y + right[1] * (hw - .006), z + right[2] * (hw - .006)], hw, hh: .0075, right, up: [cx * back, sy * back, out], rad });
    }
    piece(rim, { sides: 6, caps: [false, false], color: (t, up) => paint(SLOT.hat, .9 + .08 * Math.max(0, up)) }, true);
  }
  // Scarf knot under the chin.
  if (L.rings > 1) piece([at(0, 1.5, .065, .035, .025), at(0, 1.45, .075, .028, .02)], { sides: 5, caps: [true, true], color: () => paint(SLOT.hat, .8) }, true);

  // Fur hat with ear flaps: sits low on the forehead and lower at the back (tilted band), thick fur
  // band, a crown, flaps down over the ears.
  b.setPart(PART.cap, JOINTS.neck);
  const tilt = [0, .29, .957];
  piece(keep([
    { c: [0, 1.633, -.012], hw: .112, hh: .118, right: X, up: tilt, d: 1 },
    { c: [0, 1.638, -.012], hw: .127, hh: .132, right: X, up: tilt },
    { c: [0, 1.7, -.012], hw: .128, hh: .133, right: X, up: tilt, d: 2 },
    { c: [0, 1.735, -.012], hw: .12, hh: .126, right: X, up: tilt },
    { c: [0, 1.75, -.012], hw: .104, hh: .11, right: X, up: tilt, d: 1 },
    { c: [0, 1.775, -.015], hw: .09, hh: .098, right: X, up: tilt },
  ]), { sides: L.hat, caps: [true, true], capTip: [null, [0, 1.79, -.018]], color: t => paint(SLOT.hat, t < .2 ? .72 : t < .7 ? .9 : 1) }, true);
  for (const s of L.rings ? [1, -1] : []) {
    piece([
      at(s * .112, 1.65, -.01, .022, .06, { right: [1, 0, 0], up: Z }),
      at(s * .108, 1.57, -.005, .02, .054, { right: [1, 0, 0], up: Z }),
      at(s * .1, 1.54, 0, .017, .045, { right: [1, 0, 0], up: Z }),
    ], { sides: Math.max(4, L.hat - 4), caps: [false, true], color: () => paint(SLOT.hat, .82) }, true);
  }

  // Knit hat: a dome pulled down low over the forehead and the ears, a turned-up cuff.
  b.setPart(PART.hat, JOINTS.neck);
  piece(keep([
    { c: [0, 1.628, -.012], hw: .104, hh: .112, right: X, up: tilt, d: 1 },
    { c: [0, 1.632, -.012], hw: .117, hh: .125, right: X, up: tilt },
    { c: [0, 1.672, -.012], hw: .118, hh: .126, right: X, up: tilt, d: 1 },
    { c: [0, 1.678, -.012], hw: .108, hh: .117, right: X, up: tilt },
    { c: [0, 1.735, -.015], hw: .1, hh: .109, right: X, up: tilt, d: 2 },
    { c: [0, 1.775, -.02], hw: .072, hh: .082, right: X, up: tilt },
  ]), { sides: L.hat, caps: [true, true], capTip: [null, [0, 1.8, -.025]], color: t => paint(SLOT.hat, t < .5 ? .86 : 1) }, true);

  // Long coat skirt: from inside the jacket at the waist, falling with a little flare to a hem with
  // thickness at mid shin (the boot tops stay under it).
  b.setPart(PART.skirt, JOINTS.hip);
  const ch = CLOTHES.coatHem;
  piece(keep([
    ring(1.04, .216, .162, .168),
    ring(.8, .238, .18, .19, 0, { d: 2 }),
    ring(.62, .258, .198, .21, 0, { d: 1 }),
    ring(ch + .006, .272, .208, .222),
    ring(ch, .25, .186, .2, 0, { d: 1 }),
  ]), { sides: L.torso, caps: [false, true], color: (t, up) => paint(SLOT.coat, (t > .9 ? .78 : 1 - .1 * t) * (1 - .05 * Math.max(0, -up))) });

  const g = smoothPieces(b.build(), pieces);
  return packPerson(g);
}

// Smooth normals within each piece (summed over the vertices of the piece at one place); a piece
// id of -1 keeps flat normals (lids, hems).
export function smoothPieces(g, pieces) {
  const { position: P, normal: N, vertices } = g, id = new Int32Array(vertices).fill(-1);
  pieces.forEach(([from, to, group], k) => { for (let i = from; i < to; i++) id[i] = group === undefined ? k : group; });
  const key = i => `${id[i]}|${Math.round(P[i * 3] * 2e3)},${Math.round(P[i * 3 + 1] * 2e3)},${Math.round(P[i * 3 + 2] * 2e3)}`;
  const sums = new Map();
  for (let i = 0; i < vertices; i++) {
    if (id[i] < 0) continue;
    const k = key(i), s = sums.get(k) ?? [0, 0, 0];
    for (let c = 0; c < 3; c++) s[c] += N[i * 3 + c];
    sums.set(k, s);
  }
  const normal = new Float32Array(N);
  for (let i = 0; i < vertices; i++) {
    if (id[i] < 0) continue;
    const s = sums.get(key(i)), l = Math.hypot(...s) || 1;
    normal.set(s.map(v => v / l), i * 3);
  }
  return { ...g, normal };
}

// Builder output -> interleaved VERTEX_OFFSETS layout; paint-marked colours become slot + shade.
function packPerson(g) {
  const n = g.vertices, interleaved = new Float32Array(n * VERTEX_STRIDE), slot = new Float32Array(n), color = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = g.color[i * 3], gr = g.color[i * 3 + 1], bl = g.color[i * 3 + 2];
    if (r < 0) { slot[i] = -r; color.set([gr, gr, gr], i * 3); } else color.set([r, gr, bl], i * 3);
    const o = i * VERTEX_STRIDE;
    interleaved.set(g.position.subarray(i * 3, i * 3 + 3), o);
    interleaved.set(g.normal.subarray(i * 3, i * 3 + 3), o + 3);
    interleaved.set(color.subarray(i * 3, i * 3 + 3), o + 6);
    interleaved[o + 9] = g.part[i]; interleaved[o + 10] = slot[i];
  }
  return { interleaved, vertices: n, triangles: n / 3, position: g.position, normal: g.normal, part: g.part, slot, color };
}
