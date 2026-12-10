import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MUTE_KEY, UNLOCK_EVENTS, createSoundEngine, loadSound, parseMute, readMute, writeMute } from '../src/audio/engine.js';
import { fakeAudio, fakeStorage, fakeTarget } from './fakeAudio.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
function setup({ initial = 'suspended', resumeWorks = true, storage = null } = {}) {
  const audio = fakeAudio({ initial, resumeWorks });
  const win = fakeTarget(), doc = fakeTarget();
  doc.visibilityState = 'visible';
  const engine = createSoundEngine({ win, doc, Ctx: audio.FakeAudioContext, storage });
  return { ...audio, win, doc, engine };
}

test('sound engine: nothing before start() and a gesture; no context, no listeners', () => {
  const { engine, win, doc, log } = setup();
  assert.equal(win.count(), 0, 'no listeners before start (loading screen)');
  assert.equal(engine.context, null);
  engine.start();
  assert.deepEqual([...win.active.keys()].sort(), [...UNLOCK_EVENTS].sort());
  assert.equal(doc.active.has('visibilitychange'), true);
  assert.equal(log.contexts.length, 0, 'still no context before a gesture');
  engine.start(); // idempotent
  assert.equal(win.count(), UNLOCK_EVENTS.length);
  engine.dispose();
  assert.equal(win.count() + doc.count(), 0);
});

test('sound engine unlock: suspended -> resume on the gesture -> running -> listeners removed, waiters run once', async () => {
  const { engine, win, log } = setup();
  let woke = 0;
  engine.whenRunning(() => woke++);
  engine.start();
  win.fire('pointerdown');
  assert.equal(log.contexts.length, 1);
  assert.equal(log.resumes, 1);
  assert.equal(log.sources, 1, 'one silent buffer for iOS');
  const ctx = log.contexts[0];
  assert.equal(ctx.state, 'running');
  assert.equal(win.count(), 0, 'unlock listeners gone once running');
  assert.equal(woke, 1);
  // Master gain sits between every sound and the destination.
  assert.equal(engine.output.outputs[0], ctx.destination);
  assert.equal(engine.running, true);
  win.fire('click');
  assert.equal(log.contexts.length, 1, 'one context for the game');
  engine.whenRunning(() => woke++);
  assert.equal(woke, 2, 'a late waiter runs at once');
  await tick();
  engine.dispose();
  assert.equal(log.closes, 1);
  assert.equal(engine.running, false);
});

test('sound engine unlock: a refused resume keeps listening until a later gesture works', async () => {
  const audio = fakeAudio({ resumeWorks: false });
  const win = fakeTarget(), doc = fakeTarget();
  const engine = createSoundEngine({ win, doc, Ctx: audio.FakeAudioContext, storage: null });
  engine.start();
  win.fire('touchend');
  await tick();
  assert.equal(audio.log.contexts[0].state, 'suspended');
  assert.equal(win.count(), UNLOCK_EVENTS.length, 'still waiting for a gesture');
  // The next gesture: the browser now allows it (state flips inside resume).
  audio.log.contexts[0].resume = function () { audio.log.resumes++; this.setState('running'); return Promise.resolve(); };
  win.fire('keydown');
  assert.equal(audio.log.contexts[0].state, 'running');
  assert.equal(win.count(), 0);
  assert.equal(audio.log.contexts.length, 1);
  engine.dispose();
});

test('sound engine: a closed context is ignored (no resume), dispose stops everything', async () => {
  const { engine, win, log } = setup({ initial: 'closed' });
  let woke = 0;
  engine.whenRunning(() => woke++);
  engine.start();
  win.fire('pointerdown');
  assert.equal(log.contexts.length, 1);
  assert.equal(log.resumes, 0, 'never resumes a closed context');
  assert.equal(win.count(), 0, 'stops listening');
  assert.equal(woke, 0);
  assert.equal(engine.running, false);
  engine.dispose();
  engine.dispose();
});

test('sound engine: hidden page suspends, visible resumes; a system suspend while visible resumes and re-arms', async () => {
  const { engine, win, doc, log } = setup();
  engine.start();
  win.fire('pointerdown');
  const ctx = log.contexts[0];
  doc.visibilityState = 'hidden'; doc.fire('visibilitychange');
  assert.equal(ctx.state, 'suspended');
  assert.equal(log.suspends, 1);
  assert.equal(log.resumes, 1, 'no resume while hidden (statechange from our own suspend)');
  doc.visibilityState = 'visible'; doc.fire('visibilitychange');
  assert.equal(ctx.state, 'running');
  // iOS interruption (call, other app) while the page stays visible.
  ctx.resume = function () { log.resumes++; return Promise.resolve(); }; // needs a gesture now
  ctx.setState('interrupted');
  assert.equal(win.count(), UNLOCK_EVENTS.length, 'gesture listeners back');
  ctx.resume = function () { log.resumes++; this.setState('running'); return Promise.resolve(); };
  win.fire('pointerup');
  assert.equal(ctx.state, 'running');
  assert.equal(win.count(), 0);
  engine.dispose();
  doc.visibilityState = 'hidden'; doc.fire('visibilitychange');
  assert.equal(doc.count(), 0);
});

test('sound engine: no AudioContext available is quiet (no throw, nothing runs)', () => {
  const win = fakeTarget();
  const engine = createSoundEngine({ win, doc: fakeTarget(), Ctx: undefined, storage: null });
  engine.start();
  assert.doesNotThrow(() => win.fire('pointerdown'));
  assert.equal(engine.running, false);
  assert.equal(engine.setMuted(true), true);
  engine.dispose();
});

test('mute: parsing, persistence in localStorage, master gain ramps to 0 and back', () => {
  assert.equal(parseMute('1'), true);
  for (const raw of [null, '0', '', 'true', 'yes', undefined]) assert.equal(parseMute(raw), false, String(raw));
  const storage = fakeStorage();
  assert.equal(readMute(storage), false);
  assert.equal(writeMute(storage, true), true);
  assert.equal(storage.data[MUTE_KEY], '1');
  assert.equal(readMute(storage), true);
  writeMute(storage, false);
  assert.equal(storage.data[MUTE_KEY], '0');
  // A throwing storage (privacy mode, blocked cookies) is not an error.
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readMute(broken), false);
  assert.equal(writeMute(broken, true), false);
  assert.equal(readMute(null), false);

  const { engine, win, log } = setup({ storage: fakeStorage({ [MUTE_KEY]: '1' }) });
  assert.equal(engine.muted, true, 'starts muted from storage');
  engine.start();
  win.fire('pointerdown');
  assert.equal(engine.output.gain.value, 0, 'master silent from the start');
  assert.equal(engine.toggleMute(), false);
  const events = engine.output.gain.events;
  assert.deepEqual(events.at(-1).slice(0, 2), ['linearRampToValueAtTime', 1]);
  assert.equal(engine.toggleMute(), true);
  assert.deepEqual(engine.output.gain.events.at(-1).slice(0, 2), ['linearRampToValueAtTime', 0]);
  assert.equal(log.contexts.length, 1);
  engine.dispose();
});

test('loadSound: decoded buffer, or null on any failure (no throw)', async () => {
  const { FakeAudioContext } = fakeAudio();
  const ctx = new FakeAudioContext();
  const ok = await loadSound(ctx, '/sounds/x.mp3', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3000) }));
  assert.equal(ok.duration, 3);
  assert.equal(await loadSound(ctx, '/x', async () => ({ ok: false, status: 404 })), null);
  assert.equal(await loadSound(ctx, '/x', async () => { throw new TypeError('offline'); }), null);
  const bad = { decodeAudioData: () => Promise.reject(new Error('EncodingError')) };
  assert.equal(await loadSound(bad, '/x', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })), null);
  // Callback-only decodeAudioData (old Safari).
  const old = { decodeAudioData: (b, resolve) => { resolve({ duration: 1 }); } };
  assert.deepEqual(await loadSound(old, '/x', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })), { duration: 1 });
});

test('main.js: no engine with ?sound=0 or lifeFreeze, armed only after the first frame; help lists M', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /const sound = params\.sound !== 0 && params\.lifeFreeze == null \? createSoundEngine\(\) : null;/);
  assert.match(main, /renderer\.setAnimationLoop\(frame\);\n\s*sound\?\.start\(\);/);
  assert.match(main, /controls\.player\?\.on\('bark', \(\) => sounds\?\.bark\(\)\)/);
  assert.match(main, /event\.code !== 'KeyM'/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<dt><kbd>M<\/kbd><\/dt><dd><svg class="icon" role="img" aria-labelledby="(t\d+)"><title id="\1">[^<]+<\/title><use href="#i-sound"\/>/);
});
