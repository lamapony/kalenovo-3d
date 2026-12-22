// Trodden snow of the street (src/snow/): gates from the passports, paths, tyre tracks into the
// gates, animal trails, the opened roadside ridge, and the mesh built from them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { street } from './actorsWorld.js';
import { streetStrokes } from '../src/snow/street.js';
import { KINDS, ridgeOpen, project } from '../src/snow/trodden.js';
import { gatesOnWays, troddenGeometry } from '../src/snow/troddenMesh.js';
import { streetGates } from '../src/snow/trodden.js';

const ways = street.lines.map(l => l.points ?? l);

test('street gates come from the passport plots and sit beside the street', () => {
  const gates = gatesOnWays(street.main.plots, ways, streetGates);
  assert.ok(gates.length >= 20, `gates ${gates.length}`);
  for (const g of gates) {
    assert.ok(Number.isFinite(g.x) && Number.isFinite(g.z));
    assert.ok(g.dist > 3 && g.dist < 30, `gate ${g.dist} m off the axis`);
    assert.ok(Math.abs(Math.hypot(g.nx, g.nz) - 1) < 1e-6);
  }
});

test('strokes: same seed same strokes, every kind present, tyre tracks end in the yards', () => {
  const a = streetStrokes(street, null).strokes, b = streetStrokes(street, null).strokes;
  assert.deepEqual(a, b);
  const kinds = new Set(a.map(s => s.kind));
  for (const k of [KINDS.path, KINDS.tyre, KINDS.cow]) assert.ok(kinds.has(k), `kind ${k}`);
  for (const s of a) {
    assert.ok(s.points.length >= 2);
    for (const p of s.points) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
    assert.ok(s.width > .05 && s.width < 3, `width ${s.width}`);
  }
  // Tyre tracks end inside a yard: beyond the gate, farther from the axis than the road edge.
  for (const s of a.filter(t => t.kind === KINDS.tyre)) {
    const end = s.points[s.points.length - 1];
    const off = Math.min(...ways.map(w => project(w, end[0], end[1]).dist));
    assert.ok(off > 6, `tyre track ends ${off} m off the axis`);
  }
});

test('the ridge opens in front of gates only', () => {
  const gates = [{ s: 100, side: 1, width: 3 }];
  assert.ok(ridgeOpen(gates, 100, 1) > .9);
  assert.equal(ridgeOpen(gates, 100, -1), 0);
  assert.equal(ridgeOpen(gates, 130, 1), 0);
});

test('trodden mesh faces up and stays on the ground it is given', () => {
  const strokes = streetStrokes(street, null).strokes.slice(0, 40);
  const g = troddenGeometry(strokes, () => 1);
  const pos = g.getAttribute('position').array, idx = g.index.array;
  for (let i = 1; i < pos.length; i += 3) assert.ok(Math.abs(pos[i] - 1.02) < 1e-6);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map(k => [pos[k * 3], pos[k * 3 + 2]]);
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    // Seen from above (+y), x right and z down: a front face winds clockwise in x-z.
    assert.ok(cross <= 1e-9, `triangle ${t / 3} faces down`);
  }
});

test('a footpath starts at every wicket and at every gate of a plot without a wicket', () => {
  const gates = gatesOnWays(street.main.plots, ways, streetGates);
  const paths = streetStrokes(street, null).strokes.filter(s => s.kind === KINDS.path);
  const wicketPlots = new Set(gates.filter(g => g.wicket).map(g => g.plot));
  let checked = 0;
  for (const g of gates) {
    if (!g.wicket && wicketPlots.has(g.plot)) continue;
    // The path starts .6 m inside the gate (trodden.js).
    const near = paths.some(s => Math.hypot(s.points[0][0] - (g.x - g.nx * .6), s.points[0][1] - (g.z - g.nz * .6)) < .05);
    assert.ok(near, `gate of ${g.plot} at ${g.x.toFixed(1)}, ${g.z.toFixed(1)} has a path`);
    checked++;
  }
  assert.ok(checked >= 15, `${checked} gates checked`);
});

test('no trodden stroke runs under a parked vehicle (gates of n-2343 and n-1944)', () => {
  const cars = street.main.plots.flatMap(p => p.cars ?? []);
  assert.ok(cars.length >= 2);
  const { strokes } = streetStrokes(street, null);
  for (const c of cars) {
    const fx = Math.sin(-c.angle), fz = Math.cos(-c.angle);
    let near = 0;
    for (const s of strokes) for (let i = 1; i < s.points.length; i++) {
      const [ax, az] = s.points[i - 1], [bx, bz] = s.points[i];
      for (let k = 0; k <= 10; k++) {
        const dx = ax + (bx - ax) * k / 10 - c.x, dz = az + (bz - az) * k / 10 - c.z;
        const u = Math.abs(dx * fx + dz * fz) - c.l / 2, v = Math.abs(dx * fz - dz * fx) - c.w / 2;
        if (Math.hypot(dx, dz) < 8) near++;
        assert.ok(u > s.width / 2 || v > s.width / 2, `${c.id}: a ${s.kind} stroke under it`);
      }
    }
    assert.ok(near > 0, `${c.id}: the strokes beside it are kept`);
  }
});
