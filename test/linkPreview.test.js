import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const meta = attr => html.match(new RegExp(`<meta (?:property|name)="${attr}" content="([^"]*)"`))?.[1];

test('link preview: Open Graph and Twitter tags point to an absolute 1200x630 image', () => {
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('og:url'), 'https://hometown.dmitrii.dk/');
  assert.equal(meta('og:locale'), 'ru_RU');
  assert.equal(meta('twitter:card'), 'summary_large_image');
  const title = html.match(/<title>([^<]*)<\/title>/)[1];
  assert.equal(meta('og:title'), title);
  assert.equal(meta('twitter:title'), title);
  const description = meta('description');
  assert.equal(meta('og:description'), description);
  assert.equal(meta('twitter:description'), description);
  for (const key of ['og:image', 'twitter:image']) assert.equal(meta(key), 'https://hometown.dmitrii.dk/og.png');
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
});

test('canonical: one link to the public host, equal to og:url', () => {
  const links = [...html.matchAll(/<link rel="canonical" href="([^"]*)" \/>/g)].map(m => m[1]);
  assert.deepEqual(links, ['https://hometown.dmitrii.dk/']);
  assert.equal(meta('og:url'), links[0]);
});

test('link preview: public/og.png is a 1200x630 PNG under 600 KB', () => {
  const file = new URL('../public/og.png', import.meta.url);
  const png = readFileSync(file);
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.ok(statSync(file).size < 600 * 1024);
});

test('home screen icon: index.html links a 180x180 opaque PNG under 20 KB', () => {
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" \/>/);
  const file = new URL('../public/apple-touch-icon.png', import.meta.url);
  const png = readFileSync(file);
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(png.readUInt32BE(16), 180);
  assert.equal(png.readUInt32BE(20), 180);
  // Colour type 2 (RGB, no alpha): iOS would fill transparent corners with black.
  assert.equal(png[25], 2);
  assert.ok(statSync(file).size < 20 * 1024);
});
