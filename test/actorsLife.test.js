import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { stack, setCurrentStack, time as globalTime } from 'three/tsl';
import { createLife } from '../src/life/index.js';
import { osm, meta, rects, fences, railings } from './actorsWorld.js';
import { SHADOW_LAYER } from '../src/village/shadowMerge.js';
import { ACTOR_DRAW_DISTANCE, VEHICLE_DRAW_DISTANCE, SHADOW_DISTANCE } from '../src/life/cull.js';
import { parseParams } from '../src/params.js';
import { streetView } from '../src/views.js';
import { actorCounts } from '../src/life/actors/kinds.js';

const houses = { rects, fenceColliders: fences, railings };
const base = { life: 1, lifeDensity: 1, lifeSeed: 1, lifeFreeze: null };
const flat = () => 0, noModel = () => null;
const make = (params, extra = {}) => createLife({ params: { ...base, ...params }, meta, osm, houses, ground: flat, loadDogModel: noModel, ...extra });

// Instances a life kind draws over its levels of detail (the far mesh and its ' lod' children).
const drawnCount = m => m.count * (m.layers.mask ? 1 : 0) + m.children.filter(c => c.name.includes(' lod')).reduce((n, c) => n + c.count, 0);
const levelMeshes = m => [m, ...m.children.filter(c => c.name.includes(' lod'))];

test('life=1 with houses: 14 people, 4 cows, 3 dogs and 4 cars at density 1, one mesh per kind, at most 9 meshes', () => {
  const life = make({ player: 'dog' });
  const s = life.stats();
  assert.deepEqual([s.people, s.cows, s.dogs, s.cars], [14, 4, 3, 4]);
  assert.equal(s.actors, 1 + 4 + 21 + 3);
  const names = life.group.children.map(o => o.name);
  for (const n of ['life people', 'life cows', 'life village dogs', 'life dogs']) assert.ok(names.includes(n), n);
  assert.ok(s.meshes <= 10 && s.meshes === life.group.children.length); // + the contact shadows
  // The player dog casts its own shadow; every other kind casts through its shadow twin (SHADOW_LAYER).
  for (const m of life.group.children) {
    if (m.name === 'life contact shadows') { assert.ok(m.isInstancedMesh && !m.castShadow && !m.children.length); continue; }
    assert.ok(m.isInstancedMesh && m.receiveShadow, m.name);
    if (m.name === 'life dogs') { assert.ok(m.castShadow); continue; }
    const twin = m.children[0];
    assert.ok(!m.castShadow && twin?.isInstancedMesh && twin.castShadow && twin.layers.mask === 1 << SHADOW_LAYER, m.name);
    if (m.name.startsWith('life vehicles')) {
      // Vehicles: far mesh, its shadow twin and a near mesh (vehicles/mesh.js); each has its own
      // instance buffer, the twin draws the far mesh's vertex data.
      const near = m.children[1];
      assert.ok(near?.isInstancedMesh && !near.castShadow && near.layers.mask === m.layers.mask && near.material === m.material, m.name);
      assert.ok(twin.geometry.attributes.position.data === m.geometry.attributes.position.data && twin.material === m.material && twin.count <= m.count + near.count, m.name);
      continue;
    }
    // Kinds with levels of detail (instanced.js): the twin draws the far model with its own buffer.
    if (m.children.some(c => c.name.includes(' lod'))) {
      assert.ok(twin.geometry.attributes.position.data === m.geometry.attributes.position.data && twin.material === m.material && twin.count <= drawnCount(m), m.name);
      continue;
    }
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
  assert.ok(people.visible && drawnCount(people) === 14 && Number.isFinite(people.children[0].boundingSphere.center.x));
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
  const persons = life.actors.actors.filter(a => a.kind !== 'cow' && a.kind !== 'dog' && a.kind !== 'horse');
  assert.equal(drawnCount(people), near(persons, ACTOR_DRAW_DISTANCE));
  assert.equal(people.children[0].count, near(persons, SHADOW_DISTANCE));
  assert.ok(drawnCount(people) > people.children[0].count && people.children[0].count > 0);
  const cars = life.group.children.filter(m => m.name.startsWith('life vehicles')).reduce((n, m) => n + m.count, 0);
  assert.equal(cars, near(life.traffic.vehicles.map(v => v.pilot.state), VEHICLE_DRAW_DISTANCE));
  // The twin's sphere holds only the casters: much smaller than the drawn set's.
  assert.ok(people.children[0].boundingSphere.radius < Math.max(...levelMeshes(people).map(m => m.boundingSphere.radius)) + 50);
  // 3 km away (frozen, nothing moves): every mesh hidden, no draw at all.
  look(spawn.x + 3000, spawn.z);
  // (The contact shadows have no twin and fade out by 80 m.)
  assert.ok(life.group.children.every(m => !m.visible && (!m.children[0] || !m.children[0].visible)));
  // Back: drawn again, the same counts.
  look(spawn.x, spawn.z);
  assert.equal(drawnCount(people), near(persons, ACTOR_DRAW_DISTANCE));
});

test('life.dispose disposes people, cows, village dogs, vehicles and their shadow twins, and is idempotent', () => {
  const scene = new THREE.Scene();
  const life = make({ player: 'dog', sound: 0 });
  scene.add(life.group);
  const a = life.actors.actors[0];
  assert.equal(life.blockers(a.x, a.z), true);
  const geos = new Map(), mats = new Map(), instancedParents = [], twins = [], coats = [];
  life.group.traverse(o => {
    if (!o.isMesh) return;
    // The player dog's coat shells are a child of the dog mesh, not a shadow twin.
    if (o.name === 'life dog coat') coats.push(o);
    else if (o.parent?.isInstancedMesh) { twins.push(o); instancedParents.push(o.parent); }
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
  for (const m of new Set([...instancedParents, ...twins])) {
    const orig = m.dispose.bind(m);
    meshDisposes.set(m, 0);
    m.dispose = () => { meshDisposes.set(m, meshDisposes.get(m) + 1); orig(); };
  }
  // 3 vehicle types + people + cows + village dogs + horses each have a shadow twin; the vehicle
  // types also a near mesh (vehicles/mesh.js).
  assert.equal(twins.length, 17, 'shadow twins, the vehicles\' near meshes, the people\'s and the horses\' near and mid levels');
  // The player's coat is shading on the dog mesh, no shell mesh (FUR_SHELLS 0).
  assert.equal(coats.length, 0, 'the player dog draws no coat shells');
  assert.equal(geos.size, 27, '7 instanced kinds (vehicles, people, cows three each: far, near, shadow; people, cows and horses a mid level too, horses a near one; village dogs far, near, shadow) + player dog + contact shadows, the horses\' contact shadows apart');
  assert.equal(mats.size, 10);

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
  assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0, cars: 0, people: 0, cows: 0, dogs: 0, horses: 0 });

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
    assert.equal(frozenClocks.length, 4, 'people, cows, village dogs and horses each read a rig clock');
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
    assert.equal(liveClocks.length, 4);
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
    for (const m of levelMeshes(mesh)) {
      const xf = m.geometry.getAttribute('pplXform');
      if (m.layers.mask) for (let i = 0; i < m.count; i++) if (Math.hypot(xf.getX(i) - x, xf.getZ(i) - z) < 1) return true;
    }
    return false;
  };
  const isCasterAt = (mesh, x, z) => {
    const caster = mesh.children[0];
    if (!caster?.visible) return false;
    const xf = caster.geometry.getAttribute('pplXform');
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

test('view=street with player=dog: the hidden idle dog at the real start holds up no person, cow or village dog (5 min)', () => {
  // main.js: a named ?view= preset keeps the walker controller; the dog stays idle at meta.defaultSpawn
  // (on the main street axis at the T junction), where people and village dogs cross the road.
  const q = '&view=street&lifeDensity=2&lifeSeed=13&sound=0';
  const withDog = make({ ...parseParams(`?life=1&player=dog${q}`), lifeFreeze: null });
  const alone = make({ ...parseParams(`?life=1${q}`), lifeFreeze: null });
  const preset = streetView(osm.features, meta, { rects, fences });
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(preset.x, preset.height, preset.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(THREE.MathUtils.degToRad(preset.pitch), THREE.MathUtils.degToRad(preset.yaw), 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const walker = { reset() {}, update() {} }, spawn = meta.defaultSpawn, DOG_R = .3;
  assert.equal(Boolean(withDog.createControls && !preset), false, 'the preset keeps the walker');
  const crossed = new Set(), kinds = new Set(withDog.actors.actors.map(a => a.kind === 'cow' || a.kind === 'dog' ? a.kind : 'person'));
  for (let i = 0; i < 5 * 60 * 60; i++) {
    withDog.update(1 / 60, camera, walker);
    alone.update(1 / 60, camera, walker);
    assert.equal(Math.hypot(withDog.player.state.x - spawn.x, withDog.player.state.z - spawn.z) < 1e-6, true, 'the idle dog stays at the start');
    const a = withDog.actors.actors, b = alone.actors.actors;
    // Every person, cow and village dog moves exactly as without the idle dog.
    assert.equal(a.length, b.length, `t=${(i / 60).toFixed(1)} s`);
    for (let k = 0; k < a.length; k++) {
      if (a[k].id !== b[k].id || a[k].x !== b[k].x || a[k].z !== b[k].z) assert.fail(`${a[k].kind} ${a[k].id} differs at t=${(i / 60).toFixed(1)} s`);
      if (Math.hypot(a[k].x - spawn.x, a[k].z - spawn.z) < a[k].r + DOG_R) crossed.add(a[k].kind === 'dog' ? 'dog' : a[k].kind === 'cow' ? 'cow' : 'person');
    }
  }
  assert.deepEqual([...kinds].sort(), ['cow', 'dog', 'person']);
  // People and village dogs walk right through the spot where the hidden dog stands.
  assert.ok(crossed.has('person') && crossed.has('dog'), [...crossed].join(', '));
  withDog.dispose(); alone.dispose();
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
  assert.ok(people.visible && drawnCount(people) === 1);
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
  // WebGL2 halving without a fleet: at 0.12 (no cars yet) 2 people on WebGPU (1.68 rounds up),
  // 1 on WebGL2 (0.84), forced or by the automatic fallback.
  const sparse = [make({ lifeDensity: .12 }), make({ lifeDensity: .12, forceWebGL: true }), make({ lifeDensity: .12, forceWebGL: false }, { renderer: { backend: new THREE.WebGLBackend() } })];
  assert.ok(sparse.every(l => l.traffic === null));
  assert.deepEqual(sparse.map(l => l.stats().people), [2, 1, 1]);
  for (const l of sparse) l.dispose();
  life.dispose();
  assert.equal(life.group.children.length, 0);
  assert.equal(life.blockers(person.x, person.z), false);
  assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0, cars: 0, people: 0, cows: 0, dogs: 0, horses: 0 });
  assert.doesNotThrow(() => life.update(1 / 60, camera, walker));
  // lifeDensity 0: no layer at all, the player dog alone.
  const none = make({ lifeDensity: 0, player: 'dog' });
  assert.equal(none.actors, null);
  assert.equal(none.traffic, null);
  assert.deepEqual(none.group.children.map(m => m.name), ['life dogs', 'life contact shadows']);
  none.update(1 / 60, camera, walker);
  assert.equal(none.blockers(spawn.x, spawn.z), false);
});
