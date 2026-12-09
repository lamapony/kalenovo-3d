import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { stack, setCurrentStack, time as globalTime } from 'three/tsl';
import { createLife } from '../src/life/index.js';
import { osm, meta, rects, fences } from './actorsWorld.js';
import { SHADOW_LAYER } from '../src/village/shadowMerge.js';
import { ACTOR_DRAW_DISTANCE, VEHICLE_DRAW_DISTANCE, SHADOW_DISTANCE } from '../src/life/cull.js';
import { parseParams } from '../src/params.js';
import { streetView } from '../src/views.js';
import { actorCounts } from '../src/life/actors/kinds.js';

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

test('counts halve on automatic WebGL2 fallback and forced webgl, stay full on WebGPU, and halve again on low quality; no houses: cars only', () => {
  const glBackend = new THREE.WebGLBackend(), gpuBackend = new THREE.WebGPUBackend();
  assert.equal(glBackend.isWebGLBackend, true);
  assert.equal('isWebGPUBackend' in glBackend, false);
  assert.equal(gpuBackend.isWebGPUBackend, true);
  assert.equal('isWebGLBackend' in gpuBackend, false);

  const gpu = make({ forceWebGL: false }, { renderer: { backend: gpuBackend } }).stats();
  assert.deepEqual([gpu.people, gpu.cows, gpu.dogs], [14, 4, 3]);
  const gl = make({ forceWebGL: false }, { renderer: { backend: glBackend } }).stats();
  assert.deepEqual([gl.people, gl.cows, gl.dogs], [7, 3, 2]);
  const glDense = make({ forceWebGL: false, lifeDensity: 2 }, { renderer: { backend: glBackend } }).stats();
  assert.deepEqual([glDense.people, glDense.cows, glDense.dogs], [12, 4, 2]);
  const forced = make({ forceWebGL: true }).stats();
  assert.deepEqual([forced.people, forced.cows, forced.dogs], [7, 3, 2]);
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

test('life.dispose disposes people, cows, village dogs, vehicles and their shadow twins, and is idempotent', () => {
  const scene = new THREE.Scene();
  const life = make({ player: 'dog', sound: 0 });
  scene.add(life.group);
  const a = life.actors.actors[0];
  assert.equal(life.blockers(a.x, a.z), true);
  const geos = new Map(), mats = new Map(), instancedParents = [], twins = [];
  life.group.traverse(o => {
    if (!o.isMesh) return;
    if (o.parent?.isInstancedMesh) { twins.push(o); instancedParents.push(o.parent); }
    if (o.geometry && !geos.has(o.geometry)) {
      const orig = o.geometry.dispose.bind(o.geometry);
      geos.set(o.geometry, 0);
      o.geometry.dispose = () => { geos.set(o.geometry, geos.get(o.geometry) + 1); orig(); };
    }
    for (const mat of [].concat(o.material ?? [])) {
      if (!mat || mats.has(mat)) continue;
      const orig = mat.dispose.bind(mat);
      mats.set(mat, 0);
      mat.dispose = () => { mats.set(mat, mats.get(mat) + 1); orig(); };
    }
  });
  const meshDisposes = new Map();
  for (const m of [...instancedParents, ...twins]) {
    const orig = m.dispose.bind(m);
    meshDisposes.set(m, 0);
    m.dispose = () => { meshDisposes.set(m, meshDisposes.get(m) + 1); orig(); };
  }
  assert.equal(twins.length, 6, '3 vehicle types + people + cows + village dogs each have a shadow twin');
  assert.equal(geos.size, 7, '6 instanced kinds + player dog');
  assert.equal(mats.size, 7);

  life.dispose();
  for (const count of geos.values()) assert.equal(count, 1, 'each geometry disposed once');
  for (const count of mats.values()) assert.equal(count, 1, 'each material disposed once');
  for (const m of twins) {
    assert.equal(meshDisposes.get(m), 1, 'shadow twin disposed once');
    assert.equal(m.parent, null, 'shadow twin detached from parent mesh');
  }
  for (const m of instancedParents) assert.equal(meshDisposes.get(m), 1, 'parent instanced mesh disposed once');
  assert.equal(life.group.children.length, 0);
  assert.equal(scene.children.includes(life.group), false);
  assert.equal(life.blockers(a.x, a.z), false);
  assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0, cars: 0, people: 0, cows: 0, dogs: 0 });

  assert.doesNotThrow(() => life.dispose());
  for (const count of geos.values()) assert.equal(count, 1);
  for (const count of mats.values()) assert.equal(count, 1);
  for (const m of twins) assert.equal(meshDisposes.get(m), 1);
});

function positionUniforms(material) {
  const fn = material?.positionNode?.shaderNode?.jsFunc;
  if (!fn) return [];
  const s = stack(), seen = new Set(), out = new Set();
  setCurrentStack(s);
  let root;
  try { root = fn(); } finally { setCurrentStack(null); }
  const walk = n => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (n.isUniformNode) out.add(n);
    for (const v of Object.values(n)) if (Array.isArray(v)) v.forEach(walk); else walk(v);
  };
  walk(root); walk(s);
  return [...out];
}

test('rig time uniform stays constant under lifeFreeze regardless of wall time and advances with the sim without freeze', () => {
  const prevWall = globalTime.value;
  try {
    const frozen = make({ lifeFreeze: 4, sound: 0 });
    const frozenClocks = frozen.group.children.map(m => positionUniforms(m.material)).filter(u => u.length > 0);
    assert.equal(frozenClocks.length, 3, 'people, cows and village dogs each read a rig clock');
    for (const list of frozenClocks) {
      assert.equal(list.length, 1);
      assert.notEqual(list[0], globalTime, 'rig must not read the global wall-clock TSL time');
      assert.equal(list[0].value, 0);
    }
    frozen.update(1 / 60, null);
    for (const [u] of frozenClocks) assert.ok(Math.abs(u.value - 4) < 1e-6);
    globalTime.value = prevWall + 123.45;
    for (let i = 0; i < 30; i++) frozen.update(.5, null);
    for (const [u] of frozenClocks) assert.ok(Math.abs(u.value - 4) < 1e-6, 'frozen rig clock stays constant');

    const live = make({ lifeFreeze: null, sound: 0 });
    const liveClocks = live.group.children.map(m => positionUniforms(m.material)).filter(u => u.length > 0);
    assert.equal(liveClocks.length, 3);
    for (const [u] of liveClocks) {
      assert.notEqual(u, globalTime);
      assert.equal(u.value, 0);
    }
    globalTime.value = prevWall + 250;
    for (const [u] of liveClocks) assert.equal(u.value, 0, 'wall time alone does not advance the rig clock');
    for (let i = 0; i < 120; i++) live.update(1 / 60, null);
    for (const [u] of liveClocks) assert.ok(Math.abs(u.value - live.actors.time) < .05 && u.value > 1.9);
  } finally {
    globalTime.value = prevWall;
  }
});

test('createLife places actors clear of initial vehicles (seed 45, density 2)', () => {
  const life = make({ lifeSeed: 45, lifeDensity: 2, sound: 0 });
  for (const a of life.actors.actors) {
    for (const v of life.traffic.vehicles) {
      const s = v.pilot.state, f = v.type.footprint, dx = a.x - s.x, dz = a.z - s.z;
      const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const d = Math.hypot(Math.max(0, Math.abs(dx * fx + dz * fz) - f.halfLength), Math.max(0, Math.abs(dx * fz - dz * fx) - f.halfWidth));
      assert.ok(d > a.r, `${a.kind} ${a.id} overlaps car ${v.id} at t=0 (${d.toFixed(3)} <= ${a.r})`);
    }
  }
});

test('an actor staying in view while the camera backs past draw distance is never alive and invisible in frame', () => {
  const life = make({ lifeDensity: 1, sound: 0 });
  const target = life.actors.actors.find(a => a.kind !== 'cow' && a.kind !== 'dog');
  const peopleMesh = life.group.children.find(m => m.geometry.getAttribute('pplXform'));
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  const isDrawnAt = (mesh, x, z) => {
    if (!mesh.visible) return false;
    const xf = mesh.geometry.getAttribute('pplXform');
    for (let i = 0; i < mesh.count; i++) if (Math.hypot(xf.getX(i) - x, xf.getZ(i) - z) < 1) return true;
    return false;
  };
  const isCasterAt = (mesh, x, z) => {
    const caster = mesh.children[0];
    if (!caster?.visible) return false;
    const xf = mesh.geometry.getAttribute('pplXform');
    for (let i = 0; i < caster.count; i++) if (Math.hypot(xf.getX(i) - x, xf.getZ(i) - z) < 1) return true;
    return false;
  };

  // Back the camera smoothly from 25 m to 420 m while keeping the target actor centred in frame.
  let seenBeyondDraw = false;
  for (let dist = 25; dist <= 420; dist += 15) {
    camera.position.set(target.x, 2, target.z + dist);
    camera.lookAt(target.x, 1, target.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    for (let k = 0; k < 4; k++) life.update(1 / 30, camera);
    const d = Math.hypot(target.x - camera.position.x, target.z - camera.position.z);
    if (d > ACTOR_DRAW_DISTANCE) {
      seenBeyondDraw = true;
      assert.equal(isDrawnAt(peopleMesh, target.x, target.z), true, `actor at ${d.toFixed(0)} m in view must still be drawn`);
      assert.equal(isCasterAt(peopleMesh, target.x, target.z), false, 'distant actor must not cast shadows');
    }
  }
  assert.ok(seenBeyondDraw, 'camera backed beyond ACTOR_DRAW_DISTANCE while keeping the actor in frame');

  // Turn the camera away while far: the out-of-view actor is culled and respawns closer out of view.
  const farX = target.x, farZ = target.z;
  camera.lookAt(camera.position.x, 1, camera.position.z + 100);
  camera.updateMatrixWorld();
  life.update(1 / 30, camera);
  assert.equal(isDrawnAt(peopleMesh, farX, farZ), false, 'once out of view past draw distance, the actor is no longer drawn');
});

test('view=street with player=dog: no person, cow or village dog walks through the idle dog standing on its path', () => {
  const params = { ...parseParams('?life=1&player=dog&view=street&lifeDensity=1&lifeSeed=1&sound=0'), lifeFreeze: null };
  const preset = streetView(osm.features, meta);
  // Mirror main.js: a named ?view= preset keeps the walker controller, the dog stands idle.
  const walkControls = { reset() {}, update() {} };
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(preset.x, preset.height, preset.z);
  camera.rotation.set(preset.pitch * Math.PI / 180, preset.yaw, 0, 'YXZ');
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const DOG_R = .3, STEPS = 12 * 60;
  const run = dogAt => {
    const life = make(params);
    life.player.place(dogAt.x, dogAt.z, 0);
    const track = [];
    for (let i = 0; i < STEPS; i++) {
      life.update(1 / 60, camera, walkControls);
      track.push(life.actors.actors.map(a => ({ id: a.id, kind: a.kind, x: a.x, z: a.z, r: a.r })));
    }
    return { life, track };
  };
  // Without the dog in the way (it stands 2 km off): pick a walking actor and a point of its path
  // 3..6 s in, away from the walker camera.
  const free = run({ x: preset.x + 2000, z: preset.z });
  let path = null;
  for (let k = 3 * 60; k < 6 * 60 && !path; k += 10) {
    for (const a of free.track[k]) {
      const a0 = free.track[k - 60].find(b => b.id === a.id);
      if (Math.hypot(a.x - a0.x, a.z - a0.z) > .8 && Math.hypot(a.x - camera.position.x, a.z - camera.position.z) > 20) { path = { id: a.id, kind: a.kind, x: a.x, z: a.z }; break; }
    }
  }
  assert.ok(path, 'an actor walks a path away from the camera');
  // The idle dog stands on that point: every actor keeps out of it, the chosen one does not freeze.
  const { life, track } = run(path);
  assert.equal(Math.hypot(life.player.state.x - path.x, life.player.state.z - path.z) < 1e-6, true, 'the dog stays where it was put');
  let closest = Infinity;
  for (const frame of track) {
    for (const a of frame) {
      const d = Math.hypot(a.x - path.x, a.z - path.z);
      assert.ok(d >= a.r + DOG_R - 1e-6, `${a.kind} ${a.id} walked into the idle dog (${d.toFixed(3)} m)`);
      if (a.id === path.id) closest = Math.min(closest, d);
    }
  }
  assert.ok(closest < 3, `the ${path.kind} came to the dog (${closest.toFixed(2)} m)`);
  const me = track.map(f => f.find(a => a.id === path.id));
  let walked = 0;
  for (let i = 1; i < me.length; i++) walked += Math.hypot(me[i].x - me[i - 1].x, me[i].z - me[i - 1].z);
  assert.ok(walked > 4, `the ${path.kind} goes round or turns back instead of freezing (${walked.toFixed(1)} m)`);
  life.dispose();
});

test('lifeDensity 0.1: no cars, yet the actors of actorCounts walk, block, draw, freeze and dispose; lifeDensity 0: nothing', () => {
  // actorCounts(0.1) rounds to one person, no cows (0.4 rounds to 0, so no minimum herd) and no dog.
  const counts = actorCounts(.1);
  assert.deepEqual([counts.people, counts.cows, counts.dogs], [1, 0, 0]);
  const life = make({ lifeDensity: .1, player: 'dog', sound: 0 });
  assert.equal(life.traffic, null);
  const s0 = life.stats();
  assert.deepEqual([s0.cars, s0.people, s0.cows, s0.dogs], [0, 1, 0, 0]);
  assert.equal(s0.actors, 1 + 1, 'the player dog and the person');
  const names = life.group.children.map(m => m.name);
  assert.ok(names.includes('life people') && !names.some(n => n.startsWith('life vehicles')), names.join(', '));
  const person = life.actors.actors[0], start = { x: person.x, z: person.z };
  assert.equal(life.blockers(person.x, person.z), true, 'the person blocks the player');
  // The walker looks down the start view: the person walks and is drawn.
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000), spawn = meta.defaultSpawn;
  camera.position.set(spawn.x, 1.6, spawn.z);
  camera.lookAt(spawn.x - Math.sin(1.75), 1.6, spawn.z - Math.cos(1.75));
  camera.updateMatrixWorld();
  const walker = { reset() {}, update() {} };
  for (let i = 0; i < 4 * 60; i++) life.update(1 / 60, camera, walker);
  assert.ok(life.actors.time > 3.9, 'the actors run without a fleet');
  assert.ok(Math.hypot(person.x - start.x, person.z - start.z) > 1, 'the person walked');
  const people = life.group.children.find(m => m.name === 'life people');
  assert.ok(people.visible && people.count === 1);
  assert.equal(life.blockers(person.x, person.z), true);
  // lifeFreeze holds the actors (and their rig clock) at the freeze time.
  const f1 = make({ lifeDensity: .1, lifeFreeze: 4 }), f2 = make({ lifeDensity: .1, lifeFreeze: 4 });
  f1.update(1 / 60, camera, walker); f2.update(1 / 60, camera, walker);
  const snap = l => [l.actors.time, ...l.actors.actors.flatMap(a => [a.x, a.z])];
  assert.ok(Math.abs(f1.actors.time - 4) < .05);
  assert.deepEqual(snap(f1), snap(f2));
  const held = snap(f1);
  for (let i = 0; i < 60; i++) f1.update(1 / 60, camera, walker);
  assert.deepEqual(snap(f1), held);
  // WebGL2 halving keeps the one person (0.7 rounds to 1).
  assert.equal(make({ lifeDensity: .1, forceWebGL: true }).stats().people, actorCounts(.1, { webgl: true }).people);
  life.dispose();
  assert.equal(life.group.children.length, 0);
  assert.equal(life.blockers(person.x, person.z), false);
  assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0, cars: 0, people: 0, cows: 0, dogs: 0 });
  assert.doesNotThrow(() => life.update(1 / 60, camera, walker));
  // lifeDensity 0: no layer at all, the player dog alone.
  const none = make({ lifeDensity: 0, player: 'dog' });
  assert.equal(none.actors, null);
  assert.equal(none.traffic, null);
  assert.deepEqual(none.group.children.map(m => m.name), ['life dogs']);
  none.update(1 / 60, camera, walker);
  assert.equal(none.blockers(spawn.x, spawn.z), false);
});
