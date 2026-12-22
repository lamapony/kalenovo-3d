// Loading the Blender vehicles into the live meshes: an atomic swap per type, a failed or delayed
// download leaving the procedural vehicles in place, and levels of detail keeping every vehicle's
// pose and paint with several vehicles moving between near and far.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { glbToVehicleGeometries } from '../src/life/vehicles/glb.js';
import { createVehicleMesh } from '../src/life/vehicles/mesh.js';
import { VEHICLE_TYPES } from '../src/life/vehicles/types.js';
import { VEHICLE_INSTANCE_STRIDE, VEHICLE_INSTANCE_OFFSETS } from '../src/life/vehicles/instances.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { createLife } from '../src/life/index.js';

const models = glbToVehicleGeometries(readFileSync(new URL('../public/models/vehicles.glb', import.meta.url)), VEHICLE_TYPES);
const uaz = VEHICLE_TYPES.find(t => t.name === 'uaz');

const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = read('meta.json');
const osm = { features: alignWayEnd(alignStreet(read('osm.geojson').features, meta, doc.centreline), meta, doc.junctionMouth) };
const params = { life: 1, lifeDensity: 1, lifeSeed: 1, lifeFreeze: null, sound: 0 };

const levelsOf = m => [m.mesh, m.caster, m.near];
const geometries = m => levelsOf(m).map(l => l.geometry);
const instanceBuffer = mesh => mesh.geometry.getAttribute('carXform').data;
// Drawn instances of one level: [x, paint] in draw order.
function drawn(mesh) {
  const a = instanceBuffer(mesh).array, out = [];
  for (let i = 0; i < mesh.count; i++) out.push([a[i * VEHICLE_INSTANCE_STRIDE + VEHICLE_INSTANCE_OFFSETS.carXform], a[i * VEHICLE_INSTANCE_STRIDE + VEHICLE_INSTANCE_OFFSETS.carWheel + 2]]);
  return out;
}
const vehicleMeshes = life => life.group.children.filter(o => o.name.startsWith('life vehicles'));

test('setModels: all three levels switch at once, or none (a broken level leaves the procedural model)', () => {
  const m = createVehicleMesh({ type: uaz, capacity: 4 });
  const before = geometries(m), buffers = levelsOf(m).map(instanceBuffer), tris = m.triangles;
  assert.throws(() => m.setModels({ far: models.uaz.far, near: { triangles: 10, interleaved: new Float32Array(5) } }), /vertex data/);
  assert.deepEqual(geometries(m), before, 'no level switched');
  assert.equal(m.loaded, false);
  assert.deepEqual(m.triangles, tris);
  // A missing level is refused without touching anything.
  assert.equal(m.setModels({ far: models.uaz.far }), false);
  assert.deepEqual(geometries(m), before);

  assert.equal(m.setModels(models.uaz), true);
  assert.equal(m.loaded, true);
  const after = geometries(m);
  assert.ok(after.every((g, i) => g !== before[i]));
  assert.equal(after[0].getAttribute('position').count, models.uaz.far.vertices);
  assert.equal(after[2].getAttribute('position').count, models.uaz.near.vertices);
  // Far mesh and shadow twin share the far vertex buffer; every level keeps its instance buffer.
  assert.equal(after[0].getAttribute('position').data, after[1].getAttribute('position').data);
  assert.deepEqual(levelsOf(m).map(instanceBuffer), buffers);
  assert.deepEqual(m.triangles, { near: models.uaz.near.triangles, far: models.uaz.far.triangles });
  // Only once.
  assert.equal(m.setModels(models.uaz), false);
  m.dispose();
});

test('levels of detail with several vehicles: each drawn once, with its own pose and paint, near and far and back', () => {
  const m = createVehicleMesh({ type: uaz, capacity: 4 });
  const states = [10, 30, 60, 120].map((x, i) => ({ x, y: 0, z: 0, yaw: 0, paint: i % 3 }));
  const eye = { x: 0, z: 0 };
  // Before the models: everything far, the near mesh hidden.
  m.update(states, 2, eye);
  assert.equal(m.near.count, 0);
  assert.equal(m.near.visible, false);
  assert.deepEqual(drawn(m.mesh), states.map(s => [s.x, s.paint]));
  m.setModels(models.uaz);
  const check = (nearXs, casters) => {
    m.update(states, casters, eye);
    const all = [...drawn(m.near), ...drawn(m.mesh)];
    assert.deepEqual(all.map(d => d[0]).sort((a, b) => a - b), states.map(s => s.x).sort((a, b) => a - b), 'each drawn once');
    for (const [x, paint] of all) assert.equal(paint, states.find(s => s.x === x).paint, `paint follows the vehicle at ${x}`);
    assert.deepEqual(drawn(m.near).map(d => d[0]), nearXs);
    assert.equal(m.near.visible, nearXs.length > 0);
    // Shadows: the first `casters` vehicles, far model, whatever level they draw at.
    assert.deepEqual(drawn(m.caster), states.slice(0, casters).map(s => [s.x, s.paint]));
  };
  check([10, 30], 2);
  // The 30 m one drives off to 41 m (still near: hysteresis), then 43 m (far); the 60 m one comes to 25 m.
  states[1].x = 41; check([10, 41], 3);
  states[1].x = 43; states[2].x = 25; check([10, 25], 4);
  // No eye (the camera unknown): all far.
  m.update(states, 0, null);
  assert.equal(m.near.count, 0);
  assert.equal(m.mesh.count, 4);
  assert.equal(m.caster.count, 0);
  m.dispose();
});

test('life.loadVehicles: a rejected download keeps the procedural vehicles (one warning), asked once', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const life = createLife({ params, meta, osm, ground: () => 0, loadVehicleModels: () => { calls++; return Promise.reject(new Error('offline')); } });
  const meshes = vehicleMeshes(life), before = meshes.map(m => m.geometry);
  assert.ok(meshes.length > 0);
  const load = life.loadVehicles();
  assert.equal(life.loadVehicles(), load);
  assert.equal(await load, 0);
  assert.equal(calls, 1);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /offline/);
  assert.deepEqual(vehicleMeshes(life).map(m => m.geometry), before);
  life.dispose();
});

test('life.loadVehicles: a delayed download switches every type when it arrives; one broken type keeps its own model', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  let resolve, lods;
  const life = createLife({ params, meta, osm, ground: () => 0, loadVehicleModels: (types, l) => { lods = l; return new Promise(r => { resolve = r; }); } });
  const meshes = vehicleMeshes(life), before = meshes.map(m => m.geometry);
  const types = life.traffic.types.map(type => type.name);
  assert.ok(types.length >= 2, types.join());
  const load = life.loadVehicles();
  assert.deepEqual(lods, ['near', 'far']);
  // The game keeps running on the procedural vehicles meanwhile.
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(meshes.map(m => m.geometry), before);
  const broken = types[0];
  const out = Object.fromEntries(types.map(name => [name, name === broken ? { ...models[name], near: { ...models[name].near, interleaved: new Float32Array(7) } } : models[name]]));
  resolve(out);
  assert.equal(await load, types.length - 1);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], new RegExp(broken));
  meshes.forEach((m, i) => {
    const name = types[i];
    if (name === broken) assert.equal(m.geometry, before[i], 'broken type unchanged');
    else assert.equal(m.geometry.getAttribute('position').count, models[name].far.vertices, name);
  });
  // The broken type: all of its levels still the procedural model.
  const bi = types.indexOf(broken), bm = meshes[bi], procedural = bm.geometry.getAttribute('position').count;
  assert.ok([bm, ...bm.children].every(l => l.geometry.getAttribute('position').count === procedural));
  // It still drives and draws.
  life.update(1 / 60);
  assert.ok(meshes.some(m => m.count > 0));
  life.dispose();
});

test('life.loadVehicles: disposed before the download arrives, nothing is switched', async () => {
  let resolve;
  const life = createLife({ params, meta, osm, ground: () => 0, loadVehicleModels: () => new Promise(r => { resolve = r; }) });
  const meshes = vehicleMeshes(life), before = meshes.map(m => m.geometry);
  const load = life.loadVehicles();
  life.dispose();
  resolve(models);
  assert.equal(await load, 0);
  assert.deepEqual(meshes.map(m => m.geometry), before);
});
