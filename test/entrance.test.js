// East entrance of улица Толстихина (Street View east/001-010): junction mouth, north railing,
// the corner fences and gates read from the refs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alignStreet, alignWayEnd, polylineTail, sidewalkRuns, railGapBreaks } from '../src/village/street.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { loadPassports, streetLines, validatePassports } from '../src/village/passports.js';
import { MAIN_STREET_WIDTH, wayLines } from '../src/village/plan.js';
import { toLocal } from '../src/geo.js';

const readPublic = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
const meta = readPublic('meta.json'), osm = readPublic('osm.geojson').features;
const aligned = alignWayEnd(alignStreet(osm, meta, doc.centreline), meta, doc.junctionMouth);
const lines = streetLines(aligned, meta, doc.street);
const main = layoutMainStreet(loadPassports(doc), meta, lines);
const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
};
const lineDist = (p, pts) => Math.min(...pts.slice(1).map((b, i) => segDist(p, pts[i], b)));

test('alignWayEnd: the joining way ends on the observed points and is tagged; other ways untouched', () => {
  const m = { centerLon: 0, centerLat: 0, metersPerDegLon: 1e5, metersPerDegLat: 1e5 };
  const ll = ([x, z]) => [x / 1e5, -z / 1e5];
  const LL = p => { const [lon, lat] = ll(p); return [lat, lon]; };
  const mainWay = { type: 'Feature', properties: { name: 'улица Толстихина', layer: 'road' }, geometry: { type: 'LineString', coordinates: [[0, 0], [100, 0]].map(ll) } };
  const road = { type: 'Feature', properties: { layer: 'road', highway: 'tertiary' }, geometry: { type: 'LineString', coordinates: [[0, 100], [0, 0]].map(ll) } };
  const back = { type: 'Feature', properties: { layer: 'road' }, geometry: { type: 'LineString', coordinates: [[0, 0], [0, -100]].map(ll) } };
  const mouth = { replaces: LL([0, 0]), points: [LL([-5, 10]), LL([-6, 0])], asphaltM: 20, widthM: 12 };
  const [w, r, b] = alignWayEnd([mainWay, road, back], m, mouth);
  assert.equal(w, mainWay, 'main street untouched');
  const pts = f => f.geometry.coordinates.map(([lon, lat]) => toLocal(lon, lat, m).map(v => Math.round(v * 1e3) / 1e3 + 0));
  assert.deepEqual(pts(r), [[0, 100], [-5, 10], [-6, 0]]);
  assert.equal(r.properties.asphaltEndM, 20);
  assert.equal(r.properties.asphaltWidthM, 12);
  // A way that starts at the vertex is reversed so the mouth still ends it.
  assert.deepEqual(pts(b), [[0, -100], [-5, 10], [-6, 0]]);
  assert.equal(alignWayEnd([road], m, null)[0], road);
  assert.deepEqual(polylineTail([[0, 0], [10, 0], [10, 10]], 15), [[5, 0], [10, 0], [10, 10]]);
});

test('east/001-002: the road from the south meets the street on asphalt where the capture stood', () => {
  const cam = toLocal(107.1214918, 51.7534282, meta);
  const mouth = wayLines(aligned, meta).find(l => l.asphaltEndM > 0);
  assert.ok(mouth, 'one way with an asphalt mouth');
  assert.equal(mouth.name, undefined, 'not the main street itself');
  const tail = polylineTail(mouth.points, mouth.asphaltEndM);
  const half = Math.max(mouth.width, mouth.asphaltWidthM) / 2;
  assert.ok(lineDist(cam, tail) < half - 2, `camera on the mouth asphalt (${lineDist(cam, tail).toFixed(1)} m off its axis)`);
  // The mouth ends on the main street centreline.
  const street = lines.find(l => lineDist(mouth.points.at(-1), l) < .5);
  assert.ok(street, 'mouth ends on the main street');
  // Before: the camera stood ~10 m off any road axis (on the verge).
  const before = wayLines(alignStreet(osm, meta, doc.centreline), meta).filter(l => l.kind === 'road');
  assert.ok(Math.min(...before.map(l => lineDist(cam, l.points))) > 6);
  assert.deepEqual(validatePassports({ ...doc, junctionMouth: { ...doc.junctionMouth, asphaltM: 99 } }).filter(e => /junctionMouth/.test(e)).length, 1);
});

test('east/001 N: a railing on the north verge in front of the dark brown fence only; the south run reaches the junction corner', () => {
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const north = [doc.northRail.from, doc.northRail.to].map(([lat, lon]) => toLocal(lon, lat, meta));
  const anchor = toLocal(doc.railPatternAnchor[1], doc.railPatternAnchor[0], meta);
  const opts = { roadHalf: MAIN_STREET_WIDTH / 2, anchor, gates: railGapBreaks(doc.railGaps, meta) };
  const { railings } = sidewalkRuns(lines, ends, { ...opts, north });
  const n = railings.filter(r => r.side === 1);
  assert.equal(n.length, 1, 'one north run');
  const len = n[0].pts.length - 1;
  assert.ok(len > 12 && len < 20, `north run ${len} m`);
  const dark = main.plots.find(p => p.id === 'tolstikhina-n-2545').fences.find(f => f.color === '#5e3d25');
  for (const p of n[0].pts) assert.ok(lineDist(p, [dark.a, dark.b]) < 9, 'north railing stays in front of the dark fence and west of it');
  // Without the north run the south sections are the same.
  const south = sidewalkRuns(lines, ends, opts).railings;
  assert.deepEqual(railings.filter(r => r.side === -1).map(r => r.pts.length), south.map(r => r.pts.length));
  const cam = toLocal(107.1214918, 51.7534282, meta);
  assert.ok(Math.hypot(south[0].pts[0][0] - cam[0], south[0].pts[0][1] - cam[1]) < 13, 'south railing starts by the junction corner');
});

test('east/002 S + 004 S: s-2520 closes its plot towards the junction with the tall pale slab fence', () => {
  const s = main.plots.find(p => p.id === 'tolstikhina-s-2520');
  const side = s.fences.find(f => f.role === 'side' && f.color === '#8a6a48');
  assert.ok(side && side.height >= 2, 'tall pale side fence');
  const cam = toLocal(107.1214918, 51.7534282, meta);
  const others = s.fences.filter(f => f.role === 'side' && f !== side);
  assert.ok(others.every(f => lineDist(cam, [f.a, f.b]) > lineDist(cam, [side.a, side.b])), 'on the junction side');
});

test('east/007 N: n-2427 lattice, then a chevron board wicket and double gate, then the dark green metal gate and wicket', () => {
  const p = main.plots.find(q => q.id === 'tolstikhina-n-2427');
  const frame = p.frame, c = Math.cos(frame.angle), sn = Math.sin(frame.angle);
  const lx = ([x, z]) => (x - frame.x) * c + (z - frame.z) * sn;
  const gates = p.fences.flatMap(f => f.gates.map(g => {
    const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]), u = g.t / len;
    return { ...g, x: lx([f.a[0] + (f.b[0] - f.a[0]) * u, f.a[1] + (f.b[1] - f.a[1]) * u]) };
  })).sort((a, b) => a.x - b.x);
  assert.deepEqual(gates.map(g => `${g.type}:${g.material}`), ['wicket:wood', 'double:wood', 'double:metal', 'wicket:metal']);
  assert.ok(gates.slice(0, 2).every(g => g.pattern === 'chevron'), 'chevron boards');
  assert.ok(gates[1].width >= 2.6, 'board double gate about as wide as the ref');
});
