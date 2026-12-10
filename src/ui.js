// Icon helpers for the few controls the scripts change: the icons are symbols of the inline
// sprite in index.html (#i-…), so nothing is fetched and there are no words to translate.
// The words stay for assistive technology only: aria-label, title and visually hidden text.

const SVG = 'http://www.w3.org/2000/svg';
// One label for every reload button (the error status and the play button after a failed start).
export const RELOAD_LABEL = 'Обновить страницу';

// <svg class="icon"><use href="#i-name"/></svg>; decorative unless a label is given.
export function iconElement(doc, name, { label = null, className = 'icon' } = {}) {
  const svg = doc.createElementNS(SVG, 'svg'), use = doc.createElementNS(SVG, 'use');
  svg.setAttribute('class', className);
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// Icon-only button: swaps its icon and keeps the label in aria-label and title.
export function setIconButton(button, name, label) {
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
  const use = button.querySelector('use');
  if (use) use.setAttribute('href', `#i-${name}`);
  else button.replaceChildren(iconElement(button.ownerDocument, name));
}

// #status as an icon (warning by default) with an optional short visible detail (technical
// names such as «WebGPU · WebGL2»); the full sentence is read by screen readers only.
// reload adds an icon button that reloads the page.
export function showStatus(status, { message, icon = 'warn', detail = '', reload = false, win = globalThis.window }) {
  const doc = status.ownerDocument;
  const said = doc.createElement('span');
  said.className = 'sr-only'; said.textContent = message;
  const parts = [iconElement(doc, icon, { className: 'icon status-icon' }), said];
  if (detail) { const small = doc.createElement('span'); small.className = 'status-detail'; small.textContent = detail; parts.push(small); }
  if (reload) {
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'icon-button status-reload';
    setIconButton(button, 'reload', RELOAD_LABEL);
    button.addEventListener('click', () => win.location.reload());
    parts.push(button);
  }
  status.replaceChildren(...parts);
  status.classList.add('error');
  status.hidden = false;
}

// Says a short message once through a polite live region (#announce), e.g. that the walk can start.
export function announce(region, message) {
  if (!region) return;
  region.textContent = '';
  setTimeout(() => { region.textContent = message; }, 100);
}
