// One InstancedMesh for life dogs (instance 0 is the player): vertex colours, no textures,
// animation in a TSL positionNode. The world transform lives in the instance attributes, so
// the instance matrices stay identity and the bounding sphere is kept around the active
// instances by hand (shadow cascades and the view frustum cull it like any mesh).
// setModel swaps in other per-vertex data (the Blender glb) with the same layout and material;
// while pending the instances draw at scale 0, so nothing pops and the pipeline is compiled.
import * as THREE from 'three/webgpu';
import { attribute, float, max, normalWorld, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { buildDogGeometry, VERTEX_STRIDE, VERTEX_OFFSETS } from './model.js';
import { quadrupedPositionNode } from './rigNode.js';
import { createInstanceArray, writeInstance, INSTANCE_OFFSETS, INSTANCE_STRIDE } from './instances.js';

const SNOW_FILL = [.62, .66, .74];

// snowFill: 0..1 strength of the winter snow-bounce fill (snowFillFactor of the sun height);
// albedo: direct-light scale of the coat (coatAlbedoScale of the scene look).
export function createDogMesh(dog, rig, { capacity = 8, snowFill = 1, albedo = 1 } = {}) {
  let data = buildDogGeometry(dog, rig);
  const array = createInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const radius = Math.max(dog.lengthM, dog.heightM) * 1.4;
  // Two vertex buffers in all (WebGPU allows 8 per pipeline): per vertex and per instance.
  const makeGeometry = interleaved => {
    const g = new THREE.BufferGeometry();
    const vertexBuffer = new THREE.InterleavedBuffer(interleaved, VERTEX_STRIDE);
    for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
    for (const [name, offset] of Object.entries(INSTANCE_OFFSETS))
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return g;
  };
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: .96, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35,
  });
  const baseColor = attribute('color', 'vec3');
  // Lower direct albedo in strong sun keeps the saddle mid-dark and the cream off white.
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
  if (!season.summer && snowFill > 0) {
    // Soft cool snow-bounce fill for winter fur, mostly from below (fades with the daylight):
    // proportional to the coat so the zones keep their contrast and the saddle stays mid grey
    // in shade, never black.
    const snowBounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    material.emissiveNode = baseColor.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(snowBounce);
  }
  material.positionNode = quadrupedPositionNode(rig);
  material.name = 'life dog (rig)';
  const mesh = new THREE.InstancedMesh(makeGeometry(data.interleaved), material, capacity);
  mesh.name = 'life dogs';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  let pending = false;
  return {
    mesh,
    get triangles() { return data.triangles; },
    get pending() { return pending; },
    // Hold every instance at scale 0 (still drawn) until the model is settled.
    setPending(value) { pending = !!value; },
    // Same vertex layout, same material: one new geometry, the old one is released.
    setModel(next) {
      const old = mesh.geometry;
      mesh.geometry = makeGeometry(next.interleaved);
      // The instance buffer lives on in the new geometry: release only the old vertex buffer.
      for (const name of Object.keys(INSTANCE_OFFSETS)) old.deleteAttribute(name);
      old.dispose();
      data = next;
    },
    // states: flat objects (instances.js layout); hidden ones get scale 0.
    update(states) {
      const n = Math.min(states.length, capacity);
      box.makeEmpty();
      for (let i = 0; i < n; i++) {
        const shown = (states[i].scale ?? 1) > 0;
        writeInstance(array, i, pending ? { ...states[i], scale: 0 } : states[i]);
        if (shown) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
    },
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}
