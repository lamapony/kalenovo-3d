// The snow over the verge slabs, kerb beams and boards (vergeSnow.js vergeDrape) as one geometry,
// merged into the near terrain mesh (terrain.js addToNear): the same material as the snow beside
// it and no draw call of its own.
import * as THREE from 'three/webgpu';

export function drapeGeometry(drapes) {
  const positions = [], indices = [];
  for (const d of drapes) {
    const base = positions.length / 3;
    for (const v of d.positions) positions.push(v);
    for (const i of d.indices) indices.push(base + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
