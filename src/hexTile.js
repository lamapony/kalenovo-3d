import { vec2, vec3, float, floor, fract, sin, step, dFdx, dFdy, texture } from 'three/tsl';

// Stochastic hex tiling (Heitz & Neyret 2018, Mikkelsen 2022 "practical real-time hex-tiling"),
// pure TSL, runs on WebGPU and the WebGL2 backend. The plane is cut into a triangle grid; each
// grid vertex gets a random offset into the texture and every pixel blends the three tiles of
// its triangle, so a 2 m map never shows a repeat. All three taps use the gradients of the
// unshifted uv (no mip seams along the cell borders). Offsets only, no rotation, so tangent
// normal maps stay valid and a directional texture (tyre tracks) keeps its direction.
//
// hexTiling(uv, cell) -> { sample(map) } with cell = grid size in uv units (1 = one tile).
export function hexTiling(uvIn, { cell = 1, sharpness = 3, sineFree = false } = {}) {
  const st = uvIn.mul(2 * Math.sqrt(3) / cell);
  const skew = vec2(st.x.sub(st.y.mul(.57735027)), st.y.mul(1.15470054));
  const base = floor(skew), f = fract(skew);
  const z = float(1).sub(f.x).sub(f.y);
  const s = step(0, z.negate()), s2 = s.mul(2).sub(1);
  const w1 = z.negate().mul(s2), w2 = s.sub(f.y.mul(s2)), w3 = s.sub(f.x.mul(s2));
  const v1 = base.add(vec2(s, s)), v2 = base.add(vec2(s, float(1).sub(s))), v3 = base.add(vec2(float(1).sub(s), s));
  // sineFree: Hoskins' hash without sine (small products only), so the CPU (hexOffsetJS) gets the same
  // offsets as the GPU; the default sine hash is kept for the maps that already use it.
  const hash = sineFree ? w => {
    // mod twice: WGSL's % keeps the sign of a negative cell, GLSL's mod does not; the CPU twin agrees with both.
    const v = w.mod(97).add(97).mod(97);
    let q = fract(vec3(v.x, v.y, v.x).mul(vec3(.1031, .103, .0973)));
    q = q.add(q.dot(vec3(q.y, q.z, q.x).add(33.33)));
    return fract(vec2(q.x.add(q.y), q.x.add(q.z)).mul(vec2(q.z, q.y)));
  } : w => { const v = w.mod(97); return fract(sin(vec2(v.dot(vec2(127.1, 311.7)), v.dot(vec2(269.5, 183.3)))).mul(43758.5453)); };
  const o1 = uvIn.add(hash(v1)), o2 = uvIn.add(hash(v2)), o3 = uvIn.add(hash(v3));
  // Sharpened barycentric weights: a narrow blend zone keeps contrast (plain linear weights wash out).
  const p1 = w1.pow(sharpness), p2 = w2.pow(sharpness), p3 = w3.pow(sharpness);
  const sum = p1.add(p2).add(p3);
  const weights = vec3(p1, p2, p3).div(sum);
  const gx = dFdx(uvIn), gy = dFdy(uvIn);
  // map: a THREE.Texture.
  const sample = map => texture(map, o1).grad(gx, gy).mul(weights.x)
    .add(texture(map, o2).grad(gx, gy).mul(weights.y))
    .add(texture(map, o3).grad(gx, gy).mul(weights.z));
  return { sample, weights };
}

// The CPU twin of hexTiling(uv, { cell, sineFree: true }): the three tile offsets and weights at uv,
// so placements can read the texel the shader shows there. Writes [u, v, weight] x 3 into `out`
// (no allocation) and returns it.
const f32 = Math.fround, fr = x => x - Math.floor(x);
export function hexTilingJS(u, v, { cell = 1, sharpness = 3 } = {}, out = new Float64Array(9)) {
  const k = 2 * Math.sqrt(3) / cell;
  const sx = u * k, sy = v * k, kx = sx - sy * .57735027, ky = sy * 1.15470054;
  const bx = Math.floor(kx), by = Math.floor(ky), fx = kx - bx, fy = ky - by, z = 1 - fx - fy;
  const s = z < 0 ? 1 : 0, s2 = s * 2 - 1;
  const w0 = Math.max(0, -z * s2) ** sharpness, w1 = Math.max(0, s - fy * s2) ** sharpness, w2 = Math.max(0, s - fx * s2) ** sharpness;
  const sum = w0 + w1 + w2 || 1;
  tap(out, 0, u, v, bx + s, by + s, w0 / sum);
  tap(out, 3, u, v, bx + s, by + 1 - s, w1 / sum);
  tap(out, 6, u, v, bx + 1 - s, by + s, w2 / sum);
  return out;
}
function tap(out, o, u, v, a, b, weight) {
  const vx = ((a % 97) + 97) % 97, vy = ((b % 97) + 97) % 97;
  const q0 = fr(f32(vx * .1031)), q1 = fr(f32(vy * .103)), q2 = fr(f32(vx * .0973));
  const d = f32(q0 * (q1 + 33.33) + q1 * (q2 + 33.33) + q2 * (q0 + 33.33));
  const r0 = f32(q0 + d), r1 = f32(q1 + d), r2 = f32(q2 + d);
  out[o] = u + fr(f32((r0 + r1) * r2)); out[o + 1] = v + fr(f32((r0 + r2) * r1)); out[o + 2] = weight;
}
