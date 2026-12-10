// Minimal fake WebAudio for node tests: an AudioContext whose state the test drives, nodes that
// record connections and parameter automation, and event targets that can fire their listeners.

export function fakeTarget() {
  const active = new Map();
  return {
    active,
    addEventListener(e, fn) { if (!active.has(e)) active.set(e, new Set()); active.get(e).add(fn); },
    removeEventListener(e, fn) { active.get(e)?.delete(fn); if (active.get(e)?.size === 0) active.delete(e); },
    fire(e, event = {}) { for (const fn of [...(active.get(e) ?? [])]) fn(event); },
    count() { let n = 0; for (const s of active.values()) n += s.size; return n; },
  };
}

function param(value = 0) {
  const p = { value, events: [] };
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues', 'exponentialRampToValueAtTime']) {
    p[m] = (...args) => { p.events.push([m, ...args]); if (m === 'setValueAtTime') p.value = args[0]; return p; };
  }
  return p;
}

// FakeAudioContext class whose instances are pushed to `log.contexts`; `resumeWorks` decides
// whether resume() turns the state to 'running' (it does after a gesture in a real browser).
export function fakeAudio({ initial = 'suspended', resumeWorks = true } = {}) {
  const log = { contexts: [], nodes: [], resumes: 0, suspends: 0, closes: 0, sources: 0 };
  class FakeNode {
    constructor(kind, ctx) { this.kind = kind; this.ctx = ctx; this.outputs = []; log.nodes.push(this); }
    connect(n) { this.outputs.push(n); return n; }
    disconnect() { this.outputs = []; }
  }
  class FakeAudioContext {
    constructor() {
      this.state = initial; this.currentTime = 0; this.listeners = fakeTarget();
      this.destination = new FakeNode('destination', this);
      log.contexts.push(this);
    }
    addEventListener(e, fn) { this.listeners.addEventListener(e, fn); }
    removeEventListener(e, fn) { this.listeners.removeEventListener(e, fn); }
    setState(state) { this.state = state; this.listeners.fire('statechange'); }
    resume() { log.resumes++; if (resumeWorks && this.state !== 'closed') this.setState('running'); return Promise.resolve(); }
    suspend() { log.suspends++; this.setState('suspended'); return Promise.resolve(); }
    close() { log.closes++; this.setState('closed'); return Promise.resolve(); }
    createGain() { const n = new FakeNode('gain', this); n.gain = param(1); return n; }
    createBiquadFilter() { const n = new FakeNode('filter', this); n.frequency = param(); n.Q = param(); return n; }
    createOscillator() { const n = new FakeNode('osc', this); n.frequency = param(); n.start = () => {}; n.stop = () => {}; return n; }
    createBuffer(channels, length, rate) { return { channels, length, sampleRate: rate, duration: length / rate }; }
    createBufferSource() {
      log.sources++;
      const n = new FakeNode('source', this);
      n.playbackRate = param(1); n.started = null; n.stopped = false;
      n.start = (when = 0) => { n.started = when; };
      n.stop = () => { n.stopped = true; };
      n.end = () => n.onended?.();
      return n;
    }
    decodeAudioData(bytes) { return Promise.resolve({ duration: bytes.byteLength / 1000, bytes }); }
  }
  return { FakeAudioContext, log };
}

export function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
}
