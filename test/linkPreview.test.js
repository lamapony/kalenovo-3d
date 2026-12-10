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
  for (const key of ['og:image', 'twitter:image']) assert.equal(meta(key), 'https://hometown.dmitrii.dk/og.jpg');
  assert.equal(meta('og:image:type'), 'image/jpeg');
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
});

test('canonical: one link to the public host, equal to og:url', () => {
  const links = [...html.matchAll(/<link rel="canonical" href="([^"]*)" \/>/g)].map(m => m[1]);
  assert.deepEqual(links, ['https://hometown.dmitrii.dk/']);
  assert.equal(meta('og:url'), links[0]);
});

// JPEG size from the first start-of-frame marker (SOF0..SOF15 except DHT, JPG, DAC).
function jpegSize(jpg) {
  for (let i = 2; i + 9 < jpg.length;) {
    if (jpg[i] !== 0xff) return null;
    const marker = jpg[i + 1], length = jpg.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: jpg.readUInt16BE(i + 5), width: jpg.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

test('link preview: public/og.jpg is a 1200x630 JPEG of 100..250 KB', () => {
  const file = new URL('../public/og.jpg', import.meta.url);
  const jpg = readFileSync(file);
  assert.deepEqual([...jpg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.deepEqual(jpegSize(jpg), { width: 1200, height: 630 });
  const size = statSync(file).size;
  assert.ok(size >= 100 * 1024 && size < 250 * 1024, `${size} bytes`);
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
