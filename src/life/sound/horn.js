// Car horn of the life layer: a vehicle stopped for the player for HORN.after seconds gives a short
// UAZ-like double (or triple) honk, then keeps quiet for HORN.every seconds. hornPlan is pure (node
// tests); createHorn is the tiny WebAudio synth (two detuned oscillators through a lowpass, short
// envelopes, volume falling with distance) on the shared sound engine (src/audio/engine.js). No
// audio before a user gesture, no audio nodes at all with ?sound=0.

export const HORN = Object.freeze({ after: 3, every: 10, beep: .2, gap: .13, ref: 6, range: 70, volume: .22,
  // Reply to the player dog's bark: a stopped or slow car (|speed| < slow m/s) within `range` m of
  // the dog gives one short beep, at most once per `every` s per car and not within `quiet` s of
  // its own honk.
  reply: Object.freeze({ range: 20, slow: 2, every: 6, quiet: 2, beep: .16 }) });

// stopped: seconds the car has been standing for the obstacle; now: clock (s); last: time of its
// previous honk (-Infinity: none); count: 2 or 3 beeps. -> [[start, duration], ...] (absolute) or
// null (no honk now).
export function hornPlan(stopped, now, last = -Infinity, count = 2, H = HORN) {
  if (!(stopped >= H.after) || now - last < H.every) return null;
  return Array.from({ length: count }, (_, i) => [now + i * (H.beep + H.gap), H.beep]);
}

// Reply honk to a bark. h: the car's horn record {last, reply} (times of its last honk and last reply);
// d: metres from the dog; speed: the car's signed speed. -> [[now, duration]] or null.
export function replyPlan(h, now, d, speed, H = HORN) {
  const R = H.reply;
  if (!(d <= R.range) || !(Math.abs(speed) < R.slow)) return null;
  if (now - (h.reply ?? -Infinity) < R.every || now - (h.last ?? -Infinity) < R.quiet) return null;
  return [[now, R.beep]];
}

// Gain for a listener d metres away: full within ref, falling as 1/d, silent past range.
export const hornGain = (d, H = HORN) => (d > H.range ? 0 : H.volume * Math.min(1, H.ref / Math.max(d, 1e-3)));

// engine: the game's shared sound engine (src/audio/engine.js), null with ?sound=0 or lifeFreeze.
// -> {ready, play(beeps, distance), dispose()} or null without an engine. The horn owns no
// AudioContext: it plays through the engine's master gain (mute) once the engine runs (after a
// user gesture), so nothing plays before that.
export function createHorn({ engine = null } = {}) {
  if (!engine) return null;
  let disposed = false;
  const live = new Set();
  return {
    get ready() { return !disposed && engine.running; },
    // beeps: hornPlan times in seconds of the caller's clock, relative to its `now` (first beep now).
    play(beeps, distance) {
      const gain = hornGain(distance), ctx = engine.context, dest = engine.output;
      if (disposed || !engine.running || !ctx || !dest || !beeps?.length || gain <= 0) return;
      const t0 = ctx.currentTime + .02, base = beeps[0][0];
      const out = ctx.createGain(), filter = ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 1700; filter.Q.value = 2;
      out.gain.value = 0;
      filter.connect(out).connect(dest);
      for (const [at, dur] of beeps) {
        const s = t0 + at - base;
        out.gain.setValueAtTime(0, s);
        out.gain.linearRampToValueAtTime(gain, s + .015);
        out.gain.setValueAtTime(gain, s + dur - .03);
        out.gain.linearRampToValueAtTime(0, s + dur);
      }
      const end = t0 + beeps[beeps.length - 1][0] - base + beeps[beeps.length - 1][1] + .05;
      const oscs = [['square', 392], ['sawtooth', 404]].map(([type, f]) => {
        const o = ctx.createOscillator();
        o.type = type; o.frequency.value = f;
        o.connect(filter); o.start(t0); o.stop(end);
        return o;
      });
      const nodes = [...oscs, filter, out];
      live.add(nodes);
      oscs[0].onended = () => { live.delete(nodes); nodes.forEach(n => n.disconnect()); };
    },
    // Stops honks still sounding; the shared context stays (the engine owns it).
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const nodes of live) for (const n of nodes) { try { n.stop?.(); n.disconnect(); } catch { /* ended */ } }
      live.clear();
    },
  };
}
