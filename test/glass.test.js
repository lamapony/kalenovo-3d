import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paneReflectance, roomDaylight, ROOM_DAYLIGHT, lampLook, lampCut, LAMP_DAY_SHARE, glassDay } from '../src/village/glass.js';
import { sceneSun, TIMES_OF_DAY } from '../src/sun.js';

test('pane reflectance: 8 % square on, rising towards grazing, under 0.7', () => {
  assert.ok(Math.abs(paneReflectance(1) - .08) < 1e-9);
  let prev = paneReflectance(1);
  for (let c = .95; c >= 0; c -= .05) { const r = paneReflectance(c); assert.ok(r >= prev); prev = r; }
  assert.ok(paneReflectance(0) <= .7);
  assert.ok(paneReflectance(.9) < .1); // from the road (15 to 20 m) a window is near square on: no mirror
});

test('room daylight: full by day, less at dusk, none at night; kept on screen at the sunset exposure', () => {
  assert.ok(Math.abs(roomDaylight(12, .7) - ROOM_DAYLIGHT) < 1e-9);
  const dusk = roomDaylight(1, .95);
  assert.ok(dusk > 0 && dusk < ROOM_DAYLIGHT);
  assert.equal(roomDaylight(-10, 1.9), 0);
  assert.ok(roomDaylight(30, .66, true) > ROOM_DAYLIGHT);
  assert.equal(roomDaylight(undefined), ROOM_DAYLIGHT);
});

test('lamps by the sun height: one window in five by day, all at sunset held down, night unchanged', () => {
  const el = k => sceneSun(TIMES_OF_DAY[k]).elevation;
  const day = lampLook(el('afternoon')), dusk = lampLook(el('sunset')), night = lampLook(el('night'));
  assert.equal(day.day, 1); assert.ok(Math.abs(day.share - LAMP_DAY_SHARE) < 1e-9);
  assert.equal(dusk.day, 0); assert.equal(dusk.share, 1); assert.ok(dusk.gain > .3 && dusk.gain < .6);
  assert.deepEqual(night, { share: 1, gain: 1, day: 0 });
  // Monotonic through the evening: fewer lamps and softer the higher the sun.
  let prev = lampLook(-40);
  for (let e = -39; e <= 40; e++) {
    const l = lampLook(e);
    assert.ok(l.share <= prev.share + 1e-12 && l.day >= prev.day - 1e-12 && l.gain <= prev.gain + 1e-12);
    prev = l;
  }
  assert.deepEqual(lampLook(undefined), lampLook(15));
});

test('lamp cut: the share of all windows lit, from the lamp values the builders already draw', () => {
  // Kit: 60 % of windows lit with r uniform .5..1; generic village: 72 % with .55..1.
  for (const [litShare, lo] of [[.6, .5], [.72, .55]]) {
    const cut = lampCut(LAMP_DAY_SHARE, litShare, lo);
    assert.ok(Math.abs(litShare * (1 - cut) / (1 - lo) - LAMP_DAY_SHARE) < 1e-9);
    assert.ok(lampCut(1, litShare, lo) < lo); // night and sunset: every lamp
  }
  // A seeded draw like house.js: random() < .6 ? .5 + random() * .5 : 0.
  let s = 7; const random = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const cut = lampCut(LAMP_DAY_SHARE, .6, .5);
  let lit = 0; const n = 20000;
  for (let i = 0; i < n; i++) { const r = random() < .6 ? .5 + random() * .5 : 0; if (r > 0 && r >= cut) lit++; }
  assert.ok(Math.abs(lit / n - LAMP_DAY_SHARE) < .015);
});

// The glass shader graph as built (no GPU): walk every node reachable from its outputs.
function glassNodes() {
  const g = glassDay(), seen = new Set();
  const walk = x => { if (!x || seen.has(x)) return; seen.add(x); for (const c of x.getChildren()) walk(c); };
  walk(g.colorNode); walk(g.reflection); walk(g.room);
  return [...seen];
}
const constOf = x => (x?.isConstNode && typeof x.value === 'number' ? x.value : null);

test('glass shader: smoothstep edges ascend (low >= high is undefined in WGSL and GLSL)', () => {
  const steps = glassNodes().filter(x => x.isMathNode && x.method === 'smoothstep');
  assert.ok(steps.length > 5);
  for (const s of steps) {
    const lo = constOf(s.aNode), hi = constOf(s.bNode);
    if (lo !== null && hi !== null) assert.ok(lo < hi, `smoothstep(${lo}, ${hi}, x)`);
    // smoothstep(e, e - c, x): an edge pair written as an offset from the other.
    const b = s.bNode;
    if (b?.isOperatorNode && b.aNode === s.aNode) {
      const c = constOf(b.bNode);
      if (c !== null) assert.ok(b.op === '-' ? c < 0 : c > 0, `smoothstep(e, e ${b.op} ${c}, x)`);
    }
  }
});

test('glass shader: the window tangent never normalizes a zero cross (horizontal car glass)', () => {
  for (const x of glassNodes()) {
    if (x.isMathNode && x.method === 'normalize') assert.ok(!(x.aNode?.isMathNode && x.aNode.method === 'cross'), 'normalize(cross(up, n)) is NaN for a vertical n');
  }
});
