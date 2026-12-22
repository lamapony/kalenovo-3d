// Tiling 3D noise for the player dog's coat locks, made once at load. Pure, no three.js.
// Four independent channels (RGBA): smooth value noise (random voxels, three periodic binomial blurs,
// so a feature spans about six voxels and its trilinear contours stay round), each rank-equalised to an even spread over 0..255, so a cut at
// t keeps 1 - t of the area. mesh.js samples it as a Data3DTexture (linear, repeat): one texture tap
// per coat fragment instead of procedural cell noise (cheap on phones).
export const LOCK_NOISE_SIZE = 32;

const KERNEL = [1, 4, 6, 4, 1].map(v => v / 16);

function blurAxis(src, n, axis) {
  const out = new Float32Array(src.length);
  const stride = axis === 0 ? 1 : axis === 1 ? n : n * n;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = x + y * n + z * n * n, c = axis === 0 ? x : axis === 1 ? y : z;
    let v = 0;
    for (let k = -2; k <= 2; k++) v += src[i + (((c + k + n) % n) - c) * stride] * KERNEL[k + 2];
    out[i] = v;
  }
  return out;
}

// n: voxels per side; seed: integer. Returns Uint8Array(n^3 * 4), x fastest, then y, z; RGBA.
export function buildLockNoise(n = LOCK_NOISE_SIZE, seed = 7) {
  const count = n * n * n, out = new Uint8Array(count * 4);
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const order = new Uint32Array(count);
  for (let ch = 0; ch < 4; ch++) {
    let a = new Float32Array(count);
    for (let i = 0; i < count; i++) a[i] = rnd();
    for (let pass = 0; pass < 3; pass++) for (let axis = 0; axis < 3; axis++) a = blurAxis(a, n, axis);
    for (let i = 0; i < count; i++) order[i] = i;
    order.sort((p, q) => a[p] - a[q]);
    for (let r = 0; r < count; r++) out[order[r] * 4 + ch] = Math.floor(r * 256 / count);
  }
  return out;
}
