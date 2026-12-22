// Player dog modelled in Blender (tools/blender/dog.py -> public/models/player-dog.glb):
// glb bytes -> the same per-vertex data buildDogGeometry produces (position, normal, color,
// part, pivot, pivot2, interleaved). Pure, no three.js: one node per rig part, named as
// PART; the node origin is the joint pivot. Throws on anything unusable so the caller can
// fall back to the procedural model.
import { BUILD_WIDTH, PART, PART_COUNT, packGeometry } from './model.js';

// Child parts rotate with their parent joint (pivot2), as in buildDogGeometry.
export const PART_PARENT = Object.freeze({
  jaw: 'head', earL: 'head', earR: 'head',
  legFLl: 'legFLu', legFRl: 'legFRu', legHLl: 'legHLu', legHRl: 'legHRu',
});
export const TRIANGLE_RANGE = Object.freeze([1000, 2200]);

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const TYPES = {
  5126: [Float32Array, 1], 5125: [Uint32Array, 0], 5123: [Uint16Array, 65535], 5121: [Uint8Array, 255],
  5122: [Int16Array, 32767], 5120: [Int8Array, 127], // signed: KHR_mesh_quantization (vehicles.glb)
};

export function parseGlb(buffer) {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('not a glb');
  if (view.getUint32(4, true) !== 2) throw new Error('glb version');
  let json = null, bin = null;
  for (let o = 12; o + 8 <= Math.min(bytes.byteLength, view.getUint32(8, true));) {
    const length = view.getUint32(o, true), type = view.getUint32(o + 4, true), chunk = bytes.subarray(o + 8, o + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    o += 8 + length;
  }
  if (!json || !bin) throw new Error('glb chunks');
  return { json, bin };
}

// Accessor -> plain array of numbers (normalized integers mapped to 0..1, signed ones to -1..1).
export function readAccessor({ json, bin }, index) {
  const acc = json.accessors?.[index];
  if (!acc) throw new Error(`accessor ${index}`);
  const [Type, scale] = TYPES[acc.componentType] ?? [];
  const size = COMPONENTS[acc.type];
  if (!Type || !size || acc.sparse) throw new Error(`accessor ${index} format`);
  const bv = json.bufferViews[acc.bufferView], stride = bv.byteStride ?? Type.BYTES_PER_ELEMENT * size;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0), out = new Array(acc.count * size);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const get = {
    5126: o => view.getFloat32(o, true), 5125: o => view.getUint32(o, true), 5123: o => view.getUint16(o, true), 5121: o => view.getUint8(o),
    5122: o => view.getInt16(o, true), 5120: o => view.getInt8(o),
  }[acc.componentType];
  const norm = acc.normalized && scale > 1 ? scale : 1;
  const low = norm > 1 && (acc.componentType === 5122 || acc.componentType === 5120) ? -1 : -Infinity;
  if (base + stride * (acc.count - 1) + Type.BYTES_PER_ELEMENT * size > bin.byteLength) throw new Error(`accessor ${index} range`);
  for (let i = 0; i < acc.count; i++)
    for (let c = 0; c < size; c++) out[i * size + c] = Math.max(low, get(base + i * stride + c * Type.BYTES_PER_ELEMENT) / norm);
  return { data: out, size };
}

// Column-major 4x4 helpers (glTF convention).
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}
export function localMatrix(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

// Named mesh nodes with world matrices, from the default scene's roots.
function partNodes(json) {
  const found = {}, scene = json.scenes?.[json.scene ?? 0];
  const visit = (index, parent) => {
    const node = json.nodes[index], world = multiply(parent, localMatrix(node));
    if (node.mesh !== undefined && node.name in PART) {
      if (found[node.name]) throw new Error(`duplicate part ${node.name}`);
      found[node.name] = { node, world };
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of scene?.nodes ?? []) visit(root, IDENTITY);
  return found;
}

// glb (ArrayBuffer or bytes) + validated dog params -> packGeometry() result, scaled from the
// model size in the scene extras to dog.heightM / dog.lengthM like buildDogGeometry.
export function glbToDogGeometry(buffer, dog) {
  const glb = parseGlb(buffer), { json } = glb;
  const extras = json.scenes?.[json.scene ?? 0]?.extras ?? {};
  const modelH = extras.heightM, modelL = extras.lengthM;
  if (!(modelH > 0 && modelL > 0)) throw new Error('model size missing');
  const ky = dog.heightM / modelH, kz = dog.lengthM / modelL, kx = ky * (BUILD_WIDTH[dog.build] ?? 1), k = [kx, ky, kz];
  const nodes = partNodes(json);
  const missing = Object.keys(PART).filter(name => !nodes[name]);
  if (missing.length) throw new Error(`missing parts ${missing.join(', ')}`);
  const pivots = Object.fromEntries(Object.entries(nodes).map(([name, { world }]) => [name, [world[12] * kx, world[13] * ky, world[14] * kz]]));
  const position = [], normal = [], color = [], part = [], pivot = [], pivot2 = [];
  for (const [name, { node, world }] of Object.entries(nodes)) {
    const own = pivots[name], parent = pivots[PART_PARENT[name]] ?? own;
    for (const prim of json.meshes[node.mesh]?.primitives ?? []) {
      if ((prim.mode ?? 4) !== 4) throw new Error(`${name}: not triangles`);
      const { POSITION, NORMAL, COLOR_0 } = prim.attributes ?? {};
      if (POSITION === undefined || NORMAL === undefined || COLOR_0 === undefined) throw new Error(`${name}: attributes`);
      const pos = readAccessor(glb, POSITION).data, nor = readAccessor(glb, NORMAL).data, col = readAccessor(glb, COLOR_0);
      const count = pos.length / 3;
      const index = prim.indices !== undefined ? readAccessor(glb, prim.indices).data : Array.from({ length: count }, (_, i) => i);
      if (index.length % 3) throw new Error(`${name}: index count`);
      for (const i of index) {
        if (!(i >= 0 && i < count)) throw new Error(`${name}: index range`);
        const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
        const wp = [0, 1, 2].map(r => (world[r] * x + world[4 + r] * y + world[8 + r] * z + world[12 + r]) * k[r]);
        // Normals: world rotation, then the inverse of the size scale.
        const wn = [0, 1, 2].map(r => (world[r] * nor[i * 3] + world[4 + r] * nor[i * 3 + 1] + world[8 + r] * nor[i * 3 + 2]) / k[r]);
        const l = Math.hypot(...wn);
        if (!(l > 1e-8)) throw new Error(`${name}: degenerate normal`);
        position.push(...wp); normal.push(wn[0] / l, wn[1] / l, wn[2] / l);
        for (let c = 0; c < 3; c++) color.push(Math.min(1, Math.max(0, col.data[i * col.size + c])));
        part.push(PART[name]); pivot.push(...own); pivot2.push(...parent);
      }
    }
  }
  const geometry = packGeometry({ position, normal, color, part, pivot, pivot2 });
  validateDogGeometry(geometry, dog);
  return geometry;
}

// Throws unless the geometry is drawable as the player dog: every part, budget, finite, on y = 0.
export function validateDogGeometry(g, dog) {
  const [lo, hi] = TRIANGLE_RANGE;
  if (!(g.triangles >= lo && g.triangles <= hi)) throw new Error(`${g.triangles} triangles outside ${lo}..${hi}`);
  const seen = new Set(g.part);
  for (let id = 0; id < PART_COUNT; id++) if (!seen.has(id)) throw new Error(`part ${id} empty`);
  for (const key of ['position', 'normal', 'color', 'pivot', 'pivot2'])
    for (const v of g[key]) if (!Number.isFinite(v)) throw new Error(`${key} not finite`);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < g.position.length; i += 3) { minY = Math.min(minY, g.position[i]); maxY = Math.max(maxY, g.position[i]); }
  if (Math.abs(minY) > .02 * dog.heightM / .6) throw new Error(`paws at y ${minY.toFixed(3)}`);
  if (maxY < dog.heightM * .9 || maxY > dog.heightM * 1.8) throw new Error(`height ${maxY.toFixed(3)}`);
  return g;
}

// Browser: fetch + convert (fetchImpl injectable for tests).
export async function fetchDogModel(url, dog, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return glbToDogGeometry(await response.arrayBuffer(), dog);
}
