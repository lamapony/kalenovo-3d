import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupSeasonButton } from '../src/seasonButton.js';

test('season button switches both ways while preserving the URL', () => {
  for (const [season, next, label, pressed] of [
    ['winter', 'summer', 'Зима · Включить лето', 'false'],
    ['summer', 'winter', 'Лето · Включить зиму', 'true'],
  ]) {
    const button = {
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, callback) { this[name] = callback; },
    };
    const location = {
      href: `https://example.test/walk?view=street&cam=1%2C2&quality=low&webgl=1&season=${season}#scene`,
      assign(url) { this.destination = url; },
    };
    setupSeasonButton(button, season, location);
    assert.equal(button.textContent, label);
    assert.equal(button['aria-pressed'], pressed);
    button.click();
    const url = new URL(location.destination);
    assert.equal(url.searchParams.get('season'), next);
    assert.equal(url.searchParams.get('view'), 'street');
    assert.equal(url.searchParams.get('cam'), '1,2');
    assert.equal(url.searchParams.get('quality'), 'low');
    assert.equal(url.searchParams.get('webgl'), '1');
    assert.equal(url.hash, '#scene');
  }
});
