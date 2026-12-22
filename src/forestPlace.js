// Where the trees of the real forest stand (pure, no three.js). The map (src/forestMap.js) says
// which 10 m cells (30 m beyond the walkable tile) hold trees and what share is leafless; here
// every cell is split into 5 m sub-cells with one tree each at a jittered place, most of them kept,
// so the crowns close like the air photos (a tree every 5 to 6 m). Every tree takes its random
// draws from a hash of its sub-cell, so a chunk gives the same trees whenever and in whatever
// order it is planted.
import { layerValue, leaflessShare } from './forestMap.js';

export const STAND = {
  sub: 5, // sub-cell, m: one tree candidate each
  keep: .84, // share of candidates planted: mean spacing about 5.5 m
  chunk: 100, // chunk side, m (built and drawn as a unit)
  reach: 2300, // trees are planted out to this half size (the far layer past the tile edge)
  evict: 300, // a chunk this far past the impostor reach is dropped and its geometry disposed
};
export const KIND = { pine: 0, birch: 1, larch: 2 };

// Integer hash of a sub-cell and a salt -> [0, 1).
export function hash01(i, j, salt) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Stand size by place: pines 14 to 22 m, taller in the large closed stands, a slow wave so
// neighbours are alike (old stands, young stands), plus each tree's own spread.
const standWave = (x, z) => Math.sin(x * .0041 + Math.sin(z * .0033) * 1.9) * .5 + Math.cos(z * .0052 - x * .0017) * .5;

// The map cell value at (x, z): the near layer inside the tile, the far one beyond.
export function cellAt(map, x, z) {
  const inNear = Math.abs(x) < map.near.half && Math.abs(z) < map.near.half;
  const layer = inNear ? map.near : map.far;
  return { layer, v: layerValue(layer, x, z) };
}

// An edge cell: a cell without trees within two cells (of its own layer), or (keep) a place
// nothing may stand one or two cells away along the axes (a road or a field through the wood).
export function edgeAt(map, x, z, keep = null) {
  const { layer } = cellAt(map, x, z), c = layer.cell;
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if ((dx || dz) && !layerValue(layer, x + dx * c, z + dz * c)) return true;
  if (keep) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (!keep(x + dx * c, z + dz * c)) return true;
  return false;
}

// Trees of one chunk (cx, cz in chunk units). keep(x, z): false where nothing may stand (roads,
// plots, buildings, the street, the start point, ...). ground(x, z): height.
// -> [{ x, y, z, h, kind, angle, lean, edge, seed }]: h = height in m, seed 0..1 for variants.
export function plantChunk(map, cx, cz, { keep = () => true, ground = () => 0 } = {}) {
  const { sub, chunk } = STAND, out = [], n = chunk / sub;
  const edges = new Map();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const si = cx * n + i, sj = cz * n + j;
    const x0 = si * sub, z0 = sj * sub;
    if (Math.abs(x0 + sub / 2) > STAND.reach || Math.abs(z0 + sub / 2) > STAND.reach) continue;
    if (hash01(si, sj, 1) > STAND.keep) continue;
    const x = x0 + (.15 + .7 * hash01(si, sj, 2)) * sub, z = z0 + (.15 + .7 * hash01(si, sj, 3)) * sub;
    const { layer, v } = cellAt(map, x, z);
    if (!v || !keep(x, z)) continue;
    const ck = `${Math.floor((x + layer.half) / layer.cell)},${Math.floor((z + layer.half) / layer.cell)},${layer.cell}`;
    let edge = edges.get(ck);
    if (edge === undefined) edges.set(ck, edge = edgeAt(map, x, z, keep));
    const share = leaflessShare(layer, v), r = hash01(si, sj, 4);
    // Leafless: birch at the forest edge and in the leafless bands, larch among the pines.
    const kind = r >= share ? KIND.pine : edge || share >= .7 ? KIND.birch : KIND.larch;
    const wave = standWave(x, z), own = hash01(si, sj, 5);
    const h = kind === KIND.pine ? 14 + 8 * Math.min(1, Math.max(0, .5 + wave * .35 + (own - .5) * .55)) * (edge ? .9 : 1)
      : kind === KIND.birch ? 10 + 6 * own : 12 + 7 * Math.min(1, Math.max(0, .5 + wave * .3 + (own - .5) * .6));
    out.push({ x, y: ground(x, z), z, h, kind, angle: hash01(si, sj, 6) * Math.PI * 2, lean: hash01(si, sj, 7), edge, seed: hash01(si, sj, 8) });
  }
  return out;
}

// Distances from (x, y, z) to a chunk's box (ground band y0..y1): nearest and farthest point.
// out: optional object written in place (no allocation).
export function chunkDistance(cx, cz, x, y, z, y0 = 0, y1 = 0, out = { near: 0, far: 0 }) {
  const s = STAND.chunk, ax = cx * s, az = cz * s;
  const nx = Math.max(ax - x, 0, x - ax - s), nz = Math.max(az - z, 0, z - az - s), ny = Math.max(y0 - y, 0, y - y1 - 22);
  const fx = Math.max(Math.abs(x - ax), Math.abs(x - ax - s)), fz = Math.max(Math.abs(z - az), Math.abs(z - az - s)), fy = Math.max(Math.abs(y - y0), Math.abs(y - y1 - 22));
  out.near = Math.sqrt(nx * nx + ny * ny + nz * nz); out.far = Math.sqrt(fx * fx + fy * fy + fz * fz);
  return out;
}

// A built chunk the camera has left behind: dropped (and rebuilt the same if it comes back).
export const chunkStale = (c, x, y, z) => chunkDistance(c.cx, c.cz, x, y, z, c.y0, c.y1).near > LEVELS.impostor[1] + STAND.evict;

// Levels of detail by distance from the camera to a tree, m. Each pair is the dither band where
// one level hands over to the next (src/forestStands.js): the full tree, the reduced tree, the
// impostor, then the canopy surface of the terrain (terrainMaterial.js, the same SURFACE band).
export const LEVELS = {
  full: [48, 62],
  reduced: [175, 200],
  impostor: [430, 500],
};
// The terrain's canopy surface rises over this band (it stands at full height before the last
// impostors dither out, so the hand-over has no hole).
export const SURFACE = [380, 450];

// Which levels a chunk at these distances needs (dither bands included).
// out: optional object written in place (no allocation).
export function chunkLevels({ near, far }, out = {}) {
  out.full = near < LEVELS.full[1];
  out.reduced = near < LEVELS.reduced[1] && far > LEVELS.full[0];
  out.impostor = near < LEVELS.impostor[1] && far > LEVELS.reduced[0];
  return out;
}
