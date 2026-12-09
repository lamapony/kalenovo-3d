// Per-instance data of the life vehicle mesh: three vec4 interleaved in one buffer (stride 12
// floats; WebGPU allows only 8 vertex buffers per pipeline, this mesh uses two). Pure.
export const VEHICLE_INSTANCE_LAYOUT = Object.freeze({
  carXform: ['x', 'y', 'z', 'yaw'],
  carTilt: ['pitch', 'roll', 'scale', 'brake'],
  carWheel: ['spin', 'steer', 'paint', 'pad1'], // paint: index into the type's paints (types.js)
});
export const VEHICLE_INSTANCE_STRIDE = 12;
export const VEHICLE_INSTANCE_OFFSETS = Object.freeze(Object.fromEntries(Object.keys(VEHICLE_INSTANCE_LAYOUT).map((name, i) => [name, i * 4])));
const DEFAULTS = { scale: 1 };

export function createVehicleInstanceArray(capacity) { return new Float32Array(capacity * VEHICLE_INSTANCE_STRIDE); }

// Writes one instance from a flat state object (missing or non-finite fields: 0, scale 1).
export function writeVehicleInstance(array, index, state) {
  const base = index * VEHICLE_INSTANCE_STRIDE;
  if (index < 0 || base + VEHICLE_INSTANCE_STRIDE > array.length) throw new RangeError(`vehicle instance ${index} out of capacity`);
  for (const [name, fields] of Object.entries(VEHICLE_INSTANCE_LAYOUT))
    for (let k = 0; k < 4; k++) {
      const v = state[fields[k]] ?? DEFAULTS[fields[k]] ?? 0;
      array[base + VEHICLE_INSTANCE_OFFSETS[name] + k] = Number.isFinite(v) ? v : 0;
    }
}
