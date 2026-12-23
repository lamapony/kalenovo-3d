// Life paints in the scene light (TSL). The paints are linear albedo from sRGB hex values; lit by
// the low warm sun, ACES and the grade's saturation 1.12 they came out a step more saturated than
// the muted winter scene (an olive jacket turned lime, a chestnut horse orange-red), and the
// unshadowed snow-bounce fill (emissive, proportional to the colour, about 0.66) kept that full
// chroma even on the shade side. calm() pulls a colour towards its own luminance; the fill takes
// a calmer colour still (the bounce comes from white snow).
import { dot, max, min, mix, output, smoothstep, vec3, vec4 } from 'three/tsl';

const LUMA = vec3(.2126, .7152, .0722);
export const PAINT_CHROMA = .85; // kept share of the paint's chroma under direct light
export const FILL_CHROMA = .6; // kept share in the snow-bounce fill

export const calm = (color, k = PAINT_CHROMA) => mix(vec3(dot(color, LUMA)), color, k);

// Warm coats (bay, chestnut, red and brown cows) keep their own hue on the screen. The cool fill
// from snow and sky takes blue out of a dark warm coat's little light and AgX turns what is left
// towards red: a bay at hue 60 in the data drew at hue 21 (pink), a red cow at 17. As the vehicles'
// paint (vehicles/mesh.js PAINT_ADAPT) and the village (snowFill.js OWN_CHROMA): the lit colour
// keeps its luminance and its chromaticity is pulled COAT_ADAPT towards the coat's own, weighted by
// how saturated the coat is (warmth), so white, grey and black coats keep theirs.
export const COAT_ADAPT = 1, COAT_WARM = [.35, .6];
export const coatWarmth = c => smoothstep(COAT_WARM[0], COAT_WARM[1], max(c.x, max(c.y, c.z)).sub(min(c.x, min(c.y, c.z))).div(max(max(c.x, max(c.y, c.z)), 1e-4)));
// own: an extra weight (0..1) for surfaces that keep their colour even when grey (the horse's
// hooves: grey-brown horn drew blue, C 16 h 291, from the sky and the cool fill).
export function keepOwnHue(material, color, own = null) {
  const lum = max(dot(color, LUMA), 1e-4);
  const target = color.mul(dot(output.rgb, LUMA).div(lum));
  const weight = own ? max(coatWarmth(color), own) : coatWarmth(color);
  material.outputNode = vec4(mix(output.rgb, target, weight.mul(COAT_ADAPT)), output.a);
}
