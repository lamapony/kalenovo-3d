import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Every map in public/textures/terrain is a CC0 download that must be credited by file name.
test('every terrain texture file is listed in its CREDITS.md', () => {
  const dir = new URL('../public/textures/terrain/', import.meta.url);
  const credits = fs.readFileSync(new URL('CREDITS.md', dir), 'utf8');
  const maps = fs.readdirSync(dir).filter(f => f.endsWith('.jpg'));
  assert.ok(maps.includes('muddy_tracks_disp_1k.jpg'));
  for (const f of maps) assert.ok(credits.includes(`\`${f}\``), `${f} missing from CREDITS.md`);
});
