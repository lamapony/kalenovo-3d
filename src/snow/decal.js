// Multiplying snow decals (trodden strokes, live prints): drawn over the ground with
// MultiplyBlending, so they only darken or lighten what the ground's own material drew there (its
// light, shadow, fog and season stay). The factor is the pressed snow's greying times the change of
// direct sunlight the relief makes: the wall of a print facing the sun lit, the wall turned away
// blue in the sky's light, nothing at night or in the flat snow between.
import * as THREE from 'three/webgpu';
import { vec3, float, max, min, mix, dot, clamp } from 'three/tsl';
import { fillSunDirection, fillStrength } from '../village/snowFill.js';

// nWorld: the relief's world normal; grey: vec3 factor of the pressed snow (1 = untouched).
export function relight(nWorld, grey) {
  const L = fillSunDirection, flat = max(L.y, .08);
  // Direct sun share of the light on flat snow at a low sun is about half; the rest is sky.
  const ratio = clamp(max(dot(nWorld, L), 0).mul(.55).add(flat.mul(.45)).div(max(L.y, 0).mul(.55).add(flat.mul(.45))), .45, 1.45);
  const day = min(fillStrength.mul(2), float(1));
  const shaded = mix(vec3(1), vec3(.86, .93, 1.06), clamp(float(1).sub(ratio).mul(2), 0, 1));
  return grey.mul(mix(vec3(1), shaded.mul(ratio), day));
}

export function decalMaterial(name) {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, fog: false,
    blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
  });
  m.name = name;
  return m;
}
