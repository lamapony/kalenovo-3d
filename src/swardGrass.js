// Grazed grass that stands on the brown spots of the sward tile (src/swardTile.js), within 20 m of
// the camera in winter: tufts 3..10 cm high of 5..9 bent blades, straw above and dark at the foot,
// a few stalks of 15..25 cm among them. One InstancedMesh, one draw. Its instances are the slots of
// a grid that wraps round the camera (toroidal): a slot is filled again only when the camera steps
// into a new cell and the slot's cell changes; place and form come from a hash of the cell, and a
// tuft stands only where the cover the shader draws there (the same hex tiling, sineFree) is brown.
// Tufts grow out of the ground between 20 and 14 m instead of popping up.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, float, mix, smoothstep, vec3, vec4, positionGeometry, cos, sin, fract, step } from 'three/tsl';
import { hexTilingJS } from './hexTile.js';
import { SWARD_TILE_M, SWARD_HEX, SWARD_SHARP, DEPTH_GAIN, COVER_EDGE, coverBias } from './swardTile.js';
import { randomGenerator } from './geo.js';
import { PLOT_IN, PLOT_BAND } from './village/kit/groundMask.js';

export const GRASS_REACH = 19; // m: tufts out to here, grown from 13.3 m (3,969 slots: under +.08 M triangles even drawn twice)
const BLADES = { high: 9, low: 7 };

// The cover the near ground shader draws at (x, z) for a given bias (hex blend, nearest texel).
const taps = new Float64Array(9), HEX = { cell: SWARD_HEX, sharpness: SWARD_SHARP };
// The snow depth (tile G) at the last swardCoverAt: low in the families of grass.
export let swardDepth = .5;
export function swardCoverAt(tile, x, z, bias) {
  const { data, size } = tile;
  hexTilingJS(x / SWARD_TILE_M, z / SWARD_TILE_M, HEX, taps);
  let h = 0, d = 0;
  for (let t = 0; t < 9; t += 3) {
    const i = ((Math.floor(taps[t] * size) % size) + size) % size, j = ((Math.floor(taps[t + 1] * size) % size) + size) % size;
    const k = (j * size + i) * 4;
    h += data[k] / 255 * taps[t + 2]; d += data[k + 1] / 255 * taps[t + 2];
  }
  swardDepth = d;
  const v = Math.min(1, Math.max(0, (d * DEPTH_GAIN + bias - h + COVER_EDGE) / (2 * COVER_EDGE)));
  return v * v * (3 - 2 * v);
}

// Integer hash of a cell (deterministic, no allocation): [0, 1).
export function cellHash(i, j, salt) {
  let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Where in a cell a tuft stands, or -1: the first of three hashed spots whose cover is brown
// enough (with the margin the shader's large-scale bias term can add), inside a family of grass
// (more often where its snow is shallowest) and that `free` allows.
export function tuftSpot(tile, i, j, cell, biasAt, free) {
  for (let t = 0; t < 3; t++) {
    const x = (i + .1 + cellHash(i, j, 11 + t) * .8) * cell, z = (j + .1 + cellHash(i, j, 23 + t) * .8) * cell;
    const bias = biasAt(x, z);
    if (bias == null) return -1;
    // Only in the families (shallow snow), thicker in their middle.
    if (swardCoverAt(tile, x, z, bias + .05) < .25 && swardDepth < .52 && cellHash(i, j, 31 + t) < (.52 - swardDepth) / .14 && free(x, z)) return t;
  }
  return -1;
}

// Blades of one tuft geometry: every blade one leaning triangle (base pair, tip), index attribute
// for the per-instance blade count; the last blade is the tall stalk (shown on one tuft in six).
export function tuftBlades(count, seed = 5) {
  const random = randomGenerator(seed), pos = [], col = [], blade = [];
  const FOOT = [.3, .27, .21], STRAW = [.55, .5, .41], FROST = [.62, .6, .56]; // the ground's pale straw
  for (let b = 0; b <= count; b++) {
    const tall = b === count, a = b / count * Math.PI * 2 + random() * .6;
    const h = tall ? .15 + random() * .1 : .45 + random() * .55, w = tall ? .0025 : .06 + random() * .04;
    const lean = tall ? .1 : .35 + random() * .45, r = tall ? .005 : .1 + random() * .3;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    pos.push(dx * r + px * w, 0, dz * r + pz * w, dx * r - px * w, 0, dz * r - pz * w, dx * (r + lean * h), h * (1 - lean * .3), dz * (r + lean * h));
    const tip = random() < .35 ? FROST : STRAW;
    col.push(...FOOT, ...FOOT, ...tip);
    blade.push(b, b, b);
  }
  return { pos, col, blade };
}

// createSwardGrass({ tile, biasAt, free, height, quality }) -> { mesh, update(camera) }.
// biasAt(x, z): the cover bias there or null where no sward is (plots, masks); free(x, z): false
// on roads, paths, slabs, under walls; height(x, z): the drawn ground.
export function createSwardGrass({ tile, biasAt, free, height, quality = 'high' }) {
  const low = quality === 'low', reach = low ? 10 : GRASS_REACH, cell = .62;
  const n = Math.ceil(2 * reach / cell) + 1, slots = n * n, blades = low ? BLADES.low : BLADES.high;
  const { pos, col, blade } = tuftBlades(blades);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 1));
  const inst = new Float32Array(slots * 4);
  const attr = new THREE.InstancedBufferAttribute(inst, 4);
  attr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('tuft', attr);
  geometry.instanceCount = slots;
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .95, metalness: 0, side: THREE.DoubleSide });
  const t = attribute('tuft', 'vec4'), seed = t.w;
  const dist = cameraPosition.xz.sub(t.xz).length();
  const grow = float(1).sub(smoothstep(reach * .7, reach, dist)); // ascending edges (descending ones are undefined in GLSL/WGSL)
  const shown = step(1e-4, seed).mul(grow);
  const bladeId = attribute('blade', 'float');
  const count = float(5).add(fract(seed.mul(3.7)).mul(blades - 4.01).floor());
  const tall = step(blades - .5, bladeId), tallOn = step(fract(seed.mul(7.3)), 1 / 6);
  const keep = mix(step(bladeId, count.sub(.5)), tallOn, tall);
  const size = mix(float(.03), float(.1), fract(seed.mul(13.1)));
  const a = seed.mul(40);
  const g = positionGeometry;
  const flat = mix(size.mul(1.3), float(1), tall);
  const scaled = vec3(g.x.mul(flat), g.y.mul(mix(size, float(1), tall)), g.z.mul(flat));
  const rot = vec3(scaled.x.mul(cos(a)).sub(scaled.z.mul(sin(a))), scaled.y, scaled.x.mul(sin(a)).add(scaled.z.mul(cos(a))));
  material.positionNode = rot.mul(shown.mul(keep)).add(t.xyz);
  material.colorNode = attribute('color', 'vec3').mul(fract(seed.mul(29.3)).mul(.35).add(.82));
  // Lit like the ground under it from both sides (a back face would turn its normal down).
  material.normalNode = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sward grass';
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  const held = new Int32Array(slots * 2).fill(0x7fffffff);
  let lastI = 0x7fffffff, lastJ = 0x7fffffff;
  const update = camera => {
    const ci = Math.floor(camera.position.x / cell), cj = Math.floor(camera.position.z / cell);
    if (ci === lastI && cj === lastJ) return;
    lastI = ci; lastJ = cj;
    const lo = Math.floor(n / 2);
    let changed = false;
    for (let j = cj - lo; j < cj - lo + n; j++) for (let i = ci - lo; i < ci - lo + n; i++) {
      const k = (((j % n) + n) % n) * n + (((i % n) + n) % n);
      if (held[k * 2] === i && held[k * 2 + 1] === j) continue;
      held[k * 2] = i; held[k * 2 + 1] = j; changed = true;
      const spot = tuftSpot(tile, i, j, cell, biasAt, free);
      if (spot < 0) { inst[k * 4 + 3] = 0; continue; }
      const x = (i + .1 + cellHash(i, j, 11 + spot) * .8) * cell, z = (j + .1 + cellHash(i, j, 23 + spot) * .8) * cell;
      inst[k * 4] = x; inst[k * 4 + 1] = height(x, z) - .005; inst[k * 4 + 2] = z;
      inst[k * 4 + 3] = .001 + cellHash(i, j, 41) * .998;
    }
    if (changed) attr.needsUpdate = true;
  };
  return { mesh, update, slots };
}

// Where the sward is and what it may stand on, from the same masks the ground shader reads.
// biasAt: null inside plots, on the yard mask, on tracks; else the cover bias of the place
// (meadow, verge strip, fence lee). free: false on roads (to 0.3 m past the edge), trodden
// paths, verge slabs and under walls.
const at = (m, x, z, c) => {
  const i = Math.floor((x - m.x0) / m.res), j = Math.floor((z - m.z0) / m.res);
  if (i < 0 || j < 0 || i >= m.width || j >= m.height) return 0;
  const stride = m.data.length / (m.width * m.height);
  return m.data[(j * m.width + i) * stride + c] / 255;
};
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export function swardPlaces({ tile, shares, landMask = null, groundMask = null, roads = [], onTrodden = null, skip = null, rects = [] }) {
  const bias = { verge: coverBias(tile, shares.verge), meadow: coverBias(tile, shares.meadow), shade: coverBias(tile, shares.shade) };
  const biasAt = (x, z) => {
    if (groundMask && Math.max(at(groundMask, x, z, 0), at(groundMask, x, z, 1), at(groundMask, x, z, 2), at(groundMask, x, z, 3)) > .2) return null;
    let roughK = 0, fenceK = 0;
    if (landMask) {
      const b = at(landMask, x, z, 2);
      if (b > PLOT_IN * .5) return null; // a plot or a track
      fenceK = smooth(.004, PLOT_BAND * .9, b);
      roughK = smooth(.25, .7, at(landMask, x, z, 3));
    }
    const b = bias.meadow + (bias.verge - bias.meadow) * roughK;
    return b + (bias.shade - b) * fenceK;
  };
  const cell = 16, grid = new Map(), key = (i, j) => i * 65536 + j;
  const put = (item, x0, z0, x1, z1) => {
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
      const k = key(i, j);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(item);
    }
  };
  for (const e of roads) put({ e }, Math.min(e.a[0], e.b[0]) - e.radius, Math.min(e.a[1], e.b[1]) - e.radius, Math.max(e.a[0], e.b[0]) + e.radius, Math.max(e.a[1], e.b[1]) + e.radius);
  for (const r of rects) { const R = Math.hypot(r.w, r.d) / 2 + .3; put({ r }, r.x - R, r.z - R, r.x + R, r.z + R); }
  const free = (x, z) => {
    for (const it of grid.get(key(Math.floor(x / cell), Math.floor(z / cell))) || []) {
      if (it.e) {
        const { a, b, radius } = it.e, dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
        const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)), ex = x - a[0] - dx * t, ez = z - a[1] - dz * t;
        if (ex * ex + ez * ez < radius * radius) return false;
      } else {
        const r = it.r, c = Math.cos(r.angle || 0), s = Math.sin(r.angle || 0), dx = x - r.x, dz = z - r.z;
        if (Math.abs(dx * c + dz * s) < r.w / 2 + .3 && Math.abs(-dx * s + dz * c) < r.d / 2 + .3) return false;
      }
    }
    if (onTrodden && onTrodden(x, z)) return false;
    return !(skip && skip(x, z));
  };
  return { biasAt, free };
}
