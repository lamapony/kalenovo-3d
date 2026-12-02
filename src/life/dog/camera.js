// Third-person orbit camera math and 2D camera collision against fences and house rects. Pure.
import { inRect } from '../../village/plan.js';

export const ORBIT = Object.freeze({
  distance: 2.6, minDistance: 1.5, maxDistance: 5, targetAboveBack: .55,
  pitch: -.115, minPitch: -1.15, maxPitch: .35,
  follow: .12, groundClearance: .3, pullIn: .7, eyeBelow: .6, fenceMargin: .16, rectMargin: .22,
});

// Orbit target height above the dog's back: lower when zoomed in so the paws stay in view.
export function targetAboveBack(distance) {
  return Math.max(.12, Math.min(.85, ORBIT.targetAboveBack * (distance - 1.2) / (ORBIT.distance - 1.2)));
}

// Camera position relative to the orbit target for yaw/pitch (walker convention, YXZ euler).
export function orbitOffset(yaw, pitch, distance) {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c * distance, -Math.sin(pitch) * distance, Math.cos(yaw) * c * distance];
}

function segDistSq(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)) : 0;
  return (x - a[0] - t * dx) ** 2 + (z - a[1] - t * dz) ** 2;
}
const side = (x, z, a, b) => Math.sign((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]));

// Grid of fence segments ({a, b}) and house rects ({x, z, w, d, angle}) for short rays.
export function createRayIndex(rects = [], fences = [], cell = 8) {
  const grid = new Map(), add = (x0, z0, x1, z1, kind, item) => {
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++)
      for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
        const key = `${gx},${gz}`;
        if (!grid.has(key)) grid.set(key, { rects: [], fences: [] });
        grid.get(key)[kind].push(item);
      }
  };
  for (const f of fences) add(Math.min(f.a[0], f.b[0]), Math.min(f.a[1], f.b[1]), Math.max(f.a[0], f.b[0]), Math.max(f.a[1], f.b[1]), 'fences', f);
  for (const r of rects) { const h = Math.hypot(r.w, r.d) / 2; add(r.x - h, r.z - h, r.x + h, r.z + h, 'rects', r); }
  return {
    near(x0, z0, x1, z1, pad) {
      const rs = new Set(), fs = new Set();
      for (let gx = Math.floor((Math.min(x0, x1) - pad) / cell); gx <= Math.floor((Math.max(x0, x1) + pad) / cell); gx++)
        for (let gz = Math.floor((Math.min(z0, z1) - pad) / cell); gz <= Math.floor((Math.max(z0, z1) + pad) / cell); gz++) {
          const c = grid.get(`${gx},${gz}`);
          if (c) { c.rects.forEach(r => rs.add(r)); c.fences.forEach(f => fs.add(f)); }
        }
      return { rects: [...rs], fences: [...fs] };
    },
  };
}

// Free length along the 2D ray from (ax, az) to (bx, bz): the distance from the start to the
// last point that keeps fenceMargin from every fence and rectMargin from every house.
// Obstacles the start already touches only count once the ray crosses them (a dog pressed
// against a fence still gets its orbit camera on its own side).
export function castCameraRay(index, ax, az, bx, bz, { fenceMargin = ORBIT.fenceMargin, rectMargin = ORBIT.rectMargin, step = .05 } = {}) {
  const length = Math.hypot(bx - ax, bz - az);
  if (!length) return 0;
  const { rects, fences } = index.near(ax, az, bx, bz, Math.max(fenceMargin, rectMargin));
  const fm2 = fenceMargin * fenceMargin;
  const fenceState = fences.map(f => ({ f, inside: segDistSq(ax, az, f.a, f.b) < fm2, side: side(ax, az, f.a, f.b) }));
  const liveRects = rects.filter(r => !inRect(ax, az, r, rectMargin));
  const n = Math.ceil(length / step);
  for (let i = 1; i <= n; i++) {
    const t = Math.min(1, i / n), x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    for (const s of fenceState) {
      const d2 = segDistSq(x, z, s.f.a, s.f.b);
      let hit = !s.inside && d2 < fm2;
      if (s.inside) {
        if (d2 >= fm2) s.inside = false;
        else { const now = side(x, z, s.f.a, s.f.b); hit = now !== 0 && now !== s.side; }
      }
      if (hit) return Math.max(0, (i - 1) / n * length);
    }
    for (const r of liveRects) if (inRect(x, z, r, rectMargin)) return Math.max(0, (i - 1) / n * length);
  }
  return length;
}

// Orbit distance from the wanted one and the free ray length; eye = dog-eye first person.
export function resolveDistance(wanted, free, { pullIn = ORBIT.pullIn, eyeBelow = ORBIT.eyeBelow } = {}) {
  if (free >= wanted) return { distance: wanted, eye: false };
  if (free < eyeBelow) return { distance: 0, eye: true };
  return { distance: Math.max(Math.min(pullIn, wanted), free), eye: false };
}
