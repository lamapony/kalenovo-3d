// Pure heightmap helpers (no three.js import) so they run under node:test.
// Grid layout is documented in public/data/dem-info.json: Float32 little-endian (or the
// uint16 row-delta encoding below), row-major, row 0 = z=-half (north), col 0 = x=-half (west), metres above the
// EGM2008 geoid.

// One exaggeration for every terrain piece (near tile, far ring, sampler).
export const VERTICAL_EXAGGERATION = 1.25;

// encoding (dem-info.json `encoding`, the near grid): { type: 'uint16-row-delta', min, step }:
// uint16 little-endian, same layout, height = min + q * step; in each row the first q is
// stored as is and every next one as the difference to its west neighbour (mod 65536),
// which gzips to about 40 % of the Float32 file (tools/encode-heightmap.mjs).
// Without an encoding: Float32 little-endian (the far ring).
export const ROW_DELTA = 'uint16-row-delta';

export function parseHeightmap(buffer, gridSize, encoding = null) {
  if (!Number.isInteger(gridSize) || gridSize < 2) throw new Error(`Invalid heightmap grid size ${gridSize}.`);
  if (encoding) return decodeRowDelta(buffer, gridSize, encoding);
  const expected = gridSize * gridSize;
  if (!buffer || buffer.byteLength !== expected * 4) {
    throw new Error(`Invalid heightmap size: expected ${expected * 4} bytes for ${gridSize}x${gridSize}, got ${buffer?.byteLength}.`);
  }
  const view = new DataView(buffer);
  const elevations = new Float32Array(expected);
  for (let i = 0; i < expected; i++) {
    const value = view.getFloat32(i * 4, true);
    if (!Number.isFinite(value)) throw new Error(`Invalid heightmap sample at index ${i}.`);
    elevations[i] = value;
  }
  return elevations;
}

function decodeRowDelta(buffer, n, { type, min, step }) {
  if (type !== ROW_DELTA || !Number.isFinite(min) || !(step > 0)) throw new Error(`Invalid heightmap encoding ${type}.`);
  const expected = n * n;
  if (!buffer || buffer.byteLength !== expected * 2) {
    throw new Error(`Invalid heightmap size: expected ${expected * 2} bytes for ${n}x${n}, got ${buffer?.byteLength}.`);
  }
  const view = new DataView(buffer);
  const elevations = new Float32Array(expected);
  for (let z = 0, i = 0; z < n; z++) {
    let q = 0;
    for (let x = 0; x < n; x++, i++) {
      const d = view.getUint16(i * 2, true);
      q = x ? (q + d) & 0xffff : d;
      elevations[i] = min + q * step;
    }
  }
  return elevations;
}

// The inverse (tools/encode-heightmap.mjs, tests): Float32 heights -> { buffer, encoding }.
export function encodeRowDelta(heights, n) {
  if (heights.length !== n * n) throw new Error('Heightmap length does not match gridSize.');
  let min = Infinity, max = -Infinity;
  for (const h of heights) { if (!Number.isFinite(h)) throw new Error('Invalid heightmap sample.'); min = Math.min(min, h); max = Math.max(max, h); }
  const step = (max - min) / 65535 || 1;
  const view = new DataView(new ArrayBuffer(n * n * 2));
  for (let z = 0, i = 0; z < n; z++) {
    let previous = 0;
    for (let x = 0; x < n; x++, i++) {
      const q = Math.round((heights[i] - min) / step);
      view.setUint16(i * 2, x ? (q - previous) & 0xffff : q, true);
      previous = q;
    }
  }
  return { buffer: view.buffer, encoding: { type: ROW_DELTA, min, step } };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Returns (x, z) => scene height in metres relative to centerElev, scaled by
// the vertical exaggeration. Bilinear interpolation of the four surrounding
// samples; coordinates outside the grid clamp to its edge.
export function createGroundSampler({ gridSize: n, halfSizeM: half, centerElev, exaggeration = VERTICAL_EXAGGERATION }, elevations) {
  if (elevations.length !== n * n) throw new Error('Heightmap length does not match gridSize.');
  const scale = (n - 1) / (half * 2);
  return (x, z) => {
    const gx = clamp((x + half) * scale, 0, n - 1);
    const gz = clamp((z + half) * scale, 0, n - 1);
    const x0 = Math.min(Math.floor(gx), n - 2), z0 = Math.min(Math.floor(gz), n - 2);
    const tx = gx - x0, tz = gz - z0, i = z0 * n + x0;
    const north = elevations[i] * (1 - tx) + elevations[i + 1] * tx;
    const south = elevations[i + n] * (1 - tx) + elevations[i + n + 1] * tx;
    return (north * (1 - tz) + south * tz - centerElev) * exaggeration;
  };
}

// Height of the drawn near terrain mesh (terrain.js gridGeometry: each grid cell split into the
// triangles (x0 z0, x0 z1, x1 z0) and (x1 z0, x0 z1, x1 z1)), which differs from the bilinear
// sampler by a few centimetres inside a cell: for meshes that must meet the drawn ground exactly.
export function createMeshGroundSampler({ gridSize: n, halfSizeM: half, centerElev, exaggeration = VERTICAL_EXAGGERATION }, elevations) {
  const scale = (n - 1) / (half * 2);
  return (x, z) => {
    const gx = clamp((x + half) * scale, 0, n - 1), gz = clamp((z + half) * scale, 0, n - 1);
    const x0 = Math.min(Math.floor(gx), n - 2), z0 = Math.min(Math.floor(gz), n - 2);
    const tx = gx - x0, tz = gz - z0, i = z0 * n + x0;
    const e00 = elevations[i], e10 = elevations[i + 1], e01 = elevations[i + n], e11 = elevations[i + n + 1];
    const h = tx + tz <= 1 ? e00 + (e10 - e00) * tx + (e01 - e00) * tz : e11 + (e01 - e11) * (1 - tx) + (e10 - e11) * (1 - tz);
    return (h - centerElev) * exaggeration;
  };
}

// Lowest and highest ground under an oriented rectangle footprint, sampled on
// a grid no coarser than `spacing` metres (corners, edges and interior).
export function footprintRange(ground, rect, spacing = 1.5) {
  const c = Math.cos(rect.angle), s = Math.sin(rect.angle);
  const nu = Math.max(1, Math.ceil(rect.w / spacing)), nv = Math.max(1, Math.ceil(rect.d / spacing));
  let min = Infinity, max = -Infinity;
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = (i / nu - .5) * rect.w, v = (j / nv - .5) * rect.d;
    const h = ground(rect.x + u * c - v * s, rect.z + u * s + v * c);
    if (h < min) min = h;
    if (h > max) max = h;
  }
  return { min, max };
}
