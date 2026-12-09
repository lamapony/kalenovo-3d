import test from 'node:test';
import assert from 'node:assert/strict';
import { STICK, stickVector, stickDrive, createTouchTracker, createTouchControls } from '../src/touchControls.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

test('stick: inside the dead zone it does not move', () => {
  const v = stickVector(STICK.radius * STICK.deadZone * .9, 0);
  assert.equal(v.magnitude, 0);
  assert.equal(stickDrive(v).forward, 0);
  assert.equal(stickDrive(v).side, 0);
  assert.equal(stickVector(0, 0).magnitude, 0);
});

test('stick: drag up is forward, drag right is to the right, analog in between', () => {
  const up = stickDrive(stickVector(0, -STICK.radius));
  near(up.forward, 1); near(up.side, 0);
  const right = stickDrive(stickVector(STICK.radius, 0));
  near(right.side, 1); near(right.forward, 0);
  const back = stickDrive(stickVector(0, STICK.radius * .6));
  assert.ok(back.forward < 0 && back.forward > -1);
  const half = stickVector(0, -STICK.radius * (STICK.deadZone + (1 - STICK.deadZone) / 2));
  near(half.magnitude, .5);
  const diag = stickVector(30, -30);
  near(Math.hypot(diag.x, diag.y), diag.magnitude);
  near(diag.x, diag.y);
});

test('stick: the knob stays on the rim beyond the radius, full deflection sprints', () => {
  const v = stickVector(300, -400);
  near(v.magnitude, 1);
  near(Math.hypot(v.knobX, v.knobY), STICK.radius);
  near(v.knobX / v.knobY, 300 / -400);
  const d = stickDrive(v);
  assert.equal(d.sprint, true);
  assert.equal(d.gentle, false);
  const slow = stickDrive(stickVector(0, -STICK.radius * .3));
  assert.equal(slow.sprint, false);
  assert.equal(slow.gentle, true);
  assert.equal(stickDrive(stickVector(0, 0)).gentle, false);
});

test('tracker: the stick finger and the look finger are independent', () => {
  const t = createTouchTracker();
  const width = 400;
  assert.equal(t.down(1, 60, 700, { width }), 'stick');
  assert.equal(t.down(2, 300, 400, { width }), 'look');
  // A second finger on either side is ignored.
  assert.equal(t.down(3, 80, 600, { width }), null);
  assert.equal(t.down(4, 350, 300, { width }), null);
  assert.equal(t.move(3, 0, 0), null);
  t.move(1, 60, 700 - STICK.radius);
  near(t.vector().y, 1);
  assert.deepEqual(t.move(2, 310, 395), { role: 'look', dx: 10, dy: -5 });
  assert.deepEqual(t.move(2, 312, 395), { role: 'look', dx: 2, dy: 0 });
  // Looking does not move the stick, lifting the stick does not end looking.
  near(t.vector().y, 1);
  assert.equal(t.up(1), 'stick');
  assert.equal(t.vector().magnitude, 0);
  assert.deepEqual(t.move(2, 302, 395), { role: 'look', dx: -10, dy: 0 });
  // The free side takes the next finger.
  assert.equal(t.down(5, 50, 650, { width }), 'stick');
  assert.equal(t.looking(), true);
  t.clear();
  assert.equal(t.origin(), null);
  assert.equal(t.looking(), false);
  assert.equal(t.move(2, 0, 0), null);
});

test('tracker: on the drawn base the base centre is the origin, elsewhere the touch point', () => {
  const base = { x: 80, y: 720, r: 50 };
  const t = createTouchTracker();
  t.down(1, 100, 730, { width: 400, base });
  assert.deepEqual(t.origin(), { x: 80, y: 720 });
  assert.ok(t.vector().magnitude > 0);
  t.up(1);
  t.down(2, 120, 300, { width: 400, base });
  assert.deepEqual(t.origin(), { x: 120, y: 300 });
  assert.equal(t.vector().magnitude, 0);
});

// Minimal DOM stand-ins for the binding: canvas, window and document each keep their listeners.
function target(extra = {}) {
  const listeners = {};
  return { listeners, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); }, ...extra };
}
function fakeDom({ coarse, captureThrows = false }) {
  const classes = new Set(), appended = [], stickClasses = new Set();
  const element = () => ({ ...target(), style: {}, classList: { toggle: (c, on) => (on ? stickClasses.add(c) : stickClasses.delete(c)) }, setAttribute() {}, append(c) { this.child = c; },
    getBoundingClientRect: () => ({ left: 30, top: 700, width: 104, height: 104 }) });
  const walk = { append: el => appended.push(el), contains: node => node === canvas || node === walk };
  const canvas = target({
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 844 }),
    setPointerCapture() { if (captureThrows) throw new Error('InvalidStateError'); },
    parentElement: walk,
  });
  const doc = target({ visibilityState: 'visible', body: { classList: { add: c => classes.add(c) } }, createElement: element });
  const win = target({ matchMedia: () => ({ matches: coarse }) });
  const fire = (on, type, e = {}) => {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, target: canvas, ...e };
    for (const fn of on.listeners[type] ?? []) fn(event);
    return event;
  };
  return { canvas, doc, win, walk, fire, classes, appended, stickClasses };
}

// Puts a finger on the stick base and pushes it fully forward; returns the binding.
function walking(dom, id = 1) {
  const touch = createTouchControls(dom.canvas, { doc: dom.doc, win: dom.win });
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: id, clientX: 82, clientY: 752 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: id, clientX: 82, clientY: 652 });
  assert.equal(touch.drive().magnitude, 1);
  assert.ok(dom.stickClasses.has('active'));
  return touch;
}

test('binding: touch fingers drive and look, the mouse is left alone', () => {
  const dom = fakeDom({ coarse: false });
  const looks = [];
  const touch = createTouchControls(dom.canvas, { onLook: (dx, dy) => looks.push([dx, dy]), doc: dom.doc, win: dom.win });
  assert.equal(touch.enabled, false);
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'mouse', pointerId: 9, clientX: 300, clientY: 300 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'mouse', pointerId: 9, clientX: 320, clientY: 300 });
  assert.equal(touch.enabled, false);
  assert.equal(looks.length, 0);
  assert.equal(dom.appended.length, 0);
  // First touch turns it on; the stick starts on its base (centre 82, 752).
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 752 });
  assert.equal(touch.enabled, true);
  assert.ok(dom.classes.has('touch') && dom.classes.has('playing'));
  assert.equal(dom.appended.length, 1);
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 652 });
  const drive = touch.drive();
  near(drive.forward, 1); assert.equal(drive.sprint, true);
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 300, clientY: 400 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 310, clientY: 400 });
  assert.deepEqual(looks, [[10 * STICK.lookScale, 0]]);
  dom.fire(dom.win, 'pointerup', { pointerType: 'touch', pointerId: 1 });
  assert.equal(touch.drive().magnitude, 0);
});

test('binding: a coarse pointer turns it on before the first touch', () => {
  const dom = fakeDom({ coarse: true });
  const touch = createTouchControls(dom.canvas, { doc: dom.doc, win: dom.win });
  assert.equal(touch.enabled, true);
  assert.ok(dom.classes.has('touch'));
  assert.equal(dom.classes.has('playing'), false);
  touch.start();
  assert.ok(dom.classes.has('playing'));
});

test('binding: a finger lifted outside the canvas (over a button) ends the stick', () => {
  const dom = fakeDom({ coarse: true });
  const touch = walking(dom);
  dom.fire(dom.win, 'pointerup', { pointerType: 'touch', pointerId: 1, target: {} });
  assert.equal(touch.drive().magnitude, 0);
  assert.equal(dom.stickClasses.has('active'), false);
  // The stick takes the next finger at once.
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 82, clientY: 752 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 82, clientY: 652 });
  assert.equal(touch.drive().magnitude, 1);
});

test('binding: a hidden page, page hide, blur, a cancel or a lost capture stop a held stick', () => {
  const stops = {
    visibilitychange: dom => { dom.doc.visibilityState = 'hidden'; dom.fire(dom.doc, 'visibilitychange'); },
    pagehide: dom => dom.fire(dom.win, 'pagehide'),
    blur: dom => dom.fire(dom.win, 'blur'),
    pointercancel: dom => dom.fire(dom.win, 'pointercancel', { pointerType: 'touch', pointerId: 1 }),
    lostpointercapture: dom => dom.fire(dom.canvas, 'lostpointercapture', { pointerType: 'touch', pointerId: 1 }),
  };
  for (const [name, stop] of Object.entries(stops)) {
    const dom = fakeDom({ coarse: true });
    const touch = walking(dom);
    stop(dom);
    assert.equal(touch.drive().magnitude, 0, name);
    assert.equal(dom.stickClasses.has('active'), false, name);
    dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 82, clientY: 752 });
    dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 3, clientX: 82, clientY: 652 });
    assert.equal(touch.drive().magnitude, 1, `${name}: a new finger drives again`);
  }
  // Coming back to a visible page does not drop a finger that is down.
  const dom = fakeDom({ coarse: true });
  const touch = walking(dom);
  dom.fire(dom.doc, 'visibilitychange');
  assert.equal(touch.drive().magnitude, 1);
});

test('binding: a failing pointer capture still drives, and the lift is still heard', () => {
  const dom = fakeDom({ coarse: true, captureThrows: true });
  const touch = walking(dom);
  dom.fire(dom.win, 'pointerup', { pointerType: 'touch', pointerId: 1 });
  assert.equal(touch.drive().magnitude, 0);
});

test('binding: page pinch and moves are blocked during a game touch, not over the help panel', () => {
  const dom = fakeDom({ coarse: true });
  createTouchControls(dom.canvas, { doc: dom.doc, win: dom.win });
  const panel = {};
  assert.equal(dom.fire(dom.doc, 'touchmove', { target: panel }).defaultPrevented, false);
  assert.equal(dom.fire(dom.doc, 'gesturestart', { target: panel }).defaultPrevented, false);
  assert.equal(dom.fire(dom.doc, 'gesturestart', { target: dom.canvas }).defaultPrevented, true);
  assert.equal(dom.fire(dom.doc, 'gesturechange', { target: dom.canvas }).defaultPrevented, true);
  // A look finger on the right half: page moves stop until it lifts.
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 300, clientY: 300 });
  assert.equal(dom.fire(dom.doc, 'touchmove').defaultPrevented, true);
  assert.equal(dom.fire(dom.doc, 'gesturechange', { target: panel }).defaultPrevented, true);
  dom.fire(dom.win, 'pointerup', { pointerType: 'touch', pointerId: 4 });
  assert.equal(dom.fire(dom.doc, 'touchmove', { target: panel }).defaultPrevented, false);
});

test('binding: while paused (help panel open) fingers are dropped, the stick and look are inert, the panel scrolls', () => {
  const dom = fakeDom({ coarse: true });
  let open = false;
  const looks = [];
  const touch = createTouchControls(dom.canvas, { onLook: (dx, dy) => looks.push([dx, dy]), paused: () => open, doc: dom.doc, win: dom.win });
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 752 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 652 });
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 300, clientY: 400 });
  assert.equal(touch.drive().magnitude, 1);
  open = true;
  assert.equal(touch.drive().magnitude, 0);
  assert.equal(dom.stickClasses.has('active'), false);
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 320, clientY: 400 });
  assert.equal(looks.length, 0);
  assert.equal(dom.fire(dom.doc, 'touchmove', { target: {} }).defaultPrevented, false);
  // A new finger on the canvas does nothing while paused.
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 82, clientY: 752 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 3, clientX: 82, clientY: 652 });
  assert.equal(touch.drive().magnitude, 0);
  // Closed: the fingers still down stay dropped until a fresh touch.
  open = false;
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 640 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 340, clientY: 400 });
  assert.equal(touch.drive().magnitude, 0);
  assert.equal(looks.length, 0);
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 5, clientX: 82, clientY: 752 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 5, clientX: 82, clientY: 652 });
  assert.equal(touch.drive().magnitude, 1);
});

test('binding: a long press opens no context menu on the canvas or the stick, a mouse right click does', () => {
  const dom = fakeDom({ coarse: true });
  createTouchControls(dom.canvas, { doc: dom.doc, win: dom.win });
  const stick = dom.appended[0];
  assert.equal(dom.fire(dom.canvas, 'contextmenu', { pointerType: 'touch' }).defaultPrevented, true);
  assert.equal(dom.fire(stick, 'contextmenu', { pointerType: 'touch', target: stick }).defaultPrevented, true);
  assert.equal(dom.fire(dom.canvas, 'contextmenu', { pointerType: 'mouse', button: 2 }).defaultPrevented, false);
  // Browsers that send a plain mouse event for a long press: a game finger is down.
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 752 });
  assert.equal(dom.fire(dom.canvas, 'contextmenu', {}).defaultPrevented, true);
  dom.fire(dom.win, 'pointerup', { pointerType: 'touch', pointerId: 1 });
  assert.equal(dom.fire(dom.canvas, 'contextmenu', {}).defaultPrevented, false);
  // Nothing is blocked page-wide: links in the credits and the help text keep their menu.
  assert.equal(dom.doc.listeners.contextmenu, undefined);
  assert.equal(dom.win.listeners.contextmenu, undefined);
});

test('binding: a cancel ends only the cancelled finger', () => {
  const dom = fakeDom({ coarse: true });
  const looks = [];
  const touch = createTouchControls(dom.canvas, { onLook: (dx, dy) => looks.push([dx, dy]), doc: dom.doc, win: dom.win });
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 752 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 1, clientX: 82, clientY: 652 });
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 300, clientY: 400 });
  // An unknown finger or a mouse cancel changes nothing.
  dom.fire(dom.win, 'pointercancel', { pointerType: 'touch', pointerId: 9 });
  dom.fire(dom.win, 'pointercancel', { pointerType: 'mouse', pointerId: 1 });
  assert.equal(touch.drive().magnitude, 1);
  // The look finger is cancelled: the stick keeps walking, that finger no longer looks.
  dom.fire(dom.win, 'pointercancel', { pointerType: 'touch', pointerId: 2 });
  assert.equal(touch.drive().magnitude, 1);
  assert.ok(dom.stickClasses.has('active'));
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 320, clientY: 400 });
  assert.equal(looks.length, 0);
  // A new look finger works beside the held stick; then the stick finger is cancelled.
  dom.fire(dom.canvas, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 300, clientY: 400 });
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 3, clientX: 310, clientY: 400 });
  assert.deepEqual(looks, [[10 * STICK.lookScale, 0]]);
  dom.fire(dom.win, 'pointercancel', { pointerType: 'touch', pointerId: 1 });
  assert.equal(touch.drive().magnitude, 0);
  assert.equal(dom.stickClasses.has('active'), false);
  dom.fire(dom.win, 'pointermove', { pointerType: 'touch', pointerId: 3, clientX: 315, clientY: 400 });
  assert.equal(looks.length, 2);
});
