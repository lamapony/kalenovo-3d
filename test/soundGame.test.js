import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { SOUND, SOUND_FILES, STEP_RATES, barkRate, createGameSounds, createOneShotGuard, moveSpeed, stepParams } from '../src/audio/sounds.js';
import { createSoundEngine } from '../src/audio/engine.js';
import { DOG_MOVE } from '../src/life/dog/player.js';
import { fakeAudio, fakeTarget } from './fakeAudio.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

test('steps: silent standing, louder and faster with speed, full at a gallop', () => {
  assert.deepEqual(stepParams(0), { gain: 0, rate: .8 });
  assert.equal(stepParams(.1).gain, 0);
  assert.equal(stepParams(NaN).gain, 0);
  assert.ok(near(stepParams(DOG_MOVE.walk).rate, .8));
  assert.ok(near(stepParams(DOG_MOVE.trot).rate, 1));
  assert.ok(near(stepParams(DOG_MOVE.gallop).rate, 1.25));
  assert.equal(stepParams(DOG_MOVE.gallop).gain, 1);
  assert.equal(stepParams(20).gain, 1);
  assert.ok(near(stepParams(20).rate, 1.25));
  // Monotonic in gain and rate.
  let prev = stepParams(.2);
  for (let s = .3; s <= 9; s += .1) {
    const p = stepParams(s);
    assert.ok(p.gain >= prev.gain && p.rate >= prev.rate - 1e-12, `at ${s}`);
    prev = p;
  }
  assert.ok(stepParams(DOG_MOVE.walk).gain > .3 && stepParams(DOG_MOVE.walk).gain < stepParams(DOG_MOVE.trot).gain);
  assert.deepEqual(STEP_RATES.map(r => r[0]), [DOG_MOVE.walk, DOG_MOVE.trot, DOG_MOVE.gallop]);
});

test('moveSpeed: ground speed per frame, a reset or teleport counts as standing', () => {
  assert.ok(near(moveSpeed({ x: 0, z: 0 }, { x: .3, z: .4 }, .1), 5));
  assert.equal(moveSpeed({ x: 0, z: 0 }, { x: 50, z: 0 }, .05), 0);
  assert.equal(moveSpeed({ x: 0, z: 0 }, { x: 1, z: 0 }, 0), 0);
  assert.equal(moveSpeed(null, { x: 1, z: 0 }, .1), 0);
});

test('one-shot guard: no retrigger while the previous sound plays, free after it ends', () => {
  const g = createOneShotGuard();
  assert.equal(g.start(0, 3), true);
  assert.equal(g.busy(1), true);
  assert.equal(g.start(1, 3), false);
  assert.equal(g.start(2.99, 3), false);
  assert.equal(g.start(3, 3), true, 'after its duration');
  g.end();
  assert.equal(g.busy(3.5), false);
  assert.equal(g.start(3.5, 1), true, 'onended frees it at once');
  assert.ok(near(barkRate(() => 0), .95) && near(barkRate(() => 1), 1.05));
  for (let i = 0; i < 100; i++) { const r = barkRate(); assert.ok(r >= .95 && r <= 1.05); }
});

function game({ fetchOk = true } = {}) {
  const audio = fakeAudio();
  const win = fakeTarget(), doc = fakeTarget();
  const engine = createSoundEngine({ win, doc, Ctx: audio.FakeAudioContext, storage: null });
  const requests = [];
  const fetcher = async url => { requests.push(url); if (!fetchOk) throw new TypeError('offline'); return { ok: true, arrayBuffer: async () => new ArrayBuffer(3000) }; };
  const sounds = createGameSounds(engine, { base: '/', fetcher, random: () => .5 });
  return { ...audio, win, engine, sounds, requests };
}

test('game sounds: nothing fetched before the engine runs; then ambience fades in, steps idle at 0', async () => {
  assert.equal(createGameSounds(null), null, '?sound=0: no sounds at all');
  const { win, engine, sounds, requests, log } = game();
  await flush();
  assert.deepEqual(requests, [], 'no request on the loading screen or before a gesture');
  assert.equal(sounds.bark(), false);
  engine.start();
  win.fire('pointerdown');
  await flush();
  assert.deepEqual(requests.sort(), Object.values(SOUND_FILES).map(f => `/sounds/${f}`).sort());
  assert.deepEqual(sounds.loaded.sort(), ['ambience', 'bark', 'steps']);
  const loops = log.nodes.filter(n => n.kind === 'source' && n.loop);
  assert.equal(loops.length, 2);
  const [ambience, steps] = loops.map(s => s.outputs[0]);
  assert.deepEqual(ambience.gain.events.map(e => e.slice(0, 2)), [['setValueAtTime', 0], ['linearRampToValueAtTime', SOUND.ambience]]);
  assert.equal(ambience.gain.events[1][2], SOUND.fadeIn);
  assert.equal(ambience.outputs[0], engine.output);
  assert.equal(steps.gain.value, 0);
  // Steps follow speed with smooth targets (no jumps).
  sounds.update(DOG_MOVE.gallop);
  const last = steps.gain.events.at(-1);
  assert.equal(last[0], 'setTargetAtTime');
  assert.ok(near(last[1], SOUND.steps));
  assert.equal(loops[1].playbackRate.events.at(-1)[1], 1.25);
  const count = steps.gain.events.length;
  sounds.update(DOG_MOVE.gallop);
  assert.equal(steps.gain.events.length, count, 'no new automation for the same speed');
  sounds.update(0);
  assert.equal(steps.gain.events.at(-1)[1], 0);
  sounds.dispose();
  assert.ok(loops.every(s => s.stopped));
  engine.dispose();
});

test('game sounds: one bark at a time, pitch 0.95..1.05, free again when it ends', async () => {
  const { win, engine, sounds, log } = game();
  engine.start();
  win.fire('keydown');
  await flush();
  assert.equal(sounds.bark(), true);
  assert.equal(sounds.bark(), false, 'not retriggered while it plays');
  const barks = log.nodes.filter(n => n.kind === 'source' && !n.loop && n.buffer?.duration > .01); // not the silent unlock tick
  assert.equal(barks.length, 1);
  assert.equal(barks[0].playbackRate.value, 1);
  assert.equal(barks[0].outputs[0].outputs[0], engine.output);
  log.contexts[0].currentTime = 10; // still guarded only by onended or its duration
  barks[0].end();
  assert.equal(sounds.bark(), true);
  engine.dispose();
});

test('game sounds: failed downloads stay silent without throwing', async () => {
  const { win, engine, sounds } = game({ fetchOk: false });
  engine.start();
  win.fire('pointerdown');
  await flush();
  assert.deepEqual(sounds.loaded, []);
  assert.doesNotThrow(() => sounds.update(5));
  assert.equal(sounds.bark(), false);
  engine.dispose();
});

test('sound assets are in public/sounds with credits, small enough', () => {
  let total = 0;
  for (const file of [...Object.values(SOUND_FILES), 'CREDITS.md']) {
    const url = new URL(`../public/sounds/${file}`, import.meta.url);
    assert.ok(existsSync(url), file);
    total += statSync(url).size;
  }
  assert.ok(total < 400 * 1024, `${total} bytes`);
});
