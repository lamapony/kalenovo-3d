// Procedural low-poly cow for the life layer, drawn with the dog's quadruped rig (dog/rigNode.js):
// the same parts (body, head, jaw, ears, two-segment legs, tail), joint pivots and vertex layout, so
// walk, grazing (head down: the rig's sniff), chewing (jaw) and the tail swish come from one gait
// code. Pure, no three.js. Frame: facing -Z, +X right, ground y = 0, legs straight down.
// Coat vertices carry a paint marker instead of a colour: red -1, green the shade, blue the patch
// mask (0 base coat, 1 patches), so one mesh draws black-and-white, brown and red-and-white cows.
import { createPartBuilder, PART, packGeometry } from '../dog/model.js';
import { quadrupedRig } from '../rig.js';
import { hexToLinear } from '../vehicles/model.js';

export const COW_DIMS = Object.freeze({ height: 1.32, length: 1.55 });
// Coats [base, patches] (linear): black and white, brown, red and white.
export const COW_COATS = Object.freeze([['#d6d0c6', '#1b1a19'], ['#5b3b25', '#4a2e1c'], ['#8c3c22', '#e2dacd']].map(c => Object.freeze(c.map(hexToLinear))));
// Head down to the grass at sniff 2 (the rig pitches the head by -0.7 x sniff).
export const COW_GRAZE = 2;

// The cow's rig: the dog's gait scaled to a slow, short-stepping walk.
export function cowRig() {
  const rig = quadrupedRig({
    height: COW_DIMS.height, length: COW_DIMS.length,
    amps: { walk: { upper: .2, lowerFront: .4, lowerHind: .25, bob: .012, pitch: 0, flex: 0 }, trot: { upper: .3, lowerFront: .6, lowerHind: .35, bob: .02, pitch: .01, flex: 0 } },
  });
  rig.stand = { hindUpper: -.08, hindLower: .12 };
  return rig;
}

const C = Object.fromEntries(Object.entries({ hoof: '#2a2622', muzzle: '#7d625c', horn: '#d6cab0', udder: '#c29890', eye: '#141312', inner: '#a07a72' }).map(([k, v]) => [k, hexToLinear(v)]));
const coat = (shade = 1) => [-1, shade, 0];
const X = [1, 0, 0];

// Patch mask of a coat vertex: blotches from a few sines of the position (deterministic).
export function patchMask(x, y, z) {
  const v = Math.sin(x * 6.1 + z * 3.7) + Math.sin(z * 5.3 - y * 4.1 + 1.3) + Math.sin(y * 7.7 + x * 2.9 + 2.1);
  return v > .15 ? 1 : 0;
}

export function buildCowGeometry() {
  const b = createPartBuilder();
  const sec = (x, y, z, hw, hh, o = {}) => ({ c: [x, y, z], hw, hh, right: X, ...o });

  // Trunk rear -> front: pin bones, hips, barrel, chest; deep belly, flat back.
  b.setPart(PART.body, [0, 1, 0]);
  b.loft([
    sec(0, 1.1, .8, .14, .17),
    sec(0, 1.1, .62, .25, .22, { hhUp: .16, hhDown: .26 }),
    sec(0, 1.04, .25, .31, .3, { hhUp: .2, hhDown: .38 }),
    sec(0, 1.03, -.15, .32, .3, { hhUp: .21, hhDown: .38 }),
    sec(0, 1.07, -.5, .25, .3, { hhUp: .2, hhDown: .34 }),
    sec(0, 1.1, -.68, .16, .22),
  ], { sides: 8, color: (t, up) => coat(up < -.6 ? .82 : 1) });
  // Udder.
  b.box([0, .66, .45], [.22, .14, .24], C.udder, 'px nx pz nz ny');

  // Neck and head as one part (pivot at the shoulder point, so grazing reaches the ground); horns.
  const neck = [0, .98, -.55];
  b.setPart(PART.head, neck);
  b.loft([
    sec(0, 1.08, -.55, .15, .2),
    sec(0, 1.12, -.82, .12, .16),
    sec(0, 1.1, -1.0, .115, .14),
    sec(0, .97, -1.18, .1, .1),
  ], { sides: 6, color: () => coat(.95), caps: [false, true], capColor: [null, C.muzzle] });
  for (const s of [1, -1]) {
    b.box([s * .13, 1.2, -.97], [.1, .03, .03], C.horn, 'py ny pz nz');
    b.box([s * .117, 1.12, -1.04], [.012, .03, .03], C.eye, s > 0 ? 'px' : 'nx');
  }
  // Jaw: the lower muzzle, hinged under the cheek.
  b.setPart(PART.jaw, [0, .96, -1.02], neck);
  b.box([0, .92, -1.12], [.13, .05, .16], C.muzzle, 'px nx ny nz');
  // Ears.
  for (const [part, s] of [[PART.earL, -1], [PART.earR, 1]]) {
    b.setPart(part, [s * .12, 1.15, -.98], neck);
    b.box([s * .2, 1.15, -.98], [.13, .03, .08], s > 0 ? coat(.9) : coat(.9), 'py ny pz nz');
  }

  // Legs: upper (to the knee / hock) and lower with a dark hoof.
  const legs = [
    [PART.legFLu, PART.legFLl, -1, -.47, 1.0, .46],
    [PART.legFRu, PART.legFRl, 1, -.47, 1.0, .46],
    [PART.legHLu, PART.legHLl, -1, .52, 1.03, .5],
    [PART.legHRu, PART.legHRl, 1, .52, 1.03, .5],
  ];
  for (const [up, low, s, z, top, joint] of legs) {
    const x = s * .17, hind = z > 0;
    // One skin over the knee or hock: the joint ring belongs to the lower leg (ringParts), so the
    // band above it stretches when the rig bends the joint and no open ring shows the snow.
    const upper = { part: up, pivot: [x, top, z], pivot2: [x, top, z] }, lower = { part: low, pivot: [x, joint, z], pivot2: [x, top, z] };
    b.loft([sec(x, top, z, .1, hind ? .16 : .12), sec(x, joint, z, .065, .07), sec(x, .09, z - .01, .05, .055)], {
      sides: 6, color: t => coat(t > .25 ? .9 : .95), caps: [false, false], ringParts: [upper, lower, lower],
    });
    b.setPart(low, lower.pivot, lower.pivot2);
    b.box([x, .05, z - .02], [.1, .1, .13], C.hoof, 'px nx pz nz ny py');
  }

  // Tail: hangs from the root to a tuft above the hocks. The coat part and the dark tuft are two
  // lofts meeting at a split ring on the same line, so no triangle mixes a coat marker with a real
  // colour (an interpolated marker turns bright cyan on the GPU).
  b.setPart(PART.tail, [0, 1.2, .82]);
  b.loft([sec(0, 1.2, .82, .03, .03), sec(0, .8, .86, .022, .022), sec(0, .74, .86, .0266, .0266)], { sides: 4, color: () => coat(.9), caps: [false, false] });
  b.loft([sec(0, .74, .86, .0266, .0266), sec(0, .5, .86, .045, .045)], { sides: 4, color: () => C.eye, caps: [false, true] });

  const g = b.build();
  // Patch masks by position on the coat vertices.
  const col = Array.from(g.color);
  for (let i = 0; i < g.vertices; i++) if (col[i * 3] < 0) col[i * 3 + 2] = patchMask(g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]);
  return packGeometry({ position: g.position, normal: g.normal, color: col, part: g.part, pivot: g.pivot, pivot2: g.pivot2 });
}
