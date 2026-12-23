// Grazed sward under the first snow (pure, no three.js): one seamless tile baked at start, the
// relief that both the ground colour and its light come from. Cattle and horses grazed the grass
// short; the first snow lies between the blades. The grass looks through in families of .4..2.5 m
// (35..60 % bare there, in strokes), between them 1..4 m of snow with single blades sticking out.
// Channels (RGBA8): R sward height (blades plus a 1..2 cm rise of the families, 0..1 = 0..SWARD_RANGE m),
// G the snow depth (less in the families, a slow field of .3..2 m), B, A the slope of the blurred
// height at a third (.5 = flat, SLOPE_SCALE per unit): no domes, no dark foot.
// Deterministic: every draw from the seeded generator, no Math.random. tileCover(...) is the same
// cover the shader computes, so grass and paths can stand on the brown spots.
import { randomGenerator } from './geo.js';

export const SWARD_TILE_M = 6; // metres one tile covers
export const SWARD_RANGE = .09; // metres for R = 1
export const SLOPE_SCALE = 2.5; // B, A = .5 + slope / SLOPE_SCALE
export const DEPTH_GAIN = 1.1; // shader: cover = smoothstep(-edge, edge, G * DEPTH_GAIN + bias - R)
export const COVER_EDGE = .08; // 7 mm of SWARD_RANGE: the snow's edge near by
// Snow share: beside the street (76..86 %), on the open meadow (84..92 %), in the lee of fences (95 %).
export const SWARD_SHARE = { verge: .72, meadow: .84, shade: .93 };
export const SWARD_HEX = .55; // hex cell of the tiling, in tiles (3.3 m)
export const SWARD_SHARP = 6; // hex blend sharpness: narrow blend zones, no smeared hummocks

// Seamless sum of cosine waves with integer wave vectors (periods that divide the tile).
function waves(n, random, list) {
  const out = new Float32Array(n * n), cx = new Float32Array(n), sx = new Float32Array(n), cy = new Float32Array(n), sy = new Float32Array(n);
  for (const [kmin, kmax, amp] of list) {
    let kx, ky;
    do { kx = Math.round((random() * 2 - 1) * kmax); ky = Math.round((random() * 2 - 1) * kmax); } while (Math.hypot(kx, ky) < kmin || Math.hypot(kx, ky) > kmax);
    const ph = random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const ax = 2 * Math.PI * kx * i / n + ph, ay = 2 * Math.PI * ky * i / n;
      cx[i] = Math.cos(ax); sx[i] = Math.sin(ax); cy[i] = Math.cos(ay); sy[i] = Math.sin(ay);
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[y * n + x] += amp * (cx[x] * cy[y] - sx[x] * sy[y]);
  }
  return out;
}

export function bakeSwardTile({ size = 512, seed = 7151 } = {}) {
  const n = size, random = randomGenerator(seed), m = SWARD_TILE_M / n; // metres per texel
  // Families: patches of .4..2.5 m where the grass looks through (periods 6/2.4..6/14 m), 1..4 m of
  // snow between them. fam 0..1, about a third of the tile.
  const famW = waves(n, random, [[2, 4, .5], [3, 5, .45], [4, 8, .35], [5, 9, .3], [8, 14, .2], [9, 14, .18]]);
  let fmin = Infinity, fmax = -Infinity;
  for (const v of famW) { if (v < fmin) fmin = v; if (v > fmax) fmax = v; }
  const fam = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) { const t = Math.min(1, Math.max(0, ((famW[k] - fmin) / (fmax - fmin) - .4) / .3)); fam[k] = t * t * (3 - 2 * t); }
  // Lie of the blades: one direction that turns slowly, +-40 degrees.
  const dirW = waves(n, random, [[1, 2, .5], [2, 3, .35], [2, 4, .25]]);
  const base = random() * Math.PI;
  // Blades: single strokes 3..9 cm long, one texel (~1.2 cm) wide, thick in the families, single
  // ones between. Each falls off to its tip, so a bare spot frays into blades: no closed outline.
  const h = new Float32Array(n * n), count = Math.round(52000 * n * n / (512 * 512));
  for (let b = 0; b < count; b++) {
    const cx = random() * n, cy = random() * n, k0 = (Math.floor(cy) % n) * n + (Math.floor(cx) % n);
    const f = fam[k0], keep = random();
    if (keep > .07 + .93 * f) continue;
    const a = base + dirW[k0] * 1.4 + (random() - .5) * .5, len = (.03 + random() * .06) / m;
    const height = f > .3 ? .45 + random() * .55 : (random() < .2 ? .55 + random() * .3 : .15 + random() * .35);
    const dx = Math.cos(a), dy = Math.sin(a), steps = Math.max(2, Math.ceil(len * 2));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps, x = Math.floor(cx + dx * len * (t - .5)), y = Math.floor(cy + dy * len * (t - .5));
      const k = (((y % n) + n) % n) * n + (((x % n) + n) % n), v = height * (1 - .45 * t);
      if (v > h[k]) h[k] = v;
    }
  }
  // Snow depth: the slow field (.3..2 m) and less of it in the families.
  const slow = waves(n, random, [[3, 5, .5], [5, 9, .35], [9, 14, .22], [14, 20, .14]]);
  let smin = Infinity, smax = -Infinity;
  for (const v of slow) { if (v < smin) smin = v; if (v > smax) smax = v; }
  // Height: the blades plus a low rise of the families (1..2 cm, no domes).
  const data = new Uint8Array(n * n * 4), hn = new Float32Array(n * n), soft = new Float32Array(n * n), tmp = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) hn[k] = Math.min(1, Math.max(0, h[k] * .78 + fam[k] * .2));
  // The light's relief: the height blurred over ~8 cm and at a third, so blades do not turn the normal.
  const r = Math.max(1, Math.round(.04 / m));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let a = 0; for (let d = -r; d <= r; d++) a += hn[y * n + (x + d + n) % n]; tmp[y * n + x] = a / (2 * r + 1); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let a = 0; for (let d = -r; d <= r; d++) a += tmp[((y + d + n) % n) * n + x]; soft[y * n + x] = a / (2 * r + 1) / 3; }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = y * n + x;
    const sxv = (soft[y * n + (x + 1) % n] - soft[y * n + (x + n - 1) % n]) * SWARD_RANGE / (2 * m);
    const szv = (soft[((y + 1) % n) * n + x] - soft[((y + n - 1) % n) * n + x]) * SWARD_RANGE / (2 * m);
    data[k * 4] = Math.round(hn[k] * 255);
    data[k * 4 + 1] = Math.round(Math.min(1, Math.max(0, .6 - fam[k] * .2 + ((slow[k] - smin) / (smax - smin) - .5) * .3)) * 255);
    data[k * 4 + 2] = Math.round(Math.min(1, Math.max(0, .5 + sxv / SLOPE_SCALE)) * 255);
    data[k * 4 + 3] = Math.round(Math.min(1, Math.max(0, .5 + szv / SLOPE_SCALE)) * 255);
  }
  return { data, size: n, metres: SWARD_TILE_M };
}

// Bias for the cover so that `share` of the tile is snow: the quantile of R - G * DEPTH_GAIN.
// A histogram of R - G * DEPTH_GAIN (in 1/255 steps, made once per tile), no sort.
export function coverBias(tile, share) {
  const { data, size } = tile, lo = -Math.ceil(DEPTH_GAIN * 255);
  if (!tile.hist) {
    tile.hist = new Uint32Array(256 - lo);
    for (let k = 0; k < size * size; k++) tile.hist[Math.round(data[k * 4] - data[k * 4 + 1] * DEPTH_GAIN) - lo]++;
  }
  const want = share * size * size;
  let acc = 0;
  for (let i = 0; i < tile.hist.length; i++) { acc += tile.hist[i]; if (acc >= want) return (i + lo) / 255; }
  return 1;
}

// Snow cover at one texel (the shader's near formula, without the hex blend).
export function tileCover(tile, x, z, bias, edge = COVER_EDGE) {
  const { data, size, metres } = tile;
  const i = ((Math.floor(x / metres * size) % size) + size) % size, j = ((Math.floor(z / metres * size) % size) + size) % size;
  const k = (j * size + i) * 4, d = data[k + 1] / 255 * DEPTH_GAIN + bias - data[k] / 255;
  const t = Math.min(1, Math.max(0, (d + edge) / (2 * edge)));
  return t * t * (3 - 2 * t);
}
