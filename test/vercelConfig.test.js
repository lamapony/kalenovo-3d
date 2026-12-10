import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// vercel.json sets cache headers only: hashed Vite assets for a year, the named static files for a day.
test('vercel.json: cache headers only, no rewrites or other routing', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(config), ['headers']);
  const rules = Object.fromEntries(config.headers.map(({ source, headers }) => {
    assert.deepEqual(headers.map(h => h.key), ['Cache-Control']);
    return [source, headers[0].value];
  }));
  assert.deepEqual(rules, {
    '/assets/(.*)': 'public, max-age=31536000, immutable',
    '/textures/(.*)': 'public, max-age=86400',
    '/env/(.*)': 'public, max-age=86400',
    '/sounds/(.*)': 'public, max-age=86400',
    '/models/(.*)': 'public, max-age=86400',
  });
});
