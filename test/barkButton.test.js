import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { createLife } from '../src/life/index.js';
import { createWalkControls } from '../src/controls.js';
import { createTouchTracker } from '../src/touchControls.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } };
const flat = () => 0;

// Minimal DOM: document, window, canvas, the help <dialog> and the #bark button, each keeping its listeners.
function fakeDom() {
  const target = extra => { const listeners = {}; return { listeners, addEventListener: (t, f) => { (listeners[t] ??= []).push(f); }, ...extra }; };
  const dialog = { open: false }, bark = target({}), enter = target({});
  const classes = new Set(), body = { classes, classList: { add: c => classes.add(c), toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c), on) } };
  const doc = target({ body, visibilityState: 'visible', pointerLockElement: null,
    querySelector: s => ({ '#help-panel': dialog, '#bark': bark, '#enter': enter })[s] ?? null,
    createElement: () => ({ addEventListener() {}, style: {}, classList: { toggle() {} }, setAttribute() {}, append() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) }) });
  class HTMLButtonElement {}
  const win = target({ HTMLButtonElement, matchMedia: () => ({ matches: true }) }); // a phone: coarse pointer
  const canvas = target({ focus() {}, setPointerCapture() {}, requestPointerLock() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 800 }), parentElement: { append() {}, contains: () => false } });
  const fire = (on, type, e = {}) => {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, button: 0, ...e };
    for (const f of on.listeners[type] ?? []) f(event);
    return event;
  };
  return { doc, win, canvas, dialog, bark, fire };
}

function dogWithBarks(dom) {
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, ground: flat, loadDogModel: () => null });
  const controls = life.createControls(new THREE.PerspectiveCamera(), dom.canvas, { doc: dom.doc, win: dom.win });
  const barks = [];
  controls.player.on('bark', e => barks.push(e));
  const run = (seconds = 1 / 30) => { for (let t = 0; t < seconds; t += 1 / 30) controls.update(1 / 30); };
  return { controls, barks, run };
}

test('bark button: a touch press barks like B, at once and once', () => {
  const dom = fakeDom(), dog = dogWithBarks(dom);
  const press = dom.fire(dom.bark, 'pointerdown', { pointerType: 'touch', pointerId: 7 });
  assert.equal(press.defaultPrevented, true); // no focus, no emulated mouse events
  dog.run();
  assert.equal(dog.barks.length, 1);
  // The click that follows the lift does not bark again.
  dom.fire(dom.bark, 'pointerup', { pointerType: 'touch', pointerId: 7 });
  dom.fire(dom.bark, 'click', { detail: 1 });
  dog.run(1);
  assert.equal(dog.barks.length, 1);
  // B on the keyboard is the same bark path.
  dom.fire(dom.doc, 'keydown', { code: 'KeyB', repeat: false, target: dom.canvas });
  dog.run();
  assert.equal(dog.barks.length, 2);
});

test('bark button: Enter or Space on the focused button (a click without a press) barks, the help panel blocks it', () => {
  const dom = fakeDom(), dog = dogWithBarks(dom);
  dom.fire(dom.bark, 'click', { detail: 0 });
  dog.run();
  assert.equal(dog.barks.length, 1);
  dog.run(1);
  dom.dialog.open = true;
  dom.fire(dom.bark, 'pointerdown', { pointerType: 'touch', pointerId: 2 });
  dom.fire(dom.bark, 'click', { detail: 0 });
  dog.run();
  assert.equal(dog.barks.length, 1);
  // A right mouse button press is not a bark; its menu stays shut over the button.
  dom.dialog.open = false;
  dom.fire(dom.bark, 'pointerdown', { pointerType: 'mouse', button: 2 });
  dog.run();
  assert.equal(dog.barks.length, 1);
  assert.equal(dom.fire(dom.bark, 'contextmenu').defaultPrevented, true);
});

test('bark button: its finger is not a canvas touch, the stick and look fingers keep working beside it', () => {
  const dom = fakeDom(), dog = dogWithBarks(dom);
  // The press goes to the button only: no listener on the canvas sees it, nothing walks.
  dom.fire(dom.bark, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 340, clientY: 700 });
  const start = { ...dog.controls.player.state };
  // A stick finger on the left half walks while the bark finger is still down.
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 80, clientY: 700 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 4, clientX: 80, clientY: 640 });
  dog.run(1);
  const moved = Math.hypot(dog.controls.player.state.x - start.x, dog.controls.player.state.z - start.z);
  assert.ok(moved > .5, `moved ${moved}`);
  assert.equal(dog.barks.length, 1);
  // The tracker gives the stick and the look half their own fingers (the button is outside both).
  const tracker = createTouchTracker();
  assert.equal(tracker.down(4, 80, 700, { width: 400 }), 'stick');
  assert.equal(tracker.down(5, 300, 300, { width: 400 }), 'look');
});

test('bark button: the walker binds nothing to it', () => {
  const dom = fakeDom();
  createWalkControls(new THREE.PerspectiveCamera(), dom.canvas, meta, flat, [], { doc: dom.doc, win: dom.win });
  assert.equal(Object.keys(dom.bark.listeners).length, 0);
});

test('bark button: own icon, Russian label and title, shown only for the dog on touch while walking, 44 px or more, safe-area aware', () => {
  assert.match(html, /<button id="bark" class="bark-button" type="button" aria-label="Лай" title="Лай \(B\)" aria-keyshortcuts="B"><svg class="icon" aria-hidden="true"><use href="#i-bark"\/><\/svg><\/button>/);
  assert.match(html, /<symbol id="i-bark" /);
  // Outside the start panel (hidden while walking) and outside the canvas.
  const help = html.slice(html.indexOf('<div class="walk-help"'), html.indexOf('<button id="bark"'));
  assert.ok(help.includes('</div>'));
  assert.match(css, /\n\.bark-button \{ display: none; touch-action: none;/);
  const shown = [...css.matchAll(/([^{}]*\.bark-button)\s*\{([^}]*display: grid[^}]*)\}/g)];
  assert.equal(shown.length, 1);
  assert.equal(shown[0][1].trim(), 'body.touch.dog.playing .bark-button');
  const rule = shown[0][2];
  const size = /width: (\d+)px; height: (\d+)px/.exec(rule);
  assert.ok(Number(size[1]) >= 44 && Number(size[2]) >= 44, rule);
  assert.match(rule, /right: calc\(\d+px \+ env\(safe-area-inset-right\)\)/);
  assert.match(rule, /bottom: calc\(\d+px \+ env\(safe-area-inset-bottom\)\)/);
  // Right half, bottom corner: its left edge stays right of the middle on a 320 px phone.
  const right = Number(/right: calc\((\d+)px/.exec(rule)[1]);
  assert.ok(320 - right - Number(size[1]) > 160);
  assert.match(css, /body\.nohud[^{]*\.bark-button \{ display: none !important; \}/);
});

test('start screen: the play button and the hint sit bottom right, clear of the dog in the middle', () => {
  const base = /\n\.walk-help \{([^}]*)\}/.exec(css)[1];
  assert.match(base, /right: calc\(32px \+ env\(safe-area-inset-right\)\)/);
  assert.doesNotMatch(base, /left:/);
  const touch = /body\.touch \.walk-help \{([^}]*)\}/.exec(css)[1];
  assert.match(touch, /flex-direction: column-reverse/); // the button at the bottom, level with the stick
  assert.doesNotMatch(css, /\.walk-help \{[^}]*left: /);
});
