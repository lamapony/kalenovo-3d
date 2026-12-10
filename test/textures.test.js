import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../public/textures/', import.meta.url);

// Every map in public/textures/terrain is a CC0 download that must be credited by file name.
test('every terrain texture file is listed in its CREDITS.md', () => {
  const dir = new URL('terrain/', root);
  const credits = fs.readFileSync(new URL('CREDITS.md', dir), 'utf8');
  const maps = fs.readdirSync(dir).filter(f => f.endsWith('.webp'));
  assert.ok(maps.includes('muddy_tracks_disp_1k.webp'));
  for (const f of maps) assert.ok(credits.includes(`\`${f}\``), `${f} missing from CREDITS.md`);
});

// The maps ship as WebP only (no JPG copies in dist), each a real WebP file (RIFF....WEBP).
test('texture maps are WebP files, no JPG left', () => {
  const files = fs.readdirSync(root, { recursive: true }).filter(f => /\.(jpe?g|webp)$/i.test(f));
  assert.deepEqual(files.filter(f => !f.endsWith('.webp')), []);
  for (const set of ['bark', 'brick', 'logs', 'metal', 'painted', 'planks', 'road', 'ruts', 'slate', 'snow']) {
    for (const map of ['color', 'normal', 'rough']) assert.ok(files.includes(`${set}/${map}.webp`), `${set}/${map}.webp`);
  }
  for (const f of files) {
    const head = fs.readFileSync(new URL(f, root)).subarray(0, 12);
    assert.equal(head.toString('latin1', 0, 4), 'RIFF', f);
    assert.equal(head.toString('latin1', 8, 12), 'WEBP', f);
  }
});
