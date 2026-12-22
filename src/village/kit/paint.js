// Paint colour -> material colour (pure). The passports hold casing and shutter colours as the
// street pictures show them, already lit by the sun; used as the paint itself our sun lights them
// a second time, so light paints with a colour of their own wash out (west-024's yellow, east-027's
// peach). Such a paint (CIE Lab C over 15, L over 55: the red #e2703a of west-024 sits at L 59.9) goes in darker at the same hue: .7 of its
// linear value up to L 60, down to .4 from L 90, its chroma pushed out from its luminance (x1.15,
// up to x1.65 for the lightest), so its saturation is at least the passport's (our sun and AgX
// take more chroma from a light paint than from a dark one). White and grey (C under 8, and everything up to
// C 15) and dark paints stay as they are.

const toLin = v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

// sRGB hex -> linear [r, g, b].
export function hexLinear(hex) {
  const c = parseInt(hex.slice(1), 16);
  return [c >> 16, c >> 8 & 255, c & 255].map(v => toLin(v / 255));
}

// Linear rgb -> CIE Lab (D65) [L, C, hue degrees].
export function linearLch([r, g, b]) {
  const x = (.4124 * r + .3576 * g + .1805 * b) / .95047, y = .2126 * r + .7152 * g + .0722 * b, z = (.0193 * r + .1192 * g + .9505 * b) / 1.08883;
  const L = 116 * f(y) - 16, A = 500 * (f(x) - f(y)), B = 200 * (f(y) - f(z));
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}

export const PAINT_DARKEN = { minC: 15, minL: 55, kneeL: 60, kLow: .7, kHigh: .4, fullL: 90, chroma: 1.15, chromaLight: .5 };

// The material's linear colour for a paint hex.
export function paintTint(hex) {
  const c = hexLinear(hex), [L, C] = linearLch(c);
  if (C <= PAINT_DARKEN.minC || L <= PAINT_DARKEN.minL) return c;
  const t = Math.min(1, Math.max(0, (L - PAINT_DARKEN.kneeL) / (PAINT_DARKEN.fullL - PAINT_DARKEN.kneeL)));
  const k = PAINT_DARKEN.kLow + (PAINT_DARKEN.kHigh - PAINT_DARKEN.kLow) * t;
  const Y = .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  // No channel below zero (that would turn the hue): the push stops where the lowest one reaches 0.
  const lo = Math.min(...c), push = Math.min(PAINT_DARKEN.chroma + PAINT_DARKEN.chromaLight * t, lo < Y ? Y / (Y - lo) : Infinity);
  return c.map(v => Math.max(0, k * (Y + (v - Y) * push)));
}
