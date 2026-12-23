import * as THREE from 'three/webgpu';
import { max, mix, mx_noise_float, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { SURFACE } from './forestPlace.js';
import { HILL_WOOD } from './hillWood.js';

// The winter canopy surface of the near tile (vertex stage), shared by the terrain (terrainMaterial.js)
// and the edge trees standing on it (skylineMesh.js), so a tree's foot is where the surface is drawn.
// Over the last SEAM metres before the tile's edge the surface eases from the edge ramp (canopy A,
// canopy.js addStandRamp) and the near map's leafless share to the far ring's cover and share, so both
// meshes lift the seam's vertices by the same amount (no step at 1.8 km).
export const SEAM = [400, 30]; // m before the near tile's edge: start, full
export const NEAR_LIFT = [15.5, 12.5]; // m, pine, leafless (the far woods: HILL_WOOD.lift)

const textures = new WeakMap();
// One DataTexture per grid (canopy grid or the far cover texture), shared by every material reading it.
export function gridTexture(grid) {
  let t = textures.get(grid);
  if (!t) {
    t = new THREE.DataTexture(grid.data, grid.width, grid.height, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    textures.set(grid, t);
  }
  return t;
}
export const gridUV = (grid, q) => q.sub(vec2(grid.x0, grid.z0)).div(vec2(grid.sizeX, grid.sizeZ));
// The surface's ragged top (1 +- .28).
export const surfaceRag = xz => mx_noise_float(vec3(xz.mul(.045), 2.2)).mul(.16).add(mx_noise_float(vec3(xz.mul(.21), 6.1)).mul(.12)).add(1);

// TSL: near: canopy grid, far: the far ring's cover grid (or null), xz: world xz, camDist: distance from
// the eye, nearHalf: the near tile's half size. -> { mask (0..1, the surface's share), lift (m) }.
export function winterNearSurface({ near, far, xz, camDist, nearHalf }) {
  const cv = texture(gridTexture(near), gridUV(near, xz)).level(0);
  const k = smoothstep(nearHalf - SEAM[0], nearHalf - SEAM[1], max(xz.x.abs(), xz.y.abs()));
  const fv = far ? texture(gridTexture(far), gridUV(far, xz)).level(0) : null;
  const mask = fv ? mix(cv.a, fv.r, k) : cv.a, share = fv ? mix(cv.g, fv.g, k) : cv.g;
  const nearLift = mix(NEAR_LIFT[0], NEAR_LIFT[1], share), farLift = mix(HILL_WOOD.lift[0], HILL_WOOD.lift[1], share);
  const height = mix(nearLift, farLift, max(smoothstep(1000, 1600, camDist), k));
  const rise = smoothstep(SURFACE[0], SURFACE[1], camDist);
  return { mask, rise, lift: mask.mul(rise).mul(height).mul(surfaceRag(xz)) };
}

// Pure mirror of the mask and height above (numbers): a = near A, g = near leafless, farR / farG the far
// ring's cover and share (0..1), toEdge = max(|x|, |z|), camDist. -> lift without the ragged top and rise.
export function seamLift({ a, g, farR, farG, toEdge, camDist, nearHalf }) {
  const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const lerp = (u, v, t) => u + (v - u) * t;
  const k = ss(nearHalf - SEAM[0], nearHalf - SEAM[1], toEdge);
  const mask = lerp(a, farR, k), share = lerp(g, farG, k);
  const height = lerp(lerp(NEAR_LIFT[0], NEAR_LIFT[1], share), lerp(HILL_WOOD.lift[0], HILL_WOOD.lift[1], share), Math.max(ss(1000, 1600, camDist), k));
  return mask * height;
}
// The far ring's lift (terrainMaterial.js, far): cover x its own height.
export const farLift = (farR, farG) => farR * (HILL_WOOD.lift[0] + (HILL_WOOD.lift[1] - HILL_WOOD.lift[0]) * farG);
