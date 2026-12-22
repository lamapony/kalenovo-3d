// Life vehicles of one type (types.js): vertex colours, body panels in the instance's paint, no
// textures, wheels and body pose in a TSL positionNode (rigNode.js). Levels of detail: a near
// InstancedMesh for the vehicles within `nearDistance` of the eye (2 m of hysteresis), a far one
// for the rest, and a shadow twin (SHADOW_LAYER, far model) for the first `casters` vehicles, so
// every cascade draws the light model. All three share the material (one pipeline) and each has
// its own instance buffer (three vec4, instances.js). Until setModels (the Blender glb, glb.js)
// the far mesh and the twin draw the procedural model and the near mesh nothing, so a failed or
// slow download leaves the old vehicles driving. The world transform lives in the instance
// attributes: the instance matrices stay identity and the bounding spheres follow the instances.
import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, normalWorld, step, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { SHADOW_LAYER } from '../../village/shadowMerge.js';
import { PART, VERTEX_OFFSETS, VERTEX_STRIDE } from './model.js';
import { VEHICLE_TYPES } from './types.js';
import { vehiclePositionNode } from './rigNode.js';
import { createVehicleInstanceArray, writeVehicleInstance, VEHICLE_INSTANCE_OFFSETS, VEHICLE_INSTANCE_STRIDE } from './instances.js';

const BRAKE_GLOW = [1.4, .06, .03];
const SNOW_FILL = [.62, .66, .74];
export const NEAR_DISTANCE = Object.freeze({ high: 40, low: 20 });
const HYSTERESIS = 2;

// Pure: which states draw near. states: instance states (x, z); eye {x, z}; was: WeakMap of the
// previous choice per state (updated); near/far: reused output lists. A vehicle turns near under
// distance - hysteresis and far beyond distance + hysteresis. enabled false: all far.
export function splitByDistance(states, eye, { distance, enabled = true, was, near, far }) {
  near.length = 0; far.length = 0;
  const inner = (distance - HYSTERESIS) ** 2, outer = (distance + HYSTERESIS) ** 2;
  for (const s of states) {
    const dx = s.x - eye.x, dz = s.z - eye.z, d2 = dx * dx + dz * dz;
    const isNear = enabled && (was.get(s) ? d2 < outer : d2 < inner);
    was.set(s, isNear);
    (isNear ? near : far).push(s);
  }
  return { near, far };
}

// albedo: direct-light scale of the paint (the dog's coatAlbedoScale of the scene look), so the
// muted green stays muted under the bright snow exposure; snowFill: 0..1 winter snow-bounce fill
// (the dog's snowFillFactor), so faces in shade keep their colour instead of going black;
// quality: 'high' (near model within 40 m) or 'low' (the mid model within 20 m).
export function createVehicleMesh({ type = VEHICLE_TYPES[0], capacity = 6, albedo = 1, snowFill = 0, quality = 'high' } = {}) {
  const fallback = type.build(), dims = type.dims;
  const radius = Math.hypot(dims.length / 2 + .2, dims.width / 2, dims.height);
  const material = createVehicleMaterial(type, { albedo, snowFill });

  // One vertex buffer per model, shared by the levels that draw it (far mesh and shadow twin).
  const vertexBuffers = new WeakMap();
  function makeGeometry(data, instanceBuffer) {
    const geometry = new THREE.BufferGeometry();
    let vertexBuffer = vertexBuffers.get(data);
    if (!vertexBuffer) { vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE); vertexBuffers.set(data, vertexBuffer); }
    for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
    for (const [name, offset] of Object.entries(VEHICLE_INSTANCE_OFFSETS))
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return geometry;
  }
  // One instanced mesh with its own instance buffer.
  function makeLevel(name, data, { shadow = false } = {}) {
    const array = createVehicleInstanceArray(capacity);
    const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, VEHICLE_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.InstancedMesh(makeGeometry(data, instanceBuffer), material, capacity);
    mesh.name = name;
    mesh.count = 0; mesh.visible = false;
    mesh.castShadow = shadow; mesh.receiveShadow = !shadow;
    if (shadow) mesh.layers.set(SHADOW_LAYER);
    mesh.matrixAutoUpdate = false;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return { mesh, array, instanceBuffer };
  }
  const base = type.name === 'uaz' ? 'life vehicles' : `life vehicles ${type.name}`;
  const far = makeLevel(base, fallback);
  const near = makeLevel(`${base} near`, fallback);
  const caster = makeLevel(`${base} shadow`, fallback, { shadow: true });
  far.mesh.add(caster.mesh, near.mesh); // children[0]: the shadow twin, as every life kind
  let models = null, triangles = { near: 0, far: fallback.triangles };
  const nearDistance = NEAR_DISTANCE[quality] ?? NEAR_DISTANCE.high, nearLevel = quality === 'low' ? 'mid' : 'near';
  const was = new WeakMap(), lists = { near: [], far: [] };
  const box = new THREE.Box3(), point = new THREE.Vector3();
  function fit(level, states, n) {
    for (let i = 0; i < n; i++) writeVehicleInstance(level.array, i, states[i]);
    level.mesh.count = n; level.mesh.visible = n > 0;
    if (!n) return;
    box.makeEmpty();
    for (let i = 0; i < n; i++) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
    box.getCenter(level.mesh.boundingSphere.center);
    level.mesh.boundingSphere.center.y += dims.height / 2;
    level.mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
    level.instanceBuffer.needsUpdate = true;
  }
  function swap(level, data) {
    const old = level.mesh.geometry;
    level.mesh.geometry = makeGeometry(data, level.instanceBuffer);
    // The instance buffer lives on in the new geometry: release only the old vertex data.
    for (const name of Object.keys(VEHICLE_INSTANCE_OFFSETS)) old.deleteAttribute(name);
    old.dispose();
  }
  return {
    mesh: far.mesh,
    near: near.mesh,
    caster: caster.mesh,
    capacity,
    type: type.name,
    get triangles() { return triangles; },
    get loaded() { return models !== null; },
    // Blender levels {near, mid, far} (glb.js); the near mesh takes near (high) or mid (low).
    setModels(levels) {
      if (models || !levels?.far || !levels[nearLevel]) return false;
      models = levels;
      swap(far, levels.far); swap(caster, levels.far); swap(near, levels[nearLevel]);
      triangles = { near: levels[nearLevel].triangles, far: levels.far.triangles };
      return true;
    },
    // states: instance states to draw, the first `casters` cast shadows (cull.js); eye {x, z}.
    update(states, casters = states.length, eye = null) {
      const n = Math.min(states.length, capacity), c = Math.min(casters, n);
      const list = states.length > capacity ? states.slice(0, capacity) : states;
      splitByDistance(list, eye ?? { x: Infinity, z: Infinity }, { distance: nearDistance, enabled: models !== null && eye !== null, was, ...lists });
      fit(near, lists.near, lists.near.length);
      fit(far, lists.far, lists.far.length);
      fit(caster, list, c);
      // The far mesh is the parent: keep it in the scene graph while any level draws.
      far.mesh.visible = n > 0;
    },
    dispose() {
      far.mesh.remove(near.mesh, caster.mesh);
      for (const level of [near, far, caster]) { level.mesh.dispose(); level.mesh.geometry.dispose(); }
      material.dispose();
    },
  };
}

// Painted steel like the parked passport vehicles; tail lamps glow red while braking; snow-bounce
// fill in winter.
export function createVehicleMaterial(type, { albedo = 1, snowFill = 0 } = {}) {
  const part = attribute('part', 'float');
  const is = id => step(id - .5, part).sub(step(id + .5, part));
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .5, metalness: .3 });
  const vertexColor = attribute('color', 'vec3');
  // Paint panels: the instance's paint (up to three per type) times the vertex shade.
  const paintIndex = attribute('carWheel', 'vec4').z;
  let paint = vec3(...type.paints[0]);
  type.paints.slice(1, 3).forEach((c, k) => { paint = mix(paint, vec3(...c), step(k + .5, paintIndex)); });
  const baseColor = mix(vertexColor, paint.mul(vertexColor), is(PART.paint));
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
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
  return material;
}
