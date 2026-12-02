import * as THREE from 'three/webgpu';
import dogDoc from '../../data/player-dog.json' with { type: 'json' };
import { quadrupedRig } from './rig.js';
import { validateDog, snowFillFactor, coatAlbedoScale } from './dog/params.js';
import { createDogPlayer } from './dog/player.js';
import { createDogMesh } from './dog/mesh.js';
import { createDogControls } from './dog/controller.js';

// The live layer is a separate sibling, never frozen by freezeMatrices or merged into TiledBuilders.
// ?life=1&player=dog: the player is a dog seen from behind (instance 0 of the dog mesh);
// createControls binds the DOM controller only when called, so createLife stays node-safe.
// The player dog is the Blender model (public/models/player-dog.glb) once it has loaded and
// validated; until then it draws at scale 0, and on any failure it is the procedural model.
// loadDogModel(dog) -> Promise<geometry> | null (null: procedural) is injectable for tests.
// surface(x, z): the drawn walk surface (roads, verge lips, curbs; paths.walkSurface) the dog
// stands on and its camera keeps clear of; the terrain ground without it.
export function createLife({ params = {}, meta, ground = () => 0, surface = null, houses, atmosphere, loadDogModel = defaultDogModel } = {}) {
  const enabled = params.life === 1;
  const group = new THREE.Group();
  group.name = 'life';
  group.matrixAutoUpdate = false;
  let player = null, dogs = null, controls = null, ready = Promise.resolve();
  const states = [{}];
  if (enabled && params.player === 'dog') {
    const { dog } = validateDog(dogDoc);
    const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
    dogs = createDogMesh(dog, rig, { snowFill: snowFillFactor(atmosphere?.sun?.elevation), albedo: coatAlbedoScale(atmosphere?.look) });
    group.add(dogs.mesh);
    const loading = loadDogModel(dog);
    if (loading) {
      dogs.setPending(true);
      let timer;
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), MODEL_TIMEOUT_MS); });
      ready = Promise.race([loading, timeout])
        .then(data => dogs.setModel(data))
        .catch(error => console.warn(`life: player dog model unusable (${error?.message ?? error}), using the procedural dog`))
        .finally(() => { dogs.setPending(false); clearTimeout(timer); });
    }
    player = createDogPlayer({ meta, ground: surface ?? ground, rects: houses?.rects ?? [], fences: houses?.fenceColliders ?? [], dynamicBlockers: blockers, dog });
    player.dog = dog;
    const spawn = meta?.defaultSpawn;
    if (spawn) player.place(spawn.x, spawn.z, 1.75);
    dogs.update([player.instance(states[0])]);
  }
  function blockers() { return false; }
  return {
    enabled,
    group,
    player,
    // Third-person dog controls (same interface as createWalkControls) or null for the walker.
    createControls: player ? (camera, canvas, options = {}) => {
      controls = createDogControls(camera, canvas, { ...options, player, meta, ground: surface ?? ground, dog: player.dog });
      return controls;
    } : null,
    update() {
      if (!dogs) return;
      dogs.update([player.instance(states[0], !controls?.camera.eye)]);
    },
    blockers,
    // Settles once the player dog model is final (glb or procedural fallback).
    get ready() { return ready; },
    stats() { return { enabled, meshes: dogs ? 1 : 0, actors: player ? 1 : 0 }; },
  };
}

const MODEL_TIMEOUT_MS = 10000;

// Browser only; ?dogModel=procedural keeps the procedural dog.
function defaultDogModel(dog) {
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  if (new URLSearchParams(location.search).get('dogModel') === 'procedural') return null;
  return import('./dog/glb.js').then(m => m.fetchDogModel(`${import.meta.env.BASE_URL}models/player-dog.glb`, dog));
}
