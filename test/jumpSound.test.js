import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THUMP, thumpParams, createGameSounds } from '../src/audio/sounds.js';
import { createSoundEngine } from '../src/audio/engine.js';
import { jumpBallistics } from '../src/life/dog/jump.js';
import { fakeAudio, fakeTarget } from './fakeAudio.js';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

test('thump: silent for a soft touch, louder, brighter and longer with the fall speed', () => {
  assert.equal(thumpParams(0), null);
  assert.equal(thumpParams(NaN), null);
  assert.equal(thumpParams(THUMP.min - .01), null);
  const soft = thumpParams(1.5), dog = thumpParams(jumpBallistics().vy), hard = thumpParams(20);
  assert.ok(soft.gain < dog.gain && dog.gain <= hard.gain && hard.gain === THUMP.gain);
  assert.ok(soft.cutoff < dog.cutoff && soft.duration < dog.duration);
  assert.ok(dog.gain > .5 * THUMP.gain);
});

test('thump: synthesized noise through a low-pass to the master gain (mute), nothing before the engine runs, none with ?sound=0', async () => {
  assert.equal(createGameSounds(null), null);
  const audio = fakeAudio(), win = fakeTarget(), doc = fakeTarget();
  const engine = createSoundEngine({ win, doc, Ctx: audio.FakeAudioContext, storage: null });
  const fetcher = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3000) });
  const sounds = createGameSounds(engine, { base: '/', fetcher, random: () => .5 });
  assert.equal(sounds.thump(5), false, 'no audio before a gesture');
  engine.start();
  win.fire('pointerdown');
  await flush();
  assert.equal(sounds.thump(.2), false, 'too soft');
  assert.equal(sounds.thump(5), true);
  const filters = audio.log.nodes.filter(n => n.kind === 'filter');
  assert.equal(filters.length, 1);
  assert.equal(filters[0].type, 'lowpass');
  const gain = filters[0].outputs[0];
  assert.equal(gain.outputs[0], engine.output);
  assert.ok(gain.gain.events.some(e => e[0] === 'exponentialRampToValueAtTime'));
  assert.equal(sounds.thump(5), true, 'the noise buffer is reused');
  sounds.dispose(); engine.dispose();
});
