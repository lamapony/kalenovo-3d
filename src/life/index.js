import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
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
import { createActors, lerpPose } from './actors/actors.js';
import { actorCounts } from './actors/kinds.js';
import { createPeopleMesh } from './people/mesh.js';
import { personInstance } from './people/instances.js';
import { createAnimalMesh } from './animals/mesh.js';
import { animalInstance } from './animals/instances.js';
import { buildCowGeometry, cowRig, COW_COATS } from './animals/model.js';
import { buildDogGeometry } from './dog/model.js';
import { DOG_PAINTS } from './actors/kinds.js';
import { cullInstances, ACTOR_DRAW_DISTANCE, VEHICLE_DRAW_DISTANCE, SHADOW_DISTANCE } from './cull.js';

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
// standing for the player (or the idle dog) or for an animal honks (sound/horn.js; audio starts only after a user gesture).
// ?life=1 with lifeDensity > 0 also brings people and animals (actors/; 14 people, a herd of 4 cows
// and 3 village dogs at density 1, 24, 8 and 4 at 2, halved on WebGL2 and again on low quality) on
// the verges, with the same house and fence collisions as the player. They are point obstacles of
// the cars (which stop for them and pass them slowly) and blockers of the player. lifeFreeze runs
// cars and actors together to that time on the first frame, then holds both.
// Vehicles and actors are drawn by distance from the camera (cull.js): actors within 280 m,
// vehicles within 360 m, shadows only from those within 120 m (a shadow twin per mesh,
// instanced.js), so kinds with nothing near no longer cost a draw in every shadow cascade.
export function createLife({ params = {}, meta, ground = () => 0, surface = null, osm = null, houses, atmosphere, renderer = null, loadDogModel = defaultDogModel } = {}) {
  const enabled = params.life === 1;
  const group = new THREE.Group();
  group.name = 'life';
  group.matrixAutoUpdate = false;
  let player = null, dogs = null, controls = null, ready = Promise.resolve(), dogTimer = null, disposed = false;
  const graph = (enabled || params.lifeDebug === 'lanes') && osm?.features && meta
    ? buildLaneGraph(roadWays(osm.features, meta), { halfSize: meta.halfSizeM }) : null;
  let traffic = null, vehicles = null; // vehicles: one mesh per type
  let actors = null, people = null, cows = null, villageDogs = null;
  const simTime = uniform(0);
  const look = { albedo: coatAlbedoScale(atmosphere?.look), snowFill: snowFillFactor(atmosphere?.sun?.elevation) };
  const freeze = params.lifeFreeze ?? null;
  // lifeDensity > 0 brings the live layer; vehicles only for a fleet of at least one car
  // (fleetSize rounds densities under 0.125 to none), the actors either way.
  const live = Boolean(enabled && graph?.edges.length && (params.lifeDensity ?? 1) > 0);
  const max = fleetSize(params.lifeDensity);
  if (live && max > 0) {
    const spawn = meta.defaultSpawn;
    const view = spawn ? { x: spawn.x, z: spawn.z, fx: -Math.sin(START_YAW), fz: -Math.cos(START_YAW) } : null;
    // Cars and actors step together (freeze is handled here, so both hold at the same time).
    traffic = createTraffic({ graph, ground: surface ?? ground, seed: params.lifeSeed ?? 1, max, view });
    // One InstancedMesh per vehicle type the fleet can spawn, capacity the fleet (hidden at count 0).
    vehicles = traffic.types.map(type => createVehicleMesh({ type, capacity: max, ...look }));
    for (const m of vehicles) group.add(m.mesh);
  }
  // Eye and visibility of distance culling: the camera once known, the start spawn before.
  const frustum = new THREE.Frustum(), viewProj = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 3.5);
  const height = surface ?? ground;
  const visible = (x, z) => { sphere.center.set(x, height(x, z) + 1, z); return frustum.intersectsSphere(sphere); };
  const ctx = { player: { x: 0, z: 0 }, visible: null };
  const eye = { x: meta?.defaultSpawn?.x ?? 0, z: meta?.defaultSpawn?.z ?? 0 }, culled = { list: [], casters: 0 };
  const draw = (mesh, states, distance) => {
    cullInstances(states, eye, { draw: distance, shadow: SHADOW_DISTANCE, visible: ctx.visible }, culled);
    mesh.update(culled.list, culled.casters);
  };
  function drawVehicles() { for (const m of vehicles) draw(m, traffic.instancesOf(m.type), VEHICLE_DRAW_DISTANCE); }
  if (vehicles) drawVehicles();
  // Actors need the house and fence colliders (main.js passes houses); without them, cars only.
  if (live && houses?.rects) {
    const spawn = meta.defaultSpawn;
    const view = spawn ? { x: spawn.x, z: spawn.z, fx: -Math.sin(START_YAW), fz: -Math.cos(START_YAW) } : null;
    const webgl = Boolean(params.forceWebGL || renderer?.backend?.isWebGLBackend === true);
    const counts = actorCounts(params.lifeDensity, { webgl, low: params.quality === 'low' });
    actors = createActors({
      graph, rects: houses?.rects ?? [], fences: houses?.fenceColliders ?? [], ground: surface ?? ground, seed: params.lifeSeed ?? 1,
      counts, view, cars: traffic?.vehicles ?? [], limit: (meta.halfSizeM ?? 1e4) - 12,
    });
    if (counts.people) { people = createPeopleMesh({ capacity: counts.people, clock: simTime, ...look }); group.add(people.mesh); }
    if (counts.cows) {
      cows = createAnimalMesh({ name: 'life cows', data: buildCowGeometry(), rig: cowRig(), coats: COW_COATS, capacity: counts.cows, radius: 1.6, lift: .7, clock: simTime, ...look });
      group.add(cows.mesh);
    }
    if (counts.dogs) {
      // Village dogs: the procedural dog (not the player's glb), coats remapped per instance.
      const { dog } = validateDog(dogDoc), rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM }), data = buildDogGeometry(dog, rig);
      villageDogs = createAnimalMesh({ name: 'life village dogs', data, rig, coats: DOG_PAINTS, coatMode: 'luma', luma: lumaRange(data.color), capacity: counts.dogs, radius: .9, lift: .3, clock: simTime, ...look });
      group.add(villageDogs.mesh);
    }
  }
  // Instance states of the actors at their drawn pose (arrays reused frame to frame).
  const pose = {}, personStates = [], cowStates = [], dogStates = [], pool = { person: [], cow: [], dog: [] };
  function drawActors() {
    const alpha = actors.alpha;
    personStates.length = cowStates.length = dogStates.length = 0;
    for (const a of actors.actors) {
      lerpPose(a, alpha, pose);
      if (a.kind === 'cow') cowStates.push(animalInstance(a, pose, pool.cow[cowStates.length] ??= {}));
      else if (a.kind === 'dog') dogStates.push(animalInstance(a, pose, pool.dog[dogStates.length] ??= {}, LIE_DROP));
      else personStates.push(personInstance(a, pose, pool.person[personStates.length] ??= {}));
    }
    if (people) draw(people, personStates, ACTOR_DRAW_DISTANCE);
    if (cows) draw(cows, cowStates, ACTOR_DRAW_DISTANCE);
    if (villageDogs) draw(villageDogs, dogStates, ACTOR_DRAW_DISTANCE);
  }
  if (actors) drawActors();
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
  function blockers(x, z) {
    return !disposed && ((traffic ? traffic.blocked(x, z, BLOCK_MARGIN) : false) || (actors ? actors.blocked(x, z, BLOCK_MARGIN) : false));
  }
  // Obstacles for the vehicles: the active controller and the idle dog first, then people and animals.
  const playerObstacle = { x: 0, z: 0, r: 0 }, idleDog = { x: 0, z: 0, r: DOG_RADIUS }, obstacles = [];
  let dogIdle = false;
  const actorPlayer = { x: 0, z: 0, r: 0 }, actorCtx = { cars: [], player: actorPlayer, visible: null, blockers: [] };
  // Horn: per car, seconds standing for the player (or the idle dog) and the time of its last honk.
  const horn = traffic && params.sound !== 0 && params.lifeFreeze == null ? createHorn({ enabled: true }) : null;
  const honks = new WeakMap();
  let clock = 0, simClock = 0, frozen = false;
  // One step of cars and actors together; obstacles: the player (when known), the idle dog and the actors.
  function advance(dt, at) {
    simClock += Math.max(0, dt);
    simTime.value = simClock;
    obstacles.length = 0;
    if (at) obstacles.push(playerObstacle);
    if (dogIdle) obstacles.push(idleDog);
    if (actors) for (const o of actors.obstacles) obstacles.push(o);
    traffic?.update(dt, obstacles, at ? ctx : {});
    if (actors) {
      actorCtx.cars = traffic?.vehicles ?? []; actorCtx.visible = ctx.visible;
      actorCtx.player = at ? actorPlayer : null;
      // The idle dog: actors keep out of it as they keep out of the active controller.
      actorCtx.blockers.length = 0;
      if (dogIdle) actorCtx.blockers.push(idleDog);
      actors.update(dt, actorCtx);
    }
  }
  return {
    enabled,
    group,
    graph,
    player,
    // The vehicle fleet (traffic/traffic.js) or null.
    traffic,
    // People and animals (actors/actors.js) or null.
    actors,
    // Third-person dog controls (same interface as createWalkControls) or null for the walker.
    createControls: player ? (camera, canvas, options = {}) => {
      controls = createDogControls(camera, canvas, { ...options, player, meta, ground: surface ?? ground, dog: player.dog });
      return controls;
    } : null,
    update(dt, camera, activeControls = controls) {
      if (disposed) return;
      const dogActive = Boolean(player && activeControls?.player === player);
      if (dogs) dogs.update([player.instance(states[0], !(dogActive && activeControls.camera?.eye))]);
      if (traffic || actors) {
        // The car stops for the active controller: the dog when controlled, else the walker (camera);
        // and for the idle dog (player=dog with a ?view= preset keeps the walker), also while its model
        // loads, so a lifeFreeze run does not depend on the load time.
        const at = dogActive ? player.state : camera?.position;
        dogIdle = Boolean(player && !dogActive);
        if (dogIdle) Object.assign(idleDog, { x: player.state.x, z: player.state.z });
        if (at) {
          Object.assign(playerObstacle, { x: at.x, z: at.z, r: dogActive ? DOG_RADIUS : WALKER_RADIUS });
          Object.assign(ctx.player, { x: at.x, z: at.z });
          Object.assign(actorPlayer, playerObstacle);
        }
        // main.js has updated the camera's matrices for this frame.
        if (camera) {
          eye.x = camera.position.x; eye.z = camera.position.z;
          frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        }
        ctx.visible = camera ? visible : null;
        if (freeze === null) advance(dt, at);
        else if (!frozen) {
          // Run to the freeze time with this frame's context, then hold.
          for (let i = Math.round(freeze / FREEZE_STEP); i > 0; i--) advance(FREEZE_STEP, at);
          simClock = freeze; simTime.value = freeze;
          frozen = true;
        }
        if (vehicles) drawVehicles();
        if (actors) drawActors();
        if (horn) {
          clock += dt;
          for (const v of traffic.vehicles) {
            const s = v.pilot.state, h = honks.get(v) ?? { stopped: 0, last: -Infinity };
            honks.set(v, h);
            // Honk at the player or an animal in the way (people get a quiet wait).
            const who = s.blockedBy;
            h.stopped = s.blocked && Math.abs(s.speed) < .05 && (who === playerObstacle || who === idleDog || who?.honk) ? h.stopped + dt : 0;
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
      for (const m of [people, cows, villageDogs]) if (m) { group.remove(m.mesh); m.dispose(); }
      if (dogs) { group.remove(dogs.mesh); dogs.dispose(); }
      group.parent?.remove(group);
    },
    stats() {
      if (disposed) return actors ? { enabled, meshes: 0, actors: 0, cars: 0, people: 0, cows: 0, dogs: 0 } : { enabled, meshes: 0, actors: 0 };
      const cars = traffic ? traffic.vehicles.length : 0, n = actors?.actors.length ?? 0;
      const meshes = (dogs ? 1 : 0) + (vehicles?.length ?? 0) + [people, cows, villageDogs].filter(Boolean).length;
      const stats = { enabled, meshes, actors: (player ? 1 : 0) + cars + n };
      return actors ? { ...stats, cars, people: actors.count('people'), cows: actors.count('cow'), dogs: actors.count('dog') } : stats;
    },
  };
}

const MODEL_TIMEOUT_MS = 10000;
// lifeFreeze steps (the cars' own fixed step).
const FREEZE_STEP = 1 / 60;
// A lying village dog sinks this far into the snow (m, at scale 1).
const LIE_DROP = .2;

// Luminance range (10th..90th percentile) of packed vertex colours, for the village dog coat remap.
function lumaRange(color) {
  const l = [];
  for (let i = 0; i < color.length; i += 3) l.push(.2126 * color[i] + .7152 * color[i + 1] + .0722 * color[i + 2]);
  l.sort((p, q) => p - q);
  return [l[Math.floor(l.length * .1)], l[Math.floor(l.length * .9)]];
}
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
