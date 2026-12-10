import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { iconElement, setIconButton, showStatus } from '../src/ui.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const body = html.slice(html.indexOf('<body'), html.indexOf('</body>'));
const sprite = body.slice(body.indexOf('<svg class="sprite"'), body.indexOf('</svg>', body.indexOf('<svg class="sprite"')) + 6);
const panel = html.slice(html.indexOf('<dialog id="help-panel"'), html.indexOf('</dialog>'));

// Text a sighted user reads in the static UI: index.html body without the script, the licence
// footer (attributions must stay), icons (their <title> is a tooltip) and visually hidden text.
function visibleText(markup) {
  return markup.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<footer[\s\S]*?<\/footer>/g, '')
    .replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<(\w+) class="sr-only">[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, 'x').replace(/\s+/g, ' ').trim();
}
// Measured with visibleText on index.html of 027951a (the text UI before the icons).
const BEFORE_VISIBLE_CHARS = 644;
const VISIBLE_CAP = 100; // now: the name, the house label and key caps (about 85)

test('ui icons: the static UI shows far less text than before', () => {
  const text = visibleText(body);
  assert.ok(text.length <= VISIBLE_CAP, `${text.length} chars: ${text}`);
  assert.ok(text.length < BEFORE_VISIBLE_CHARS / 4, `${text.length} vs ${BEFORE_VISIBLE_CHARS}`);
  // What stays: the village name, the family house label and key caps.
  assert.match(text, /^Калёново /);
  assert.ok(text.includes('Толстихина, 45'));
});

test('ui icons: every button is labelled by aria-label and title, its own text is only key caps', () => {
  const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(buttons.length >= 6, 'lights, reset, help, enter, credits, close');
  for (const [, attrs, inner] of buttons) {
    const label = /aria-label="([^"]+)"/.exec(attrs)?.[1], title = /title="([^"]+)"/.exec(attrs)?.[1];
    assert.ok(label && title, attrs);
    assert.ok(title.startsWith(label), `${label} / ${title}`);
    assert.match(inner, /<svg class="icon[^"]*" aria-hidden="true"><use href="#i-[\w-]+"\/><\/svg>/, label);
    assert.equal(visibleText(inner.replace(/<kbd aria-hidden="true">\w<\/kbd>/g, '')), '', label);
  }
  // Keyboard shortcuts on the two buttons with keys.
  assert.match(html, /<button id="lights"[^>]*aria-pressed="true"[^>]*aria-keyshortcuts="L"/);
  assert.match(html, /<button id="reset"[^>]*aria-keyshortcuts="R"/);
  assert.match(html, /<dialog id="help-panel" aria-label="Как гулять">/);
});

test('ui icons: every svg is decorative (aria-hidden) or a labelled image with a title', () => {
  const svgs = [...body.replace(sprite, '').matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/g)];
  assert.ok(svgs.length > 30);
  for (const [, attrs, inner] of svgs) {
    if (/aria-hidden="true"/.test(attrs)) continue;
    const label = /role="img" aria-label="([^"]+)"/.exec(attrs)?.[1];
    assert.ok(label, attrs);
    assert.ok(inner.startsWith(`<title>${label}</title>`), label);
  }
  assert.match(sprite, /^<svg class="sprite" aria-hidden="true" focusable="false">/);
});

test('ui icons: icons are inline, own symbols, nothing is fetched', () => {
  const symbols = new Set([...sprite.matchAll(/<symbol id="(i-[\w-]+)" viewBox="0 0 24 24">/g)].map(m => m[1]));
  assert.equal(symbols.size, (sprite.match(/<symbol\b/g) ?? []).length, 'every symbol is a 24x24 i-* icon');
  for (const [, id] of body.matchAll(/<use href="#([^"]+)"/g)) assert.ok(symbols.has(id), id);
  for (const [, id] of readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').matchAll(/setIconButton\(\w+, '([\w-]+)'/g)) assert.ok(symbols.has(`i-${id}`), id);
  for (const svg of body.match(/<svg[\s\S]*?<\/svg>/g)) {
    assert.doesNotMatch(svg, /<image\b|xlink:href|href="(?!#)|url\(/, 'no external reference in an icon');
  }
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"|fonts\.googleapis|<link[^>]+rel="preload"[^>]+font/);
  assert.doesNotMatch(css, /@import|@font-face|url\(/);
});

test('ui icons: the help panel has no sentences, only key caps and labelled icons', () => {
  const texts = visibleText(panel).split(' ').filter(Boolean);
  for (const word of texts) assert.match(word, /^(?:[A-Z]|Shift|Esc|[↑↓←→])$/, word);
  for (const [, label] of panel.matchAll(/aria-label="([^"]+)"/g)) assert.ok(label.split(' ').length <= 4, label);
  // The hint chips under the play button: key caps and icons only.
  const chips = body.slice(body.indexOf('<div class="hint-panel">'), body.indexOf('<footer>'));
  for (const word of visibleText(chips).split(' ').filter(Boolean)) assert.match(word, /^(?:[A-Z]|Shift)$/, word);
});

test('ui icons: scripts write no sentences into the page, only labels for assistive technology', () => {
  const files = [];
  const walk = dir => { for (const name of readdirSync(dir)) { const p = new URL(name, dir); if (statSync(p).isDirectory()) walk(new URL(`${name}/`, dir)); else if (name.endsWith('.js')) files.push(p); } };
  walk(new URL('../src/', import.meta.url));
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /textContent\s*\+?=\s*[`'"][^`'"]*[А-Яа-яЁё]/, file.pathname);
    assert.doesNotMatch(src, /innerHTML\s*=/, file.pathname);
    assert.doesNotMatch(src, /#look-hint|\.progress-step|status-text/, file.pathname);
  }
});

test('ui icons: phone touch targets are at least 44 px, motion stops with reduced motion', () => {
  assert.match(css, /body\.touch \.icon-button \{ width: 44px; height: 44px; \}/);
  for (const rule of css.match(/#credits-toggle \{[^}]*\}/g)) if (/display: inline-grid/.test(rule)) assert.match(rule, /width: 44px; height: 44px;/);
  assert.match(css, /#enter \{[^}]*width: 72px; height: 72px;/);
  const reduced = /@media \(prefers-reduced-motion: reduce\) \{([^\n]*)\}\n?$/.exec(css)?.[1] ?? '';
  for (const part of ['transition: none', '#status .status-icon { animation: none; }', 'transform: none']) assert.ok(reduced.includes(part), part);
  for (const side of ['top', 'right', 'bottom', 'left']) assert.ok(css.includes(`env(safe-area-inset-${side})`), side);
});

// Minimal DOM for the helpers: elements keep attributes, children and listeners.
function fakeDoc() {
  const doc = {};
  const element = (tag, ns = null) => {
    const el = {
      tag, ns, attrs: {}, children: [], listeners: {}, classes: new Set(), hidden: true, textContent: '', ownerDocument: doc,
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
      append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; },
      addEventListener(t, f) { (this.listeners[t] ??= []).push(f); },
      querySelector(s) { const find = n => { for (const c of n.children ?? []) { if (c.tag === s) return c; const r = find(c); if (r) return r; } return null; }; return find(this); },
      get classList() { return { add: c => el.classes.add(c) }; },
    };
    return el;
  };
  doc.createElement = tag => element(tag);
  doc.createElementNS = (ns, tag) => element(tag, ns);
  return doc;
}

test('ui icons: iconElement is decorative unless labelled', () => {
  const doc = fakeDoc();
  const plain = iconElement(doc, 'play');
  assert.equal(plain.attrs['aria-hidden'], 'true');
  assert.equal(plain.children[0].attrs.href, '#i-play');
  const named = iconElement(doc, 'warn', { label: 'Ошибка' });
  assert.equal(named.attrs.role, 'img');
  assert.equal(named.attrs['aria-label'], 'Ошибка');
  assert.equal(named.attrs['aria-hidden'], undefined);
});

test('ui icons: setIconButton swaps the icon and keeps the label in aria-label and title', () => {
  const doc = fakeDoc();
  const button = doc.createElement('button');
  button.append(iconElement(doc, 'play'));
  setIconButton(button, 'reload', 'Попробовать снова');
  assert.equal(button.attrs['aria-label'], 'Попробовать снова');
  assert.equal(button.attrs.title, 'Попробовать снова');
  assert.equal(button.querySelector('use').attrs.href, '#i-reload');
  assert.equal(button.children.length, 1);
});

test('ui icons: showStatus shows an icon, keeps the sentence for screen readers, can reload', () => {
  const doc = fakeDoc(), status = doc.createElement('div');
  let reloads = 0;
  showStatus(status, { message: 'Не удалось открыть пейзаж.', detail: 'WebGPU · WebGL2', reload: true, win: { location: { reload: () => reloads++ } } });
  assert.equal(status.hidden, false);
  assert.ok(status.classes.has('error'));
  const [icon, said, detail, button] = status.children;
  assert.equal(icon.children[0].attrs.href, '#i-warn');
  assert.equal(icon.attrs['aria-hidden'], 'true');
  assert.equal(said.className, 'sr-only');
  assert.equal(said.textContent, 'Не удалось открыть пейзаж.');
  assert.equal(detail.textContent, 'WebGPU · WebGL2');
  assert.equal(button.attrs['aria-label'], 'Обновить страницу');
  assert.equal(button.attrs.title, 'Обновить страницу');
  button.listeners.click[0]();
  assert.equal(reloads, 1);
  const plain = doc.createElement('div');
  showStatus(plain, { message: 'Графика приостановлена.' });
  assert.equal(plain.children.length, 2, 'icon and the hidden sentence only');
});
