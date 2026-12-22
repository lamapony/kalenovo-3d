// Player dog simulation: movement with the shared collision step, smooth turning, gait blend,
// bark one-shot, jump (jump.js) and idle sniffing. Pure: input comes in as plain values, no DOM.
import { createFenceIndex, stepMovement } from '../../playerMove.js';
import { inRect } from '../../village/plan.js';
import { gaitTarget, smoothGait, advancePhase, gaitName } from '../rig.js';
import { wrapAngle, headingOf, turnToward, groundTilt, damp, followHeight } from './motion.js';
import { sealGaps } from './seal.js';
import { createJumpState, requestJump, stepJump, JUMP } from './jump.js';

export const DOG_MOVE = Object.freeze({
  radius: .28, houseMargin: .28, walk: 1.5, trot: 3.4, gallop: 8,
  turnRate: 540 * Math.PI / 180, accel: 7, gallopAccel: 11, decel: 10, bark: .5,
});

const SURFACE_SLOPE = .5;

// The velocity the dog wants (heading x speed, kept while a body blocks it). -> out {vx, vz}
export function dogIntent(state, out = {}) {
  out.vx = -Math.sin(state.heading) * state.speed; out.vz = -Math.cos(state.heading) * state.speed;
  return out;
}

export function createEmitter() {
  const handlers = new Map();
  return {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    emit(name, payload) { for (const fn of handlers.get(name) ?? []) fn(payload); },
  };
}

export function createDogPlayer({ meta, ground, rects = [], fences = [], dynamicBlockers, dog, seed = .37 } = {}) {
  const limit = (meta?.halfSizeM ?? 1e4) - 12, events = createEmitter();
  // Gaps the walker cannot pass stay closed for the smaller dog too (seal.js).
  const seals = sealGaps(rects, fences), fenceIndex = createFenceIndex([...fences, ...seals]);
  const blockedPoint = (x, z, m) => rects.some(r => inRect(x, z, r, m));
  const moveOptions = { limit, radius: DOG_MOVE.radius, houseMargin: DOG_MOVE.houseMargin, blockedPoint, fenceIndex, dynamicBlocked: dynamicBlockers };
  const tiltOptions = { halfLength: (dog?.lengthM ?? .65) * .32, halfWidth: (dog?.heightM ?? .55) * .15 };
  const state = {
    x: 0, z: 0, y: 0, vy: 0, groundY: 0, heading: 0, speed: 0, gaitSpeed: 0, pitch: 0, roll: 0, phase: 0,
    gait: { amount: 0, trot: 0, gallop: 0 }, barkTime: 0, bark: 0, jaw: 0, sniff: 0, wag: .15, idle: 0, seed,
    // Jump (jump.js): lift above the surface below, the jump state, the surface height under the dog.
    lift: 0, jump: createJumpState(), surfaceY: 0,
  };
  const jump = state.jump, landing = { fall: 0, x: 0, z: 0 }, jumpInput = { speed: 0, wantsMove: false };
  function place(x, z, heading) {
    Object.assign(state, { x, z, heading: wrapAngle(heading), speed: 0, gaitSpeed: 0, idle: 0, barkTime: 0 });
    Object.assign(state.gait, { amount: 0, trot: 0, gallop: 0 });
    const t = groundTilt(ground, x, z, state.heading, tiltOptions);
    state.pitch = t.pitch; state.roll = t.roll; state.y = state.groundY = state.surfaceY = t.y; state.vy = 0;
    Object.assign(jump, createJumpState()); state.lift = 0;
  }
  // Moves from (x, z) along a heading as far as the collision step allows (spawn placement).
  function probe(x, z, heading, distance) {
    return stepMovement({ x, z }, -Math.sin(heading) * distance, -Math.cos(heading) * distance, moveOptions);
  }
  function bark() {
    if (state.barkTime > 0) return false;
    state.barkTime = DOG_MOVE.bark; state.idle = 0;
    events.emit('bark', { x: state.x, z: state.z, heading: state.heading });
    return true;
  }
  // Starts a jump (Space, the phone's jump button): only on the ground, off cooldown (jump.js).
  function startJump() {
    if (!requestJump(jump)) return false;
    state.idle = 0;
    events.emit('jump', { x: state.x, z: state.z, heading: state.heading });
    return true;
  }
  // input: { dir: {x, z} | null (world, unit), run, walk, bark, jump }
  function step(dt, input = {}) {
    if (!(dt > 0)) return state;
    if (input.bark) bark();
    if (input.jump) startJump();
    const dir = input.dir, airborne = jump.phase === 'air';
    let targetSpeed = 0, turn = 0;
    if (dir) {
      // In the air the heading turns only a little and the carry speed holds (no air control).
      const want = headingOf(dir.x, dir.z), before = state.heading;
      state.heading = turnToward(state.heading, want, DOG_MOVE.turnRate * (airborne ? JUMP.airTurn : 1), dt);
      turn = Math.abs(wrapAngle(state.heading - before)) / dt;
      const off = Math.abs(wrapAngle(want - state.heading));
      targetSpeed = (input.run ? DOG_MOVE.gallop : input.walk ? DOG_MOVE.walk : DOG_MOVE.trot) * Math.max(.2, Math.cos(Math.min(off, Math.PI / 2)));
    }
    if (airborne) state.speed = jump.carry;
    else {
      const accel = targetSpeed > state.speed ? (input.run ? DOG_MOVE.gallopAccel : DOG_MOVE.accel) : DOG_MOVE.decel;
      state.speed += Math.max(-accel * dt, Math.min(accel * dt, targetSpeed - state.speed));
    }
    let moved = 0;
    if (state.speed > 1e-3) {
      // The same collision step on the ground and in the air: a jump passes no fence or house.
      const d = state.speed * dt, next = stepMovement(state, -Math.sin(state.heading) * d, -Math.cos(state.heading) * d, moveOptions);
      moved = Math.hypot(next.x - state.x, next.z - state.z);
      state.x = next.x; state.z = next.z;
      // Blocked in the air: stop horizontally and come straight down.
      if (airborne && moved < d * .5) { jump.carry = 0; state.speed = 0; }
    }
    // Gait follows the real ground speed (pressed against a fence the dog stands), and a turn
    // on the spot gets small steps.
    state.gaitSpeed = damp(state.gaitSpeed, Math.max(moved / dt, Math.min(1, turn * .35)), .08, dt);
    smoothGait(state.gait, gaitTarget(state.gaitSpeed), dt);
    state.phase = advancePhase(state.phase, Math.max(moved, turn * .12 * dt), Math.max(state.gaitSpeed, .5));
    const t = groundTilt(ground, state.x, state.z, state.heading, tiltOptions);
    state.pitch = damp(state.pitch, t.pitch, .1, dt); state.roll = damp(state.roll, t.roll, .1, dt);
    // The body follows slopes of the walk surface as they are and rides over its steps (ribbon
    // lip, curb, ribbon ends) on a short ramp: a change steeper than SURFACE_SLOPE over the
    // distance walked counts as a step.
    jumpInput.speed = state.speed; jumpInput.wantsMove = Boolean(dir);
    const y = stepJump(jump, dt, state.y, t.y, jumpInput);
    if (jump.phase === 'air' || jump.landed) {
      // Ballistic: the arc from jump.js, never below the surface; lands on the surface height there.
      state.y = y; state.vy = 0;
      if (jump.landed) {
        landing.fall = jump.fall; landing.x = state.x; landing.z = state.z;
        events.emit('land', landing);
      }
    } else {
      const change = t.y - state.groundY, smooth = SURFACE_SLOPE * moved;
      [state.y, state.vy] = followHeight(state.y, state.vy, t.y, dt, { carry: Math.max(-smooth, Math.min(smooth, change)) });
    }
    state.groundY = state.surfaceY = t.y;
    state.lift = Math.max(0, state.y - t.y);
    // Bark: head up and a jaw pulse over 0.5 s.
    state.barkTime = Math.max(0, state.barkTime - dt);
    const u = state.barkTime > 0 ? 1 - state.barkTime / DOG_MOVE.bark : 1;
    state.bark = state.barkTime > 0 ? Math.sin(Math.PI * u) : 0;
    state.jaw = state.barkTime > 0 && u < .7 ? Math.sin(Math.PI * u / .7) : 0;
    // Idle: after 5 s standing, sniff the ground now and then.
    state.idle = dir || state.barkTime > 0 || jump.phase !== 'ground' ? 0 : state.idle + dt;
    const sniffing = state.idle > 5 && (state.idle - 5) % 9 < 3.2;
    state.sniff = damp(state.sniff, sniffing ? 1 : 0, .35, dt);
    state.wag = damp(state.wag, state.barkTime > 0 ? 1 : state.gait.amount > .3 ? .35 : .15, .3, dt);
    return state;
  }
  // Flat state for the instance attributes (instances.js layout).
  function instance(out = {}, visible = true) {
    return Object.assign(out, {
      x: state.x, y: state.y, z: state.z, yaw: state.heading, pitch: state.pitch + jump.pitch, roll: state.roll, scale: visible ? 1 : 0,
      seed: state.seed, phase: state.phase, amount: state.gait.amount, trot: state.gait.trot, gallop: state.gait.gallop,
      bark: state.bark, jaw: state.jaw, sniff: state.sniff, wag: state.wag, tuck: jump.tuck, squash: jump.squash,
    });
  }
  return { state, seals, place, probe, step, bark, jump: startJump, instance, on: events.on, gait: () => gaitName(state.gait) };
}
