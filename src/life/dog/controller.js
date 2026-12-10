// Third-person controls for the player dog: same interface as createWalkControls
// (reset, lock, update(dt)). Mouse look by pointer lock or drag orbits the camera, WASD moves
// relative to the camera yaw, Shift gallops, C toggles a calm walk, B (or the phone's bark
// button) barks, Space (or the phone's jump button) jumps, R resets, the wheel zooms. The camera keeps clear of fences and houses and drops to the dog's eyes when
// there is no room behind it.
import { ORBIT, targetAboveBack, orbitOffset, createRayIndex, castCameraRay, resolveDistance } from './camera.js';
import { smoothDamp, damp, inputDirection, followHeight } from './motion.js';
import { createTouchControls } from '../../touchControls.js';
import { helpGate } from '../../help.js';

const LOOK = .0022, START_YAW = 1.75;
// Share of the jump height the orbit target follows.
const JUMP_FOLLOW = .55;

export function createDogControls(camera, canvas, { player, meta, ground, rects = [], fences = [], inspect, onReset, dog, doc = globalThis.document, win = globalThis.window } = {}) {
  const keys = new Set(), rayIndex = createRayIndex(rects, fences), helpOpen = helpGate({ doc });
  const backHeight = (dog?.heightM ?? .55), eyeHeight = backHeight * 1.24, headReach = (dog?.lengthM ?? .65) * .62;
  const cam = { yaw: START_YAW, pitch: ORBIT.pitch, wanted: ORBIT.distance, distance: ORBIT.distance, eye: false };
  const target = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  // Camera floor over the walk surface, eased over its steps like the dog's body.
  const floor = { y: NaN, v: 0 };
  let dragging = false, pointerId = null, walk = false, barkQueued = false, jumpQueued = false, touch = null;

  function snapTarget() {
    const s = player.state;
    Object.assign(target, { x: s.x, y: s.y + backHeight + targetAboveBack(cam.distance), z: s.z, vx: 0, vy: 0, vz: 0 });
  }
  function reset() {
    keys.clear(); walk = false;
    const spawn = meta.defaultSpawn;
    if (inspect) {
      // ?cam= with the dog: the dog stands at the inspection point facing its yaw, camera behind.
      const yaw = inspect.yaw * Math.PI / 180;
      player.place(inspect.x, inspect.z, yaw);
      cam.yaw = yaw; cam.pitch = ORBIT.pitch + inspect.pitch * Math.PI / 180;
    } else {
      // The camera starts near today's walker start, the dog a few steps ahead of it.
      const ahead = player.probe(spawn.x, spawn.z, START_YAW, ORBIT.distance * Math.cos(ORBIT.pitch));
      player.place(ahead.x, ahead.z, START_YAW);
      cam.yaw = START_YAW; cam.pitch = ORBIT.pitch;
    }
    cam.wanted = cam.distance = ORBIT.distance;
    snapTarget(); placeCamera(0); onReset?.();
  }
  function look(dx, dy) {
    cam.yaw -= dx * LOOK;
    cam.pitch = Math.max(ORBIT.minPitch, Math.min(ORBIT.maxPitch, cam.pitch - dy * LOOK));
  }
  function placeCamera(dt) {
    const s = player.state;
    // In a jump the orbit target rises only part of the way (JUMP_FOLLOW) and settles slower, so
    // the arc reads on screen and the camera does not bounce.
    const lift = s.lift ?? 0, goalY = s.y - lift * (1 - JUMP_FOLLOW) + backHeight + targetAboveBack(cam.distance);
    if (dt > 0) {
      [target.x, target.vx] = smoothDamp(target.x, s.x, target.vx, ORBIT.follow, dt);
      [target.y, target.vy] = smoothDamp(target.y, goalY, target.vy, lift > 0 ? ORBIT.follow * 2 : ORBIT.follow, dt);
      [target.z, target.vz] = smoothDamp(target.z, s.z, target.vz, ORBIT.follow, dt);
    }
    const off = orbitOffset(cam.yaw, cam.pitch, 1), flat = Math.hypot(off[0], off[2]) || 1e-6;
    const hx = s.x - Math.sin(s.heading) * headReach, hz = s.z - Math.cos(s.heading) * headReach;
    // 2D ray from the dog's head to the wanted camera spot (plus the near-plane margin).
    const ux = off[0] / flat, uz = off[2] / flat, reach = cam.wanted * flat + .2;
    const ex = target.x + ux * reach, ez = target.z + uz * reach, span = Math.hypot(ex - hx, ez - hz) || 1e-6;
    const free = castCameraRay(rayIndex, hx, hz, ex, ez);
    // Free length measured back along the camera direction from the orbit target.
    const along = (hx + (ex - hx) * free / span - target.x) * ux + (hz + (ez - hz) * free / span - target.z) * uz;
    const { distance, eye } = resolveDistance(cam.wanted, Math.max(0, (along - .2) / flat));
    // Pull in at once, ease back out.
    cam.distance = distance < cam.distance || dt === 0 ? distance : damp(cam.distance, distance, .35, dt);
    cam.eye = eye;
    if (eye) {
      camera.position.set(s.x - Math.sin(s.heading) * headReach * .8, s.y + eyeHeight, s.z - Math.cos(s.heading) * headReach * .8);
    } else {
      const o = orbitOffset(cam.yaw, cam.pitch, cam.distance);
      camera.position.set(target.x + o[0], target.y + o[1], target.z + o[2]);
      const wanted = ground(camera.position.x, camera.position.z) + ORBIT.groundClearance;
      [floor.y, floor.v] = dt > 0 ? followHeight(floor.y, floor.v, wanted, dt) : [wanted, 0];
      camera.position.y = Math.max(camera.position.y, floor.y);
    }
    camera.rotation.order = 'YXZ';
    camera.rotation.set(cam.pitch, cam.yaw, 0);
    camera.quaternion.setFromEuler(camera.rotation);
  }

  if (canvas && doc && win) {
    // Touch: stick and drag to look (touchControls.js); the mouse handlers below skip touch.
    touch = createTouchControls(canvas, { onLook: look, paused: helpOpen, doc, win });
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.pointerType === 'touch') return;
      canvas.focus();
      if (doc.pointerLockElement === canvas) return;
      dragging = true; pointerId = event.pointerId; canvas.setPointerCapture(event.pointerId);
    });
    const release = () => { dragging = false; pointerId = null; };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('lostpointercapture', release);
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      cam.wanted = Math.max(ORBIT.minDistance, Math.min(ORBIT.maxDistance, cam.wanted * Math.exp(event.deltaY * .0012)));
    }, { passive: false });
    doc.addEventListener('pointermove', event => {
      if (doc.pointerLockElement === canvas || (dragging && event.pointerId === pointerId)) look(event.movementX, event.movementY);
    });
    doc.addEventListener('pointerlockchange', () => {
      dragging = false; keys.clear(); doc.body.classList.toggle('locked', doc.pointerLockElement === canvas);
      if (doc.pointerLockElement === canvas) doc.body.classList.toggle('nolock', false);
    });
    // Lock refused (Esc a moment ago, iframe, browser policy): the mouse hint shows a press and drag.
    doc.addEventListener('pointerlockerror', () => doc.body.classList.toggle('nolock', true));
    doc.addEventListener('keydown', event => {
      if (helpOpen()) return; // the help panel keeps arrows and Space for scrolling
      if (event.target instanceof win.HTMLButtonElement && ['Enter', 'Space'].includes(event.code)) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) event.preventDefault();
      keys.add(event.code);
      if (event.repeat) return;
      if (event.code === 'KeyR') reset();
      if (event.code === 'KeyB') barkQueued = true;
      if (event.code === 'Space') jumpQueued = true;
      if (event.code === 'KeyC') walk = !walk;
    });
    doc.addEventListener('keyup', event => keys.delete(event.code));
    // Phone bark button (#bark, shown by style.css for the dog on touch while walking): the same
    // bark as B, on the press itself (no wait for the lift). It is not part of the canvas, so its
    // finger never reaches the stick or the look tracker; preventDefault keeps focus and the
    // emulated mouse events away. A click without a pointer press (Enter or Space on the focused
    // button, assistive tech: detail 0) barks too; the click after a press does not bark twice.
    const barkButton = doc.querySelector?.('#bark');
    barkButton?.addEventListener('pointerdown', event => {
      if (event.button > 0) return;
      event.preventDefault();
      if (!helpOpen()) barkQueued = true;
    });
    barkButton?.addEventListener('click', event => { if (event.detail === 0 && !helpOpen()) barkQueued = true; });
    barkButton?.addEventListener('contextmenu', event => event.preventDefault());
    // Phone jump button (#jump, beside #bark, same rules): jumps on the press.
    const jumpButton = doc.querySelector?.('#jump');
    jumpButton?.addEventListener('pointerdown', event => {
      if (event.button > 0) return;
      event.preventDefault();
      if (!helpOpen()) jumpQueued = true;
    });
    jumpButton?.addEventListener('click', event => { if (event.detail === 0 && !helpOpen()) jumpQueued = true; });
    jumpButton?.addEventListener('contextmenu', event => event.preventDefault());
    win.addEventListener('blur', () => { keys.clear(); release(); });
    doc.addEventListener('visibilitychange', () => keys.clear());
  }
  reset();
  return {
    reset, player, camera: cam,
    async lock() {
      if (touch?.startsTouch()) { touch.start(); return; }
      canvas.focus();
      try {
        if (!canvas.requestPointerLock) throw new Error('Pointer lock unavailable');
        await canvas.requestPointerLock();
      } catch { doc.body.classList.toggle('nolock', true); } // dragging with the mouse still orbits
    },
    update(dt) {
      if (helpOpen()) keys.clear(); // keys held when the help panel opened (touch pauses itself)
      let forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
      let side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
      let run = keys.has('ShiftLeft') || keys.has('ShiftRight'), calm = walk;
      if (!forward && !side && touch?.enabled) {
        // Analog stick: small deflection walks, full deflection gallops.
        const stick = touch.drive();
        if (stick.magnitude) { forward = stick.forward; side = stick.side; run = stick.sprint; calm = walk || stick.gentle; }
      }
      player.step(dt, { dir: inputDirection(forward, side, cam.yaw), run, walk: calm, bark: barkQueued, jump: jumpQueued });
      barkQueued = false; jumpQueued = false;
      placeCamera(dt);
    },
  };
}
