import * as THREE from 'three/webgpu';
import dogDoc from '../../data/player-dog.json' with { type: 'json' };
import { quadrupedRig } from './rig.js';
import { validateDog, snowFillFactor, coatAlbedoScale } from './dog/params.js';
import { createDogPlayer } from './dog/player.js';
import { createDogMesh } from './dog/mesh.js';
import { createDogControls } from './dog/controller.js';
import { buildLaneGraph, roadWays } from './graph/laneGraph.js';
import { createTraffic, fleetSize } from './traffic/traffic.js';
import { createVehicleMesh } from './vehicles/mesh.js';
import { createHorn, hornPlan } from './sound/horn.js';

// The live layer is a separate sibling, never frozen by freezeMatrices or merged into TiledBuilders.
// ?life=1&player=dog: the player is a dog seen from behind (instance 0 of the dog mesh);
// createControls binds the DOM controller only when called, so createLife stays node-safe.
// The player dog is the Blender model (public/models/player-dog.glb) once it has loaded and
// validated; until then it draws at scale 0, and on any failure it is the procedural model.
// loadDogModel(dog) -> Promise<geometry> | null (null: procedural) is injectable for tests.
// surface(x, z): the drawn walk surface (roads, verge lips, curbs; paths.walkSurface) the dog
// stands on and its camera keeps clear of; the terrain ground without it.
// Lane graph (graph/laneGraph.js) of the drawn roads: built from osm (features already aligned as in
// main.js) with ?life=1 or ?lifeDebug=lanes, exposed as life.graph (null without osm).
// ?life=1 with lifeDensity > 0: a fleet of vehicles drives it (traffic/; 4 at density 1, 6 at 2),
// standing on the same surface as the dog; they follow each other, yield at junctions, stop for the
// active controller (the dog when controlled, else the walker's camera) and for the idle dog,
// appear and leave only outside the camera frustum, and blockers(x, z) keeps the player out of their
// footprints. lifeSeed picks starts, routes and types,
// lifeFreeze (s) holds the fleet at that simulated time. With sound on (and no freeze), a car
// standing for the player (or the idle dog) honks (sound/horn.js; audio starts only after a user gesture).
export function createLife({ params = {}, meta, ground = () => 0, surface = null, osm = null, houses, atmosphere, loadDogModel = defaultDogModel } = {}) {
  const enabled = params.life === 1;
  const group = new THREE.Group();
  group.name = 'life';
  group.matrixAutoUpdate = false;
  let player = null, dogs = null, controls = null, ready = Promise.resolve(), dogTimer = null, disposed = false;
  const graph = (enabled || params.lifeDebug === 'lanes') && osm?.features && meta
    ? buildLaneGraph(roadWays(osm.features, meta), { halfSize: meta.halfSizeM }) : null;
  let traffic = null, vehicles = null; // vehicles: one mesh per type
  const max = fleetSize(params.lifeDensity);
  if (enabled && graph?.edges.length && max > 0) {
    const spawn = meta.defaultSpawn;
    const view = spawn ? { x: spawn.x, z: spawn.z, fx: -Math.sin(START_YAW), fz: -Math.cos(START_YAW) } : null;
    traffic = createTraffic({ graph, ground: surface ?? ground, seed: params.lifeSeed ?? 1, max, view, freeze: params.lifeFreeze ?? null });
    // One InstancedMesh per vehicle type the fleet can spawn, capacity the fleet (hidden at count 0).
    const look = { albedo: coatAlbedoScale(atmosphere?.look), snowFill: snowFillFactor(atmosphere?.sun?.elevation) };
    vehicles = traffic.types.map(type => createVehicleMesh({ type, capacity: max, ...look }));
    for (const m of vehicles) { m.update(traffic.instancesOf(m.type)); group.add(m.mesh); }
  }
  const states = [{}];
  if (enabled && params.player === 'dog') {
    const { dog } = validateDog(dogDoc);
    const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
    dogs = createDogMesh(dog, rig, { snowFill: snowFillFactor(atmosphere?.sun?.elevation), albedo: coatAlbedoScale(atmosphere?.look) });
    group.add(dogs.mesh);
    const loading = loadDogModel(dog);
    if (loading) {
      dogs.setPending(true);
      const timeout = new Promise((_, reject) => { dogTimer = setTimeout(() => reject(new Error('timeout')), MODEL_TIMEOUT_MS); });
      ready = Promise.race([loading, timeout])
        .then(data => { if (!disposed) dogs.setModel(data); })
        .catch(error => { if (!disposed) console.warn(`life: player dog model unusable (${error?.message ?? error}), using the procedural dog`); })
        .finally(() => { if (!disposed) dogs.setPending(false); clearTimeout(dogTimer); dogTimer = null; });
    }
    player = createDogPlayer({ meta, ground: surface ?? ground, rects: houses?.rects ?? [], fences: houses?.fenceColliders ?? [], dynamicBlockers: blockers, dog });
    player.dog = dog;
    const spawn = meta?.defaultSpawn;
    if (spawn) player.place(spawn.x, spawn.z, 1.75);
    dogs.update([player.instance(states[0])]);
  }
  function blockers(x, z) { return !disposed && traffic ? traffic.blocked(x, z, BLOCK_MARGIN) : false; }
  // Point obstacles for the vehicles: the active controller and the idle dog; people and animals join later.
  const obstacles = [], active = { x: 0, z: 0, r: 0 }, idleDog = { x: 0, z: 0, r: DOG_RADIUS };
  const frustum = new THREE.Frustum(), viewProj = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 3.5);
  const height = surface ?? ground;
  const visible = (x, z) => { sphere.center.set(x, height(x, z) + 1, z); return frustum.intersectsSphere(sphere); };
  const ctx = { player: { x: 0, z: 0 }, visible: null };
  // Horn: per car, seconds standing for a point obstacle (the player or the idle dog) and the time of its last honk.
  const horn = traffic && params.sound !== 0 && params.lifeFreeze == null ? createHorn({ enabled: true }) : null;
  const honks = new WeakMap();
  let clock = 0;
  return {
    enabled,
    group,
    graph,
    player,
    // The vehicle fleet (traffic/traffic.js) or null.
    traffic,
    // Third-person dog controls (same interface as createWalkControls) or null for the walker.
    createControls: player ? (camera, canvas, options = {}) => {
      controls = createDogControls(camera, canvas, { ...options, player, meta, ground: surface ?? ground, dog: player.dog });
      return controls;
    } : null,
    update(dt, camera, activeControls = controls) {
      if (disposed) return;
      const dogActive = Boolean(player && activeControls?.player === player);
      if (dogs) dogs.update([player.instance(states[0], !(dogActive && activeControls.camera?.eye))]);
      if (traffic) {
        // The car stops for the active controller: the dog when controlled, else the walker (camera);
        // and for the idle dog (player=dog with a ?view= preset keeps the walker), also while its model
        // loads, so a lifeFreeze run does not depend on the load time.
        const at = dogActive ? player.state : camera?.position;
        obstacles.length = 0;
        if (at) obstacles.push(Object.assign(active, { x: at.x, z: at.z, r: dogActive ? DOG_RADIUS : WALKER_RADIUS }));
        if (player && !dogActive) obstacles.push(Object.assign(idleDog, { x: player.state.x, z: player.state.z }));
        if (at) Object.assign(ctx.player, { x: at.x, z: at.z });
        // main.js has updated the camera's matrices for this frame.
        if (camera) {
          frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        }
        ctx.visible = camera ? visible : null;
        traffic.update(dt, obstacles, at ? ctx : {});
        for (const m of vehicles) m.update(traffic.instancesOf(m.type));
        if (horn) {
          clock += dt;
          for (const v of traffic.vehicles) {
            const s = v.pilot.state, h = honks.get(v) ?? { stopped: 0, last: -Infinity };
            honks.set(v, h);
            h.stopped = s.blocked && Math.abs(s.speed) < .05 ? h.stopped + dt : 0;
            const beeps = hornPlan(h.stopped, clock, h.last, 2 + (v.id % 2));
            if (!beeps) continue;
            h.last = clock;
            if (camera) horn.play(beeps, Math.hypot(s.x - camera.position.x, s.z - camera.position.z));
          }
        }
      }
    },
    blockers,
    // Settles once the player dog model is final (glb or procedural fallback).
    get ready() { return ready; },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(dogTimer); dogTimer = null;
      horn?.dispose();
      for (const m of vehicles ?? []) { group.remove(m.mesh); m.dispose(); }
      if (dogs) { group.remove(dogs.mesh); dogs.dispose(); }
      group.parent?.remove(group);
    },
    stats() {
      const cars = !disposed && traffic ? traffic.vehicles.length : 0;
      return { enabled, meshes: disposed ? 0 : (dogs ? 1 : 0) + (vehicles?.length ?? 0), actors: disposed ? 0 : (player ? 1 : 0) + cars };
    },
  };
}

const MODEL_TIMEOUT_MS = 10000;
// Start view yaw of the walker and the dog camera (controls.js, dog/controller.js): forward (-sin, -cos).
const START_YAW = 1.75;
// Player radii as vehicle obstacles, and the margin of the vehicle footprint for the player's centre.
const DOG_RADIUS = .3, WALKER_RADIUS = .35, BLOCK_MARGIN = .3;

// Browser only; ?dogModel=procedural keeps the procedural dog.
function defaultDogModel(dog) {
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  if (new URLSearchParams(location.search).get('dogModel') === 'procedural') return null;
  return import('./dog/glb.js').then(m => m.fetchDogModel(`${import.meta.env.BASE_URL}models/player-dog.glb`, dog));
}
