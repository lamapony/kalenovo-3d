import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { JUMP, jumpBallistics, takeoffCarry, createJumpState, requestJump, stepJump } from '../src/life/dog/jump.js';
import { createDogPlayer } from '../src/life/dog/player.js';
import { createLife } from '../src/life/index.js';
import { createWalkControls } from '../src/controls.js';

const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } };
const flat = () => 0;
const H = 1 / 60;
const run = (player, seconds, input) => { for (let t = 0; t < seconds - 1e-9; t += H) player.step(H, input); };

test('jump arc: about 0.7 m high and 0.55 s in the air over flat ground', () => {
  const { vy, gravity } = jumpBallistics();
  assert.ok(Math.abs(vy * vy / (2 * gravity) - JUMP.height) < 1e-9);
  assert.ok(Math.abs(2 * vy / gravity - JUMP.air) < 1e-9);
  const j = createJumpState();
  assert.equal(requestJump(j), true);
  let y = 0, apex = 0, air = 0, crouch = 0;
  for (let i = 0; i < 120 && !j.landed; i++) {
    const was = j.phase;
    y = stepJump(j, H, y, 0);
    if (was === 'crouch') crouch += H;
    if (j.phase === 'air' || j.landed) air += H;
    apex = Math.max(apex, y);
    assert.ok(y >= 0);
  }
  assert.ok(j.landed && j.phase === 'land');
  assert.ok(apex > .66 && apex <= .7 + 1e-9, `apex ${apex}`);
  assert.ok(Math.abs(air - JUMP.air) < .05, `air ${air}`);
  assert.ok(Math.abs(crouch - JUMP.crouch) < 2 * H);
  assert.ok(j.fall >= vy - .05 && j.fall < vy + gravity * H + .05, `fall ${j.fall}`); // within one step
});

test('jump: no double jump, a short cooldown after the landing', () => {
  const j = createJumpState();
  requestJump(j);
  let y = 0;
  y = stepJump(j, H, y, 0);
  assert.equal(requestJump(j), false); // crouching
  while (j.phase !== 'air') y = stepJump(j, H, y, 0);
  assert.equal(requestJump(j), false); // in the air
  while (j.phase !== 'ground') { y = stepJump(j, H, y, 0); assert.equal(requestJump(j) && j.phase !== 'ground', false); }
  assert.ok(j.cooldown > 0);
  assert.equal(requestJump(j), false);
  for (let t = 0; t < JUMP.cooldown + H; t += H) y = stepJump(j, H, y, 0);
  assert.equal(requestJump(j), true);
});

test('jump: lands on the surface at the landing point and never goes below it', () => {
  // A 0.3 m curb rises under the arc after 0.2 s, then a dip: the body stays on or above it.
  const j = createJumpState();
  requestJump(j);
  let y = 0, t = 0, min = Infinity;
  const surface = time => (time > .2 ? .3 : 0);
  while (!j.landed && t < 2) {
    t += H;
    const s = surface(t);
    y = stepJump(j, H, y, s);
    min = Math.min(min, y - s);
  }
  assert.ok(j.landed);
  assert.ok(min >= -1e-9, `clearance ${min}`);
  assert.equal(y, .3);
  // A surface higher than the whole arc: lands at once on the way down (no tunnelling).
  const k = createJumpState();
  requestJump(k);
  let z = 0;
  for (let i = 0; i < 100 && !k.landed; i++) { z = stepJump(k, H, z, i > 8 ? 2 : 0); assert.ok(i <= 8 || z >= 2); }
  assert.ok(k.landed && z === 2);
});

test('jump pose: crouch squash, nose up at take-off, legs tucked, nose down before landing, landing squash', () => {
  const j = createJumpState();
  requestJump(j);
  let y = 0;
  const seen = { crouch: 0, up: 0, down: 0, tuck: 0, land: 0 };
  for (let i = 0; i < 100; i++) {
    const phase = j.phase;
    y = stepJump(j, H, y, 0);
    if (phase === 'crouch') seen.crouch = Math.max(seen.crouch, j.squash);
    if (j.phase === 'air') { seen.up = Math.max(seen.up, j.pitch); seen.down = Math.min(seen.down, j.pitch); seen.tuck = Math.max(seen.tuck, j.tuck); }
    if (j.phase === 'land') seen.land = Math.max(seen.land, j.squash);
  }
  assert.ok(seen.crouch > .4 && seen.up > .25 && seen.down < -.2 && seen.tuck > .95 && seen.land > .5, JSON.stringify(seen));
  assert.equal(j.phase, 'ground');
  assert.equal(j.squash, 0); assert.equal(j.pitch, 0); assert.equal(j.tuck, 0);
});

test('take-off carry: the ground speed, at least a little with a direction held', () => {
  assert.equal(takeoffCarry(0, false), 0);
  assert.equal(takeoffCarry(0, true), JUMP.minCarry);
  assert.equal(takeoffCarry(8, true), 8);
  assert.equal(takeoffCarry(NaN, false), 0);
});

test('player dog: Space jumps, a gallop carries further than a trot, lands with an event', () => {
  const carry = input => {
    const p = createDogPlayer({ meta, ground: flat });
    p.place(0, 0, 0);
    run(p, 2, input);
    const z0 = p.state.z, lands = [];
    p.on('land', e => lands.push(e.fall));
    p.step(H, { ...input, jump: true });
    let maxY = 0, steps = 0;
    while (p.state.jump.phase !== 'ground' && steps++ < 200) { p.step(H, input); maxY = Math.max(maxY, p.state.y); }
    assert.equal(lands.length, 1);
    assert.ok(maxY > .65 && maxY < .71, `apex ${maxY}`);
    return z0 - p.state.z;
  };
  const trot = carry({ dir: { x: 0, z: -1 } }), gallop = carry({ dir: { x: 0, z: -1 }, run: true });
  assert.ok(gallop > trot * 1.8, `trot ${trot} gallop ${gallop}`);
  // Standing still: straight up and down.
  const p = createDogPlayer({ meta, ground: flat });
  p.place(3, 4, 0);
  p.step(H, { jump: true });
  run(p, 1, {});
  assert.ok(Math.hypot(p.state.x - 3, p.state.z - 4) < 1e-9 && p.state.y === 0);
});

test('player dog: a jump never crosses a fence, the dog stops horizontally and lands', () => {
  const p = createDogPlayer({ meta, ground: flat, fences: [{ a: [-5, -1.5], b: [5, -1.5] }] });
  p.place(0, 0, 0);
  run(p, .3, { dir: { x: 0, z: -1 }, run: true });
  p.step(H, { dir: { x: 0, z: -1 }, run: true, jump: true });
  run(p, 1.2, { dir: { x: 0, z: -1 }, run: true });
  assert.ok(p.state.z > -1.5, `z ${p.state.z}`);
  assert.equal(p.state.jump.phase === 'air', false);
  assert.ok(Math.abs(p.state.y) < 1e-9);
});

test('player dog: the instance carries tuck and squash; clearance over a sloped surface stays >= 0', () => {
  const slope = (x, z) => -z * .1; // rising forward (-z)
  const p = createDogPlayer({ meta, ground: slope });
  p.place(0, 0, 0);
  run(p, 1, { dir: { x: 0, z: -1 } });
  p.step(H, { dir: { x: 0, z: -1 }, jump: true });
  let tuck = 0, min = Infinity;
  for (let i = 0; i < 60; i++) {
    p.step(H, { dir: { x: 0, z: -1 } });
    const inst = p.instance({});
    tuck = Math.max(tuck, inst.tuck);
    min = Math.min(min, p.state.y - p.state.surfaceY);
  }
  assert.ok(tuck > .9);
  assert.ok(min >= -.02, `clearance ${min}`);
});

// Minimal DOM with the #jump button (as barkButton.test.js).
function fakeDom() {
  const target = extra => { const listeners = {}; return { listeners, addEventListener: (t, f) => { (listeners[t] ??= []).push(f); }, ...extra }; };
  const dialog = { open: false }, jump = target({}), bark = target({});
  const classes = new Set(), body = { classes, classList: { add: c => classes.add(c), toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c), on) } };
  const doc = target({ body, visibilityState: 'visible', pointerLockElement: null,
    querySelector: s => ({ '#help-panel': dialog, '#jump': jump, '#bark': bark })[s] ?? null,
    createElement: () => ({ addEventListener() {}, style: {}, classList: { toggle() {} }, setAttribute() {}, append() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) }) });
  class HTMLButtonElement {}
  const win = target({ HTMLButtonElement, matchMedia: () => ({ matches: true }) });
  const canvas = target({ focus() {}, setPointerCapture() {}, requestPointerLock() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 800 }), parentElement: { append() {}, contains: () => false } });
  const fire = (on, type, e = {}) => {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, button: 0, ...e };
    for (const f of on.listeners[type] ?? []) f(event);
    return event;
  };
  return { doc, win, canvas, dialog, jump, fire };
}

test('jump button and Space: the dog jumps once per press, not while the help panel is open', () => {
  const dom = fakeDom();
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, ground: flat, loadDogModel: () => null });
  const controls = life.createControls(new THREE.PerspectiveCamera(), dom.canvas, { doc: dom.doc, win: dom.win });
  const jumps = [];
  controls.player.on('jump', e => jumps.push(e));
  const step = (seconds = H) => { for (let t = 0; t < seconds - 1e-9; t += H) controls.update(H); };
  assert.equal(dom.fire(dom.jump, 'pointerdown', { pointerType: 'touch', pointerId: 3 }).defaultPrevented, true);
  step();
  assert.equal(jumps.length, 1);
  step(1.2);
  dom.fire(dom.doc, 'keydown', { code: 'Space', repeat: false, target: dom.canvas });
  step();
  assert.equal(jumps.length, 2);
  step(1.2);
  dom.dialog.open = true;
  dom.fire(dom.jump, 'pointerdown', { pointerType: 'touch', pointerId: 4 });
  dom.fire(dom.doc, 'keydown', { code: 'Space', repeat: false, target: dom.canvas });
  step();
  assert.equal(jumps.length, 2);
});

test('jump: the camera follows the arc smoothly (no frame-to-frame jerk)', () => {
  const dom = fakeDom(), camera = new THREE.PerspectiveCamera();
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, ground: flat, loadDogModel: () => null });
  const controls = life.createControls(camera, dom.canvas, { doc: dom.doc, win: dom.win });
  for (let i = 0; i < 30; i++) controls.update(H);
  dom.fire(dom.doc, 'keydown', { code: 'Space', repeat: false, target: dom.canvas });
  let prev = camera.position.y, prevV = 0, maxAccel = 0, rise = 0;
  const y0 = camera.position.y;
  for (let i = 0; i < 90; i++) {
    controls.update(H);
    const v = (camera.position.y - prev) / H;
    if (i > 0) maxAccel = Math.max(maxAccel, Math.abs(v - prevV) / H);
    rise = Math.max(rise, camera.position.y - y0);
    prev = camera.position.y; prevV = v;
  }
  assert.ok(rise > .1 && rise < .6, `rise ${rise}`);
  assert.ok(maxAccel < 60, `camera accel ${maxAccel}`);
});

test('walker: Space jumps the camera on a short arc and lands on the ground, collisions unchanged', () => {
  const dom = fakeDom(), camera = new THREE.PerspectiveCamera(), lands = [];
  const hill = x => .05 * x;
  const controls = createWalkControls(camera, dom.canvas, meta, hill, [], { doc: dom.doc, win: dom.win, onLand: e => lands.push(e) });
  controls.update(H);
  const eye = camera.position.y - hill(camera.position.x, camera.position.z);
  dom.fire(dom.doc, 'keydown', { code: 'Space', repeat: false, target: dom.canvas });
  let top = 0;
  for (let i = 0; i < 90; i++) {
    controls.update(H);
    const g = hill(camera.position.x, camera.position.z);
    top = Math.max(top, camera.position.y - g - eye);
    assert.ok(camera.position.y - g >= eye - .2);
  }
  assert.ok(top > .4 && top < .5, `top ${top}`);
  assert.equal(lands.length, 1);
  assert.ok(Math.abs(camera.position.y - hill(camera.position.x, camera.position.z) - eye) < 1e-9);
});

test('walker intent: the wanted way (m/s) while a key is held, kept while a body blocks it (cows and horses step aside from a push), 0 at rest', () => {
  const dom = fakeDom(), camera = new THREE.PerspectiveCamera();
  // A body right in front: every point but where the walker stands is blocked.
  let x0 = NaN, z0 = NaN;
  const controls = createWalkControls(camera, dom.canvas, meta, flat, [], { doc: dom.doc, win: dom.win, dynamicBlockers: (x, z) => Math.hypot(x - x0, z - z0) > 1e-9 });
  controls.update(H);
  x0 = camera.position.x; z0 = camera.position.z;
  assert.deepEqual([controls.intent.vx, controls.intent.vz], [0, 0]);
  dom.fire(dom.doc, 'keydown', { code: 'KeyW', repeat: false, target: dom.canvas });
  for (let i = 0; i < 10; i++) controls.update(H);
  assert.equal(Math.hypot(camera.position.x - x0, camera.position.z - z0), 0, 'blocked');
  // Where the camera looks (level), at the walk speed 3.4 m/s.
  const f = camera.getWorldDirection(new THREE.Vector3()), l = Math.hypot(f.x, f.z);
  assert.ok(Math.abs(controls.intent.vx - 3.4 * f.x / l) < 1e-6 && Math.abs(controls.intent.vz - 3.4 * f.z / l) < 1e-6, `${controls.intent.vx}, ${controls.intent.vz}`);
  dom.fire(dom.doc, 'keyup', { code: 'KeyW', target: dom.canvas });
  controls.update(H);
  assert.deepEqual([controls.intent.vx, controls.intent.vz], [0, 0]);
});

test('walker on touch: the #jump button jumps on the press (preventDefault), a detail-0 click too, not while help is open; the stick never sees it', () => {
  const dom = fakeDom(), camera = new THREE.PerspectiveCamera(), lands = [];
  const controls = createWalkControls(camera, dom.canvas, meta, flat, [], { doc: dom.doc, win: dom.win, onLand: e => lands.push(e) });
  const air = () => { let top = 0; for (let i = 0; i < 60; i++) { controls.update(H); top = Math.max(top, controls.lift); } return top; };
  controls.update(H);
  const press = dom.fire(dom.jump, 'pointerdown', { pointerType: 'touch', pointerId: 7 });
  assert.equal(press.defaultPrevented, true);
  assert.ok(air() > .4 && lands.length === 1, 'jumped on the press');
  // The click after a press (detail 1) does not jump twice; a keyboard or assistive click does.
  dom.fire(dom.jump, 'click', { detail: 1 });
  assert.equal(air(), 0);
  dom.fire(dom.jump, 'click', { detail: 0 });
  assert.ok(air() > .4 && lands.length === 2);
  // A right button press or the help panel open: nothing.
  dom.fire(dom.jump, 'pointerdown', { pointerType: 'mouse', button: 2 });
  assert.equal(air(), 0);
  dom.dialog.open = true;
  dom.fire(dom.jump, 'pointerdown', { pointerType: 'touch', pointerId: 8 });
  dom.fire(dom.jump, 'click', { detail: 0 });
  assert.equal(air(), 0);
  dom.dialog.open = false;
  // The button is not the canvas: its finger never starts the stick or a look.
  assert.equal(dom.jump.listeners.pointerdown.length, 1);
  assert.ok(!(dom.canvas.listeners.pointerdown ?? []).some(f => (dom.jump.listeners.pointerdown ?? []).includes(f)));
  assert.equal(dom.jump.listeners.contextmenu.length, 1);
});

test('walker jump button css: shown for the walker on touch in the bark corner, landscape rule, hidden by nohud; #bark stays dog-only', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const rule = sel => css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').find(r => r.split('{')[0].split(',').map(s => s.trim()).includes(sel))?.split('{')[1];
  const walker = rule('body.touch.playing:not(.dog) .jump-button'), dog = rule('body.touch.dog.playing .bark-button');
  assert.ok(walker && walker === dog, 'same size, look and corner as the dog\'s bark button');
  assert.match(walker, /right: calc\(48px \+ env\(safe-area-inset-right\)\); bottom: calc\(88px/);
  assert.match(css, /@media \(max-height: 500px\)[^@]*body\.touch\.playing:not\(\.dog\) \.jump-button \{ bottom: calc\(62px/);
  assert.match(css, /body\.nohud[^{]*\.bark-button[^{]*\{ display: none !important; \}/);
  // The dog's jump button keeps its spot left of the bark button; #bark shows only for the dog.
  assert.match(css, /body\.touch\.dog\.playing \.jump-button \{ right: calc\(124px/);
  assert.ok(!/:not\(\.dog\) \.bark-button/.test(css) && !/body\.touch\.playing \.bark-button/.test(css));
});

test('jump button markup: same look as bark, labelled, own icon', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(html, /<button id="jump" class="bark-button jump-button" type="button" aria-label="Прыжок"/);
  assert.match(html, /<symbol id="i-jump"/);
  assert.match(html, /<kbd>Space<\/kbd>/);
  assert.match(css, /body\.touch\.dog\.playing \.jump-button \{/);
});
