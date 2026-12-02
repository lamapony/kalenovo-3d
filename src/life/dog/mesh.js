// One InstancedMesh for life dogs (instance 0 is the player): vertex colours, no textures,
// animation in a TSL positionNode. The world transform lives in the instance attributes, so
// the instance matrices stay identity and the bounding sphere is kept around the active
// instances by hand (shadow cascades and the view frustum cull it like any mesh).
import * as THREE from 'three/webgpu';
import { attribute, float, max, normalWorld, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { buildDogGeometry, VERTEX_STRIDE, VERTEX_OFFSETS } from './model.js';
import { quadrupedPositionNode } from './rigNode.js';
import { createInstanceArray, writeInstance, INSTANCE_OFFSETS, INSTANCE_STRIDE } from './instances.js';

export function createDogMesh(dog, rig, { capacity = 8 } = {}) {
  const data = buildDogGeometry(dog, rig);
  const geometry = new THREE.BufferGeometry();
  // Two vertex buffers in all (WebGPU allows 8 per pipeline): per vertex and per instance.
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  const array = createInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  for (const [name, offset] of Object.entries(INSTANCE_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: .96, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35,
  });
  const baseColor = attribute('color', 'vec3');
  material.colorNode = baseColor;
  if (!season.summer) {
    // Soft cool snow-bounce fill for winter fur: compressed curve lifts mid-dark saddle out of
    // black in shade while keeping bright cream fur from clipping or triggering bloom in sun.
    const snowBounce = float(1).sub(max(normalWorld.y, 0).mul(.24));
    const fill = baseColor.div(baseColor.add(.3));
    material.emissiveNode = fill.mul(vec3(.19, .22, .28)).mul(snowBounce);
  }
  material.positionNode = quadrupedPositionNode(rig);
  material.name = 'life dog (rig)';
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'life dogs';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  const radius = Math.max(dog.lengthM, dog.heightM) * 1.4;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  return {
    mesh, triangles: data.triangles,
    // states: flat objects (instances.js layout); hidden ones get scale 0.
    update(states) {
      const n = Math.min(states.length, capacity);
      box.makeEmpty();
      for (let i = 0; i < n; i++) {
        writeInstance(array, i, states[i]);
        if ((states[i].scale ?? 1) > 0) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
