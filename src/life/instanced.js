// Instanced mesh of a life kind (people, cows, village dogs, a vehicle type) with a shadow twin.
// The world transform lives in the instance attributes, so the instance matrices stay identity and
// the bounding spheres are kept around the instances by hand. The mesh draws every instance it is
// given (beauty and AO pre-pass) and casts no shadow; its twin, a child on SHADOW_LAYER (only the
// shadow cameras see it), shares geometry, material and instance buffer and draws the first
// `casters` instances (cull.js puts the near ones first) with its own sphere, so cascades away
// from the near instances cull it. Hidden with no instance.
import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from '../village/shadowMerge.js';

// Levels of detail (`levels`, nearest first: [{ geometry, distance }]): each is a child InstancedMesh
// with its own instance buffer (stride/offsets) drawing the instances within its distance of the
// eye (splitLevels, 1 m of hysteresis); the mesh itself draws the rest with `geometry` (the far
// model), and the shadow twin always the far model with its own buffer.
// radius: bounding radius of one instance around its centre, lift metres above its feet;
// write(array, index, state) packs one instance state into the interleaved instance array.
export function createLifeInstances({ geometry, material, capacity, name, radius, lift, array, instanceBuffer, write, levels = [], stride, offsets }) {
  if (levels.length) return createLifeLevels({ geometry, material, capacity, name, radius, lift, array, instanceBuffer, write, levels, stride, offsets });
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

const HYSTERESIS = 1;
// Pure: level index per state by distance from the eye (distances ascending; beyond the last: the
// far level = distances.length). was: WeakMap of the previous level per state (updated), so a state
// on a border keeps its level within HYSTERESIS metres. out: reused arrays per level.
export function splitLevels(states, eye, distances, was, out) {
  for (const list of out) list.length = 0;
  for (const s of states) {
    const d = Math.hypot(s.x - eye.x, s.z - eye.z), prev = was.get(s);
    let level = distances.length;
    for (let k = 0; k < distances.length; k++) {
      const edge = distances[k] + (prev === undefined ? 0 : prev <= k ? HYSTERESIS : -HYSTERESIS);
      if (d < edge) { level = k; break; }
    }
    was.set(s, level);
    out[level].push(s);
  }
  return out;
}

function createLifeLevels({ geometry, material, capacity, name, radius, lift, array, instanceBuffer, write, levels, stride, offsets }) {
  const make = (geo, label, arr = new Float32Array(capacity * stride), buffer = null) => {
    const g = new THREE.BufferGeometry();
    for (const [key, attr] of Object.entries(geo.attributes)) if (!(key in offsets)) g.setAttribute(key, attr);
    const buf = buffer ?? new THREE.InstancedInterleavedBuffer(arr, stride).setUsage(THREE.DynamicDrawUsage);
    for (const [key, offset] of Object.entries(offsets)) g.setAttribute(key, new THREE.InterleavedBufferAttribute(buf, 4, offset));
    g.boundingSphere = geo.boundingSphere?.clone() ?? null;
    const mesh = new THREE.InstancedMesh(g, material, capacity);
    mesh.name = label; mesh.count = 0; mesh.visible = false;
    mesh.castShadow = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return { mesh, array: arr, buffer: buf };
  };
  const far = { mesh: new THREE.InstancedMesh(geometry, material, capacity), array, buffer: instanceBuffer };
  far.mesh.name = name; far.mesh.count = 0; far.mesh.visible = false;
  far.mesh.castShadow = false; far.mesh.receiveShadow = true; far.mesh.matrixAutoUpdate = false;
  far.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const near = levels.map((l, k) => make(l.geometry, `${name} lod${k}`));
  const caster = make(geometry, `${name} shadow`);
  caster.mesh.castShadow = true; caster.mesh.receiveShadow = false;
  caster.mesh.layers.set(SHADOW_LAYER);
  // The far mesh is the parent of the other levels; while it has no instance of its own it leaves
  // every layer (layers are not inherited, visibility is), so it draws nothing while a near one does.
  const root = far.mesh;
  for (const l of [caster, ...near]) root.add(l.mesh);
  const all = [...near, far], distances = levels.map(l => l.distance), was = new WeakMap(), lists = all.map(() => []);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  function fill(level, states, n) {
    for (let i = 0; i < n; i++) write(level.array, i, states[i]);
    level.mesh.count = n; level.mesh.visible = n > 0;
    if (!n) return;
    box.makeEmpty();
    for (let i = 0; i < n; i++) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
    box.getCenter(level.mesh.boundingSphere.center);
    level.mesh.boundingSphere.center.y += lift;
    level.mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
    level.buffer.needsUpdate = true;
  }
  return {
    mesh: root,
    caster: caster.mesh,
    levels: all.map(l => l.mesh),
    capacity,
    update(states, casters = states.length, eye = null) {
      const n = Math.min(states.length, capacity), c = Math.min(casters, n);
      const list = states.length > capacity ? states.slice(0, capacity) : states;
      if (eye) splitLevels(list, eye, distances, was, lists);
      else { for (const l of lists) l.length = 0; lists[lists.length - 1].push(...list); }
      for (let k = 0; k < all.length; k++) fill(all[k], lists[k], lists[k].length);
      fill(caster, list, c);
      root.visible = n > 0;
      if (lists[lists.length - 1].length) root.layers.set(0); else root.layers.disableAll();
    },
    dispose() {
      for (const l of [...near, caster]) { root.remove(l.mesh); l.mesh.dispose(); l.mesh.geometry.dispose(); }
      far.mesh.dispose();
      geometry.dispose();
      for (const l of levels) l.geometry.dispose();
      material.dispose();
    },
  };
}
