// Procedural low-poly villager for the life layer (one geometry for adults, children, grandmothers
// and the tipsy walker: they differ by instance scale, paints and the headwear / long coat parts).
// Pure, no three.js. Frame: facing +Z, +X is the person's left, feet on y = 0, adult 1.73 m tall,
// arms and legs modelled hanging straight. Flat shaded lofts (dog/model.js part builder) with vertex
// colours. Every vertex carries `part` (PART) and `slot`: 0 keeps the vertex colour, 1 coat, 2
// trousers, 3 headwear take the instance's paint times the vertex shade (the colour's green channel).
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

const C = Object.fromEntries(Object.entries({
  skin: '#c69d86', hair: '#3b2d24', mitten: '#34302c', boot: '#1f1d1b', felt: '#4a4640', sole: '#151413',
}).map(([k, v]) => [k, hexToLinear(v)]));
// Paint slot vertex colour: slot in red (negative marks it), shade in green.
const paint = (slot, shade = 1) => [-slot, shade, 0];
const X = [1, 0, 0];

export function buildPersonGeometry() {
  const b = createPartBuilder();
  const sec = (x, y, z, hw, hh, opts = {}) => ({ c: [x, y, z], hw, hh, right: X, ...opts });

  // Torso: padded jacket from the hem over the hips to a raised collar (8 sides).
  b.setPart(PART.torso, JOINTS.hip);
  b.loft([
    sec(0, .74, 0, .205, .155),
    sec(0, 1.0, 0, .195, .15),
    sec(0, 1.24, .005, .215, .155),
    sec(0, 1.39, 0, .2, .13),
    sec(0, 1.47, -.01, .085, .085),
  ], { sides: 8, color: t => paint(SLOT.coat, t > .9 ? .8 : t < .1 ? .85 : 1), caps: [true, false] });

  // Head: neck, jaw, cheeks, crown; hair on the crown (7 sides).
  b.setPart(PART.head, JOINTS.neck);
  // Hair on the crown and the back of the head (up: toward the face).
  const headColor = (t, up) => t > .7 || (t > .2 && up < -.3) ? C.hair : C.skin;
  b.loft([
    sec(0, 1.44, 0, .055, .055),
    sec(0, 1.53, .01, .082, .095),
    sec(0, 1.62, .005, .094, .108),
    sec(0, 1.69, -.005, .083, .1),
  ], { sides: 7, color: headColor, caps: [false, true], capTip: [null, [0, 1.735, -.01]], capColor: [null, C.hair] });

  // Arms: sleeve shoulder -> elbow -> wrist, slightly out, then a mitten.
  for (const [part, s] of [[PART.armL, 1], [PART.armR, -1]]) {
    const [sx, sy] = JOINTS.shoulder;
    b.setPart(part, [s * sx, sy, 0]);
    b.loft([
      sec(s * .225, 1.39, 0, .065, .07),
      sec(s * .25, 1.1, .01, .058, .062),
      sec(s * .255, .82, .025, .05, .052),
    ], { sides: 6, color: t => paint(SLOT.coat, 1 - .1 * t), caps: [false, true] });
    b.box([s * .255, .76, .03], [.075, .1, .085], C.mitten, 'px nx pz nz ny');
  }

  // Legs: trousers hip -> knee, knee -> ankle, felt boot.
  for (const [thigh, shin, s] of [[PART.thighL, PART.shinL, 1], [PART.thighR, PART.shinR, -1]]) {
    b.setPart(thigh, [s * .1, .92, 0]);
    b.loft([sec(s * .1, .9, 0, .095, .1), sec(s * .1, .48, .005, .078, .082)], { sides: 6, color: () => paint(SLOT.legs), caps: [false, false] });
    b.setPart(shin, [s * .1, .5, 0]);
    b.loft([sec(s * .1, .51, .005, .076, .08), sec(s * .1, .13, 0, .066, .07)], { sides: 6, color: () => paint(SLOT.legs, .9), caps: [false, false] });
    b.box([s * .1, .065, .025], [.105, .13, .21], p => (p[1] < .01 ? C.sole : C.boot), 'px nx pz nz ny');
  }

  // Headscarf: a hood over the crown, sides and back; the face stays open in front.
  b.setPart(PART.scarf, JOINTS.neck);
  b.loft([
    sec(0, 1.47, -.03, .1, .115),
    sec(0, 1.6, -.025, .112, .125),
    sec(0, 1.7, -.02, .095, .112),
  ], { sides: 6, color: t => paint(SLOT.hat, .9 + .1 * t), caps: [false, true], capTip: [null, [0, 1.765, -.02]] });

  // Fur cap with ear flaps.
  b.setPart(PART.cap, JOINTS.neck);
  b.loft([sec(0, 1.635, -.005, .118, .13), sec(0, 1.72, -.008, .11, .122)], { sides: 6, color: t => paint(SLOT.hat, .85 + .15 * t), caps: [false, true], capTip: [null, [0, 1.75, -.01]] });
  for (const s of [1, -1]) b.box([s * .11, 1.6, -.01], [.025, .11, .11], paint(SLOT.hat, .8), s > 0 ? 'px' : 'nx');

  // Knit hat: a dome.
  b.setPart(PART.hat, JOINTS.neck);
  b.loft([sec(0, 1.635, -.005, .1, .117), sec(0, 1.715, -.01, .086, .102)], { sides: 6, color: t => paint(SLOT.hat, .9 + .1 * t), caps: [false, true], capTip: [null, [0, 1.79, -.015]] });

  // Long coat skirt (grandmother): flares from the waist to mid shin.
  b.setPart(PART.skirt, JOINTS.hip);
  b.loft([sec(0, .95, 0, .2, .145), sec(0, .36, 0, .25, .2)], { sides: 8, color: t => paint(SLOT.coat, 1 - .15 * t), caps: [false, false] });

  return packPerson(b.build());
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
