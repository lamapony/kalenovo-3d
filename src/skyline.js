// The saw of tree tops on the ridges round the village (hills round, part C). Pure, no three.js.
// From one point of the village, rays every `step` degrees march over the game's own ground (near
// tile and far ring, plus the far woods' canopy surface where the map has trees); wherever the
// ground seen from there ends against something further away (an occluding ridge, a wood edge on
// a crest, the skyline itself) a few trees are planted on that crest, but only on wood cells of
// the forest map's far layer and only beyond the near tile (its own stands are drawn by forest.js).
// The player stays within about a kilometre, so one set picked at load serves the whole walk.
import { layerValue, leaflessShare } from './forestMap.js';

export const SKYLINE = {
  step: { high: .08, low: .2 }, // degrees between rays
  march: 30, // m between samples along a ray (one far map cell)
  from: 150, // m, first sample
  to: 7200, // m, last sample (the DEM edge dissolves in haze beyond)
  hidden: 3, // samples hidden behind a crest before it counts (90 m)
  canopy: 7, // m, the far woods' surface (hillWood.js HILL_WOOD.lift)
  depth: 24, // m, trees spread this far either side of the crest along the ray
  perCrest: { high: 3, low: 1 },
  height: [16, 25], // m, pines; leafless trees .85 of it
  margin: 30, // m outside the near tile edge
  // m the base goes under the sampled ground: the far mesh's triangles differ from the bilinear
  // sampler by up to 1.9 m (review), so no base floats over the drawn ground; the tree is made
  // that much taller, so its top stays where it was.
  sink: 3.5,
};

// Deterministic hash in 0..1 of two integers and a salt.
export function hash2(i, j, salt) {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(salt | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// map: the parsed forest map (forestMap.js) or null; ground(x, z): drawn ground height (y, the
// scene's metres); origin {x, z, eye}: the viewpoint and its eye height above the ground;
// nearHalf: half size of the near tile. -> Float32Array of trees, 5 floats each: x, y (base), z,
// height, leafless (0 pine, 1 leafless).
export function pickSkylineTrees({ map, ground, origin, nearHalf, quality = 'high' }) {
  if (!map) return new Float32Array(0);
  const S = SKYLINE, far = map.far, step = S.step[quality] ?? S.step.high, per = S.perCrest[quality] ?? S.perCrest.high;
  const eyeY = ground(origin.x, origin.z) + origin.eye;
  const n = Math.floor((S.to - S.from) / S.march) + 1;
  const tan = new Float32Array(n), wood = new Uint8Array(n);
  const out = [];
  const outside = (x, z) => Math.max(Math.abs(x), Math.abs(z)) > nearHalf + S.margin && Math.max(Math.abs(x), Math.abs(z)) < far.half - 300;
  const rays = Math.round(360 / step);
  for (let r = 0; r < rays; r++) {
    const a = r * step * Math.PI / 180, dx = Math.sin(a), dz = -Math.cos(a);
    for (let k = 0; k < n; k++) {
      const d = S.from + k * S.march, x = origin.x + dx * d, z = origin.z + dz * d;
      const v = layerValue(far, x, z);
      wood[k] = v > 0 ? 1 : 0;
      tan[k] = (ground(x, z) + (v > 0 ? S.canopy : 0) - eyeY) / d;
    }
    let best = -Infinity;
    for (let k = 0; k < n; k++) {
      if (tan[k] < best) continue;
      best = tan[k];
      // Visible: a crest when the next `hidden` samples (or the rest of the ray) lie below its line.
      let hiddenRun = 0;
      for (let m = k + 1; m < n && hiddenRun < S.hidden && tan[m] < best; m++) hiddenRun++;
      if (hiddenRun < Math.min(S.hidden, n - 1 - k)) continue;
      if (!wood[k] && !(k > 0 && wood[k - 1])) continue;
      const d = S.from + k * S.march;
      for (let t = 0; t < per; t++) {
        const h1 = hash2(r, k * 8 + t, 11), h2 = hash2(r, k * 8 + t, 23), h3 = hash2(r, k * 8 + t, 37);
        const dd = d + (h1 - .5) * 2 * S.depth, side = (h2 - .5) * step * Math.PI / 180 * dd;
        const x = origin.x + dx * dd - dz * side, z = origin.z + dz * dd + dx * side;
        if (!outside(x, z)) continue;
        const v = layerValue(far, x, z);
        if (!v) continue;
        const leafless = h3 < leaflessShare(far, v) ? 1 : 0;
        const height = (S.height[0] + hash2(r, k * 8 + t, 41) * (S.height[1] - S.height[0])) * (leafless ? .85 : 1);
        out.push(x, ground(x, z) - S.sink, z, height + S.sink - 1.5, leafless);
      }
    }
  }
  return new Float32Array(out);
}
