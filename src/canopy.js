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
