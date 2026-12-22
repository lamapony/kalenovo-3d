import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paneReflectance, roomDaylight, ROOM_DAYLIGHT } from '../src/village/glass.js';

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
