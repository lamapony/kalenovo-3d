// Draws one frame before the start button is enabled, then yields one animation frame so the
// browser presents it and the loading bar repaints (at most WAIT_MS: a hidden tab gets no
// animation frames). A failed warm-up is not fatal: the loop's first frame does the same work,
// as it did before the warm-up existed.
const WAIT_MS = 250;
const nextAnimationFrame = () => new Promise(resolve => {
  const timer = setTimeout(resolve, WAIT_MS);
  requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
});

export async function warmUp(frame, { now = () => performance.now(), nextFrame = nextAnimationFrame } = {}) {
  try { frame(now()); } catch (error) { console.warn('Warm-up frame failed', error); }
  await nextFrame();
}
