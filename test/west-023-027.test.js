// Street View west/022-027 (second pass): what stands behind the blue fence of west/025 S.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { toLocal } from '../src/geo.js';
import { refCamera } from '../src/views.js';

const readPublic = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
const meta = readPublic('meta.json'), osm = alignWayEnd(alignStreet(readPublic('osm.geojson').features, meta, doc.centreline), meta, doc.junctionMouth);
const lines = streetLines(osm, meta, doc.street);
const main = layoutMainStreet(loadPassports(doc), meta, lines);
const F = 536 / Math.tan(58.3 / 2 * Math.PI / 180);
const cam = refCamera(osm, meta, { lat: 51.7588072, lon: 107.100686, side: 'S' });
const u = ([x, z]) => {
  const y = cam.yaw * Math.PI / 180, dx = x - cam.x, dz = z - cam.z;
  const D = -dx * Math.sin(y) - dz * Math.cos(y), L = dx * Math.cos(y) - dz * Math.sin(y);
  return (960 + F * L / D) / 1920;
};

test('west/025 S: a pale blue glazed veranda at the right edge, rusty sheds and a log barn behind the fence', () => {
  const p = doc.houses.find(h => h.id === 'tolstikhina-s-0949');
  assert.equal(p.house.annex?.glazed, true, 'glazed veranda');
  assert.equal(p.house.annex.side, 'left', 'on the east end, towards the camera');
  assert.notEqual(p.house.wall.color, '#3f6584', 'not the dark blue plank walls');
  const plot = main.plots.find(q => q.id === p.id);
  // The house starts near the right edge of the frame; the veranda is in view, the rest runs out of it.
  assert.ok(u([plot.house.x, plot.house.z]) > .92, `house centre at u ${u([plot.house.x, plot.house.z]).toFixed(2)}`);
  const sheds = main.outbuildings.filter(o => o.id.startsWith(p.id));
  assert.equal(sheds.length, 2);
  assert.ok(sheds.every(o => u([o.x, o.z]) > .55 && u([o.x, o.z]) < .85), 'log sheds between the middle and the house');
  assert.ok(sheds.some(o => o.rustyRoof), 'rusty lean-to');
  const barn = main.outbuildings.find(o => o.id.startsWith('tolstikhina-s-0962'));
  assert.ok(barn && barn.rustyRoof && u([barn.x, barn.z]) > .1 && u([barn.x, barn.z]) < .4, 'long low rusty shed behind the left half');
  // The pole at the left edge of west/027 S stays where the ref has it.
  assert.ok(doc.poleRefs.some(r => r.ref.startsWith('west/027 S') && r.from));
  assert.ok(toLocal(p.lon, p.lat, meta).every(Number.isFinite));
});
