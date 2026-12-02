import { segmentDistanceSq } from '../src/geo.js';
import { inRect, rectCorners } from '../src/village/plan.js';

export function colliderBounds(rects, fences, margin = 40) {
  const points = [];
  for (const rect of rects) points.push(...rectCorners(rect));
  for (const fence of fences) points.push(fence.a, fence.b);
  if (!points.length) throw new Error('Cannot derive bounds without colliders');
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of points) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  return [x0 - margin, z0 - margin, x1 + margin, z1 + margin];
}

export function makeGrid(bounds, cell = .25) {
  const [x0, z0, x1, z1] = bounds;
  if (!bounds.every(Number.isFinite) || !(x1 > x0 && z1 > z0 && cell > 0 && Number.isFinite(cell))) throw new Error('Invalid grid bounds or cell size');
  const width = Math.ceil((x1 - x0) / cell), height = Math.ceil((z1 - z0) / cell);
  if (width * height > 200_000_000) throw new Error(`Grid exceeds 200 million cells: ${width} x ${height}`);
  return { x0, z0, width, height, cell };
}

export function rasterize(grid, rects, fences, rectMargin, fenceRadius) {
  const { x0, z0, width, height, cell } = grid, blocked = new Uint8Array(width * height);
  function paint(xmin, zmin, xmax, zmax, test) {
    const xa = Math.max(0, Math.ceil((xmin - x0) / cell - .5)), xb = Math.min(width - 1, Math.floor((xmax - x0) / cell - .5));
    const za = Math.max(0, Math.ceil((zmin - z0) / cell - .5)), zb = Math.min(height - 1, Math.floor((zmax - z0) / cell - .5));
    for (let j = za; j <= zb; j++) for (let i = xa; i <= xb; i++) {
      const k = j * width + i;
      if (!blocked[k] && test(x0 + (i + .5) * cell, z0 + (j + .5) * cell)) blocked[k] = 1;
    }
  }
  for (const r of rects) {
    const c = Math.abs(Math.cos(r.angle)), s = Math.abs(Math.sin(r.angle));
    const a = (r.w / 2 + rectMargin) * c + (r.d / 2 + rectMargin) * s;
    const b = (r.w / 2 + rectMargin) * s + (r.d / 2 + rectMargin) * c;
    paint(r.x - a, r.z - b, r.x + a, r.z + b, (x, z) => inRect(x, z, r, rectMargin));
  }
  for (const f of fences) paint(Math.min(f.a[0], f.b[0]) - fenceRadius, Math.min(f.a[1], f.b[1]) - fenceRadius,
    Math.max(f.a[0], f.b[0]) + fenceRadius, Math.max(f.a[1], f.b[1]) + fenceRadius,
    (x, z) => segmentDistanceSq(x, z, f.a, f.b) < fenceRadius ** 2);
  return blocked;
}

const neighbors = [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]];
export function flood(grid, blocked, spawn) {
  const { width, height, x0, z0, cell } = grid;
  const sx = Math.floor((spawn.x - x0) / cell), sz = Math.floor((spawn.z - z0) / cell);
  if (sx < 0 || sx >= width || sz < 0 || sz >= height) throw new Error('Spawn is outside grid bounds');
  let start = sz * width + sx, moved = false;
  if (blocked[start]) {
    let best = Infinity; start = -1; moved = true;
    for (let k = 0; k < blocked.length; k++) if (!blocked[k]) {
      const dx = x0 + (k % width + .5) * cell - spawn.x, dz = z0 + (Math.floor(k / width) + .5) * cell - spawn.z;
      const d = dx * dx + dz * dz;
      if (d < best) { best = d; start = k; }
    }
    if (start < 0) throw new Error('Grid has no free spawn cell');
  }
  const mask = new Uint8Array(blocked.length), queue = new Int32Array(blocked.length);
  let head = 0, tail = 0; queue[tail++] = start; mask[start] = 1;
  while (head < tail) {
    const k = queue[head++], x = k % width, z = Math.floor(k / width);
    for (const [dx, dz] of neighbors) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
      const n = nz * width + nx;
      if (!blocked[n] && !mask[n]) { mask[n] = 1; queue[tail++] = n; }
    }
  }
  return { mask, count: tail, moved, start, x: x0 + (start % width + .5) * cell, z: z0 + (Math.floor(start / width) + .5) * cell };
}

export function diffMasks(dog, walker) {
  if (dog.length !== walker.length) throw new Error('Mask sizes differ');
  const diff = new Uint8Array(dog.length);
  for (let i = 0; i < diff.length; i++) diff[i] = dog[i] && !walker[i] ? 1 : 0;
  return diff;
}

export function cluster(grid, mask, meta) {
  const { width, height, cell, x0, z0 } = grid, seen = new Uint8Array(mask.length), queue = new Int32Array(mask.length), result = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let head = 0, tail = 0, sumX = 0, sumZ = 0, minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const k = queue[head++], i = k % width, j = Math.floor(k / width), x = x0 + (i + .5) * cell, z = z0 + (j + .5) * cell;
      sumX += x; sumZ += z; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      for (const [dx, dz] of neighbors) {
        const nx = i + dx, nz = j + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
        const n = nz * width + nx;
        if (mask[n] && !seen[n]) { seen[n] = 1; queue[tail++] = n; }
      }
    }
    const x = sumX / tail, z = sumZ / tail;
    result.push({ cells: tail, area: tail * cell ** 2, centroid: { x, z }, bbox: [minX - cell / 2, minZ - cell / 2, maxX + cell / 2, maxZ + cell / 2], ...(meta ? { lon: meta.centerLon + x / meta.metersPerDegLon, lat: meta.centerLat - z / meta.metersPerDegLat } : {}) });
  }
  return result.sort((a, b) => b.cells - a.cells);
}
