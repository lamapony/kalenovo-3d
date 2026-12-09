import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bindCredits, bindHelp } from '../src/help.js';

// Minimal DOM stand-ins: a <dialog> that fires 'close', buttons with listeners.
function fakeDom() {
  const on = () => { const l = {}; return { l, addEventListener: (t, f) => { (l[t] ??= []).push(f); }, fire(t, e = {}) { for (const f of l[t] ?? []) f(e); } }; };
  const attrs = () => { const a = {}; return { a, setAttribute: (k, v) => { a[k] = v; } }; };
  const button = { ...on(), ...attrs(), focused: 0, focus() { this.focused++; } };
  const close = { ...on() }, dogKeys = { hidden: false };
  const dialog = {
    ...on(), open: false,
    showModal() { this.open = true; },
    close() { this.open = false; this.fire('close'); },
    querySelector: s => (s === '.help-close' ? close : s === '.help-dog' ? dogKeys : null),
  };
  const doc = { pointerLockElement: null, exited: 0, exitPointerLock() { this.exited++; this.pointerLockElement = null; },
    querySelector: s => (s === '#help' ? button : s === '#help-panel' ? dialog : null) };
  return { doc, button, close, dialog, dogKeys };
}

test('help: the «?» button opens and closes it, focus goes back to the button', () => {
  const dom = fakeDom();
  bindHelp({ doc: dom.doc });
  dom.button.fire('click');
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.button.a['aria-expanded'], 'true');
  dom.button.fire('click');
  assert.equal(dom.dialog.open, false);
  assert.equal(dom.button.a['aria-expanded'], 'false');
  assert.equal(dom.button.focused, 1);
});

test('help: the close button and a tap outside close it, a tap inside does not', () => {
  const dom = fakeDom();
  bindHelp({ doc: dom.doc });
  dom.button.fire('click');
  dom.dialog.fire('click', { target: {} });
  assert.equal(dom.dialog.open, true);
  dom.dialog.fire('click', { target: dom.dialog });
  assert.equal(dom.dialog.open, false);
  dom.button.fire('click');
  dom.close.fire('click');
  assert.equal(dom.dialog.open, false);
});

test('help: opening releases pointer lock; dog keys only with the dog', () => {
  const dom = fakeDom();
  dom.doc.pointerLockElement = {};
  bindHelp({ doc: dom.doc });
  assert.equal(dom.dogKeys.hidden, true);
  dom.button.fire('click');
  assert.equal(dom.doc.exited, 1);
  const withDog = fakeDom();
  bindHelp({ doc: withDog.doc, dog: true });
  assert.equal(withDog.dogKeys.hidden, false);
});

test('help: the panel lists the desktop, dog and touch controls', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const panel = html.slice(html.indexOf('<dialog id="help-panel"'), html.indexOf('</dialog>'));
  for (const key of ['WASD', 'Shift', 'Мышь', 'Esc', '<dt>R</dt>', '<dt>L</dt>', '<dt>B</dt>', '<dt>C</dt>', 'Колесо', 'Джойстик', 'Тянуть']) assert.ok(panel.includes(key), key);
  assert.match(html, /<button id="help"[^>]*aria-controls="help-panel"/);
});

test('help: the panel and its ancestors leave pinch zoom and scrolling to the browser', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  // Rules for the dialog, html or body must not restrict touch-action (pinch zoom in the help).
  for (const rule of css.match(/[^{}]+\{[^}]*\}/g)) {
    const selectors = rule.slice(0, rule.indexOf('{')).split(',').map(x => x.trim());
    const touchAction = /touch-action:\s*([^;}]+)/.exec(rule)?.[1].trim();
    if (!touchAction || touchAction === 'auto') continue;
    for (const sel of selectors) assert.ok(!/^(#help-panel|html|body|:root)\b/.test(sel) || /#walk|#scene|touch-stick/.test(sel), `${sel} { touch-action: ${touchAction} }`);
  }
});

test('credits: the phone toggle expands and folds the full attribution', () => {
  const classes = new Set(), attrs = { 'aria-expanded': 'false' }, listeners = [];
  const footer = { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  const toggle = { closest: () => footer, getAttribute: k => attrs[k], setAttribute: (k, v) => { attrs[k] = v; }, addEventListener: (t, f) => listeners.push(f) };
  bindCredits({ doc: { querySelector: s => (s === '#credits-toggle' ? toggle : null) } });
  listeners[0]();
  assert.ok(classes.has('open'));
  assert.equal(attrs['aria-expanded'], 'true');
  listeners[0]();
  assert.equal(classes.has('open'), false);
  assert.equal(attrs['aria-expanded'], 'false');
});

test('credits: every attribution stays in the footer', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const footer = html.slice(html.indexOf('<footer>'), html.indexOf('</footer>'));
  const full = footer.slice(footer.indexOf('id="credits"'));
  for (const text of ['© OpenStreetMap contributors (ODbL)', 'Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
    'href="https://github.com/zhu-xlab/GlobalBuildingAtlas"', 'href="https://creativecommons.org/licenses/by-nc/4.0/"', 'CC BY-NC 4.0', 'Poly Haven', 'ambientCG']) assert.ok(full.includes(text), text);
  assert.match(footer, /<button id="credits-toggle"[^>]*aria-controls="credits"[^>]*>Данные и лицензии</);
  assert.match(footer, /class="credits-short">© OpenStreetMap contributors/);
});
