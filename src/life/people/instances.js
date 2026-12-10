// Per-instance data of the life people mesh: seven vec4 interleaved in one buffer (stride 28 floats;
// WebGPU allows only 8 vertex buffers per pipeline, this mesh uses two). Pure.
export const PEOPLE_INSTANCE_LAYOUT = Object.freeze({
  pplXform: ['x', 'y', 'z', 'yaw'],
  pplGait: ['phase', 'amount', 'run', 'scale'],
  pplCoat: ['coatR', 'coatG', 'coatB', 'variant'], // variant: HEADWEAR flag (actors/kinds.js)
  pplLegs: ['legsR', 'legsG', 'legsB', 'skirt'],
  pplHat: ['hatR', 'hatG', 'hatB', 'sway'], // sway: tipsy body sway amplitude (rad)
  pplBody: ['lean', 'seed', 'head', 'talk'], // head: head scale (children), talk: 0..1 chatting
  // Reaction to the player dog (actors/reactions.js): head turn (rad), waving arm 0..1, attention 0..1.
  pplReact: ['look', 'wave', 'attend', 'react3'],
});
export const PEOPLE_INSTANCE_STRIDE = 28;
export const PEOPLE_INSTANCE_OFFSETS = Object.freeze(Object.fromEntries(Object.keys(PEOPLE_INSTANCE_LAYOUT).map((name, i) => [name, i * 4])));
const DEFAULTS = { scale: 1, head: 1 };

export function createPeopleInstanceArray(capacity) { return new Float32Array(capacity * PEOPLE_INSTANCE_STRIDE); }

// Writes one instance from a flat state object (missing or non-finite fields: 0, scale and head 1).
export function writePeopleInstance(array, index, state) {
  const base = index * PEOPLE_INSTANCE_STRIDE;
  if (index < 0 || base + PEOPLE_INSTANCE_STRIDE > array.length) throw new RangeError(`people instance ${index} out of capacity`);
  for (const [name, fields] of Object.entries(PEOPLE_INSTANCE_LAYOUT))
    for (let k = 0; k < 4; k++) {
      const v = state[fields[k]] ?? DEFAULTS[fields[k]] ?? 0;
      array[base + PEOPLE_INSTANCE_OFFSETS[name] + k] = Number.isFinite(v) ? v : 0;
    }
}

// Flat instance state of an actor (actors/actors.js person) at drawn pose {x, y, z, heading}.
export function personInstance(a, pose, out = {}) {
  const L = a.look;
  return Object.assign(out, {
    x: pose.x, y: pose.y, z: pose.z, yaw: pose.heading, phase: a.phase, amount: a.amount, run: a.run, scale: a.scale,
    coatR: L.coat[0], coatG: L.coat[1], coatB: L.coat[2], variant: L.variant,
    legsR: L.legs[0], legsG: L.legs[1], legsB: L.legs[2], skirt: L.skirt,
    hatR: L.hat[0], hatG: L.hat[1], hatB: L.hat[2], sway: a.kind === 'tipsy' ? .07 : 0,
    lean: L.lean, seed: L.seed, head: L.head, talk: a.state === 'chat' ? 1 : 0,
    look: a.headYaw ?? 0, wave: a.wave ?? 0, attend: a.attend ?? 0,
  });
}
