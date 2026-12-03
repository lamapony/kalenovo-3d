// One InstancedMesh per life vehicle type (types.js): vertex colours, body panels in the instance's
// paint, no textures, wheels and body pose in a TSL
// positionNode (rigNode.js). The world transform lives in the instance attributes, so the instance
// matrices stay identity and the bounding sphere is kept around the active instances by hand
// (shadow cascades and the view frustum cull it like any mesh). Instances beyond count are not
// drawn; with no active instance the mesh is hidden.
import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, normalWorld, step, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { PART, VERTEX_OFFSETS, VERTEX_STRIDE } from './model.js';
import { VEHICLE_TYPES } from './types.js';
import { vehiclePositionNode } from './rigNode.js';
import { createVehicleInstanceArray, writeVehicleInstance, VEHICLE_INSTANCE_OFFSETS, VEHICLE_INSTANCE_STRIDE } from './instances.js';

const BRAKE_GLOW = [1.4, .06, .03];
const SNOW_FILL = [.62, .66, .74];

// albedo: direct-light scale of the paint (the dog's coatAlbedoScale of the scene look), so the
// muted green stays muted under the bright snow exposure; snowFill: 0..1 winter snow-bounce fill
// (the dog's snowFillFactor), so faces in shade keep their colour instead of going black.
export function createVehicleMesh({ type = VEHICLE_TYPES[0], capacity = 6, albedo = 1, snowFill = 0 } = {}) {
  const data = type.build(), dims = type.dims;
  const array = createVehicleInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, VEHICLE_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  // Two vertex buffers in all (WebGPU allows 8 per pipeline): per vertex and per instance.
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  for (const [name, offset] of Object.entries(VEHICLE_INSTANCE_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
  const radius = Math.hypot(dims.length / 2 + .2, dims.width / 2, dims.height);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);

  const part = attribute('part', 'float');
  const is = id => step(id - .5, part).sub(step(id + .5, part));
  // Painted steel like the parked passport vehicles (village/kit/materials.js paintedMetal).
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .5, metalness: .3 });
  const vertexColor = attribute('color', 'vec3');
  // Paint panels: the instance's paint (up to three per type) times the vertex shade.
  const paintIndex = attribute('carWheel', 'vec4').z;
  let paint = vec3(...type.paints[0]);
  type.paints.slice(1, 3).forEach((c, k) => { paint = mix(paint, vec3(...c), step(k + .5, paintIndex)); });
  const baseColor = type.paints.length && data.part.includes(PART.paint) ? mix(vertexColor, paint.mul(vertexColor), is(PART.paint)) : vertexColor;
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
  // Glass is smoother (sky reflections); tail lamps glow red while braking.
  material.roughnessNode = mix(float(.5), float(.15), is(PART.glass));
  let emissive = vec3(...BRAKE_GLOW).mul(is(PART.lamp)).mul(attribute('carTilt', 'vec4').w);
  if (!season.summer && snowFill > 0) {
    // Cool bounce from the snow, mostly from below (as the dog's coat), proportional to the paint.
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    emissive = emissive.add(baseColor.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce));
  }
  material.emissiveNode = emissive;
  material.positionNode = vehiclePositionNode();
  material.name = `life vehicle ${type.name} (rig)`;

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = type.name === 'uaz' ? 'life vehicles' : `life vehicles ${type.name}`;
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  return {
    mesh,
    type: type.name,
    triangles: data.triangles,
    capacity,
    // states: flat objects (instances.js layout); the first n are drawn.
    update(states) {
      const n = Math.min(states.length, capacity);
      box.makeEmpty();
      for (let i = 0; i < n; i++) {
        writeVehicleInstance(array, i, states[i]);
        if ((states[i].scale ?? 1) > 0) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.center.y += dims.height / 2;
        mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
