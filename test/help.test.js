import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bindHelp } from '../src/help.js';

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
