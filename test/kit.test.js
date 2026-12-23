import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  resolveHouse, roofGeometry, windowSlots, wallHeight, ridgeToHouse, clipPolygon, polygonArea, boardPolygons, chimneyPositions, MANSARD_UPPER_PITCH, PLATE_LIFT,
} from '../src/village/kit/spec.js';
import { layoutMainStreet, fencePlan, chainage, frameOf, GATE_WIDTH, pillarStations, carPlacements, vergePlacements, sideLaneRect } from '../src/village/kit/layout.js';
import { loadPassports, streetLines, passportLocal, validatePassports, validatePassport, nearestOnLines, overlappingHouses } from '../src/village/passports.js';
import { collectFootprints, wayLines, planVillage, rectsOverlap, inRect, fitRectangle } from '../src/village/plan.js';

const readPublic = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
const meta = readPublic('meta.json'), osm = readPublic('osm.geojson').features, gba = readPublic('buildings-gba.geojson').features;
const passports = loadPassports(doc);
const lines = streetLines(osm, meta, doc.street);
const main = layoutMainStreet(passports, meta, lines);

const house = (over = {}) => ({
  id: 'test-house', house: {
    widthM: 6, depthM: 8, floors: 1,
    wall: { material: 'log', color: '#443322', logDiameterCm: 24, cornerJoint: 'saddle' },
    roof: { shape: 'gable', ridge: 'perpendicular', pitchDeg: 35, material: 'slate', color: '#bbbbbb', overhangM: .4, gableFinish: 'planks', gableColor: '#443322' },
    windows: { street: 3, side: 2, frameColor: '#ffffff', nalichnik: { style: 'carved-crown', color: '#3355aa' }, shutters: { type: 'wooden', color: '#2255aa' } },
    chimney: true, porch: null, veranda: false, basementM: .3, notes: '', ...over,
  },
});
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('log wall height is a whole number of courses near 2.7 m', () => {
  const w = wallHeight('log', 1, .24);
  assert.ok(Number.isInteger(w.courses) && w.courses >= 12 && w.courses <= 14);
  assert.ok(near(w.height, w.courses * w.pitch));
  assert.equal(wallHeight('siding', 1).height, 2.75);
  assert.equal(wallHeight('planks', 2).height, 5.6);
  assert.ok(near(wallHeight('planks', 1, .24, 3.1).height, 3.1));
});

test('gable roof: ridge height, eave drop and overhang follow the pitch', () => {
  const spec = resolveHouse(house());
  const rg = roofGeometry(spec);
  const t = Math.tan(35 * Math.PI / 180);
  // Perpendicular ridge: span is the width (6 m).
  assert.equal(rg.S, 6); assert.equal(rg.L, 8);
  assert.ok(near(rg.ridgeY, spec.wallH + PLATE_LIFT + 3 * t));
  assert.ok(near(rg.eaveY, spec.wallH + PLATE_LIFT - .4 * t));
  assert.equal(rg.slopes.length, 2);
  assert.equal(rg.gableWalls.length, 2);
  // Gable wall apex sits under the ridge.
  assert.ok(near(Math.max(...rg.gableWalls[0].poly.map(p => p[1])), rg.ridgeY - PLATE_LIFT));
  // Ridge frame -> house: the ridge runs along z (gable to the street).
  const [a, b] = rg.ridges[0].map(p => ridgeToHouse('perpendicular', p));
  assert.ok(near(a[0], 0) && near(b[0], 0) && Math.abs(b[2] - a[2]) > 8);
});

test('hip roof: ridge shortened by the span, four slopes, no gable walls', () => {
  const spec = resolveHouse(house({ widthM: 10, depthM: 6, roof: { ...house().house.roof, shape: 'hip', ridge: 'parallel', pitchDeg: 25 } }));
  const rg = roofGeometry(spec);
  assert.equal(rg.slopes.length, 4);
  assert.equal(rg.gableWalls.length, 0);
  const [a, b] = rg.ridges[0];
  assert.ok(near(Math.abs(b[0] - a[0]), 10 - 6));
  assert.equal(rg.hips.length, 4);
});

test('mansard roof: steep lower slope, shallow upper slope, pentagon gable', () => {
  const spec = resolveHouse(house({ widthM: 8.6, depthM: 11.6, floors: 1.5, wall: { material: 'siding', color: '#a98b62', cornerJoint: null }, roof: { ...house().house.roof, shape: 'mansard', pitchDeg: 72, gableFinish: 'siding' } }));
  const rg = roofGeometry(spec);
  assert.equal(rg.slopes.length, 4);
  assert.equal(rg.gableWalls[0].poly.length, 5);
  const lowerRun = 8.6 * .11;
  assert.ok(near(rg.kneeY - spec.wallH - PLATE_LIFT, lowerRun * Math.tan(72 * Math.PI / 180)));
  const upper = (rg.ridgeY - rg.kneeY) / (4.3 - lowerRun);
  assert.ok(near(upper, Math.tan(MANSARD_UPPER_PITCH * Math.PI / 180)));
  // House 45 in the photo: about 6.5-7 m to the ridge from the plinth.
  assert.ok(rg.ridgeY > 6 && rg.ridgeY < 7.5, `ridge ${rg.ridgeY}`);
});

test('half-hip, shed and cross-gable roofs are well formed', () => {
  for (const shape of ['half-hip', 'shed', 'gable-cross']) {
    const spec = resolveHouse(house({ widthM: 9, depthM: 7, roof: { ...house().house.roof, shape, ridge: 'parallel' } }));
    const rg = roofGeometry(spec);
    assert.ok(rg.slopes.length >= 1, shape);
    for (const s of rg.slopes) {
      assert.ok(s.pts.length >= 3, shape);
      assert.ok(Math.abs(s.eave[0] ** 2 + s.eave[1] ** 2 + s.eave[2] ** 2 - 1) < 1e-6);
      assert.ok(s.down[1] <= 1e-9, `${shape} down-slope must point down`);
    }
    assert.ok(rg.ridgeY > spec.wallH, shape);
  }
});

test('window slots stay inside the wall, apart, and avoid doors', () => {
  const xs = windowSlots(6, 3, .92);
  assert.equal(xs.length, 3);
  for (const x of xs) assert.ok(Math.abs(x) + .46 <= 3 - .5 + 1e-9);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= .92 + .45 - 1e-9);
  assert.equal(windowSlots(2, 3, 1).length, 1);
  assert.equal(windowSlots(1.4, 2, 1).length, 0);
  assert.ok(windowSlots(6, 3, .92, { avoid: [[-.5, .5]] }).every(x => Math.abs(x) > .9));
});

test('board polygons tile the gable without gaps', () => {
  const tri = [[-3, 0], [3, 0], [0, 2.2]];
  const area = Math.abs(polygonArea(tri));
  for (const pattern of ['vertical', 'horizontal', 'chevron', 'sunburst']) {
    const boards = boardPolygons(tri, { pattern, board: .14 }).filter(b => !b.disc);
    const sum = boards.reduce((s, b) => s + Math.abs(polygonArea(b.poly)), 0);
    assert.ok(Math.abs(sum - area) < 1e-6, `${pattern}: ${sum} vs ${area}`);
  }
  assert.deepEqual(clipPolygon([[0, 0], [2, 0], [2, 2], [0, 2]], 1, 0, 1).length, 4);
});

test('sunburst gable: radial rays from the base centre plus a half-sun disc', () => {
  const tri = [[-3, 0], [3, 0], [0, 2.2]];
  const boards = boardPolygons(tri, { pattern: 'sunburst', rayDeg: 15 });
  const rays = boards.filter(b => !b.disc);
  assert.equal(rays.length, 12);
  // Every ray is a wedge whose vertices include the foot point (0, 0).
  for (const r of rays) assert.ok(r.poly.some(([x, y]) => Math.hypot(x, y) < 1e-9));
  const disc = boards.find(b => b.disc);
  assert.ok(disc && disc.poly.every(([x, y]) => y >= -1e-9 && Math.hypot(x, y) <= .55 + 1e-9));
});

test('brick pillars flank every gate and space the spans', () => {
  const gates = [{ t: 5, width: 3 }];
  const ts = pillarStations([[0, 3.3], [6.7, 13]], gates);
  assert.ok(ts.some(t => Math.abs(t - 3.28) < 1e-9) && ts.some(t => Math.abs(t - 6.72) < 1e-9));
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] > .6);
  assert.ok(ts[0] === 0 && ts[ts.length - 1] === 13);
  assert.ok(!ts.some(t => t > 3.5 && t < 6.5), 'no pillar inside the gate opening');
});

test('fence plan: palisade gardens, flush and front fences', () => {
  const p = (type, setback, extra = {}) => ({ setbackM: setback, fence: { type, color: '#ffffff', heightM: 1.2, lengthM: 6, gate: null, ...extra } });
  assert.equal(fencePlan(p('picket', 12)).kind, 'palisade');
  assert.equal(fencePlan(p('picket', 7)).kind, 'flush');
  assert.equal(fencePlan(p('plank', 12)).kind, 'flush');
  assert.equal(fencePlan(p('plank', 25)).kind, 'front');
  assert.deepEqual(fencePlan(p('lattice', 9, { gardenM: 4.3 })), { kind: 'palisade', garden: 4.3 });
  assert.deepEqual(fencePlan(p('profiled', 16, { gardenM: 0 })), { kind: 'flush', garden: 0 });
  assert.equal(fencePlan({ setbackM: 10, fence: null }), null);
});

test('frame helpers: facade normal and chainage', () => {
  const f = frameOf(0, 0, 90); // facade faces east (+x)
  const [x, z] = f.world(0, 1);
  assert.ok(near(x, 1) && near(z, 0));
  const c = chainage(5, 3, [[[0, 0], [10, 0]]]);
  assert.ok(near(c.s, 5) && near(c.distance, 3));
});

test('main street layout: every passport house placed, none overlapping, all inside their plots', () => {
  const houses = main.plots.filter(p => p.house);
  assert.equal(houses.length, passports.filter(p => p.house).length);
  for (let i = 0; i < houses.length; i++) for (let j = i + 1; j < houses.length; j++)
    assert.ok(!rectsOverlap(houses[i].house, houses[j].house, -.3), `${houses[i].id} overlaps ${houses[j].id}`);
  for (const plot of houses) assert.ok(inRect(plot.house.x, plot.house.z, plot.rect), plot.id);
  // The family house is in the layout with its label passport.
  assert.ok(main.plots.some(p => p.id === 'tolstikhina-45' && p.house));
});

test('main street fences: gates are gaps in the colliders, gates fit their runs', () => {
  let gates = 0;
  for (const plot of main.plots) for (const f of plot.fences) {
    for (const g of f.gates) {
      gates++;
      assert.ok(g.t - g.width / 2 >= 0 && g.t + g.width / 2 <= f.t1 + 1e-6, `${plot.id} gate outside its run`);
      // gate.widthM (passport) may widen a gate to the width seen in the ref.
      const seen = [plot.passport.fence?.gate, ...(plot.passport.fence?.extra ?? []).map(x => x.gate)].filter(q => q?.type === g.type && q.widthM).map(q => q.widthM);
      assert.ok(g.width <= Math.max(GATE_WIDTH[g.type] ?? 1, ...seen) + 1e-6);
      const [gx, gz] = [f.a[0] + (f.b[0] - f.a[0]) * g.t / f.t1, f.a[1] + (f.b[1] - f.a[1]) * g.t / f.t1];
      const blocked = main.colliders.some(c => {
        const dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1], L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((gx - c.a[0]) * dx + (gz - c.a[1]) * dz) / L2));
        return Math.hypot(gx - c.a[0] - t * dx, gz - c.a[1] - t * dz) < .05;
      });
      assert.ok(!blocked, `${plot.id}: a collider crosses the gate centre`);
    }
  }
  assert.ok(gates > 20);
});

test('passport plots replace the generic village: no generic house or fence inside them', () => {
  const plan = planVillage({
    footprints: collectFootprints(osm, gba, meta), lines: wayLines(osm, meta), halfSize: meta.halfSizeM,
    reserved: main.reserved, skipGba: new Set(passports.map(p => p.footprintIndex).filter(i => i !== null)), reservedFences: main.colliders,
  });
  const plots = main.plots.filter(p => p.house);
  for (const r of plan.rects) for (const p of plots) assert.ok(!rectsOverlap(r, p.rect, -.05), `generic ${r.kind} inside ${p.id}`);
  for (const gp of plan.plots) for (const f of gp.fences) {
    const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
    for (let d = f.t0; d <= f.t1; d += .5) {
      const x = f.a[0] + (f.b[0] - f.a[0]) * d / len, z = f.a[1] + (f.b[1] - f.a[1]) * d / len;
      for (const p of plots) assert.ok(!inRect(x, z, p.rect, -.6), `generic fence inside ${p.id}`);
    }
  }
  // Generic houses still exist elsewhere in the village.
  assert.ok(plan.plots.length > 100, `only ${plan.plots.length} generic houses left`);
});

test('passport trees: observed large garden trees become dense crown clusters inside their plots', () => {
  const withTrees = main.plots.filter(p => p.passport?.trees?.length);
  assert.ok(withTrees.length >= 6);
  for (const p of withTrees) {
    const parts = p.yard.filter(y => y.id.includes('-tree'));
    if (p.passport.trees.every(t => t.kind === 'spruce')) { assert.ok(parts.length >= 1 && parts.every(y => y.kind === 'spruce'), p.id); continue; }
    if (p.passport.trees.every(t => t.kind === 'apple')) { assert.ok(parts.length === p.passport.trees.length && parts.every(y => y.kind === 'appleTree'), p.id); continue; }
    if (p.passport.trees.every(t => t.kind === 'shrub')) { assert.ok(parts.length === p.passport.trees.length && parts.every(y => y.kind === 'shrub'), p.id); continue; }
    // An old street tree (leafy scale > 3.5, east/020 S) is a dome of apple crowns, no shrubs.
    if (p.passport.trees.some(t => t.kind === 'leafy' && t.scale > 3.5)) assert.ok(parts.filter(y => y.kind === 'appleTree').length >= 12, p.id);
    else assert.ok(parts.length >= 5 && parts.some(y => y.kind === 'shrub') && parts.some(y => y.kind === 'appleTree'), p.id);
    // Small rowans (east/010 s-2388, scale 1.4) are allowed; spruces keep their own scale.
    for (const y of parts.filter(y => y.kind !== 'spruce')) assert.ok(y.local.scale > .6, `${p.id} part too small`);
  }
  // east/033: the spruce in front of n-1914.
  assert.ok(main.plots.find(p => p.id === 'tolstikhina-n-1914').yard.some(y => y.kind === 'spruce'), 'no spruce at n-1914');
  const bad = { ...passports[0], trees: [{ kind: 'oak', offsetM: [0], scale: 9 }] };
  assert.ok(validatePassports({ ...doc, houses: [bad] }).length >= 3);
});

test('house-less passports own only the street fence strip and their observed outbuildings', () => {
  const empty = main.plots.filter(p => p.passport && !p.passport.house);
  assert.ok(empty.length > 10);
  for (const p of empty) {
    assert.ok(p.zBack >= -4 || p.outbuildings.length > 0, `${p.id} reserves ${-p.zBack} m behind the fence`);
    for (const o of p.outbuildings) assert.ok(-o.local.z + o.local.d / 2 <= -p.zBack + .01, `${p.id} outbuilding outside its plot`);
  }
  // The real footprints behind the long teal fence of west/006 (houses well behind) get built.
  const plan = planVillage({
    footprints: collectFootprints(osm, gba, meta), lines: wayLines(osm, meta), halfSize: meta.halfSizeM,
    reserved: main.reserved, skipGba: new Set(passports.map(p => p.footprintIndex).filter(i => i !== null)), reservedFences: main.colliders,
  });
  const [x, z] = passportLocal(passports.find(p => p.id === 'tolstikhina-s-1440'), meta);
  assert.ok(plan.plots.some(gp => Math.hypot(gp.house.x - x, gp.house.z - z) < 30), 'no house behind west/006');
});

test('passport positions convert to finite local coordinates', () => {
  for (const plot of main.plots.filter(p => p.house)) {
    const [x, z] = passportLocal(plot.passport, meta);
    assert.ok(Number.isFinite(x) && Number.isFinite(z));
  }
});

test('the kit can express the school style: ochre plank siding, turquoise carved frames, tall windows, porch', () => {
  const school = resolveHouse(house({
    widthM: 14, depthM: 9,
    wall: { material: 'planks', color: '#b98a4e', cornerJoint: 'boxed' },
    roof: { ...house().house.roof, ridge: 'parallel', material: 'slate', color: '#9c9e9a' },
    windows: { street: 5, side: 2, frameColor: '#f2f2ee', heightM: 1.8, widthM: 1.1, nalichnik: { style: 'carved', color: '#2fb3a6' }, shutters: null },
    porch: { side: 'front', roofed: true },
  }));
  assert.equal(school.wall.material, 'planks');
  assert.equal(school.windows.height, 1.8);
  assert.equal(school.windows.nalichnik.color, '#2fb3a6');
  assert.equal(windowSlots(14, 5, 1.1).length, 5);
  assert.ok(school.windows.sill + 1.8 < school.wallH);
});

// ---------------------------------------------------------------- round 2 ----
import { yardLayout, rectOverlap, rectInside, SOLID_YARD } from '../src/village/kit/yard.js';
import { groundShapes, maskBounds, rasterizeMask, sampleMask, pavedDrives } from '../src/village/kit/groundMask.js';
import { annexFootprint } from '../src/village/kit/spec.js';

test('yard layout: only observed footprints become barns, inside the plot, clear of the house, deterministic', () => {
  const plot = { s0: -12, s1: 14, zBack: -26, zFacade: 4, garden: 2, yardSide: 1, seed: 12345 };
  const house = { kind: 'house', x: 0, z: 0, w: 9, d: 10 };
  // Nothing at random: without a source the yard stays empty.
  for (let s = 1; s < 40; s++) assert.deepEqual(yardLayout({ ...plot, seed: s }, [house]), []);
  const observed = [{ x: 6, z: -16, w: 6, d: 4 }, { x: -6, z: -20, w: 5, d: 8 }, { x: 0, z: -2, w: 7, d: 6 }];
  const a = yardLayout(plot, [house], { observed }), b = yardLayout(plot, [house], { observed });
  assert.deepEqual(a, b);
  assert.ok(a.length >= 2 && a.every(i => i.kind === 'barn' && i.observed), `${a.length} barns`);
  const box = { x0: plot.s0, x1: plot.s1, z0: plot.zBack, z1: plot.zFacade };
  for (const it of a) {
    assert.ok(rectInside(it, box), `${it.kind} outside the plot`);
    assert.ok(!rectOverlap(it, house), `${it.kind} overlaps the house`);
  }
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++)
    if (SOLID_YARD.has(a[i].kind) && SOLID_YARD.has(a[j].kind)) assert.ok(!rectOverlap(a[i], a[j]), `${a[i].kind} overlaps ${a[j].kind}`);
  // A passport barn means no footprint barns.
  assert.deepEqual(yardLayout(plot, [house], { kinds: ['barn'], observed }), []);
  // Too small a plot gets nothing.
  assert.deepEqual(yardLayout({ ...plot, s0: -2, s1: 2 }, [house]), []);
});

test('main street yards: no random content on passport plots, solid items collide', () => {
  const houses = main.plots.filter(p => p.house);
  const RANDOM = new Set(['beds', 'greenhouse', 'banya', 'shed', 'woodpile', 'outhouse']);
  for (const p of houses) assert.ok(!p.yard.some(y => RANDOM.has(y.kind) || (!y.id.includes('-tree') && /appleTree|shrub|birch/.test(y.kind))), `${p.id} has invented yard content`);
  for (const p of houses) for (const y of p.yard) {
    // Verge trees seen in the ref (negative passport offset) stand a few metres in front of the fence.
    const verge = y.id.includes('-tree') && y.local.z > p.zFront && y.local.z < p.zFront + 4.5 && y.local.x > p.s0 && y.local.x < p.s1;
    assert.ok(inRect(y.x, y.z, p.rect) || verge, `${y.id} outside its plot`);
    assert.ok(!rectsOverlap(y, p.house, .3) || y.kind === 'birch', `${y.id} overlaps its house`);
    if (SOLID_YARD.has(y.kind)) assert.ok(main.rects.includes(y), `${y.id} not collidable`);
  }
  // No barn without a source: without footprints there are none.
  for (const p of houses) assert.ok(!p.yard.some(y => y.kind === 'barn'), `${p.id} has a barn without a footprint`);
  // Side fences reach the back of the plot and every house plot has a back fence.
  for (const p of houses) assert.ok(p.fences.some(f => f.role === 'back'), `${p.id} has no back fence`);
});

test('annex footprint matches the veranda placement', () => {
  const spec = resolveHouse(house({ veranda: true, widthM: 8, depthM: 6, roof: { ...house().house.roof, ridge: 'parallel' } }));
  const a = annexFootprint(spec, -1);
  assert.equal(a.side, -1);
  assert.ok(near(a.x1, -4) && a.w > 2 && a.d > 3);
  assert.equal(annexFootprint(resolveHouse(house()), 1), null);
});

test('ground mask: feathered rectangles rasterise into the right channels', () => {
  const shapes = [{ x: 0, z: 0, w: 10, d: 4, angle: 0, ch: 1, v: 1, f: 1 }, { x: 0, z: 0, w: 2, d: 2, angle: Math.PI / 4, ch: 0, v: .5, f: .2 }];
  const m = rasterizeMask(shapes, maskBounds(shapes, 2), .5);
  assert.ok(m.width > 20 && m.height > 8);
  assert.ok(sampleMask(m, 0, 0)[1] > .95, 'gravel at the centre');
  assert.ok(sampleMask(m, 4.8, 0)[1] < .4, 'feathered edge');
  assert.equal(sampleMask(m, 0, 3)[1], 0);
  assert.ok(Math.abs(sampleMask(m, 0, 0)[0] - .5) < .02, 'dirt channel at half strength');
  assert.deepEqual(sampleMask(m, 100, 100), [0, 0, 0, 0]);
});

test('main street ground shapes: drives at gates, yards beside houses', () => {
  const shapes = groundShapes(main.plots, lines);
  assert.ok(shapes.some(s => s.ch === 1), 'gravel drives');
  const m = rasterizeMask(shapes, maskBounds(shapes));
  assert.ok(m.width <= 4096 && m.height <= 4096);
  // Толстихина 45: the paved drive stops at the front-garden kerb, bare earth beyond it to the track.
  const p45 = main.plots.find(p => p.id === 'tolstikhina-45');
  const f = p45.fences.find(x => x.gates.some(g => g.type !== 'wicket'));
  const g = f.gates.find(x => x.type !== 'wicket');
  const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
  const gx = f.a[0] + (f.b[0] - f.a[0]) * g.t / len, gz = f.a[1] + (f.b[1] - f.a[1]) * g.t / len;
  const [sx, sz] = p45.frame.world(0, 1), [ox, oz] = p45.frame.world(0, 0), n = [sx - ox, sz - oz];
  const at = k => sampleMask(m, gx + n[0] * k, gz + n[1] * k);
  assert.ok(at(p45.garden / 2)[3] > .9, 'paving inside the front garden');
  const beyond = at(p45.garden + 2.5);
  assert.ok(beyond[3] < .1 && beyond[0] > .8, 'bare earth past the kerb');
});

test('paved drive slab: Толстихина 45 only, from inside the gate out to the front-garden kerb', () => {
  const drives = pavedDrives(main.plots, lines);
  assert.equal(drives.length, 1, 'one passport with fence.drive paving');
  const [d] = drives, p45 = main.plots.find(p => p.id === 'tolstikhina-45');
  assert.ok(Math.abs(d.kerb - Math.min(d.kerb, p45.garden + .3)) < 1e-9 && d.kerb > 1, 'ends at the kerb');
  assert.ok(Math.abs(d.length - d.inner - d.kerb) < 1e-9 && d.kerbEnd);
  // The outer end lies towards the road: further from the gate along +u than the inner end.
  const end = [d.x + Math.cos(d.angle) * d.length / 2, d.z + Math.sin(d.angle) * d.length / 2];
  assert.ok(Math.abs(Math.hypot(end[0] - d.gate[0], end[1] - d.gate[1]) - d.kerb) < 1e-6);
  // With the mesh the mask under it is trodden earth, not blurred pavers.
  const m = rasterizeMask(groundShapes(main.plots, lines, { pavingMesh: true }), maskBounds(groundShapes(main.plots, lines)));
  const mid = sampleMask(m, d.gate[0] + Math.cos(d.angle) * d.kerb / 2, d.gate[1] + Math.sin(d.angle) * d.kerb / 2);
  assert.ok(mid[3] < .05 && mid[0] > .9);
});

test('parked vehicles: at the vehicle gate, outside the fence line, nose to the yard', () => {
  const runs = [{ gates: [{ type: 'wicket', lx: 1, lz: 3 }, { type: 'double', lx: 4.5, lz: 3 }] }];
  const [car, truck] = carPlacements({ cars: [{ kind: 'car', color: '#aaaaaa' }, { kind: 'truck', color: '#4f5a3a', yawDeg: 10 }] }, runs, 3);
  assert.equal(car.lx, 4.5);
  assert.ok(car.lz - car.l / 2 >= 3.5 - 1e-9, 'whole car outside the fence line');
  assert.ok(truck.l > car.l && truck.yawDeg === 10 && truck.lx > car.lx);
  assert.deepEqual(carPlacements({}, runs, 3), []);
  const cars = doc.houses.filter(p => p.cars).flatMap(p => p.cars.map(c => ({ ...c, id: p.id })));
  assert.ok(cars.length >= 2 && cars.every(c => ['car', 'truck'].includes(c.kind)));
});

test('main street yards: barns stand only on OSM/GBA footprints inside the plot', () => {
  const gba = readPublic('buildings-gba.geojson').features;
  const footprints = collectFootprints(osm, gba, meta);
  const withFp = layoutMainStreet(passports, meta, lines, { footprints });
  const fits = footprints.map(f => fitRectangle(f.ring));
  let barns = 0;
  for (const p of withFp.plots) for (const y of p.yard || []) {
    if (y.kind !== 'barn') continue;
    barns++;
    assert.ok(y.observed, `${y.id} is not from a footprint`);
    assert.ok(fits.some(r => inRect(y.x, y.z, r, .5)), `${y.id} is not on a footprint`);
    assert.ok(!(p.passport.outbuildings || []).some(o => o.kind === 'barn'), `${p.id} has a passport barn and a footprint barn`);
    assert.ok(!rectsOverlap(y, p.house, .3), `${y.id} overlaps its house`);
  }
  assert.ok(barns > 15 && barns < 80, `${barns} footprint barns`);
});

test('east/021: gate kept after a left extra run; spanPlot fence covers the whole plot', () => {
  const a = main.plots.find(p => p.id === 'tolstikhina-n-2151');
  const yard = a.fences.find(f => f.role === 'yard');
  assert.ok(a.fences.some(f => f.role === 'extra' && f.type === 'mesh'), 'mesh extra on the left');
  assert.deepEqual(yard.gates.map(g => g.type), ['wicket', 'double'], 'wicket and double gate on the shortened yard run');
  for (const g of yard.gates) assert.ok(g.t + g.width / 2 <= yard.t1, `${g.type} inside the run`);
  const b = main.plots.find(p => p.id === 'tolstikhina-n-2162');
  const run = b.fences.find(f => f.role === 'yard');
  assert.ok(Math.abs(run.t1 - (b.s1 - b.s0)) < .01, 'spanPlot run spans s0..s1');
  // Both street fences on one line (the ref shows them flush).
  const line = f => chainage((f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2, lines).distance;
  assert.ok(Math.abs(line(yard) - line(run)) < .5);
});

test('east/029-033 N: blue house n-1944 west of the slab fence; the slab fence stands on the n-1944 yard line and runs on to the n-1981 fence, whose wicket and gate stand at its west end (east of the slab fence)', () => {
  const slab = main.plots.find(p => p.id === 'tolstikhina-n-1957');
  const blue = main.plots.find(p => p.id === 'tolstikhina-n-1944');
  const grey = main.plots.find(p => p.id === 'tolstikhina-n-1981');
  assert.ok(blue.house && blue.frame.x < slab.frame.x - 10, 'blue house stands west of the slab fence');
  assert.ok(grey.frame.x > slab.frame.x + 8, 'n-1981 east of the slab fence (east/031 N right edge)');
  // One continuous fence line in east/031 N: no open gap between the blue gate run, the slab fence and n-1981.
  const ends = id => main.plots.find(p => p.id === id).fences.filter(f => f.role === 'yard' || f.role === 'extra').flatMap(f => [f.a, f.b]);
  const gap = (A, B) => Math.min(...ends(A).flatMap(a => ends(B).map(b => Math.hypot(a[0] - b[0], a[1] - b[1]))));
  assert.ok(gap('tolstikhina-n-1944', 'tolstikhina-n-1957') < 1, 'slab fence starts at the blue yard fence');
  assert.ok(gap('tolstikhina-n-1957', 'tolstikhina-n-1981') < 1, 'n-1981 fence starts at the slab fence');
  const run = grey.fences.find(f => f.role === 'yard');
  assert.deepEqual(run.gates.map(g => [g.type, g.material]), [['double', 'wood'], ['wicket', 'wood']]);
  const len = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
  const w = run.gates[1], wx = run.a[0] + (run.b[0] - run.a[0]) * w.t / len, wz = run.a[1] + (run.b[1] - run.a[1]) * w.t / len;
  const slabEnd = slab.fences.find(f => f.role === 'yard').b;
  assert.ok(Math.hypot(wx - slabEnd[0], wz - slabEnd[1]) < 2.5, 'wicket right after the slab fence');
});

test('east/029 N: garage west of n-1990, white picket in front, wicket + double gate east of the house', () => {
  const plot = main.plots.find(p => p.id === 'tolstikhina-n-1990');
  assert.equal(plot.yardSide, 1);
  const [garage] = plot.outbuildings;
  assert.ok(garage.kind === 'garage' && garage.local.x < -4 && garage.local.z + garage.local.d / 2 > plot.zFacade, 'garage left of the house, front ahead of the facade');
  assert.ok(plot.fences.some(f => f.role === 'front' && f.type === 'picket'));
  const yard = plot.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => g.type), ['wicket', 'double']);
  assert.ok(yard.gates.every(g => g.width >= 1), 'gate leaves not truncated');
  // Facade line ~14 m off the GSV point (gate foot and angular width in the ref).
  const d = nearestOnLines(...plot.frame.world(0, plot.zFacade), lines).distance;
  assert.ok(d > 12 && d < 17, `n-1990 facade ${d.toFixed(1)} m from the street`);
});

test('east/027 N: n-2025 plank yard line runs on to the n-2038 corner, lifted spruce in front of n-2038', () => {
  const hip = main.plots.find(p => p.id === 'tolstikhina-n-2025');
  const yard = hip.fences.find(f => f.role === 'yard');
  assert.equal(yard.type, 'plank');
  assert.ok(Math.hypot(yard.b[0] - yard.a[0], yard.b[1] - yard.a[1]) > 11, 'gate + ~7.5 m of plank after it');
  const log = main.plots.find(p => p.id === 'tolstikhina-n-2038');
  const d = nearestOnLines(...log.frame.world(0, log.zFacade), lines).distance;
  const d0 = nearestOnLines(...hip.frame.world(0, hip.zFacade), lines).distance;
  // Both ~17 m off the GSV point; the street bends, so the centreline distances differ by ~2 m.
  assert.ok(d > 13 && d < 17 && d < d0, `n-2038 facade ${d.toFixed(1)} m (n-2025 ${d0.toFixed(1)} m) from the street`);
  const spruce = log.yard.find(y => y.kind === 'spruce');
  assert.ok(spruce && spruce.local.lift > 1.5 && spruce.local.scale > 1, 'big spruce with lower branches gone');
  assert.ok(validatePassport({ ...log.passport, trees: [{ kind: 'leafy', offsetM: [0, 1], scale: 1, liftM: 2 }] }).length > 0, 'liftM only for spruces');
});

test('east/012-014 S: houses ~14-16 m back, cream gate on the west extra of s-2317, diamond gate set off east, green capped picket west', () => {
  const facade = id => { const p = main.plots.find(q => q.id === id); return nearestOnLines(...p.frame.world(0, p.zFacade), lines).distance; };
  for (const id of ['tolstikhina-s-2361', 'tolstikhina-s-2345', 'tolstikhina-s-2317']) {
    const d = facade(id);
    assert.ok(d > 13 && d < 17.5, `${id} facade ${d.toFixed(1)} m from the street`);
  }
  const p = main.plots.find(q => q.id === 'tolstikhina-s-2317');
  const extra = p.fences.find(f => f.role === 'extra');
  assert.equal(extra.type, 'profiled');
  assert.deepEqual(extra.gates.map(g => g.type), ['wicket', 'double'], 'cream gate + wicket on the extra run');
  assert.ok(extra.gates[0].t < 1.6, 'extra gate starts next to the house corner');
  const yard = p.fences.find(f => f.role === 'yard');
  assert.ok(yard.gates[0].t - yard.gates[0].width / 2 > 3, 'diamond gate ~3.6 m off the house corner');
  const w = main.plots.find(q => q.id === 'tolstikhina-s-v014w');
  const run = w.fences.find(f => f.role === 'yard');
  assert.ok(run.type === 'picket' && run.capColor, 'green picket with a cap board');
  // Order along the street, east to west: s-2361, s-2345, s-2317, v014w, s-2274.
  const xs = ['tolstikhina-s-2361', 'tolstikhina-s-2345', 'tolstikhina-s-2317', 'tolstikhina-s-v014w', 'tolstikhina-s-2274'].map(id => main.plots.find(q => q.id === id).frame.x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] < xs[i - 1], 'east to west order');
});

test('east/008-010 S: tall plank street fence, s-2443 far back, s-2403 green gate west, s-2388 deep garden with spruce and a capped mesh fence', () => {
  const plot = id => main.plots.find(q => q.id === `tolstikhina-${id}`);
  const dist = (p, z) => nearestOnLines(...p.frame.world(0, z), lines).distance;
  // Street fence line ~11-14 m from the street axis; houses behind it as measured in the refs.
  for (const id of ['s-2443', 's-2423', 's-2403', 's-2388']) {
    const p = plot(id), d = dist(p, Math.max(p.zFront, p.zFacade));
    assert.ok(d > 8 && d < 14, `${id} street fence line ${d.toFixed(1)} m`);
  }
  assert.ok(dist(plot('s-2443'), plot('s-2443').zFacade) - dist(plot('s-2430'), plot('s-2430').zFacade) > 9, 's-2443 stands far behind the fence, s-2430 on it');
  const g = plot('s-2403'), yard = g.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(x => x.type).sort(), ['double', 'wicket']);
  const m = plot('s-2388');
  assert.ok(m.garden > 8 && m.fences.some(f => f.type === 'mesh' && f.capColor), 'mesh fence with a painted cap far in front of s-2388');
  assert.ok(m.yard.some(y => y.kind === 'spruce'), 'spruce in the s-2388 garden');
  // Order east to west: s-2443, s-2430, s-2423, s-2403, s-2388.
  const xs = ['s-2443', 's-2430', 's-2423', 's-2403', 's-2388'].map(id => plot(id).frame.x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] < xs[i - 1], 'east to west order');
});

test('verge items: in front of the street fence line, toward the road, from the refs only', () => {
  const [slab, heap] = vergePlacements({ id: 'x', verge: [{ kind: 'slab', offsetM: [1, 2], lengthM: 4 }, { kind: 'heap', offsetM: [-3, 1.5] }] }, 5);
  assert.deepEqual([slab.lx, slab.lz, slab.l], [1, 7, 4]);
  assert.ok(heap.l > 1 && heap.w > 1 && heap.h > .2 && heap.lz === 6.5);
  assert.deepEqual(vergePlacements({ id: 'y' }, 5), []);
  assert.ok(validatePassports({ ...doc, houses: [{ ...doc.houses[0], verge: [{ kind: 'barrel', offsetM: [0, 1] }] }] }).some(e => /verge.kind/.test(e)));
  // east/019: three rows of concrete beams in front of n-2193, each row nearer the road than the fence.
  const plot = main.plots.find(p => p.id === 'tolstikhina-n-2193');
  assert.equal(plot.verge.length, 5);
  const dRoad = ([x, z]) => nearestOnLines(x, z, lines).distance;
  const fenceD = dRoad(plot.frame.world(0, Math.max(plot.zFront, plot.zFacade)));
  for (const v of plot.verge) assert.ok(dRoad([v.x, v.z]) < fenceD - .8, 'verge item between fence and road');
});

test('east/023-025 N: n-2123 and n-2108 back on the ~18-19 m fence line, verge apples, grey metal gate on the n-2082 line behind the n-2070 two-tone picket and hipped house', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const dist = (p, z) => nearestOnLines(...p.frame.world(0, z), lines).distance;
  const n2123 = plot('tolstikhina-n-2123'), n2108 = plot('tolstikhina-n-2108'), n2082 = plot('tolstikhina-n-2082'), n2070 = plot('tolstikhina-n-2070');
  assert.ok(dist(n2108, n2108.zFacade) > dist(n2123, n2123.zFacade) + 2, 'n-2108 facade behind n-2123');
  assert.equal(n2123.yard.filter(y => y.kind === 'appleTree').length, 2, 'two apples in front of n-2123');
  assert.ok(n2123.yard.filter(y => y.kind === 'appleTree').every(y => y.local.z > n2123.zFront), 'apples on the verge');
  // The light-grey metal gate stands ~4 m behind the n-2070 picket, at the west side of the n-2082 plank fence.
  const yard = n2082.fences.find(f => f.role === 'yard');
  assert.ok(yard.gates.length === 1 && yard.gates[0].lx < -10, 'gate set off west of the house corner');
  assert.ok(n2082.passport.fence.hidesFacade && dist(n2082, n2082.zFront) > dist(n2070, n2070.zFront) + 2.5, 'gate line behind the picket');
});

test('east/026 S: s-2081 behind its tall green fence with wicket + gate at the corner, white-framed shed doors in the fence line, s-2064 behind the slab fence', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const s2081 = plot('tolstikhina-s-2081'), s2064 = plot('tolstikhina-s-2064');
  const yard = s2081.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => g.type), ['wicket', 'double']);
  // Gate starts before the house's west corner (negative gateOffsetM), not past it.
  const corner = Math.abs(s2081.passport.house.widthM / 2 - s2081.s0);
  assert.ok(yard.gates[0].t - yard.gates[0].width / 2 < corner, 'wicket in front of the house');
  assert.ok(s2081.passport.fence.hidesFacade && yard.height >= 1.8, 'fence is not lowered');
  const shed = s2081.outbuildings[0];
  assert.ok(shed.w < 3 && shed.doorTrim && shed.roofFlip && shed.heightM === 2.6, 'small shed with framed doors');
  assert.ok(Math.abs(shed.local.z + shed.local.d / 2 - s2081.zFront) < .3, 'shed front on the fence line');
  assert.ok(s2064.passport.fence.hidesFacade && s2064.garden > 2, 's-2064 behind its fence');
});

test('east/028-030 S: s-2036 tall log izba on the slab fence line, big plank house s-2021 far behind it, s-2003 is a fence with a double gate, no house', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const dist = (p, z) => nearestOnLines(...p.frame.world(0, z), lines).distance;
  const s2036 = plot('tolstikhina-s-2036'), s2021 = plot('tolstikhina-s-2021'), s2003 = plot('tolstikhina-s-2003'), s1994 = plot('tolstikhina-s-1994');
  const spec = resolveHouse(s2036.passport);
  assert.ok(spec.windows.shutters.closed && s2036.plan.kind === 'flush', 'closed shutters, facade on the fence line');
  // One continuous tall fence line: s-2021's front fence sits on the s-2036 facade line.
  assert.ok(Math.abs(dist(s2021, s2021.zFront) - dist(s2036, s2036.zFacade)) < 1, 'fence lines meet');
  assert.ok(s2021.passport.fence.hidesFacade && dist(s2021, s2021.zFacade) > dist(s2036, s2036.zFacade) + 8, 's-2021 far behind the fence');
  assert.equal(s2003.house, null);
  assert.deepEqual(s2003.fences.find(f => f.role === 'yard').gates.map(g => g.type), ['double']);
  assert.ok(!s1994.fences.some(f => f.gates.length), 'no gate next to s-1994 (the gate is the s-2003 one)');
});

test('east/032-034 S: fan picket, plank fences, plank gate + wicket west of the red section, s-1946 and s-1913 on the ~20 m fence line, blank log barn', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const dist = (p, z) => nearestOnLines(...p.frame.world(0, z), lines).distance;
  const s1979 = plot('tolstikhina-s-1979'), s1954 = plot('tolstikhina-s-1954'), s1946 = plot('tolstikhina-s-1946'), s1913 = plot('tolstikhina-s-1913');
  assert.ok(s1979.fences.some(f => f.role === 'extra' && f.type === 'picket' && f.picketTop === 'fan'), 'fan picket west of s-1979');
  assert.equal(s1954.house, null);
  const yard = s1954.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => g.type), ['wicket', 'double']);
  assert.equal(s1954.fences.filter(f => f.role === 'extra').length, 2, 'grey run east, light run west of the red section');
  // Fence line and the two flush log houses: all well back from the street (east/032 + 034 widths).
  assert.ok(dist(s1954, 0) > 18, 's-1954 fence line ~20 m out');
  assert.ok(s1946.plan.kind === 'flush' && Math.abs(dist(s1946, s1946.zFacade) - dist(s1954, 0)) < 1, 's-1946 on the s-1954 fence line');
  assert.ok(s1913.plan.kind === 'flush' && dist(s1913, s1913.zFacade) > 16, 's-1913 set back');
  const barn = s1913.outbuildings[0];
  assert.ok(barn.blankFront && barn.material === 'log' && Math.abs(barn.local.z + barn.local.d / 2 - s1913.zFacade) < .3, 'blank log barn wall on the street line');
});

test('east/022-024 S: shop s-2144 long hipped volume, vertical grey-blue siding with green band, 3-pane roller-box windows, two east yellow canopies, ornamental black fence, open side street east, green then blue-grey profiled fence to s-2104, no railing at the shop', async () => {
  const plot = id => main.plots.find(p => p.id === id);
  const shop = plot('tolstikhina-s-2144'), s2104 = plot('tolstikhina-s-2104'), s2163 = plot('tolstikhina-s-2163');
  const spec = resolveHouse(shop.passport);
  assert.equal(spec.roof.shape, 'hip');
  assert.equal(spec.roof.ridge, 'perpendicular');
  assert.ok(spec.wall.vertical, 'vertical profiled siding');
  assert.ok(spec.wall.band && spec.wall.band.fromM < spec.windows.sill + .3 && spec.wall.band.toM > spec.windows.sill + spec.windows.height - .2, 'band through the window row');
  assert.equal(spec.windows.panes, 3);
  assert.equal(spec.windows.shutters?.type, 'roller');
  assert.equal(spec.canopies.length, 2);
  assert.ok(spec.canopies.every(c => c.side === 'left'), 'two yellow entrance canopies on east wall');
  assert.ok(roofGeometry(spec).ridges.length === 1, 'ridge between the two hip ends');
  assert.ok(shop.fences.some(f => f.role === 'front' && f.type === 'metal-rail' && f.ornamental), 'ornamental black metal fence in front');
  assert.ok(shop.fences.filter(f => f.role === 'side' && f.type === 'metal-rail' && f.ornamental).length >= 2, 'east ornamental fence split at canopy entrances');
  assert.ok(shop.sideStreetCorridor && !main.plots.some(p => p.filler && (p.id === 'tolstikhina-s-2163-gap' || p.id === 'tolstikhina-s-2144-gap')), 'open dirt side street east of shop without filler fence');
  assert.ok(s2163.s1 < 10, 's-2163 fence stops at east edge of side street');
  const green = s2104.fences.find(f => f.role === 'extra' && f.type === 'profiled'), blue = s2104.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(green && blue && green.color === '#185a35' && blue.color === '#36565c', 'green and blue-grey runs');
  assert.ok(s2104.passport.fence.hidesFacade && s2104.plan.kind === 'front', 's-2104 behind its slate blue-grey fence');
  // Band only on box walls; schema rejects invalid shop kit values.
  assert.ok(validatePassport({ ...house({ wall: { material: 'log', color: '#443322', cornerJoint: 'saddle', band: { color: '#00ff00', fromM: 1, toM: 2 } } }), side: 'S' }).some(e => /band/.test(e)));
  const badShop = structuredClone(shop.passport);
  badShop.house.wall.material = 'plaster';
  badShop.house.windows.panes = 7;
  badShop.house.canopies[0].steps = 'diagonal';
  badShop.sideStreet = 'north';
  const badErr = validatePassport(badShop).join('\n');
  for (const k of ['wall.vertical', 'windows.panes', 'canopy.steps', 'sideStreet']) assert.match(badErr, new RegExp(k.replace('.', '\\.')));
  const { sidewalkRuns, railGapBreaks } = await import('../src/village/street.js');
  const { MAIN_STREET_WIDTH } = await import('../src/village/plan.js');
  const { toLocal } = await import('../src/geo.js');
  const breaks = railGapBreaks(doc.railGaps, meta);
  assert.equal(breaks.length, 3);
  assert.ok(breaks[0].w > 40 && breaks[0].w < 50, `gap ${breaks[0].w}`);
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const { railings } = sidewalkRuns(lines, ends, { roadHalf: MAIN_STREET_WIDTH / 2, anchor: toLocal(doc.railPatternAnchor[1], doc.railPatternAnchor[0], meta), gates: breaks });
  const [sx, sz] = toLocal(107.1161607, 51.7549512, meta); // in front of the shop
  for (const r of railings) for (const p of r.pts) assert.ok(Math.hypot(p[0] - sx, p[1] - sz) > 15, 'no railing in front of the shop');
  assert.ok(railings.reduce((a, r) => a + r.pts.length, 0) > 200, 'railing elsewhere');
});

test('east/040-042 S: s-1795 behind a pink-white stripe then teal plank fence with a wicket, glazed teal annex east; s-1757 gable-end log hut behind its plank fence; railing only in front of the hut', async () => {
  const plot = id => main.plots.find(p => p.id === id);
  const s1795 = plot('tolstikhina-s-1795'), s1757 = plot('tolstikhina-s-1757');
  const spec = resolveHouse(s1795.passport);
  assert.ok(spec.annex?.glazed && spec.annex.side === 'left', 'glazed annex on the east end');
  assert.ok(s1795.plan.kind === 'front' && s1795.garden >= 1.5, 'fence in front of the facade');
  const stripe = s1795.fences.find(f => f.type === 'stripe'), teal = s1795.fences.find(f => f.type === 'plank' && f.color === '#33a091' && f.role === 'yard');
  assert.ok(stripe && teal, 'stripe and teal runs');
  assert.ok(teal.gates.length === 1 && teal.gates[0].type === 'wicket', 'only a wicket past the west corner');
  const hut = resolveHouse(s1757.passport);
  assert.equal(hut.roof.ridge, 'perpendicular');
  assert.ok(s1757.fences.some(f => f.type === 'poles'), 'rail fence west of the hut');
  // Poles may be a low front garden (east/020 S s-2203), never the yard line with the gate.
  assert.ok(validatePassport({ ...house(), side: 'S', fence: { type: 'plank', yardType: 'poles', color: '#777777', heightM: 1, lengthM: 3, gate: null } }).some(e => /fence/.test(e)), 'poles not as the yard line');
  const { sidewalkRuns, railGapBreaks } = await import('../src/village/street.js');
  const { MAIN_STREET_WIDTH } = await import('../src/village/plan.js');
  const { toLocal } = await import('../src/geo.js');
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const { railings } = sidewalkRuns(lines, ends, { roadHalf: MAIN_STREET_WIDTH / 2, anchor: toLocal(doc.railPatternAnchor[1], doc.railPatternAnchor[0], meta), gates: railGapBreaks(doc.railGaps, meta) });
  const near = (lat, lon, r) => { const [x, z] = toLocal(lon, lat, meta); return railings.some(q => q.pts.some(p => Math.hypot(p[0] - x, p[1] - z) < r)); };
  assert.ok(!near(51.7565822, 107.1115247, 5), 'no railing in front of s-1795 west half and the field');
  assert.ok(near(51.7566700, 107.1112460, 3), 'railing in front of the hut');
});

test('east/044-046 S: s-1723 long log house gable end to the street with open grass in front, grey plank + green wicket and double gate west, lean-to and log barn by the line; s-1679 one fence to the s-1669 hut; railing runs on in front of the gate', async () => {
  const plot = id => main.plots.find(p => p.id === id);
  const a = plot('tolstikhina-s-1723'), b = plot('tolstikhina-s-1679'), c = plot('tolstikhina-s-1669');
  const spec = resolveHouse(a.passport);
  assert.ok(spec.roof.ridge === 'perpendicular' && spec.d >= 14 && spec.w < 7 && spec.windows.street === 3 && spec.annex?.side === 'right', 'izba-svyaz: long log house gable to the street, 3 gable windows, west annex at the back');
  assert.equal(spec.roof.material, 'rusty-corrugated', 'rust-brown matte corrugated roof');
  assert.ok(!a.fences.some(f => f.type === 'none'), 'the none extra only cuts the line');
  const yard = a.fences.find(f => f.gates?.some(g => g.type === 'double'));
  assert.ok(yard && yard.gates.some(g => g.type === 'wicket') && yard.gates.every(g => g.railBreak === false), 'wicket + double gate, rail runs on');
  // West of the gate: rusty lean-to on the line and a log barn with boards above the logs just behind it;
  // the brown plank front stops short of the plot end so the barn's log wall shows (extra insetM + none).
  const west = a.outbuildings.filter(o => o.local.x > 0);
  assert.ok(west.length === 2 && west.some(o => o.kind === 'barn' && o.blankFront && o.upperBoardsM > 0 && o.roofFlip) && west.some(o => o.kind === 'shed' && o.rustyRoof), 'lean-to and log barn');
  const brown = a.fences.find(f => f.role === 'extra' && f.color === '#4a3826');
  assert.ok(brown && Math.hypot(brown.a[0] - brown.b[0], brown.a[1] - brown.b[1]) < 5, 'brown front ends short of the plot end');
  // The lower log back part stands behind the house, not a separate barn east of it (east/042 S right edge is this house's back).
  assert.ok(!a.outbuildings.some(o => o.local.x < -4), 'nothing east of the house');
  assert.ok(a.outbuildings.some(o => o.kind === 'barn' && Math.abs(o.local.x) < .5 && o.local.z < -spec.d / 2), 'lower back part behind the house');
  assert.ok(validatePassport({ ...a.passport, outbuildings: [{ ...a.passport.outbuildings[1], upperBoardsM: 9 }] }).some(e => /upperBoardsM/.test(e)), 'upperBoardsM range');
  assert.ok(validatePassport({ ...a.passport, fence: { ...a.passport.fence, extra: [{ ...a.passport.fence.extra[2], insetM: -1 }] } }).some(e => /insetM/.test(e)), 'insetM range');
  assert.ok(b.fences.some(f => f.role === 'extra' && f.color === '#3e3224') && b.fences.some(f => f.role === 'yard' && f.color === '#5c5446'), 'dark leaning part + grey plank part');
  assert.equal(resolveHouse(c.passport).windows.street, 0, 'hut without a street window');
  const ok = validatePassport({ ...house(), side: 'S', fence: { type: 'plank', color: '#777777', heightM: 1.8, lengthM: 3, gate: null, extra: [{ type: 'none', color: '#777777', side: 'left', lengthM: 2 }] } });
  assert.deepEqual(ok.filter(e => /extra/.test(e)), [], 'none is a valid extra');
  const { sidewalkRuns, railGapBreaks } = await import('../src/village/street.js');
  const { MAIN_STREET_WIDTH } = await import('../src/village/plan.js');
  const { toLocal } = await import('../src/geo.js');
  const gatesOf = keep => main.plots.flatMap(p => p.fences.flatMap(f => f.gates.filter(keep).map(g => {
    const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]) || 1;
    return { x: f.a[0] + (f.b[0] - f.a[0]) * g.t / len, z: f.a[1] + (f.b[1] - f.a[1]) * g.t / len, w: g.type === 'wicket' ? 1.2 : g.width + 1.5 };
  })));
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const { railings, curbs } = sidewalkRuns(lines, ends, { roadHalf: MAIN_STREET_WIDTH / 2, anchor: toLocal(doc.railPatternAnchor[1], doc.railPatternAnchor[0], meta), gates: [...gatesOf(g => g.railBreak !== false), ...railGapBreaks(doc.railGaps, meta)] });
  const [gx, gz] = [gatesOf(g => g.railBreak === false && g.type === 'double')[0]].map(g => [g.x, g.z])[0];
  const dmin = list => Math.min(...list.flatMap(q => q.pts.map(p => Math.hypot(p[0] - gx, p[1] - gz))));
  assert.ok(dmin(railings) - dmin(curbs) < .6, `railing in front of the green gate (${dmin(railings)} vs curb ${dmin(curbs)})`);
});

test('east/011-013 N: n-2314 garage and teal diamond gate on the yard line, teal picket garden in front of the log house; n-2343 grey plank runs on to the green fence, low blue house behind instead of a footprint barn', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const a = plot('tolstikhina-n-2314'), b = plot('tolstikhina-n-2343'), c = plot('tolstikhina-n-2382');
  assert.ok(a.house && a.plan.kind === 'palisade' && Math.abs(a.garden - 4.5) < 1e-9, 'house behind a 4.5 m picket garden');
  const yard = a.fences.find(f => f.role === 'yard');
  assert.ok(yard.type === 'plank' && yard.gates.some(g => g.type === 'double') && yard.gates.some(g => g.type === 'wicket'), 'teal plank yard line with double gate + wicket');
  const g = a.outbuildings.find(o => o.kind === 'garage');
  assert.ok(g && g.blankFront && Math.abs(g.local.z + g.local.d / 2 - a.zFacade) < .8, 'garage front on the yard line');
  assert.ok(b.s1 > 20 && b.outbuildings.some(o => o.kind === 'barn' && o.local.w < o.local.d), 'plot runs east; gable-to-street building behind');
  assert.ok(!b.yard.some(y => y.kind === 'barn'), 'no footprint barn on top of it');
  assert.ok(c.fences.some(f => f.type === 'profiled'), 'green profiled fence of n-2382 follows');
});

test('east/039-041 N: n-1789 house hidden behind the big tree, broken picket, tall plank fence with a wooden double gate + wicket, brown plank to the n-1799 corner; n-1754 one long plank fence with a wooden gate in the middle', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const a = plot('tolstikhina-n-1789'), b = plot('tolstikhina-n-1799'), c = plot('tolstikhina-n-1754');
  assert.ok(a.house && a.plan.kind === 'front' && a.garden > 5, 'house well behind the street fence');
  assert.equal(a.passport.footprintIndex, 340, 'owns the GBA house footprint (no generic house on it)');
  const types = a.fences.filter(f => f.role === 'yard' || f.role === 'extra').map(f => f.type);
  assert.ok(types.includes('picket') && types.includes('plank'), 'picket west, plank east');
  const gates = a.fences.flatMap(f => f.gates);
  assert.ok(gates.some(g => g.type === 'double' && g.material === 'wood') && gates.some(g => g.type === 'wicket'), 'wooden double gate + wicket');
  assert.ok(a.trees === undefined && a.yard.filter(y => y.kind === 'appleTree').length >= 3, 'big leafy tree mass');
  // The brown plank run ends at the front-west corner of n-1799.
  const end = a.fences.filter(f => f.role === 'extra' && f.type === 'plank').flatMap(f => [f.a, f.b]);
  const corner = b.frame.world(-b.passport.house.widthM / 2, b.zFacade);
  const ax = b.frame.world(1, b.zFacade).map((v, i) => v - b.frame.world(0, b.zFacade)[i]);
  assert.ok(end.some(p => Math.abs((p[0] - corner[0]) * ax[0] + (p[1] - corner[1]) * ax[1]) < 1), 'fence runs to the house corner');
  assert.ok(c.s1 - c.s0 > 30 && c.fences.some(f => f.type === 'plank' && f.height >= 2), 'one long tall plank fence');
  assert.ok(c.fences.flatMap(f => f.gates).some(g => g.material === 'wood' && g.type === 'double'), 'wooden gate');
});

test('east/043-045 N: n-1706 long dark log house behind a blue profiled fence with a swing gate, teal picket west, plank fence nearer the street east; n-1668 long gable house, pale fence then grey slabs', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const a = plot('tolstikhina-n-1706'), b = plot('tolstikhina-n-1668');
  assert.ok(a.house && a.plan.kind === 'front' && a.garden >= 4, 'house ~5 m behind the blue fence');
  assert.equal(a.passport.house.roof.shape, 'hip');
  const len = f => Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
  const blue = a.fences.filter(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(blue.length === 1 && blue[0].gates.some(g => g.type === 'swing' && g.material === 'metal'), 'blue swing gate');
  assert.ok(a.fences.some(f => f.role === 'extra' && f.type === 'picket' && len(f) > 8), 'teal picket west of the blue run');
  const plank = a.fences.find(f => f.role === 'extra' && f.type === 'plank');
  assert.ok(plank && len(plank) > 15 && a.passport.fence.extra.find(x => x.type === 'plank').offsetM >= 3, 'plank fence ~3 m nearer the street, running east');
  assert.ok(a.outbuildings.length === 2 && a.outbuildings.every(o => o.material === 'log'), 'pale timber stacks');
  // Street windows only in the east half of the long front.
  assert.deepEqual(resolveHouse(a.passport).windows.streetSpan, [-0.9, 3.9]);
  assert.ok(b.passport.house.depthM >= 12 && b.passport.house.roof.ridge === 'perpendicular', 'long gable house');
  const bRuns = b.fences.filter(f => f.role === 'yard' || f.role === 'extra').map(f => f.color);
  assert.ok(bRuns.includes('#977346') && bRuns.includes('#6e665a'), 'pale plank then grey slabs');
  const raw = doc.houses.find(h => h.id === 'tolstikhina-n-1706');
  const bad = { ...raw, house: { ...raw.house, windows: { ...raw.house.windows, streetSpanM: [2, 2.5] } } };
  assert.ok(validatePassports({ ...doc, houses: [bad] }).some(e => e.includes('streetSpanM')));
});

test('east/003-007 N: n-2505 teal picket, teal plank, brown double gate with the wicket west, brown plank east; n-2427 lattice, tall green fence, green gate with the wicket east', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const a = plot('tolstikhina-n-2505'), b = plot('tolstikhina-n-2427');
  // Gates keep their house-local x (lx: + = east, right in the street view).
  const order = run => [...run.gates].sort((p, q) => p.lx - q.lx).map(g => g.type);
  const ya = a.fences.find(f => f.role === 'yard');
  assert.ok(a.plan.kind === 'front' && ya.type === 'plank' && ya.color === '#86c2c0', 'pale teal plank yard line in front of the house');
  assert.deepEqual(order(ya), ['wicket', 'double'], 'wicket west of the brown gate');
  assert.ok(a.fences.some(f => f.role === 'extra' && f.type === 'picket') && a.fences.some(f => f.role === 'extra' && f.color === '#8b5e3c'), 'teal picket west, brown plank east');
  // One ~10 m log house under one long roof (east/003 N): the lower east part is not a separate annex box.
  const ha = resolveHouse(a.passport);
  assert.ok(!a.passport.house.annex && ha.w >= 10 && a.passport.house.windows.streetSpanM[1] <= .5, 'one long house, windows in its west part');
  const yb = b.fences.find(f => f.role === 'yard');
  assert.ok(b.plan.kind === 'front' && yb.height >= 1.8 && b.fences.some(f => f.role === 'extra' && f.type === 'lattice'), 'lattice garden then a tall green fence');
  assert.deepEqual(order(yb), ['double', 'wicket'], 'wicket east of the green gate');
  const raw = doc.houses.find(h => h.id === 'tolstikhina-n-2427');
  const bad = { ...raw, fence: { ...raw.fence, gate: { ...raw.fence.gate, wicket: false } } };
  assert.ok(validatePassports({ ...doc, houses: [bad] }).some(e => e.includes('wicketSide')));
});

test('east/004-006 S: s-2520 behind a pale plank fence with a teal picket east, s-2501 teal fence with the wicket east of the gate, s-2462 hidden behind its slab fence; railing from past the east edge of east/004', async () => {
  const plot = id => main.plots.find(p => p.id === id);
  const a = plot('tolstikhina-s-2520'), b = plot('tolstikhina-s-2501'), d = plot('tolstikhina-s-2462');
  const ya = a.fences.find(f => f.role === 'yard');
  assert.ok(a.plan.kind === 'front' && a.garden >= 2.5 && ya.type === 'plank' && a.fences.some(f => f.role === 'extra' && f.type === 'picket'), 'plank fence in front of the house, teal picket east');
  const sa = resolveHouse(a.passport);
  assert.ok(sa.windows.street === 3 && sa.windows.shutters.closed && sa.w > 7, 'three windows with closed shutters on a 7 m+ front');
  const yb = b.fences.find(f => f.role === 'yard');
  const order = [...yb.gates].sort((p, q) => p.lx - q.lx).map(g => g.type);
  assert.deepEqual(order, ['wicket', 'double'], 'wicket east (left) of the gate');
  assert.ok(yb.gates.find(g => g.type === 'wicket').lx < -1.5, 'wicket in front of the east corner');
  assert.ok(d.passport.fence.hidesFacade && d.garden >= 2, 'slab fence in front of the house');
  // The railing starts east of east/004 but the sections further west keep their pattern.
  const { sidewalkRuns } = await import('../src/village/street.js');
  const { MAIN_STREET_WIDTH } = await import('../src/village/plan.js');
  const { toLocal } = await import('../src/geo.js');
  const anchorLL = doc.railPatternAnchor, anchor = toLocal(anchorLL[1], anchorLL[0], meta);
  const ends = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
  const opts = { roadHalf: MAIN_STREET_WIDTH / 2 };
  const ext = sidewalkRuns(lines, ends, { ...opts, anchor }).railings;
  const old = sidewalkRuns(lines, [anchor, ends[1]], opts).railings;
  const key = r => r.pts.at(-1).map(v => v.toFixed(2)).join(',');
  assert.deepEqual(ext.slice(1).map(key), old.slice(1).map(key), 'same sections past the first');
  const cam = toLocal(107.1210745, 51.7536541, meta);
  assert.ok(Math.hypot(ext[0].pts[0][0] - cam[0], ext[0].pts[0][1] - cam[1]) > 15, 'railing runs on east of the east/004 camera');
});

test('east/001 N: across the junction one long street fence, dark brown, then tall pale planks, then a mint section; sand heap and slabs on the verge', () => {
  const a = main.plots.find(p => p.id === 'tolstikhina-n-2545');
  const runs = a.fences.filter(f => f.role === 'yard' || f.role === 'extra');
  const len = f => Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
  const pale = runs.find(f => f.role === 'yard'), mint = runs.find(f => f.color === '#9fb486'), dark = runs.find(f => f.color === '#5e3d25');
  assert.ok(pale && len(pale) > 23 && pale.height >= 2.1, 'tall pale plank fence over 23 m');
  assert.ok(mint && dark && len(mint) < 4 && len(dark) > 6, 'mint section east, dark brown run west');
  // Line-end plots take their own plotExtentM: the mint section closes up to the pale run.
  const gap = Math.min(...[mint.a, mint.b].flatMap(p => [pale.a, pale.b].map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))));
  assert.ok(gap < .3, `mint section joins the pale run (${gap.toFixed(2)} m)`);
  assert.ok(a.verge.some(v => v.kind === 'heap' && v.color === '#8b5b29') && a.verge.filter(v => v.kind === 'slab').length === 4, 'sand heap and slabs');
  assert.ok(a.passport.trees.length === 3);
});

test('east/017 N: teal house n-2219 with a diamond gate, small log house n-2234 gable to the street behind a picket garden and a big tree, then only the teal plank fence of n-2244 up to n-2267', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const t = plot('tolstikhina-n-2219'), a = plot('tolstikhina-n-2234'), b = plot('tolstikhina-n-2244');
  const yt = t.fences.find(f => f.role === 'yard');
  assert.ok(t.plan.kind === 'front' && yt.type === 'plank' && yt.gates.some(g => g.pattern === 'diamond'), 'teal plank fence with the diamond gate in front of the teal house');
  assert.ok(t.passport.house.annex.glazed && t.passport.house.annex.side === 'right', 'glazed veranda on the east end');
  assert.equal(a.passport.house.roof.ridge, 'perpendicular');
  assert.ok(a.plan.kind === 'palisade' && a.garden >= 5, 'picket garden well in front of the log house');
  const ya = a.fences.find(f => f.role === 'yard');
  assert.ok(ya.type === 'plank' && ya.color === '#1d5a58' && ya.gates.length === 1 && ya.gates[0].lx > 0, 'teal plank yard line, board gate east of the house');
  assert.ok(a.fences.some(f => f.role === 'front' && f.type === 'plank' && f.color === '#1d5a58'), 'teal plank west of the house on the facade line');
  assert.ok(a.passport.trees.some(tr => tr.kind === 'leafy' && tr.scale >= 2.4 && tr.offsetM[0] > 0), 'big leafy tree over the east half of the house');
  // The long building behind the teal plank fence is the west side of n-2267 (east/015): no second house.
  const yb = b.fences.find(f => f.role === 'yard');
  assert.ok(!b.house && yb.type === 'plank' && yb.color === '#2d5a50' && yb.height >= 1.8, 'n-2244 owns only the tall teal plank fence');
  assert.equal(overlappingHouses(passports, meta).filter(pair => pair.some(id => /n-22(19|27|34|67)$/.test(id))).length, 0);
});

test('east/015 N: n-2267 is one long teal log house gable to the street; low green mesh in front, green pillars, wicket and a wide white-framed double gate east of it, the stripe fence on to the red gate of house 45', () => {
  const plot = id => main.plots.find(p => p.id === id);
  const t = plot('tolstikhina-n-2267'), h = plot('tolstikhina-45');
  const spec = t.passport.house;
  assert.ok(spec.roof.ridge === 'perpendicular' && spec.depthM >= 15 && spec.widthM < 8.5, 'long house, gable to the street');
  assert.ok(spec.annex.glazed && spec.annex.side === 'right', 'glazed veranda on the east side');
  const yard = t.fences.find(f => f.role === 'yard'), mesh = t.fences.find(f => f.role === 'extra');
  assert.ok(yard.type === 'stripe' && mesh.type === 'mesh' && mesh.capColor && mesh.height <= 1.2, 'stripe yard line, low green-framed mesh in front of the house');
  const [wk, dbl] = yard.gates;
  assert.ok(wk.type === 'wicket' && dbl.type === 'double' && dbl.width > 4 && dbl.pattern === 'frame' && wk.lx < dbl.lx, 'wicket west of a wide framed double gate');
  assert.ok(wk.lx > spec.widthM / 2 + 3, 'gate east of the house corner, in front of its side wall');
  assert.ok(yard.pillars, 'pillars at the gate');
  // The stripe fence runs on to the red gate of 45 (no red profiled piece west of that gate).
  const red = h.fences.find(f => f.role === 'yard');
  const g = red.gates.find(q => q.type === 'swing');
  assert.ok(red.t1 - (g.t + g.width / 2) < .5, 'red yard run ends at its gate');
  const end = Math.min(...[red.a, red.b].flatMap(p => [yard.a, yard.b].map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))));
  assert.ok(end < 2.5, `stripe meets the red gate run (${end.toFixed(2)} m)`);
});

test('east/009 N: green profiled fence of n-2382 and the weathered picket of n-2394 on one line ~15-16 m out, the picket running to the west wall of n-2401 behind its facade; low picket garden in front of n-2401', async () => {
  const { toLocal } = await import('../src/geo.js');
  const plot = id => main.plots.find(p => p.id === id);
  const g = plot('tolstikhina-n-2382'), e = plot('tolstikhina-n-2394'), h = plot('tolstikhina-n-2401');
  const [cx, cz] = toLocal(107.119565, 51.7541544, meta), y = -26.7 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const green = g.fences.find(f => f.role === 'yard' && f.type === 'profiled'), pick = e.fences.find(f => f.role === 'yard' && f.type === 'picket');
  assert.ok(D(green.a) > 15 && D(green.a) < 18, `green fence ${D(green.a).toFixed(1)} m out`);
  assert.ok(D(pick.a) > 13.5 && D(pick.a) < 17 && Math.abs(D(pick.a) - D(green.a)) < 2, 'picket on the green fence line');
  const ends = f => [L(f.a), L(f.b)].sort((p, q) => p - q);
  assert.ok(Math.abs(ends(green)[1] - ends(pick)[0]) < 1, 'green fence meets the picket');
  const west = L(h.frame.world(-h.passport.house.widthM / 2, h.zFacade));
  assert.ok(Math.abs(ends(pick)[1] - west) < .5, 'picket ends at the west wall of n-2401');
  assert.ok(D(h.frame.world(0, h.zFacade)) < D(pick.a) - 1.5, 'house front in front of the picket line');
  assert.ok(h.plan.kind === 'palisade' && h.garden === 2, 'low picket garden ~2 m deep');
  assert.ok(g.passport.trees.some(t => t.kind === 'leafy' && t.scale >= 3) && e.verge.some(v => v.kind === 'slab' && v.l >= 5), 'big leafy tree behind the green fence, long slab on the verge');
});

test('east/013 N: the pale blue plank house n-2336 stands ~27 m out behind the long white picket of n-2343, which starts at the end of the n-2314 teal fence; a tall birch in front of it', async () => {
  const { toLocal } = await import('../src/geo.js');
  const plot = id => main.plots.find(p => p.id === id);
  const n = plot('tolstikhina-n-2336'), b = plot('tolstikhina-n-2343'), t = plot('tolstikhina-n-2314');
  const [cx, cz] = toLocal(107.1185433, 51.7544769, meta), y = -26.7 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const w = n.passport.house.widthM / 2, front = [n.frame.world(-w, n.zFacade), n.frame.world(w, n.zFacade)];
  assert.ok(D(front[0]) > 25 && D(front[0]) < 29, `n-2336 facade ${D(front[0]).toFixed(1)} m out`);
  const sx = p => .5 + .5 * L(p) / D(p);
  assert.ok(sx(front[0]) > .76 && sx(front[0]) < .84 && sx(front[1]) < 1, 'n-2336 in the right part of the frame');
  assert.ok(!n.fences.some(f => ['front', 'yard', 'return'].includes(f.role)) && n.passport.house.roof.shape === 'hip' && n.passport.house.annex?.side === 'left', 'no street fence of its own, hip roof, west annex');
  const pick = b.fences.find(f => f.type === 'picket' && f.role === 'front' && Math.abs(D(f.a) - D(f.b)) < .1);
  const ends = [L(pick.a), L(pick.b)].sort((p, q) => p - q);
  assert.ok(D(pick.a) > 11 && D(pick.a) < 14 && ends[0] < 8.5 && ends[1] - ends[0] > 20, `white picket ${D(pick.a).toFixed(1)} m out from L ${ends[0].toFixed(1)}`);
  const teal = t.fences.filter(f => f.color === t.passport.fence.yardColor).map(f => Math.max(L(f.a), L(f.b)));
  assert.ok(Math.abs(Math.max(...teal) - 9.3) < 1, 'teal fence of n-2314 ends where the picket begins on screen');
  const birch = b.yard.find(r => r.kind === 'birch');
  assert.ok(birch && sx([birch.x, birch.z]) > .9 && D([birch.x, birch.z]) < D(front[0]) - 5, 'birch in front of the east part of n-2336');
});

test('east/010 S: the blue spruce stands behind the green-capped mesh of s-2388, which turns back at a pale shed (screen ~0.88); a rowan and a big leafy tree stand in front of the facade', async () => {
  const { toLocal } = await import('../src/geo.js');
  const h = main.plots.find(p => p.id === 'tolstikhina-s-2388');
  const [cx, cz] = toLocal(107.119565, 51.7541544, meta), y = 153.3 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const sx = p => .5 + .5 * L(p) / D(p);
  const mesh = h.fences.find(f => f.type === 'mesh' && f.role === 'front');
  const right = sx(mesh.a) > sx(mesh.b) ? mesh.a : mesh.b;
  assert.ok(sx(right) > .84 && sx(right) < .92, `mesh ends at screen ${sx(right).toFixed(2)}`);
  const spruce = h.yard.find(r => r.kind === 'spruce');
  assert.ok(D([spruce.x, spruce.z]) > D(mesh.a) + 2, 'spruce behind the mesh');
  const shed = h.outbuildings.find(o => o.kind === 'shed'), sp = [shed.x, shed.z];
  assert.ok(sx(sp) > .86 && sx(sp) < .96 && D(sp) - D(mesh.a) > .5 && D(sp) - D(mesh.a) < 3.5, `shed at screen ${sx(sp).toFixed(2)}, ${(D(sp) - D(mesh.a)).toFixed(1)} m behind the mesh`);
  const facade = D(h.frame.world(0, h.zFacade));
  const crowns = h.yard.filter(r => r.kind === 'appleTree' && D([r.x, r.z]) < facade - 1);
  assert.ok(crowns.some(r => sx([r.x, r.z]) < .66) && crowns.some(r => sx([r.x, r.z]) > .74), 'rowan in front of the windows and the big tree right of it');
});

test('east/021 N: n-2151 is one long red-brown house behind the mesh and the blue fence (screen ~0.09-0.42), big tree with a raised crown in front of its west half; n-2162 barn is long and low, eaves to the street', async () => {
  const { toLocal } = await import('../src/geo.js');
  const plot = id => main.plots.find(p => p.id === id);
  const h = plot('tolstikhina-n-2151'), b = plot('tolstikhina-n-2162');
  const [cx, cz] = toLocal(107.1165054, 51.7550952, meta), y = -26.7 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const sx = p => .5 + .5 * L(p) / D(p);
  const w = h.passport.house.widthM / 2, west = h.frame.world(-w, h.zFacade), east = h.frame.world(w, h.zFacade);
  assert.ok(sx(west) > .05 && sx(west) < .13 && sx(east) > .4 && sx(east) < .46, `house on screen ${sx(west).toFixed(2)}-${sx(east).toFixed(2)}`);
  const blue = h.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  const bx = Math.min(sx(blue.a), sx(blue.b));
  assert.ok(bx > .25 && bx < .31, `blue profiled fence starts at ${bx.toFixed(2)}`);
  assert.ok(h.fences.some(f => f.type === 'mesh' && Math.max(sx(f.a), sx(f.b)) > .2), 'mesh in front of the west part');
  const tree = h.yard.find(r => r.kind === 'appleTree' && r.local.scale >= 3);
  assert.ok(tree && sx([tree.x, tree.z]) < .25, 'big tree in front of the west half');
  const barn = b.outbuildings[0];
  assert.ok(barn.local.w > barn.local.d && barn.heightM <= 2.5, 'barn long along the street and low');
});

test('west/003-004: s-1492 hip slate roof behind continuous emerald profiled fence meeting s-1531; s-1480 dark log house behind turquoise-framed mesh garden, leafy trees and horizontal log-slab fence closing the gap to s-1440; n-1488 beige siding hip roof with red arched canopy, chevron wood gate and flush continuous plank fence to n-1469', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const s31 = plot('s-1531'), s92 = plot('s-1492'), s80 = plot('s-1480'), s40 = plot('s-1440');
  const n88 = plot('n-1488'), n69 = plot('n-1469');
  assert.equal(s92.passport.house.roof.shape, 'hip');
  assert.equal(s92.passport.fence.type, 'profiled');
  assert.equal(s92.passport.fence.hidesFacade, true);
  assert.ok(s92.fences.some(f => f.role === 'yard' && f.type === 'profiled' && f.gates.some(g => g.type === 'double' && g.material === 'metal')), 'green profiled fence with metal gate on s-1492');
  assert.ok(s80.house && s80.passport.house.wall.material === 'log', 'dark log house behind the trees at s-1480');
  assert.equal(s80.plan.kind, 'palisade');
  assert.ok(s80.fences.some(f => f.role === 'front' && f.type === 'mesh' && f.capColor), 'turquoise-framed mesh front garden on s-1480');
  assert.ok(s80.fences.some(f => f.role === 'extra' && f.type === 'plank' && f.pattern === 'horizontal'), 'horizontal log-slab fence west of s-1480');
  assert.ok(s80.fences.some(f => f.role === 'extra' && f.type === 'picket'), 'weathered wooden picket run meeting s-1440');
  assert.ok(s80.outbuildings.some(o => o.local.kind === 'barn' && o.blankFront), 'observed grey-roofed building on GBA 353 behind s-1480');
  // Both audited south-side fence gaps near west/004 (s-1531 -> s-1480 -> s-1440) are closed (< 1 m).
  const sRuns = [s31, s92, s80, s40].flatMap(p => p.fences.filter(f => f.role !== 'side' && f.role !== 'back' && f.role !== 'return')).map(f => {
    const a = chainage(f.a[0], f.a[1], lines).s, b = chainage(f.b[0], f.b[1], lines).s;
    return [Math.min(a, b), Math.max(a, b)];
  }).sort((x, y) => x[0] - y[0]);
  let maxEnd = sRuns[0][1];
  for (let i = 1; i < sRuns.length; i++) {
    assert.ok(sRuns[i][0] - maxEnd < 1, `south fence gap of ${(sRuns[i][0] - maxEnd).toFixed(2)} m between s-1531 and s-1440`);
    maxEnd = Math.max(maxEnd, sRuns[i][1]);
  }
  assert.equal(n88.passport.house.roof.shape, 'hip');
  assert.equal(n88.passport.house.canopies?.length, 1);
  assert.ok(n88.passport.house.canopies[0].frameColor && n88.passport.house.canopies[0].stepColor, 'red canopy with orange frame and red steps on n-1488');
  const n88Gates = n88.fences.flatMap(f => f.gates);
  assert.deepEqual(n88Gates.map(g => g.type), ['wicket', 'double']);
  assert.ok(n88Gates.every(g => g.material === 'wood'), 'chevron wooden plank gate and wicket on n-1488');
  assert.ok(n88.verge.some(v => v.kind === 'heap'), 'gravel heap on verge in front of n-1488 plank fence');
  assert.equal(n69.passport.fence.hidesFacade, true);
  assert.equal(n69.passport.house.windows.side, 0);
  // Optional canopy frameColor/stepColor validation.
  const badCanopy = structuredClone(n88.passport);
  badCanopy.house.canopies[0].frameColor = 'orange';
  badCanopy.house.canopies[0].stepColor = 'red';
  const ce = validatePassport(badCanopy).join('\n');
  assert.match(ce, /canopy\.frameColor/);
  assert.match(ce, /canopy\.stepColor/);
});

test('west/009-010: teal fence of n-1351 runs on to the pink annex of the plank shop n-1361 with its red dish; s-1349 teal palisade with white X braces; s-1363 grey plank gate and wicket', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n51 = plot('n-1351'), n61 = plot('n-1361'), s49 = plot('s-1349'), s63 = plot('s-1363');
  assert.ok(n51.fences.find(f => f.role === 'yard' && f.type === 'profiled').t1 > 15, 'long teal profiled fence');
  const spec = resolveHouse(n61.passport);
  assert.ok(spec.dish && spec.annex?.side === 'left' && !spec.annex.glazed && spec.wall.material === 'planks', 'plank shop with a plastered annex west and a dish');
  assert.ok(n61.plan.kind === 'palisade' && n61.fences.some(f => f.type === 'picket' && f.role === 'front'), 'carved picket garden in front');
  assert.ok(s49.fences.filter(f => f.role === 'front' && f.type === 'picket').every(f => f.braces), 'X braces on the teal palisade');
  assert.ok(Math.abs(s49.garden - 3.7) < .01, 'garden ~3.7 m deep');
  const gates = s63.fences.flatMap(f => f.gates);
  assert.deepEqual(gates.map(g => g.type), ['double', 'wicket']);
  assert.ok(gates.every(g => g.material === 'wood'), 'weathered plank gates');
});

test('west/011-012: n-1306 gable-to-street log house with rusty corrugated roof, east veranda, mint picket and wooden wicket + double gate; n-1322 on GBA 439 with turquoise roof, lace trim, west garage, pointed white picket, warm plank fence and continuous plank link to n-1351; blue fence of s-1325 runs to s-1309', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n06 = plot('n-1306'), n22 = plot('n-1322'), n51 = plot('n-1351'), s25 = plot('s-1325'), s09 = plot('s-1309');
  assert.equal(n06.passport.house.roof.ridge, 'perpendicular');
  assert.equal(n06.passport.house.roof.material, 'rusty-corrugated');
  assert.ok(n06.passport.house.annex?.glazed && n06.passport.house.annex.side === 'right', 'glazed east veranda on n-1306');
  assert.ok(n06.fences.some(f => f.role === 'extra' && f.type === 'picket'), 'mint picket garden in front of n-1306');
  const y06 = n06.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.ok(y06 && y06.height >= 1.9, 'tall dark plank yard line on n-1306');
  assert.deepEqual(y06.gates.map(g => [g.type, g.material]), [['wicket', 'wood'], ['double', 'wood']], 'wooden wicket and double gate on n-1306');
  const plank = n22.fences.find(f => f.role === 'extra' && f.type === 'plank');
  assert.ok(plank && plank.height >= 1.8, 'tall warm plank run west of n-1322');
  assert.ok(n22.fences.some(f => f.role === 'front' && f.type === 'picket' && f.picketTop === 'pointed'), 'pointed white picket garden in front of n-1322 gable');
  assert.ok(n22.passport.house.depthM >= 12 && n22.passport.house.roof.ridge === 'perpendicular', 'long house gable to the street');
  assert.equal(n22.passport.house.windows.nalichnik?.style, 'lace');
  assert.ok(n22.outbuildings.some(o => o.kind === 'garage' && o.local.x < -3), 'attached shed-roofed garage west of n-1322');
  // Audited ~8 m gap between n-1351 and n-1322 near west/009 is closed continuously (< 1 m).
  const nRuns = [n51, n22, n06].flatMap(p => p.fences.filter(f => f.role !== 'side' && f.role !== 'back' && f.role !== 'return' && f.type !== 'none')).map(f => {
    const a = chainage(f.a[0], f.a[1], lines).s, b = chainage(f.b[0], f.b[1], lines).s;
    return [Math.min(a, b), Math.max(a, b)];
  }).sort((x, y) => x[0] - y[0]);
  let maxEnd = nRuns[0][1];
  for (let i = 1; i < nRuns.length; i++) {
    assert.ok(nRuns[i][0] - maxEnd < 1, `north fence gap of ${(nRuns[i][0] - maxEnd).toFixed(2)} m between n-1351 and n-1306`);
    maxEnd = Math.max(maxEnd, nRuns[i][1]);
  }
  assert.equal(s25.plan.kind, 'front');
  const blue = s25.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(blue && blue.height >= 1.8, 'tall blue profiled fence across the plot');
  assert.deepEqual(blue.gates.map(g => g.type), ['double', 'wicket']);
  assert.ok(Math.abs(s09.s0 + s09.passport.house.widthM / 2 + .3) < .01, 's-1309 plot starts at its east corner');
});

test('west/013-014: tall dark plank fence of n-1258 with a teal wicket and double gate runs on into n-1277 (overrunM); s-1278 red gate and garage on its fence line, s-1264 blue-roofed house far back behind a long plank fence', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n58 = plot('n-1258'), n77 = plot('n-1277'), s78 = plot('s-1278'), s64 = plot('s-1264');
  const yard = n58.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.ok(yard && yard.height >= 2 && n58.passport.fence.hidesFacade, 'tall plank fence across the plot');
  assert.deepEqual(yard.gates.map(g => g.type), ['wicket', 'double']);
  const len = Math.hypot(yard.b[0] - yard.a[0], yard.b[1] - yard.a[1]);
  assert.ok(Math.abs(len - (n58.s1 - n58.s0 + n58.passport.fence.overrunM)) < .05, 'the fence runs on past the plot edge');
  assert.ok(n77.fences.some(f => f.role === 'yard' && f.type === 'plank' && f.height >= 2), 'n-1277 behind the same fence');
  assert.equal(s78.plan.kind, 'front');
  assert.ok(s78.outbuildings.some(o => o.local.kind === 'garage' && Math.abs(o.local.z + o.local.d / 2 - s78.zFront) < .3), 'garage door on the fence line');
  assert.ok(s64.zFront - s64.zFacade >= 8 && s64.fences.some(f => f.role === 'extra' && f.type === 'plank'), 'house far behind the plank fence with the red-brown section');
});

test('west/015-016: n-1227 lattice garden stands out in front of its teal boards and turns back at the wicket (keepLine, returnEnd), brown wood wicket and gate; s-1237 tall green yard line (yardHeightM) with gate and wicket, s-1220 behind it with a diamond picket garden', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n27 = plot('n-1227'), s37 = plot('s-1237'), s20 = plot('s-1220');
  const lat = n27.fences.find(f => f.role === 'extra' && f.type === 'lattice');
  const back = n27.fences.find(f => f.role === 'return' && f.type === 'lattice');
  const boards = n27.fences.find(f => f.role === 'extra' && f.type === 'picket');
  assert.ok(lat && back && boards, 'lattice run, its return and the boards behind it');
  const len = f => Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
  assert.ok(Math.abs(len(back) - n27.passport.fence.extra[1].offsetM) < .05, 'return runs back to the street line');
  const yard = n27.fences.find(f => f.role === 'yard' && f.type === 'stripe');
  assert.deepEqual(yard.gates.map(g => [g.type, g.material]), [['wicket', 'wood'], ['double', 'wood']]);
  assert.ok(yard.height >= 1.8, 'tall faded teal boards');
  const green = s37.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.ok(green && Math.abs(green.height - 2.2) < .01, 'tall green plank yard line');
  assert.deepEqual(green.gates.map(g => g.type), ['double', 'wicket']);
  assert.ok(s37.fences.some(f => f.role === 'front' && f.type === 'picket' && f.height <= 1.1), 'low white picket garden');
  assert.equal(s20.passport.house.wall.material, 'log');
  assert.ok(s20.fences.some(f => f.type === 'picket' && f.diamonds), 'diamond picket garden');
  assert.ok(s20.yard.some(t => t.local.kind === 'spruce'), 'spruce in the garden');
});

test('west/017-018: n-1182 teal picket garden in front of a tall teal profiled fence with a metal double gate; s-1192 tall green fence on the street line stops at the whitewashed garage, s-1173 green fence with a chevron wicket and gate', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n82 = plot('n-1182'), s92 = plot('s-1192'), s73 = plot('s-1173');
  const prof = n82.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(prof && prof.height >= 1.9, 'tall teal profiled fence');
  assert.deepEqual(prof.gates.map(g => [g.type, g.material]), [['double', 'metal'], ['wicket', 'metal']]);
  assert.ok(n82.fences.some(f => f.role === 'extra' && f.type === 'picket') && n82.fences.some(f => f.role === 'return' && f.type === 'picket'), 'picket garden standing out in front, turning back');
  assert.ok(n82.yard.filter(t => t.local.kind === 'appleTree').length >= 2, 'big leafy tree mass');
  assert.equal(s92.plan.kind, 'front');
  const green = s92.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.ok(green && green.height >= 2 && s92.passport.fence.hidesFacade, 'tall green fence in front of the house');
  const garage = s92.outbuildings.find(o => o.local.kind === 'garage');
  assert.ok(garage && garage.material === 'siding' && Math.abs(garage.local.z + garage.local.d / 2 - s92.zFront) < .3, 'whitewashed garage front on the fence line');
  const lx = p => { const dx = p[0] - s92.frame.x, dz = p[1] - s92.frame.z, a = s92.frame.yaw * Math.PI / 180; return dx * Math.cos(a) - dz * Math.sin(a); };
  assert.ok(Math.max(lx(green.a), lx(green.b)) <= garage.local.x - garage.local.w / 2 + .3, 'the green fence stops at the garage');
  const y73 = s73.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.deepEqual(y73.gates.map(g => [g.type, g.material]), [['wicket', 'wood'], ['double', 'wood']]);
  assert.equal(s73.passport.fence.gate.pattern, 'chevron');
});

test('west/019: dark log house n-1130 west of the open dirt side lane, yellow gable house n-1121 east behind a metal-rail kerb, big corner tree, salmon gate, light-blue shed and plank continuation to n-1182', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n30 = plot('n-1130'), n21 = plot('n-1121');
  assert.ok(n30 && n30.passport.side === 'N' && n30.passport.footprintIndex === 420, 'dark log house on north-west corner of the side lane');
  assert.equal(n30.passport.house.wall.material, 'log');
  assert.equal(n30.passport.house.roof.ridge, 'perpendicular');
  assert.equal(n30.passport.house.windows.street, 3);
  assert.equal(n30.passport.house.windows.shutters.panels, 'plain');
  assert.ok(n30.fences.some(f => f.role === 'yard' && f.type === 'plank'), 'plank fence up the left side of the lane');
  assert.ok(n30.outbuildings.some(o => o.local.kind === 'barn'), 'observed log barn behind the lane fence');
  assert.ok(n21 && n21.passport.footprintIndex === 421, 'yellow house owns GBA 421 east of the side lane');
  assert.ok(n21.passport.lon > n30.passport.lon, 'n-1121 stands east of n-1130 across the lane');
  assert.equal(n21.passport.sideLane?.side, 'left', 'open dirt side lane between n-1130 and n-1121');
  assert.ok(!main.plots.some(p => p.id === 'tolstikhina-n-1121-gap'), 'no filler fence across the open side lane');
  assert.equal(n21.passport.house.roof.frieze, true, 'carved white bargeboards on the yellow gable');
  assert.ok(n21.fences.some(f => f.role === 'front' && f.type === 'metal-rail'), 'foreground dark metal railing');
  const salmon = n21.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(salmon && salmon.gates.some(g => g.type === 'double' && g.material === 'metal'), 'salmon profiled yard fence with framed metal double gate');
  assert.ok(n21.fences.some(f => f.role === 'extra' && f.type === 'plank'), 'wooden plank continuation closing the east gap to n-1182');
  assert.ok(n21.outbuildings.some(o => o.local.kind === 'shed' && o.blankFront), 'light blue vertical-board shed behind the salmon fence');
  assert.ok(n21.yard.some(t => t.local.kind === 'spruce') && n21.yard.filter(t => t.local.kind === 'appleTree').length >= 2, 'spruce and corner leafy tree');
});

test('west/020-021: n-1100 long plank fence with an apple behind, n-1121 east of it; south side across the junction in ref order (red-brown log houses, teal gate, blue chevron palisade under a big tree, long teal fence)', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n00 = plot('n-1100'), n21 = plot('n-1121');
  const f00 = n00.fences.find(f => f.type === 'plank');
  assert.ok(f00 && Math.hypot(f00.b[0] - f00.a[0], f00.b[1] - f00.a[1]) >= 20, 'long field fence');
  assert.ok(n00.yard.some(t => t.local.kind === 'appleTree'), 'apple behind the fence');
  assert.ok(n21.passport.lon > n00.passport.lon + 0.00025, 'n-1121 stands east of the field fence');
  const ids = ['s-1111', 's-1100', 's-1077', 's-1061'];
  const lons = ids.map(id => plot(id).passport.lon);
  assert.deepEqual([...lons].sort((a, b) => b - a), lons, 'east to west as in the ref');
  assert.equal(plot('s-1111').passport.fence.color, plot('s-1100').passport.fence.color, 'red-brown fences on the two log houses');
  const d = plot('s-1077');
  assert.equal(d.fences.find(f => f.role === 'front').type, 'lattice');
  assert.deepEqual(d.fences.find(f => f.role === 'yard').gates.map(g => [g.type, g.material]), [['double', 'wood']]);
  assert.ok(d.yard.filter(t => t.local.kind === 'appleTree').length >= 2, 'big tree over the house');
  const f61 = plot('s-1061').fences.find(f => f.type === 'plank' && f.height >= 2);
  assert.ok(f61 && f61.gates.length === 1, 'long teal fence with its gate');
});

test('west/022-023: n-0995 gable to the street close behind a tall slab fence with the gate east; south: gable-ended s-1001 and s-0985 either side of a set-back brown gate bay', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n = plot('n-0995');
  assert.equal(n.passport.house.roof.ridge, 'perpendicular');
  assert.ok(n.passport.fence.hidesFacade && n.garden >= 1.5, 'slab fence in front of the house');
  const yard = n.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => g.type), ['wicket', 'double'], 'wicket then double gate east of the house');
  const [e, g, w] = ['s-1001', 's-0993', 's-0985'].map(plot);
  assert.ok(e.passport.lon > g.passport.lon && g.passport.lon > w.passport.lon, 'east to west as in the ref');
  for (const p of [e, w]) assert.equal(p.passport.house.roof.ridge, 'perpendicular');
  assert.deepEqual(g.fences.find(f => f.role === 'yard').gates.map(x => x.type), ['double', 'wicket']);
  const bay = e.fences.find(f => f.role === 'side' && f.color === e.passport.fence.sideFence.color);
  assert.ok(bay && bay.height === 2, 'pale side fence along the bay');
  // The bay side fence starts at the street fence line (not behind the facade).
  const front = e.fences.find(f => f.role === 'yard');
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  assert.ok(Math.min(dist(bay.a, front.a), dist(bay.a, front.b)) < .3, 'bay fence meets the street fence');
  const s = JSON.parse(JSON.stringify(doc.houses.find(h => h.id === 'tolstikhina-s-1001')));
  s.fence.sideFence.side = 'back';
  assert.ok(validatePassport(s).some(m => /sideFence/.test(m)));
});

test('west/024-025: red gate set back in a bay between the n-0969 two-colour picket garden and the n-0956 blue picket garden; south: one long blue profiled fence', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const [a, b] = ['n-0969', 'n-0956'].map(plot);
  assert.ok(a.passport.lon > b.passport.lon, 'n-0969 east of n-0956');
  assert.equal(a.passport.house.roof.ridge, 'perpendicular', 'mint log house gable to the street');
  assert.equal(a.plan.kind, 'palisade');
  assert.equal(a.passport.fence.color2, '#d0662c', 'yellow and orange pickets');
  // Both gardens turn back at the bay side; the gate sits on the facade line, not on the street line.
  const yard = a.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => g.type), ['double', 'wicket'], 'mint planks, double gate, then the wicket west of it');
  assert.ok(a.garden >= 4, 'gate bay is about 5 m deep');
  assert.ok(b.garden >= 6 && b.passport.fence.gate === null, 'n-0956 blue picket garden, no own gate');
  assert.ok(b.fences.some(f => f.role === 'return'), 'blue picket turns back along the bay');
  const s = plot('s-0962');
  assert.ok(s.passport.fence.lengthM >= 20 && s.passport.fence.type === 'profiled', 'long blue profiled fence');
});

test('west/026-027: both north houses gable to the street with a wooden gate between them; south yard line with a slab gate east of s-0894', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const [log, white] = ['n-0893', 'n-0907'].map(plot);
  assert.ok(white.passport.lon > log.passport.lon, 'white siding house east of the log house');
  for (const p of [log, white]) assert.equal(p.passport.house.roof.ridge, 'perpendicular', `${p.id} gable to the street`);
  assert.equal(log.passport.house.roof.gableFinish, 'log');
  const yard = log.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => [g.type, g.material]), [['double', 'wood'], ['wicket', 'wood']], 'plank double gate, wicket east of it');
  assert.ok(log.fences.some(f => f.role === 'return') && white.fences.some(f => f.role === 'return'), 'both gardens turn back');
  assert.equal(white.passport.house.wall.material, 'siding');
  const s = plot('s-0894');
  const sy = s.fences.find(f => f.role === 'yard');
  assert.deepEqual(sy.gates.map(g => g.type), ['wicket', 'double'], 'pale planks, wicket, then the slab gate');
  assert.ok(s.fences.filter(f => f.role === 'extra').length === 2, 'dark plank fences on both ends');
});

test('fence.extra.returnEnd needs offsetM; fence.yardHeightM is range checked', () => {
  const base = JSON.parse(JSON.stringify(doc.houses.find(h => h.id === 'tolstikhina-n-1227')));
  base.fence.extra[1].offsetM = 0;
  assert.ok(validatePassport(base).some(e => /returnEnd/.test(e)));
  const s = JSON.parse(JSON.stringify(doc.houses.find(h => h.id === 'tolstikhina-s-1237')));
  s.fence.yardHeightM = 9;
  assert.ok(validatePassport(s).some(e => /yardHeightM/.test(e)));
});

test('west/028-029: n-0867 gable to the street with a plank annex west, picket and pale blue boards on one street line; s-0868 gable house behind a tall blue fence with gate and wicket, s-0856 lattice garden in a white frame', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n = plot('n-0867');
  assert.equal(n.passport.house.roof.ridge, 'perpendicular');
  assert.equal(n.passport.house.annex.side, 'left', 'annex on the west side');
  const front = n.fences.find(f => f.role === 'front' && f.type === 'picket'), blue = n.fences.find(f => f.role === 'extra');
  assert.ok(front && blue && blue.type === 'stripe', 'brown picket and pale blue boards');
  const [tall, lat] = ['s-0868', 's-0856'].map(plot);
  assert.ok(tall.passport.lon > lat.passport.lon, 's-0868 east of s-0856 (view left)');
  assert.equal(tall.passport.house.roof.ridge, 'perpendicular');
  assert.ok(tall.passport.fence.hidesFacade && tall.passport.fence.heightM >= 2);
  const ty = tall.fences.find(f => f.role === 'yard');
  assert.deepEqual(ty.gates.map(g => [g.type, g.material]), [['double', 'metal'], ['wicket', 'metal']], 'blue double gate, wicket west of it');
  const lf = lat.fences.find(f => f.type === 'lattice' && f.role === 'front');
  assert.ok(lf && lf.capColor && lf.postColor, 'lattice in a painted frame');
  assert.ok(lat.fences.some(f => f.role === 'extra' && f.type === 'profiled'), 'blue profiled fence set back west of the lattice');
});

test('west/030-031: n-0824 sheet-clad house with a plank garage flush on its west, dark slab fence west of it, rail garden, green fence east on the facade line; s-0828 garage flush with the house, s-0817 long low shed on the street line then a plank fence, barn behind', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n = plot('n-0824');
  assert.equal(n.passport.house.widthM, 6.9);
  const g = n.outbuildings.find(o => o.kind === 'garage');
  assert.ok(g && g.local.x < 0, 'garage on the west (view left)');
  assert.ok(Math.abs(g.local.x + g.local.w / 2 + n.passport.house.widthM / 2) < 1, 'garage against the west wall');
  assert.ok(g.local.z + g.local.d / 2 >= n.passport.house.depthM / 2, 'garage front flush with (or ahead of) the house front');
  const prof = n.fences.filter(f => f.type === 'profiled' && (f.role === 'yard' || f.role === 'front'));
  assert.equal(prof.length, 1, 'one green profiled run, east of the house only');
  assert.ok(n.fences.some(f => f.role === 'extra' && f.type === 'plank'), 'dark slab fence west of the garage');
  assert.ok(n.fences.some(f => f.role === 'front' && f.type === 'metal-rail'), 'rail garden');
  const s = plot('s-0828'), sg = s.outbuildings.find(o => o.kind === 'garage');
  assert.ok(sg && sg.local.z + sg.local.d / 2 >= s.passport.house.depthM / 2 - .5, 's-0828 garage flush with the house');
  const t = plot('s-0817'), shed = t.outbuildings.find(o => o.kind === 'shed'), barn = t.outbuildings.find(o => o.kind === 'barn');
  assert.ok(shed && barn && shed.local.w >= 9 && shed.local.z > barn.local.z, 'long shed in front, barn behind');
  assert.ok(doc.poleRefs.some(p => p.ref.startsWith('west/030 N')) && doc.poleRefs.some(p => p.ref.startsWith('west/031 S')), 'poles pinned from the refs');
});

test('west/032-033: n-0781 lattice garden deep in front of the house, tree on its west, horizontal blue-roofed annex, plank wicket and closed street fence gaps; n-0743 weathered plank fence, log lean-to shed on the street line, brown plank door, tall green double gate, lower capped green fence and second green wicket', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const h = plot('n-0781');
  assert.ok(h.garden >= 3, 'lattice garden deep in front of the house');
  assert.ok(h.passport.fence.capColor, 'white top cap rail on the mint lattice');
  assert.ok(h.passport.house.annex.horizontal && h.passport.house.annex.roofColor, 'horizontal plank annex with blue roof');
  assert.ok(h.fences.some(f => f.role === 'extra' && f.gates.some(g => g.type === 'wicket' && g.material === 'wood')), 'weathered wooden plank wicket east of the annex');
  assert.ok(h.passport.trees[0].offsetM[0] < -h.passport.house.widthM / 2, 'leafy tree west of the house');
  const n = plot('n-0743');
  const shed = n.outbuildings.find(o => o.kind === 'shed');
  assert.ok(shed && shed.material === 'log' && shed.blankFront && shed.upperColor && shed.pitchDeg >= 15 && shed.heightM < 1.3, 'low horizontal-log shed with dark vertical spandrel and steep lean-to');
  assert.ok(shed.local.z + shed.local.d / 2 >= -.1, 'shed front on the street line');
  const lx = ([x, z]) => (x - n.frame.x) * Math.cos(n.frame.angle) + (z - n.frame.z) * Math.sin(n.frame.angle);
  const mid = f => (lx(f.a) + lx(f.b)) / 2;
  const left = n.fences.find(f => f.role === 'extra' && mid(f) < shed.local.x);
  const right = n.fences.find(f => f.role === 'extra' && mid(f) > shed.local.x);
  assert.ok(left && left.type === 'plank' && left.color === '#4a3d30', 'weathered plank fence west of the shed');
  assert.ok(n.fences.some(f => f.role === 'extra' && f.type === 'poles' && mid(f) < mid(left)), 'field pole fence beyond the far-left plank fence');
  const yard = n.fences.find(f => f.role === 'yard');
  const wicket = yard.gates.find(g => g.type === 'wicket'), gate = yard.gates.find(g => g.type === 'double');
  assert.ok(wicket && gate && wicket.color !== gate.color && wicket.lx < gate.lx, 'brown door west of the green gate');
  assert.ok(right && right.height < yard.height && right.capColor && Math.min(lx(right.a), lx(right.b)) > gate.lx, 'lower framed green fence east of the gate');
  assert.ok(n.fences.some(f => f.role === 'extra' && f.gates.some(g => g.type === 'wicket' && g.material === 'wood')), 'second green wooden wicket east of the lower green fence');
  // Continuous street fence lines closed without filler jumps between n-0824, n-0781 and n-0743, and east of s-0828.
  assert.ok(!main.plots.some(p => p.id === 'tolstikhina-n-0824-gap' || p.id === 'tolstikhina-n-0781-gap'), 'no filler gaps between n-0824, n-0781 and n-0743');
  const s28 = plot('s-0828');
  assert.ok(s28.fences.some(f => f.role === 'yard' && f.type === 'plank'), 'plank fence east of s-0828 closing the gap to s-0856');
  // Validate new kit fields: standalone wicket gate, low lean-to outbuilding heightM, annex options.
  const badAnnex = structuredClone(h.passport); badAnnex.house.annex.roofColor = 'blue'; badAnnex.house.annex.heightM = 1; badAnnex.house.annex.horizontal = 'yes';
  const ae = validatePassport(badAnnex).join('\n');
  for (const k of ['annex.roofColor', 'annex.heightM', 'annex.horizontal']) assert.match(ae, new RegExp(k.replace('.', '\\.')));
});

test('east/033 N: n-1904 set back behind its fence line with a pale blue chevron wicket and double gate, horizontal planks either side; n-1914 pale blue picket in front of a narrow spruce, teal house behind', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const a = plot('n-1904'), b = plot('n-1914');
  assert.equal(a.plan.kind, 'front');
  assert.ok(a.garden >= 2, 'house ~2.3 m behind the fence line');
  const yard = a.fences.find(f => f.role === 'yard');
  const wicket = yard.gates.find(g => g.type === 'wicket'), gate = yard.gates.find(g => g.type === 'double');
  assert.ok(wicket && gate && gate.material === 'wood' && gate.pattern === 'chevron' && wicket.lx < gate.lx, 'wicket west of the chevron gate');
  // The gate stands east of the house front's middle (the ref shows it in front of the house's east end and the yard).
  assert.ok(gate.lx > 0, 'gate on the east side');
  const extra = a.fences.find(f => f.role === 'extra');
  assert.ok(yard.pattern === 'horizontal' && extra?.pattern === 'horizontal' && extra.color !== yard.color, 'dark and brown horizontal planks');
  const picket = b.fences.find(f => f.role === 'front' && f.type === 'picket');
  assert.ok(picket && picket.color !== '#c5cdd0' && b.garden >= 4.5, 'pale blue picket well in front of the house');
  const spruce = b.passport.trees.find(t => t.kind === 'spruce');
  assert.ok(spruce.crownWidth < 1 && spruce.offsetM[1] < 3, 'narrow spruce just behind the picket');
  assert.ok(validatePassport({ ...b.passport, trees: [{ kind: 'leafy', offsetM: [0, 1], scale: 1, crownWidth: .8 }] }).some(e => /crownWidth/.test(e)), 'crownWidth only for spruces');
});

test('east/042 S: s-1757 derelict hut with bare openings and a bare log gable behind a tall pale plank fence; s-1723 long back half behind a slab fence; pole pinned in front of the broken fence', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const hut = plot('s-1757'), b = plot('s-1723');
  const spec = resolveHouse(hut.passport);
  assert.ok(spec.windows.empty && spec.roof.bareGable && spec.roof.pitchDeg <= 32, 'bare openings, logs up into the gable, ~30 deg roof');
  assert.equal(resolveHouse(plot('s-1795').passport).windows.empty, false, 'glass by default');
  const front = hut.fences.find(f => f.role === 'yard' || f.role === 'front');
  assert.ok(front.height >= 1.7, 'fence up to the sills');
  assert.ok(resolveHouse(b.passport).d >= 14, 's-1723 runs far back (its east wall fills the right edge of east/042)');
  const slabColor = b.passport.fence.extra.find(x => x.side === 'left' && x.type === 'plank')?.color;
  const slab = b.fences.find(f => f.role === 'extra' && f.color === slabColor);
  assert.ok(slab && slab.height >= 1.8, 'slab fence in front of the barn');
  assert.ok(doc.poleRefs.some(p => /^east\/042 S/.test(p.ref)), 'pole pinned at east/042');
  assert.ok(validatePassport({ ...hut.passport, house: { ...hut.passport.house, windows: { ...hut.passport.house.windows, empty: 'yes' } } }).some(e => /windows.empty/.test(e)), 'empty is boolean');
  assert.ok(validatePassport({ ...hut.passport, house: { ...hut.passport.house, roof: { ...hut.passport.house.roof, bareGable: 1 } } }).some(e => /bareGable/.test(e)), 'bareGable is boolean');
});

test('east/022 S: open side street between the blue house s-2163 and the shop s-2144 (no filler fence across it, packed earth); s-2144 front where east/024 S shows it', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const blue = plot('s-2163'), shop = plot('s-2144');
  assert.ok(blue.passport.sideLane?.side === 'right' && blue.passport.sideLane.widthM >= 12, 'lane west of the blue house');
  assert.ok(blue.s1 - resolveHouse(blue.passport).w / 2 <= 2, 'blue plot stops just past its west wall');
  assert.ok(!main.plots.some(p => p.filler && p.id === `${blue.id}-gap`) && !main.plots.some(p => p.filler && p.id === `${shop.id}-gap`), 'no filler fence across the side street');
  const lane = sideLaneRect(blue);
  assert.ok(lane && lane.x1 - lane.x0 === blue.passport.sideLane.widthM && lane.zLine - lane.zBack === blue.passport.sideLane.depthM);
  assert.ok(validatePassport({ ...blue.passport, plotExtentM: undefined }).some(e => /sideLane needs plotExtentM/.test(e)), 'lane needs the plot extent on its side');
  assert.ok(validatePassport({ ...blue.passport, sideLane: { side: 'west', widthM: 10, depthM: 20 } }).some(e => /sideLane.side/.test(e)));
});

test('old leafy street trees (leafy scale > 3.5, west/017 N n-1182) are dense domes of normal-size crowns, not a scaled-up garden crown', () => {
  const old = main.plots.filter(p => p.passport?.trees?.some(t => t.kind === 'leafy' && t.scale > 3.5));
  assert.ok(old.length >= 1);
  for (const p of old) {
    p.passport.trees.forEach((t, k) => {
      if (!(t.kind === 'leafy' && t.scale > 3.5)) return;
      const crowns = p.yard.filter(y => y.id.startsWith(`${p.id}-tree${k}-`));
      assert.ok(crowns.length >= 12 && crowns.every(c => c.kind === 'appleTree'), `${p.id} old tree from many crowns`);
      assert.ok(crowns.some(c => c.local.lift > 0) && crowns.some(c => c.local.lift < 0), `${p.id} lifted top crowns and sunk skirts`);
      assert.ok(Math.max(...crowns.map(c => c.local.scale)) <= 3.5, `${p.id} no single crown blown up`);
    });
    assert.ok(validatePassport({ ...p.passport, trees: [{ kind: 'apple', offsetM: [0, 0], scale: 5 }] }).some(e => /tree.scale/.test(e)), 'only leafy goes past 3.5');
  }
});

test('west/017 N: n-1182 old leafy trees in the teal picket garden hang over the picket but keep the gate in view; teal metal double gate with the wicket west of it', () => {
  const p = main.plots.find(q => q.id === 'tolstikhina-n-1182');
  const yard = p.fences.find(f => f.role === 'yard');
  assert.deepEqual(yard.gates.map(g => g.type), ['double', 'wicket'], 'wicket west of the double gate');
  const gate = yard.gates[0];
  assert.ok(near(gate.width, 2.4, .01) && gate.material === 'metal');
  const crowns = p.yard.filter(y => /-tree0-/.test(y.id));
  const sunk = crowns.filter(c => c.local.lift < 0);
  assert.ok(sunk.length > 0, 'skirts');
  // Lowest leaves of the skirts over the gate at the passport skirtM (1.5 m), not the .6 m default.
  for (const c of sunk) assert.ok(near(c.local.lift + 1.75 * c.local.scale, 1.5, 1e-9));
  const pic = p.fences.find(f => f.role === 'extra' && f.type === 'picket');
  assert.ok(pic, 'teal picket garden in front');
  assert.ok(validatePassport({ ...p.passport, trees: [{ kind: 'leafy', offsetM: [0, 0], scale: 3, skirtM: 1 }] }).some(e => /skirtM/.test(e)), 'skirtM only for old leafy trees');
});

test('east/012-014: n-2314 leafy crowns over the teal picket garden, a low beige garage, concrete curb slabs on the verge; s-2317 and s-2361 rusty corrugated roofs, the railing runs on in front of the s-2317 diamond gate', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n14 = plot('n-2314'), s17 = plot('s-2317'), s61 = plot('s-2361');
  assert.ok(n14.passport.trees.filter(t => t.kind === 'leafy').length >= 2, 'leafy crowns');
  const slabs = n14.verge.filter(v => v.kind === 'slab');
  assert.ok(slabs.length >= 3, 'slab row on the verge');
  assert.ok(slabs.every(v => v.lz > n14.zFront + 1), 'slabs stand in front of the picket');
  const garage = n14.outbuildings.find(o => o.local.kind === 'garage');
  assert.ok(garage && garage.local.w >= 4.4 && n14.passport.outbuildings[0].heightM <= 1.8, 'low garage');
  assert.equal(s17.passport.house.roof.material, 'rusty-corrugated');
  assert.equal(s61.passport.house.roof.material, 'rusty-corrugated');
  const yard = s17.fences.find(f => f.gates.some(g => g.pattern === 'diamond'));
  assert.ok(yard.gates.find(g => g.pattern === 'diamond').railBreak === false, 'railing runs on in front of the diamond gate');
});

test('west/010 S: s-1363 is a weathered log house under rusty corrugated iron (notes and ref), not plank siding', () => {
  const p = main.plots.find(q => q.id === 'tolstikhina-s-1363');
  assert.equal(p.passport.house.wall.material, 'log');
  assert.equal(p.passport.house.roof.material, 'rusty-corrugated');
});

test('east/030 S: s-1979 tall blue profiled fence across the plot hides the house walls, the white fan picket garden with blue posts stands in front of it with both returns', () => {
  const p = main.plots.find(q => q.id === 'tolstikhina-s-1979');
  assert.equal(p.plan.kind, 'front');
  const blue = p.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(blue && blue.height >= 2 && p.passport.fence.hidesFacade, 'tall blue fence in front of the house');
  const loc = q => { const dx = q[0] - p.frame.x, dz = q[1] - p.frame.z, a = p.frame.yaw * Math.PI / 180; return [dx * Math.cos(a) - dz * Math.sin(a), dx * Math.sin(a) + dz * Math.cos(a)]; };
  const xs = [loc(blue.a)[0], loc(blue.b)[0]];
  assert.ok(Math.min(...xs) <= -p.passport.house.widthM / 2 && Math.max(...xs) >= p.passport.house.widthM / 2, 'runs across the whole house front');
  const fan = p.fences.filter(f => f.type === 'picket' && f.role === 'extra' && loc(f.a)[1] > loc(blue.a)[1] + 4);
  assert.equal(fan.length, 2, 'fan picket garden across the front');
  assert.equal(p.fences.filter(f => f.role === 'return' && f.type === 'picket').length, 2, 'both picket returns');
});

test('east/015-013 house 45 & neighbours: lace наличники, wide 3-bay upper window, skylight/inset dormers, round gate pillars, chevron-diamond gate', () => {
  const p45 = doc.houses.find(h => h.id === 'tolstikhina-45');
  const s45 = resolveHouse(p45), rg45 = roofGeometry(s45);
  assert.equal(s45.windows.nalichnik.style, 'lace');
  assert.equal(s45.windows.upper.panes, 3);
  assert.ok(s45.windows.upper.widthM > 2 && s45.chimneyColor);
  assert.ok(s45.roof.dormers.some(d => d.kind === 'skylight' && d.side === 'left'));
  assert.equal(s45.roof.dormers.filter(d => d.kind === 'inset' && d.side === 'right').length, 2);
  assert.ok(rg45.ridgeY > 6 && rg45.ridgeY < 7.2, `house 45 ridge ${rg45.ridgeY.toFixed(2)}`);
  const n2267 = main.plots.find(p => p.id === 'tolstikhina-n-2267');
  assert.equal(n2267.fences.find(f => f.role === 'yard').pillarStyle, 'round-gate');
  const n2314 = main.plots.find(p => p.id === 'tolstikhina-n-2314');
  assert.ok(n2314.fences.find(f => f.role === 'yard').gates.every(g => g.pattern === 'chevron-diamond'));
  // Schema rejects invalid values for the new kit options.
  const bad = structuredClone(p45);
  bad.house.roof.upperPitchDeg = 80;
  bad.house.roof.dormers[0].kind = 'turret';
  bad.house.windows.upper.panes = 9;
  bad.house.chimneyColor = 'red';
  bad.fence.pillarStyle = 'ionic';
  bad.house.chimneyAt = 1.5;
  const e = validatePassport(bad).join('\n');
  for (const k of ['upperPitchDeg', 'dormer.kind', 'upper.panes', 'chimneyColor', 'pillarStyle', 'chimneyAt']) assert.match(e, new RegExp(k.replace('.', '\\.')));
});

test('east/013-015 house 45 pass 2: east roof and both inset dormers reach across the garage in east/013, two shrubs by the right street window, continuous east fence to n-2314 garage', async () => {
  const { toLocal } = await import('../src/geo.js');
  const h45 = main.plots.find(p => p.id === 'tolstikhina-45');
  const n14 = main.plots.find(p => p.id === 'tolstikhina-n-2314');
  const s45 = resolveHouse(h45.passport);
  const [cx, cz] = toLocal(107.1185433, 51.7544769, meta), y = -26.7 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const sx = p => .5 + .5 * L(p) / D(p);
  const br = h45.frame.world(s45.w / 2, -s45.d / 2);
  assert.ok(sx(br) > .16 && sx(br) < .23, `house 45 back-east roof corner in east/013 at screen ${sx(br).toFixed(3)}`);
  const insets = s45.roof.dormers.filter(d => d.kind === 'inset' && d.side === 'right');
  const dXs = insets.map(dm => sx(h45.frame.world(s45.w / 2 - .5, (dm.at - .5) * s45.d))).sort((a, b) => a - b);
  assert.ok(dXs[0] > .04 && dXs[0] < .1 && dXs[1] > .13 && dXs[1] < .19, `inset dormers at ${dXs.map(v => v.toFixed(3)).join(', ')}`);
  // Two shrubs by the right street window only.
  assert.equal(h45.passport.trees.length, 2);
  assert.ok(h45.passport.trees.every(t => t.kind === 'shrub'));
  const shrubs = h45.yard.filter(it => it.kind === 'shrub' && it.local.bush);
  assert.equal(shrubs.length, 2, 'two compact front-garden shrubs');
  // Red profiled fence closes right up to n-2314's beige garage (no gap).
  const redEast = h45.fences.find(f => f.role === 'extra' && f.type === 'profiled');
  const garage = n14.outbuildings.find(o => o.kind === 'garage');
  const garageLeft = L(n14.frame.world(garage.local.x - garage.local.w / 2, garage.local.z + garage.local.d / 2));
  const redRight = Math.max(L(redEast.a), L(redEast.b));
  assert.ok(Math.abs(redRight - garageLeft) < .25, `red fence ends at ${redRight.toFixed(2)} vs garage at ${garageLeft.toFixed(2)}`);
  // chimneyAt places a single chimney at the specified fraction along the ridge.
  const [ch] = chimneyPositions(s45, s45.d, () => .5);
  assert.ok(Math.abs(ch.z - (s45.chimneyAt - .5) * s45.d) < 1e-6);
});

test('east/011 N: n-2343 facade and flush capped grey-blue plank fence line up with n-2382 green profiled fence, teal-framed chevron wood gate + wicket, gate-relative car, distant gable barn, and n-2382 horizontal gable', async () => {
  const { toLocal } = await import('../src/geo.js');
  const n43 = main.plots.find(p => p.id === 'tolstikhina-n-2343');
  const n82 = main.plots.find(p => p.id === 'tolstikhina-n-2382');
  const [cx, cz] = toLocal(107.1190567, 51.7543136, meta), y = -26.7 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const sx = p => .5 + .5 * L(p) / D(p);
  // Blue house n-2343 extends off the left edge of east/011 and ends near screen 0.21.
  const hw = n43.passport.house.widthM / 2;
  const fl = n43.frame.world(-hw, n43.zFacade), fr = n43.frame.world(hw, n43.zFacade);
  assert.ok(sx(fl) < 0 && sx(fr) > .17 && sx(fr) < .24, `n-2343 front [${sx(fl).toFixed(3)}..${sx(fr).toFixed(3)}]`);
  // White picket garden ends beside the car/wicket; solid capped grey plank yard fence is flush in depth and height with n-2382 green profiled fence.
  const pick = n43.fences.find(f => f.role === 'front' && f.type === 'picket');
  const plank = n43.fences.find(f => f.role === 'yard' && f.type === 'plank');
  const green = n82.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(pick && plank && green);
  assert.ok(plank.capColor && plank.height >= 1.8, 'level-topped solid plank yard fence');
  assert.ok(Math.abs(D(plank.b) - D(green.a)) < .35, `plank D=${D(plank.b).toFixed(2)} vs green D=${D(green.a).toFixed(2)}`);
  assert.ok(Math.abs(Math.max(L(plank.a), L(plank.b)) - Math.min(L(green.a), L(green.b))) < .25, 'plank meets green fence without a hole');
  assert.ok(sx(green.a) > .74 && sx(green.a) < .80, `green fence starts at screen ${sx(green.a).toFixed(3)}`);
  assert.ok(!green.lowSpans?.length && n82.passport.fence.hidesFacade, 'green profiled fence stays full height');
  // Teal-framed pale chevron wooden wicket (left) + double gate (right).
  const wicket = plank.gates.find(g => g.type === 'wicket'), dbl = plank.gates.find(g => g.type === 'double');
  assert.ok(wicket && dbl && wicket.material === 'wood' && dbl.material === 'wood');
  assert.ok(dbl.pattern === 'chevron' && dbl.postColor && wicket.postColor);
  assert.ok(wicket.lx < dbl.lx, 'wicket stands left of the double gate');
  // Silver hatchback sits outside the double gate rather than in front of the white picket.
  assert.equal(n43.cars.length, 1);
  assert.ok(D([n43.cars[0].x, n43.cars[0].z]) > 12 && D([n43.cars[0].x, n43.cars[0].z]) < 15.5, `car D=${D([n43.cars[0].x, n43.cars[0].z]).toFixed(2)}`);
  // Distant blue-grey gable building sits well back (> 30 m) behind the garden shrubs.
  const barn = n43.outbuildings.find(o => o.kind === 'barn');
  assert.ok(barn && D([barn.x, barn.z]) > 32, `distant gable barn D=${D([barn.x, barn.z]).toFixed(1)}`);
  // Honey-orange log house n-2382 has horizontal gable boards and no separate front porch canopy.
  assert.equal(n82.passport.house.roof.gableBoards, 'horizontal');
  assert.equal(n82.passport.house.porch, null);
  const gPeak = n82.frame.world(0, n82.zFacade);
  assert.ok(sx(gPeak) > .87 && sx(gPeak) < .93, `n-2382 gable peak at screen ${sx(gPeak).toFixed(3)}`);
});

test('east/025 N: n-2070 hipped slate house behind dense garden trees and plank + grey/green flat-top picket line; n-2082 hipped slate roof, dark metal flue, front lean-to shed and vertical grey metal gate', async () => {
  const { toLocal } = await import('../src/geo.js');
  const n70 = main.plots.find(p => p.id === 'tolstikhina-n-2070');
  const n82 = main.plots.find(p => p.id === 'tolstikhina-n-2082');
  const [cx, cz] = toLocal(107.1153602, 51.7554396, meta), y = -26.7 * Math.PI / 180;
  const D = ([x, z]) => -(x - cx) * Math.sin(y) - (z - cz) * Math.cos(y);
  const L = ([x, z]) => (x - cx) * Math.cos(y) - (z - cz) * Math.sin(y);
  const sx = p => .5 + .5 * L(p) / D(p);
  // n-2070 has its real GBA #308 hipped slate house behind the garden trees.
  assert.ok(n70.house && n70.passport.house.roof.shape === 'hip' && n70.passport.house.roof.material === 'slate');
  assert.ok(n70.yard.filter(t => t.id.includes('-tree')).length >= 8, 'dense main tree and left bushes on n-2070');
  // Street line (~11.5 m): left plank, unpainted grey flat-top pickets, then weathered sea-green flat-top pickets meeting n-2082.
  const leftPlank = n70.fences.find(f => f.role === 'extra' && f.type === 'plank');
  const greyPick = n70.fences.find(f => f.role === 'extra' && f.type === 'picket');
  const greenPick = n70.fences.find(f => f.role === 'front' && f.type === 'picket');
  assert.ok(leftPlank && greyPick && greenPick);
  assert.equal(greyPick.picketTop, 'flat');
  assert.equal(greenPick.picketTop, 'flat');
  assert.ok(Math.abs(D(greenPick.a) - 11.5) < .5 && Math.abs(D(leftPlank.b) - 11.5) < .5);
  assert.ok(sx(greyPick.a) > .21 && sx(greyPick.a) < .27 && sx(greenPick.a) > .29 && sx(greenPick.a) < .35 && sx(greenPick.b) > .48 && sx(greenPick.b) < .54);
  // n-2082: hipped slate roof with dark metal flue, front pale lean-to shed, plain vertical light-grey metal double gate.
  const s82 = resolveHouse(n82.passport);
  assert.equal(s82.roof.shape, 'hip');
  assert.equal(s82.chimneyType, 'metal-pipe');
  assert.ok(s82.chimneyColor, 'dark rusty metal pipe chimney');
  assert.ok(n82.outbuildings.length >= 2 && n82.outbuildings[0].local.z > n82.zFacade, 'front lean-to shed in front of n-2082 facade');
  const yard82 = n82.fences.find(f => f.role === 'yard');
  const gate = yard82.gates[0];
  assert.ok(gate && gate.material === 'metal' && gate.pattern === 'vertical');
  const gPos = n82.frame.world(gate.lx, gate.lz);
  assert.ok(sx(gPos) > .61 && sx(gPos) < .68, `grey gate at screen ${sx(gPos).toFixed(3)}`);
  // Continuous fence join between n-2070 green picket return and n-2082 west plank end.
  assert.ok(Math.abs(L(greenPick.b) - Math.min(L(yard82.a), L(yard82.b))) < .25, 'no lateral hole between n-2070 and n-2082');
});

test('east/020 S & east/021 N: s-2203 gable-end log house, flush log shed, continuous green fence with wooden gate+wicket closing the 16 m gap to s-2163 (open side street preserved); n-2151 protruding green mesh, black-framed sky-blue gate+tail, n-2162 sloping tan sheds', async () => {
  const { toLocal } = await import('../src/geo.js');
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const s03 = plot('s-2203'), s63 = plot('s-2163'), n51 = plot('n-2151'), n62 = plot('n-2162');
  // east/020 S: s-2203 low log house gable-end to street, bare log gable, rusty corrugated roof.
  const h03 = resolveHouse(s03.passport);
  assert.equal(h03.roof.ridge, 'perpendicular');
  assert.equal(h03.roof.material, 'rusty-corrugated');
  assert.equal(h03.roof.bareGable, true);
  assert.equal(h03.roof.gableFinish, 'log');
  assert.equal(s03.plan.kind, 'flush');
  assert.ok(s03.fences.some(f => f.role === 'extra' && f.type === 'poles'), 'low post-and-rail garden fence in front of s-2203');
  const y03 = s03.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.deepEqual(y03.gates.map(g => g.type), ['double', 'wicket'], 'double gate left of wicket');
  assert.ok(y03.gates.every(g => g.material === 'wood'), 'observed wooden green gate and wicket');
  // 16 m gap between s-2203 and s-2163 is closed without a diagonal filler; s-2163 open side street remains untouched.
  const s03End = chainage(y03.b[0], y03.b[1], lines).s;
  const s63Yard = s63.fences.find(f => f.role === 'yard' && f.type === 'plank');
  const s63Start = Math.min(chainage(s63Yard.a[0], s63Yard.a[1], lines).s, chainage(s63Yard.b[0], s63Yard.b[1], lines).s);
  assert.ok(Math.abs(s63Start - s03End) < 1, `s-2203 meets s-2163 fence without gap (${s03End.toFixed(1)} vs ${s63Start.toFixed(1)})`);
  assert.ok(!main.plots.some(p => p.filler && p.id === 'tolstikhina-s-2203-gap'), 'no diagonal filler between s-2203 and s-2163');
  assert.equal(s63.passport.footprintIndex, 300, 's-2163 owns GBA 300 (no phantom generic barn)');
  assert.ok(s63.passport.sideLane?.side === 'right' && s63.passport.sideLane.widthM >= 12, 'open side street west of s-2163 preserved');
  assert.ok(s03.outbuildings.some(o => o.kind === 'shed' && o.material === 'log' && o.rustyRoof), 'flush low log shed right of s-2203');
  assert.ok(s03.outbuildings.some(o => o.kind === 'barn' && o.color === '#2695a8'), 'observed teal GBA 299 building behind green fence');
  // east/021 N: n-2151 russet house, protruding green-framed mesh with return, black-framed blue gate + right blue tail.
  const [cx21, cz21] = toLocal(107.1165054, 51.7550952, meta), y21 = -26.7 * Math.PI / 180;
  const D21 = ([x, z]) => -(x - cx21) * Math.sin(y21) - (z - cz21) * Math.cos(y21);
  const L21 = ([x, z]) => (x - cx21) * Math.cos(y21) - (z - cz21) * Math.sin(y21);
  const sx21 = p => .5 + .5 * L21(p) / D21(p);
  assert.ok(n51.passport.house.windows.streetSpanM && n51.passport.house.annex?.side === 'right');
  const mesh51 = n51.fences.find(f => f.role === 'extra' && f.type === 'mesh');
  const blue51 = n51.fences.find(f => f.role === 'yard' && f.type === 'profiled');
  assert.ok(mesh51 && mesh51.capColor && D21(blue51.a) - D21(mesh51.b) > 3, 'protruding green-framed mesh front garden');
  assert.ok(n51.fences.some(f => f.role === 'return' && f.type === 'mesh'), 'mesh returns back to the blue fence');
  assert.ok(blue51.gates.every(g => g.pattern === 'frame' && g.patternColor && g.postColor), 'black-framed sky-blue wicket and double gate');
  const dbl51 = blue51.gates.find(g => g.type === 'double');
  assert.ok(blue51.t1 - (dbl51.t + dbl51.width / 2) > .4, 'short sky-blue profiled tail right of double gate');
  assert.ok(sx21(blue51.b) > .51 && sx21(blue51.b) < .56, `blue fence meets n-2162 plank fence at ${sx21(blue51.b).toFixed(3)}`);
  assert.ok(n62.outbuildings.length >= 4 && n62.outbuildings.some(o => o.kind === 'shed' && o.roofFlip), 'sloping golden-tan sheds and background buildings on n-2162');
  assert.ok(doc.poleRefs.some(p => /^east\/020 S/.test(p.ref)) && doc.poleRefs.some(p => /^east\/021 N/.test(p.ref)), 'observed east/020 and east/021 poles pinned');
});

test('east/037 & east/039 N: n-1836 olive vertical-plank house with blue corner board, teal top-rail diamond picket, right-side frame-diamond wicket + gate, brown plank closing the ~14 m gap to n-1870; n-1799 olive front / dark green west side / rusty hip end and flush east plank closing the ~21 m gap; n-1789 right-side wooden wicket and projecting picket with return', () => {
  const plot = id => main.plots.find(p => p.id === `tolstikhina-${id}`);
  const n70 = plot('n-1870'), n36 = plot('n-1836'), n99 = plot('n-1799'), n89 = plot('n-1789');
  // east/037 N: n-1836 house, vertical planks, blue corner board, steep chevron gable, sky-blue shutters.
  const s36 = resolveHouse(n36.passport);
  assert.ok(s36.wall.material === 'planks' && s36.wall.vertical && s36.wall.cornerColor, 'olive vertical planks with contrasting blue corner board');
  assert.equal(s36.roof.gableBoards, 'chevron');
  assert.ok(s36.roof.pitchDeg >= 40, 'steep triangular gable');
  assert.equal(n36.yardSide, 1, 'yard and gate stand east (right) of n-1836');
  const pick36 = n36.fences.find(f => f.role === 'front' && f.type === 'picket');
  assert.ok(pick36 && pick36.picketTop === 'flat' && pick36.capColor && pick36.diamonds, 'flat-top teal picket with white upper rail and hollow diamonds');
  const yard36 = n36.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.ok(yard36 && yard36.capColor, 'level-topped teal plank yard fence');
  assert.deepEqual(yard36.gates.map(g => [g.type, g.pattern]), [['wicket', 'frame-diamond'], ['double', 'frame-diamond']], 'left wicket and double gate with white-framed diamond pattern');
  assert.ok(yard36.gates[0].lx < yard36.gates[1].lx, 'wicket sits left of double gate');
  assert.ok(n36.fences.some(f => f.role === 'extra' && f.type === 'plank' && f.color === '#4c3826'), 'dark brown plank continuation east of the teal fence');
  assert.ok(n36.outbuildings.some(o => o.kind === 'barn' && o.material === 'log' && o.blankFront), 'observed GBA 330 log building behind the right brown plank fence');
  assert.ok(n36.yard.some(y => y.kind === 'spruce') && n36.yard.filter(y => y.kind === 'appleTree').length >= 3, 'spruce left of house and leafy trees behind right gate');
  // Audited ~14 m gap between n-1870 and n-1836 is closed continuously without a diagonal filler.
  assert.ok(!main.plots.some(p => p.filler && p.id === 'tolstikhina-n-1870-gap'), 'no diagonal filler between n-1870 and n-1836');
  const spanOf = f => { const a = chainage(f.a[0], f.a[1], lines).s, b = chainage(f.b[0], f.b[1], lines).s; return [Math.min(a, b), Math.max(a, b)]; };
  const n70Max = Math.max(...n70.fences.filter(f => f.role === 'yard' || f.role === 'extra').map(f => spanOf(f)[1]));
  const n36Min = Math.min(...n36.fences.filter(f => f.role === 'yard' || f.role === 'extra').map(f => spanOf(f)[0]));
  assert.ok(Math.abs(n36Min - n70Max) < .5, `n-1870 meets n-1836 without gap (${n70Max.toFixed(2)} vs ${n36Min.toFixed(2)})`);
  // east/039 N: n-1799 olive front, dark green windowless west side wall, rusty hip end, flush east wooden fence closing the ~21 m gap to n-1836.
  const s99 = resolveHouse(n99.passport);
  assert.ok(s99.wall.material === 'planks' && s99.wall.vertical && s99.wall.sideColor, 'olive vertical planks with dark emerald side wall');
  assert.equal(s99.windows.side, 0, 'windowless west side wall');
  assert.ok(s99.roof.shape === 'hip' && s99.roof.endColor, 'hip roof with rusty end slope');
  assert.equal(n99.plan.kind, 'flush', 'open grass in front of n-1799 street facade');
  const y99 = n99.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.ok(y99, 'flush wooden plank yard fence east of n-1799');
  assert.ok(Math.abs(spanOf(y99)[0] - spanOf(pick36)[1]) < .5, 'n-1799 east plank meets n-1836 west picket without gap');
  // east/039 N: n-1789 wooden double gate left of wooden wicket, projecting grey picket with return, dark capped brown plank to n-1799, pinned pole.
  const y89 = n89.fences.find(f => f.role === 'yard' && f.type === 'plank');
  assert.deepEqual([...y89.gates].sort((a, b) => a.lx - b.lx).map(g => [g.type, g.material]), [['double', 'wood'], ['wicket', 'wood']], 'double gate left of wooden wicket');
  assert.ok(n89.fences.some(f => f.role === 'return' && f.type === 'picket'), 'projecting grey picket returns back to the tall plank line');
  assert.ok(n89.fences.some(f => f.role === 'extra' && f.type === 'plank' && f.capColor), 'capped dark brown plank run to n-1799');
  assert.ok(doc.poleRefs.some(p => /^east\/039 N/.test(p.ref)), 'observed east/039 N pole pinned');
  // Schema validation for new optional kit fields.
  const bad = structuredClone(n36.passport);
  bad.house.wall.material = 'log';
  bad.house.wall.vertical = true;
  bad.house.wall.cornerColor = 'blue';
  bad.house.wall.sideColor = 'green';
  bad.house.roof.endColor = 'rust';
  const err = validatePassport(bad).join('\n');
  for (const k of ['wall.vertical', 'wall.cornerColor', 'wall.sideColor', 'roof.endColor']) assert.match(err, new RegExp(k.replace('.', '\\.')));
});

// Windows second round, part 3: the sash of a typed casing is painted as light as the casing's
// white (or cream); without one, the frame colour raised to paint.
test('sash paint: the casing white, else the frame colour raised', async () => {
  const { sashColor } = await import('../src/village/kit/house.js');
  assert.equal(sashColor({ frame: '#bfc0ba', nalichnik: { color: '#24968d', insert: '#e8dcc4' }, shutters: { panelColor: '#e8d4b0' } }), '#e8dcc4');
  assert.equal(sashColor({ frame: '#bdb9ac', nalichnik: { color: '#1c5a7c' } }), '#ece7d7');
  assert.equal(sashColor({ frame: '#bdb9ac', nalichnik: { color: '#1c5a7c', roles: { sash: '#ffffff' } } }), '#ffffff');
  // A black frame: no division by zero.
  assert.match(sashColor({ frame: '#000000', nalichnik: { color: '#1c5a7c' } }), /^#[0-9a-f]{6}$/);
});

// Windows second round, part 5: colours by role from the passport (nalichnik.roles); east-005 and
// east-030 have a white field with blue carving.
test('casing colours by role: white field and blue carving on east-005 and east-030', async () => {
  const { validatePassports } = await import('../src/village/passports.js').catch(() => ({}));
  const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
  const roles = id => doc.houses.find(h => h.id === id).house.windows.nalichnik.roles;
  const luma = h => { const c = parseInt(h.slice(1), 16); return (.2126 * (c >> 16) + .7152 * (c >> 8 & 255) + .0722 * (c & 255)) / 255; };
  for (const id of ['tolstikhina-n-2477', 'tolstikhina-s-1994']) {
    const r = roles(id);
    assert.ok(luma(r.field) > .8 && luma(r.fretwork) < .55, `${id}: white field, blue carving`);
  }
  assert.ok(doc.houses.filter(h => h.house?.windows?.nalichnik?.roles).length >= 12);
  if (validatePassports) assert.doesNotThrow(() => validatePassports(doc));
});

test('typed leaves: panelFrame reaches inset stiles, panelField the outlined field', async () => {
  const { shutterRoles } = await import('../src/village/kit/house.js');
  assert.deepEqual(shutterRoles({ color: '#24968d', panelFrame: '#ffffff', panelField: '#e8d4b0' }, 'inset'), { frame: '#ffffff', field: null });
  assert.deepEqual(shutterRoles({ color: '#e2b430', panelFrame: '#e2703a', panelField: '#3060a0' }, 'outlined'), { frame: null, field: '#3060a0' });
  assert.deepEqual(shutterRoles({ color: '#e2b430', panelFrame: '#e2703a', panelField: '#E2B430' }, 'outlined'), { frame: null, field: null });
  assert.deepEqual(shutterRoles({ color: '#e2b430' }, 'raised'), { frame: null, field: null });
});
