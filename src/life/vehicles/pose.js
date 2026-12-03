// Vehicle pose on the ground and its footprint. Pure, no three.js. Heading h: forward (sin h, cos h)
// in (x, z), left (cos h, -sin h); pitch and roll in the rig's convention (vehicles/rigNode.js):
// pitch < 0 lifts the nose, roll > 0 lifts the left side.
import { VEHICLE_DIMS } from './model.js';

// Height under the four wheels of ground(x, z) (the dog's walk surface, or the terrain):
// -> {y (mean), pitch, roll}.
export function groundPose(ground, x, z, heading, { wheelbase = VEHICLE_DIMS.wheelbase, track = VEHICLE_DIMS.track, maxPitch = .35, maxRoll = .3 } = {}) {
  const fx = Math.sin(heading), fz = Math.cos(heading), lx = fz, lz = -fx;
  const h = (f, l) => ground(x + fx * f + lx * l, z + fz * f + lz * l);
  const a = wheelbase / 2, b = track / 2;
  const fl = h(a, b), fr = h(a, -b), rl = h(-a, b), rr = h(-a, -b);
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  return {
    y: (fl + fr + rl + rr) / 4,
    pitch: clamp(Math.atan2((rl + rr) / 2 - (fl + fr) / 2, wheelbase), maxPitch),
    roll: clamp(Math.atan2((fl + rl) / 2 - (fr + rr) / 2, track), maxRoll),
  };
}

// Suspension-like smoothing of {y, pitch, roll} towards target (time constant tau, seconds);
// prev null takes the target at once.
export function smoothPose(prev, target, dt, tau = .12) {
  if (!prev) return { ...target };
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  return { y: prev.y + (target.y - prev.y) * k, pitch: prev.pitch + (target.pitch - prev.pitch) * k, roll: prev.roll + (target.roll - prev.roll) * k };
}

// Oriented footprint (about 2.0 x 4.4 m: the 1.8 x 4.1 m body and a little air) grown by margin.
export const FOOTPRINT = Object.freeze({ halfWidth: 1.0, halfLength: 2.2 });

export function inFootprint(px, pz, { x, z, heading }, margin = 0, { halfWidth, halfLength } = FOOTPRINT) {
  const dx = px - x, dz = pz - z, fx = Math.sin(heading), fz = Math.cos(heading);
  return Math.abs(dx * fx + dz * fz) <= halfLength + margin && Math.abs(dx * fz - dz * fx) <= halfWidth + margin;
}
