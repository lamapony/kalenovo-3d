import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateLane, loadLane, layoutLane, laneOrigin, laneToWorld } from '../src/village/lane.js';
import { collectFootprints, wayLines, planVillage, gardenStrips, rectsOverlap, inRect, fencePoint, MAIN_STREET_WIDTH } from '../src/village/plan.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';

const readJson = rel => JSON.parse(fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const meta = readJson('public/data/meta.json');
const osm = readJson('public/data/osm.geojson').features;
const gba = readJson('public/data/buildings-gba.geojson').features;
const laneDoc = readJson('data/shkolnaya-tayozhnaya-lane.json');
const passportDoc = readJson('data/main-street-houses.json');

test('lane data passes validation and holds no banned names or imagery URLs', () => {
  assert.deepEqual(validateLane(laneDoc), []);
  const loaded = loadLane(laneDoc);
  assert.equal(loaded.id, 'shkolnaya-tayozhnaya-lane');
  const raw = JSON.stringify(loaded);
  assert.doesNotMatch(raw, /толстихин/i);
  assert.doesNotMatch(raw, /https?:\/\/|data:image/i);
});

test('validateLane rejects bad version, banned name, bad colours and unknown wire poles', () => {
  const bad = structuredClone(laneDoc);
  bad.version = 2;
  bad.source = 'улица Толстихина';
  bad.houses[0].house.wall.color = 'green';
  bad.wireSpans.push(['pole-d1', 'nonexistent']);
  const errs = validateLane(bad);
  assert.ok(errs.some(e => e.includes('version')));
  assert.ok(errs.some(e => e.includes('Толстихина')));
  assert.ok(errs.some(e => e.includes('#rrggbb')));
  assert.ok(errs.some(e => e.includes('unknown pole')));
});

test('OSM contains the unnamed N-S service lane way at lon 107.12256 without touching Tolstikhina', () => {
  const lines = wayLines(osm, meta);
  const laneLines = lines.filter(l => l.lane);
  assert.equal(laneLines.length, 1);
  const lane = laneLines[0];
  assert.equal(lane.kind, 'road');
  assert.equal(lane.highway, 'service');
  assert.equal(lane.name, undefined);
  assert.ok(lane.width >= 3.4 && lane.width <= 4.5 && lane.width < MAIN_STREET_WIDTH);
  const a = lane.points[0], b = lane.points[lane.points.length - 1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  assert.ok(Math.abs(b[0] - a[0]) < .05, 'straight N-S');
  assert.ok(len > 134 && len < 136, `expected ~135 m, got ${len.toFixed(2)}`);
  assert.ok(b[1] > a[1], 'runs north to south');
  // Tolstikhina stays intact and distinct.
  const mainLines = lines.filter(l => l.name === 'улица Толстихина');
  assert.ok(mainLines.length >= 3);
  for (const m of mainLines) assert.equal(m.lane, false);
  // way/327960008 (curved link west of school) stays untouched.
  assert.ok(osm.some(f => f.properties?.osm_id === 'way/327960008' && !f.properties?.lane));
});

test('layoutLane places every observed object without building overlaps or southern inventions', () => {
  const lane = layoutLane(loadLane(laneDoc), meta);
  const origin = laneOrigin(laneDoc, meta);
  assert.deepEqual(laneToWorld(5, 10, origin), [origin[0] + 5, origin[1] + 10]);

  const refIds = new Set([
    ...lane.houses.map(h => h.refId),
    ...lane.outbuildings.map(o => o.refId),
    ...lane.kitFencePlots.flatMap(p => p.fences.map(f => f.refId)),
    ...lane.palisades.map(p => p.refId),
    ...lane.trees.map(t => t.refId),
    ...lane.verge.map(v => v.refId),
    ...lane.fixtures.map(f => f.refId),
    ...lane.poles.map(p => p.refId),
  ]);
  for (const id of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'Y', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'E1']) {
    assert.ok(refIds.has(id), `missing observed ref ${id}`);
  }

  // No two lane buildings/obstacles overlap each other.
  for (let i = 0; i < lane.rects.length; i++) {
    for (let j = i + 1; j < lane.rects.length; j++) {
      assert.ok(!rectsOverlap(lane.rects[i], lane.rects[j], -.05), `${lane.rects[i].id} overlaps ${lane.rects[j].id}`);
    }
  }

  // Southern ~85 m (s in [62, 132]): no invented lane houses or outbuildings.
  for (const r of [...lane.houses.map(h => h.house), ...lane.outbuildings]) {
    const s = r.z - origin[1];
    assert.ok(s < 62 || s > 135, `unexpected building ${r.id} in southern unmapped stretch at s=${s.toFixed(1)}`);
  }

  // Only evergreen spruce A4 in lane.trees (no bare deciduous trees invented).
  assert.equal(lane.trees.length, 1);
  assert.equal(lane.trees[0].spruce, true);

  // Palisades keep clear of the lane carriageway (e = +-3.5 m).
  for (const p of lane.palisades) {
    assert.ok(Math.abs(p.a[0] - origin[0]) >= 3.4 && Math.abs(p.b[0] - origin[0]) >= 3.4);
  }
  // Gate D5 leaves a walkable gap in colliders.
  const d5Mid = laneToWorld(3.5, 38.2, origin);
  for (const c of lane.colliders) {
    const midX = (c.a[0] + c.b[0]) / 2, midZ = (c.a[1] + c.b[1]) / 2;
    assert.ok(Math.hypot(midX - d5Mid[0], midZ - d5Mid[1]) > 1.2, 'D5 gate should not be blocked by collider');
  }
});

test('procedural village plots, fences and garden strips keep clear of the lane corridor and observed buildings', () => {
  const lane = layoutLane(loadLane(laneDoc), meta);
  const passports = loadPassports(passportDoc);
  const mainLines = streetLines(osm, meta, passportDoc.street);
  const main = layoutMainStreet(passports, meta, mainLines, { footprints: collectFootprints(osm, gba, meta) });
  const skipGba = new Set(passports.map(p => p.footprintIndex).filter(i => i !== null));
  const plan = planVillage({
    footprints: collectFootprints(osm, gba, meta),
    lines: wayLines(osm, meta),
    halfSize: meta.halfSizeM,
    reserved: [...main.reserved, ...lane.reserved],
    skipGba,
    reservedFences: [...main.colliders, ...lane.colliders],
  });
  const corridor = lane.reserved.find(r => r.id === 'lane-corridor');
  assert.ok(corridor);

  // No procedural house/outbuilding overlaps any lane building or sits in the lane corridor.
  for (const r of plan.rects) {
    assert.ok(!rectsOverlap(r, corridor), `procedural rect overlaps lane corridor at (${r.x.toFixed(1)}, ${r.z.toFixed(1)})`);
    for (const lr of lane.rects) {
      assert.ok(!rectsOverlap(r, lr), `procedural rect overlaps lane object ${lr.id}`);
    }
  }

  // No procedural fence sample crosses the inner lane strip (e in [-3.1, +3.1], s in [1, 133]).
  const innerStrip = { x: lane.origin[0], z: lane.origin[1] + 67, w: 6.2, d: 132, angle: 0 };
  for (const plot of plan.plots) {
    for (const f of plot.fences) {
      for (let d = f.t0; d <= f.t1; d += .5) {
        const [x, z] = fencePoint(f, d);
        assert.ok(!inRect(x, z, innerStrip), `procedural fence enters lane strip at (${x.toFixed(1)}, ${z.toFixed(1)})`);
      }
    }
  }

  // No procedural garden strip overlaps the lane corridor.
  const strips = gardenStrips(plan, { halfSize: meta.halfSizeM });
  for (const g of strips) {
    const cx = g.frame.cx + g.frame.s[0] * (g.s0 + g.s1) / 2 + g.frame.f[0] * (g.f0 + g.f1) / 2;
    const cz = g.frame.cz + g.frame.s[1] * (g.s0 + g.s1) / 2 + g.frame.f[1] * (g.f0 + g.f1) / 2;
    const sr = { x: cx, z: cz, w: g.s1 - g.s0, d: g.f0 - g.f1, angle: g.frame.angle };
    assert.ok(!rectsOverlap(sr, corridor), 'garden strip overlaps lane corridor');
  }
});
