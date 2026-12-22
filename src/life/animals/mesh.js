// InstancedMeshes of the life animals with the dog's quadruped rig (dog/rigNode.js) and per-instance
// coats: cows (model.js, coat paint markers with patches) and village dogs (the procedural dog of
// dog/model.js, its coat remapped from dark to light by luminance into the instance's two colours).
// Instances and the shadow twin as in ../instanced.js; hidden with no instance.
import * as THREE from 'three/webgpu';
import { abs, attribute, clamp, dot, float, fwidth, length, max, mix, mx_noise_float, normalWorld, positionGeometry, smoothstep, step, vec3 } from 'three/tsl';
import { PART, packGeometry } from '../dog/model.js';
import { season } from '../../season.js';
import { VERTEX_OFFSETS, VERTEX_STRIDE } from '../dog/model.js';
import { quadrupedPositionNode } from '../dog/rigNode.js';
import { createLifeInstances } from '../instanced.js';
import { matteMaterial } from '../matte.js';
import { calm, FILL_CHROMA, keepOwnHue, PAINT_CHROMA } from '../paint.js';
import { createAnimalInstanceArray, writeAnimalInstance, ANIMAL_INSTANCE_OFFSETS, ANIMAL_INSTANCE_STRIDE } from './instances.js';

const SNOW_FILL = [.62, .66, .74];
const LUMA = [.2126, .7152, .0722];

// Colour by paint index from a short list (mix chain, the index is an instance attribute).
function pick(list, index) {
  let c = vec3(...list[0]);
  list.slice(1).forEach((v, k) => { c = mix(c, vec3(...v), step(k + .5, index)); });
  return c;
}

// The cow's coat from the rest position (attribute restPosition, the same vertex data): patches
// from two octaves of noise with an edge one pixel wide at any distance (fwidth), ragged by the
// finer octave, each animal its own pattern (seed); a white belly and blaze for coats that have
// one; a short winter coat: a fine nap, rougher along the spine and the neck. paint: lifePaint
// (x coat index, z the animal's pattern seed).
export function cowCoat(coats, paint) {
  const rest = attribute('restPosition', 'vec3'), seed = paint.z;
  const a = pick(coats.map(c => c[0]), paint.x), b = pick(coats.map(c => c[1]), paint.x);
  const patches = pickScalar(coats.map(c => c[2]), paint.x), belly = pickScalar(coats.map(c => c[3]), paint.x);
  const off = vec3(seed.mul(37.1), seed.mul(11.7), seed.mul(23.3));
  const fine = mx_noise_float(rest.mul(6.5).add(off.yzx)).mul(.3);
  const v = mx_noise_float(rest.mul(vec3(1.7, 2.1, 1.5)).add(off)).add(fine).sub(float(.5).sub(patches).mul(1.1));
  const sharp = x => clamp(x.div(max(fwidth(x), 1e-4)).mul(.5).add(.5), 0, 1);
  const patch = sharp(v).mul(step(.01, patches));
  // White belly (under ~.74 m, ragged) and a blaze down the face.
  const under = sharp(float(.74).add(fine.mul(.2)).sub(rest.y));
  const blaze = sharp(float(.035).add(fine.mul(.05)).sub(abs(rest.x))).mul(step(rest.z, -.98)).mul(step(.85, rest.y));
  const white = max(under, blaze).mul(belly);
  // The body's form in the coat (the fill from snow and sky is unshadowed and proportional to the
  // colour, so in shade back, flank and belly drew one value, a cut-out): lighter towards the back
  // (COW_FORM over the rest height), darker on faces looking down (the belly, the underside).
  const n = attribute('normal', 'vec3');
  const form = mix(float(COW_FORM.low), float(COW_FORM.high), smoothstep(COW_FORM.from, COW_FORM.to, rest.y)).mul(float(1).sub(max(n.y.negate(), 0).mul(COW_FORM.under)));
  const napAmp = cowNap(season.summer);
  if (!napAmp) return mix(a, b, max(patch, white)).mul(form);
  const nap = mx_noise_float(rest.mul(vec3(40, 14, 40)).add(off)).mul(mix(float(napAmp[0]), float(napAmp[1]), smoothstep(1.15, 1.3, rest.y)));
  return mix(a, b, max(patch, white)).mul(nap.add(1)).mul(form);
}
// Form shade of the cow's coat: factor low..high from rest height from..to (m), less by under on
// faces looking straight down.
export const COW_FORM = Object.freeze({ low: .7, high: 1.08, from: .75, to: 1.25, under: .3 });
// Pure: amplitude of the cow's winter nap [flank, along the spine and neck]; none in summer (a short,
// smooth coat).
export const cowNap = summer => (summer ? null : [.04, .09]);
const pickScalar = (list, index) => { let c = float(list[0]); list.slice(1).forEach((v, k) => { c = mix(c, float(v), step(k + .5, index)); }); return c; };

function vertexGeometry(data, lift, radius) {
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [attr, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  // The rest position again under its own name (after the positionNode, positionGeometry is the posed one).
  geometry.setAttribute('restPosition', new THREE.InterleavedBufferAttribute(vertexBuffer, 3, VERTEX_OFFSETS.position[0]));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, lift, 0), radius);
  return geometry;
}

// data: packed quadruped geometry (dog/model.js layout), the far model; levels: nearer models
// [{ data, distance }] (instanced.js); rig: its quadrupedRig; coats: [[base, patch]] for 'markers'
// (paint markers, blue the mask), [[base, second, patches, belly]] for 'cow' (cowCoat) or
// [[dark, light]] for 'luma' (remap of real colours between luma[0] and luma[1]); horns: fold the
// horn vertices (pivot2 off the head pivot) into the skull where the instance's lifePaint.y is 0;
// shade: [light, dark] body colour factor by the animal ('markers'); radius: bounding radius of one
// animal; lift: centre height above its feet.
export function createAnimalMesh({ name, data, levels = [], rig, coats, coatMode = 'markers', luma = [0, 1], horns = false, shade = null, capacity = 4, radius = 1.5, lift = .6, albedo = 1, snowFill = 0, gloss = 1, clock } = {}) {
  const array = createAnimalInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, ANIMAL_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = vertexGeometry(data, lift, radius);
  for (const [attr, offset] of Object.entries(ANIMAL_INSTANCE_OFFSETS))
    geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));

  const vc = attribute('color', 'vec3'), paintV = attribute('lifePaint', 'vec4'), paint = paintV.x;
  let baseColor;
  if (coatMode === 'cow') baseColor = mix(vc, cowCoat(coats, paintV).mul(vc.y), step(vc.x, -.5));
  else if (coatMode === 'markers') {
    let a = pick(coats.map(c => c[0]), paint);
    const b = pick(coats.map(c => c[1]), paint);
    // shade: [light, dark] factor of the body colour by the animal (lifePaint.w, its look seed).
    if (shade) a = a.mul(mix(float(shade[0]), float(shade[1]), paintV.w));
    baseColor = mix(vc, mix(a, b, vc.z).mul(vc.y), step(vc.x, -.5));
  } else {
    const a = pick(coats.map(c => c[0]), paint), b = pick(coats.map(c => c[1]), paint);
    baseColor = mix(a, b, smoothstep(luma[0], luma[1], dot(vc, vec3(...LUMA))));
  }
  baseColor = calm(baseColor);
  const material = matteMaterial({ gloss, roughness: .95, metalness: 0 });
  material.colorNode = albedo === 1 ? baseColor : baseColor.mul(albedo);
  if (!season.summer && snowFill > 0) {
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    material.emissiveNode = calm(baseColor, FILL_CHROMA / PAINT_CHROMA).mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce);
  }
  keepOwnHue(material, baseColor);
  // Hornless animals: the horn vertices (their base in pivot2, off the head's pivot) fold to the base.
  const displace = horns ? () => {
    const pivot = attribute('pivot', 'vec3'), pivot2 = attribute('pivot2', 'vec3'), part = attribute('part', 'float');
    const isHorn = step(.001, length(pivot2.sub(pivot))).mul(step(PART.head - .5, part)).mul(step(part, PART.head + .5));
    return pivot2.sub(positionGeometry).mul(isHorn).mul(float(1).sub(paintV.y));
  } : undefined;
  material.positionNode = quadrupedPositionNode(rig, clock, { displace });
  material.name = `${name} (rig)`;

  const life = createLifeInstances({
    geometry, material, capacity, name, radius, lift, array, instanceBuffer, write: writeAnimalInstance,
    levels: levels.map(l => ({ geometry: vertexGeometry(l.data, lift, radius), distance: l.distance })), stride: ANIMAL_INSTANCE_STRIDE, offsets: ANIMAL_INSTANCE_OFFSETS,
  });
  return {
    ...life,
    triangles: data.triangles,
    // Swap the vertex data of level k (nearest first), keeping its instances (village dogs: the
    // player's Blender model once loaded).
    setLevelData(k, levelData) {
      const mesh = life.levels?.[k];
      if (!mesh || mesh === life.mesh) return false;
      const geo = vertexGeometry(levelData, lift, radius);
      for (const [key, attr] of Object.entries(mesh.geometry.attributes)) if (key in ANIMAL_INSTANCE_OFFSETS) geo.setAttribute(key, attr);
      const old = mesh.geometry;
      mesh.geometry = geo;
      old.dispose();
      return true;
    },
  };
}

// Pure: a village dog's own look on the player's model: one ear folded forward and down about its
// pivot (part PART.earL), so nobody takes a village dog for the player. data: packed dog layout.
export function foldEar(data, part = PART.earL, angle = -1.75) {
  const c = Math.cos(angle), s = Math.sin(angle), P = new Float32Array(data.position), N = new Float32Array(data.normal);
  for (let i = 0; i < data.vertices; i++) {
    if (data.part[i] !== part) continue;
    const px = data.pivot[i * 3 + 1], pz = data.pivot[i * 3 + 2];
    const y = P[i * 3 + 1] - px, z = P[i * 3 + 2] - pz;
    P[i * 3 + 1] = px + y * c - z * s; P[i * 3 + 2] = pz + y * s + z * c;
    const ny = N[i * 3 + 1], nz = N[i * 3 + 2];
    N[i * 3 + 1] = ny * c - nz * s; N[i * 3 + 2] = ny * s + nz * c;
  }
  return packGeometry({ position: P, normal: N, color: data.color, part: data.part, pivot: data.pivot, pivot2: data.pivot2 });
}
