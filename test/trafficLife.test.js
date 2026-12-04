import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { startAhead } from '../src/life/traffic/lanePilot.js';
import { createTraffic } from '../src/life/traffic/traffic.js';
import { createLife } from '../src/life/index.js';

const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = read('meta.json');
let features = read('osm.geojson').features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const osm = { features };
const flat = () => 0;
const spawn = meta.defaultSpawn, START_YAW = 1.75;
const view = { x: spawn.x, z: spawn.z, fx: -Math.sin(START_YAW), fz: -Math.cos(START_YAW) };
const base = { life: 1, lifeDensity: 1, lifeSeed: 1, lifeFreeze: null };
const noModel = () => null;
const carMesh = life => life.group.children.find(o => o.name === 'life vehicles');
const carMeshes = life => life.group.children.filter(o => o.name.startsWith('life vehicles'));

test('createLife builds the lane graph only with life=1 or lifeDebug=lanes, and only with osm', () => {
  assert.equal(createLife({ params: { life: 0 }, meta, osm }).graph, null);
  assert.equal(createLife({ params: { ...base }, meta }).graph, null);
  const debug = createLife({ params: { life: 0, lifeDebug: 'lanes' }, meta, osm });
  assert.equal(debug.graph.edges.length, 10);
  assert.equal(debug.group.children.length, 0, 'no vehicle without life=1');
  assert.deepEqual(createLife({ params: { life: 0 }, meta, osm }).stats(), { enabled: false, meshes: 0, actors: 0 });
});

test('life=1 (walker): four vehicles at density 1 (six at 2), the first ahead of the start view; density 0: none', () => {
  const life = createLife({ params: { ...base }, meta, osm, ground: flat });
  assert.deepEqual(life.stats(), { enabled: true, meshes: 3, actors: 4 });
  assert.equal(createLife({ params: { ...base, lifeDensity: 2 }, meta, osm, ground: flat }).stats().actors, 6);
  const mesh = carMesh(life), meshes = carMeshes(life);
  // One mesh per type (capacity: the fleet), the first car is the UAZ; counts add up to the fleet.
  assert.deepEqual(meshes.map(m => m.name), ['life vehicles', 'life vehicles niva', 'life vehicles bukhanka']);
  assert.ok(meshes.every(m => m.isInstancedMesh && !m.castShadow && m.children[0].castShadow && m.receiveShadow && m.instanceMatrix.count === 4 && m.visible === m.count > 0));
  assert.equal(meshes.reduce((n, m) => n + m.count, 0), 4);
  assert.ok(mesh.count >= 1 && mesh.visible);
  const none = createLife({ params: { ...base, lifeDensity: 0 }, meta, osm, ground: flat });
  assert.deepEqual(none.stats(), { enabled: true, meshes: 0, actors: 0 });
  assert.equal(none.blockers(spawn.x, spawn.z), false);
  // Runs with the walker's camera as the obstacle.
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(spawn.x, 1.6, spawn.z);
  for (let i = 0; i < 600; i++) life.update(1 / 60, camera);
  assert.ok(mesh.visible && Number.isFinite(mesh.boundingSphere.center.x));
});

test('life=1&player=dog: dog and vehicles, the vehicle footprints block the player', () => {
  const life = createLife({ params: { ...base, player: 'dog', lifeFreeze: 5 }, meta, osm, ground: flat, loadDogModel: noModel });
  assert.deepEqual(life.stats(), { enabled: true, meshes: 4, actors: 5 });
  life.update(1 / 60, null);
  const c = life.traffic.vehicles[0].pilot.state;
  assert.ok(Math.hypot(c.x - spawn.x, c.z - spawn.z) > 30, 'the car is away from the dog');
  // Footprint: the player is blocked at the car's centre, free at the start point.
  assert.equal(life.blockers(c.x, c.z), true);
  assert.equal(life.blockers(spawn.x, spawn.z), false);
});

test('start ahead: on the main street 40..90 m away inside the start view, the seed picks the side', () => {
  const graph = createLife({ params: { ...base, lifeDensity: 0 }, meta, osm }).graph;
  const sides = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const start = startAhead(graph, view, seed, { name: MAIN_STREET });
    assert.ok(start, `seed ${seed}`);
    assert.equal(graph.edges[start.edge].name, MAIN_STREET);
    sides.add(start.away);
    const t = createTraffic({ graph, seed, view });
    const s = t.vehicles[0].pilot.state, dx = s.x - view.x, dz = s.z - view.z, d = Math.hypot(dx, dz);
    assert.ok(d > 35 && d < 95, `seed ${seed}: ${d} m away`);
    assert.ok((dx * view.fx + dz * view.fz) / d > Math.cos(.8), `seed ${seed}: in view`);
    assert.deepEqual(startAhead(graph, view, seed, { name: MAIN_STREET }), start);
  }
  assert.deepEqual([...sides].sort(), [false, true]);
});

test('freeze: runs to the given time with the obstacles of the first update, then holds', () => {
  const graph = createLife({ params: { ...base, lifeDensity: 0 }, meta, osm }).graph;
  const a = createTraffic({ graph, seed: 3, view, freeze: 20 });
  const first = { ...a.update(1 / 60, [])[0] };
  for (let i = 0; i < 100; i++) a.update(1 / 60, []);
  assert.deepEqual(a.instances[0], first);
  assert.ok(Math.abs(a.vehicles[0].pilot.time - 20) < 1e-9);
  const b = createTraffic({ graph, seed: 3, view });
  for (let i = 0; i < 20 * 60; i++) b.update(1 / 60, []);
  assert.ok(Math.hypot(b.instances[0].x - first.x, b.instances[0].z - first.z) < 1e-6);
});

test('vehicle towards the dog: stops in front of it on the lane and waits', () => {
  const graph = createLife({ params: { ...base, lifeDensity: 0 }, meta, osm }).graph;
  let seed = 1;
  while (startAhead(graph, view, seed, { name: MAIN_STREET }).away) seed++;
  const t = createTraffic({ graph, seed, view });
  const s0 = { ...t.vehicles[0].pilot.state };
  // The dog stands on the car's lane 25 m ahead of it.
  const p = t.vehicles[0].pilot.pointAt(25), dog = { x: p.x, z: p.z, r: .3 };
  for (let i = 0; i < 40 * 60; i++) t.update(1 / 60, [dog]);
  const s = t.vehicles[0].pilot.state;
  assert.equal(s.speed, 0);
  assert.ok(s.blocked);
  const along = (dog.x - s.x) * Math.sin(s.heading) + (dog.z - s.z) * Math.cos(s.heading);
  assert.ok(along > 2.05 + .3 + 1.9 && along < 2.05 + .3 + 2.1, `${along} m from the car centre`);
  assert.ok(Math.hypot(s.x - s0.x, s.z - s0.z) > 15);
  assert.equal(t.blocked(dog.x, dog.z, .3), false);
});
