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
    sum[gz * n + gx] += (t.grove ? .45 : t.belt ? .6 : 1) * t.scale * t.scale;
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
