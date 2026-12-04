import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createLife } from '../src/life/index.js';
import { osm, meta, rects, fences } from './actorsWorld.js';
import { SHADOW_LAYER } from '../src/village/shadowMerge.js';
import { ACTOR_DRAW_DISTANCE, VEHICLE_DRAW_DISTANCE, SHADOW_DISTANCE } from '../src/life/cull.js';

const houses = { rects, fenceColliders: fences };
const base = { life: 1, lifeDensity: 1, lifeSeed: 1, lifeFreeze: null };
const flat = () => 0, noModel = () => null;
const make = (params, extra = {}) => createLife({ params: { ...base, ...params }, meta, osm, houses, ground: flat, loadDogModel: noModel, ...extra });

test('life=1 with houses: 14 people, 4 cows, 3 dogs and 4 cars at density 1, one mesh per kind, at most 9 meshes', () => {
  const life = make({ player: 'dog' });
  const s = life.stats();
  assert.deepEqual([s.people, s.cows, s.dogs, s.cars], [14, 4, 3, 4]);
  assert.equal(s.actors, 1 + 4 + 21);
  const names = life.group.children.map(o => o.name);
  for (const n of ['life people', 'life cows', 'life village dogs', 'life dogs']) assert.ok(names.includes(n), n);
  assert.ok(s.meshes <= 9 && s.meshes === life.group.children.length);
  // The player dog casts its own shadow; every other kind casts through its shadow twin (SHADOW_LAYER).
  for (const m of life.group.children) {
    assert.ok(m.isInstancedMesh && m.receiveShadow, m.name);
    if (m.name === 'life dogs') { assert.ok(m.castShadow); continue; }
    const twin = m.children[0];
    assert.ok(!m.castShadow && twin?.isInstancedMesh && twin.castShadow && twin.layers.mask === 1 << SHADOW_LAYER, m.name);
    assert.ok(twin.geometry === m.geometry && twin.material === m.material && twin.count <= m.count, m.name);
  }
  const big = make({ lifeDensity: 2 }).stats();
  assert.deepEqual([big.people, big.cows, big.dogs, big.cars], [24, 8, 4, 6]);
  const none = make({ lifeDensity: 0 });
  assert.equal(none.actors, null);
  assert.equal(none.group.children.length, 0);
  assert.deepEqual(none.stats(), { enabled: true, meshes: 0, actors: 0 });
});

test('counts halve on the WebGL2 backend and again on low quality; no houses: cars only', () => {
  const gl = make({}, { renderer: { backend: { isWebGPUBackend: false } } }).stats();
  assert.deepEqual([gl.people, gl.cows, gl.dogs], [7, 3, 2]);
  const low = make({ quality: 'low', forceWebGL: true }).stats();
  assert.equal(low.people, 4);
  const carsOnly = createLife({ params: base, meta, osm, ground: flat });
  assert.equal(carsOnly.actors, null);
});

test('actors block the player, run with the cars, and lifeFreeze holds cars and actors at one time', () => {
  const life = make({});
  const a = life.actors.actors[0];
  assert.equal(life.blockers(a.x, a.z), true);
  for (let i = 0; i < 120; i++) life.update(1 / 60, null);
  assert.ok(life.actors.time > 1.9 && life.traffic.time > 1.9);
  const people = life.group.children.find(m => m.name === 'life people');
  assert.ok(people.visible && people.count === 14 && Number.isFinite(people.boundingSphere.center.x));
  const f1 = make({ lifeFreeze: 4 }), f2 = make({ lifeFreeze: 4 });
  f1.update(1 / 60, null); f2.update(1 / 60, null);
  const snap = l => [l.actors.time, l.traffic.time, ...l.actors.actors.map(x => x.x), ...l.traffic.vehicles.map(v => v.pilot.state.x)];
  assert.ok(Math.abs(f1.actors.time - 4) < .05 && Math.abs(f1.traffic.time - 4) < .02);
  assert.deepEqual(snap(f1), snap(f2));
  const before = snap(f1);
  for (let i = 0; i < 30; i++) f1.update(1 / 60, null);
  assert.deepEqual(snap(f1), before);
});

test('actors and vehicles draw within their distances of the camera, shadows only from near ones; far away nothing', () => {
  const life = make({ lifeDensity: 2, lifeFreeze: 4 });
  const camera = new THREE.PerspectiveCamera();
  const look = (x, z) => { camera.position.set(x, 2, z); camera.updateMatrixWorld(); life.update(1 / 60, camera); };
  const spawn = meta.defaultSpawn;
  look(spawn.x, spawn.z);
  const near = (list, r) => list.filter(p => Math.hypot(p.x - spawn.x, p.z - spawn.z) <= r).length;
  const people = life.group.children.find(m => m.name === 'life people');
  const persons = life.actors.actors.filter(a => a.kind !== 'cow' && a.kind !== 'dog');
  assert.equal(people.count, near(persons, ACTOR_DRAW_DISTANCE));
  assert.equal(people.children[0].count, near(persons, SHADOW_DISTANCE));
  assert.ok(people.count > people.children[0].count && people.children[0].count > 0);
  const cars = life.group.children.filter(m => m.name.startsWith('life vehicles')).reduce((n, m) => n + m.count, 0);
  assert.equal(cars, near(life.traffic.vehicles.map(v => v.pilot.state), VEHICLE_DRAW_DISTANCE));
  // The twin's sphere holds only the casters: much smaller than the drawn set's.
  assert.ok(people.children[0].boundingSphere.radius < people.boundingSphere.radius);
  // 3 km away (frozen, nothing moves): every mesh hidden, no draw at all.
  look(spawn.x + 3000, spawn.z);
  assert.ok(life.group.children.every(m => !m.visible && !m.children[0].visible));
  // Back: drawn again, the same counts.
  look(spawn.x, spawn.z);
  assert.equal(people.count, near(persons, ACTOR_DRAW_DISTANCE));
});
