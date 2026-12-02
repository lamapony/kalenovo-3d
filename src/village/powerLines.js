// Pure layout of the power line along улица Толстихина (no three.js). The street imagery shows
// wires in every frame: a pole line in the verge just in front of the fences on both sides,
// several wires along each, and service drops from the poles to the houses, some crossing
// the street. Poles stand on the road side of the fence line, never in a plot.
import { inRect } from './plan.js';
import { toLocal } from '../geo.js';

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
// gates: [{ x, z, w }] gate centres; no pole on the drive between a gate and the road.
// pins: pole positions measured in the street imagery (passport doc poleRefs): [x, z], or
// { at: [x, z], from: [x, z] | null, radius }: with `from`, only the pole within `radius` (4 m) of
// `from` moves to `at` (a pole the imagery shows is not there, moved out of the frame); without,
// the nearest pole on the same side within `radius` (25 m) moves onto `at`; with `add`, a new
// pole stands at `at` in its run (no pole is taken from a neighbouring frame). `sign` is passed on
// to the pole (a road sign the imagery shows beside it, e.g. 'crossing'), and so is `cage` (an open
// metal frame bracket on the pole, east/008 S).
export function powerLineLayout(lines, { fences = [], rects = [], houses = [], gates = [], pins = [], roadHalf = 4.75, spacing = 32, maxDrop = 34 } = {}) {
  const near = (x, z, r) => fences.filter(f => x > Math.min(f.a[0], f.b[0]) - r && x < Math.max(f.a[0], f.b[0]) + r && z > Math.min(f.a[1], f.b[1]) - r && z < Math.max(f.a[1], f.b[1]) + r);
  // Facades and front gardens: a pole may not stand between a house front (plus 3 m each side)
  // and the street centre, so it never covers a facade or a палисадник in a street view.
  const centreDist = (x, z) => {
    let best = Infinity;
    for (const line of lines) for (let i = 1; i < line.length; i++) best = Math.min(best, segDist(x, z, line[i - 1], line[i]));
    return best;
  };
  const fronts = houses.map(h => ({ h, c: Math.cos(h.angle), s: Math.sin(h.angle), reach: centreDist(h.x, h.z) }));
  const blocksFacade = (x, z) => fronts.some(({ h, c, s, reach }) => {
    const dx = x - h.x, dz = z - h.z;
    if (Math.abs(dx) > 60 || Math.abs(dz) > 60) return false;
    const u = dx * c + dz * s, v = -dx * s + dz * c;
    return Math.abs(u) < h.w / 2 + 3 && v > -h.d / 2 && v < reach;
  });
  const nearestPoint = (x, z) => {
    let best = { d: Infinity, p: null };
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)), px = a[0] + dx * t, pz = a[1] + dz * t;
      const d = Math.hypot(x - px, z - pz); if (d < best.d) best = { d, p: [px, pz] };
    }
    return best.p;
  };
  const drives = gates.map(g => ({ a: [g.x, g.z], b: nearestPoint(g.x, g.z), r: g.w / 2 + .8 })).filter(d => d.b);
  const onDrive = (x, z) => drives.some(d => Math.abs(d.a[0] - x) < 30 && Math.abs(d.a[1] - z) < 30 && segDist(x, z, d.a, d.b) < d.r);
  const poles = [];
  let run = 0;
  for (const line of lines) {
    // Chainage sampler: point, unit tangent and north normal at s.
    const cum = [0];
    for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const total = cum[cum.length - 1];
    const at = s => {
      let i = 1; while (i < line.length - 1 && cum[i] < s) i++;
      const a = line[i - 1], b = line[i], len = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / len;
      const tx = (b[0] - a[0]) / len, tz = (b[1] - a[1]) / len;
      let nx = -tz, nz = tx; if (nz > 0) { nx = -nx; nz = -nz; }
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx, tz, nx, nz };
    };
    for (const side of [1, -1]) {
      // Place poles one after another, about `spacing` apart (spans 24-44 m), sliding each along
      // the line until it is clear of houses, yard items, fences and facade fronts.
      let s = side > 0 ? spacing * .3 : spacing * .8, last = -Infinity;
      while (s < total) {
        let placed = null;
        for (const delta of [0, -2, 2, -4, 4, -6, 6, 8, 10, 12]) {
          const q = s + delta, span = q - last;
          if (q < 0 || q > total || (last > -Infinity && (span < 24 || span > 44))) continue;
          const p = at(q), nx = p.nx * side, nz = p.nz * side;
          const cand = near(p.x, p.z, 25);
          let hit = Infinity;
          for (const f of cand) hit = Math.min(hit, rayHit(p.x, p.z, nx, nz, f.a, f.b));
          const off = hit < 25 ? Math.max(roadHalf + 1, Math.min(12, hit - .8)) : roadHalf + 3.5;
          const x = p.x + nx * off, z = p.z + nz * off;
          if (rects.some(r => Math.abs(r.x - x) < 20 && Math.abs(r.z - z) < 20 && inRect(x, z, r, .5))) continue;
          if (cand.some(f => segDist(x, z, f.a, f.b) < .35) || blocksFacade(x, z) || onDrive(x, z)) continue;
          // restart: first pole after the line broke off (no span rule to the pole before it).
          placed = { x, z, yaw: Math.atan2(-p.tz, p.tx), side, run, s: q, restart: last === -Infinity }; break;
        }
        if (placed) { poles.push(placed); last = placed.s; s = last + spacing; } else {
          s += 14;
          if (s - last > 58) last = -Infinity; // no room: break the line and start a new section
        }
      }
      run++;
    }
  }
  // Poles seen in the street imagery (pins, local [x, z]): the nearest pole on the same side of
  // the street, within 25 m, moves onto the pin. Only that pole moves, so the rest of the chain
  // (and every other frame) keeps its poles.
  for (const pin of pins) {
    const [px, pz] = Array.isArray(pin) ? pin : pin.at, from = Array.isArray(pin) ? null : pin.from;
    const extra = Array.isArray(pin) ? {} : { ...(pin.sign ? { sign: pin.sign } : {}), ...(pin.cage ? { cage: true } : {}) };
    const radius = Array.isArray(pin) || !(pin.radius > 0) ? (from ? 4 : 25) : pin.radius;
    if (from) {
      let best = null;
      for (const p of poles) {
        if (p.pinned) continue;
        const d = Math.hypot(p.x - from[0], p.z - from[1]);
        if (d < radius && (!best || d < best.d)) best = { d, p };
      }
      if (best) Object.assign(best.p, { x: px, z: pz, pinned: true, ...extra });
      continue;
    }
    let near = null;
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const d = segDist(px, pz, line[i - 1], line[i]);
      if (!near || d < near.d) near = { d, a: line[i - 1], b: line[i] };
    }
    if (!near) continue;
    // North normal of the nearest segment (nz < 0, as in the chain above): side 1 is north.
    let nx = -(near.b[1] - near.a[1]), nz = near.b[0] - near.a[0];
    if (nz > 0) { nx = -nx; nz = -nz; }
    const side = Math.sign((px - near.a[0]) * nx + (pz - near.a[1]) * nz) || 1;
    if (!Array.isArray(pin) && pin.add) {
      // New pole between the two poles of its side it lengthens the line least.
      const yaw = Math.atan2(-(near.b[1] - near.a[1]), near.b[0] - near.a[0]);
      const pole = { x: px, z: pz, yaw, side, run: null, s: null, pinned: true, ...extra };
      let at = -1, cost = Infinity;
      for (let k = 0; k <= poles.length; k++) {
        const a = poles[k - 1], b = poles[k];
        const sa = a && a.side === side, sb = b && b.side === side;
        if (!sa && !sb) continue;
        if (sa && sb && a.run !== b.run) continue;
        const da = sa ? Math.hypot(a.x - px, a.z - pz) : 0, db = sb ? Math.hypot(b.x - px, b.z - pz) : 0;
        const c = sa && sb ? da + db - Math.hypot(a.x - b.x, a.z - b.z) : (sa ? da : db) * 2;
        if (c < cost) { cost = c; at = k; pole.run = (sa ? a : b).run; }
      }
      if (at >= 0) poles.splice(at, 0, pole);
      continue;
    }
    let best = null;
    for (const p of poles) {
      if (p.side !== side || p.pinned) continue;
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d < radius && (!best || d < best.d)) best = { d, p };
    }
    if (best) Object.assign(best.p, { x: px, z: pz, pinned: true, ...extra });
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

// Passport poleRefs as powerLineLayout pins: a plain measured pole stays [x, z]; entries with
// from / radiusM / add / sign / cage become { at, from, radius, add, sign, cage } (local metres).
export function polePins(refs, meta) {
  return (refs || []).map(p => p.from || p.radiusM || p.add || p.sign || p.cage
    ? { at: toLocal(p.lon, p.lat, meta), from: p.from ? toLocal(p.from[1], p.from[0], meta) : null, radius: p.radiusM, add: !!p.add, sign: p.sign, cage: !!p.cage }
    : toLocal(p.lon, p.lat, meta));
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
