// Canopy cover on a 10 m grid (RGBA, R = cover 0..255) over the near tile. main.js creates it
// before the terrain (whose material samples it) and createForest fills it from the trees it
// plants, before the first frame uploads the texture. From a balloon the aerial refs show closed
// dark pine canopy; the sparse impostors alone leave bright pasture between the crowns.
export function createCanopyGrid(meta) {
  const cell = 10, n = Math.ceil(2 * meta.halfSizeM / cell);
  return { data: new Uint8Array(n * n * 4), width: n, height: n, x0: -meta.halfSizeM, z0: -meta.halfSizeM, sizeX: n * cell, sizeZ: n * cell, cell };
}

// Pure: crown cover per cell from tree positions (crown area ~ scale^2), blurred 3 x 3.
export function fillCanopy(grid, trees) {
  const { width: n, cell, x0, z0 } = grid, sum = new Float32Array(n * n);
  for (const t of trees) {
    if (t.garden || t.spruce) continue;
    const gx = Math.floor((t.x - x0) / cell), gz = Math.floor((t.z - z0) / cell);
    if (gx < 0 || gz < 0 || gx >= n || gz >= n) continue;
    sum[gz * n + gx] += (t.grove ? .45 : 1) * t.scale * t.scale;
  }
  for (let gz = 0; gz < n; gz++) for (let gx = 0; gx < n; gx++) {
    let acc = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = Math.min(n - 1, Math.max(0, gx + dx)), z = Math.min(n - 1, Math.max(0, gz + dz));
      acc += sum[z * n + x] * (dx || dz ? (dx && dz ? .0625 : .125) : .25);
    }
    grid.data[(gz * n + gx) * 4] = Math.round(Math.min(1, acc * 1.4) * 255);
  }
  return grid;
}

// Pure: the real forest's stands into the grid (same 10 m cells as the map's near layer):
// R = cover (at least the stand's), G = leafless share, B = 255 where the stand's canopy surface
// stands (terrainMaterial.js). keep(x, z): false where the surface must not rise (roads, the
// village, the street, the start point, ...).
export function addStandCover(grid, layer, keep = () => true) {
  const { width: n, cell, x0, z0 } = grid;
  for (let gz = 0; gz < n; gz++) for (let gx = 0; gx < n; gx++) {
    const x = x0 + (gx + .5) * cell, z = z0 + (gz + .5) * cell;
    const col = Math.floor((x + layer.half) / layer.cell), row = Math.floor((z + layer.half) / layer.cell);
    if (col < 0 || row < 0 || col >= layer.n || row >= layer.n) continue;
    const v = layer.cells[row * layer.n + col];
    if (!v || !keep(x, z)) continue;
    const k = (gz * n + gx) * 4;
    grid.data[k] = 255; grid.data[k + 1] = Math.round((v - 1) / (layer.levels - 1) * 255); grid.data[k + 2] = 255;
  }
  return grid;
}

// Winter canopy surface of the near tile: it rises over EDGE_RAMP metres behind a stand's edge, not
// at it (A channel, 0 at the edge cell, 255 deep inside; terrainMaterial.js), and a stand smaller
// than `minArea` gets no surface at all (its trees are the edge trees, skyline.js pickEdgeTrees).
export const EDGE_RAMP = { start: 10, length: 40, minArea: 15000 }; // m², 1.5 ha

// Pure: after addStandCover. -> grid.edge = { dist, small }: dist (m) from each stand cell's centre
// to the nearest cell centre outside the stands (chamfer 10 / 14 m; the tile border is no edge),
// small = 1 on cells of a stand (4-connected) under minArea. Writes the A channel.
export function addStandRamp(grid, ramp = EDGE_RAMP) {
  const { width: n, cell } = grid, d = grid.data, size = n * n;
  const dist = new Float32Array(size), small = new Uint8Array(size);
  for (let i = 0; i < size; i++) dist[i] = d[i * 4 + 2] ? Infinity : 0;
  const diag = cell * Math.SQRT2;
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const i = z * n + x; if (!dist[i]) continue;
    let v = dist[i];
    if (x > 0) v = Math.min(v, dist[i - 1] + cell);
    if (z > 0) { v = Math.min(v, dist[i - n] + cell); if (x > 0) v = Math.min(v, dist[i - n - 1] + diag); if (x < n - 1) v = Math.min(v, dist[i - n + 1] + diag); }
    dist[i] = v;
  }
  for (let z = n - 1; z >= 0; z--) for (let x = n - 1; x >= 0; x--) {
    const i = z * n + x; if (!dist[i]) continue;
    let v = dist[i];
    if (x < n - 1) v = Math.min(v, dist[i + 1] + cell);
    if (z < n - 1) { v = Math.min(v, dist[i + n] + cell); if (x < n - 1) v = Math.min(v, dist[i + n + 1] + diag); if (x > 0) v = Math.min(v, dist[i + n - 1] + diag); }
    dist[i] = v;
  }
  // Stands under minArea: 4-connected components of stand cells.
  const seen = new Uint8Array(size), stack = [], minCells = ramp.minArea / (cell * cell);
  for (let s = 0; s < size; s++) {
    if (!d[s * 4 + 2] || seen[s]) continue;
    const comp = [s]; seen[s] = 1; stack.push(s);
    while (stack.length) {
      const k = stack.pop(), x = k % n, z = (k - x) / n;
      const visit = m => { if (!seen[m] && d[m * 4 + 2]) { seen[m] = 1; stack.push(m); comp.push(m); } };
      if (x > 0) visit(k - 1);
      if (x < n - 1) visit(k + 1);
      if (z > 0) visit(k - n);
      if (z < n - 1) visit(k + n);
    }
    if (comp.length < minCells) for (const k of comp) small[k] = 1;
  }
  for (let i = 0; i < size; i++) {
    if (!d[i * 4 + 2] || small[i]) { d[i * 4 + 3] = 0; continue; }
    const t = Math.min(1, Math.max(0, (dist[i] - ramp.start) / ramp.length));
    d[i * 4 + 3] = Math.round(t * t * (3 - 2 * t) * 255);
  }
  grid.edge = { dist, small };
  return grid;
}
