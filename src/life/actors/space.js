// Spatial helpers of the life actors. Pure, no three.js.
// - createPointHash: a uniform grid (cell ~8 m) of moving points, rebuilt every step; neighbour
//   queries for actors (separation, chats) and point blockers for the player.
// - createRectIndex: houses (rotated rects of buildings.js) in a static grid, so a point test costs
//   a few rects instead of all of them.
// - createRoadIndex: the drawn roads of the lane graph in a static grid; depth(x, z) > 0 inside a
//   road (metres from its edge), < 0 outside.
import { inRect } from '../../village/plan.js';

const key = (gx, gz) => (gx + 32768) * 65536 + (gz + 32768);

export function createPointHash(cell = 8) {
  const grid = new Map(), used = [];
  return {
    cell,
    clear() { for (const list of used) list.length = 0; used.length = 0; },
    insert(item) {
      const k = key(Math.floor(item.x / cell), Math.floor(item.z / cell));
      let list = grid.get(k);
      if (!list) grid.set(k, list = []);
      if (!list.length) used.push(list);
      list.push(item);
    },
    // Items whose centre lies within r of (x, z), pushed into out (cleared first).
    query(x, z, r, out = []) {
      out.length = 0;
      const r2 = r * r;
      for (let gx = Math.floor((x - r) / cell); gx <= Math.floor((x + r) / cell); gx++)
        for (let gz = Math.floor((z - r) / cell); gz <= Math.floor((z + r) / cell); gz++) {
          const list = grid.get(key(gx, gz));
          if (!list) continue;
          for (const it of list) if ((it.x - x) ** 2 + (it.z - z) ** 2 <= r2) out.push(it);
        }
      return out;
    },
    // Is (x, z) inside the circle of any item (radius item.r + margin)?
    blocked(x, z, margin = 0, reach = 2) {
      for (let gx = Math.floor((x - reach) / cell); gx <= Math.floor((x + reach) / cell); gx++)
        for (let gz = Math.floor((z - reach) / cell); gz <= Math.floor((z + reach) / cell); gz++) {
          const list = grid.get(key(gx, gz));
          if (list) for (const it of list) if ((it.x - x) ** 2 + (it.z - z) ** 2 < (it.r + margin) ** 2) return true;
        }
      return false;
    },
  };
}

export function createRectIndex(rects, cell = 12, maxMargin = 1) {
  const grid = new Map();
  for (const r of rects) {
    const reach = Math.hypot(r.w, r.d) / 2 + maxMargin;
    for (let gx = Math.floor((r.x - reach) / cell); gx <= Math.floor((r.x + reach) / cell); gx++)
      for (let gz = Math.floor((r.z - reach) / cell); gz <= Math.floor((r.z + reach) / cell); gz++) {
        const k = key(gx, gz);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(r);
      }
  }
  return {
    blocked(x, z, margin = 0) {
      const list = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)));
      if (list) for (const r of list) if (inRect(x, z, r, margin)) return true;
      return false;
    },
  };
}

// Distance from p to segment ab, squared, and the segment parameter.
function segDist2(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
  return (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
}

export function createRoadIndex(graph, cell = 8) {
  const grid = new Map();
  for (const e of graph?.edges ?? []) {
    const hw = e.width / 2, reach = hw + 6;
    for (let i = 0; i + 1 < e.pts.length; i++) {
      const [ax, az] = e.pts[i], [bx, bz] = e.pts[i + 1], seg = { ax, az, bx, bz, hw };
      for (let gx = Math.floor((Math.min(ax, bx) - reach) / cell); gx <= Math.floor((Math.max(ax, bx) + reach) / cell); gx++)
        for (let gz = Math.floor((Math.min(az, bz) - reach) / cell); gz <= Math.floor((Math.max(az, bz) + reach) / cell); gz++) {
          const k = key(gx, gz);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(seg);
        }
    }
  }
  return {
    // Metres inside the nearest road edge (> 0 on a road); -6 or less when no road is near.
    depth(x, z) {
      const list = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)));
      let best = -6;
      if (list) for (const s of list) best = Math.max(best, s.hw - Math.sqrt(segDist2(x, z, s.ax, s.az, s.bx, s.bz)));
      return best;
    },
  };
}
