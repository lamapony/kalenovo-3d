import {
  clamp, floor, float, fract, mix, mx_cell_noise_float, mx_noise_float, mx_worley_noise_float, smoothstep, vec2, vec3,
} from 'three/tsl';

// The wood on the hills seen from the village (1 to 7 km): a closed dark wood of single crowns with
// a little snow between them (the owner's photo of a mountain near the village under the first
// snow), the leafless parts (birch, larch by the forest map) brown-grey with more snow showing
// through, bare snow only where the map has no trees, single trees on the bare side of ragged
// edges. Under the low winter sun the snow between the crowns lies in their shade, so it is a
// shaded grey, not the lit white of the fields. Every scale fades to its own mean where its
// wavelength gets under about three pixels, so nothing shimmers and a sub-pixel wood keeps its mean.
export const HILL_WOOD = {
  pine: [.0052, .0084, .0042], // needle crowns, lit and shaded mean: near black-green
  leafless: [.043, .044, .034], // bare birch and larch twigs, a warm grey
  snow: [.12, .132, .084], // snow between the crowns, in their shade (green-leaning: the sky fill and AgX add violet)
  share: [.12, .34], // snow seen between the crowns: pine, leafless
  sunSlope: .22, // more snow between them on steep slopes facing the sun
  clump: 18, // m, groups of crowns and gaps
  crown: 5.5, // m, one crown (points 4 to 7 m apart)
  upright: 1.6, // crowns this much taller than wide
  edge: [80, 15], // m, the two noise scales breaking a stand's edge
  single: 15, // m, cell of a single tree on a clearing
  lift: [7, 6], // m, canopy surface of the far woods: pine, leafless (trees above it: skyline.js)
};

// Fades a pattern of wavelength `metres` to its mean below about three pixels a wavelength.
// Falls from 1 at x <= a to 0 at x >= b (a < b): smoothstep with ascending edges only, as WGSL and
// GLSL leave descending edges undefined.
export const fall = (a, b, x) => float(1).sub(smoothstep(a, b, x));
const keep = (pixel, metres) => fall(.2, .34, pixel.div(metres));

// -> { colour, wood }: colour of the ground at p (world xz, y = world height) where the forest
// cover there is `cover` (0..1, the map's cells linearly filtered) with leafless share `leafless`;
// pixel = metres per pixel; slope = 1 - n.y; sunFacing = the normal's dot with the sun in the
// horizontal plane (0..1). `ground` is the colour where there are no trees. Pure TSL graph, no
// textures. The crowns and clumps are 3D noise in the world (x, y, z), cells taller than wide: on a
// slope they lie in the slope's own plane, upright and not stretched along it, fixed in the world.
export function hillWood({ p, y, cover, leafless, pixel, slope, sunFacing, ground }) {
  const W = HILL_WOOD;
  const p3 = vec3(p.x, (y ?? float(0)).div(W.upright), p.y);
  // Ragged edges of the stands: noise at about 80 m and 15 m, each faded by its pixel size. The
  // wood thins out over 60 to 150 m (dens 1 -> 0): its crowns get smaller and fewer, groups and
  // single trees stand on the snow, then single trees strewn over the clearing (singles).
  const edge = mx_noise_float(p3.div(W.edge[0])).mul(.36).mul(keep(pixel, W.edge[0]))
    .add(mx_noise_float(p3.div(W.edge[1]).add(7.9)).mul(.16).mul(keep(pixel, W.edge[1])));
  const dens = smoothstep(.22, .78, cover.add(edge));
  const wood = smoothstep(0, .12, dens);
  // Single trees over the clearings near a wood: one per 15 m cell at most.
  const cellP = p.div(W.single), id = floor(cellP), local = fract(cellP);
  const h = mx_cell_noise_float(vec3(id, 4.1));
  const centre = vec2(fract(h.mul(17.3)), fract(h.mul(29.1))).mul(.5).add(.25);
  const chance = smoothstep(-.15, .3, cover.add(edge)).mul(float(1).sub(wood)).mul(.6);
  const dotR = fract(h.mul(41.7)).mul(.05).add(.13); // 2..2.7 m radius
  const dot = fall(dotR.mul(.55), dotR, local.sub(centre).length()).mul(smoothstep(h, h.add(.02), chance));
  const singles = mix(dot, chance.mul(.07), smoothstep(.12, .2, pixel.div(W.single))); // mean: chance x area share
  const trees = clamp(wood.add(singles), 0, 1);

  // Snow between the crowns: the share by kind and sunny steepness, broken into clumps and crowns.
  const share = mix(float(W.share[0]), float(W.share[1]), leafless).add(smoothstep(.12, .32, slope).mul(sunFacing).mul(W.sunSlope));
  const clumps = mx_noise_float(p3.div(W.clump).add(1.3)).mul(1.2).add(mx_noise_float(p3.div(60).add(8.2)).mul(.3));
  const patchy = float(1).sub(float(1).sub(clamp(share.mul(clumps.mul(keep(pixel, W.clump)).add(1)), 0, 1)).mul(dens));
  // Single crowns: dark points 4 to 7 m apart with snow between them, sharp while a crown is wider
  // than about a pixel and a half, faded to the mean where it gets under a pixel.
  const f1 = mx_worley_noise_float(p3.div(W.crown));
  const t = float(1).sub(patchy).mul(.85).add(.08); // crown radius in cell units by the snow share
  const gap = smoothstep(t.sub(.06), t.add(.06), f1);
  const snow = mix(patchy, gap, fall(.55, 1.1, pixel.div(W.crown)));
  const crowns = mix(vec3(...W.pine), vec3(...W.leafless), leafless).mul(mx_noise_float(p3.div(32).add(5.5)).mul(.3).mul(keep(pixel, 32)).add(1));
  const woodColour = mix(crowns, vec3(...W.snow), snow);
  return { colour: mix(ground, woodColour, trees), wood: trees };
}
