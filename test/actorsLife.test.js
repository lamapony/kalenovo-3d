import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLife } from '../src/life/index.js';
import { osm, meta, rects, fences } from './actorsWorld.js';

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
  assert.ok(life.group.children.every(m => m.isInstancedMesh && m.castShadow && m.receiveShadow));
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
