import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alignStreet } from '../src/village/street.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { loadPassports, streetLines, nearestOnLines } from '../src/village/passports.js';
import { groundShapes, maskBounds, rasterizeMask, sampleMask } from '../src/village/kit/groundMask.js';
import { MAIN_STREET_WIDTH, wayWidth } from '../src/village/plan.js';
import { parseParams } from '../src/params.js';
import { refCamera } from '../src/views.js';
import { toLocal } from '../src/geo.js';

const readPublic = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
const meta = readPublic('meta.json'), osm = readPublic('osm.geojson').features;
const aligned = alignStreet(osm, meta, doc.centreline);
const lines = streetLines(aligned, meta, doc.street);
const main = layoutMainStreet(loadPassports(doc), meta, lines);

test('alignStreet: replaces the way between the observed ends, keeps OSM beyond them', () => {
  const m = { centerLon: 0, centerLat: 0, metersPerDegLon: 1e5, metersPerDegLat: 1e5 };
  const ll = ([x, z]) => [x / 1e5, -z / 1e5]; // local -> [lon, lat]
  const way = { type: 'Feature', properties: { name: 'улица Толстихина' }, geometry: { type: 'LineString', coordinates: [[0, 0], [100, 0], [200, 0], [300, 0]].map(ll) } };
  const other = { type: 'Feature', properties: { name: 'x' }, geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } };
  const obs = [[50, 3], [150, 3], [250, 3]].map(p => { const [lon, lat] = ll(p); return [lat, lon]; });
  const [w, o] = alignStreet([way, other], m, obs);
  assert.equal(o, other);
  const pts = w.geometry.coordinates.map(([lon, lat]) => toLocal(lon, lat, m).map(v => Math.round(v * 1e3) / 1e3 + 0));
  assert.deepEqual(pts, [[0, 0], [50, 3], [150, 3], [250, 3], [300, 0]]);
  assert.equal(alignStreet([way], m, null)[0], way);
});

test('observed centreline: every street-imagery position lies on the carriageway', () => {
  assert.ok(doc.centreline.length >= 30);
  for (const [lat, lon] of doc.centreline) {
    const [x, z] = toLocal(lon, lat, meta);
    assert.ok(nearestOnLines(x, z, lines).distance < .5);
  }
  assert.equal(wayWidth({ layer: 'road', name: 'улица Толстихина' }), MAIN_STREET_WIDTH);
});

test('ground mask: the verge between the street fences and the road stays grass, gates stay bare', () => {
  const shapes = groundShapes(main.plots, lines);
  const mask = rasterizeMask(shapes, maskBounds(shapes));
  let verge = 0, dirty = 0, gates = 0, bare = 0;
  for (const plot of main.plots) for (const f of plot.fences) {
    if (f.role === 'side' || f.role === 'back' || f.role === 'return' || f.role === 'filler') continue;
    const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
    const gateAt = t => f.gates.some(g => Math.abs(g.t - t) < g.width / 2 + 2.5);
    for (let t = 1; t < len - 1; t += 2) {
      const x = f.a[0] + dx * t / len, z = f.a[1] + dz * t / len, near = nearestOnLines(x, z, lines);
      if (!near.point || near.distance < MAIN_STREET_WIDTH / 2 + 3) continue;
      // Halfway between the fence and the road edge.
      const k = (near.distance - MAIN_STREET_WIDTH / 2) / 2 / near.distance;
      const [r, g] = sampleMask(mask, x + (near.point[0] - x) * k, z + (near.point[1] - z) * k);
      if (gateAt(t)) { gates++; if (r + g > .5) bare++; } else { verge++; if (r > .5) dirty++; }
    }
  }
  assert.ok(verge > 200, `verge samples ${verge}`);
  assert.ok(dirty / verge < .08, `dirt on ${dirty} of ${verge} verge samples`);
  assert.ok(gates > 20 && bare / gates > .3, `bare ground at ${bare} of ${gates} gate samples`);
});

test('camera: ll: heading bias and walker eye height', () => {
  assert.deepEqual(parseParams('?cam=ll:51.75,107.11,N,0,2.5,3').camera, { lat: 51.75, lon: 107.11, side: 'N', yaw: null, pitch: 0, height: 2.5, yawOffset: 3 });
  const a = refCamera(osm, meta, { lat: 51.7546363, lon: 107.1180287, side: 'N', height: 2.5 });
  const b = refCamera(osm, meta, { lat: 51.7546363, lon: 107.1180287, side: 'N', height: 2.5, yawOffset: 3 });
  assert.ok(Math.abs(a.yaw - b.yaw - 3) < 1e-9, 'positive bias turns right (yaw decreases)');
  assert.match(fs.readFileSync(new URL('../src/controls.js', import.meta.url), 'utf8'), /eye=1\.6\b/);
});

test('power line: poles in the verge on both sides, outside plots and fences, a drop to every house', async () => {
  const { powerLineLayout, catenary } = await import('../src/village/powerLines.js');
  const { inRect } = await import('../src/village/plan.js');
  const houses = main.plots.filter(p => p.house).map(p => p.house);
  const L = powerLineLayout(lines, { fences: main.colliders, rects: main.rects, houses, roadHalf: MAIN_STREET_WIDTH / 2 });
  assert.ok(L.poles.length > 150, `${L.poles.length} poles`);
  assert.ok(L.poles.some(p => p.side > 0) && L.poles.some(p => p.side < 0));
  for (const p of L.poles) {
    const d = nearestOnLines(p.x, p.z, lines).distance;
    assert.ok(d > MAIN_STREET_WIDTH / 2 + .9 && d < 13, `pole ${d.toFixed(1)} m from the centreline`);
    assert.ok(!main.rects.some(r => inRect(p.x, p.z, r, .4)), 'pole inside a house or yard item');
  }
  assert.ok(L.drops.length > houses.length * .9);
  const w = catenary([0, 8, 0], [30, 8, 0], 1, 10);
  assert.equal(w.length, 60);
  assert.ok(Math.abs(w[5 * 6 - 2] - 7) < 1e-9, 'mid-span sag');
});

test('east sidewalks: curbs on both sides over the observed stretch, railing broken at the gates', async () => {
  const { sidewalkRuns, chainageRange } = await import('../src/village/street.js');
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const gates = main.plots.flatMap(p => p.fences.flatMap(f => f.gates.map(g => {
    const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]) || 1;
    return { x: f.a[0] + (f.b[0] - f.a[0]) * g.t / len, z: f.a[1] + (f.b[1] - f.a[1]) * g.t / len, w: g.width + 1.5 };
  })));
  const { curbs, railings } = sidewalkRuns(lines, ends, { roadHalf: MAIN_STREET_WIDTH / 2, gates });
  assert.equal(curbs.length, 2);
  const range = lines.map(l => chainageRange(l, ends)).find(Boolean);
  assert.ok(range[1] - range[0] > 700, `stretch ${range[1] - range[0]} m`);
  assert.ok(curbs.every(c => c.pts.length > 700));
  const railLen = railings.reduce((a, r) => a + r.pts.length - 1, 0);
  assert.ok(railLen > 400 && railLen < 1400, `railing ${railLen} m`);
  for (const r of railings) for (const p of r.pts) {
    const d = nearestOnLines(p[0], p[1], lines).distance;
    assert.ok(Math.abs(d - (MAIN_STREET_WIDTH / 2 + .3)) < .4, 'railing on the curb line');
  }
  assert.deepEqual(sidewalkRuns(lines, null), { curbs: [], railings: [] });
});
