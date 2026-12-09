// The demo carries the Gemini batch 2 houses and the Школьная–Таёжная lane (merge of feat/neon-batch2):
// on the real repo data the lane lays out and the batch 2 passports validate and build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadLane, layoutLane } from '../src/village/lane.js';
import { loadPassports, streetLines, validatePassport, validatePassports } from '../src/village/passports.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { rectsOverlap } from '../src/village/plan.js';

const readJson = rel => JSON.parse(fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const meta = readJson('public/data/meta.json');
const osm = readJson('public/data/osm.geojson').features;
const doc = readJson('data/main-street-houses.json');
const lane = layoutLane(loadLane(readJson('data/shkolnaya-tayozhnaya-lane.json')), meta);
const main = layoutMainStreet(loadPassports(doc), meta, streetLines(osm, meta, doc.street));

const BATCH2 = ['tolstikhina-45', 'tolstikhina-s-2144', 'tolstikhina-n-1130', 'tolstikhina-n-1121', 'tolstikhina-n-2343', 'tolstikhina-n-2070', 'tolstikhina-n-1836'];

test('the Школьная–Таёжная lane lays out on the real data: houses, outbuildings, fences, poles and colliders', () => {
  assert.ok(lane.houses.length > 0, 'lane houses');
  assert.ok(lane.outbuildings.length > 0, 'lane outbuildings');
  assert.ok(lane.kitFencePlots.length + lane.palisades.length > 0, 'lane fences');
  assert.ok(lane.poles.length > 0 && lane.wireSpans.length > 0, 'lane poles and wires');
  assert.ok(lane.rects.length >= lane.houses.length && lane.colliders.length > 0, 'lane collision');
  for (const r of lane.rects) assert.ok([r.x, r.z, r.w, r.d].every(Number.isFinite) && r.w > 0 && r.d > 0, 'finite lane rect');
  // Every lane building is inside the scene square and clear of the main-street houses.
  for (const r of lane.rects) {
    assert.ok(Math.abs(r.x) < meta.halfSizeM && Math.abs(r.z) < meta.halfSizeM, 'lane rect inside the tile');
    for (const m of main.rects) assert.ok(!rectsOverlap(r, m, 0), 'lane building overlaps a main-street building');
  }
});

test('the merged passports validate, and the batch 2 houses build with their houses and fences', () => {
  assert.deepEqual(validatePassports(doc), []);
  const ids = new Set(doc.houses.map(p => p.id));
  assert.equal(ids.size, doc.houses.length, 'passport ids are unique');
  for (const id of BATCH2) {
    const passport = doc.houses.find(p => p.id === id);
    assert.ok(passport, `${id} in the data`);
    assert.deepEqual(validatePassport(passport), [], `${id} validates`);
    const plot = main.plots.find(p => p.id === id);
    assert.ok(plot, `${id} has a plot`);
    assert.ok(plot.house, `${id} builds a house`);
    assert.ok(main.rects.some(r => rectsOverlap(r, plot.house, -.01)), `${id} house collides`);
    assert.ok(plot.fences.length > 0 && plot.fences.every(f => f.a.every(Number.isFinite) && f.b.every(Number.isFinite)), `${id} builds its fences`);
  }
});
