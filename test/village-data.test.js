import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { collectFootprints, wayLines, planVillage, gardenStrips, frameLocal, lineSegments, SegmentGrid, fencePoint, rectsOverlap } from '../src/village/plan.js';

const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const meta = read('meta.json'), osm = read('osm.geojson').features, gba = read('buildings-gba.geojson').features;
const lines = wayLines(osm, meta);
const plan = planVillage({ footprints: collectFootprints(osm, gba, meta), lines, halfSize: meta.halfSizeM });

test('real data: 450+ houses from split GBA/OSM footprints, all plausible sizes', () => {
  assert.ok(plan.plots.length >= 450, `houses=${plan.plots.length}`);
  for (const p of plan.plots) assert.ok(p.house.w <= 11.01 && p.house.d <= 11.01 && p.house.w >= 4.5 && p.house.d >= 4.5);
  assert.ok(Math.max(...plan.plots.map(p => p.frame.n)) > 1, 'some footprints were split');
});

test('real data: no fence sample inside a road or river clearance', () => {
  const grid = new SegmentGrid(lineSegments(lines));
  let samples = 0;
  for (const p of plan.plots) for (const f of p.fences) for (let d = f.t0; d <= f.t1; d += .5) {
    const [x, z] = fencePoint(f, d);
    assert.ok(!grid.blocked(x, z, 1.0, 2.0), `fence at ${x.toFixed(1)},${z.toFixed(1)} is on a way`);
    samples++;
  }
  assert.ok(samples > 10000);
});

test('real data: houses do not overlap each other', () => {
  const houses = plan.plots.map(p => p.house);
  const cell = new Map();
  for (const h of houses) { const k = `${Math.floor(h.x / 30)},${Math.floor(h.z / 30)}`; (cell.get(k) || cell.set(k, []).get(k)).push(h); }
  for (const h of houses) {
    const gx = Math.floor(h.x / 30), gz = Math.floor(h.z / 30);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of cell.get(`${gx + i},${gz + j}`) || []) {
      if (o !== h) assert.ok(!rectsOverlap(h, o), 'two houses overlap');
    }
  }
});

test('real data: garden strips behind the plots stay off roads, houses and each other', () => {
  const strips = gardenStrips(plan, { halfSize: meta.halfSizeM });
  assert.ok(strips.length > plan.plots.length * .35, `strips=${strips.length}`);
  const grid = new SegmentGrid(lineSegments(lines));
  const rects = strips.map(g => {
    const [x, z] = frameLocal(g.frame, (g.s0 + g.s1) / 2, (g.f0 + g.f1) / 2);
    return { x, z, w: g.s1 - g.s0, d: g.f0 - g.f1, angle: g.frame.angle, plot: g.plot };
  });
  for (const [i, g] of strips.entries()) {
    assert.ok(g.f1 < g.f0 && g.f0 - g.f1 >= 11.99 && g.f0 - g.f1 <= 75, 'depth 12..75 m');
    assert.ok(g.f0 <= g.plot.bounds.f0, 'strip starts behind the plot');
    for (let k = 0; k <= 4; k++) {
      const [x, z] = frameLocal(g.frame, g.s0 + (g.s1 - g.s0) * k / 4, g.f1);
      assert.ok(!grid.blocked(x, z, 1.5, 2.5), 'strip end on a way');
    }
    for (const h of plan.rects) assert.ok(!rectsOverlap(rects[i], h), 'strip over a building');
    for (const [j, o] of rects.entries()) if (j > i) assert.ok(!rectsOverlap(rects[i], o), 'strips overlap');
  }
});

test('real data: trodden-earth dvors sit inside their plots and keep off the house', async () => {
  const { dvorShapes } = await import('../src/village/kit/landCover.js');
  const shapes = dvorShapes(plan);
  assert.ok(shapes.length >= plan.plots.length * 2, `dvor shapes=${shapes.length}`);
  assert.deepEqual(shapes, dvorShapes(plan), 'deterministic');
  for (const s of shapes) {
    assert.equal(s.ch, 2, 'track channel');
    assert.ok(s.w > 0 && s.d > 0 && s.w < 80 && s.d < 80, `size ${s.w}x${s.d}`);
  }
  // The yard-side dvor rect never covers the house centre.
  for (const p of plan.plots.slice(0, 50)) {
    const near = shapes.filter(s => Math.hypot(s.x - p.house.x, s.z - p.house.z) < 30 && s.v === .9);
    for (const s of near) {
      const c = Math.cos(s.angle), sn = Math.sin(s.angle), dx = p.house.x - s.x, dz = p.house.z - s.z;
      const u = dx * c + dz * sn, v = -dx * sn + dz * c;
      assert.ok(Math.abs(u) > s.w / 2 || Math.abs(v) > s.d / 2 || Math.hypot(dx, dz) > 4, 'dvor over a house centre');
    }
  }
});
