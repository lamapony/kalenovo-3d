// Pure layout of the power line along улица Толстихина (no three.js). The street imagery shows
// wires in every frame: a pole line in the verge just in front of the fences on both sides,
// several wires along each, and service drops from the poles to the houses, some crossing
// the street. Poles stand on the road side of the fence line, never in a plot.
import { inRect } from './plan.js';

// Distance along the ray (px, pz) + t (nx, nz) to segment a-b, or Infinity.
function rayHit(px, pz, nx, nz, a, b) {
  const ex = b[0] - a[0], ez = b[1] - a[1], den = nx * ez - nz * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const wx = a[0] - px, wz = a[1] - pz;
  const t = (wx * ez - wz * ex) / den, u = (wx * nz - wz * nx) / den;
  return t > 0 && u >= 0 && u <= 1 ? t : Infinity;
}
function segDist(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

// lines: local polylines of the street; fences: [{ a, b }] street-side fence segments;
// rects: houses, outbuildings, yard items; houses: [{ x, z, w, d, angle }] passport houses.
// Returns poles [{ x, z, yaw, side: 1 north | -1 south, run }] and drops [{ pole, to: [x, z] }].
export function powerLineLayout(lines, { fences = [], rects = [], houses = [], roadHalf = 4.75, spacing = 32, maxDrop = 34 } = {}) {
  const near = (x, z, r) => fences.filter(f => x > Math.min(f.a[0], f.b[0]) - r && x < Math.max(f.a[0], f.b[0]) + r && z > Math.min(f.a[1], f.b[1]) - r && z < Math.max(f.a[1], f.b[1]) + r);
  const poles = [];
  let run = 0;
  for (const line of lines) {
    for (const side of [1, -1]) {
      // Stagger the two sides by half a span.
      let carry = side > 0 ? spacing * .3 : spacing * .8;
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1], [bx, bz] = line[i], len = Math.hypot(bx - ax, bz - az);
        if (!len) continue;
        const tx = (bx - ax) / len, tz = (bz - az) / len;
        // Normal towards the north (z is south) for side 1.
        let nx = -tz, nz = tx; if (nz > 0) { nx = -nx; nz = -nz; }
        nx *= side; nz *= side;
        let d = carry;
        for (; d < len; d += spacing) {
          const px = ax + tx * d, pz = az + tz * d;
          const cand = near(px, pz, 25);
          let hit = Infinity;
          for (const f of cand) hit = Math.min(hit, rayHit(px, pz, nx, nz, f.a, f.b));
          const off = hit < 25 ? Math.max(roadHalf + 1, Math.min(12, hit - .8)) : roadHalf + 3.5;
          let placed = null;
          for (const shift of [0, 2, -2, 4, -4]) {
            const x = px + nx * off + tx * shift, z = pz + nz * off + tz * shift;
            if (rects.some(r => Math.abs(r.x - x) < 20 && Math.abs(r.z - z) < 20 && inRect(x, z, r, .5))) continue;
            if (cand.some(f => segDist(x, z, f.a, f.b) < .35)) continue;
            placed = [x, z]; break;
          }
          if (placed) poles.push({ x: placed[0], z: placed[1], yaw: Math.atan2(-tz, tx), side, run });
        }
        carry = d - len;
      }
      run++;
    }
  }
  // Service drops: each house from the nearest pole, to the street-side corner of its facade.
  const drops = [];
  for (const h of houses) {
    const c = Math.cos(h.angle), s = Math.sin(h.angle);
    let best = null;
    for (const [u, v] of [[-.42, .5], [.42, .5]]) {
      const x = h.x + u * h.w * c - v * h.d * s, z = h.z + u * h.w * s + v * h.d * c;
      poles.forEach((p, k) => { const dd = Math.hypot(p.x - x, p.z - z); if (dd < maxDrop && (!best || dd < best.d)) best = { d: dd, pole: k, to: [x, z] }; });
    }
    if (best) drops.push({ pole: best.pole, to: best.to });
  }
  return { poles, drops };
}

// Sagging wire between a and b (3D points [x, y, z]) as line-segment pairs (flat array).
export function catenary(a, b, sag, segs = 12) {
  const out = [];
  let prev = a;
  for (let k = 1; k <= segs; k++) {
    const t = k / segs, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    out.push(...prev, ...p);
    prev = p;
  }
  return out;
}
