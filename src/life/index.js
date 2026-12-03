import * as THREE from 'three/webgpu';
import dogDoc from '../../data/player-dog.json' with { type: 'json' };
import { quadrupedRig } from './rig.js';
import { validateDog } from './dog/params.js';
import { createDogPlayer } from './dog/player.js';
import { createDogMesh } from './dog/mesh.js';
import { createDogControls } from './dog/controller.js';

// The live layer is a separate sibling, never frozen by freezeMatrices or merged into TiledBuilders.
// ?life=1&player=dog: the player is a dog seen from behind (instance 0 of the dog mesh);
// createControls binds the DOM controller only when called, so createLife stays node-safe.
export function createLife({ params = {}, meta, ground = () => 0, houses } = {}) {
  const enabled = params.life === 1;
  const group = new THREE.Group();
  group.name = 'life';
  group.matrixAutoUpdate = false;
  let player = null, dogs = null, controls = null;
  const states = [{}];
  if (enabled && params.player === 'dog') {
    const { dog } = validateDog(dogDoc);
    const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
    dogs = createDogMesh(dog, rig);
    group.add(dogs.mesh);
    player = createDogPlayer({ meta, ground, rects: houses?.rects ?? [], fences: houses?.fenceColliders ?? [], dynamicBlockers: blockers, dog });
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
      controls = createDogControls(camera, canvas, { ...options, player, meta, ground, dog: player.dog });
      return controls;
    } : null,
    update() {
      if (!dogs) return;
      dogs.update([player.instance(states[0], !controls?.camera.eye)]);
    },
    blockers,
    stats() { return { enabled, meshes: dogs ? 1 : 0, actors: player ? 1 : 0 }; },
  };
}
