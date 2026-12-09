// Touch controls shared by the walker (controls.js) and the player dog (life/dog/controller.js):
// a virtual stick on the left half of the screen (analog, full deflection sprints) and drag to
// look on the right half, each finger tracked on its own. Look deltas come from the finger's own
// positions, since movementX is unreliable for touch on iOS Safari. Mouse and pen input never
// reach this module, so desktop controls stay as they were.
// The top part (stickVector, stickDrive, createTouchTracker) is pure and node-tested.

export const STICK = { radius: 52, deadZone: .14, sprintAt: .92, gentleBelow: .5, lookScale: 2.2, zone: .5, snap: 1.4 };

// Stick deflection from the finger offset to the stick origin (dx right, dy down, CSS px):
// knob offset clamped to the radius for drawing; x right and y forward scaled by the
// magnitude, 0 inside the dead zone, then rising linearly to 1 at the rim.
export function stickVector(dx, dy, { radius = STICK.radius, deadZone = STICK.deadZone } = {}) {
  const length = Math.hypot(dx, dy);
  if (!(length > 0) || !(radius > 0)) return { knobX: 0, knobY: 0, x: 0, y: 0, magnitude: 0 };
  const clamp = Math.min(1, radius / length), reach = Math.min(1, length / radius);
  const magnitude = reach <= deadZone ? 0 : (reach - deadZone) / (1 - deadZone);
  const x = magnitude ? dx / length * magnitude : 0, y = magnitude ? -dy / length * magnitude : 0;
  return { knobX: dx * clamp, knobY: dy * clamp, x, y, magnitude };
}

// Movement input from a stick vector: forward/side in -1..1 (length = magnitude), sprint near
// full deflection, gentle (a calm walk) for small deflections.
export function stickDrive(vector, { sprintAt = STICK.sprintAt, gentleBelow = STICK.gentleBelow } = {}) {
  const { x = 0, y = 0, magnitude = 0 } = vector ?? {};
  return { forward: y, side: x, magnitude, sprint: magnitude >= sprintAt, gentle: magnitude > 0 && magnitude < gentleBelow };
}

// Multi-touch roles: the first finger down on the left part (x < width * zone) drives the stick,
// the first on the right part looks; further fingers on a taken side are ignored. A stick finger
// that lands on the drawn stick base (within base.r * snap) uses the base centre as its origin,
// elsewhere the stick appears under the finger. Coordinates are relative to the canvas.
export function createTouchTracker({ zone = STICK.zone, snap = STICK.snap, radius = STICK.radius, deadZone = STICK.deadZone } = {}) {
  let stick = null, look = null;
  return {
    down(id, x, y, { width = Infinity, base = null } = {}) {
      if (stick?.id === id || look?.id === id) return null;
      if (x < width * zone) {
        if (stick) return null;
        const onBase = base && Math.hypot(x - base.x, y - base.y) <= base.r * snap;
        stick = { id, ox: onBase ? base.x : x, oy: onBase ? base.y : y, x, y };
        return 'stick';
      }
      if (look) return null;
      look = { id, x, y };
      return 'look';
    },
    // Returns { role: 'stick' } or { role: 'look', dx, dy } (px since the last move), or null.
    move(id, x, y) {
      if (stick?.id === id) { stick.x = x; stick.y = y; return { role: 'stick' }; }
      if (look?.id === id) {
        const delta = { role: 'look', dx: x - look.x, dy: y - look.y };
        look.x = x; look.y = y;
        return delta;
      }
      return null;
    },
    up(id) {
      if (stick?.id === id) { stick = null; return 'stick'; }
      if (look?.id === id) { look = null; return 'look'; }
      return null;
    },
    clear() { stick = look = null; },
    looking() { return look !== null; },
    origin() { return stick ? { x: stick.ox, y: stick.oy } : null; },
    vector() { return stick ? stickVector(stick.x - stick.ox, stick.y - stick.oy, { radius, deadZone }) : stickVector(0, 0); },
  };
}

// DOM binding. Turns on when the primary pointer is coarse, at the first touch on the canvas or
// at a touch press of the start button (touch laptops and iPads with a trackpad report a fine
// pointer): adds body.touch and the stick element to the canvas parent. onLook(dx, dy) gets look
// deltas in mouse-pixel units (scaled by STICK.lookScale). start() marks the walk as begun
// (body.playing hides the start button and hint); any stick or look touch also starts it.
// A finger is never left behind: lifts and cancels are heard on the window (a finger released
// over a button or outside the canvas), a cancel or a lost capture ends that finger, and a hidden
// or left page or a window blur drop every finger, so nothing keeps walking on its own.
// paused() (the help panel is open) makes the stick and look inert: fingers down are dropped and
// a finger still held after it closes does not walk again; a fresh touch is needed.
export function createTouchControls(canvas, { onLook, paused, doc = globalThis.document, win = globalThis.window, startButton = doc?.querySelector?.('#enter') } = {}) {
  const tracker = createTouchTracker();
  let enabled = false, el = null, knob = null, startPointer = null;
  const local = event => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, rect };
  };
  function enable() {
    if (enabled) return;
    enabled = true;
    doc.body.classList.add('touch');
    el = doc.createElement('div');
    el.className = 'touch-stick';
    el.setAttribute('aria-hidden', 'true');
    knob = doc.createElement('div');
    knob.className = 'touch-stick-knob';
    el.append(knob);
    el.addEventListener('contextmenu', noMenu);
    canvas.parentElement.append(el);
  }
  function start() { doc.body.classList.add('playing'); }
  function base(rect) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2 - rect.left, y: r.top + r.height / 2 - rect.top, r: r.width / 2 };
  }
  let home = null;
  function render() {
    if (!el) return;
    const origin = tracker.origin(), v = tracker.vector();
    el.classList.toggle('active', Boolean(origin));
    el.style.transform = origin && home ? `translate(${origin.x - home.x}px, ${origin.y - home.y}px)` : '';
    knob.style.transform = `translate(${v.knobX}px, ${v.knobY}px)`;
  }
  function releaseAll() { tracker.clear(); render(); }
  const held = () => tracker.origin() !== null || tracker.looking();
  // A long press (Android Chrome) opens no context menu over the game; a mouse right click and
  // the page outside the canvas and the stick keep theirs.
  function noMenu(event) { if (event.pointerType === 'touch' || held()) event.preventDefault(); }
  canvas.addEventListener('contextmenu', noMenu);
  // False while paused, dropping any finger still tracked.
  function live() {
    if (!paused?.()) return true;
    if (held()) releaseAll();
    return false;
  }
  if (win.matchMedia?.('(pointer: coarse)').matches) enable();
  startButton?.addEventListener?.('pointerdown', event => {
    startPointer = event.pointerType;
    if (event.pointerType === 'touch') enable();
  });
  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    enable();
    if (!live()) return;
    const p = local(event);
    if (!tracker.origin()) home = base(p.rect);
    const role = tracker.down(event.pointerId, p.x, p.y, { width: p.width, base: home });
    if (!role) return;
    event.preventDefault();
    try { canvas.setPointerCapture?.(event.pointerId); } catch { /* the window listeners still see the lift */ }
    start(); render();
  });
  win.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch' || !live()) return;
    const p = local(event), moved = tracker.move(event.pointerId, p.x, p.y);
    if (moved?.role === 'look') onLook?.(moved.dx * STICK.lookScale, moved.dy * STICK.lookScale);
    else if (moved) render();
  });
  // A lift, a cancel (sent for each finger a system gesture takes) or a lost capture ends that finger.
  const lift = event => { if (event.pointerType === 'touch' && tracker.up(event.pointerId)) render(); };
  win.addEventListener('pointerup', lift);
  win.addEventListener('pointercancel', lift);
  canvas.addEventListener('lostpointercapture', lift);
  win.addEventListener('blur', releaseAll);
  win.addEventListener('pagehide', releaseAll);
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') releaseAll(); });
  // iOS Safari pinch-zooms the page despite touch-action: none; stop its gestures over the
  // walk area and page moves while a game finger is down (the help panel, outside the walk
  // area, still scrolls and zooms).
  const walkArea = canvas.parentElement;
  const gameFinger = () => live() && held();
  const inGame = event => gameFinger() || Boolean(walkArea?.contains?.(event.target));
  const block = event => { if (inGame(event)) event.preventDefault(); };
  doc.addEventListener('gesturestart', block, { passive: false });
  doc.addEventListener('gesturechange', block, { passive: false });
  doc.addEventListener('touchmove', event => { if (gameFinger()) event.preventDefault(); }, { passive: false });
  return {
    get enabled() { return enabled; },
    start,
    // Whether a walk start goes to touch mode: the pointer that pressed the start button decides
    // (a mouse click on a touch laptop still locks the pointer); keyboard starts keep the mode.
    startsTouch() {
      const type = startPointer;
      startPointer = null;
      return type ? type === 'touch' : enabled;
    },
    drive: () => stickDrive(live() ? tracker.vector() : stickVector(0, 0)),
  };
}
