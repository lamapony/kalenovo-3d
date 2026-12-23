import * as THREE from 'three/webgpu';
import {
  Fn, abs, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, fract, fwidth, instancedBufferAttribute,
  max, mix, normalize, positionGeometry, screenSize, sin, smoothstep, sqrt, step, uv, vec3, vec4,
} from 'three/tsl';
import { HILL_WOOD } from './hillWood.js';
import { LEVELS } from './forestPlace.js';
import { winterNearSurface } from './standSurface.js';

// The skyline trees (skyline.js) as one instanced draw of upright quads turned to the camera about
// their own axis: a pine (tiers narrowing to the top) or a leafless crown (an oval), drawn in the
// fragment shader, no texture. At least about 1.2 pixels wide at any distance, so the saw of tops
// never breaks up into single pixels; lit like the ground (Lambert, no sheen), fogged with the
// scene, no shadows. trees: Float32Array of 5 floats a tree (skyline.js); edge: the same for the
// near stands' edge trees (pickEdgeTrees), drawn only beyond the drawn stands (LEVELS.impostor).
// surface: { near, far, nearHalf } (the canopy grid, the far cover grid, the near tile's half size): the
// edge trees stand on the canopy surface as drawn (standSurface.js), not under it behind the edge.
export function createSkylineMesh(trees, edge = new Float32Array(0), surface = null) {
  const ridge = trees.length / 5, count = ridge + edge.length / 5;
  if (!count) return null;
  const a = new Float32Array(count * 4), b = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const src = i < ridge ? trees : edge, k = (i < ridge ? i : i - ridge) * 5;
    a.set([src[k], src[k + 1], src[k + 2], src[k + 3]], i * 4);
    const seed = Math.sin(i * 12.9898) * 43758.5453;
    b.set([src[k + 4], seed - Math.floor(seed), i < ridge ? 0 : 1], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const tree = instancedBufferAttribute(new THREE.InstancedBufferAttribute(a, 4));
  const kind = instancedBufferAttribute(new THREE.InstancedBufferAttribute(b, 3));

  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const ground = tree.xyz, height = tree.w;
  const base = surface?.near && edge.length
    ? ground.add(vec3(0, winterNearSurface({ ...surface, xz: ground.xz, camDist: cameraPosition.sub(ground).length() }).lift.mul(kind.z), 0))
    : ground;
  const toCam = cameraPosition.sub(base);
  const right = normalize(vec3(toCam.z, 0, toCam.x.negate()));
  const pixel = toCam.length().mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
  // Edge trees seen from the side: a birch's crown narrower than the oval a ridge reads as.
  const width = max(height.mul(mix(float(.34), mix(float(.5), float(.38), kind.z), kind.x)), pixel.mul(1.2));
  material.positionNode = base.add(right.mul(positionGeometry.x.mul(width))).add(vec3(0, positionGeometry.y.mul(height), 0));
  // Facing up and a little to the eye: lit like the wood's surface under it.
  const flat = normalize(vec3(toCam.x, 0, toCam.z));
  material.normalNode = cameraViewMatrix.mul(vec4(normalize(vec3(0, 1, 0).add(flat.mul(.6))), 0)).xyz.normalize();

  const shape = Fn(() => {
    const v = uv().y, x = abs(uv().x.sub(.5));
    // Pine: tiers, each wider at its foot, narrowing to a spire; seed shifts the tiers.
    // The tiers and the oval's ragged rim fade out where the tree is under about 12 pixels tall.
    const fine = smoothstep(4, 12, height.div(pixel));
    const tiers = fract(float(1).sub(v).mul(4.5).add(kind.y));
    const pine = float(1).sub(v).pow(.9).mul(.5).mul(tiers.sub(.5).mul(.3).mul(fine).add(.85));
    // Leafless: an oval crown over the lower third.
    const o = v.sub(.58).div(.42);
    const oval = sqrt(max(float(1).sub(o.mul(o)), 0)).mul(.48).mul(sin(v.mul(23).add(kind.y.mul(9))).mul(.08).mul(fine).add(.92));
    const w = mix(pine, oval, kind.x).sub(x);
    // fwidth can be 0 (flat w over a quad's pixel): keep the edges apart.
    const e = max(fwidth(w), 1e-4);
    return smoothstep(e.negate(), e, w);
  });
  // The wood's own mean (crowns with the snow seen between them, hillWood.js), so a crest of trees
  // in front of a further slope is no darker than the wood it stands in.
  const W = HILL_WOOD, mean = (c, k) => c.map((v, i) => v * (1 - W.share[k]) + Math.min(W.snow[i], v * W.dimSnow) * W.share[k]);
  const snowy = mix(vec3(...mean(W.pine, 0)), mix(vec3(...mean(W.leafless, 1)), vec3(...mean(W.larch, 2)), .4), kind.x);
  // The near stands' edge trees are seen from the side, not over a crest: the crowns themselves with
  // little snow between them (a third of the share; birch, more: the snow shows through its twigs).
  const side = (c, k, f) => c.map((v, i) => (v * (1 - W.share[k] * f) + Math.min(W.snow[i], v * W.dimSnow) * W.share[k] * f) * .8);
  const crowns = mix(vec3(...side(W.pine, 0, 1 / 3)), mix(vec3(...side(W.leafless, 1, .7)), vec3(...side(W.larch, 2, 1 / 3)), .15), kind.x);
  material.colorNode = mix(snowy, crowns, kind.z);
  // Edge trees give way to the drawn stands: each one appears by its own seed between 430 and 500 m
  // from the eye, as forest.js's impostors dither out there.
  // The same band and distance (to the crown, 9 m up) as the impostors' fade (forestStands.js levelMask),
  // so in the band the share of edge trees shown is the share of impostors gone (skyline.js edgeShare).
  const shown = mix(float(1), step(kind.y, smoothstep(LEVELS.impostor[0], LEVELS.impostor[1], cameraPosition.sub(ground.add(vec3(0, 9, 0))).length())), kind.z);
  material.opacityNode = shape().mul(shown);
  material.alphaTest = .5;
  material.alphaToCoverage = true;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.count = count;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.name = `Skyline trees (${ridge} + ${count - ridge} edge)`;
  return mesh;
}
