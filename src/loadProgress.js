// Loading progress for the start screen: byte progress of the downloads (data files, app code,
// ground textures, sky HDRI), then a "preparing graphics" step while the pipelines compile.
// Each task has an expected size in bytes; a known total (Content-Length) or more bytes read
// than expected raise it, so a compressed or estimated size never pushes past 100 %.
// The bar never moves back. createLoadProgress and progressLabel are pure (node-tested);
// bindProgressBar is the small DOM part.

export const DOWNLOAD_SHARE = .9;

export function createLoadProgress() {
  const tasks = new Map(), listeners = new Set();
  let stage = 'download', shown = 0;
  const emit = () => { for (const fn of listeners) fn(); };
  const size = t => Math.max(t.expected, t.total, t.loaded, 1);
  const task = key => { if (!tasks.has(key)) api.add(key); return tasks.get(key); };
  const api = {
    add(key, expected = 0) {
      if (!tasks.has(key)) tasks.set(key, { expected, total: 0, loaded: 0, done: false });
      emit();
      return api;
    },
    bytes(key, loaded, total = 0) {
      const t = task(key);
      if (t.done) return;
      t.loaded = Math.max(t.loaded, loaded || 0);
      if (total > 0) t.total = total;
      emit();
    },
    // Progress as a share of the task (for downloads counted in files, not bytes).
    part(key, share) {
      const t = task(key);
      api.bytes(key, Math.min(1, Math.max(0, share)) * size(t));
    },
    done(key) {
      const t = task(key);
      t.done = true; t.loaded = size(t);
      emit();
    },
    stage(next) { stage = next; emit(); },
    snapshot() {
      let loaded = 0, total = 0;
      for (const t of tasks.values()) { const s = size(t); total += s; loaded += Math.min(t.loaded, s); }
      const download = total ? loaded / total : 0;
      const raw = stage === 'done' ? 1 : stage === 'compile' ? Math.max(DOWNLOAD_SHARE, download * DOWNLOAD_SHARE) : download * DOWNLOAD_SHARE;
      shown = Math.min(1, Math.max(shown, raw));
      return { fraction: shown, loaded, total, stage };
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return api;
}

// Step text under the bar (Russian, decimal comma).
export function progressLabel({ loaded, total, stage }) {
  if (stage === 'compile') return 'Готовим графику…';
  if (stage === 'done') return 'Готово';
  const mb = n => (n / 1e6).toFixed(1).replace('.', ',');
  if (total && loaded >= total) return 'Собираем сцену…';
  return total ? `Загрузка: ${mb(loaded)} из ${mb(total)} МБ` : 'Загрузка…';
}

// Shared instance: prefetch.js, entry.js and main.js report into it.
export const loadProgress = createLoadProgress();

// Fills #status .progress (role=progressbar) and its step label, once per animation frame.
export function bindProgressBar(progress, { doc = globalThis.document, raf = globalThis.requestAnimationFrame } = {}) {
  const bar = doc.querySelector('#status .progress'), fill = bar?.querySelector('.progress-fill'), step = doc.querySelector('#status .progress-step');
  if (!bar || !fill) return () => {};
  let queued = false;
  const render = () => {
    queued = false;
    const s = progress.snapshot(), percent = Math.round(s.fraction * 100);
    fill.style.transform = `scaleX(${s.fraction})`;
    bar.setAttribute('aria-valuenow', String(percent));
    if (step) step.textContent = progressLabel(s);
  };
  render();
  return progress.subscribe(() => { if (!queued) { queued = true; raf(render); } });
}
