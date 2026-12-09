// «?» help panel: a modal <dialog> (Esc closes it natively), also closed by its close button,
// the «?» button or a tap outside; focus returns to the «?» button. The dog keys show only with
// the player dog. Bound from the entry chunk, so it works while the scene still loads.
export function bindHelp({ doc = globalThis.document, dog = false } = {}) {
  const button = doc.querySelector('#help'), dialog = doc.querySelector('#help-panel');
  if (!button || !dialog?.showModal) { if (button) button.hidden = true; return null; }
  const dogKeys = dialog.querySelector('.help-dog');
  if (dogKeys) dogKeys.hidden = !dog;
  const open = () => {
    if (doc.pointerLockElement) doc.exitPointerLock?.();
    dialog.showModal();
    button.setAttribute('aria-expanded', 'true');
  };
  const close = () => { if (dialog.open) dialog.close(); };
  button.addEventListener('click', () => (dialog.open ? close() : open()));
  dialog.querySelector('.help-close')?.addEventListener('click', close);
  // A click on the dialog box itself (not its content) is the backdrop: a tap outside.
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('close', () => { button.setAttribute('aria-expanded', 'false'); button.focus(); });
  return { open, close };
}

// Game keys stay off while the help panel is open, so it can scroll by arrows and Space:
// returns a check for the walker, the dog and main.js (L).
export function helpGate({ doc = globalThis.document } = {}) {
  const dialog = doc?.querySelector?.('#help-panel');
  return () => Boolean(dialog?.open);
}

// Phone footer: one short credits line and «Данные и лицензии», which shows the full
// attribution text (always shown on wider screens by CSS).
export function bindCredits({ doc = globalThis.document } = {}) {
  const toggle = doc.querySelector('#credits-toggle'), footer = toggle?.closest?.('footer');
  if (!toggle || !footer) return null;
  const set = open => { footer.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open)); };
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
  return { set };
}
