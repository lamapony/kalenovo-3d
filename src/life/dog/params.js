// Player dog parameters (data/player-dog.json): validation with a neutral fallback. Pure.
import { acesExposure } from '../../tone.js';

export const COLOR_KEYS = ['saddle', 'back', 'flanks', 'chest', 'legs', 'muzzle', 'forehead', 'earOutside',
  'earInside', 'nose', 'eyes', 'tail', 'tailTop', 'tailTip'];
export const EAR_TYPES = ['erect', 'semi'];
export const TAIL_TYPES = ['ring', 'sabre'];
export const BUILDS = ['lean', 'medium', 'stocky'];

// Neutral grey-brown yard dog: used for any missing or invalid field.
export const DEFAULT_DOG = Object.freeze({
  heightM: .55, lengthM: .65, build: 'medium', earType: 'erect', tailType: 'ring',
  colors: Object.freeze({
    saddle: '#505253', back: '#6c6c68', flanks: '#8c877c', chest: '#b9b4a8', legs: '#b6b1a5', muzzle: '#b1aca0',
    forehead: '#918b7e', earOutside: '#73726e', earInside: '#b0aba0', nose: '#242327', eyes: '#241f1f',
    tail: '#c0bbb1', tailTop: '#4a4b4d', tailTip: '#d6d2c9',
  }),
});

const HEX = /^#[0-9a-f]{6}$/i;
const RANGES = { heightM: [.3, .9], lengthM: [.35, 1.1] };

export function isHexColor(value) { return typeof value === 'string' && HEX.test(value); }

// Returns { dog, errors }: dog always complete and usable, errors lists every field that fell back.
export function validateDog(doc) {
  const errors = [], source = doc && typeof doc === 'object' ? doc : (errors.push('document'), {});
  const dog = { ...DEFAULT_DOG, colors: { ...DEFAULT_DOG.colors } };
  for (const [key, [lo, hi]] of Object.entries(RANGES)) {
    if (source[key] === undefined) continue;
    const v = source[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) dog[key] = v; else errors.push(key);
  }
  for (const [key, list] of [['build', BUILDS], ['earType', EAR_TYPES], ['tailType', TAIL_TYPES]]) {
    if (source[key] === undefined) continue;
    if (list.includes(source[key])) dog[key] = source[key]; else errors.push(key);
  }
  const colors = source.colors && typeof source.colors === 'object' ? source.colors : {};
  for (const key of COLOR_KEYS) {
    if (colors[key] === undefined) continue;
    if (isHexColor(colors[key])) dog.colors[key] = colors[key].toLowerCase(); else errors.push(`colors.${key}`);
  }
  return { dog, errors };
}

// sRGB hex -> linear [r, g, b] (vertex colours are linear, like the kit's lin()).
export function hexToLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
    const s = c / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
}

// Strength 0..1 of the winter snow-bounce fill on the coat from the sun height (degrees):
// full by day, fading through dusk, none at night (the moonlit snow adds no glow).
export function snowFillFactor(sunElevationDeg) {
  if (!Number.isFinite(sunElevationDeg)) return 1;
  const t = Math.max(0, Math.min(1, (sunElevationDeg + 6) / 18));
  return t * t * (3 - 2 * t);
}

// Direct-light albedo scale for the coat: fur facing the low sun gets several times the
// light of the flat snow and would sit in the tone-map shoulder (pale, no saddle). Scales the
// coat by the scene key light (intensity x tone-mapper input exposure, src/tone.js) so
// a sun-facing flank lands mid-tone: ~0.2 in the winter sun, ~0.75 in the soft summer light,
// 1 in moonlight. Pure; 1 when unknown.
// Life exposure: the winter afternoon's gain for coats, clothes and paint (look.lifeGain, like
// the village's look.villageGain in village/snowFill.js), so people, animals and cars keep their
// old tones and chroma when the snow is exposed brighter under AgX (src/tone.js). 1 for every
// other look. Pure.
export function lifeGain(look) {
  const g = look?.lifeGain;
  return Number.isFinite(g) && g > 0 ? g : 1;
}

// The player's coat under a look: gain, the life exposure, a step higher so the light legs and tail
// still read light on the brighter snow; chroma, what AgX takes from the cream of the light fur is
// given back (life/paint.js calm). A look without its own values keeps lifeGain and the plain
// colours. Pure.
export function coatLook(look) {
  const value = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);
  return { gain: value(look?.coatGain, lifeGain(look)), chroma: value(look?.coatChroma, 1) };
}

export function coatAlbedoScale(look) {
  const sun = look && Number.isFinite(look.intensity) && Number.isFinite(look.exposure) ? look.intensity * acesExposure(look) / .6 : 0;
  return sun > 0 ? Math.max(.15, Math.min(1, (2.96 / sun) ** 1.4)) : 1;
}

// The light of life under a look and sun height (degrees): albedo (key light x lifeGain), snow
// fill (x lifeGain) and gloss (the reflection of the matte surfaces, lifeGain). The live layer and
// the parked vehicles share it, so a parked car sits in the same light as a moving one. Pure.
export function lifeLook(look, elevation) {
  const gain = lifeGain(look);
  return { albedo: coatAlbedoScale(look) * gain, snowFill: snowFillFactor(elevation) * gain, gloss: gain };
}
