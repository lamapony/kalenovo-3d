import * as THREE from 'three/webgpu';

// The live layer is a separate sibling, never frozen by freezeMatrices or merged into TiledBuilders.
export function createLife({ params = {} } = {}) {
  const enabled = params.life === 1;
  const group = new THREE.Group();
  group.name = 'life';
  group.matrixAutoUpdate = false;
  return {
    enabled,
    group,
    update() {},
    blockers() { return false; },
    player: null,
    stats() { return { enabled, meshes: 0, actors: 0 }; },
  };
}
