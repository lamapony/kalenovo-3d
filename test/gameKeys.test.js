import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createWalkControls } from '../src/controls.js';
import { createLife } from '../src/life/index.js';
import { helpGate } from '../src/help.js';

const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } };
const flat = () => 0;

// Minimal DOM: document, window, canvas and the help <dialog>, each keeping its listeners.
function fakeDom() {
  const target = extra => { const listeners = {}; return { listeners, addEventListener: (t, f) => { (listeners[t] ??= []).push(f); }, ...extra }; };
  const dialog = { open: false };
  const enter = target({});
  const classes = new Set(), body = { classes, classList: { add: c => classes.add(c), toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c), on) } };
  const doc = target({ body, visibilityState: 'visible', pointerLockElement: null,
    querySelector: s => (s === '#help-panel' ? dialog : s === '#enter' ? enter : null),
    createElement: () => ({ addEventListener() {}, style: {}, classList: { toggle() {} }, setAttribute() {}, append() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) }) });
  class HTMLButtonElement {}
  const win = target({ HTMLButtonElement, matchMedia: () => ({ matches: false }) });
  const canvas = target({ locks: 0, focus() {}, setPointerCapture() {}, requestPointerLock() { this.locks++; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), parentElement: { append() {}, contains: () => false } });
  const fire = (on, type, e = {}) => {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, repeat: false, target: canvas, ...e };
    for (const f of on.listeners[type] ?? []) f(event);
    return event;
  };
  const key = (code, type = 'keydown') => fire(doc, type, { code });
  return { doc, win, canvas, dialog, enter, fire, key };
}

const walker = dom => {
  const camera = new THREE.PerspectiveCamera();
  const controls = createWalkControls(camera, dom.canvas, meta, flat, [], { doc: dom.doc, win: dom.win });
  return { camera, controls, moved: () => Math.hypot(camera.position.x, camera.position.z) };
};
const dog = dom => {
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, ground: flat, loadDogModel: () => null });
  const camera = new THREE.PerspectiveCamera();
  const controls = life.createControls(camera, dom.canvas, { doc: dom.doc, win: dom.win });
  const start = { ...controls.player.state };
  return { camera, controls, moved: () => Math.hypot(controls.player.state.x - start.x, controls.player.state.z - start.z) };
};

for (const [name, make] of [['walker', walker], ['dog', dog]]) {
  test(`${name}: game keys do nothing while the help panel is open, arrows and Space scroll it`, () => {
    const dom = fakeDom(), it = make(dom);
    dom.dialog.open = true;
    for (const code of ['KeyW', 'ArrowUp', 'ShiftLeft']) dom.key(code);
    for (let i = 0; i < 30; i++) it.controls.update(1 / 30);
    assert.ok(it.moved() < 1e-6, `moved ${it.moved()}`);
    for (const code of ['ArrowDown', 'ArrowUp', 'Space']) assert.equal(dom.key(code).defaultPrevented, false, code);
    // Closed again: the same keys walk and arrows do not scroll the page.
    dom.dialog.open = false;
    assert.equal(dom.key('ArrowUp').defaultPrevented, true);
    for (let i = 0; i < 30; i++) it.controls.update(1 / 30);
    assert.ok(it.moved() > .5, `moved ${it.moved()}`);
  });

  test(`${name}: a refused pointer lock shows the press-and-drag hint until a lock succeeds`, async () => {
    const dom = fakeDom(), it = make(dom);
    assert.ok(!dom.doc.body.classes.has('nolock'));
    dom.fire(dom.doc, 'pointerlockerror');
    assert.ok(dom.doc.body.classes.has('nolock'), 'pointerlockerror');
    dom.doc.pointerLockElement = dom.canvas;
    dom.fire(dom.doc, 'pointerlockchange');
    assert.ok(!dom.doc.body.classes.has('nolock'), 'locked');
    assert.ok(dom.doc.body.classes.has('locked'));
    dom.doc.pointerLockElement = null;
    dom.fire(dom.doc, 'pointerlockchange');
    // requestPointerLock rejects (or is missing): the same hint, no throw from the play button.
    dom.canvas.requestPointerLock = () => Promise.reject(new Error('denied'));
    await it.controls.lock();
    assert.ok(dom.doc.body.classes.has('nolock'), 'rejected request');
    dom.doc.body.classes.delete('nolock');
    dom.canvas.requestPointerLock = undefined;
    await it.controls.lock();
    assert.ok(dom.doc.body.classes.has('nolock'), 'no pointer lock API');
  });

  test(`${name}: keys held when the help panel opens are released`, () => {
    const dom = fakeDom(), it = make(dom);
    dom.key('KeyW');
    it.controls.update(1 / 30);
    dom.dialog.open = true;
    for (let i = 0; i < 5; i++) it.controls.update(1 / 30); // the walker stops at once, the dog slows down
    const held = it.moved();
    for (let i = 0; i < 30; i++) it.controls.update(1 / 30);
    dom.dialog.open = false;
    for (let i = 0; i < 30; i++) it.controls.update(1 / 30);
    assert.ok(it.moved() - held < .6, `kept walking ${it.moved() - held}`);
  });

  test(`${name}: R does not return to the start while the help panel is open`, () => {
    const dom = fakeDom(), it = make(dom);
    dom.key('KeyW');
    for (let i = 0; i < 30; i++) it.controls.update(1 / 30);
    dom.key('KeyW', 'keyup');
    for (let i = 0; i < 30; i++) it.controls.update(1 / 30);
    const away = it.moved();
    dom.dialog.open = true;
    dom.key('KeyR');
    assert.ok(Math.abs(it.moved() - away) < 1e-6);
    dom.dialog.open = false;
    dom.key('KeyR');
    assert.ok(it.moved() < away);
  });
}

for (const [name, make] of [['walker', walker], ['dog', dog]]) {
  const finger = (dom, type, id, x, y) => dom.fire(type === 'pointerdown' ? dom.canvas : dom.win, type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: y });
  const run = (it, n) => { for (let i = 0; i < n; i++) it.controls.update(1 / 30); };

  test(`${name}: a held touch stick stops when the help panel opens and does not resume after it closes`, () => {
    const dom = fakeDom(), it = make(dom);
    finger(dom, 'pointerdown', 1, 100, 500);
    finger(dom, 'pointermove', 1, 100, 400); // full forward
    run(it, 30);
    assert.ok(it.moved() > .5, `moved ${it.moved()}`);
    dom.dialog.open = true;
    run(it, 40); // the walker stops at once, a galloping dog within a second
    const held = it.moved();
    finger(dom, 'pointermove', 1, 100, 380); // the finger is still down behind the panel
    run(it, 30);
    assert.ok(it.moved() - held < 1e-6, `walked behind the panel ${it.moved() - held}`);
    dom.dialog.open = false;
    finger(dom, 'pointermove', 1, 100, 390);
    run(it, 30);
    assert.ok(it.moved() - held < 1e-6, `resumed ${it.moved() - held}`);
    // A fresh touch walks again.
    finger(dom, 'pointerup', 1, 100, 390);
    finger(dom, 'pointerdown', 2, 100, 500);
    finger(dom, 'pointermove', 2, 100, 400);
    run(it, 30);
    assert.ok(it.moved() - held > 1, `fresh touch moved ${it.moved() - held}`);
  });

  test(`${name}: touch look is inert while the help panel is open`, () => {
    const dom = fakeDom(), it = make(dom);
    finger(dom, 'pointerdown', 4, 600, 300);
    finger(dom, 'pointermove', 4, 620, 300);
    run(it, 1);
    const turned = it.camera.quaternion.clone();
    dom.dialog.open = true;
    finger(dom, 'pointermove', 4, 700, 260);
    run(it, 1);
    dom.dialog.open = false;
    finger(dom, 'pointermove', 4, 780, 220);
    run(it, 1);
    assert.ok(turned.angleTo(it.camera.quaternion) < 1e-6, `turned ${turned.angleTo(it.camera.quaternion)}`);
  });
}

for (const [name, make] of [['walker', walker], ['dog', dog]]) {
  test(`${name}: a finger on «Начать прогулку» starts touch mode without pointer lock (touch laptop, iPad with trackpad)`, async () => {
    const dom = fakeDom(), it = make(dom); // fine primary pointer: no touch mode yet
    dom.fire(dom.enter, 'pointerdown', { pointerType: 'touch' });
    await it.controls.lock();
    assert.equal(dom.canvas.locks, 0);
    assert.ok(dom.doc.body.classes.has('touch') && dom.doc.body.classes.has('playing'));
  });

  test(`${name}: a mouse click on «Начать прогулку» still locks the pointer, also after touch mode`, async () => {
    const dom = fakeDom(), it = make(dom);
    dom.fire(dom.enter, 'pointerdown', { pointerType: 'mouse' });
    await it.controls.lock();
    assert.equal(dom.canvas.locks, 1);
    assert.equal(dom.doc.body.classes.has('playing'), false);
    dom.fire(dom.enter, 'pointerdown', { pointerType: 'touch' });
    await it.controls.lock();
    assert.equal(dom.canvas.locks, 1);
    dom.fire(dom.enter, 'pointerdown', { pointerType: 'mouse' });
    await it.controls.lock();
    assert.equal(dom.canvas.locks, 2);
    // Keyboard start (no press): keeps the touch mode the device is in.
    await it.controls.lock();
    assert.equal(dom.canvas.locks, 2);
  });
}

test('helpGate follows the help panel and is false without one', () => {
  const dom = fakeDom(), open = helpGate({ doc: dom.doc });
  assert.equal(open(), false);
  dom.dialog.open = true;
  assert.equal(open(), true);
  assert.equal(helpGate({ doc: { querySelector: () => null } })(), false);
});
