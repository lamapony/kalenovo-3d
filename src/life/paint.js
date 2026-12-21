// Life paints in the scene light (TSL). The paints are linear albedo from sRGB hex values; lit by
// the low warm sun, ACES and the grade's saturation 1.12 they came out a step more saturated than
// the muted winter scene (an olive jacket turned lime, a chestnut horse orange-red), and the
// unshadowed snow-bounce fill (emissive, proportional to the colour, about 0.66) kept that full
// chroma even on the shade side. calm() pulls a colour towards its own luminance; the fill takes
// a calmer colour still (the bounce comes from white snow).
import { dot, mix, vec3 } from 'three/tsl';

const LUMA = vec3(.2126, .7152, .0722);
export const PAINT_CHROMA = .85; // kept share of the paint's chroma under direct light
export const FILL_CHROMA = .6; // kept share in the snow-bounce fill

export const calm = (color, k = PAINT_CHROMA) => mix(vec3(dot(color, LUMA)), color, k);
