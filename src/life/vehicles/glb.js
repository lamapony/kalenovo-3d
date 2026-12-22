// Life vehicles modelled in Blender (tools/blender/vehicles.py -> public/models/vehicles.glb): glb
// bytes -> per type and level of detail the same per-vertex data the procedural builders produce
// (model.js createBuilder().build(): interleaved, vertices, triangles, position, part, pivot), so
// mesh.js swaps them in with the same layout and material. Pure, no three.js. Nodes are named
// "<type>.<lod>.<part>" (part as PART; "<...>.mirror" is the same mesh mirrored to the right
// half); the four wheel nodes share one mesh, the right ones mirrored; a wheel node's translation
// is its hub (pivot). Positions are int16 and normals int8 (KHR_mesh_quantization, node scale);
// COLOR_0 is rgba8: sRGB albedo with baked ambient occlusion, alpha the surface class * 17.
// Throws on anything unusable so the caller keeps the procedural vehicles.
import { IDENTITY, localMatrix, multiply, parseGlb, readAccessor } from '../dog/glb.js';
import { PART, VERTEX_OFFSETS, VERTEX_STRIDE } from './model.js';

export const VEHICLE_LODS = Object.freeze(['near', 'mid', 'far']);
// Drawn triangles per level (mirrored halves and the four wheels counted): near within about 40 m
// on desktop, mid the phone's near model (within about 20 m), far beyond and for every shadow.
export const LOD_TRIANGLES = Object.freeze({ near: [5000, 8000], mid: [800, 2500], far: [300, 899] });
// Surface classes (tools/blender/vehicles.py): roughness and the winter film in mesh.js.
// snow, wood, oldwood: the parked vehicles only (src/village/parked.js).
export const SURFACE = Object.freeze({ paint: 0, dark: 1, rubber: 2, glass: 3, head: 4, chrome: 5, canvas: 6, under: 7, tail: 8, plate: 9, rim: 10, amber: 11, snow: 12, wood: 13, oldwood: 14 });
const SURFACE_COUNT = 15;
const REQUIRED = Object.freeze(['body', 'paint', 'glass', 'lamp', 'head', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR']);
const isWheel = name => name.startsWith('wheel');
const toLinear = s => (s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4);

// Named nodes with world matrices (any depth).
function namedNodes(json) {
  const found = new Map(), scene = json.scenes?.[json.scene ?? 0];
  const visit = (index, parent) => {
    const node = json.nodes?.[index];
    if (!node) throw new Error(`node ${index}`);
    const world = multiply(parent, localMatrix(node));
    if (node.name) found.set(node.name, { node, world });
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of scene?.nodes ?? []) visit(root, IDENTITY);
  return found;
}

const det3 = m => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);

// One type and level -> builder-shaped geometry.
// parts: node part name -> PART id (the parked vehicles map their snow to the body).
function levelGeometry(glb, nodes, type, lod, { required = REQUIRED, parts = PART } = {}) {
  const out = { position: [], normal: [], color: [], part: [], pivot: [], surface: [] };
  const missing = required.filter(name => !nodes.has(`${type}.${lod}.${name}`));
  if (missing.length) throw new Error(`${type}.${lod}: missing ${missing.join(', ')}`);
  for (const [name, id] of Object.entries(parts)) {
    for (const key of [`${type}.${lod}.${name}`, `${type}.${lod}.${name}.mirror`]) {
      const entry = nodes.get(key);
      if (!entry || entry.node.mesh === undefined) continue;
      const { node, world } = entry, flip = det3(world) < 0;
      const pivot = isWheel(name) ? [world[12], world[13], world[14]] : [0, 0, 0];
      for (const prim of glb.json.meshes?.[node.mesh]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4) throw new Error(`${key}: not triangles`);
        const { POSITION, NORMAL, COLOR_0 } = prim.attributes ?? {};
        if (POSITION === undefined || NORMAL === undefined || COLOR_0 === undefined) throw new Error(`${key}: attributes`);
        const pos = readAccessor(glb, POSITION).data, nor = readAccessor(glb, NORMAL).data, col = readAccessor(glb, COLOR_0);
        if (col.size !== 4) throw new Error(`${key}: COLOR_0 rgba`);
        const count = pos.length / 3;
        const index = prim.indices !== undefined ? readAccessor(glb, prim.indices).data : Array.from({ length: count }, (_, i) => i);
        if (index.length % 3) throw new Error(`${key}: index count`);
        for (let t = 0; t < index.length; t += 3) {
          const tri = flip ? [index[t], index[t + 2], index[t + 1]] : [index[t], index[t + 1], index[t + 2]];
          for (const i of tri) {
            if (!(i >= 0 && i < count)) throw new Error(`${key}: index range`);
            const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
            for (let r = 0; r < 3; r++) out.position.push(world[r] * x + world[4 + r] * y + world[8 + r] * z + world[12 + r]);
            const wn = [0, 1, 2].map(r => world[r] * nor[i * 3] + world[4 + r] * nor[i * 3 + 1] + world[8 + r] * nor[i * 3 + 2]);
            const l = Math.hypot(...wn);
            if (!(l > 1e-8)) throw new Error(`${key}: degenerate normal`);
            out.normal.push(wn[0] / l, wn[1] / l, wn[2] / l);
            for (let c = 0; c < 3; c++) out.color.push(toLinear(Math.min(1, Math.max(0, col.data[i * 4 + c]))));
            const surface = Math.round(col.data[i * 4 + 3] * 255 / 17);
            if (!(surface >= 0 && surface < SURFACE_COUNT)) throw new Error(`${key}: surface ${surface}`);
            out.surface.push(surface);
            out.part.push(id);
            out.pivot.push(...pivot);
          }
        }
      }
    }
  }
  return pack(out);
}

// Plain arrays -> {interleaved, vertices, triangles, position, part, pivot, surface} (model.js layout).
export function pack(src) {
  const vertices = src.position.length / 3, interleaved = new Float32Array(vertices * VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    for (let i = 0; i < vertices; i++) for (let k = 0; k < size; k++) interleaved[i * VERTEX_STRIDE + offset + k] = src[name][i * size + k];
  return {
    interleaved, vertices, triangles: vertices / 3, position: new Float32Array(src.position), normal: new Float32Array(src.normal),
    part: new Float32Array(src.part), pivot: new Float32Array(src.pivot), surface: new Float32Array(src.surface),
  };
}

// Throws unless the level is drawable for the type: budget, every part, finite, wheels on their
// hubs (dims.wheelbase / track / wheelRadius), on the ground, the body above the clearance.
export function validateVehicleGeometry(g, lod, dims) {
  const [lo, hi] = LOD_TRIANGLES[lod];
  if (!(g.triangles >= lo && g.triangles <= hi)) throw new Error(`${lod}: ${g.triangles} triangles outside ${lo}..${hi}`);
  if (!g.interleaved.every(Number.isFinite)) throw new Error(`${lod}: not finite`);
  const seen = new Set(g.part);
  for (const id of Object.values(PART)) if (!seen.has(id)) throw new Error(`${lod}: part ${id} empty`);
  let minY = Infinity;
  for (let i = 0; i < g.vertices; i++) {
    const id = g.part[i], y = g.position[i * 3 + 1];
    minY = Math.min(minY, y);
    if (id >= PART.wheelFL && id <= PART.wheelRR) {
      const px = g.pivot[i * 3], py = g.pivot[i * 3 + 1], pz = g.pivot[i * 3 + 2];
      const front = id <= PART.wheelFR, left = id === PART.wheelFL || id === PART.wheelRL;
      if (Math.abs(py - dims.wheelRadius) > 1e-3 || Math.abs(Math.abs(pz) - dims.wheelbase / 2) > 1e-3 || Math.abs(Math.abs(px) - dims.track / 2) > 1e-3
        || Math.sign(pz) !== (front ? 1 : -1) || Math.sign(px) !== (left ? 1 : -1)) throw new Error(`${lod}: wheel ${id} pivot`);
    } else if (y < dims.clearance - .005) throw new Error(`${lod}: body vertex at y ${y.toFixed(3)} below the clearance`);
  }
  if (Math.abs(minY) > .02) throw new Error(`${lod}: lowest point at y ${minY.toFixed(3)}`);
  return g;
}

// glb (ArrayBuffer or bytes) + vehicle types (types.js) -> { [type]: { near, mid, far } } for every
// type the file has; a type with a broken level is left out (it keeps its procedural model).
export function glbToVehicleGeometries(buffer, types, { lods = VEHICLE_LODS, onError = null } = {}) {
  const glb = parseGlb(buffer), nodes = namedNodes(glb.json), result = {};
  for (const type of types) {
    if (!nodes.has(type.name)) continue;
    try {
      result[type.name] = Object.fromEntries(lods.map(lod => [lod, validateVehicleGeometry(levelGeometry(glb, nodes, type.name, lod), lod, type.dims)]));
    } catch (error) {
      onError?.(error, type.name);
    }
  }
  return result;
}

// Browser: fetch (low priority, after the first frame) + convert (fetchImpl injectable for tests).
export async function fetchVehicleModels(url, types, options = {}, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, { priority: 'low' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return glbToVehicleGeometries(await response.arrayBuffer(), types, options);
}

// The two parked vehicles (tools/blender/vehicles.py --parked -> public/models/parked.glb): static,
// the wheels are part of the body, two levels: near (desktop within 40 m, the phone within 20 m)
// and far; "snow" is the winter cover, left out in summer.
export const PARKED_LODS = Object.freeze(['near', 'far']);
export const PARKED_TRIANGLES = Object.freeze({ near: [1200, 2500], far: [300, 900] });
const PARKED_REQUIRED = Object.freeze(['body', 'paint', 'glass', 'head']);
const PARKED_PARTS = Object.freeze({ body: PART.body, paint: PART.paint, glass: PART.glass, lamp: PART.lamp, head: PART.head });

// Throws unless the level is drawable: budget, finite, standing on y = 0, within the footprint.
export function validateParkedGeometry(g, lod, dims) {
  const [lo, hi] = PARKED_TRIANGLES[lod];
  if (!(g.triangles >= lo && g.triangles <= hi)) throw new Error(`${lod}: ${g.triangles} triangles outside ${lo}..${hi}`);
  if (!g.interleaved.every(Number.isFinite)) throw new Error(`${lod}: not finite`);
  let minY = Infinity;
  for (let i = 0; i < g.vertices; i++) {
    const [x, y, z] = [g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]];
    minY = Math.min(minY, y);
    // Mirrors stand out up to 20 cm past the passport width.
    if (Math.abs(x) > dims.width / 2 + .2 || Math.abs(z) > dims.length / 2 + .06 || y > dims.height + .15) throw new Error(`${lod}: vertex outside the body box`);
  }
  if (Math.abs(minY) > .02) throw new Error(`${lod}: lowest point at y ${minY.toFixed(3)}`);
  return g;
}

// glb + [{name, dims}] -> { [name]: { near, far } }; winter keeps the snow part.
export function glbToParkedGeometries(buffer, types, { winter = true, onError = null } = {}) {
  const glb = parseGlb(buffer), nodes = namedNodes(glb.json), result = {};
  const parts = winter ? { ...PARKED_PARTS, snow: PART.body } : PARKED_PARTS;
  for (const type of types) {
    if (!nodes.has(type.name)) continue;
    try {
      result[type.name] = Object.fromEntries(PARKED_LODS.map(lod => [lod, validateParkedGeometry(levelGeometry(glb, nodes, type.name, lod, { required: PARKED_REQUIRED, parts }), lod, type.dims)]));
    } catch (error) {
      onError?.(error, type.name);
    }
  }
  return result;
}
