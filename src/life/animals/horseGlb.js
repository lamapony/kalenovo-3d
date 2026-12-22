// Village horse modelled in Blender (tools/blender/horse.py -> public/models/horse.glb): glb bytes ->
// the near and mid levels in the quadruped vertex layout (dog/model.js packGeometry). Pure, no
// three.js. One mesh per level (node named near / mid); attributes POSITION (int16), NORMAL (int8),
// COLOR_0 (rgba8: a = 1 a coat marker vertex with g the shade / 1.25, b the mask; on a hair card
// r .5 + .5 v, v 0 at its root .. 1 at its tip, and g (lock + across) / HAIR_LOCKS; a = 0 a real
// sRGB colour) and _RIG (part id, joint blend weight 0..255). Pivots are the procedural horse's
// (horse.js: the same joints for every level). The blend weight goes into the fraction of the part
// value (rigNode.js: part + 0.4 x (1 - weight) turns the vertex by weight x its own joint angle),
// so the skin bends over a band at shoulder, hip, neck, poll, knee and hock instead of folding.
// Throws on anything unusable so the caller keeps the procedural levels.
import { PART, PART_COUNT, packGeometry } from '../dog/model.js';
import { localMatrix, parseGlb, readAccessor } from '../dog/glb.js';
import { buildHorseGeometry, HORSE_DIMS } from './horse.js';
import { HAIR_LOCKS } from '../../cardTextures.js';

// Triangle limits per level (near: to 14 m on desktop; mid: to 40 m, and the phone's near, at most
// the procedural mid so the phone draws no more).
export const HORSE_GLB_LIMITS = Object.freeze({ near: 7000, mid: 1187 });
// Fraction of the part value per unit of (1 - weight); < .5 keeps floor(part + .5) the part id.
export const BLEND_SCALE = .4;

let pivotTable = null;
// Part id -> [pivot, pivot2] of the procedural horse (all its levels share them).
export function horsePivots() {
  if (pivotTable) return pivotTable;
  const g = buildHorseGeometry({ level: 'far' }), table = new Map();
  for (let i = 0; i < g.vertices; i++)
    if (!table.has(g.part[i])) table.set(g.part[i], [Array.from(g.pivot.slice(i * 3, i * 3 + 3)), Array.from(g.pivot2.slice(i * 3, i * 3 + 3))]);
  pivotTable = table;
  return table;
}

const toLinear = v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);

// One level's mesh node -> packed geometry.
function levelGeometry(glb, node) {
  const { json } = glb, pivots = horsePivots();
  const m = localMatrix(node), k = [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
  const position = [], normal = [], color = [], part = [], pivot = [], pivot2 = [];
  for (const prim of json.meshes[node.mesh]?.primitives ?? []) {
    if ((prim.mode ?? 4) !== 4) throw new Error(`${node.name}: not triangles`);
    const { POSITION, NORMAL, COLOR_0, _RIG } = prim.attributes ?? {};
    if ([POSITION, NORMAL, COLOR_0, _RIG].includes(undefined)) throw new Error(`${node.name}: attributes`);
    const pos = readAccessor(glb, POSITION).data, nor = readAccessor(glb, NORMAL).data, col = readAccessor(glb, COLOR_0), rig = readAccessor(glb, _RIG).data;
    if (col.size !== 4) throw new Error(`${node.name}: colour`);
    const count = pos.length / 3, index = prim.indices !== undefined ? readAccessor(glb, prim.indices).data : Array.from({ length: count }, (_, i) => i);
    if (index.length % 3) throw new Error(`${node.name}: index count`);
    for (const i of index) {
      if (!(i >= 0 && i < count)) throw new Error(`${node.name}: index range`);
      const id = rig[i * 2], w = rig[i * 2 + 1] / 255, joints = pivots.get(id);
      if (!joints) throw new Error(`${node.name}: part ${id}`);
      position.push(pos[i * 3] * k[0], pos[i * 3 + 1] * k[1], pos[i * 3 + 2] * k[2]);
      const n = [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]], l = Math.hypot(...n);
      if (!(l > 1e-6)) throw new Error(`${node.name}: degenerate normal`);
      normal.push(n[0] / l, n[1] / l, n[2] / l);
      const c = col.data.slice(i * 4, i * 4 + 4);
      // Hair cards: r .5 + .5 v (v 0 at the root .. 1 at the tip) -> red -(2 + v) (still a marker);
      // g (lock + across) / HAIR_LOCKS -> green lock + across (animals/mesh.js horseHair).
      if (c[3] > .5 && c[0] >= .25) color.push(-2 - Math.min(1, Math.max(0, (c[0] - .5) * 2)), c[1] * HAIR_LOCKS, c[2]);
      else if (c[3] > .5) color.push(-1, c[1] * 1.25, c[2]);
      else color.push(toLinear(c[0]), toLinear(c[1]), toLinear(c[2]));
      part.push(id + BLEND_SCALE * (1 - Math.max(0, Math.min(1, w))));
      pivot.push(...joints[0]); pivot2.push(...joints[1]);
    }
  }
  return packGeometry({ position, normal, color, part, pivot, pivot2 });
}

// glb (ArrayBuffer or bytes) -> { near, mid } packed geometries, validated.
export function glbToHorseLevels(buffer) {
  const glb = parseGlb(buffer), { json } = glb, out = {};
  for (const node of json.nodes ?? []) if (node.mesh !== undefined && node.name in HORSE_GLB_LIMITS) out[node.name] = levelGeometry(glb, node);
  for (const level of Object.keys(HORSE_GLB_LIMITS)) {
    if (!out[level]) throw new Error(`level ${level} missing`);
    validateHorseLevel(out[level], level);
  }
  return out;
}

// Throws unless the geometry is drawable as the horse at that level: budget, every part, finite,
// hooves on y = 0, withers at the horse's height.
export function validateHorseLevel(g, level) {
  const limit = HORSE_GLB_LIMITS[level];
  if (!(g.triangles > 300 && g.triangles <= limit)) throw new Error(`${level}: ${g.triangles} triangles (limit ${limit})`);
  const seen = new Set(Array.from(g.part, p => Math.floor(p + .5)));
  for (let id = 0; id < PART_COUNT; id++) if (!seen.has(id)) throw new Error(`${level}: part ${id} empty`);
  for (const key of ['position', 'normal', 'color', 'pivot', 'pivot2'])
    for (const v of g[key]) if (!Number.isFinite(v)) throw new Error(`${level}: ${key} not finite`);
  let minY = Infinity, maxBody = -Infinity;
  for (let i = 0; i < g.vertices; i++) {
    minY = Math.min(minY, g.position[i * 3 + 1]);
    if (Math.floor(g.part[i] + .5) === PART.body) maxBody = Math.max(maxBody, g.position[i * 3 + 1]);
  }
  if (Math.abs(minY) > .01) throw new Error(`${level}: hooves at y ${minY.toFixed(3)}`);
  if (Math.abs(maxBody - HORSE_DIMS.height) > .06) throw new Error(`${level}: withers ${maxBody.toFixed(3)}`);
  return g;
}

// Browser: fetch + convert (fetchImpl injectable for tests).
export async function fetchHorseModel(url, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, { priority: 'low' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return glbToHorseLevels(await response.arrayBuffer());
}
