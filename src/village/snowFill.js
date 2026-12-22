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
// The same wrapper holds the village's colour constancy (round 3): warm sun and blue sky gains,
// a pull towards the material's own albedo and a dim of bright sunlit mid tones (see ADAPT_SUN).
// Pure parts are tested in test/snowFill.test.js; the TSL part is a thin wrapper.
import * as THREE from 'three/webgpu';
import { uniform, normalWorld, float, max, dot, smoothstep, vec3, vec4, clamp, mix, output, diffuseColor } from 'three/tsl';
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

// Colour constancy of village materials (the eye adapts to the light): a surface takes over only
// part of the light's colour. The lit colour keeps its luminance but its chromaticity is pulled
// this share towards the material's own albedo (diffuseColor), on faces turned to the sun
// (ADAPT_SUN) and away from it (ADAPT_SKY). Measured before (west/007, east/017, west/012):
// raw wood went orange (h 61 -> 58, C +20), teal green (193 -> 167), blue in the shade violet
// (273 -> 287); a gain against the light's colour could not fix both, the blue sky adds blue to
// sunlit brown (towards magenta) while teal needs it. Snow, sky, trees and animals keep the full
// light colour (they have no fill).
export const ADAPT_SUN = .4, ADAPT_SKY = 0;
// The albedo's chroma kept in that pull: the tone mapper raises the chroma of mid tones about 1.5
// times under a neutral light, so the full albedo chroma overshot (blue in the shade C 57 -> 68).
export const OWN_CHROMA = .7;
// Before the pull, sunlit faces take this share of the sun's warmth out of red against green
// (its blue deficit only by ADAPT_SUN_BLUE of that: the blue sky already adds blue to a sunlit
// face and a full blue gain turned brown towards magenta).
export const WARM_OUT = .65, ADAPT_SUN_BLUE = .25;
// Faces turned away from the sun take this share of the sky's blue out (a gain against the sky
// colour): blue in the shade stayed violet and too strong (h 290 -> 296, C 57 -> 62).
// Its red only by SKY_OUT_RED of that: a full red gain turned shaded logs magenta (39, 29, 31).
export const SKY_OUT = .6, SKY_OUT_RED = .3;

// Share 0..1 of the pull for a face: sun-facing share f (0..1), amount 0..1 by sun height.
export function adaptShare(f, amount = 1, { sun = ADAPT_SUN, sky = ADAPT_SKY } = {}) {
  return (sky + (sun - sky) * f) * amount;
}

// The eye also adapts to the bright snow: a sunlit village face keeps this share of its light
// (raw wood L 61 -> under 50 at west/007; white paint stays white, ACES saturates it). Only
// where the face is bright (above SUN_DIM_FROM..SUN_DIM_TO in tone-mapper units) and turned to
// the sun, so the shade and the round-1 fill are untouched.
// It fades out again over SUN_DIM_HI (white paint and snow caps in the sun, near 6.5, stay as
// white as the snow on the ground; the picket of the family house went 245 -> 224 without).
export const SUN_DIM = .64, SUN_DIM_FROM = .1, SUN_DIM_TO = .28, SUN_DIM_HI = [1.2, 3];

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Village exposure (winter afternoon only, look.villageGain): the snow is exposed about one and
// a half stops over middle grey under AgX (src/tone.js), which also lifts every mid tone of the
// village about three times against the old ACES curve (a sunlit log wall L 23 -> 47, passport
// 17). As in a print dodged for the houses, village faces keep `gain` of their light in the mid
// tones, rising to 1 from VILLAGE_KEEP[0] to [1] (tone-mapper units), so white paint in the sun
// stays as white as the snow. Gain 1 for every other look (unchanged).
export const VILLAGE_KEEP = [.4, 3];
export function villageDim(x, gain = 1, keep = VILLAGE_KEEP) {
  return gain + (1 - gain) * smooth(keep[0], keep[1], x);
}

// Factor on a sun-facing village face whose light in tone-mapper units is x (amount 0..1 by sun height).
export function sunDim(x, amount = 1, { dim = SUN_DIM, from = SUN_DIM_FROM, to = SUN_DIM_TO, hi = SUN_DIM_HI } = {}) {
  return 1 - (1 - dim) * amount * smooth(from, to, x) * (1 - smooth(hi[0], hi[1], x));
}

// Gain [r, g, b] that takes share k of the tint of a light out (luminance kept): the light's
// colour normalised to luminance 1, to the power -k.
// shares [r, g, b]: the share of k per channel (a channel can keep more of the light's tint).
export function adaptGain(hex, k, shares = [1, 1, 1]) {
  const c = hexLinear(hex), l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  return c.map((v, i) => Math.max(v / l, 1e-3) ** (-k * shares[i]));
}

// Shared uniforms: one set for all materials, filled in by setSnowFill once the atmosphere exists.
const strength = uniform(0);
const adaptBy = uniform(0);
const warmGain = uniform(new THREE.Vector3(1, 1, 1));
const skyGain = uniform(new THREE.Vector3(1, 1, 1));
const dimBy = uniform(1);
const knee = uniform(SHADE_KNEE);
const tint = uniform(new THREE.Vector3(1, 1, 1));
const sunDir = uniform(new THREE.Vector3(0, 1, 0));
const villageGain = uniform(1);
const adaptSun = uniform(ADAPT_SUN);

// exposure: renderer.toneMappingExposure (the knee is set in tone-mapper input units).
export function setSnowFill({ elevation, look, sunDirection, exposure = .7 } = {}) {
  strength.value = snowFillStrength(elevation);
  knee.value = SHADE_KNEE * .6 / exposure;
  const c = snowFillColor(look).map(v => .75 + v * .25); // a quarter of the tint: cool, not lavender; the curve stays rising per channel
  tint.value.set(c[0], c[1], c[2]);
  if (sunDirection) sunDir.value.set(sunDirection.x, sunDirection.y, sunDirection.z).normalize();
  // Colour constancy and sun dimming by the same sun-height curve: full by day, less at
  // sunset, none at night.
  const a = strength.value;
  adaptBy.value = a;
  warmGain.value.set(...adaptGain(look?.light ?? '#ffffff', WARM_OUT * a, [1, 1, ADAPT_SUN_BLUE]));
  skyGain.value.set(...adaptGain(look?.hemi?.[0] ?? '#ffffff', SKY_OUT * a, [SKY_OUT_RED, 1, 1]));
  dimBy.value = 1 - (1 - SUN_DIM) * a;
  villageGain.value = look?.villageGain ?? 1;
  // AgX turns dark oranges redder and teal bluer than ACES did: the winter afternoon pulls its
  // sunlit faces further towards their own albedo (look.adaptSun); every other look keeps ADAPT_SUN.
  adaptSun.value = look?.adaptSun ?? ADAPT_SUN;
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
  const lit = rgb.add(mix(rgb, vec3(lum), .4).mul(vec3(tint)).mul(k));
  const facing = smoothstep(-.1, .3, dot(n, sunDir));
  // x is in units of knee (SHADE_KNEE tone-mapper units): SUN_DIM_FROM..TO in those units.
  const bright = smoothstep(SUN_DIM_FROM / SHADE_KNEE, SUN_DIM_TO / SHADE_KNEE, x)
    .mul(float(1).sub(smoothstep(SUN_DIM_HI[0] / SHADE_KNEE, SUN_DIM_HI[1] / SHADE_KNEE, x))).mul(facing);
  const dim = mix(float(1), dimBy, bright);
  const W = vec3(.2126, .7152, .0722);
  const warm = lit.mul(mix(vec3(skyGain), vec3(warmGain), facing));
  const alb = diffuseColor.rgb, albL = max(dot(alb, W), 1e-4);
  const own = mix(vec3(albL), alb, OWN_CHROMA).mul(dot(warm, W).div(albL));
  const share = mix(float(ADAPT_SKY), adaptSun, facing).mul(adaptBy);
  // Village exposure: x is in units of SHADE_KNEE.
  const keep = smoothstep(VILLAGE_KEEP[0] / SHADE_KNEE, VILLAGE_KEEP[1] / SHADE_KNEE, x);
  const village = mix(villageGain, float(1), keep);
  material.outputNode = vec4(mix(warm, own, share).mul(dim).mul(village), output.a);
  material.userData.snowFill = true;
  return material;
}

// The sun direction and the fill's day strength, read by the multiplying snow decals (snow/decal.js).
export { sunDir as fillSunDirection, strength as fillStrength };
