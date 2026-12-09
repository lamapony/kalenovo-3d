// Car horn of the life layer: a vehicle stopped for the player for HORN.after seconds gives a short
// UAZ-like double (or triple) honk, then keeps quiet for HORN.every seconds. hornPlan is pure (node
// tests); createHorn is the tiny WebAudio synth (two detuned oscillators through a lowpass, short
// envelopes, volume falling with distance). No audio context before a user gesture, no audio nodes
// at all with ?sound=0.

export const HORN = Object.freeze({ after: 3, every: 10, beep: .2, gap: .13, ref: 6, range: 70, volume: .22 });

// stopped: seconds the car has been standing for the obstacle; now: clock (s); last: time of its
// previous honk (-Infinity: none); count: 2 or 3 beeps. -> [[start, duration], ...] (absolute) or
// null (no honk now).
export function hornPlan(stopped, now, last = -Infinity, count = 2, H = HORN) {
  if (!(stopped >= H.after) || now - last < H.every) return null;
  return Array.from({ length: count }, (_, i) => [now + i * (H.beep + H.gap), H.beep]);
}

// Gain for a listener d metres away: full within ref, falling as 1/d, silent past range.
export const hornGain = (d, H = HORN) => (d > H.range ? 0 : H.volume * Math.min(1, H.ref / Math.max(d, 1e-3)));

// enabled: ?sound=1. -> {play(beeps, distance), dispose()} or null when disabled. The AudioContext is
// created on the first pointer or key press (browser autoplay rules), so nothing plays before that.
export function createHorn({ enabled = true, target = globalThis.window } = {}) {
  if (!enabled) return null;
  let ctx = null, disposed = false;
  const events = ['pointerdown', 'keydown'];
  const start = () => {
    if (disposed) return;
    events.forEach(e => target?.removeEventListener(e, start));
    const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (Ctx) ctx = new Ctx();
  };
  events.forEach(e => target?.addEventListener(e, start));
  return {
    get ready() { return !!ctx && ctx.state === 'running'; },
    // beeps: hornPlan times in seconds of the caller's clock, relative to its `now` (first beep now).
    play(beeps, distance) {
      const gain = hornGain(distance);
      if (!ctx || ctx.state !== 'running' || !beeps?.length || gain <= 0) return;
      const t0 = ctx.currentTime + .02, base = beeps[0][0];
      const out = ctx.createGain(), filter = ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 1700; filter.Q.value = 2;
      out.gain.value = 0;
      filter.connect(out).connect(ctx.destination);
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
      oscs[0].onended = () => { oscs.forEach(o => o.disconnect()); filter.disconnect(); out.disconnect(); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      events.forEach(e => target?.removeEventListener(e, start));
      const c = ctx; ctx = null;
      if (c?.close) Promise.resolve(c.close()).catch(() => {});
    },
  };
}
