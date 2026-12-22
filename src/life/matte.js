// The matte material of coats and clothes. gloss: share of the usual dielectric reflection (4 %).
// A look that exposes the snow brighter scales the colours of life down (lifeGain in
// dog/params.js); without the same scale on the reflection a dark coat keeps a grey veil, which
// the brighter exposure lifts: the player's dark saddle drew at L 33 instead of 18. 1 for every other look:
// then it is the plain standard material.
import * as THREE from 'three/webgpu';

export function matteMaterial({ gloss = 1, ...options } = {}) {
  return gloss === 1 ? new THREE.MeshStandardNodeMaterial(options)
    : new THREE.MeshPhysicalNodeMaterial({ ...options, specularIntensity: gloss });
}
