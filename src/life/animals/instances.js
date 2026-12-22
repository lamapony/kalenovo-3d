// Per-instance data of the life animal meshes (cows, horses, village dogs): the dog's five vec4 (dog/
// instances.js, read by dog/rigNode.js) plus a paint vec4, interleaved in one buffer (stride 24). Pure.
import { INSTANCE_LAYOUT } from '../dog/instances.js';

export const ANIMAL_INSTANCE_LAYOUT = Object.freeze({ ...INSTANCE_LAYOUT, lifePaint: ['paint', 'p1', 'p2', 'p3'] });
export const ANIMAL_INSTANCE_STRIDE = 24;
export const ANIMAL_INSTANCE_OFFSETS = Object.freeze(Object.fromEntries(Object.keys(ANIMAL_INSTANCE_LAYOUT).map((name, i) => [name, i * 4])));
const DEFAULTS = { scale: 1 };

export function createAnimalInstanceArray(capacity) { return new Float32Array(capacity * ANIMAL_INSTANCE_STRIDE); }

export function writeAnimalInstance(array, index, state) {
  const base = index * ANIMAL_INSTANCE_STRIDE;
  if (index < 0 || base + ANIMAL_INSTANCE_STRIDE > array.length) throw new RangeError(`animal instance ${index} out of capacity`);
  for (const [name, fields] of Object.entries(ANIMAL_INSTANCE_LAYOUT))
    for (let k = 0; k < 4; k++) {
      const v = state[fields[k]] ?? DEFAULTS[fields[k]] ?? 0;
      array[base + ANIMAL_INSTANCE_OFFSETS[name] + k] = Number.isFinite(v) ? v : 0;
    }
}

// Flat instance state of a cow, horse or village dog (actors/actors.js) at the drawn pose {x, y, z,
// heading}. The rig's model faces -Z, so its yaw is the heading plus a half turn. A lying dog sinks
// its legs into the snow (lie 0..1 lowers the body by `lieDrop` metres).
export function animalInstance(a, pose, out = {}, lieDrop = 0) {
  return Object.assign(out, {
    x: pose.x, y: pose.y - (a.lie ?? 0) * lieDrop * a.scale, z: pose.z, yaw: pose.heading + Math.PI, pitch: a.pitch, roll: a.roll, scale: a.scale, seed: a.look.seed,
    phase: a.phase, amount: a.amount, trot: a.trot ?? 0, gallop: a.gallop ?? 0, bark: a.bark ?? 0, jaw: a.jaw ?? 0, sniff: a.sniff, wag: a.wag, paint: a.look.paint, p1: a.look.horns ?? 0, p2: a.look.seed, p3: a.look.shade ?? 0,
  });
}
