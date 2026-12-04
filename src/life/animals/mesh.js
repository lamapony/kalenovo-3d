// InstancedMeshes of the life animals with the dog's quadruped rig (dog/rigNode.js) and per-instance
// coats: cows (model.js, coat paint markers with patches) and village dogs (the procedural dog of
// dog/model.js, its coat remapped from dark to light by luminance into the instance's two colours).
// The world transform lives in the instance attributes, so the instance matrices stay identity and
// the bounding sphere is kept around the active instances by hand. Hidden with no active instance.
import * as THREE from 'three/webgpu';
import { attribute, dot, float, max, mix, normalWorld, smoothstep, step, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { VERTEX_OFFSETS, VERTEX_STRIDE } from '../dog/model.js';
import { quadrupedPositionNode } from '../dog/rigNode.js';
import { createAnimalInstanceArray, writeAnimalInstance, ANIMAL_INSTANCE_OFFSETS, ANIMAL_INSTANCE_STRIDE } from './instances.js';

const SNOW_FILL = [.62, .66, .74];
const LUMA = [.2126, .7152, .0722];

// Colour by paint index from a short list (mix chain, the index is an instance attribute).
function pick(list, index) {
  let c = vec3(...list[0]);
  list.slice(1).forEach((v, k) => { c = mix(c, vec3(...v), step(k + .5, index)); });
  return c;
}

// data: packed quadruped geometry (dog/model.js layout); rig: its quadrupedRig; coats: [[base, patch]]
// for 'markers' (cow paint markers) or [[dark, light]] for 'luma' (remap of real colours between
// luma[0] and luma[1]); radius: bounding radius of one animal; lift: centre height above its feet.
export function createAnimalMesh({ name, data, rig, coats, coatMode = 'markers', luma = [0, 1], capacity = 4, radius = 1.5, lift = .6, albedo = 1, snowFill = 0 } = {}) {
  const array = createAnimalInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, ANIMAL_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [attr, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  for (const [attr, offset] of Object.entries(ANIMAL_INSTANCE_OFFSETS))
    geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, lift, 0), radius);

  const vc = attribute('color', 'vec3'), paint = attribute('lifePaint', 'vec4').x;
  const a = pick(coats.map(c => c[0]), paint), b = pick(coats.map(c => c[1]), paint);
  let baseColor;
  if (coatMode === 'markers') baseColor = mix(vc, mix(a, b, vc.z).mul(vc.y), step(vc.x, -.5));
  else baseColor = mix(a, b, smoothstep(luma[0], luma[1], dot(vc, vec3(...LUMA))));
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .95, metalness: 0 });
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
  if (!season.summer && snowFill > 0) {
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    material.emissiveNode = baseColor.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce);
  }
  material.positionNode = quadrupedPositionNode(rig);
  material.name = `${name} (rig)`;

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  return {
    mesh,
    triangles: data.triangles,
    capacity,
    update(states) {
      const n = Math.min(states.length, capacity);
      box.makeEmpty();
      for (let i = 0; i < n; i++) {
        writeAnimalInstance(array, i, states[i]);
        if ((states[i].scale ?? 1) > 0) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.center.y += lift;
        mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
