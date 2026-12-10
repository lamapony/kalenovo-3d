// Shared audio engine of the game: ONE AudioContext (car horn, ambience, steps, bark), created
// lazily on a user gesture and unlocked robustly (browser autoplay rules, iOS Safari):
// - start() arms the unlock listeners (main.js calls it after the first frame, so nothing audio
//   happens during the loading screen); pointerdown, pointerup, touchend, click and keydown
//   (capture, passive) create the context if needed, call resume() and play a one-sample silent
//   buffer (iOS) until the state is 'running', then the listeners go away;
// - a later 'statechange' to suspended or interrupted (iOS calls, another tab) resumes again and
//   re-arms the gesture listeners in case resume needs a fresh gesture;
// - a hidden page suspends the context (no ambience in a background tab), a visible one resumes it.
// Everything goes through one master gain with a mute switch (M, persisted in localStorage
// 'kalenovo-mute'). ?sound=0 and lifeFreeze: main.js creates no engine at all (no listeners, no
// context, no audio nodes, no sound assets fetched).
// Browser objects are injectable (win, doc, Ctx, storage), so the state machine runs in node tests.

export const UNLOCK_EVENTS = Object.freeze(['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']);
export const MUTE_KEY = 'kalenovo-mute';
// Mute / unmute ramp of the master gain (s): no click.
const MUTE_RAMP = .06;

// Stored mute flag: '1' is muted, anything else (null, '0', junk) is not.
export const parseMute = raw => raw === '1';

export function readMute(storage) {
  try { return parseMute(storage?.getItem(MUTE_KEY) ?? null); } catch { return false; }
}

export function writeMute(storage, muted) {
  try { storage?.setItem(MUTE_KEY, muted ? '1' : '0'); return true; } catch { return false; }
}

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function createSoundEngine({
  win = globalThis.window, doc = globalThis.document,
  Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext,
  storage = defaultStorage(),
} = {}) {
  let ctx = null, master = null, armed = false, listening = false, disposed = false, unlocked = false;
  let muted = readMute(storage);
  const waiting = [];
  const listenerOptions = { capture: true, passive: true };

  const hidden = () => doc?.visibilityState === 'hidden';
  function listen(on) {
    if (on === listening || !win) return;
    listening = on;
    for (const e of UNLOCK_EVENTS) (on ? win.addEventListener : win.removeEventListener).call(win, e, gesture, listenerOptions);
  }
  // Running for the first time: wake whoever waited (sound assets load only now).
  function onRunning() {
    listen(false);
    if (unlocked) return;
    unlocked = true;
    for (const fn of waiting.splice(0)) { try { fn(); } catch (error) { console.warn('sound:', error); } }
  }
  function onStateChange() {
    if (disposed || !ctx) return;
    if (ctx.state === 'running') onRunning();
    else if (ctx.state === 'closed') listen(false);
    else if (!hidden()) { resume(); listen(true); } // suspended or interrupted by the system
  }
  function resume() {
    if (!ctx || ctx.state === 'closed' || ctx.state === 'running') return;
    try {
      Promise.resolve(ctx.resume?.()).then(() => { if (ctx?.state === 'running') onRunning(); }, () => {});
    } catch { /* not allowed without a gesture */ }
  }
  function create() {
    if (ctx || !Ctx) return;
    try { ctx = new Ctx(); } catch { ctx = null; return; }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
    ctx.addEventListener?.('statechange', onStateChange);
  }
  // iOS unlocks the output only by starting a source inside the gesture.
  function silentTick() {
    try {
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, 1, 22050);
      source.connect(ctx.destination);
      source.start(0);
      source.onended = () => source.disconnect();
    } catch { /* ignore */ }
  }
  function gesture() {
    if (disposed) return;
    create();
    if (!ctx || ctx.state === 'closed') { listen(false); return; }
    if (ctx.state === 'running') { onRunning(); return; }
    resume();
    silentTick();
    if (ctx.state === 'running') onRunning();
  }
  function visibility() {
    if (disposed || !ctx || ctx.state === 'closed') return;
    if (hidden()) { try { Promise.resolve(ctx.suspend?.()).catch(() => {}); } catch { /* ignore */ } }
    else { resume(); if (ctx.state !== 'running') listen(true); }
  }

  return {
    get context() { return ctx; },
    // Master gain: every sound connects here, never to ctx.destination.
    get output() { return master; },
    get running() { return !disposed && ctx?.state === 'running'; },
    get muted() { return muted; },
    get armed() { return armed; },
    get listening() { return listening; },
    // Arms the gesture listeners (after the first frame).
    start() {
      if (armed || disposed) return;
      armed = true;
      listen(true);
      doc?.addEventListener?.('visibilitychange', visibility);
    },
    // fn() once the context first runs (now, if it already does).
    whenRunning(fn) {
      if (disposed) return;
      if (unlocked) fn(); else waiting.push(fn);
    },
    setMuted(value) {
      muted = Boolean(value);
      writeMute(storage, muted);
      if (master && ctx) {
        const t = ctx.currentTime, g = master.gain;
        g.cancelScheduledValues?.(t);
        g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(muted ? 0 : 1, t + MUTE_RAMP);
      }
      return muted;
    },
    toggleMute() { return this.setMuted(!muted); },
    dispose() {
      if (disposed) return;
      disposed = true;
      listen(false);
      doc?.removeEventListener?.('visibilitychange', visibility);
      waiting.length = 0;
      const c = ctx; ctx = null; master = null;
      c?.removeEventListener?.('statechange', onStateChange);
      if (c?.close) { try { Promise.resolve(c.close()).catch(() => {}); } catch { /* ignore */ } }
    },
  };
}

// Fetches and decodes one sound file; any failure (network, 404, decode) gives null, quietly.
export async function loadSound(ctx, url, fetcher = globalThis.fetch) {
  try {
    const response = await fetcher(url);
    if (!response?.ok) return null;
    const bytes = await response.arrayBuffer();
    // Old Safari only has the callback form of decodeAudioData.
    return await new Promise((resolve, reject) => {
      const promise = ctx.decodeAudioData(bytes, resolve, reject);
      promise?.then?.(resolve, reject);
    });
  } catch {
    return null;
  }
}
