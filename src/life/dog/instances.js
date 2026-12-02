// Per-instance data of a life quadruped mesh: four vec4 interleaved in one buffer (stride 16
// floats; WebGPU allows only 8 vertex buffers per pipeline). Pure, shared by the player and
// future village dogs: instance 0 is the player.
export const INSTANCE_LAYOUT = Object.freeze({
  lifeXform: ['x', 'y', 'z', 'yaw'],
  lifeTilt: ['pitch', 'roll', 'scale', 'seed'],
  lifeGait: ['phase', 'amount', 'trot', 'gallop'],
  lifeAct: ['bark', 'jaw', 'sniff', 'wag'],
});
export const INSTANCE_STRIDE = 16;
export const INSTANCE_OFFSETS = Object.freeze(Object.fromEntries(Object.keys(INSTANCE_LAYOUT).map((name, i) => [name, i * 4])));
const DEFAULTS = { scale: 1 };

export function createInstanceArray(capacity) { return new Float32Array(capacity * INSTANCE_STRIDE); }

// Writes one instance from a flat state object (missing fields: 0, scale 1).
export function writeInstance(array, index, state) {
  const base = index * INSTANCE_STRIDE;
  if (index < 0 || base + INSTANCE_STRIDE > array.length) throw new RangeError(`instance ${index} out of capacity`);
  for (const [name, fields] of Object.entries(INSTANCE_LAYOUT))
    for (let k = 0; k < 4; k++) {
      const v = state[fields[k]] ?? DEFAULTS[fields[k]] ?? 0;
      array[base + INSTANCE_OFFSETS[name] + k] = Number.isFinite(v) ? v : 0;
    }
}
