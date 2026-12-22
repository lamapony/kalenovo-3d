// Where the forest map's stands may grow near the village. Pure, no three.js.
//
// Inside the village the tree map marks gardens, not woods: planted as stands they put 14..22 m
// pines behind the houses where the street imagery shows open sky. Village = within `reach` m of
// any building or plot. A patch of tree cells that is at least `woodCells` cells (1.5 ha of 10 m
// cells) in one piece and lies more than `woodGap` m from every building is a real wood and stays.

export const VILLAGE = { reach: 90, woodGap: 40, woodCells: 150 };

// Distance from (x, z) to a rect {x, z, w, d, angle} (0 inside), like plan.js inRect.
export function rectDistance(x, z, r) {
  const c = Math.cos(r.angle || 0), s = Math.sin(r.angle || 0), dx = x - r.x, dz = z - r.z;
  const u = Math.max(0, Math.abs(dx * c + dz * s) - r.w / 2), v = Math.max(0, Math.abs(-dx * s + dz * c) - r.d / 2);
  return Math.hypot(u, v);
}

// layer: forest map layer {n, cell, half, cells}; buildings, plots: rects.
// -> { inVillage(x, z), inWood(x, z), keep(x, z) = !inVillage || inWood }
export function createVillageWoods(layer, buildings, plots = [], opts = {}) {
  const { reach, woodGap, woodCells } = { ...VILLAGE, ...opts };
  const rects = [...buildings, ...plots];
  // Exact village test: rects hashed into 50 m buckets they can reach within `reach`.
  const bucket = 50, hash = new Map();
  for (const r of rects) {
    const rad = Math.hypot(r.w, r.d) / 2 + reach;
    for (let i = Math.floor((r.x - rad) / bucket); i <= Math.floor((r.x + rad) / bucket); i++)
      for (let j = Math.floor((r.z - rad) / bucket); j <= Math.floor((r.z + rad) / bucket); j++) {
        const k = `${i},${j}`; if (!hash.has(k)) hash.set(k, []); hash.get(k).push(r);
      }
  }
  const inVillage = (x, z) => (hash.get(`${Math.floor(x / bucket)},${Math.floor(z / bucket)}`) || []).some(r => rectDistance(x, z, r) <= reach);

  // Real woods: tree cells wholly more than woodGap from every building, 4-connected, big enough.
  const { n, cell, half } = layer, N = n * n, slack = cell * Math.SQRT1_2;
  const near = new Uint8Array(N);
  for (const r of buildings) {
    const rad = Math.hypot(r.w, r.d) / 2 + woodGap + slack;
    const c0 = Math.max(0, Math.floor((r.x - rad + half) / cell)), c1 = Math.min(n - 1, Math.floor((r.x + rad + half) / cell));
    const r0 = Math.max(0, Math.floor((r.z - rad + half) / cell)), r1 = Math.min(n - 1, Math.floor((r.z + rad + half) / cell));
    for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
      const i = row * n + col;
      if (!near[i] && rectDistance(-half + (col + .5) * cell, -half + (row + .5) * cell, r) <= woodGap + slack) near[i] = 1;
    }
  }
  const wood = new Uint8Array(N), label = new Int32Array(N).fill(-1), stack = [];
  for (let s = 0; s < N; s++) {
    if (label[s] >= 0 || !layer.cells[s] || near[s]) continue;
    const members = [];
    label[s] = s; stack.push(s);
    while (stack.length) {
      const i = stack.pop(); members.push(i);
      const row = Math.floor(i / n), col = i - row * n;
      for (const [rr, cc] of [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]]) {
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const j = rr * n + cc;
        if (label[j] < 0 && layer.cells[j] && !near[j]) { label[j] = s; stack.push(j); }
      }
    }
    if (members.length >= woodCells) for (const i of members) wood[i] = 1;
  }
  const inWood = (x, z) => {
    const col = Math.floor((x + half) / cell), row = Math.floor((z + half) / cell);
    return col >= 0 && row >= 0 && col < n && row < n && wood[row * n + col] === 1;
  };
  return { inVillage, inWood, keep: (x, z) => !inVillage(x, z) || inWood(x, z) };
}
