import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { glbToVehicleGeometries, validateVehicleGeometry, LOD_TRIANGLES, VEHICLE_LODS, SURFACE } from '../src/life/vehicles/glb.js';
import { splitByDistance, NEAR_DISTANCE } from '../src/life/vehicles/mesh.js';
import { PART } from '../src/life/vehicles/model.js';
import { VEHICLE_TYPES } from '../src/life/vehicles/types.js';

const FILE = new URL('../public/models/vehicles.glb', import.meta.url);
const bytes = readFileSync(FILE);
const errors = [];
const models = glbToVehicleGeometries(bytes, VEHICLE_TYPES, { onError: (e, type) => errors.push(`${type}: ${e.message}`) });
// Types modelled in Blender so far (tools/blender/vehicles.py TYPES); the rest keep the procedural model.
const MODELLED = ['uaz', 'bukhanka', 'niva'];

test('vehicles.glb: every modelled type loads at every level, within 400 KB', () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(models).sort(), [...MODELLED].sort());
  // All model files of the vehicles together (the task's budget).
  assert.ok(statSync(FILE).size <= 400 * 1024, `${statSync(FILE).size} bytes`);
});

test('vehicles.glb: triangle budgets per level (near 5k..8k, phone mid <= 2.5k, far < 900)', () => {
  for (const [name, levels] of Object.entries(models))
    for (const lod of VEHICLE_LODS) {
      const [lo, hi] = LOD_TRIANGLES[lod], n = levels[lod].triangles;
      assert.ok(n >= lo && n <= hi, `${name} ${lod}: ${n}`);
    }
  assert.deepEqual(LOD_TRIANGLES, { near: [5000, 8000], mid: [800, 2500], far: [300, 899] });
  assert.deepEqual(NEAR_DISTANCE, { high: 40, low: 20 });
});

function bounds(g) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < g.vertices; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], g.position[i * 3 + k]); max[k] = Math.max(max[k], g.position[i * 3 + k]); }
  return { min, max };
}

test('vehicles.glb: sizes of the procedural vehicles, symmetric, same outline at every level', () => {
  for (const [name, levels] of Object.entries(models)) {
    const d = VEHICLE_TYPES.find(t => t.name === name).dims;
    const near = bounds(levels.near);
    // Length: bumper to bumper; the UAZ's spare wheel hangs behind it (as on the procedural one).
    const over = near.max[2] - near.min[2] - d.length;
    assert.ok(over > -.12 && over < (name === 'uaz' ? .3 : .12), `${name} length ${near.max[2] - near.min[2]}`);
    assert.ok(Math.abs(near.max[1] - d.height) < .04, `${name} height ${near.max[1]}`);
    // Mirrors may stand out of the body width (not the footprint's height band of the dog).
    assert.ok(near.max[0] - near.min[0] >= d.width - .05 && near.max[0] <= d.width / 2 + .2, `${name} width ${near.max[0] - near.min[0]}`);
    assert.ok(Math.abs(near.max[0] + near.min[0]) < 1e-3, `${name} symmetric`);
    for (const lod of ['mid', 'far']) {
      const b = bounds(levels[lod]);
      for (let k = 0; k < 3; k++) {
        assert.ok(Math.abs(b.min[k] - near.min[k]) < .04 && Math.abs(b.max[k] - near.max[k]) < .04, `${name} ${lod} outline axis ${k}: ${b.min[k]}..${b.max[k]} vs ${near.min[k]}..${near.max[k]}`);
      }
    }
  }
});

// Area-weighted mean colour per part: the levels must not change colour when they switch.
function meanColour(g, part) {
  const sum = [0, 0, 0];
  let w = 0;
  const c = g.interleaved, stride = g.interleaved.length / g.vertices;
  for (let t = 0; t < g.vertices; t += 3) {
    if (g.part[t] !== part) continue;
    const p = k => [g.position[(t + k) * 3], g.position[(t + k) * 3 + 1], g.position[(t + k) * 3 + 2]];
    const [a, b, e] = [p(0), p(1), p(2)];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    for (let k = 0; k < 3; k++) for (let ch = 0; ch < 3; ch++) sum[ch] += c[(t + k) * stride + 6 + ch] * area / 3;
    w += area;
  }
  return sum.map(s => s / w);
}

test('vehicles.glb: the same colours at every level (paint shade, glass, tyres)', () => {
  for (const [name, levels] of Object.entries(models))
    for (const part of [PART.paint, PART.glass, PART.wheelFL]) {
      const near = meanColour(levels.near, part);
      for (const lod of ['mid', 'far']) {
        const other = meanColour(levels[lod], part);
        for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(other[ch] - near[ch]) < .03 + near[ch] * .2, `${name} ${lod} part ${part}: ${other} vs ${near}`);
      }
    }
});

test('vehicles.glb: triangles wound outwards (face normal agrees with the vertex normals)', () => {
  for (const [name, levels] of Object.entries(models))
    for (const lod of VEHICLE_LODS) {
      const g = levels[lod];
      let bad = 0;
      for (let t = 0; t < g.vertices; t += 3) {
        const p = k => [g.position[(t + k) * 3], g.position[(t + k) * 3 + 1], g.position[(t + k) * 3 + 2]];
        const [a, b, c] = [p(0), p(1), p(2)];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let dot = 0;
        for (let k = 0; k < 3; k++) dot += n[0] * g.normal[(t + k) * 3] + n[1] * g.normal[(t + k) * 3 + 1] + n[2] * g.normal[(t + k) * 3 + 2];
        if (dot < 0) bad++;
      }
      assert.ok(bad <= g.triangles * .01, `${name} ${lod}: ${bad} of ${g.triangles} triangles face inwards`);
    }
});

test('vehicles.glb: parts and surfaces (paint, glass, tail and head lamps, tyres and rims on the wheels)', () => {
  for (const [name, levels] of Object.entries(models)) {
    const g = levels.near, of = new Map();
    for (let i = 0; i < g.vertices; i++) {
      const key = g.part[i];
      if (!of.has(key)) of.set(key, new Set());
      of.get(key).add(g.surface[i]);
    }
    assert.deepEqual([...of.get(PART.paint)], [SURFACE.paint], name);
    assert.deepEqual([...of.get(PART.glass)], [SURFACE.glass], name);
    assert.deepEqual([...of.get(PART.lamp)], [SURFACE.tail], name);
    assert.deepEqual([...of.get(PART.head)], [SURFACE.head], name);
    // Rims: painted steel (UAZ, van) or the Niva's light steel wheels (plate white).
    assert.ok(of.get(PART.wheelRR).has(SURFACE.rubber) && (of.get(PART.wheelRR).has(SURFACE.rim) || of.get(PART.wheelRR).has(SURFACE.plate)), name);
    assert.ok(!of.get(PART.body).has(SURFACE.paint) && !of.get(PART.body).has(SURFACE.glass), name);
  }
});

test('vehicles.glb: a broken file throws, a broken level leaves the type to its procedural model', () => {
  assert.throws(() => glbToVehicleGeometries(new Uint8Array(40), VEHICLE_TYPES));
  assert.throws(() => validateVehicleGeometry({ ...models.uaz.far, triangles: 5 }, 'far', VEHICLE_TYPES[0].dims), /triangles/);
  // Wheels moved off their hubs: rejected.
  const moved = { ...models.uaz.far, pivot: models.uaz.far.pivot.map((v, i) => (i % 3 === 2 ? v * 1.2 : v)) };
  assert.throws(() => validateVehicleGeometry(moved, 'far', VEHICLE_TYPES[0].dims), /pivot/);
  // A file without the near level: the type is skipped and reported, the others load.
  const seen = [];
  const out = glbToVehicleGeometries(bytes, VEHICLE_TYPES, { lods: ['near', 'far', 'huge'], onError: (e, t) => seen.push(t) });
  assert.deepEqual(Object.keys(out), []);
  assert.deepEqual(seen.sort(), [...MODELLED].sort());
});

test('levels of detail: near within the distance with 2 m of hysteresis, all far until the models are in', () => {
  const was = new WeakMap(), near = [], far = [];
  const a = { x: 37, z: 0 }, b = { x: 39.5, z: 0 }, c = { x: 100, z: 0 };
  splitByDistance([a, b, c], { x: 0, z: 0 }, { distance: 40, was, near, far });
  assert.deepEqual([near.length, far.length], [1, 2]);
  assert.ok(near[0] === a);
  // a drives off to 41.5 m: still near (hysteresis); b comes to 37.9 m: near.
  a.x = 41.5; b.x = 37.9;
  splitByDistance([a, b, c], { x: 0, z: 0 }, { distance: 40, was, near, far });
  assert.deepEqual(near, [a, b]);
  a.x = 42.5;
  splitByDistance([a, b, c], { x: 0, z: 0 }, { distance: 40, was, near, far });
  assert.deepEqual(near, [b]);
  splitByDistance([a, b, c], { x: 0, z: 0 }, { distance: 40, enabled: false, was, near, far });
  assert.deepEqual([near.length, far.length], [0, 3]);
});

test('headlights: off by day, rising through sunset, full at night', async () => {
  const { headlightGlow } = await import('../src/life/vehicles/mesh.js');
  assert.equal(headlightGlow(30), 0);
  assert.equal(headlightGlow(8), 0);
  assert.ok(headlightGlow(3) > 0 && headlightGlow(3) < 1);
  assert.equal(headlightGlow(-2), 1);
  assert.equal(headlightGlow(-30), 1);
  assert.equal(headlightGlow(undefined), 0);
  for (let e = -5; e < 10; e += .5) assert.ok(headlightGlow(e) >= headlightGlow(e + .5));
});
