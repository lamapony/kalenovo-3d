// Instanced mesh of a life kind (people, cows, village dogs, a vehicle type) with a shadow twin.
// The world transform lives in the instance attributes, so the instance matrices stay identity and
// the bounding spheres are kept around the instances by hand. The mesh draws every instance it is
// given (beauty and AO pre-pass) and casts no shadow; its twin, a child on SHADOW_LAYER (only the
// shadow cameras see it), shares geometry, material and instance buffer and draws the first
// `casters` instances (cull.js puts the near ones first) with its own sphere, so cascades away
// from the near instances cull it. Hidden with no instance.
import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from '../village/shadowMerge.js';

// radius: bounding radius of one instance around its centre, lift metres above its feet;
// write(array, index, state) packs one instance state into the interleaved instance array.
export function createLifeInstances({ geometry, material, capacity, name, radius, lift, array, instanceBuffer, write }) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = false; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const caster = new THREE.InstancedMesh(geometry, material, capacity);
  caster.name = `${name} shadow`;
  caster.count = 0; caster.visible = false;
  caster.castShadow = true; caster.receiveShadow = false;
  caster.layers.set(SHADOW_LAYER);
  caster.matrixAutoUpdate = false;
  caster.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  mesh.add(caster);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  function fit(sphere, states, from, to) {
    box.makeEmpty();
    for (let i = from; i < to; i++) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
    box.getCenter(sphere.center);
    sphere.center.y += lift;
    sphere.radius = radius + box.getSize(point).length() / 2;
  }
  return {
    mesh,
    caster,
    capacity,
    // states: instance states to draw (the first `casters` also cast shadows; default all).
    update(states, casters = states.length) {
      const n = Math.min(states.length, capacity), c = Math.min(casters, n);
      for (let i = 0; i < n; i++) write(array, i, states[i]);
      mesh.count = n; mesh.visible = n > 0;
      caster.count = c; caster.visible = c > 0;
      if (n) fit(mesh.boundingSphere, states, 0, n);
      if (c) fit(caster.boundingSphere, states, 0, c);
      if (n) instanceBuffer.needsUpdate = true;
    },
    dispose() {
      mesh.remove(caster);
      caster.dispose();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
