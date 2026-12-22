// Grazed sward under the first snow (pure, no three.js): one seamless tile baked at start, the
// relief that both the ground colour and its light come from. Cattle and horses grazed the grass
// to 2..5 cm and trod it into hummocks 15..40 cm apart, 3..6 cm high, tufts of 2..5 cm on them;
// 2..7 cm of snow fill the hollows, the hummocks look through as straw tufts.
// Channels (RGBA8): R sward height (0..1 = 0..SWARD_RANGE m), G a slow field for the snow depth
// (patches .3..2 m, 0..1), B, A the sward's slope along x and z (.5 = flat, SLOPE_SCALE per unit).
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

// Cosine bump profile by squared distance (LUT: no cos or sqrt per texel).
const PROFILE = new Float32Array(1025);
for (let i = 0; i <= 1024; i++) PROFILE[i] = .5 + .5 * Math.cos(Math.PI * Math.sqrt(i / 1024));
// Splat a round bump into a periodic height grid, keeping the maximum (or adding).
function bump(h, n, cx, cy, r, height, add) {
  const r2 = r * r, ir = Math.ceil(r), x0 = Math.round(cx), y0 = Math.round(cy), k2 = 1024 / r2;
  for (let dy = -ir; dy <= ir; dy++) {
    const y = (y0 + dy + n) % n, row = y * n;
    for (let dx = -ir; dx <= ir; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 >= r2) continue;
      const v = height * PROFILE[(d2 * k2) | 0], k = row + (x0 + dx + n) % n;
      if (add) h[k] += v; else if (v > h[k]) h[k] = v;
    }
  }
}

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
  const h = new Float32Array(n * n);
  // Hummocks on a jittered grid of ~27 cm: 15..40 cm apart, 3..6 cm high, flattened tops.
  const cells = Math.round(SWARD_TILE_M / .27), cs = n / cells, tops = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const cx = (i + random()) * cs, cy = (j + random()) * cs;
    const r = (.06 + random() * .11) / m, height = .03 + random() * .03;
    if (random() < .22) continue; // a trodden hollow instead
    bump(h, n, cx, cy, r, height, false);
    tops.push([cx, cy, r, height]);
  }
  // Tufts of 2..5 cm on the hummocks (2..4 each, near the top), a few on their own between.
  for (const [cx, cy, r] of tops) {
    const k = 2 + Math.floor(random() * 3);
    for (let t = 0; t < k; t++) {
      const a = random() * Math.PI * 2, d = Math.sqrt(random()) * r * .55;
      bump(h, n, cx + Math.cos(a) * d, cy + Math.sin(a) * d, (.025 + random() * .03) / m, .02 + random() * .03, true);
    }
  }
  for (let t = 0; t < cells * cells * .3; t++) bump(h, n, random() * n, random() * n, (.02 + random() * .025) / m, .015 + random() * .02, true);
  // A little blade grain.
  const grain = waves(n, random, [[30, 60, .004], [40, 90, .004], [60, 120, .003], [80, 160, .003], [100, 180, .002], [100, 180, .002]]);
  // Slow field for the snow depth: patches .3..2 m (periods 6/3..6/20 m), where wind and sun took more.
  const slow = waves(n, random, [[3, 5, .5], [3, 5, .45], [5, 9, .35], [5, 9, .3], [9, 14, .22], [9, 14, .2], [14, 20, .14], [14, 20, .12]]);
  let smin = Infinity, smax = -Infinity;
  for (const v of slow) { if (v < smin) smin = v; if (v > smax) smax = v; }
  const data = new Uint8Array(n * n * 4), hn = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) hn[k] = Math.min(1, Math.max(0, (h[k] + grain[k]) / SWARD_RANGE));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = y * n + x;
    const sxv = (hn[y * n + (x + 1) % n] - hn[y * n + (x + n - 1) % n]) * SWARD_RANGE / (2 * m);
    const szv = (hn[((y + 1) % n) * n + x] - hn[((y + n - 1) % n) * n + x]) * SWARD_RANGE / (2 * m);
    data[k * 4] = Math.round(hn[k] * 255);
    data[k * 4 + 1] = Math.round((slow[k] - smin) / (smax - smin) * 255);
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
