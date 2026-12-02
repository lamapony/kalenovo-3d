// Generic quadruped rig and gait logic (dog now, cow and horse later). Pure, no three.js.
// Model frame: facing -Z, +X to the right, ground at y = 0. Leg angles rotate about +X:
// positive swings the foot forward (toward -Z). The TSL mirror lives in dog/rigNode.js.

export const LEGS = ['FL', 'FR', 'HL', 'HR'];

// Footfall phase offsets in cycles [FL, FR, HL, HR]: lateral-sequence walk, diagonal trot,
// transverse gallop (hind pair, then front pair).
export const GAIT_OFFSETS = Object.freeze({
  walk: [.25, .75, 0, .5],
  trot: [0, .5, .5, 0],
  gallop: [.55, .65, 0, .1],
});

const clamp01 = v => Math.max(0, Math.min(1, v));
const smoothstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Speed thresholds (m/s): stand < .15, walk ~1.5, trot ~3.4, gallop ~8.
export const GAIT_SPEEDS = Object.freeze({ stand: .15, walkFull: .9, trot: [2, 3], gallop: [4.6, 6.4] });

// Target blend for a ground speed: amount (0 stand .. 1 moving), trot and gallop weights.
export function gaitTarget(speed) {
  const s = Math.max(0, speed);
  return {
    amount: s < GAIT_SPEEDS.stand ? 0 : clamp01(s / GAIT_SPEEDS.walkFull),
    trot: smoothstep(...GAIT_SPEEDS.trot, s),
    gallop: smoothstep(...GAIT_SPEEDS.gallop, s),
  };
}

export function gaitName({ amount, trot, gallop }) {
  if (amount < .2) return 'stand';
  if (gallop >= .5) return 'gallop';
  return trot >= .5 ? 'trot' : 'walk';
}

// Exponential smoothing toward the target blend (tau seconds), in place.
export function smoothGait(state, target, dt, tau = .18) {
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  for (const key of ['amount', 'trot', 'gallop']) state[key] += (target[key] - state[key]) * k;
  return state;
}

// Metres covered per gait cycle, by speed.
const STRIDE = [[0, .45], [1.5, .75], [3.4, 1.2], [8, 2.4]];
export function strideLength(speed) {
  const s = Math.max(0, speed);
  for (let i = 1; i < STRIDE.length; i++) {
    const [s1, l1] = STRIDE[i], [s0, l0] = STRIDE[i - 1];
    if (s <= s1) return mix(l0, l1, (s - s0) / (s1 - s0));
  }
  return STRIDE.at(-1)[1] * s / STRIDE.at(-1)[0];
}

// Gait phase in cycles [0, 1), advanced by the distance travelled.
export function advancePhase(phase, distance, speed) {
  const p = phase + Math.max(0, distance) / strideLength(speed);
  return p - Math.floor(p);
}

export function blendOffsets(trot, gallop) {
  return GAIT_OFFSETS.walk.map((w, i) => mix(mix(w, GAIT_OFFSETS.trot[i], trot), GAIT_OFFSETS.gallop[i], gallop));
}

// Rig in metres from withers height and body length.
export function quadrupedRig({ height = .55, length = .65, amps } = {}) {
  const H = height, L = length;
  const rig = {
    height: H, length: L,
    shoulder: { y: .74 * H, z: -.31 * L, x: .075 * H / .55 },
    hip: { y: .76 * H, z: .3 * L, x: .07 * H / .55 },
    frontUpper: .38 * H, frontLower: .35 * H, hindUpper: .42 * H, hindLower: .33 * H,
    bodyY: .76 * H,
    // Stance: hind upper leg slopes back to the hock, the metatarsus stands upright.
    stand: { hindUpper: -.16, hindLower: .2 },
    amps: {
      walk: { upper: .3, lowerFront: .55, lowerHind: .35, bob: .008, pitch: 0, flex: 0 },
      trot: { upper: .46, lowerFront: .85, lowerHind: .5, bob: .018, pitch: .015, flex: 0 },
      gallop: { upper: .78, lowerFront: 1.05, lowerHind: .7, bob: .05, pitch: .12, flex: .045 },
      ...amps,
    },
  };
  return rig;
}

export function blendAmps(rig, trot, gallop) {
  const { walk, trot: t, gallop: g } = rig.amps, out = {};
  for (const key of Object.keys(walk)) out[key] = mix(mix(walk[key], t[key], trot), g[key], gallop);
  return out;
}

// Reference leg angles (the GPU computes the same): [{ upper, lower }] for FL, FR, HL, HR.
export function legAngles(rig, { phase, amount, trot, gallop }) {
  const offsets = blendOffsets(trot, gallop), amp = blendAmps(rig, trot, gallop);
  return offsets.map((o, i) => {
    const a = (phase + o) * Math.PI * 2, swing = Math.max(0, Math.cos(a)) * amount, front = i < 2;
    const upper = amp.upper * Math.sin(a) * amount + (front ? 0 : rig.stand.hindUpper);
    const lower = front ? -amp.lowerFront * swing : rig.stand.hindLower + amp.lowerHind * swing;
    return { upper, lower };
  });
}

// Body bob (m, up) and pitch (rad, nose up) for the gait: a double bounce for walk and
// trot, one rocking bound per cycle for the gallop.
export function bodyMotion(rig, { phase, amount, trot, gallop }) {
  const amp = blendAmps(rig, trot, gallop), a = phase * Math.PI * 2;
  const bounce = -Math.cos(2 * a) * (1 - gallop), bound = Math.sin(a) * gallop;
  return {
    bob: amp.bob * amount * (bounce + bound),
    pitch: amp.pitch * amount * (Math.cos(a) * gallop + Math.sin(2 * a) * (1 - gallop) * .3),
    flex: amp.flex * amount * Math.sin(a + .6) * gallop,
  };
}

// Foot height above the ground plane (m) for one leg pose, ignoring body motion.
export function footHeight(rig, leg, { upper, lower }) {
  const front = leg < 2, top = front ? rig.shoulder.y : rig.hip.y;
  const u = front ? rig.frontUpper : rig.hindUpper, l = front ? rig.frontLower : rig.hindLower;
  return top - u * Math.cos(upper) - l * Math.cos(upper + lower);
}
