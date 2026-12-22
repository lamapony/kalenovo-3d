// Page lifecycle of the live layer (no three/DOM imports, so node --test can drive it with fakes).
// pagehide fires on a real unload (persisted false) and when the page enters the back/forward
// cache (persisted true); a cached page comes back as it was, with nothing to rebuild the layer,
// so only a real unload disposes it. Listens only while life is enabled.
// Returns release(): disposes life once and removes the listener (device lost, start error).
// others: more objects with dispose() (the parked vehicles) released together with life, once.
export function releaseOnUnload(life, target, others = []) {
  const releaseOthers = () => { for (const o of others.splice(0)) o?.dispose(); };
  if (!life) return releaseOthers;
  let released = false;
  const onPageHide = event => { if (!event?.persisted) release(); };
  function release() {
    if (released) return;
    released = true;
    target?.removeEventListener('pagehide', onPageHide);
    life.dispose();
    releaseOthers();
  }
  if (life.enabled) target?.addEventListener('pagehide', onPageHide);
  return release;
}
