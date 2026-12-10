// ?capture=1: frame-by-frame rendering for recorded videos (trailer). Off by default; nothing
// here runs without the switch. A virtual clock replaces performance.now (three's TSL `time`,
// the frame loop's dt): it follows real time while the page loads, then freezes once the app is
// ready and only moves by step(), so every frame advances exactly the same simulated time,
// whatever the real frame rate. Pure apart from the object it patches (tested with a fake).

export function installCaptureClock(perf = globalThis.performance) {
  const real = perf.now.bind(perf);
  let frozen = null;
  perf.now = () => frozen ?? real();
  return {
    // Stops following real time (idempotent); returns the frozen time in ms.
    freeze() { if (frozen === null) frozen = real(); return frozen; },
    // Moves the frozen clock forward by ms (ignored before freeze and for non-positive steps).
    advance(ms) { if (frozen !== null && ms > 0) frozen += ms; return frozen; },
    get frozen() { return frozen !== null; },
    now: () => frozen ?? real(),
  };
}

let clock = null;
// One clock per page: entry.js installs it before the app loads, main.js reads it.
export function captureClock(perf) {
  clock ??= installCaptureClock(perf);
  return clock;
}

// Camera pose from the capture API: { position: [x, y, z], target: [x, y, z], fov?, roll? }
// -> position, yaw/pitch (YXZ, walker convention: forward = (-sin yaw, -cos yaw)) and fov.
export function poseAngles({ position, target, fov = null, roll = 0 }) {
  const dx = target[0] - position[0], dy = target[1] - position[1], dz = target[2] - position[2];
  const flat = Math.hypot(dx, dz);
  return { position: [...position], yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, flat || 1e-9), roll, fov };
}
