// Multiplying snow decals (trodden strokes, live prints): drawn over the ground with
// MultiplyBlending, so they only darken or lighten what the ground's own material drew there (its
// light, shadow, fog and season stay). The factor is the pressed snow's greying times the change of
// direct sunlight the relief makes: the wall of a print facing the sun lit, the wall turned away
// blue in the sky's light, nothing at night or in the flat snow between.
import * as THREE from 'three/webgpu';
import { vec3, float, max, min, mix, dot, clamp, normalize, Fn, nodeObject } from 'three/tsl';
import { fillSunDirection, fillStrength } from '../village/snowFill.js';

// nWorld: the relief's world normal; grey: vec3 factor of the pressed snow (1 = untouched).
// lift: the most a wall facing the sun may brighten (1.1: at most about 3 L over the open snow, so
// a rim never reads as a chalk line in any light).
export function relight(nWorld, grey, lift = 1.1) {
  const L = normalize(vec3(fillSunDirection.x, max(fillSunDirection.y, .25), fillSunDirection.z)), flat = L.y;
  // Direct sun share of the light on flat snow at a low sun is about half; the rest is sky. The
  // sun height is taken as at least about 15 degrees, so a sun at the horizon does not turn every
  // centimetre of relief black and white.
  const ratio = clamp(max(dot(nWorld, L), 0).mul(.55).add(flat.mul(.45)).div(flat), .45, lift);
  const day = min(fillStrength.mul(2), float(1));
  const shaded = mix(vec3(1), vec3(.86, .93, 1.06), clamp(float(1).sub(ratio).mul(2), 0, 1));
  return grey.mul(mix(vec3(1), shaded.mul(ratio), day));
}

// The sun's shadow map as a node (atmosphere.js: the CSM node on high quality), set once by main.js
// before the first compile; read when a decal's shader is built. 1 in the sun, 0 in shade. Without
// it (low quality: the light builds its own shadow node) a fixed share: prints are then a little
// too dark in a house's shade and a little too light in the sun.
const sunShadow = { node: null, fallback: .6 };
export function setDecalShadow(node) { sunShadow.node = node ?? null; }
export const sunShadowed = Fn(() => (sunShadow.node ? float(nodeObject(sunShadow.node).x) : float(sunShadow.fallback)));
// The same shadow for light that must never show in the shade (the dog's backlit coat): without
// the shadow node (low quality) 0, so nothing glows in a house's shade.
export const sunLitOnly = Fn(() => (sunShadow.node ? float(nodeObject(sunShadow.node).x) : float(0)));

export function decalMaterial(name) {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, fog: false,
    blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
  });
  m.name = name;
  return m;
}
