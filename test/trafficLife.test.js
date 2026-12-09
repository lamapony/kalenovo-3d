import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { startAhead } from '../src/life/traffic/lanePilot.js';
import { createTraffic } from '../src/life/traffic/traffic.js';
import { createLife } from '../src/life/index.js';
import { parseParams } from '../src/params.js';
import { birdView, streetView } from '../src/views.js';
import { parseHeightmap } from '../src/heightfield.js';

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

test('createLife builds the lane graph only with life=1 or lifeDebug=lanes, and only with osm', () => {
  assert.equal(createLife({ params: { life: 0 }, meta, osm }).graph, null);
  assert.equal(createLife({ params: { ...base }, meta }).graph, null);
  const debug = createLife({ params: { life: 0, lifeDebug: 'lanes' }, meta, osm });
  assert.equal(debug.graph.edges.length, 10);
  assert.equal(debug.group.children.length, 0, 'no vehicle without life=1');
  assert.deepEqual(createLife({ params: { life: 0 }, meta, osm }).stats(), { enabled: false, meshes: 0, actors: 0 });
});

test('life=1 (walker): four vehicles at density 1 (six at 2), the first ahead of the start view; density 0: none', () => {
  const life = createLife({ params: { ...base, sound: 0 }, meta, osm, ground: flat });
  assert.equal(life.stats().enabled, true);
  assert.equal(life.stats().actors, 4);
  const first = life.traffic.vehicles[0].pilot.state;
  const dist = Math.hypot(first.x - view.x, first.z - view.z);
  assert.ok(dist > 35 && dist < 95 && ((first.x - view.x) * view.fx + (first.z - view.z) * view.fz) / dist > Math.cos(.8));
  const typeMesh = new Map();
  assertDrawnCoverage(life, typeMesh);
  assert.ok(life.group.children.filter(o => o.isInstancedMesh).every(m => !m.castShadow && m.receiveShadow && m.children[0]?.isInstancedMesh && m.children[0].castShadow));

  const dense = createLife({ params: { ...base, lifeDensity: 2, sound: 0 }, meta, osm, ground: flat });
  assert.equal(dense.stats().actors, 6);
  assertDrawnCoverage(dense, new Map());
  const none = createLife({ params: { ...base, lifeDensity: 0 }, meta, osm, ground: flat });
  assert.deepEqual(none.stats(), { enabled: true, meshes: 0, actors: 0 });
  assert.equal(none.blockers(spawn.x, spawn.z), false);
  // Runs with the walker's camera as the obstacle and keeps every active car drawn.
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(spawn.x, 1.6, spawn.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  for (let i = 0; i < 600; i++) life.update(1 / 60, camera);
  assertDrawnCoverage(life, typeMesh);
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

function assertDrawnCoverage(life, typeMesh) {
  const meshes = life.group.children.filter(o => o.isInstancedMesh);
  const drawn = [];
  for (const m of meshes) {
    assert.equal(m.visible, m.count > 0);
    if (!m.visible) continue;
    assert.ok(Number.isFinite(m.boundingSphere.center.x));
    const xform = m.geometry.getAttribute('carXform');
    const tilt = m.geometry.getAttribute('carTilt');
    for (let i = 0; i < m.count; i++) {
      const x = xform.getX(i), z = xform.getZ(i), scale = tilt.getZ(i);
      assert.ok(Number.isFinite(x) && Number.isFinite(z) && scale > 0);
      drawn.push({ mesh: m, x, z, used: false });
    }
  }
  const active = life.traffic.vehicles;
  assert.equal(drawn.length, active.length, 'drawn instances equal active cars');
  const activeByType = new Map();
  for (const v of active) {
    const t = v.type.name;
    activeByType.set(t, (activeByType.get(t) ?? 0) + 1);
    const s = v.pilot.state;
    const hit = drawn.find(d => !d.used && Math.hypot(d.x - s.x, d.z - s.z) < 1e-3);
    assert.ok(hit, `active ${t} car ${v.id} has a visible drawn instance`);
    hit.used = true;
    const expected = typeMesh.get(t);
    if (expected) assert.equal(hit.mesh, expected, `${t} stays on one representation`);
    else {
      assert.ok(![...typeMesh.values()].includes(hit.mesh), 'each vehicle type has its own representation');
      typeMesh.set(t, hit.mesh);
    }
  }
  for (const [t, m] of typeMesh) {
    const count = activeByType.get(t) ?? 0;
    assert.equal(m.count, count, `drawn instances of ${t} equal active cars of ${t}`);
    assert.equal(m.visible, count > 0, `representation of ${t} visible only while active`);
  }
}

test('small fleet (1 and 2 cars): every active car stays visibly represented across despawn/spawn cycles', () => {
  // Camera off the road so cars circulate freely through despawn/spawn replacements.
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(spawn.x, 1.6, spawn.z + 20);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(.05, START_YAW, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  for (const [density, max] of [[.25, 1], [.5, 2]]) {
    const life = createLife({ params: { ...base, lifeDensity: density, lifeSeed: 1, sound: 0 }, meta, osm, ground: flat });
    assert.equal(life.traffic.vehicles.length, max);
    const typeMesh = new Map(), seenIds = new Set(), seenTypes = new Set();
    assertDrawnCoverage(life, typeMesh);
    for (const v of life.traffic.vehicles) { seenIds.add(v.id); seenTypes.add(v.type.name); }
    for (let i = 0; i < 4000; i++) {
      life.update(.25, camera);
      assert.ok(life.traffic.vehicles.length <= max);
      assertDrawnCoverage(life, typeMesh);
      for (const v of life.traffic.vehicles) { seenIds.add(v.id); seenTypes.add(v.type.name); }
    }
    assert.ok(seenIds.size >= max + 3, `fleet ${max}: expected multiple replacements, saw ${seenIds.size} cars`);
    assert.equal(seenTypes.size, life.traffic.types.length, `fleet ${max}: expected every vehicle type, saw ${[...seenTypes].join(', ')}`);
  }
  const tiny = createLife({ params: { ...base, lifeDensity: .1, sound: 0 }, meta, osm, ground: flat });
  assert.equal(tiny.traffic, null);
  assert.deepEqual(tiny.stats(), { enabled: true, meshes: 0, actors: 0 });
});

function stoppedAhead(v, target, radius) {
  const s = v.pilot.state;
  const halfL = v.pilot.config.wheelbase / 2 + v.pilot.config.overhang;
  const along = (target.x - s.x) * Math.sin(s.heading) + (target.z - s.z) * Math.cos(s.heading);
  assert.equal(s.speed, 0);
  assert.ok(s.blocked);
  assert.ok(along > halfL + radius + 1.8 && along < halfL + radius + 2.2, `stopped ${along.toFixed(2)} m short of target`);
}

// A point `side` metres to the right of the lane point p (outside the car's corridor for side >= 3).
const aside = (p, side) => ({ x: p.x + Math.cos(p.heading) * side, z: p.z - Math.sin(p.heading) * side });

test('view=street and view=bird with player=dog: car stops for the idle dog in its lane and for the active walker, not for the dog beside the road', () => {
  const dem = read('dem-info.json');
  const rawFar = fs.readFileSync(new URL(`../public/data/${dem.far.file}`, import.meta.url));
  const far = parseHeightmap(rawFar.buffer.slice(rawFar.byteOffset, rawFar.byteOffset + rawFar.byteLength), dem.far.gridSize);
  const presets = { street: streetView(osm.features, meta), bird: birdView(far, dem.far) };

  for (const name of ['street', 'bird']) {
    const params = parseParams(`?life=1&player=dog&view=${name}&lifeDensity=0.25&lifeSeed=1&sound=0`);
    const preset = presets[params.view];
    assert.ok(preset, `${name} preset resolved`);
    const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel });
    // Mirror main.js: named ?view= presets keep the walker controller, leaving the dog idle.
    const useDog = Boolean(life.createControls && (params.camera || !preset));
    assert.equal(useDog, false, `${name} preset gives control to the walker`);
    const walkControls = { reset() {}, update() {} };

    const v = life.traffic.vehicles[0];
    const pDog = v.pilot.pointAt(25), pWalker = v.pilot.pointAt(55);
    life.player.place(pDog.x, pDog.z, 0);
    const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
    camera.position.set(pWalker.x, preset.height, pWalker.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // The idle dog stands in the lane: the car stops in front of it and keeps waiting.
    for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, walkControls);
    stoppedAhead(v, life.player.state, .3);

    // The dog steps beside the road: the car drives past it and stops before the walker camera.
    const off = aside(pDog, 4);
    life.player.place(off.x, off.z, 0);
    for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, walkControls);
    assert.ok(Math.hypot(v.pilot.state.x - pDog.x, v.pilot.state.z - pDog.z) > 15, `${name}: car passed the dog beside the road`);
    stoppedAhead(v, camera.position, .35);
  }
});

test('idle dog beside the lane from the start: the car drives by it to the walker', () => {
  const params = parseParams('?life=1&player=dog&view=street&lifeDensity=0.25&lifeSeed=1&sound=0');
  const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel });
  const walkControls = { reset() {}, update() {} };
  const v = life.traffic.vehicles[0];
  const pDog = v.pilot.pointAt(25), pWalker = v.pilot.pointAt(55), off = aside(pDog, 3);
  life.player.place(off.x, off.z, 0);
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(pWalker.x, 1.6, pWalker.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  let minSpeedNearDog = Infinity;
  for (let i = 0; i < 35 * 60; i++) {
    life.update(1 / 60, camera, walkControls);
    const s = v.pilot.state;
    if (Math.hypot(s.x - pDog.x, s.z - pDog.z) < 8) minSpeedNearDog = Math.min(minSpeedNearDog, s.speed);
  }
  assert.ok(minSpeedNearDog > 2, `kept driving past the dog (min ${minSpeedNearDog.toFixed(2)} m/s)`);
  stoppedAhead(v, camera.position, .35);
});

test('lifeFreeze with the dog model still loading: the frozen car stands before the idle dog', () => {
  const params = parseParams('?life=1&player=dog&view=street&lifeDensity=1&lifeSeed=2&lifeFreeze=15&sound=0');
  const life = createLife({ params, meta, osm, ground: flat, loadDogModel: () => new Promise(() => {}) });
  const v = life.traffic.vehicles[0];
  const pDog = v.pilot.pointAt(25);
  life.player.place(pDog.x, pDog.z, 0);
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(spawn.x, 1.6, spawn.z - 150);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  for (let i = 0; i < 3; i++) life.update(1 / 60, camera, { reset() {}, update() {} });
  stoppedAhead(v, life.player.state, .3);
});

test('a car standing for the idle dog honks (sound on, after a user gesture)', () => {
  const prevWindow = globalThis.window, prevAudio = globalThis.AudioContext;
  const win = new EventTarget();
  let oscillators = 0;
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = extra => ({ connect: n => n, disconnect() {}, ...extra });
  class FakeAudioContext {
    state = 'running'; currentTime = 0; destination = node();
    createGain() { return node({ gain: param() }); }
    createBiquadFilter() { return node({ type: '', frequency: param(), Q: param() }); }
    createOscillator() { oscillators++; return node({ type: '', frequency: param(), start() {}, stop() {} }); }
    close() { this.state = 'closed'; }
  }
  globalThis.window = win;
  globalThis.AudioContext = FakeAudioContext;
  try {
    const params = parseParams('?life=1&player=dog&view=street&lifeDensity=0.25&lifeSeed=1&sound=1');
    const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel });
    const walkControls = { reset() {}, update() {} };
    const v = life.traffic.vehicles[0];
    const pDog = v.pilot.pointAt(25), pWalker = v.pilot.pointAt(55);
    life.player.place(pDog.x, pDog.z, 0);
    const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
    camera.position.set(pWalker.x, 1.6, pWalker.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    win.dispatchEvent(new Event('pointerdown'));
    for (let i = 0; i < 15 * 60; i++) life.update(1 / 60, camera, walkControls);
    stoppedAhead(v, life.player.state, .3);
    assert.ok(oscillators > 0, 'the waiting car honked at the dog');
    life.dispose();
  } finally {
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
    if (prevAudio === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = prevAudio;
  }
});

test('switching the active controller at runtime switches which player stops the car', () => {
  const params = parseParams('?life=1&player=dog&lifeDensity=0.25&lifeSeed=1&sound=0');
  const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel });
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  const dogControls = life.createControls(camera, null, { doc: null, win: null });
  const walkControls = { reset() {}, update() {} };

  const v = life.traffic.vehicles[0];
  const p1 = v.pilot.pointAt(25), p2 = v.pilot.pointAt(55);
  life.player.place(p1.x, p1.z, 0);
  camera.position.set(p2.x, 1.6, p2.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  // Dog controlled: stops before the dog at p1.
  for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, dogControls);
  stoppedAhead(v, life.player.state, .3);

  // Switch to walker at runtime: the now-idle dog still stands in the lane, so the car keeps waiting.
  for (let i = 0; i < 5 * 60; i++) life.update(1 / 60, camera, walkControls);
  stoppedAhead(v, life.player.state, .3);
  // The idle dog steps beside the road: the car drives past and stops before the walker at p2.
  const off = aside(p1, 4);
  life.player.place(off.x, off.z, 0);
  for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, walkControls);
  assert.ok(Math.hypot(v.pilot.state.x - p1.x, v.pilot.state.z - p1.z) > 15, 'car left the idle dog behind');
  stoppedAhead(v, camera.position, .35);

  // Switch back to dog at runtime (dog 30 m ahead, walker camera still right in front): drives past camera to dog.
  const p3 = v.pilot.pointAt(30);
  life.player.place(p3.x, p3.z, 0);
  for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, dogControls);
  assert.ok(Math.hypot(v.pilot.state.x - p2.x, v.pilot.state.z - p2.z) > 15, 'car left the inactive walker camera behind');
  stoppedAhead(v, life.player.state, .3);
});

test('life.dispose removes listeners, closes horn AudioContext, disposes geometries/materials, removes meshes, and is idempotent', async () => {
  const prevWindow = globalThis.window, prevAudio = globalThis.AudioContext;
  const listeners = new Map();
  let addedCount = 0;
  const fakeWindow = {
    addEventListener(e, fn) {
      addedCount++;
      if (!listeners.has(e)) listeners.set(e, new Set());
      listeners.get(e).add(fn);
    },
    removeEventListener(e, fn) {
      listeners.get(e)?.delete(fn);
      if (listeners.get(e)?.size === 0) listeners.delete(e);
    },
    fire(e) { for (const fn of [...(listeners.get(e) ?? [])]) fn(); },
  };
  const contexts = [];
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.closed = 0; contexts.push(this); }
    close() { this.closed++; this.state = 'closed'; return Promise.resolve(); }
  }
  const spyDisposes = root => {
    const geos = new Map(), mats = new Map();
    root.traverse(o => {
      if (!o.isMesh) return;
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
    return { geos, mats };
  };

  globalThis.window = fakeWindow;
  globalThis.AudioContext = FakeAudioContext;
  try {
    // 1. Dispose after a user gesture created the AudioContext (dog + vehicles in a scene).
    const scene = new THREE.Scene();
    let resolveDog;
    const pendingDog = new Promise(r => { resolveDog = r; });
    const life = createLife({ params: { ...base, player: 'dog', sound: 1 }, meta, osm, ground: flat, loadDogModel: () => pendingDog });
    scene.add(life.group);
    assert.ok(addedCount > 0, 'listeners were registered');
    assert.ok(life.group.children.length >= 4);
    const { geos, mats } = spyDisposes(life.group);
    assert.ok(geos.size >= 4 && mats.size >= 4);

    fakeWindow.fire('pointerdown');
    assert.equal(contexts.length, 1);

    life.dispose();
    assert.equal(listeners.size, 0, 'every added listener removed');
    assert.equal(contexts[0].closed, 1, 'audio context closed');
    for (const count of geos.values()) assert.equal(count, 1, 'each geometry disposed once');
    for (const count of mats.values()) assert.equal(count, 1, 'each material disposed once');
    assert.equal(life.group.children.length, 0, 'all meshes removed from life group');
    assert.equal(scene.children.includes(life.group), false, 'life group removed from scene');
    assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0 });

    // Calling dispose twice (and update/blockers afterwards) is safe and idempotent.
    assert.doesNotThrow(() => life.dispose());
    assert.equal(contexts[0].closed, 1);
    for (const count of geos.values()) assert.equal(count, 1);
    for (const count of mats.values()) assert.equal(count, 1);
    assert.doesNotThrow(() => life.update(1 / 60, null));
    assert.equal(life.blockers(spawn.x, spawn.z), false);

    // Late dog model settlement after dispose does not throw or re-add meshes.
    resolveDog(null);
    await life.ready;
    assert.equal(life.group.children.length, 0);

    // 2. Dispose before any gesture: listeners removed, no AudioContext created.
    const beforeGesture = createLife({ params: { ...base, sound: 1 }, meta, osm, ground: flat });
    assert.ok(listeners.size > 0);
    beforeGesture.dispose();
    assert.equal(listeners.size, 0);
    assert.equal(contexts.length, 1);
    assert.doesNotThrow(() => beforeGesture.dispose());

    // 3. Disabled life layer: dispose is safe and idempotent.
    const off = createLife({ params: { life: 0 }, meta, osm });
    assert.doesNotThrow(() => { off.dispose(); off.dispose(); });
  } finally {
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
    if (prevAudio === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = prevAudio;
  }
});
