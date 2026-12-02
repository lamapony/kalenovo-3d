// Pure motion helpers for the player dog: angles, damping, ground alignment.
// Heading convention as the walker yaw: forward = (-sin h, -cos h), right = (cos h, -sin h).

export function wrapAngle(a) {
  const t = Math.PI * 2;
  return a - t * Math.floor((a + Math.PI) / t);
}

// Heading of a world-space direction (dx, dz).
export function headingOf(dx, dz) { return Math.atan2(-dx, -dz); }

// Turns `heading` toward `target` by at most maxRate * dt (radians), the short way round.
export function turnToward(heading, target, maxRate, dt) {
  const d = wrapAngle(target - heading), step = maxRate * Math.max(0, dt);
  return Math.abs(d) <= step ? wrapAngle(target) : wrapAngle(heading + Math.sign(d) * step);
}

// Critically damped spring toward target (smoothTime ~ time to settle); returns [value, velocity].
export function smoothDamp(current, target, velocity, smoothTime, dt) {
  const omega = 2 / Math.max(1e-4, smoothTime), x = omega * dt;
  const e = 1 / (1 + x + .48 * x * x + .235 * x * x * x);
  const change = current - target, temp = (velocity + omega * change) * dt;
  return [target + (change + temp) * e, (velocity - omega * temp) * e];
}

export function damp(current, target, tau, dt) { return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / tau)); }

// World direction from WASD-style input (forward, side in -1..1) relative to the camera yaw.
export function inputDirection(forward, side, yaw) {
  const l = Math.hypot(forward, side);
  if (!l) return null;
  const f = forward / l, s = side / l;
  return { x: -Math.sin(yaw) * f + Math.cos(yaw) * s, z: -Math.cos(yaw) * f - Math.sin(yaw) * s };
}

// Body pitch (nose up +) and roll (right side up +) from ground samples under the feet.
export function groundTilt(ground, x, z, heading, { halfLength = .2, halfWidth = .08, maxPitch = .4, maxRoll = .25 } = {}) {
  const fx = -Math.sin(heading), fz = -Math.cos(heading), rx = Math.cos(heading), rz = -Math.sin(heading);
  const hF = ground(x + fx * halfLength, z + fz * halfLength), hB = ground(x - fx * halfLength, z - fz * halfLength);
  const hR = ground(x + rx * halfWidth, z + rz * halfWidth), hL = ground(x - rx * halfWidth, z - rz * halfWidth);
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  return {
    pitch: clamp(Math.atan2(hF - hB, 2 * halfLength), maxPitch),
    roll: clamp(Math.atan2(hR - hL, 2 * halfWidth), maxRoll),
    y: (hF + hB + hR + hL) / 4,
  };
}
