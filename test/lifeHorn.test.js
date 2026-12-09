import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HORN, hornPlan, hornGain, createHorn } from '../src/life/sound/horn.js';

test('horn plan: after 3 s standing, 2 or 3 short beeps with pauses, then 10 s quiet', () => {
  assert.equal(hornPlan(2.9, 50), null);
  assert.equal(hornPlan(NaN, 50), null);
  const two = hornPlan(3, 50);
  assert.equal(two.length, 2);
  assert.deepEqual(two[0], [50, HORN.beep]);
  assert.ok(Math.abs(two[1][0] - (50 + HORN.beep + HORN.gap)) < 1e-9);
  assert.equal(hornPlan(3, 50, -Infinity, 3).length, 3);
  // Quiet for HORN.every seconds after a honk, then again while still standing.
  assert.equal(hornPlan(8, 59.9, 50), null);
  assert.equal(hornPlan(13, 60, 50).length, 2);
  // Standing still for the player through a minute: a honk every 10 s from second 3.
  let last = -Infinity;
  const at = [];
  for (let i = 1; i <= 1200; i++) {
    const t = i * .05;
    const beeps = hornPlan(t, t, last); // standing since 0
    if (beeps) { last = t; at.push(Math.round(t * 10) / 10); }
  }
  assert.deepEqual(at, [3, 13, 23, 33, 43, 53]);
});

test('horn gain falls with distance; no audio without sound or before a gesture', () => {
  assert.equal(hornGain(3), HORN.volume);
  assert.ok(Math.abs(hornGain(12) - HORN.volume / 2) < 1e-9);
  assert.equal(hornGain(HORN.range + 1), 0);
  assert.equal(createHorn({ enabled: false }), null);
  // A fake event target: listeners wait for a gesture, nothing is created before it.
  const listeners = {};
  const target = { addEventListener: (e, f) => { listeners[e] = f; }, removeEventListener: e => { delete listeners[e]; } };
  const horn = createHorn({ target });
  assert.deepEqual(Object.keys(listeners).sort(), ['keydown', 'pointerdown']);
  assert.equal(horn.ready, false);
  horn.play(hornPlan(3, 0), 5); // silently ignored
  horn.dispose();
  assert.deepEqual(Object.keys(listeners), []);
});

test('horn closes AudioContext on dispose after a gesture and is idempotent', () => {
  const prevAudio = globalThis.AudioContext;
  const active = new Map();
  const target = {
    addEventListener(e, fn) { if (!active.has(e)) active.set(e, new Set()); active.get(e).add(fn); },
    removeEventListener(e, fn) { active.get(e)?.delete(fn); if (active.get(e)?.size === 0) active.delete(e); },
    fire(e) { for (const fn of [...(active.get(e) ?? [])]) fn(); },
  };
  let created = 0, closed = 0;
  globalThis.AudioContext = class FakeAudioContext {
    constructor() { created++; this.state = 'running'; }
    close() { closed++; this.state = 'closed'; return Promise.resolve(); }
  };
  try {
    const horn = createHorn({ target });
    assert.equal(active.size, 2);
    assert.equal(created, 0);
    target.fire('pointerdown');
    assert.equal(created, 1);
    assert.equal(horn.ready, true);
    assert.equal(active.size, 0);
    horn.dispose();
    assert.equal(closed, 1);
    assert.equal(horn.ready, false);
    horn.dispose();
    assert.equal(closed, 1, 'second dispose does not close again');
  } finally {
    if (prevAudio === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = prevAudio;
  }
});
