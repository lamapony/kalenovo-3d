import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import dogDoc from '../../data/player-dog.json' with { type: 'json' };
import { quadrupedRig } from './rig.js';
import { validateDog, coatLook, lifeGain, lifeLook } from './dog/params.js';
import { createDogPlayer, createEmitter, dogIntent } from './dog/player.js';
import { createDogMesh } from './dog/mesh.js';
import { FUR_SCALE, FUR_SHELLS } from './dog/fur.js';
import { createDogControls } from './dog/controller.js';
import { buildLaneGraph, roadWays } from './graph/laneGraph.js';
import { createTraffic, fleetSize } from './traffic/traffic.js';
import { createVehicleMesh, headlightGlow } from './vehicles/mesh.js';
import { createHorn, hornPlan, replyPlan } from './sound/horn.js';
import { createActors, lerpPose } from './actors/actors.js';
import { actorCounts } from './actors/kinds.js';
import { createPeopleMesh } from './people/mesh.js';
import { personInstance } from './people/instances.js';
import { createAnimalMesh, drawHorseCoat, foldEar, HORSE_HAIR } from './animals/mesh.js';
import { season } from '../season.js';
import { animalInstance } from './animals/instances.js';
import { buildCowGeometry, cowRig, COW_COATS } from './animals/model.js';
import { buildHorseGeometry, horseRig, HORSE_COATS, HORSE_SHADE, HORSE_LEVELS } from './animals/horse.js';
import { buildDogGeometry } from './dog/model.js';
import { DOG_PAINTS } from './actors/kinds.js';
import { createContactShadows, CONTACT } from './contactShadow.js';
import { createRoadIndex } from './actors/space.js';
import { createPrintRing, createPrintFeeder } from '../snow/prints.js';
import { createPrintMesh } from '../snow/printsMesh.js';
import { cullInstances, ACTOR_DRAW_DISTANCE, VEHICLE_DRAW_DISTANCE, SHADOW_DISTANCE } from './cull.js';

// The live layer is a separate sibling, never frozen by freezeMatrices or merged into TiledBuilders.
// params.player 'dog' (the default with ?life=1, params.js): the player is a dog seen from behind (instance 0 of the dog mesh);
// createControls binds the DOM controller only when called, so createLife stays node-safe.
// The player dog is the Blender model (public/models/player-dog.glb) once it has loaded and
// validated; until then it draws at scale 0, and on any failure it is the procedural model.
// loadDogModel(dog) -> Promise<geometry> | null (null: procedural) is injectable for tests.
// The vehicles are the Blender models (public/models/vehicles.glb, vehicles/glb.js) once
// life.loadVehicles() (main.js, after the first frame) has fetched and validated them; until then,
// and for any type that fails, the procedural ones drive. loadVehicleModels(types, lods) ->
// Promise<{[type]: levels}> | null (null: procedural) is injectable for tests.
// surface(x, z): the drawn walk surface (roads, verge lips, curbs; paths.walkSurface) the dog
// stands on and its camera keeps clear of; the terrain ground without it.
// Lane graph (graph/laneGraph.js) of the drawn roads: built from osm (features already aligned as in
// main.js) with ?life=1 or ?lifeDebug=lanes, exposed as life.graph (null without osm).
// ?life=1 with lifeDensity > 0: a fleet of vehicles drives it (traffic/; 4 at density 1, 6 at 2),
// standing on the same surface as the dog; they follow each other, yield at junctions, stop for the
// active controller (the dog when controlled, else the walker's camera), appear and leave only outside
// the camera frustum, and blockers(x, z) keeps the player out of their footprints. The dog is drawn
// only while it is the active controller; idle (an explicit ?player=dog with a ?view= preset) it is hidden and
// blocks nothing. lifeSeed picks starts, routes and types,
// lifeFreeze (s) holds the fleet at that simulated time. With sound on (and no freeze), a car
// standing for the player or for an animal honks (sound/horn.js on the shared engine `sound`,
// src/audio/engine.js, passed by main.js; audio starts only after a user gesture).
// ?life=1 with lifeDensity > 0 also brings people and animals (actors/; 14 people, a herd of 4 cows,
// 3 village dogs and a group of 3 horses at density 1, 24, 8, 4 and 5 at 2, halved on WebGL2 and again
// on low quality, at least 2 horses) on
// the verges, with the same house and fence collisions as the player. They are point obstacles of
// the cars (which stop for them and pass them slowly) and blockers of the player. lifeFreeze runs
// cars and actors together to that time on the first frame, then holds both.
// Vehicles and actors are drawn by distance from the camera (cull.js): actors within 280 m,
// vehicles within 360 m, shadows only from those within 120 m (a shadow twin per mesh,
// instanced.js), so kinds with nothing near no longer cost a draw in every shadow cascade.
// The player dog's bark (B, the phone button) reaches the live layer (actors/reactions.js): people
// turn to it, wave or step aside; cows trot to the far verge; horses run off and look back; village dogs bark back (life.on
// 'villageBark' {x, z, distance} for main.js's sound) and trot over; a stopped or slow car near the
// dog gives one short reply beep (sound/horn.js replyPlan). Nothing reacts under lifeFreeze.
export function createLife({ params = {}, meta, ground = () => 0, surface = null, osm = null, houses, atmosphere, renderer = null, loadDogModel = defaultDogModel, loadVehicleModels = defaultVehicleModels, loadHorseModel = defaultHorseModel, sound = null } = {}) {
  const enabled = params.life === 1;
  const group = new THREE.Group();
  group.name = 'life';
  group.matrixAutoUpdate = false;
  let player = null, dogs = null, controls = null, ready = Promise.resolve(), dogTimer = null, disposed = false;
  const events = createEmitter(), villageBark = { x: 0, z: 0, distance: 0 };
  const graph = (enabled || params.lifeDebug === 'lanes') && osm?.features && meta
    ? buildLaneGraph(roadWays(osm.features, meta), { halfSize: meta.halfSizeM }) : null;
  let traffic = null, vehicles = null; // vehicles: one mesh per type
  let actors = null, people = null, cows = null, villageDogs = null, horses = null, villageDogModel = null;
  const simTime = uniform(0);
  const gain = lifeGain(atmosphere?.look);
  const look = lifeLook(atmosphere?.look, atmosphere?.sun?.elevation);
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
    const lights = headlightGlow(atmosphere?.sun?.elevation);
    vehicles = traffic.types.map(type => createVehicleMesh({ type, capacity: max, quality: params.quality === 'low' ? 'low' : 'high', lights, ...look }));
    for (const m of vehicles) group.add(m.mesh);
  }
  // Eye and visibility of distance culling: the camera once known, the start spawn before.
  const frustum = new THREE.Frustum(), viewProj = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 3.5);
  const height = surface ?? ground;
  const visible = (x, z) => { sphere.center.set(x, height(x, z) + 1, z); return frustum.intersectsSphere(sphere); };
  const ctx = { player: { x: 0, z: 0 }, visible: null };
  const eye = { x: meta?.defaultSpawn?.x ?? 0, y: 0, z: meta?.defaultSpawn?.z ?? 0 }, culled = { list: [], casters: 0 };
  const draw = (mesh, states, distance) => {
    cullInstances(states, eye, { draw: distance, shadow: SHADOW_DISTANCE, visible: ctx.visible }, culled);
    mesh.update(culled.list, culled.casters, eye);
  };
  function drawVehicles() {
    for (const m of vehicles) {
      cullInstances(traffic.instancesOf(m.type), eye, { draw: VEHICLE_DRAW_DISTANCE, shadow: SHADOW_DISTANCE, visible: ctx.visible }, culled);
      m.update(culled.list, culled.casters, eye);
    }
  }
  let vehicleLoad = null, horseLoad = null, coatMs = null;
  if (vehicles) drawVehicles();
  // The Blender horse (animals/horseGlb.js) replaces the near and mid levels once fetched (with the
  // vehicles, after the first frame); until then, and on any failure, the procedural levels draw.
  function loadHorses() {
    if (horseLoad || !horses || disposed) return;
    const loading = loadHorseModel();
    if (!loading) return;
    const quality = params.quality === 'low' ? ['mid'] : ['near', 'mid'];
    horseLoad = Promise.resolve(loading)
      .then(levels => !disposed && quality.every((level, k) => horses.setLevelData(k, levels[level])))
      .catch(error => { if (!disposed) console.warn(`life: horse model unusable (${error?.message ?? error}), keeping the procedural horse`); return false; });
  }
  // Actors need the house and fence colliders (main.js passes houses); without them, cars only.
  if (live && houses?.rects) {
    const spawn = meta.defaultSpawn;
    const view = spawn ? { x: spawn.x, z: spawn.z, fx: -Math.sin(START_YAW), fz: -Math.cos(START_YAW) } : null;
    const webgl = Boolean(params.forceWebGL || renderer?.backend?.isWebGLBackend === true);
    const counts = actorCounts(params.lifeDensity, { webgl, low: params.quality === 'low' });
    actors = createActors({
      graph, rects: houses?.rects ?? [], fences: houses?.fenceColliders ?? [], rails: houses?.railings ?? [], ground: surface ?? ground, seed: params.lifeSeed ?? 1,
      counts, view, cars: traffic?.vehicles ?? [], limit: (meta.halfSizeM ?? 1e4) - 12,
    });
    if (counts.people) { people = createPeopleMesh({ capacity: counts.people, clock: simTime, quality: params.quality === 'low' ? 'low' : 'high', ...look }); group.add(people.mesh); }
    if (counts.cows) {
      const levels = params.quality === 'low' ? [['mid', 20]] : [['near', 12], ['mid', 35]];
      cows = createAnimalMesh({
        name: 'life cows', data: buildCowGeometry({ level: 'far' }), levels: levels.map(([level, distance]) => ({ data: buildCowGeometry({ level }), distance })),
        rig: cowRig(), coats: COW_COATS, coatMode: 'cow', horns: true, capacity: counts.cows, radius: 1.6, lift: .7, clock: simTime, ...look,
      });
      group.add(cows.mesh);
    }
    if (counts.horses) {
      // Levels like the cows: near to 14 m and mid to 40 m on desktop; the phone draws mid as its
      // near (to 20 m, as the cows' phone level).
      const summer = season.summer, levels = params.quality === 'low' ? [['mid', 20]] : [['near', HORSE_LEVELS.near.distance], ['mid', HORSE_LEVELS.mid.distance]];
      horses = createAnimalMesh({
        name: 'life horses', data: buildHorseGeometry({ summer }), levels: levels.map(([level, distance]) => ({ data: buildHorseGeometry({ summer, level }), distance })),
        rig: horseRig(), coats: HORSE_COATS, shade: HORSE_SHADE, hair: HORSE_HAIR, coatQuality: params.quality === 'low' ? 'low' : 'high', capacity: counts.horses, radius: 1.9, lift: .95, clock: simTime, ...look,
      });
      group.add(horses.mesh);
    }
    if (counts.dogs) {
      // Village dogs: the procedural dog (not the player's glb), coats remapped per instance.
      const { dog } = validateDog(dogDoc), rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM }), data = buildDogGeometry(dog, rig);
      // Within 12 m on high quality: the player's Blender model (one ear folded, foldEar) once
      // loaded, the procedural dog until then, on any failure and beyond; the phone keeps the
      // procedural dog (the glb is over the mid budget).
      const near = params.quality === 'low' ? [] : [{ data, distance: 12 }];
      villageDogs = createAnimalMesh({ name: 'life village dogs', data, levels: near, rig, coats: DOG_PAINTS, coatMode: 'luma', luma: lumaRange(data.color), capacity: counts.dogs, radius: .9, lift: .3, clock: simTime, ...look });
      group.add(villageDogs.mesh);
      if (near.length) villageDogModel = { dog };
    }
  }
  // Contact shadows under every actor, car and the player dog (contactShadow.js): one draw, and one
  // more for the horses (a smaller polygon offset, so the quad does not draw over their hooves).
  const contactCapacity = 1 + (traffic ? max : 0) + (actors ? actors.actors.length + 8 : 0);
  const contacts = traffic || actors || (enabled && params.player === 'dog') ? createContactShadows(contactCapacity, { horses: horses?.capacity ?? 0 }) : null;
  // Live prints in the snow (winter; snow/prints.js): one ring, one instanced draw. Deep beside the
  // roads, faint on packed roads, none on slabs, curbs and ice (the walk surface above the
  // ground there). Fed with the life step's own clock.
  let prints = null, feeder = null, printClock = 0;
  if (!season.summer && (traffic || actors || (enabled && params.player === 'dog'))) {
    const roads = graph ? createRoadIndex(graph) : null, walk = surface ?? ground;
    // The pieces first: a curb or slab top (also flush or inside a road) takes no print.
    const onPiece = walk.onPiece ?? (() => false);
    const snowAt = (x, z) => (onPiece(x, z) ? 0 : roads && roads.depth(x, z) > .3 ? .25 : walk(x, z) - ground(x, z) > .12 ? 0 : 1);
    const ring = createPrintRing(params.quality === 'low' ? 1200 : 2400);
    // The player dog's paws land where its drawn feet touch down (the rig of its own size).
    const { dog: pd } = validateDog(dogDoc);
    // Village dogs are drawn with the same rig (the player dog's size).
    const dogRig = quadrupedRig({ height: pd.heightM, length: pd.lengthM });
    feeder = createPrintFeeder(ring, { surface: snowAt, height: walk, eye, rig: dogRig, villageDog: dogRig });
    // Not a child of the life group (main.js adds it to the scene): the group keeps one mesh per kind.
    prints = createPrintMesh(ring);
  }
  const contactOpts = { scale: 1, sx: 1, sz: 1, lift: 0, wheelZ: 0, wheelX: 0 };
  const resetOpts = () => { contactOpts.scale = 1; contactOpts.sx = 1; contactOpts.sz = 1; contactOpts.lift = 0; contactOpts.wheelZ = 0; contactOpts.wheelX = 0; return contactOpts; };
  // Instance states of the actors at their drawn pose (arrays reused frame to frame).
  const pose = {}, personStates = [], cowStates = [], dogStates = [], horseStates = [], pool = { person: [], cow: [], dog: [], horse: [] };
  function drawActors() {
    const alpha = actors.alpha;
    personStates.length = cowStates.length = dogStates.length = horseStates.length = 0;
    for (const a of actors.actors) {
      lerpPose(a, alpha, pose);
      if (contacts) {
        const o = resetOpts();
        if (a.look?.head > 1) o.scale = .75; // children
        contacts.add(pose.x, pose.z, pose.heading, CONTACT[a.kind] ?? CONTACT.person, height, eye, o);
      }
      if (a.kind === 'cow') cowStates.push(animalInstance(a, pose, pool.cow[cowStates.length] ??= {}));
      else if (a.kind === 'horse') horseStates.push(animalInstance(a, pose, pool.horse[horseStates.length] ??= {}));
      else if (a.kind === 'dog') dogStates.push(animalInstance(a, pose, pool.dog[dogStates.length] ??= {}, LIE_DROP));
      else personStates.push(personInstance(a, pose, pool.person[personStates.length] ??= {}));
    }
    if (people) draw(people, personStates, ACTOR_DRAW_DISTANCE);
    if (cows) draw(cows, cowStates, ACTOR_DRAW_DISTANCE);
    if (villageDogs) draw(villageDogs, dogStates, ACTOR_DRAW_DISTANCE);
    if (horses) draw(horses, horseStates, ACTOR_DRAW_DISTANCE);
  }
  function drawContacts(dogVisible) {
    if (!contacts) return;
    contacts.begin();
    if (player && dogVisible) {
      const o = resetOpts(), s = player.state;
      o.lift = s.lift ?? 0;
      contacts.add(s.x, s.z, s.heading, CONTACT.player, height, eye, o);
    }
    if (traffic) for (const v of traffic.vehicles) {
      const o = resetOpts(), f = v.type.footprint, i = v.instance;
      if (!i) continue;
      o.sz = f.halfLength * .97; o.sx = f.halfWidth * .98;
      o.wheelZ = v.type.dims.wheelbase / 2; o.wheelX = v.type.dims.track / 2;
      contacts.add(i.x, i.z, i.yaw, CONTACT.car, height, eye, o);
    }
  }
  drawContacts(false);
  if (actors) drawActors();
  if (contacts) contacts.end();
  // Village dogs take the player's model (one ear folded) once it is loaded; without the player dog
  // it is fetched for them alone (not awaited: the first frame never waits for it).
  function villageDogsTake(data) {
    if (disposed || !villageDogs || !data) return;
    try { villageDogs.setLevelData(0, foldEar(data)); } catch (error) { console.warn(`life: village dog model unusable (${error?.message ?? error})`); }
  }
  const states = [{}];
  if (villageDogModel && !(enabled && params.player === 'dog')) {
    const own = loadDogModel(villageDogModel.dog);
    if (own) own.then(villageDogsTake, () => {});
  }
  if (enabled && params.player === 'dog') {
    const { dog } = validateDog(dogDoc);
    const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
    const coatQuality = params.quality === 'low' ? 'low' : 'high';
    const coat = coatLook(atmosphere?.look);
    // The reflection keeps the lower life gain, not the coat's: it is what greys the dark saddle.
    dogs = createDogMesh(dog, rig, {
      snowFill: look.snowFill * coat.gain / gain, albedo: look.albedo * coat.gain / gain, gloss: look.gloss, chroma: coat.chroma,
      coat: true, furShells: FUR_SHELLS[coatQuality], furScale: FUR_SCALE[coatQuality],
    });
    group.add(dogs.mesh);
    const loading = loadDogModel(dog);
    if (loading) {
      dogs.setPending(true);
      const timeout = new Promise((_, reject) => { dogTimer = setTimeout(() => reject(new Error('timeout')), MODEL_TIMEOUT_MS); });
      ready = Promise.race([loading, timeout])
        .then(data => { if (!disposed) { dogs.setModel(data); villageDogsTake(data); } })
        .catch(error => { if (!disposed) console.warn(`life: player dog model unusable (${error?.message ?? error}), using the procedural dog`); })
        .finally(() => { if (!disposed) dogs.setPending(false); clearTimeout(dogTimer); dogTimer = null; });
    }
    player = createDogPlayer({ meta, ground: surface ?? ground, rects: houses?.rects ?? [], fences: houses?.fenceColliders ?? [], dynamicBlockers: blockers, dog });
    player.dog = dog;
    player.on('bark', onBark);
    const spawn = meta?.defaultSpawn;
    if (spawn) player.place(spawn.x, spawn.z, 1.75);
    dogs.update([player.instance(states[0])]);
  }
  // Drawn after every life mesh, last child of the group.
  if (contacts) group.add(contacts.mesh);
  if (contacts?.horseMesh) group.add(contacts.horseMesh);
  function blockers(x, z) {
    return !disposed && ((traffic ? traffic.blocked(x, z, BLOCK_MARGIN) : false) || (actors ? actors.blocked(x, z, BLOCK_MARGIN) : false));
  }
  // Obstacles for the vehicles: the active controller first, then people and animals.
  const playerObstacle = { x: 0, z: 0, r: 0 }, obstacles = [];
  const actorPlayer = { x: 0, z: 0, r: 0 }, actorCtx = { cars: [], player: actorPlayer, visible: null };
  // Horn: per car, seconds standing for the player and the time of its last honk.
  const horn = traffic && params.sound !== 0 && params.lifeFreeze == null ? createHorn({ engine: sound }) : null;
  const honks = new WeakMap();
  let clock = 0, simClock = 0, frozen = false, camera0 = null;
  const hornOf = v => { let h = honks.get(v); if (!h) { h = { stopped: 0, last: -Infinity, reply: -Infinity }; honks.set(v, h); } return h; };
  // The player dog barked: actors hear it on their next step, nearby slow cars may beep back.
  function onBark(e) {
    if (disposed || freeze !== null) return;
    actors?.hear(e.x, e.z);
    if (!horn || !traffic) return;
    for (const v of traffic.vehicles) {
      const s = v.pilot.state, h = hornOf(v);
      const beeps = replyPlan(h, clock, Math.hypot(s.x - e.x, s.z - e.z), s.speed);
      if (!beeps) continue;
      h.reply = clock;
      if (camera0) horn.play(beeps, Math.hypot(s.x - camera0.position.x, s.z - camera0.position.z));
    }
  }
  // One step of cars and actors together; obstacles: the player (when known) and the actors.
  function advance(dt, at) {
    simClock += Math.max(0, dt);
    simTime.value = simClock;
    printClock += Math.max(0, dt);
    obstacles.length = 0;
    if (at) obstacles.push(playerObstacle);
    if (actors) for (const o of actors.obstacles) obstacles.push(o);
    traffic?.update(dt, obstacles, at ? ctx : {});
    if (feeder && traffic) for (const v of traffic.vehicles) feeder.vehicle(v, v.pilot.state, v.type.dims, printClock);
    if (actors) {
      actorCtx.cars = traffic?.vehicles ?? []; actorCtx.visible = ctx.visible;
      actorCtx.player = at ? actorPlayer : null;
      actors.update(dt, actorCtx);
      if (feeder) for (const a of actors.actors) feeder.actor(a, printClock);
      // Village dogs that barked back this step: their bark, distance from the listener.
      for (const ev of actors.events) {
        villageBark.x = ev.x; villageBark.z = ev.z;
        villageBark.distance = camera0 ? Math.hypot(ev.x - camera0.position.x, ev.z - camera0.position.z) : Infinity;
        events.emit('villageBark', villageBark);
      }
    }
  }
  return {
    enabled,
    group,
    graph,
    player,
    // The vehicle fleet (traffic/traffic.js) or null.
    traffic,
    // The live prints' mesh (snow/printsMesh.js, winter) or null; main.js adds it to the scene.
    prints: prints?.mesh ?? null,
    // People and animals (actors/actors.js) or null.
    actors,
    // Third-person dog controls (same interface as createWalkControls) or null for the walker.
    createControls: player ? (camera, canvas, options = {}) => {
      controls = createDogControls(camera, canvas, { ...options, player, meta, ground: surface ?? ground, dog: player.dog });
      return controls;
    } : null,
    // Events: 'villageBark' {x, z, distance} (a village dog barked back).
    on: events.on,
    update(dt, camera, activeControls = controls) {
      if (disposed) return;
      if (camera) camera0 = camera;
      const dogActive = Boolean(player && activeControls?.player === player);
      // Drawn only while controlled and not in its eye view; the idle dog is hidden and blocks nothing.
      if (dogs) dogs.update([player.instance(states[0], dogActive && !activeControls.camera?.eye)]);
      if (camera) { eye.x = camera.position.x; eye.y = camera.position.y; eye.z = camera.position.z; }
      // Contact shadows: the dog and the cars in drawContacts, the actors in drawActors (at their
      // drawn pose), all after this frame's step so they never trail the cars.
      const dogShadow = dogActive && !activeControls.camera?.eye;
      if (feeder && dogActive) feeder.dog(player.state, printClock);
      if (!(traffic || actors)) { drawContacts(dogShadow); contacts?.end(); printClock += Math.max(0, dt); prints?.sync(); }
      if (traffic || actors) {
        // The car stops for the active controller: the dog when controlled, else the walker (camera).
        const at = dogActive ? player.state : camera?.position;
        if (at) {
          Object.assign(playerObstacle, { x: at.x, z: at.z, r: dogActive ? DOG_RADIUS : WALKER_RADIUS });
          Object.assign(ctx.player, { x: at.x, z: at.z });
          Object.assign(actorPlayer, playerObstacle);
          // The player's wanted way tells cows and horses it pushes (none known: its motion).
          if (dogActive) dogIntent(player.state, actorPlayer);
          else { actorPlayer.vx = activeControls?.intent?.vx ?? NaN; actorPlayer.vz = activeControls?.intent?.vz ?? NaN; }
        }
        // main.js has updated the camera's matrices for this frame.
        if (camera) {
          eye.x = camera.position.x; eye.y = camera.position.y; eye.z = camera.position.z;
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
        drawContacts(dogShadow);
        prints?.sync();
        if (vehicles) drawVehicles();
        if (actors) drawActors();
        contacts?.end();
        if (horn) {
          clock += dt;
          for (const v of traffic.vehicles) {
            const s = v.pilot.state, h = hornOf(v);
            // Honk at the player or an animal in the way (people get a quiet wait).
            const who = s.blockedBy;
            h.stopped = s.blocked && Math.abs(s.speed) < .05 && (who === playerObstacle || who?.honk) ? h.stopped + dt : 0;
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
    // Fetches the Blender vehicles once (main.js calls it after the first frame); resolves to the
    // number of types switched (0 on failure, the procedural ones keep driving).
    loadVehicles() {
      if (vehicleLoad) return vehicleLoad;
      loadHorses();
      // The horses' coat tile: drawn after the first frame, a few ms a step (animals/mesh.js).
      if (horses && typeof document !== 'undefined') drawHorseCoat(params.quality === 'low' ? 'low' : 'high').then(ms => { coatMs = ms; });
      const loading = vehicles && !disposed ? loadVehicleModels(traffic.types, params.quality === 'low' ? ['mid', 'far'] : ['near', 'far']) : null;
      vehicleLoad = Promise.resolve(loading)
        .then(models => (disposed || !models ? 0 : vehicles.filter(m => {
          // A type that cannot switch keeps its procedural model; the others still switch.
          try { return Boolean(models[m.type]) && m.setModels(models[m.type]); } catch (error) { console.warn(`life: ${m.type} model unusable (${error?.message ?? error}), keeping the procedural one`); return false; }
        }).length))
        .catch(error => { if (!disposed) console.warn(`life: vehicle models unusable (${error?.message ?? error}), keeping the procedural vehicles`); return 0; });
      return vehicleLoad;
    },
    // The Blender horse (horse.glb): settles to true once its levels drew, false on failure (or none).
    get horseModel() { return horseLoad ?? Promise.resolve(false); },
    // Milliseconds the horses' coat tile took to draw (null until drawn).
    get coatMs() { return coatMs; },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(dogTimer); dogTimer = null;
      horn?.dispose();
      for (const m of vehicles ?? []) { group.remove(m.mesh); m.dispose(); }
      for (const m of [people, cows, villageDogs, horses]) if (m) { group.remove(m.mesh); m.dispose(); }
      if (dogs) { group.remove(dogs.mesh); dogs.dispose(); }
      if (contacts) { group.remove(contacts.mesh); if (contacts.horseMesh) group.remove(contacts.horseMesh); contacts.dispose(); }
      if (prints) { prints.mesh.parent?.remove(prints.mesh); prints.dispose(); }
      group.parent?.remove(group);
    },
    stats() {
      if (disposed) return actors ? { enabled, meshes: 0, actors: 0, cars: 0, people: 0, cows: 0, dogs: 0, horses: 0 } : { enabled, meshes: 0, actors: 0 };
      const cars = traffic ? traffic.vehicles.length : 0, n = actors?.actors.length ?? 0;
      const meshes = (dogs ? 1 : 0) + (contacts ? 1 : 0) + (contacts?.horseMesh ? 1 : 0) + (vehicles?.length ?? 0) + [people, cows, villageDogs, horses].filter(Boolean).length;
      const stats = { enabled, meshes, actors: (player ? 1 : 0) + cars + n };
      return actors ? { ...stats, cars, people: actors.count('people'), cows: actors.count('cow'), dogs: actors.count('dog'), horses: actors.count('horse') } : stats;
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

// Browser only; ?vehicleModel=procedural keeps the procedural vehicles. A type whose levels fail
// validation keeps its procedural model (one warning).
function defaultVehicleModels(types, lods) {
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  if (new URLSearchParams(location.search).get('vehicleModel') === 'procedural') return null;
  const onError = (error, type) => console.warn(`life: ${type} model unusable (${error?.message ?? error}), keeping the procedural one`);
  return import('./vehicles/glb.js').then(m => m.fetchVehicleModels(`${import.meta.env.BASE_URL}models/vehicles.glb`, types, { lods, onError }));
}

// Browser only; ?horseModel=procedural keeps the procedural horse.
function defaultHorseModel() {
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  if (new URLSearchParams(location.search).get('horseModel') === 'procedural') return null;
  return import('./animals/horseGlb.js').then(m => m.fetchHorseModel(`${import.meta.env.BASE_URL}models/horse.glb`));
}

// Browser only; ?dogModel=procedural keeps the procedural dog.
function defaultDogModel(dog) {
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  if (new URLSearchParams(location.search).get('dogModel') === 'procedural') return null;
  return import('./dog/glb.js').then(m => m.fetchDogModel(`${import.meta.env.BASE_URL}models/player-dog.glb`, dog));
}
