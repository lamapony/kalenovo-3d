// Window glass by day: a soft reflection of this scene's own sky over a darker room with pale
// curtains and tulle. Shared by the generic village glass and the kit glass (village/materials.js,
// village/kit/materials.js); each keeps its own lamp glow (vertex colour r) on top.
//
// Reflection: the sky gradient of atmosphere.js (no clouds, no extra pass) along the reflected
// view direction, half its colour; below the horizon the snow (summer: the ground); a band at the
// horizon is the far side of the street, darker. The pane normal is bent by a slow noise fixed in the
// world (old panes are never flat): the reflection is uneven, and does not flicker while
// walking. Fresnel of two panes (0.08 square on, rising towards grazing).
// Room: dark; curtains with folds at one or both sides, a valance or tulle along the top, tulle
// over the whole pane in some windows. Which of these a window has comes from the curtain tone
// (vertex colour g) and a hash of the window's place, so neighbours differ.
import {
  Fn, vec2, vec3, float, mix, smoothstep, sin, fract, floor, max, dot, clamp, normalize, reflect, cross, uv,
  vertexColor, positionWorld, cameraPosition, normalWorldGeometry, mx_noise_float, mx_cell_noise_float, uniform,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { season } from '../season.js';

const TAU = Math.PI * 2;

// Reflectance of a double pane at incidence cos c: 0.08 square on, Schlick-like towards grazing.
export function paneReflectance(c) {
  const k = 1 - Math.max(0, Math.min(1, c));
  return .08 + .62 * k ** 4;
}

// Daylight in the room behind the glass, in scene radiance units per unit albedo: curtains of
// albedo .3 land near 0.06 (a mid tone, under the white casings). The room is lit through the
// window, not by the sun on the pane, so it is emitted, not shaded.
export const ROOM_DAYLIGHT = .2;
export function roomDaylight(elevation, exposure = .7, summer = false) {
  const t = Number.isFinite(elevation) ? Math.max(0, Math.min(1, (elevation + 6) / 18)) : 1;
  return ROOM_DAYLIGHT * t * t * (3 - 2 * t) * (.7 / exposure) * (summer ? 1.2 : 1);
}

// The scene sky (set by setGlassSky once the atmosphere exists; read when the shader is built).
let skySource = null;
const ground = uniform(new THREE.Vector3(.3, .32, .36));
const daylight = uniform(ROOM_DAYLIGHT);
const sunDir = uniform(new THREE.Vector3(0, 1, 0));
// elevation: sun height in degrees (the room's daylight fades through dusk, none at night);
// exposure: renderer.toneMappingExposure (the room keeps its brightness on screen at sunset).
export function setGlassSky({ skyGradient, look, elevation, exposure = .7, sunDirection } = {}) {
  skySource = skyGradient ?? null;
  daylight.value = roomDaylight(elevation, exposure, season.summer);
  if (sunDirection) sunDir.value.set(sunDirection.x, sunDirection.y, sunDirection.z).normalize();
  const h = look?.horizonCool ?? [.5, .58, .86];
  const l = .2126 * h[0] + .7152 * h[1] + .0722 * h[2];
  // Snow under the low sun: about half the horizon's brightness, neutral blue-grey. Summer: grass and dirt.
  if (season.summer) ground.value.set(l * .16, l * .17, l * .12);
  else ground.value.set(l * .5, l * .53, l * .6);
}
const fallbackSky = dir => mix(vec3(.5, .58, .86), vec3(.05, .14, .42), smoothstep(0, .9, dir.y));
const sky = Fn(([dir]) => (skySource ?? fallbackSky)(dir));

// Hash 0..1 per window: its centre estimated from the pane uv and a typical window size,
// in 2.5 m cells (one window, one value).
function windowHash(n, salt) {
  const t = normalize(cross(vec3(0, 1, 0), n));
  const c = positionWorld.sub(t.mul(uv().x.sub(.5).mul(.95))).sub(vec3(0, uv().y.sub(.5).mul(1.25), 0));
  return mx_cell_noise_float(vec3(floor(c.x.div(2.5)), floor(c.y.div(2.5)), floor(c.z.div(2.5))).add(salt));
}

// { colorNode, reflection }: a trace of the room as albedo; the room in daylight and the sky
// reflection as radiance (the materials add it to their emissive).
export function glassDay() {
  const w = uv(), tone = vertexColor().g;
  const n0 = normalWorldGeometry;
  const h1 = windowHash(n0, 1.7), h2 = windowHash(n0, 5.3);
  const v = fract(tone.mul(7.13).add(h1));
  // Room: dark, a little lighter low down (sill, a table top far inside).
  const room = vec3(.022, .021, .02).mul(smoothstep(.6, 0, w.y).mul(.35).add(1));
  // Side curtains: width .08..24 of the pane, folds every ~6 cm, one or both sides.
  const cw = v.mul(.16).add(.08);
  const both = smoothstep(.3, .32, h2);
  const left = smoothstep(cw, cw.sub(.03), w.x);
  const right = smoothstep(float(1).sub(cw), float(1).sub(cw).add(.03), w.x).mul(both);
  const curtain = max(left, right);
  const folds = sin(w.x.mul(TAU * 9).add(h1.mul(6))).mul(.5).add(.5).mul(.35).add(.65);
  const curtainColor = mix(vec3(.46, .45, .42), mix(vec3(.44, .38, .3), vec3(.36, .4, .44), step2(h2, .65)), smoothstep(.4, .6, v));
  // Top: a gathered valance in about half the windows, else a thin tulle hem.
  const valanceH = mix(float(.06), float(.17), step2(h1, .5));
  const valance = smoothstep(float(1).sub(valanceH).sub(.02), float(1).sub(valanceH), w.y);
  const vfold = sin(w.x.mul(TAU * 14)).mul(.5).add(.5).mul(.25).add(.75);
  // Tulle over the whole pane in about two windows of five: sheer, a fine vertical weave.
  const sheer = step2(h2, .6).mul(.55).add(.12);
  const weave = mx_noise_float(vec2(w.x.mul(46), w.y.mul(2.5)).add(h1.mul(9))).mul(.1).add(.9);
  const tulleColor = vec3(.32, .32, .31);
  let c = mix(room, tulleColor.mul(weave), sheer.mul(.5));
  c = mix(c, curtainColor.mul(folds), curtain.mul(.92));
  c = mix(c, tulleColor.mul(1.05).mul(vfold), valance.mul(.9));
  // Reflection: the pane normal bent by world-fixed noise (a few hundredths), then the sky.
  const p = positionWorld;
  const bend = vec3(mx_noise_float(p.mul(.9)), mx_noise_float(p.mul(.9).add(11.3)).mul(.6), mx_noise_float(p.mul(.9).add(23.1))).mul(.035);
  const n = normalize(n0.add(bend));
  const view = normalize(p.sub(cameraPosition));
  const r = reflect(view, n);
  const across = mx_noise_float(vec2(r.x.mul(2.2), r.z.mul(2.2)).add(p.xz.mul(.03))).mul(.5).add(.5);
  const street = smoothstep(-.02, .01, r.y).mul(smoothstep(.16, .04, r.y.sub(across.mul(.03)))).mul(.55);
  // Half the sky's colour: old double panes and their dust grey it (the golden glow towards the
  // sun read as brown wood at 8 % over the dark room).
  const skyRgb = sky(vec3(r.x, max(r.y, .002), r.z));
  const above = mix(skyRgb, vec3(dot(skyRgb, vec3(.2126, .7152, .0722))), .5).mul(float(1).sub(street));
  const refl = mix(vec3(ground), above, smoothstep(-.05, .01, r.y));
  const k = float(1).sub(clamp(dot(view.negate(), n), 0, 1));
  const fresnel = k.mul(k).mul(k).mul(k).mul(.62).add(.08);
  // A lighter upper part: panes high up catch more of the sky over the eaves of the far side.
  const reflection = refl.mul(fresnel).mul(w.y.mul(.35).add(.82));
  // The room is lit through the window (emitted, a little more on the side the sun shines in);
  // the pane itself takes only a trace of direct light.
  const sunIn = smoothstep(0, .6, dot(n0, sunDir)).mul(.35).add(1);
  return { colorNode: c.mul(.12), reflection: reflection.add(c.mul(daylight).mul(sunIn)) };
}

function step2(x, edge) { return smoothstep(edge - .01, edge + .01, x); }
