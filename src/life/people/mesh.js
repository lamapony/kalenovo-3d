// One InstancedMesh for all life people (model.js): vertex colours, coat, trousers and headwear in the
// instance's paints, no textures, the walk cycle in a TSL positionNode (rigNode.js). Instances and
// the shadow twin as in ../instanced.js; with none the mesh is hidden.
import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, normalWorld, step, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { buildPersonGeometry, VERTEX_OFFSETS, VERTEX_STRIDE, PERSON_HEIGHT } from './model.js';
import { personPositionNode } from './rigNode.js';
import { createLifeInstances } from '../instanced.js';
import { matteMaterial } from '../matte.js';
import { calm, FILL_CHROMA } from '../paint.js';
import { createPeopleInstanceArray, writePeopleInstance, PEOPLE_INSTANCE_OFFSETS, PEOPLE_INSTANCE_STRIDE } from './instances.js';

const SNOW_FILL = [.62, .66, .74];
const RADIUS = PERSON_HEIGHT * .62;

// albedo: direct-light scale (the dog's coatAlbedoScale of the scene look); snowFill: 0..1 winter
// snow-bounce fill (the dog's snowFillFactor); gloss: ../matte.js.
// Levels of detail (model.js LEVELS): near within NEAR_DISTANCE, mid to MID_DISTANCE, far beyond;
// quality 'low' (the phone) draws the mid model as its near one within PHONE_DISTANCE.
export const PEOPLE_LOD = Object.freeze({ high: [['near', 12], ['mid', 35]], low: [['mid', 20]] });

function vertexGeometry(data) {
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, PERSON_HEIGHT / 2, 0), RADIUS);
  return geometry;
}

export function createPeopleMesh({ capacity = 24, albedo = 1, snowFill = 0, gloss = 1, clock, quality = 'high' } = {}) {
  const data = buildPersonGeometry({ level: 'far' });
  const array = createPeopleInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, PEOPLE_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  // Two vertex buffers in all (WebGPU allows 8 per pipeline): per vertex and per instance.
  const geometry = vertexGeometry(data);
  for (const [name, offset] of Object.entries(PEOPLE_INSTANCE_OFFSETS))
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
  const levels = (PEOPLE_LOD[quality] ?? PEOPLE_LOD.high).map(([level, distance]) => ({ geometry: vertexGeometry(buildPersonGeometry({ level })), distance, level }));

  const slot = attribute('slot', 'float'), shade = attribute('color', 'vec3');
  const isSlot = id => step(id - .5, slot).sub(step(id + .5, slot));
  const paint = attribute('pplCoat', 'vec4').xyz.mul(isSlot(1)).add(attribute('pplLegs', 'vec4').xyz.mul(isSlot(2))).add(attribute('pplHat', 'vec4').xyz.mul(isSlot(3)));
  const baseColor = mix(shade, calm(paint).mul(shade), step(.5, slot));
  const material = matteMaterial({ gloss, roughness: .92, metalness: 0 });
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
  if (!season.summer && snowFill > 0) {
    // Cool bounce from the snow, mostly from below (as the dog's coat), proportional to the colour.
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    material.emissiveNode = calm(baseColor, FILL_CHROMA).mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce);
  }
  material.positionNode = personPositionNode(clock);
  material.name = 'life people (rig)';

  const life = createLifeInstances({
    geometry, material, capacity, name: 'life people', radius: RADIUS, lift: PERSON_HEIGHT / 2, array, instanceBuffer, write: writePeopleInstance,
    levels, stride: PEOPLE_INSTANCE_STRIDE, offsets: PEOPLE_INSTANCE_OFFSETS,
  });
  return {
    ...life,
    triangles: data.triangles,
  };
}
