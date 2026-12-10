// Jump of the player dog: a short crouch, a ballistic arc and a landing squash. Pure, no DOM, no
// allocation per step (the state object is reused). The arc is about JUMP.height high and
// JUMP.air seconds long on flat ground; the horizontal carry is the take-off speed (a standing
// jump with a direction held gets JUMP.minCarry m/s), so a galloping dog flies further. Horizontal
// motion in the air goes through the caller's collision step (player.js), so a jump never passes
// a fence or a house: blocked, the dog stops horizontally and comes down. Landing is on the walk
// surface height at the landing point, and the body never goes below it in the air.
// No double jump: a jump starts only on the ground, after JUMP.cooldown seconds since the landing.

export const JUMP = Object.freeze({
  height: .7, air: .55, crouch: .09, land: .2, cooldown: .25, minCarry: 1.6, airTurn: .25,
  // Body pitch (rad, nose up +) at take-off and before the touch-down; squash 0..1 of the crouch
  // and of a landing at full fall speed.
  pitchUp: .32, pitchDown: -.3, crouchSquash: .55, landSquash: .8,
});

// Take-off vertical speed and gravity of the arc: apex `height`, `air` seconds over flat ground.
export function jumpBallistics(J = JUMP) {
  const g = 8 * J.height / (J.air * J.air);
  return { vy: g * J.air / 2, gravity: g };
}

// Horizontal carry speed (m/s) at take-off: the ground speed, at least minCarry with a direction held.
export function takeoffCarry(speed, wantsMove, J = JUMP) {
  const s = Math.max(0, Number.isFinite(speed) ? speed : 0);
  return wantsMove ? Math.max(J.minCarry, s) : s;
}

export function createJumpState() {
  // phase: 'ground' | 'crouch' | 'air' | 'land'. lift: body height above the surface below (m).
  return { phase: 'ground', t: 0, vy: 0, carry: 0, cooldown: 0, lift: 0, fall: 0, pitch: 0, tuck: 0, squash: 0, landed: false };
}

// Asks for a jump; true when it starts (on the ground and off cooldown).
export function requestJump(j) {
  if (j.phase !== 'ground' || j.cooldown > 0) return false;
  j.phase = 'crouch'; j.t = 0; j.landed = false;
  return true;
}

// One step of the vertical motion. y: current body height (m); surface: walk surface height under
// the dog now; speed: horizontal ground speed now; wantsMove: a direction held.
// -> y for this step (finite, never below `surface` in the air). Sets j.landed on the touch-down step
// (j.fall: the vertical speed there, m/s, for the thump).
export function stepJump(j, dt, y, surface, { speed = 0, wantsMove = false } = {}, J = JUMP) {
  j.landed = false;
  if (!(dt > 0)) return y;
  j.cooldown = Math.max(0, j.cooldown - dt);
  // jumpBallistics inline (no object per step).
  const gravity = 8 * J.height / (J.air * J.air), vy0 = gravity * J.air / 2;
  if (j.phase === 'crouch') {
    j.t += dt;
    const u = Math.min(1, j.t / J.crouch);
    j.squash = J.crouchSquash * Math.sin(u * Math.PI / 2);
    j.pitch = -.05 * u; j.tuck = 0; j.lift = 0;
    if (j.t >= J.crouch) {
      j.phase = 'air'; j.t = 0; j.vy = vy0; j.carry = takeoffCarry(speed, wantsMove, J);
    }
    return surface;
  }
  if (j.phase === 'air') {
    j.t += dt;
    let next = y + j.vy * dt - .5 * gravity * dt * dt;
    j.vy -= gravity * dt;
    if (next <= surface && j.vy < 0) {
      // Touch-down on the surface at the landing point.
      j.fall = -j.vy; j.phase = 'land'; j.t = 0; j.vy = 0; j.lift = 0; j.landed = true;
      j.squash = J.landSquash * Math.min(1, j.fall / vy0); j.pitch = J.pitchDown * .5; j.tuck = 0;
      return surface;
    }
    next = Math.max(next, surface);
    j.lift = next - surface;
    // Nose up at take-off, level at the apex, down before the touch-down; legs tucked in between.
    const k = Math.max(-1, Math.min(1, j.vy / vy0));
    j.pitch = k >= 0 ? J.pitchUp * k : -J.pitchDown * k;
    j.tuck = Math.min(1, j.t / .1) * (k > -.55 ? 1 : Math.max(.25, 1 - (-.55 - k) / .45 * .75));
    j.squash = Math.max(0, j.squash - dt * 8) * (j.t < .12 ? 1 : 0);
    return next;
  }
  if (j.phase === 'land') {
    j.t += dt;
    const u = Math.min(1, j.t / J.land), peak = J.landSquash * Math.min(1, j.fall / vy0);
    j.squash = peak * (1 - u) * (1 - u);
    j.pitch = J.pitchDown * .5 * (1 - u);
    if (u >= 1) { j.phase = 'ground'; j.t = 0; j.squash = 0; j.pitch = 0; j.cooldown = J.cooldown; }
    return surface;
  }
  j.squash = 0; j.pitch = 0; j.tuck = 0; j.lift = 0;
  return y;
}

export const inAir = j => j.phase === 'air';
