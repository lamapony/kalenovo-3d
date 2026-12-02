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
