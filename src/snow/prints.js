// Live prints in the snow (winter), pure: a ring buffer of prints and the feeders that put them
// under the feet and wheels. Every foot prints at its touchdown in the gait phase the GPU rig draws
// with (one formula, gaitTouchdowns): the quadrupeds (player dog, village dogs, cows, horses) when
// (phase + leg offset) mod 1 passes .25, the end of its swing (rig.js legAngles), where the rig
// puts that foot (pawTouchdown); people when the phase passes .25 (left boot, model +x) and .75
// (right), the leg swung forward by the rig's thigh amplitude (people/rigNode.js). Vehicles a tyre
// segment under each wheel every .45 m. Every print takes the depth of the snow where it lands
// (surface(x, z): 1 deep beside the roads, a faint fraction on packed roads, 0 on slabs, curbs,
// bare ground: no print). No random stream of the game is read; a print's own look comes from a
// hash of its place.
import { GAIT_OFFSETS, quadrupedRig } from '../life/rig.js';
import { cowRig } from '../life/animals/model.js';
import { horseRig } from '../life/animals/horse.js';
import { JOINTS } from '../life/people/model.js';

export const PRINT = Object.freeze({ paw: 0, boot: 1, cloven: 2, hoof: 3, tyre: 4 });
// Half sizes [across, along] (m) of the hole a foot leaves in the loose first snow beside the roads
// (8 to 10 cm of it): a dog 11 x 9 cm, a boot 32 x 13, a cow 15, a horse 17 (H/refs-prints).
export const PRINT_HOLE = Object.freeze([[.045, .055], [.065, .16], [.075, .075], [.083, .088], [.095, .25]]);
// The same feet on packed snow (roads, paths): flat prints true to size (paw 7 x 6, boot 29 x 11,
// cloven 11 x 10, hoof 13 x 12, tyre 19 cm wide).
export const PRINT_FLAT = Object.freeze([[.03, .035], [.055, .145], [.05, .055], [.06, .065], [.095, .25]]);
// The quad round a print (multiples of its half size [across, along]): room for the drag marks,
// the crumbs thrown forward and the broken rim; a tyre segment only its overlap.
export const PRINT_QUAD = Object.freeze([4, 4.8]);
export const TYRE_QUAD = Object.freeze([2.9, 2.5]);
// Depth in deep snow (m): a foot breaks 5 to 8 cm into the 8 to 10 cm of loose first snow.
export const PRINT_DEPTH = Object.freeze([.055, .07, .065, .075, .05]);
// Depth (m) from which a print is a hole in loose snow, below it a flat print on packed snow
// (smoothstep between, the shader mixes the sizes the same way).
export const DEEP = Object.freeze([.022, .04]);
// A print is never drawn narrower than this many pixels; further off its contrast falls instead.
export const MIN_PIXELS = 1.5;
// Old prints (made before the visitor came) carry seed + OLD_SEED: half filled with new snow.
export const OLD_SEED = 2;
export const PRINT_STRIDE = 8; // x, y, z, yaw | kind, born, depth, seed
export const TOUCHDOWN = .25;
export const TYRE_STEP = .45;

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
// Half size [across, along] of a print of `kind` at `depth` (m): the hole in loose snow, the flat
// print on packed snow, mixed over DEEP (as the shader does).
export function printHole(kind, depth) {
  const k = smooth(DEEP[0], DEEP[1], depth), a = PRINT_FLAT[kind], b = PRINT_HOLE[kind];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}
// How much a print grows so it stays MIN_PIXELS wide: pixel = metres a pixel covers there.
export function printGrow(kind, depth, pixel) {
  return Math.max(1, MIN_PIXELS * pixel / (2 * printHole(kind, depth)[0]));
}
// Where the drawn animals stand (m, at scale 1, measured off the rest pose's soles: village dog
// dog/model.js, cow animals/model.js, horse animals/horse.js): front and hind feet along the
// heading, the feet's half spacing across.
export const ANIMAL_FEET = Object.freeze({
  dog: Object.freeze({ front: .25, hind: -.19, wide: .08 }),
  cow: Object.freeze({ front: .49, hind: -.5, wide: .17 }),
  horse: Object.freeze({ front: .475, hind: -.605, wide: .16 }),
});
// People: a boot's half spacing across (people/model.js hip joint, m at scale 1).
export const BOOT_WIDE = .1;
const WHEELS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const mix = (a, b, t) => a + (b - a) * t;

// Where a foot of the player dog lands, from the rig the dog is drawn with (rig.js legAngles at
// touchdown: (phase + offset) at .25, the swing's end, so sin = 1 and the swing term is 0): the
// leg's pivot plus its upper and lower segment swung forward by the gait's blended amplitude.
// Returns { f, r }: metres forward of the body centre and to the right (FL, FR left, right).
export function pawTouchdown(rig, leg, { amount, trot, gallop }, out = { f: 0, r: 0 }) {
  const front = leg < 2, A = rig.amps;
  const amp = mix(mix(A.walk.upper, A.trot.upper, trot), A.gallop.upper, gallop);
  const upper = amp * amount + (front ? 0 : rig.stand.hindUpper), lower = front ? 0 : rig.stand.hindLower;
  const pivot = front ? rig.shoulder : rig.hip;
  const u = front ? rig.frontUpper : rig.hindUpper, l = front ? rig.frontLower : rig.hindLower;
  out.f = -pivot.z + u * Math.sin(upper) + l * Math.sin(upper + lower);
  out.r = (leg % 2 ? 1 : -1) * pivot.x;
  return out;
}
// The gait's blended footfall offset of leg i (rig.js blendOffsets, without an array a frame).
export const legOffset = (i, { trot = 0, gallop = 0 }) => mix(mix(GAIT_OFFSETS.walk[i], GAIT_OFFSETS.trot[i], trot), GAIT_OFFSETS.gallop[i], gallop);

// Where a person's boot lands (people/rigNode.js): the leg of `side` (+1 the model's +x) touches
// down at phase .25 (+x) or .75 (-x), the end of its swing, the thigh swung forward by the rig's
// amplitude (straight leg from the hip joint). { f, r }: metres forward and toward the model's +x
// side at scale 1.
export function bootTouchdown(side, amount, run = 0, skirt = 0, out = { f: 0, r: 0 }) {
  const amp = mix(.42, .78, run) * amount * mix(1, .4, skirt);
  out.f = JOINTS.hipJoint[1] * Math.sin(amp);
  out.r = side * JOINTS.hipJoint[0];
  return out;
}
// Ring buffer of prints. add() writes over the oldest once full; nothing is allocated after start.
export function createPrintRing(capacity) {
  const array = new Float32Array(capacity * PRINT_STRIDE);
  const ring = {
    array, capacity, head: 0, count: 0, version: 0, oldest: 0, newest: 0,
    add(x, y, z, yaw, kind, born, depth, seed) {
      const o = ring.head * PRINT_STRIDE;
      array[o] = x; array[o + 1] = y; array[o + 2] = z; array[o + 3] = yaw;
      array[o + 4] = kind; array[o + 5] = born; array[o + 6] = depth; array[o + 7] = seed;
      ring.head = (ring.head + 1) % capacity;
      if (ring.count < capacity) ring.count++;
      // Born time of the oldest print kept (the one the next add replaces, once full).
      ring.oldest = ring.count < capacity ? array[5] : array[ring.head * PRINT_STRIDE + 5];
      ring.newest = born;
      ring.version++;
    },
  };
  return ring;
}

// Did a cycle phase pass `at` going from a to b (both any real, b - a < 1)?
export function crossed(a, b, at = TOUCHDOWN) {
  if (!(b > a)) return false;
  return Math.floor(b - at) > Math.floor(a - at);
}

// A hash of a place -> 0..1 (a print's own look; no random stream).
export function placeHash(x, z) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

// Feeds the ring. surface(x, z) -> 0..1 snow depth factor; height(x, z) -> the drawn surface.
// eye {x, z} (optional, read on each print): prints further than reach (m) from it are not made
// (they are faded out long before; the ring keeps the near ones).
// rig: the player dog's rig (quadrupedRig of its size; the default one if not given).
export function createPrintFeeder(ring, { surface, height, eye = null, reach = 45, rig = quadrupedRig(), villageDog = quadrupedRig() }) {
  const dogState = { phase: NaN, x: 0, z: 0, off: [NaN, NaN, NaN, NaN] }, paw = { f: 0, r: 0 }, boot = { f: 0, r: 0 }, animalGait = { amount: 0, trot: 0, gallop: 0 };
  const rigs = { cow: cowRig(), horse: horseRig(), dog: villageDog };
  const walkers = new WeakMap(), wheels = new WeakMap();
  function put(x, z, yaw, kind, t, scale = 1) {
    if (eye && (x - eye.x) ** 2 + (z - eye.z) ** 2 > reach * reach) return false;
    const f = surface(x, z);
    if (!(f > .02)) return false;
    ring.add(x, height(x, z), z, yaw, kind, t, PRINT_DEPTH[kind] * f * scale, placeHash(x, z));
    return true;
  }
  return {
    // The player dog: state {x, z, heading, phase, gait, lift}; forward is (-sin, -cos) of heading.
    dog(s, t) {
      const prev = dogState.phase, moved = Math.hypot(s.x - dogState.x, s.z - dogState.z);
      dogState.phase = s.phase; dogState.x = s.x; dogState.z = s.z;
      // Not on the first call, not in the air, not after a teleport.
      if (!Number.isFinite(prev) || (s.lift ?? 0) > .02 || moved > 2 || !(s.gait?.amount > .05)) { dogState.off.fill(NaN); return; }
      const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading), rx = -fz, rz = fx;
      // The game keeps the phase in [0, 1): a wrap is a step forward.
      let d = s.phase - prev;
      if (d < 0) d += 1;
      for (let i = 0; i < 4; i++) {
        // The leg's offset at both ends of the step: a change of gait moves it (review: crossings
        // were missed or doubled when the offset of now was put on both ends).
        const off = legOffset(i, s.gait), was = dogState.off[i];
        dogState.off[i] = off;
        if (!crossed(prev + (Number.isFinite(was) ? was : off), prev + off + d)) continue;
        const { f, r } = pawTouchdown(rig, i, s.gait, paw);
        put(s.x + fx * f + rx * r, s.z + fz * f + rz * r, s.heading + Math.PI, PRINT.paw, t);
      }
    },
    // A person or animal of the actors: {kind, x, z, heading, phase, amount, trot, gallop, run,
    // scale, look}; forward is (sin, cos) of heading, the drawn right (-cos, sin) for the animals
    // (their model faces -z, yaw = heading + pi) and the model's +x side (cos, -sin) for people.
    actor(a, t) {
      let w = walkers.get(a);
      if (!w) { w = { x: a.x, z: a.z, phase: a.phase, off: [NaN, NaN, NaN, NaN] }; walkers.set(a, w); return; }
      const step = Math.hypot(a.x - w.x, a.z - w.z), prev = w.phase;
      w.x = a.x; w.z = a.z; w.phase = a.phase;
      if (step > 2 || !Number.isFinite(prev) || !(a.amount > .05)) { w.off.fill(NaN); return; } // placed anew, standing
      let d = a.phase - prev;
      if (d < 0) d += 1;
      if (!(d > 0) || d > .5) { w.off.fill(NaN); return; }
      const fx = Math.sin(a.heading), fz = Math.cos(a.heading), sc = a.scale ?? 1;
      if (a.kind === 'cow' || a.kind === 'horse' || a.kind === 'dog') {
        const rig = rigs[a.kind], kind = a.kind === 'cow' ? PRINT.cloven : a.kind === 'horse' ? PRINT.hoof : PRINT.paw;
        const gait = animalGait;
        gait.amount = a.amount; gait.trot = a.trot ?? 0; gait.gallop = a.gallop ?? 0;
        for (let i = 0; i < 4; i++) {
          const off = legOffset(i, gait), was = w.off[i];
          w.off[i] = off;
          if (!crossed(prev + (Number.isFinite(was) ? was : off), prev + off + d)) continue;
          const { f, r } = pawTouchdown(rig, i, gait, paw);
          put(a.x + (fx * f - fz * r) * sc, a.z + (fz * f + fx * r) * sc, a.heading, kind, t);
        }
        return;
      }
      for (let side = 1; side >= -1; side -= 2) {
        const at = side > 0 ? TOUCHDOWN : TOUCHDOWN + .5;
        if (!crossed(prev, prev + d, at)) continue;
        const { f, r } = bootTouchdown(side, a.amount, a.run ?? 0, a.look?.skirt ?? 0, boot);
        put(a.x + (fx * f + fz * r) * sc, a.z + (fz * f - fx * r) * sc, a.heading, PRINT.boot, t);
      }
    },
    // A vehicle: pilot state {x, z, heading} at its middle, dims {wheelbase, track}.
    vehicle(v, s, dims, t) {
      let w = wheels.get(v);
      if (!w) { w = { x: s.x, z: s.z, d: 0 }; wheels.set(v, w); return; }
      const step = Math.hypot(s.x - w.x, s.z - w.z);
      w.x = s.x; w.z = s.z;
      if (step > 3) { w.d = 0; return; }
      w.d += step;
      if (w.d < TYRE_STEP) return;
      w.d -= TYRE_STEP;
      const fx = Math.sin(s.heading), fz = Math.cos(s.heading), lx = fz, lz = -fx;
      const a = dims.wheelbase / 2, b = dims.track / 2;
      for (const [kf, kl] of WHEELS) put(s.x + fx * a * kf + lx * b * kl, s.z + fz * a * kf + lz * b * kl, s.heading, PRINT.tyre, t);
    },
  };
}

// Trails from before the visitor came (pure): prints along the trodden strokes (snow/trodden.js),
// half filled with new snow (depth x OLD_FILL, seed + OLD_SEED: the shader softens them). Boots
// along the footpaths (flat ones in the trodden middle, holes beside it where someone stepped
// off), paws along the dog trails, cloven hooves along the cow trail; tyre strokes take none.
// Own random stream (seed); no other stream moves. Returns a ring of exactly the prints made.
export const OLD_FILL = .5;
// skip(x, z): no print there (verge slabs and boards, vergeSnow.js pieceMask; no random draw).
export function oldTrailPrints(strokes, { height, kinds = { path: 0, tyre: 1, cow: 2, dog: 3 }, seed = 4093, random, max = 12000, skip = null } = {}) {
  const rnd = random ?? ((s) => () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; })(seed);
  const out = [];
  // Thinned evenly (by a hash of the place, no random draw) to keep at most `max` of the trails.
  let keep = 1;
  const add = (x, z, yaw, kind, depth) => { if (skip?.(x, z)) return; if (keep >= 1 || placeHash(x * 1.7, z * 2.3) < keep) out.push(x, height(x, z), z, yaw, kind, 0, depth, OLD_SEED + placeHash(x, z)); };
  const total = strokes.reduce((acc, st) => acc + (st.kind === kinds.tyre ? 0 : st.points.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - st.points[i - 1][0], p[1] - st.points[i - 1][1]) : 0), 0) / (st.kind === kinds.cow ? .5 : st.kind === kinds.dog ? .3 : .45)), 0);
  keep = Math.min(1, max / Math.max(1, total));
  for (const st of strokes) {
    if (st.kind === kinds.tyre) continue;
    const pts = st.points;
    const kind = st.kind === kinds.cow ? PRINT.cloven : st.kind === kinds.dog ? PRINT.paw : PRINT.boot;
    const step = kind === PRINT.boot ? .36 : kind === PRINT.paw ? .3 : .5;
    let side = 1, acc = rnd() * step;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!len) continue;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, yaw = Math.atan2(ux, uz);
      for (; acc < len; acc += step * (.85 + rnd() * .3)) {
        side = -side;
        const r = rnd(), cx = a[0] + ux * acc, cz = a[1] + uz * acc;
        if (kind === PRINT.boot) {
          // Most steps in the trodden middle (flat), one in four off it, beside the path (a hole).
          const off = r < .25 ? side * (st.width * .5 + .05 + rnd() * .15) : side * (.08 + rnd() * .06);
          const deep = r < .25;
          if (!deep && rnd() < .3) continue; // trodden over
          add(cx + uz * off, cz - ux * off, yaw, kind, PRINT_DEPTH[kind] * (deep ? OLD_FILL : .3));
        } else {
          // Paws and hooves: a pair across the line, a little apart.
          const off = side * (kind === PRINT.paw ? .05 : .12) + (r - .5) * .08;
          add(cx + uz * off, cz - ux * off, yaw, kind, PRINT_DEPTH[kind] * OLD_FILL);
        }
      }
      acc -= len;
    }
  }
  if (out.length > max * PRINT_STRIDE) out.length = max * PRINT_STRIDE;
  const capacity = out.length / PRINT_STRIDE;
  return { array: new Float32Array(out), capacity, count: capacity, head: 0, version: 1, oldest: 0, newest: 0, fixed: true };
}
