import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HORN, hornPlan, hornGain, createHorn } from '../src/life/sound/horn.js';
import { createSoundEngine } from '../src/audio/engine.js';
import { fakeAudio, fakeTarget } from './fakeAudio.js';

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

test('horn gain falls with distance; no horn without the engine (sound off), silent before it runs', () => {
  assert.equal(hornGain(3), HORN.volume);
  assert.ok(Math.abs(hornGain(12) - HORN.volume / 2) < 1e-9);
  assert.equal(hornGain(HORN.range + 1), 0);
  assert.equal(createHorn({ engine: null }), null);
  assert.equal(createHorn(), null);
  const { FakeAudioContext, log } = fakeAudio();
  const win = fakeTarget();
  const engine = createSoundEngine({ win, doc: fakeTarget(), Ctx: FakeAudioContext, storage: null });
  const horn = createHorn({ engine });
  assert.equal(horn.ready, false);
  horn.play(hornPlan(3, 0), 5); // silently ignored: no context yet
  assert.equal(log.contexts.length, 0);
  assert.equal(log.nodes.length, 0);
  horn.dispose();
  engine.dispose();
});

test('horn plays through the shared master gain once the engine runs; dispose keeps the context', () => {
  const { FakeAudioContext, log } = fakeAudio();
  const win = fakeTarget();
  const engine = createSoundEngine({ win, doc: fakeTarget(), Ctx: FakeAudioContext, storage: null });
  engine.start();
  const horn = createHorn({ engine });
  win.fire('pointerdown');
  assert.equal(log.contexts.length, 1);
  assert.equal(horn.ready, true);
  horn.play(hornPlan(3, 0), 5);
  const oscs = log.nodes.filter(n => n.kind === 'osc');
  assert.equal(oscs.length, 2);
  // Chain osc -> filter -> gain -> master, never straight to the destination.
  const out = oscs[0].outputs[0].outputs[0];
  assert.equal(out.outputs[0], engine.output);
  assert.equal(engine.output.outputs[0], log.contexts[0].destination);
  horn.play(hornPlan(3, 0), HORN.range + 5); // too far: nothing new
  assert.equal(log.nodes.filter(n => n.kind === 'osc').length, 2);
  horn.dispose();
  horn.dispose();
  assert.equal(horn.ready, false);
  assert.equal(log.closes, 0, 'the engine owns the context');
  engine.dispose();
  assert.equal(log.closes, 1);
});
