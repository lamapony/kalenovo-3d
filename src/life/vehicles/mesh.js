// One InstancedMesh for life vehicles: vertex colours, no textures, wheels and body pose in a TSL
// positionNode (rigNode.js). The world transform lives in the instance attributes, so the instance
// matrices stay identity and the bounding sphere is kept around the active instances by hand
// (shadow cascades and the view frustum cull it like any mesh). Instances beyond count are not
// drawn; with no active instance the mesh is hidden.
import * as THREE from 'three/webgpu';
import { attribute, float, mix, step, vec3 } from 'three/tsl';
import { buildUazGeometry, PART, VERTEX_OFFSETS, VERTEX_STRIDE, VEHICLE_DIMS } from './model.js';
import { vehiclePositionNode } from './rigNode.js';
import { createVehicleInstanceArray, writeVehicleInstance, VEHICLE_INSTANCE_OFFSETS, VEHICLE_INSTANCE_STRIDE } from './instances.js';

const BRAKE_GLOW = [1.4, .06, .03];

export function createVehicleMesh({ capacity = 6 } = {}) {
  const data = buildUazGeometry();
  const array = createVehicleInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, VEHICLE_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  // Two vertex buffers in all (WebGPU allows 8 per pipeline): per vertex and per instance.
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  for (const [name, offset] of Object.entries(VEHICLE_INSTANCE_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
  const radius = Math.hypot(VEHICLE_DIMS.length / 2 + .2, VEHICLE_DIMS.width / 2, VEHICLE_DIMS.height);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);

  const part = attribute('part', 'float');
  const is = id => step(id - .5, part).sub(step(id + .5, part));
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .72, metalness: 0 });
  material.colorNode = attribute('color', 'vec3');
  // Glass is smoother (sky reflections); tail lamps glow red while braking.
  material.roughnessNode = mix(float(.72), float(.18), is(PART.glass));
  material.emissiveNode = vec3(...BRAKE_GLOW).mul(is(PART.lamp)).mul(attribute('carTilt', 'vec4').w);
  material.positionNode = vehiclePositionNode();
  material.name = 'life vehicle (rig)';

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'life vehicles';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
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
        writeVehicleInstance(array, i, states[i]);
        if ((states[i].scale ?? 1) > 0) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.center.y += VEHICLE_DIMS.height / 2;
        mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
