// Player dog parameters (data/player-dog.json): validation with a neutral fallback. Pure.

export const COLOR_KEYS = ['saddle', 'back', 'flanks', 'chest', 'legs', 'muzzle', 'forehead', 'earOutside',
  'earInside', 'nose', 'eyes', 'tail', 'tailTop', 'tailTip'];
export const EAR_TYPES = ['erect', 'semi'];
export const TAIL_TYPES = ['ring', 'sabre'];
export const BUILDS = ['lean', 'medium', 'stocky'];

// Neutral grey-brown yard dog: used for any missing or invalid field.
export const DEFAULT_DOG = Object.freeze({
  heightM: .55, lengthM: .65, build: 'medium', earType: 'erect', tailType: 'ring',
  colors: Object.freeze({
    saddle: '#5e5650', back: '#76695f', flanks: '#8f7f70', chest: '#c4b8a8', legs: '#bdb09e', muzzle: '#b5a594',
    forehead: '#9c8b7d', earOutside: '#857769', earInside: '#bfb1a0', nose: '#252326', eyes: '#352b29',
    tail: '#b9ab98', tailTop: '#5e5650', tailTip: '#e8e0d4',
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
