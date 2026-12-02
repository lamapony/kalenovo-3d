// Leftovers of the east entrance and west/025-027 S (opus-dual A): the arched metal gate of
// n-2505 (east/003 N), the frame bracket and sign post of the east/008 S pole, the east/001 N
// pole, and the generic house in the background of west/027 S.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { loadPassports, streetLines, validatePassports } from '../src/village/passports.js';
import { MAIN_STREET_WIDTH, collectFootprints, planVillage, wayLines } from '../src/village/plan.js';
import { archRise, scrollMotif, latticeBars, polyBars } from '../src/village/kit/fencePatterns.js';
import { powerLineLayout, polePins } from '../src/village/powerLines.js';
import { toLocal } from '../src/geo.js';

const readPublic = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
const meta = readPublic('meta.json'), osm = alignWayEnd(alignStreet(readPublic('osm.geojson').features, meta, doc.centreline), meta, doc.junctionMouth);
const gba = readPublic('buildings-gba.geojson').features;
const lines = streetLines(osm, meta, doc.street);
const passports = loadPassports(doc);
const footprints = collectFootprints(osm, gba, meta);
const main = layoutMainStreet(passports, meta, lines, { footprints });
const F = fov => 536 / Math.tan(fov / 2 * Math.PI / 180);
const frameU = ([x, z], lat, lon, yawDeg, fov = 58.3) => {
  const [cx, cz] = toLocal(lon, lat, meta), y = yawDeg * Math.PI / 180, dx = x - cx, dz = z - cz;
  const D = -dx * Math.sin(y) - dz * Math.cos(y), L = dx * Math.cos(y) - dz * Math.sin(y);
  return D > .5 ? { u: .5 + F(fov) * L / D / 1920, D } : null;
};

test('arched gate patterns: segmental arch, mirrored lyre scroll and lattice stay in their panel', () => {
  assert.equal(archRise(0, 1.6, .3), .3);
  assert.equal(archRise(1.6, 1.6, .3), 0);
  assert.equal(archRise(-2, 1.6, .3), 0, 'flat beyond the posts');
  assert.ok(archRise(.8, 1.6, .3) > .2 && archRise(.8, 1.6, .3) < .3);
  const m = scrollMotif(.4, 1.2, .5, .9);
  assert.ok(m.length > 20);
  const xs = m.map(o => o.x - .4);
  assert.ok(Math.abs(xs.reduce((a, b) => a + b, 0)) < 1e-6, 'mirrored about its centre line');
  for (const o of m) assert.ok(Math.abs(o.x - .4) <= .3 && Math.abs(o.y - 1.2) <= .5, 'inside its box');
  const lat = latticeBars(-.4, .4, .1, .6);
  assert.ok(lat.length >= 8);
  for (const o of lat) {
    for (const s of [-1, 1]) {
      const ex = o.x + s * Math.cos(o.angle) * o.len / 2, ey = o.y + s * Math.sin(o.angle) * o.len / 2;
      assert.ok(ex >= -.4 - 1e-9 && ex <= .4 + 1e-9 && ey >= .1 - 1e-9 && ey <= .6 + 1e-9);
    }
  }
  assert.deepEqual(polyBars([[0, 0], [0, 0], [3, 4]]).map(o => o.len), [5]);
});

test('east/003 N: n-2505 has a 2.3 m arched brown metal double gate and wicket with forged scrolls', () => {
  const g = doc.houses.find(h => h.id === 'tolstikhina-n-2505').fence.gate;
  assert.equal(g.top, 'arch');
  assert.equal(g.pattern, 'scroll');
  assert.equal(g.heightM, 2.3);
  const plot = main.plots.find(p => p.id === 'tolstikhina-n-2505');
  const gates = plot.fences.flatMap(f => f.gates);
  assert.deepEqual(gates.map(q => q.type).sort(), ['double', 'wicket']);
  for (const q of gates) assert.ok(q.top === 'arch' && q.heightM === 2.3 && q.pattern === 'scroll' && q.material === 'metal');
  // The shape is used only where a ref shows it.
  assert.equal(doc.houses.filter(h => [h.fence?.gate, ...(h.fence?.extra || []).map(x => x.gate)].some(q => q?.top === 'arch')).length, 1);
  const bad = (gate) => validatePassports({ ...doc, houses: doc.houses.map(h => h.id === 'tolstikhina-n-2505' ? { ...h, fence: { ...h.fence, gate } } : h) });
  assert.ok(bad({ ...g, material: 'wood' }).some(e => /arch needs a metal gate/.test(e)));
  assert.ok(bad({ ...g, top: undefined }).some(e => /scroll needs gate.top arch/.test(e)));
  assert.ok(bad({ ...g, heightM: 4 }).some(e => /gate.heightM/.test(e)));
  assert.deepEqual(bad(g), []);
});

test('east/001 N and east/008 S poles: one pole moves to 0.75 of east/001 N, the crossing pole carries the bracket', () => {
  const houses = main.plots.filter(p => p.house).map(p => p.house);
  const opts = { fences: main.colliders, rects: main.rects, houses, roadHalf: MAIN_STREET_WIDTH / 2 };
  const without = doc.poleRefs.filter(p => !p.ref.startsWith('east/001 N'));
  const base = powerLineLayout(lines, { ...opts, pins: polePins(without, meta) }).poles;
  const all = powerLineLayout(lines, { ...opts, pins: polePins(doc.poleRefs, meta) }).poles;
  const key = p => `${p.x.toFixed(3)},${p.z.toFixed(3)}`;
  const after = new Set(all.map(key)), before = new Set(base.map(key));
  assert.equal(base.filter(p => !after.has(key(p))).length, 1, 'exactly one pole leaves its place');
  assert.equal(all.length, base.length);
  const cam = [51.7534282, 107.1214918, -26.743];
  const seen = all.map(p => frameU([p.x, p.z], ...cam)).filter(v => v && v.u > 0 && v.u < 1);
  assert.equal(seen.length, 1, 'one pole in east/001 N');
  assert.ok(Math.abs(seen[0].u - .75) < .02, `at 0.75 of the frame (${seen[0].u.toFixed(3)})`);
  const moved = all.find(p => !before.has(key(p)));
  assert.ok(moved.side > 0 && moved.pinned);
  // east/003 N stays empty (its own move is untouched).
  assert.equal(all.map(p => frameU([p.x, p.z], 51.7536541, 107.1210745, -26.743)).filter(v => v && v.u > 0 && v.u < 1).length, 0);
  const cross = all.filter(p => p.sign === 'crossing');
  assert.equal(cross.length, 1);
  assert.equal(cross[0].cage, true, 'frame bracket on the crossing pole');
  assert.equal(all.filter(p => p.cage).length, 1, 'no other pole gets a bracket');
  assert.ok(validatePassports({ ...doc, poleRefs: [{ lat: 1, lon: 2, ref: 'x', cage: 'yes' }] }).some(e => /cage must be boolean/.test(e)));
});

test('west/027 S: the generic house on GBA 403 behind the fence takes the log look of the ref, nothing else', () => {
  assert.equal(doc.genericLooks.length, 1);
  const look = doc.genericLooks[0];
  assert.equal(look.gbaIndex, 403);
  assert.equal(look.wall, 'log');
  const skipGba = new Set(passports.map(p => p.footprintIndex).filter(i => i !== null));
  const plan = planVillage({ footprints, lines: wayLines(osm, meta), halfSize: meta.halfSizeM, reserved: main.reserved, skipGba, reservedFences: main.colliders });
  const hs = plan.plots.filter(p => p.house.gba === 403).map(p => p.house);
  assert.equal(hs.length, 1, 'one generic house on that footprint');
  const v = frameU([hs[0].x, hs[0].z], 51.758923, 107.0997823, 168.27, 61.21);
  assert.ok(v && v.u > .25 && v.u < .45 && v.D > 30 && v.D < 70, `behind the fence at 0.34-0.43 of west/027 S (u ${v?.u.toFixed(2)}, ${v?.D.toFixed(0)} m)`);
  assert.ok(plan.plots.filter(p => p.house.gba !== undefined).length > 300, 'generic houses keep their GBA index');
  const errs = g => validatePassports({ ...doc, genericLooks: [g] });
  assert.ok(errs({ ...look, gbaIndex: -1 }).some(e => /gbaIndex/.test(e)));
  assert.ok(errs({ ...look, ref: '' }).some(e => /ref/.test(e)));
  assert.ok(errs({ ...look, roofColor: 'grey' }).some(e => /roofColor/.test(e)));
  assert.deepEqual(errs(look), []);
});
