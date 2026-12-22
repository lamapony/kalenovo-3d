// The real forest map (public/data/forest-map.bin, made by tools/make_forest_map.py from ESA
// WorldCover 2021 tree cover and Copernicus Sentinel-2 late-autumn scenes): where trees stand and
// what share of them is leafless in winter (birch, larch), on a near layer of 10 m cells over the
// walkable tile and a far layer of 30 m cells out to 7.5 km. Pure, no three.js.

const MAGIC = 'KFOR';

// Gzip (1f 8b) is undone with the platform's DecompressionStream; a server that already
// decoded it (Content-Encoding) hands over the plain bytes, which are read as they are.
export async function inflateForestMap(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// bytes (inflated) -> { near, far }: each { n, cell, half, levels, cells: Uint8Array n * n },
// row 0 north (z = -half + (row + .5) * cell), 0 = no trees, 1..levels = trees.
export function parseForestMap(bytes) {
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== MAGIC) throw new Error('forest-map.bin: not a forest map');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(4), count = view.getUint8(5);
  if (version !== 1 || count < 2) throw new Error(`forest-map.bin: version ${version}, ${count} layers`);
  const heads = [];
  let o = 6;
  for (let i = 0; i < count; i++, o += 7) heads.push({ n: view.getUint16(o, true), cell: view.getUint16(o + 2, true), half: view.getUint16(o + 4, true), levels: view.getUint8(o + 6) });
  const layers = heads.map(h => {
    const cells = bytes.subarray(o, o + h.n * h.n);
    if (cells.length !== h.n * h.n) throw new Error('forest-map.bin: truncated');
    o += h.n * h.n;
    return { ...h, cells };
  });
  return { near: layers[0], far: layers[1] };
}

// buffer -> the parsed map, or null (with one warning) when it is missing, corrupt or cannot be
// inflated: the game then opens without the real forest instead of not at all.
export async function readForestMap(buffer) {
  try {
    return parseForestMap(await inflateForestMap(buffer));
  } catch (error) {
    console.warn('forest-map.bin could not be read, no forest stands:', error?.message ?? error);
    return null;
  }
}

// Cell value of a layer at (x, z), 0 outside it.
export function layerValue(layer, x, z) {
  const col = Math.floor((x + layer.half) / layer.cell), row = Math.floor((z + layer.half) / layer.cell);
  return col < 0 || row < 0 || col >= layer.n || row >= layer.n ? 0 : layer.cells[row * layer.n + col];
}

// Leafless share of a cell value (0 for no trees).
export const leaflessShare = (layer, v) => (v ? (v - 1) / (layer.levels - 1) : 0);

// The map at (x, z): the near layer inside its square, the far layer beyond.
// -> { trees: bool, leafless: 0..1 }
export function forestAt(map, x, z) {
  const inNear = Math.abs(x) < map.near.half && Math.abs(z) < map.near.half;
  const layer = inNear ? map.near : map.far, v = layerValue(layer, x, z);
  return { trees: v > 0, leafless: leaflessShare(layer, v) };
}

// RGBA texture data of a layer, north row first like the map: R = trees (255 / 0, keep(x, z) may
// clear a cell, e.g. under the village), G = leafless share. For the terrain material.
export function coverTexture(layer, keep = () => true) {
  const { n, cell, half } = layer, data = new Uint8Array(n * n * 4);
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
    const v = layer.cells[row * n + col];
    if (!v || !keep(-half + (col + .5) * cell, -half + (row + .5) * cell)) continue;
    const k = (row * n + col) * 4;
    data[k] = 255; data[k + 1] = Math.round(leaflessShare(layer, v) * 255); data[k + 3] = 255;
  }
  return { data, width: n, height: n, x0: -half, z0: -half, sizeX: n * cell, sizeZ: n * cell, cell };
}
