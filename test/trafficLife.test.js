import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { startAhead } from '../src/life/traffic/lanePilot.js';
import { createTraffic } from '../src/life/traffic/traffic.js';
import { createSoundEngine } from '../src/audio/engine.js';
import { createLife } from '../src/life/index.js';
import { dogPlays, parseParams } from '../src/params.js';
import { birdView, streetView } from '../src/views.js';
import { parseHeightmap } from '../src/heightfield.js';
import { rects as houseRects, fences as houseFences } from './actorsWorld.js';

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
  // Every vehicle mesh casts through its shadow twin; the contact shadows neither cast nor receive.
  assert.ok(life.group.children.filter(o => o.isInstancedMesh && o.name !== 'life contact shadows').every(m => !m.castShadow && m.receiveShadow && m.children[0]?.isInstancedMesh && m.children[0].castShadow));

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
  assert.deepEqual(life.stats(), { enabled: true, meshes: 5, actors: 5 }); // + contact shadows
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
  const meshes = life.group.children.filter(o => o.isInstancedMesh && o.name !== 'life contact shadows');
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

// The player dog as drawn: visible instances of the player's dog mesh with a scale above 0
// (only 'life dogs': the village dogs and cows share the lifeTilt layout).
function dogDrawn(life) {
  return life.group.children.some(m => {
    const tilt = m.isInstancedMesh && m.name === 'life dogs' && m.geometry.getAttribute('lifeTilt');
    if (!tilt || !m.visible) return false;
    for (let i = 0; i < m.count; i++) if (tilt.getZ(i) > 0) return true;
    return false;
  });
}

// The view presets as main.js resolves them, and a walker camera standing there.
function presetViews() {
  const dem = read('dem-info.json');
  const rawFar = fs.readFileSync(new URL(`../public/data/${dem.far.file}`, import.meta.url));
  const far = parseHeightmap(rawFar.buffer.slice(rawFar.byteOffset, rawFar.byteOffset + rawFar.byteLength), dem.far.gridSize);
  return { street: streetView(osm.features, meta, { rects: houseRects, fences: houseFences }), bird: birdView(far, dem.far) };
}
function presetCamera(preset) {
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(preset.x, preset.height, preset.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(THREE.MathUtils.degToRad(preset.pitch), THREE.MathUtils.degToRad(preset.yaw), 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

// A fake WebAudio context counting the oscillators the horn starts (one per beep), behind the
// shared sound engine main.js passes to createLife (src/audio/engine.js).
function withFakeAudio(run) {
  const win = new EventTarget(), heard = { oscillators: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = extra => ({ connect: n => n, disconnect() {}, ...extra });
  class FakeAudioContext {
    state = 'running'; currentTime = 0; destination = node();
    createGain() { return node({ gain: param() }); }
    createBiquadFilter() { return node({ type: '', frequency: param(), Q: param() }); }
    createOscillator() { heard.oscillators++; return node({ type: '', frequency: param(), start() {}, stop() {} }); }
    close() { this.state = 'closed'; }
  }
  const sound = createSoundEngine({ win, doc: null, Ctx: FakeAudioContext, storage: null });
  sound.start();
  try { return run(win, heard, sound); } finally { sound.dispose(); }
}

test('player=dog with view=street|bird at the real start: the idle dog is hidden and no car jams at the spawn (density 1 and 2, seeds 1..3, 5 min)', () => {
  const presets = presetViews();
  const walkControls = { reset() {}, update() {} };
  for (const name of ['street', 'bird']) for (const density of [1, 2]) for (const seed of [1, 2, 3]) {
    const label = `${name} density ${density} seed ${seed}`;
    withFakeAudio((win, heard, sound) => {
      const params = parseParams(`?life=1&player=dog&view=${name}&lifeDensity=${density}&lifeSeed=${seed}&sound=1`);
      const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel, sound });
      // main.js: a named ?view= preset keeps the walker; the dog stays at the real start point.
      assert.ok(presets[params.view]);
      assert.equal(Boolean(life.createControls && dogPlays(params)), false);
      assert.ok(Math.hypot(life.player.state.x - spawn.x, life.player.state.z - spawn.z) < .01, `${label}: dog at the start`);
      const camera = presetCamera(presets[params.view]);
      win.dispatchEvent(new Event('pointerdown'));
      const standing = new Map(), passed = new Set();
      let longest = 0, honkNearSpawn = 0;
      for (let i = 0; i < 300 * 10; i++) {
        const before = heard.oscillators;
        life.update(.1, camera, walkControls);
        assert.equal(dogDrawn(life), false, `${label}: idle dog drawn at ${i / 10} s`);
        for (const v of life.traffic.vehicles) {
          const s = v.pilot.state, near = Math.hypot(s.x - spawn.x, s.z - spawn.z);
          const t = Math.abs(s.speed) < .05 ? (standing.get(v) ?? 0) + .1 : 0;
          standing.set(v, t);
          if (near < 30) longest = Math.max(longest, t);
          if (near < 4) passed.add(v.id);
          // A car honks after 3 s standing: never at the empty start point.
          if (heard.oscillators > before && near < 15 && t >= 3) honkNearSpawn++;
        }
      }
      assert.ok(longest < 60, `${label}: a car stood ${longest.toFixed(1)} s near the spawn`);
      assert.ok(passed.size >= 1, `${label}: no car drove over the start point`);
      assert.equal(honkNearSpawn, 0, `${label}: a car honked at the start point`);
      if (name === 'bird') assert.equal(heard.oscillators, 0, `${label}: horn with the walker high above`);
      life.dispose();
    });
  }
});

test('view=street with life=1: cars pass the still walker on the verge without stopping or honking, unlike on the street axis (seeds 1..3, 3 min)', () => {
  const preset = presetViews().street;
  const run = (seed, at) => withFakeAudio((win, heard, sound) => {
    const params = parseParams(`?life=1&view=street&lifeDensity=1&lifeSeed=${seed}&sound=1`);
    const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel, sound });
    const camera = presetCamera({ ...preset, x: at[0], z: at[1] });
    win.dispatchEvent(new Event('pointerdown'));
    const near6 = new Set();
    let standingNear = 0;
    for (let i = 0; i < 180 * 10; i++) {
      life.update(.1, camera, { reset() {}, update() {} });
      for (const v of life.traffic.vehicles) {
        const s = v.pilot.state, near = Math.hypot(s.x - at[0], s.z - at[1]);
        if (near < 6) near6.add(v.id);
        if (near < 15 && s.blocked && Math.abs(s.speed) < .05) standingNear += .1;
      }
    }
    life.dispose();
    return { passed: near6.size, standingNear, beeps: heard.oscillators };
  });
  let passed = 0;
  for (const seed of [1, 2, 3]) {
    const verge = run(seed, [preset.x, preset.z]);
    passed += verge.passed;
    assert.equal(verge.beeps, 0, `seed ${seed}: a car honked at the camera`);
    assert.ok(verge.standingNear < .5, `seed ${seed}: cars stood ${verge.standingNear.toFixed(1)} s by the camera`);
  }
  assert.ok(passed >= 2, `only ${passed} cars passed the camera`);
  // The same walker on the street axis holds the cars up and they honk.
  const axis = run(1, preset.axis);
  assert.ok(axis.beeps > 0 && axis.standingNear > 3, `axis: ${JSON.stringify(axis)}`);
});

test('view=street with player=dog: the car drives through the hidden idle dog and stops for the active walker', () => {
  const params = parseParams('?life=1&player=dog&view=street&lifeDensity=0.25&lifeSeed=1&sound=0');
  const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel });
  const walkControls = { reset() {}, update() {} };
  const v = life.traffic.vehicles[0];
  const pDog = v.pilot.pointAt(25), pWalker = v.pilot.pointAt(55);
  life.player.place(pDog.x, pDog.z, 0);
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
  assert.equal(dogDrawn(life), false);
  assert.ok(minSpeedNearDog > 2, `kept driving through the idle dog's spot (min ${minSpeedNearDog.toFixed(2)} m/s)`);
  stoppedAhead(v, camera.position, .35);
});

test('lifeFreeze with the dog model still loading: the frozen fleet is the walker-only fleet, and dispose ends the model wait quietly', async () => {
  // Timers held by hand: the ones still pending at the end fire at once (past the model timeout).
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout, timers = new Map();
  let nextTimer = 0;
  globalThis.setTimeout = fn => { timers.set(++nextTimer, fn); return nextTimer; };
  globalThis.clearTimeout = id => { timers.delete(id); };
  const warn = console.warn, warnings = [];
  console.warn = (...a) => warnings.push(a.join(' '));
  const freeze = '&lifeDensity=1&lifeSeed=2&lifeFreeze=15&sound=0';
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(spawn.x, 1.6, spawn.z - 150);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const lives = [];
  const run = (query, loadDogModel) => {
    const life = createLife({ params: parseParams(query + freeze), meta, osm, ground: flat, loadDogModel });
    lives.push(life);
    for (let i = 0; i < 3; i++) life.update(1 / 60, camera, { reset() {}, update() {} });
    return { life, cars: life.traffic.vehicles.map(v => ({ x: v.pilot.state.x, z: v.pilot.state.z })) };
  };
  try {
    const loading = run('?life=1&player=dog&view=street', () => new Promise(() => {}));
    const walker = run('?life=1&view=street', noModel);
    assert.equal(dogDrawn(loading.life), false);
    assert.deepEqual(loading.cars, walker.cars);
  } finally {
    for (const life of lives) life.dispose();
    globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear;
    // Past the model timeout: a disposed life never reports a timeout.
    for (const fn of timers.values()) fn();
    await new Promise(resolve => setImmediate(resolve));
    console.warn = warn;
  }
  assert.deepEqual(warnings, []);
});

test('dog controlled at the real start (no view preset): the dog is drawn and the first car stops for it', () => {
  // A seed whose first car starts on the lane towards the start point.
  const graph = createLife({ params: { ...base, lifeDensity: 0 }, meta, osm }).graph;
  let seed = 1;
  while (startAhead(graph, view, seed, { name: MAIN_STREET }).away) seed++;
  const params = parseParams(`?life=1&player=dog&lifeDensity=1&lifeSeed=${seed}&sound=0`);
  const life = createLife({ params, meta, osm, ground: flat, loadDogModel: noModel });
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  const dogControls = life.createControls(camera, null, { doc: null, win: null });
  const v = life.traffic.vehicles[0];
  for (let i = 0; i < 40 * 60; i++) life.update(1 / 60, camera, dogControls);
  assert.equal(dogDrawn(life), true);
  stoppedAhead(v, life.player.state, .3);
  life.dispose();
});

test('switching the active controller at runtime switches which player is drawn and stops the car', () => {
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

  // Dog controlled: drawn, the car stops before it at p1.
  for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, dogControls);
  assert.equal(dogDrawn(life), true);
  stoppedAhead(v, life.player.state, .3);

  // Switch to the walker at runtime: the dog is hidden, the car drives through its spot to the walker at p2.
  for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, walkControls);
  assert.equal(dogDrawn(life), false);
  assert.ok(Math.hypot(v.pilot.state.x - p1.x, v.pilot.state.z - p1.z) > 15, 'car left the hidden dog behind');
  stoppedAhead(v, camera.position, .35);

  // Switch back to the dog (30 m ahead, walker camera right in front): drawn again, the car drives past the camera to it.
  const p3 = v.pilot.pointAt(30);
  life.player.place(p3.x, p3.z, 0);
  for (let i = 0; i < 25 * 60; i++) life.update(1 / 60, camera, dogControls);
  assert.equal(dogDrawn(life), true);
  assert.ok(Math.hypot(v.pilot.state.x - p2.x, v.pilot.state.z - p2.z) > 15, 'car left the inactive walker camera behind');
  stoppedAhead(v, life.player.state, .3);
});

test('life.dispose stops the horn (the shared engine owns and closes the AudioContext), disposes geometries/materials, removes meshes, and is idempotent', async () => {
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
    constructor() { this.state = 'running'; this.closed = 0; this.destination = {}; contexts.push(this); }
    createGain() { return { gain: { value: 1 }, connect: n => n, disconnect() {} }; }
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
  let life = null;
  try {
    // 1. Dispose after a user gesture created the AudioContext (dog + vehicles in a scene).
    const scene = new THREE.Scene();
    let resolveDog;
    const pendingDog = new Promise(r => { resolveDog = r; });
    const sound = createSoundEngine({ win: fakeWindow, doc: null, storage: null });
    sound.start();
    life = createLife({ params: { ...base, player: 'dog', sound: 1 }, meta, osm, ground: flat, loadDogModel: () => pendingDog, sound });
    scene.add(life.group);
    assert.ok(addedCount > 0, 'listeners were registered');
    assert.ok(life.group.children.length >= 4);
    const { geos, mats } = spyDisposes(life.group);
    assert.ok(geos.size >= 4 && mats.size >= 4);

    fakeWindow.fire('pointerdown');
    assert.equal(contexts.length, 1);

    life.dispose();
    assert.equal(listeners.size, 0, 'every added listener removed');
    assert.equal(contexts[0].closed, 0, 'the shared context stays with the engine');
    sound.dispose();
    assert.equal(contexts[0].closed, 1, 'audio context closed by the engine');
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
    const early = createSoundEngine({ win: fakeWindow, doc: null, storage: null });
    early.start();
    const beforeGesture = createLife({ params: { ...base, sound: 1 }, meta, osm, ground: flat, sound: early });
    assert.ok(listeners.size > 0);
    beforeGesture.dispose();
    early.dispose();
    assert.equal(listeners.size, 0);
    assert.equal(contexts.length, 1);
    assert.doesNotThrow(() => beforeGesture.dispose());

    // 3. Disabled life layer: dispose is safe and idempotent.
    const off = createLife({ params: { life: 0 }, meta, osm });
    assert.doesNotThrow(() => { off.dispose(); off.dispose(); });
  } finally {
    // The dog model wait (10 s timer) ends with dispose, also when an assertion failed.
    life?.dispose();
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
    if (prevAudio === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = prevAudio;
  }
});

// Review fix: car contact shadows are packed after the step, at the pose the car meshes draw.
test('contact shadows under the cars match this frame\'s pose (moving, and the first lifeFreeze frame)', () => {
  const shadowsAt = life => {
    const m = life.group.children.find(o => o.name === 'life contact shadows'), a = m.geometry.getAttribute('csA');
    return Array.from({ length: m.count }, (_, i) => [a.getX(i), a.getZ(i)]);
  };
  const hasShadow = (list, i) => list.some(([x, z]) => Math.hypot(x - i.x, z - i.z) < .01);
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  camera.position.set(spawn.x, 1.6, spawn.z);
  camera.lookAt(spawn.x + view.fx, 1.6, spawn.z + view.fz);
  camera.updateMatrixWorld();
  const life = createLife({ params: { ...base, sound: 0 }, meta, osm, ground: flat });
  let moved = 0;
  for (let k = 0; k < 120; k++) {
    const before = life.traffic.vehicles.map(v => [v.instance.x, v.instance.z]);
    life.update(1 / 60, camera);
    const list = shadowsAt(life);
    life.traffic.vehicles.forEach((v, j) => {
      if (Math.hypot(v.instance.x - before[j][0], v.instance.z - before[j][1]) > 1e-4) moved++;
      if (Math.hypot(v.instance.x - camera.position.x, v.instance.z - camera.position.z) < 50) assert.ok(hasShadow(list, v.instance), `frame ${k}: car ${j} shadow trails its pose`);
    });
  }
  assert.ok(moved > 0, 'no car moved');
  const frozen = createLife({ params: { ...base, sound: 0, lifeFreeze: 20 }, meta, osm, ground: flat });
  frozen.update(1 / 60, camera);
  const list = shadowsAt(frozen);
  for (const v of frozen.traffic.vehicles) if (Math.hypot(v.instance.x - camera.position.x, v.instance.z - camera.position.z) < 50) assert.ok(hasShadow(list, v.instance), 'first frozen frame: shadow at the old pose');
});
