// One InstancedMesh for all life people (model.js): vertex colours, coat, trousers and headwear in the
// instance's paints, no textures, the walk cycle in a TSL positionNode (rigNode.js). The world
// transform lives in the instance attributes, so the instance matrices stay identity and the
// bounding sphere is kept around the active instances by hand (shadow cascades and the view frustum
// cull it like any mesh). Instances beyond count are not drawn; with none the mesh is hidden.
import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, normalWorld, step, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { buildPersonGeometry, VERTEX_OFFSETS, VERTEX_STRIDE, PERSON_HEIGHT } from './model.js';
import { personPositionNode } from './rigNode.js';
import { createPeopleInstanceArray, writePeopleInstance, PEOPLE_INSTANCE_OFFSETS, PEOPLE_INSTANCE_STRIDE } from './instances.js';

const SNOW_FILL = [.62, .66, .74];
const RADIUS = PERSON_HEIGHT * .62;

// albedo: direct-light scale (the dog's coatAlbedoScale of the scene look); snowFill: 0..1 winter
// snow-bounce fill (the dog's snowFillFactor).
export function createPeopleMesh({ capacity = 24, albedo = 1, snowFill = 0 } = {}) {
  const data = buildPersonGeometry();
  const array = createPeopleInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, PEOPLE_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  // Two vertex buffers in all (WebGPU allows 8 per pipeline): per vertex and per instance.
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  for (const [name, offset] of Object.entries(PEOPLE_INSTANCE_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, PERSON_HEIGHT / 2, 0), RADIUS);

  const slot = attribute('slot', 'float'), shade = attribute('color', 'vec3');
  const isSlot = id => step(id - .5, slot).sub(step(id + .5, slot));
  const paint = attribute('pplCoat', 'vec4').xyz.mul(isSlot(1)).add(attribute('pplLegs', 'vec4').xyz.mul(isSlot(2))).add(attribute('pplHat', 'vec4').xyz.mul(isSlot(3)));
  const baseColor = mix(shade, paint.mul(shade), step(.5, slot));
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .92, metalness: 0 });
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
  if (!season.summer && snowFill > 0) {
    // Cool bounce from the snow, mostly from below (as the dog's coat), proportional to the colour.
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    material.emissiveNode = baseColor.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce);
  }
  material.positionNode = personPositionNode();
  material.name = 'life people (rig)';

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'life people';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), RADIUS);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  return {
    mesh,
    triangles: data.triangles,
    capacity,
    // states: flat objects (instances.js layout); the first n are drawn.
    update(states) {
      const n = Math.min(states.length, capacity);
      box.makeEmpty();
      for (let i = 0; i < n; i++) {
        writePeopleInstance(array, i, states[i]);
        if ((states[i].scale ?? 1) > 0) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.center.y += PERSON_HEIGHT / 2;
        mesh.boundingSphere.radius = RADIUS + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
