// Invisible seals for the dog's collision: every gap between colliders that the walker cannot
// pass (fence 0.35 m, house 0.45 m radius, plus a small tolerance) gets a segment, so the
// 0.28 m dog never reaches yards the walker cannot (narrow fence-to-wall or house-to-shed
// gaps). Nothing is drawn and the walker is unaffected. Pure.
import { rectCorners } from '../../village/plan.js';

export const SEAL = Object.freeze({ fence: .35, house: .45, dog: .28, tolerance: .05 });

function closest(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l)) : 0;
  const x = a[0] + t * dx, z = a[1] + t * dz;
  return { x, z, d: Math.hypot(px - x, pz - z) };
}
const edgesOf = r => { const c = rectCorners(r); return c.map((p, i) => ({ a: p, b: c[(i + 1) % 4] })); };

// rects: {x, z, w, d, angle}; fences: {a, b}. Returns seal segments {a, b, seal: true}.
export function sealGaps(rects = [], fences = [], { fence = SEAL.fence, house = SEAL.house, dog = SEAL.dog, tolerance = SEAL.tolerance, cell = 4 } = {}) {
  const items = [
    ...fences.map(f => ({ kind: 'fence', r: fence, segs: [f], points: [f.a, f.b] })),
    ...rects.map(r => { const segs = edgesOf(r); return { kind: 'house', r: house, segs, points: segs.map(s => s.a) }; }),
  ];
  const grid = new Map(), reach = fence + house + tolerance;
  items.forEach((it, i) => {
    const xs = it.segs.flatMap(s => [s.a[0], s.b[0]]), zs = it.segs.flatMap(s => [s.a[1], s.b[1]]);
    for (let gx = Math.floor((Math.min(...xs) - reach) / cell); gx <= Math.floor((Math.max(...xs) + reach) / cell); gx++)
      for (let gz = Math.floor((Math.min(...zs) - reach) / cell); gz <= Math.floor((Math.max(...zs) + reach) / cell); gz++) {
        const key = `${gx},${gz}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
  });
  const seals = [], done = new Set();
  items.forEach((it, i) => {
    for (const p of it.points) {
      const candidates = grid.get(`${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`) ?? [];
      for (const j of candidates) {
        if (j === i) continue;
        const other = items[j], walker = it.r + other.r;
        let best = null;
        for (const s of other.segs) { const c = closest(p[0], p[1], s.a, s.b); if (!best || c.d < best.d) best = c; }
        // Touching or already closed for the dog: nothing to seal; wide enough for the walker: leave open.
        if (!best || best.d < 2 * dog - 1e-6 || best.d >= walker + tolerance) continue;
        const key = `${p[0].toFixed(3)},${p[1].toFixed(3)}>${best.x.toFixed(3)},${best.z.toFixed(3)}`;
        if (done.has(key)) continue;
        done.add(key);
        seals.push({ a: [p[0], p[1]], b: [best.x, best.z], seal: true });
      }
    }
  });
  return seals;
}
