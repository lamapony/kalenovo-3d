// Live prints in the snow (winter), pure: a ring buffer of prints and the feeders that put them
// under the feet and wheels. Paws of the player dog from its gait phases (rig.js: a foot touches
// down when (phase + offset) mod 1 passes .25, the end of its swing); people, cows, horses and the
// village dogs by stride along the way they walked (people one boot a step, left and right; the
// animals a diagonal pair every half stride); vehicles a tyre segment under each wheel every .45 m.
// Every print takes the depth of the snow where it lands (surface(x, z): 1 deep beside the roads,
// a faint fraction on packed roads, 0 on slabs, curbs, bare ground: no print). No random stream of
// the game is read; a print's own look comes from a hash of its place.
import { GAIT_OFFSETS, quadrupedRig } from '../life/rig.js';

export const PRINT = Object.freeze({ paw: 0, boot: 1, cloven: 2, hoof: 3, tyre: 4 });
// Quad size per kind (m, along x across), a little larger than the print for its rim.
export const PRINT_SIZE = Object.freeze([[.1, .09], [.36, .16], [.15, .14], [.17, .17], [.62, .27]]);
// Depth in deep snow (m): the snow beside the roads is 4..6 cm (first snow).
export const PRINT_DEPTH = Object.freeze([.04, .05, .055, .06, .05]);
export const PRINT_STRIDE = 8; // x, y, z, yaw | kind, born, depth, seed
export const TOUCHDOWN = .25;
export const TYRE_STEP = .45;

// Half a walking stride (m): a diagonal pair of feet lands this often.
const HALF_STRIDE = { dog: .32, cow: .65, horse: .8 };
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
export function createPrintFeeder(ring, { surface, height, eye = null, reach = 45, rig = quadrupedRig() }) {
  const dogState = { phase: NaN, x: 0, z: 0 }, paw = { f: 0, r: 0 };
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
      if (!Number.isFinite(prev) || (s.lift ?? 0) > .02 || moved > 2 || !(s.gait?.amount > .05)) return;
      const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading), rx = -fz, rz = fx;
      // The game keeps the phase in [0, 1): a wrap is a step forward.
      let d = s.phase - prev;
      if (d < 0) d += 1;
      for (let i = 0; i < 4; i++) {
        // The gait's blended offset of this leg (rig.js blendOffsets, without an array a frame).
        const off = mix(mix(GAIT_OFFSETS.walk[i], GAIT_OFFSETS.trot[i], s.gait.trot), GAIT_OFFSETS.gallop[i], s.gait.gallop);
        if (!crossed(prev + off, prev + off + d)) continue;
        const { f, r } = pawTouchdown(rig, i, s.gait, paw);
        put(s.x + fx * f + rx * r, s.z + fz * f + rz * r, s.heading + Math.PI, PRINT.paw, t);
      }
    },
    // A person or animal of the actors: {kind, x, z, heading}; forward is (sin, cos) of heading.
    actor(a, t) {
      let w = walkers.get(a);
      if (!w) { w = { x: a.x, z: a.z, d: 0, side: 1 }; walkers.set(a, w); return; }
      const step = Math.hypot(a.x - w.x, a.z - w.z);
      w.x = a.x; w.z = a.z;
      if (step > 2) { w.d = 0; return; } // placed anew
      w.d += step;
      const animal = a.kind === 'cow' || a.kind === 'horse' || a.kind === 'dog';
      const kind = a.kind === 'cow' ? PRINT.cloven : a.kind === 'horse' ? PRINT.hoof : a.kind === 'dog' ? PRINT.paw : PRINT.boot;
      // People: about .36 m a step (children shorter); animals: a diagonal pair every half stride.
      const len = animal ? HALF_STRIDE[a.kind] : a.look?.head > 1 ? .26 : .36;
      if (w.d < len) return;
      w.d -= len; w.side = -w.side;
      const fx = Math.sin(a.heading), fz = Math.cos(a.heading), rx = fz, rz = -fx;
      const sc = a.scale ?? 1;
      if (!animal) { const b = BOOT_WIDE * sc * w.side; put(a.x + rx * b, a.z + rz * b, a.heading, kind, t); return; }
      const f = ANIMAL_FEET[a.kind], front = f.front * sc, hind = f.hind * sc, wide = f.wide * sc * w.side;
      put(a.x + fx * front + rx * wide, a.z + fz * front + rz * wide, a.heading, kind, t);
      put(a.x + fx * hind - rx * wide, a.z + fz * hind - rz * wide, a.heading, kind, t);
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
