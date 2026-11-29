import { vec2, vec3, float, floor, fract, sin, step, dFdx, dFdy, texture } from 'three/tsl';

// Stochastic hex tiling (Heitz & Neyret 2018, Mikkelsen 2022 "practical real-time hex-tiling"),
// pure TSL, runs on WebGPU and the WebGL2 backend. The plane is cut into a triangle grid; each
// grid vertex gets a random offset into the texture and every pixel blends the three tiles of
// its triangle, so a 2 m map never shows a repeat. All three taps use the gradients of the
// unshifted uv (no mip seams along the cell borders). Offsets only, no rotation, so tangent
// normal maps stay valid and a directional texture (tyre tracks) keeps its direction.
//
// hexTiling(uv, cell) -> { sample(map) } with cell = grid size in uv units (1 = one tile).
export function hexTiling(uvIn, { cell = 1, sharpness = 3 } = {}) {
  const st = uvIn.mul(2 * Math.sqrt(3) / cell);
  const skew = vec2(st.x.sub(st.y.mul(.57735027)), st.y.mul(1.15470054));
  const base = floor(skew), f = fract(skew);
  const z = float(1).sub(f.x).sub(f.y);
  const s = step(0, z.negate()), s2 = s.mul(2).sub(1);
  const w1 = z.negate().mul(s2), w2 = s.sub(f.y.mul(s2)), w3 = s.sub(f.x.mul(s2));
  const v1 = base.add(vec2(s, s)), v2 = base.add(vec2(s, float(1).sub(s))), v3 = base.add(vec2(float(1).sub(s), s));
  const hash = w => { const v = w.mod(97); return fract(sin(vec2(v.dot(vec2(127.1, 311.7)), v.dot(vec2(269.5, 183.3)))).mul(43758.5453)); };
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
