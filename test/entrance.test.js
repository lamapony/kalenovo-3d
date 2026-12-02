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
  assert.ok(Math.hypot(south[0].pts[0][0] - cam[0], south[0].pts[0][1] - cam[1]) < 22, 'south railing starts by the junction corner');
});

test('east/002 S: curb, walkway and railing go round the south-west corner of the junction almost to the camera', () => {
  const cam = toLocal(107.1214918, 51.7534282, meta);
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const corner = doc.junctionMouth.corner.map(([lat, lon]) => toLocal(lon, lat, meta));
  const opts = { roadHalf: MAIN_STREET_WIDTH / 2, anchor: toLocal(doc.railPatternAnchor[1], doc.railPatternAnchor[0], meta), gates: railGapBreaks(doc.railGaps, meta) };
  const plain = sidewalkRuns(lines, ends, opts), run = sidewalkRuns(lines, ends, { ...opts, corner });
  // The main street sections are unchanged; the corner adds one curb and one railing run.
  assert.deepEqual(run.railings.filter(r => !r.corner), plain.railings);
  const curb = run.curbs.find(c => c.corner), rail = run.railings.find(r => r.corner);
  assert.ok(curb && rail, 'corner curb and railing');
  // The arc leaves the straight south curb where that ends, tangent to it.
  const main0 = plain.curbs[0].pts[0];
  assert.ok(Math.hypot(curb.pts[0][0] - main0[0], curb.pts[0][1] - main0[1]) < .8, 'corner starts at the end of the straight curb');
  const near = pts => Math.min(...pts.map(p => Math.hypot(p[0] - cam[0], p[1] - cam[1])));
  assert.ok(near(curb.pts) < 7, `corner curb ${near(curb.pts).toFixed(1)} m from the camera`);
  assert.ok(near(rail.pts) < 9, 'railing almost to the camera');
  // The railing starts on the curb and stands behind it (walkway between) at the far end.
  const back = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  assert.ok(back(rail.pts[0], curb.pts[0]) < .05 && back(rail.pts.at(-1), curb.pts.at(-1)) > 1, 'railing leaves the curb round the corner');
  // The camera stands on the road side of the corner curb, and the s-2520 fences stay clear of it.
  assert.ok(lineDist(cam, curb.pts) > 3);
  const s2520 = main.plots.find(p => p.id === 'tolstikhina-s-2520');
  for (const f of s2520.fences) for (const p of rail.pts) assert.ok(segDist(p, f.a, f.b) > 1.5, 'railing clear of the s-2520 fence');
  // The asphalt mouth is tagged with the corner (paths fill it up to the curb).
  const mouth = wayLines(aligned, meta).find(l => l.asphaltEndM > 0);
  assert.equal(mouth.asphaltCorner.length, corner.length);
  assert.deepEqual(validatePassports({ ...doc, junctionMouth: { ...doc.junctionMouth, corner: [[1, 2]] } }).filter(e => /corner/.test(e)).length, 1);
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

test('east/003 N, 008 S, 009 N: poles only where the refs show them; no pole taken from a neighbouring frame', async () => {
  const { powerLineLayout, polePins } = await import('../src/village/powerLines.js');
  const houses = main.plots.filter(p => p.house).map(p => p.house);
  const opts = { fences: main.colliders, rects: main.rects, houses, roadHalf: MAIN_STREET_WIDTH / 2 };
  const plainRefs = doc.poleRefs.filter(p => !p.add && !p.from);
  const base = powerLineLayout(lines, { ...opts, pins: polePins(plainRefs, meta) }).poles;
  const all = powerLineLayout(lines, { ...opts, pins: polePins(doc.poleRefs, meta) }).poles;
  const key = p => `${p.x.toFixed(3)},${p.z.toFixed(3)}`;
  const before = new Set(base.map(key)), after = new Set(all.map(key));
  const gone = base.filter(p => !after.has(key(p))), added = all.filter(p => !before.has(key(p)));
  const moves = doc.poleRefs.filter(p => p.from), adds = doc.poleRefs.filter(p => p.add);
  assert.equal(gone.length, moves.length, 'only the poles named by `from` leave their place');
  assert.equal(added.length, moves.length + adds.length);
  assert.equal(all.length, base.length + adds.length);
  // Frames as the comparison renders them: camera at the capture point, 2.5 m, perpendicular.
  const F = 536 / Math.tan(58.3 / 2 * Math.PI / 180);
  const inFrame = (ref, lat, lon, yawDeg) => {
    const [cx, cz] = toLocal(lon, lat, meta), y = yawDeg * Math.PI / 180;
    return all.filter(p => {
      const dx = p.x - cx, dz = p.z - cz, D = -dx * Math.sin(y) - dz * Math.cos(y), L = dx * Math.cos(y) - dz * Math.sin(y);
      return D > .5 && Math.abs(F * L / D) < 960;
    });
  };
  assert.equal(inFrame('east/003 N', 51.7536541, 107.1210745, -26.743).length, 0, 'no pole in east/003 N');
  assert.equal(inFrame('east/009 N', 51.7541544, 107.119565, -26.743).length, 0, 'no pole in east/009 N');
  // (This test layout has fewer yard rects than the scene, which drops the line pole east of it.)
  const s008 = inFrame('east/008 S', 51.7539937, 107.1200745, 153.257).filter(p => p.sign);
  assert.equal(s008.length, 1, 'the crossing sign pole in east/008 S');
  assert.equal(s008[0].sign, 'crossing');
  assert.equal(s008[0].side, -1, 'on the south verge');
  // The added pole sits in the south run between its neighbours (wires keep running).
  const i = all.indexOf(s008[0]), a = all[i - 1], b = all[i + 1];
  assert.ok(a.run === s008[0].run && b.run === s008[0].run);
  for (const q of [a, b]) assert.ok(Math.hypot(q.x - s008[0].x, q.z - s008[0].z) < 60, 'span short enough for wires');
  assert.deepEqual(validatePassports({ ...doc, poleRefs: [{ lat: 1, lon: 2, ref: 'x', sign: 'stop' }] }).filter(e => /sign/.test(e)).length, 1);
});
