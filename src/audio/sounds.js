// Game sounds on the shared engine (engine.js): village ambience, snow steps that follow the
// player's speed, the dog's bark, village dogs barking back and a synthesized landing thump. The owner's own generated sounds in public/sounds/
// (CREDITS.md) are fetched and decoded only once the engine first runs (after a user gesture,
// which main.js arms only after the first frame), never during the loading screen; a failed
// fetch or decode leaves that sound silent and the game running.
// Pure parts (stepParams, moveSpeed, createOneShotGuard, barkRate) are node tested.
import { loadSound } from './engine.js';

// Levels relative to the files (ambience -26.6 dBFS RMS, steps -31.1, bark -26.2): the ambience
// sits under the steps, the bark and the horn (horn.js HORN.volume).
export const SOUND = Object.freeze({ ambience: .35, steps: .85, bark: .9, fadeIn: 2, stepTau: .12 });
export const SOUND_FILES = Object.freeze({ ambience: 'ambience-loop.mp3', steps: 'snow-steps-loop.mp3', bark: 'bark.mp3' });

// Step loop rate by ground speed (m/s): the dog's walk 1.5, trot 3.4 (the walker's walk), gallop
// and the walker's sprint 8 (dog/player.js DOG_MOVE, controls.js).
export const STEP_RATES = Object.freeze([[1.5, .8], [3.4, 1], [8, 1.25]]);
const STILL = .15, FULL = 8;

// speed (m/s) -> { gain 0..1, rate }: silent standing, full at a gallop or sprint.
export function stepParams(speed) {
  const s = Number.isFinite(speed) ? speed : 0;
  if (s <= STILL) return { gain: 0, rate: STEP_RATES[0][1] };
  const gain = Math.min(1, Math.sqrt(s / FULL));
  let rate = STEP_RATES[STEP_RATES.length - 1][1];
  if (s <= STEP_RATES[0][0]) rate = STEP_RATES[0][1];
  else for (let i = 1; i < STEP_RATES.length; i++) {
    const [s0, r0] = STEP_RATES[i - 1], [s1, r1] = STEP_RATES[i];
    if (s <= s1) { rate = r0 + (r1 - r0) * (s - s0) / (s1 - s0); break; }
  }
  return { gain, rate };
}

// Horizontal speed between two positions over dt; a jump faster than max (reset, teleport) is 0.
export function moveSpeed(prev, next, dt, max = 12) {
  if (!(dt > 0) || !prev || !next) return 0;
  const v = Math.hypot(next.x - prev.x, next.z - prev.z) / dt;
  return Number.isFinite(v) && v <= max ? v : 0;
}

// One sound at a time: start(now, duration) is refused while the previous one still plays.
export function createOneShotGuard() {
  let until = -Infinity;
  return {
    busy: now => now < until,
    start(now, duration) {
      if (now < until) return false;
      until = now + Math.max(0, duration);
      return true;
    },
    end() { until = -Infinity; },
  };
}

export const barkRate = (random = Math.random) => .95 + .1 * random();

// Landing thump in the snow (synthesized: a short burst of low-passed noise, no file). fall: the
// vertical speed at the touch-down (m/s; the dog's 0.7 m jump lands at about 5); quiet below
// THUMP.min, full at THUMP.full. -> { gain, cutoff Hz, duration s } or null (too soft to hear).
export const THUMP = Object.freeze({ min: .8, full: 5, gain: .55, cutoff: [260, 520], duration: .16 });
export function thumpParams(fall, T = THUMP) {
  const f = Number.isFinite(fall) ? fall : 0;
  if (f < T.min) return null;
  const k = Math.min(1, (f - T.min) / (T.full - T.min));
  return { gain: T.gain * (.25 + .75 * k), cutoff: T.cutoff[0] + (T.cutoff[1] - T.cutoff[0]) * k, duration: T.duration * (.7 + .3 * k) };
}

// A village dog barking back: the bark file at a lower level and another pitch, quieter with
// distance (full within VILLAGE_BARK.ref m, silent past range). -> { gain, rate } or null.
export const VILLAGE_BARK = Object.freeze({ gain: .45, ref: 6, range: 60, rate: [.82, .92] });
export function villageBarkParams(distance, random = Math.random, V = VILLAGE_BARK) {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : Infinity;
  if (d > V.range) return null;
  return { gain: V.gain * Math.min(1, V.ref / Math.max(d, 1e-3)), rate: V.rate[0] + (V.rate[1] - V.rate[0]) * random() };
}

const baseUrl = () => (import.meta.env ? import.meta.env.BASE_URL : '/');

// engine: createSoundEngine() or null (?sound=0, lifeFreeze) -> null.
export function createGameSounds(engine, { base = baseUrl(), fetcher = globalThis.fetch, random = Math.random } = {}) {
  if (!engine) return null;
  const buffers = {}, guard = createOneShotGuard(), villageGuard = createOneShotGuard(), live = new Set();
  let steps = null, disposed = false, last = { gain: -1, rate: -1 }, noise = null;

  function loop(ctx, buffer, level, fade) {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffer; source.loop = true;
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    if (fade) gain.gain.linearRampToValueAtTime(level, t + fade);
    source.connect(gain).connect(engine.output);
    source.start(t);
    live.add(source);
    return { source, gain };
  }
  async function load() {
    const ctx = engine.context;
    if (!ctx || disposed) return;
    const names = Object.keys(SOUND_FILES);
    const loaded = await Promise.all(names.map(name => loadSound(ctx, `${base}sounds/${SOUND_FILES[name]}`, fetcher)));
    if (disposed || engine.context !== ctx) return;
    names.forEach((name, i) => { if (loaded[i]) buffers[name] = loaded[i]; });
    if (buffers.ambience) loop(ctx, buffers.ambience, SOUND.ambience, SOUND.fadeIn);
    if (buffers.steps) steps = loop(ctx, buffers.steps, 0, 0);
  }
  engine.whenRunning(() => { load().catch(() => {}); });

  return {
    get loaded() { return Object.keys(buffers); },
    // speed: the player's ground speed (m/s), every frame.
    update(speed) {
      const ctx = engine.context;
      if (!steps || !ctx) return;
      const p = stepParams(speed), gain = p.gain * SOUND.steps;
      if (Math.abs(gain - last.gain) < .005 && Math.abs(p.rate - last.rate) < .005) return;
      const t = ctx.currentTime;
      steps.gain.gain.setTargetAtTime(gain, t, SOUND.stepTau);
      steps.source.playbackRate.setTargetAtTime(p.rate, t, SOUND.stepTau);
      last = { gain, rate: p.rate };
    },
    // The dog barked: one bark at a time, slightly varied pitch. -> whether it plays.
    bark() {
      const ctx = engine.context, buffer = buffers.bark;
      if (disposed || !engine.running || !ctx || !buffer) return false;
      const rate = barkRate(random);
      if (!guard.start(ctx.currentTime, buffer.duration / rate)) return false;
      const source = ctx.createBufferSource(), gain = ctx.createGain();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      gain.gain.value = SOUND.bark;
      source.connect(gain).connect(engine.output);
      source.onended = () => { guard.end(); live.delete(source); source.disconnect(); gain.disconnect(); };
      source.start(ctx.currentTime);
      live.add(source);
      return true;
    },
    // A village dog barked d metres from the listener: the same bark, lower and quieter, one at a time.
    villageBark(distance) {
      const ctx = engine.context, buffer = buffers.bark, p = villageBarkParams(distance, random);
      if (disposed || !engine.running || !ctx || !buffer || !p) return false;
      if (!villageGuard.start(ctx.currentTime, buffer.duration / p.rate)) return false;
      const source = ctx.createBufferSource(), gain = ctx.createGain();
      source.buffer = buffer;
      source.playbackRate.value = p.rate;
      gain.gain.value = p.gain;
      source.connect(gain).connect(engine.output);
      source.onended = () => { villageGuard.end(); live.delete(source); source.disconnect(); gain.disconnect(); };
      source.start(ctx.currentTime);
      live.add(source);
      return true;
    },
    // Soft thump of a landing in the snow (fall: vertical speed at the touch-down, m/s).
    thump(fall) {
      const ctx = engine.context, p = thumpParams(fall);
      if (disposed || !engine.running || !ctx || !p) return false;
      if (!noise || noise.sampleRate !== ctx.sampleRate) {
        // One 0.25 s noise buffer per context, reused by every thump.
        const n = Math.round(ctx.sampleRate * .25), data = new Float32Array(n);
        for (let i = 0; i < n; i++) data[i] = random() * 2 - 1;
        noise = ctx.createBuffer(1, n, ctx.sampleRate);
        if (noise.copyToChannel) noise.copyToChannel(data, 0); else noise.getChannelData?.(0)?.set(data);
      }
      const t = ctx.currentTime, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      source.buffer = noise;
      filter.type = 'lowpass'; filter.frequency.value = p.cutoff; filter.Q.value = .7;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(p.gain, t + .008);
      gain.gain.exponentialRampToValueAtTime(.001, t + p.duration);
      source.connect(filter).connect(gain).connect(engine.output);
      source.onended = () => { live.delete(source); source.disconnect(); filter.disconnect(); gain.disconnect(); };
      source.start(t); source.stop(t + p.duration + .02);
      live.add(source);
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const source of live) { try { source.stop(); source.disconnect(); } catch { /* ended */ } }
      live.clear(); steps = null;
    },
  };
}
