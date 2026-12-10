// Reactions of the life actors to the player dog. Pure, no three.js, no allocation per step.
// - People within REACT.person.hear m of a bark turn to the dog for a few seconds; some wave (the
//   arm gesture of people/rigNode.js), some step 1-2 m away along the verge. A walking or standing
//   person the dog comes within attendIn m of stops and watches it until it is attendOut m away (at
//   most attendMax s: a dog that stays put is walked round, and not watched again for attendCool s).
// - Cows within REACT.cow.hear m trot away to the far verge of the nearest road (from the dog), then
//   graze again.
// - Village dogs within REACT.dog.hear m bark back after a short delay and trot toward the player
//   dog a little, stopping a few metres short.
// All choices come from the actor's own seeded random (lifeSeed), so the same input gives the same
// reaction. Nothing ever touches the dog: reactions are turning, gestures and moves through the
// usual collision step.

export const REACT = Object.freeze({
  person: Object.freeze({ hear: 12, look: [2.5, 4.5], wave: .35, step: .3, stepDist: [1, 2], attendIn: 2.5, attendOut: 3.5, attendMax: 10, attendCool: 20, maxLook: 1.1 }),
  cow: Object.freeze({ hear: 15, verge: 3.5, ahead: 3, time: 8, speed: 1.7, away: 8, rest: [6, 15] }),
  dog: Object.freeze({ hear: 25, delay: [.2, .7], approach: [3, 5], stop: 3, bark: .5 }),
});

const range = (r, [a, b]) => a + (b - a) * r();
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// A person hears a bark at distance d (rnd: the actor's seeded random). -> plan or null (too far).
// plan: { time s, wave, step metres along the verge (0: none) }.
export function personHears(d, rnd, P = REACT.person) {
  if (!(d <= P.hear)) return null;
  const time = range(rnd, P.look), wave = rnd() < P.wave, step = !wave && rnd() < P.step ? range(rnd, P.stepDist) : 0;
  return { time, wave, step };
}

// Attention hysteresis: starts within attendIn, ends beyond attendOut. -> attending now
export function attending(was, d, P = REACT.person) {
  if (!Number.isFinite(d)) return false;
  return was ? d <= P.attendOut : d < P.attendIn;
}

// Head turn (rad) toward a point, relative to the body heading (heading convention of actors.js:
// forward = (sin h, cos h)), clamped to maxLook.
export function lookYaw(heading, x, z, tx, tz, P = REACT.person) {
  const want = Math.atan2(tx - x, tz - z);
  return Math.max(-P.maxLook, Math.min(P.maxLook, wrap(want - heading)));
}

// Wave arm envelope over a reaction of `time` s at elapsed t: up in 0.3 s, down in the last 0.4 s.
export function waveEnvelope(t, time) {
  if (!(t >= 0) || !(t <= time)) return 0;
  const up = Math.min(1, t / .3), down = Math.min(1, (time - t) / .4);
  const k = Math.min(up, down);
  return k * k * (3 - 2 * k);
}

// Step-away target along the verge: `dist` metres along the road tangent (tx, tz), on the side of
// the tangent pointing away from the dog. out: {x, z}.
export function stepAwayTarget(x, z, tx, tz, dogX, dogZ, dist, out = {}) {
  const sign = (x - dogX) * tx + (z - dogZ) * tz >= 0 ? 1 : -1;
  out.x = x + tx * sign * dist; out.z = z + tz * sign * dist;
  return out;
}

// Side (+1 left of the edge direction a -> b, -1 right) of a point relative to an axis point with
// unit tangent (tx, tz); 0 on the axis.
export const sideOf = (x, z, ax, az, tx, tz) => Math.sign((x - ax) * tz - (z - az) * tx);

// Cow flee side: the far side of the road from the dog; the cow's own side when the dog stands on
// the axis.
export function fleeSide(cowSide, dogSide) {
  if (dogSide) return -dogSide;
  return cowSide || 1;
}

// Village dog bark-back plan (rnd: its seeded random): delay s, then approach s. -> null when too far.
export function dogHears(d, rnd, D = REACT.dog) {
  if (!(d <= D.hear)) return null;
  return { delay: range(rnd, D.delay), approach: range(rnd, D.approach) };
}

// Bark head and jaw of a bark `time` s long at elapsed t (as the player dog, player.js).
export function barkPose(t, time = REACT.dog.bark, out = {}) {
  if (!(t >= 0) || t >= time) { out.bark = 0; out.jaw = 0; return out; }
  const u = t / time;
  out.bark = Math.sin(Math.PI * u);
  out.jaw = u < .7 ? Math.sin(Math.PI * u / .7) : 0;
  return out;
}
