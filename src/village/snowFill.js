// Winter snow-bounce fill for the village: light thrown back by the snow onto walls, boards,
// fences and poles, so a wall in the shade of the low sun keeps its logs, boards and paint
// instead of going black. One helper for every village, kit, lane, pole, fence and yard material.
//
// The tone mapper (ACES) crushes the darkest values about three times: a log wall in the shade
// came out at sRGB 7 next to snow at 96, a white casing at 107. A fill in proportion to the
// albedo (tried: irradiance from below) lifted the casings far past the snow before the logs
// showed. So the fill multiplies the material's own lit colour where it is dark: up to
// 1 + SHADE_LIFT at the bottom, rolling off as a cube past SHADE_KNEE, so a sunlit wall (ten
// times brighter) changes by a few percent and a white casing not at all. Being a multiplier it
// keeps every ratio in the shade: the round of the logs, board grooves, eaves and corners (AO).
// Its amount follows the face direction (the snow ground a face sees: none facing up, full for
// walls and faces looking down), the sun height (snowFillFactor: full by day, fading through
// dusk, none at night), is masked on faces turned to the sun (the sunlit side keeps its look)
// and tinted like the snow (cool in the shade, a quarter of the sun's warmth).
// Pure parts are tested in test/snowFill.test.js; the TSL part is a thin wrapper.
import * as THREE from 'three/webgpu';
import { uniform, normalWorld, float, max, dot, smoothstep, vec3, vec4, clamp, mix, output } from 'three/tsl';
import { snowFillFactor } from '../life/dog/params.js';
import { season } from '../season.js';

// Lift of the darkest shade (a face seeing the snow, x -> 0): 1 + SHADE_LIFT times its own light.
// Must stay under 3 so the curve x * (1 + a / (1 + (x / x0)^3)) keeps rising.
export const SHADE_LIFT = 2.95;
// Knee of the lift in tone-mapper input units (radiance x exposure / 0.6): a wall in the shade
// of the low sun sits near 0.006, a sunlit log wall near 0.06, a white casing in the shade 0.11
// (east/030 close: log wall 7 -> 30, gable 9 -> 36, plinth 25 -> 55, casing 107 -> 109).
export const SHADE_KNEE = .05;
// Faces turned to the sun lose this share of the lift (fully at a sun incidence cos of .35).
export const SUN_MASK = .8;

// sRGB hex -> linear [r, g, b].
function hexLinear(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
    const s = c / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
}

// Colour of the light from the snow: the snow in the shade (lit by the sky, look.hemi[0]) with
// a quarter of the sun's colour (the sunlit snow round about), normalised to luminance 1.
export function snowFillColor(look) {
  const sky = hexLinear(look?.hemi?.[0] ?? '#a4c6ff'), sun = hexLinear(look?.light ?? '#ffe2b6');
  const c = sky.map((v, i) => v * .75 + sun[i] * .25);
  const l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  return c.map(v => v / l);
}

// Strength 0..1 by season and sun height: none in summer (no snow), else the coat's fill curve.
export function snowFillStrength(sunElevationDeg, summer = season.summer) {
  return summer ? 0 : snowFillFactor(sunElevationDeg);
}

// Share 0..1 of the snow ground seen by a face with world normal y = ny (view factor of the
// ground plane, (1 - ny) / 2), doubled and capped: 0 facing up, 1 for walls and faces looking down.
export function groundView(ny) {
  return Math.max(0, Math.min(1, 1 - ny));
}

// Sun mask 0..1 for a face with sun incidence cos ndl (normal . direction to the sun).
export function sunMask(ndl, mask = SUN_MASK) {
  const t = Math.max(0, Math.min(1, ndl / .35));
  return 1 - mask * t * t * (3 - 2 * t);
}

// Lift factor (>= 1) for a face whose own light, in tone-mapper input units, is x; amount 0..1
// combines season and sun height, ground view and sun mask.
export function shadeLift(x, amount = 1, { lift = SHADE_LIFT, knee = SHADE_KNEE } = {}) {
  return 1 + lift * amount / (1 + (Math.max(x, 0) / knee) ** 3);
}

// Amount 0..1 of the lift for a face: normal [x, y, z], sun direction (towards the sun).
export function snowFillAmount(normal, { elevation, sunDirection = [0, 1, 0], summer = season.summer } = {}) {
  return snowFillStrength(elevation, summer) * groundView(normal[1])
    * sunMask(normal[0] * sunDirection[0] + normal[1] * sunDirection[1] + normal[2] * sunDirection[2]);
}

// Shared uniforms: one set for all materials, filled in by setSnowFill once the atmosphere exists.
const strength = uniform(0);
const knee = uniform(SHADE_KNEE);
const tint = uniform(new THREE.Vector3(1, 1, 1));
const sunDir = uniform(new THREE.Vector3(0, 1, 0));

// exposure: renderer.toneMappingExposure (the knee is set in tone-mapper input units).
export function setSnowFill({ elevation, look, sunDirection, exposure = .7 } = {}) {
  strength.value = snowFillStrength(elevation);
  knee.value = SHADE_KNEE * .6 / exposure;
  const c = snowFillColor(look).map(v => .75 + v * .25); // a quarter of the tint: cool, not lavender; the curve stays rising per channel
  tint.value.set(c[0], c[1], c[2]);
  if (sunDirection) sunDir.value.set(sunDirection.x, sunDirection.y, sunDirection.z).normalize();
  return strength.value;
}

// Adds the fill to a node material (summer: unchanged). The lift multiplies the material's own
// lit colour, so logs, grooves, eaves and corners keep their contrast: no grey veil.
export function addSnowFill(material) {
  if (season.summer || !material || material.userData.snowFill) return material;
  const n = normalWorld;
  const view = clamp(float(1).sub(n.y), 0, 1);
  const mask = float(1).sub(smoothstep(0, .35, max(dot(n, sunDir), 0)).mul(SUN_MASK));
  const amount = strength.mul(view).mul(mask).mul(SHADE_LIFT);
  const x = max(dot(output.rgb, vec3(.2126, .7152, .0722)), 0).div(knee);
  const k = amount.div(x.mul(x).mul(x).add(1));
  // The added light carries 40 % less chroma than the surface: shaded paint keeps its colour, cooler,
  // instead of glowing (a saturated blue gate went electric with the plain multiplier).
  const rgb = output.rgb, lum = dot(rgb, vec3(.2126, .7152, .0722));
  material.outputNode = vec4(rgb.add(mix(rgb, vec3(lum), .4).mul(vec3(tint)).mul(k)), output.a);
  material.userData.snowFill = true;
  return material;
}
