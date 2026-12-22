// The street's trodden snow (winter): gates from the passports, strokes (trodden.js), one mesh
// (troddenMesh.js). Built once at start.
import { MAIN_STREET_WIDTH } from '../village/plan.js';
import { chainageRange } from '../village/street.js';
import { streetGates, troddenStrokes, project, strokeMask } from './trodden.js';
import { createTroddenMesh, gatesOnWays } from './troddenMesh.js';
import { oldTrailPrints } from './prints.js';
import { createPrintMesh } from './printsMesh.js';

// Trodden patches where people stand, from the passport notes (street imagery): the bench in front
// of s-2501 (east/004 S), the shops s-2144 (east/022 S, east/024 S) and n-1361 (west/009 N). In
// front of the plot's street gate, else of the middle of its street fence. [id, length, width] m.
const PATCHES = [['tolstikhina-s-2501', 2.6, 1.8], ['tolstikhina-s-2144', 4, 2.4], ['tolstikhina-n-1361', 3.2, 2.2]];

function patchesOn(plots, gates, points) {
  const out = [];
  for (const [id, len, width] of PATCHES) {
    const g = gates.find(q => q.plot === id);
    if (g) { out.push({ x: g.x, z: g.z, nx: g.nx, nz: g.nz, len, width }); continue; }
    const plot = plots.find(p => p.id === id);
    let best = null;
    for (const f of plot?.fences ?? []) {
      if (['side', 'back', 'return', 'filler'].includes(f.role)) continue;
      const x = (f.a[0] + f.b[0]) / 2, z = (f.a[1] + f.b[1]) / 2, pr = project(points, x, z);
      if (pr.dist < 30 && (!best || pr.dist < best.pr.dist)) best = { x, z, pr };
    }
    if (!best) continue;
    const d = best.pr.dist || 1;
    out.push({ x: best.x, z: best.z, nx: (best.pr.point[0] - best.x) / d, nz: (best.pr.point[1] - best.z) / d, len, width });
  }
  return out;
}

// A stroke stops short of a parked vehicle (layout.js plot.cars: x, z, l, w, angle; drawn with yaw
// = -angle, +z forward) and goes on beyond it: the part whose edge comes within `margin` of the
// footprint is cut out, sampled every .2 m; pieces shorter than .6 m are dropped.
export function clearOfCars(strokes, cars, margin = .15) {
  if (!cars.length) return strokes;
  const boxes = cars.map(c => ({ x: c.x, z: c.z, fx: Math.sin(-c.angle), fz: Math.cos(-c.angle), hl: c.l / 2, hw: c.w / 2 }));
  const inside = (x, z, pad) => boxes.some(b => {
    const dx = x - b.x, dz = z - b.z;
    return Math.abs(dx * b.fx + dz * b.fz) < b.hl + pad && Math.abs(dx * b.fz - dz * b.fx) < b.hw + pad;
  });
  const out = [];
  for (const s of strokes) {
    const pad = s.width / 2 + margin, pts = s.points;
    if (!pts.some(p => boxes.some(b => Math.hypot(p[0] - b.x, p[1] - b.z) < b.hl + b.hw + pad + 2))) { out.push(s); continue; }
    const pieces = [];
    let run = [], len = 0;
    const close = () => { if (run.length >= 2 && len >= .6) pieces.push(run); run = []; len = 0; };
    for (let i = 0; i < pts.length; i++) {
      const [bx, bz] = pts[i], a = pts[i - 1];
      const n = a ? Math.max(1, Math.ceil(Math.hypot(bx - a[0], bz - a[1]) / .2)) : 1;
      for (let k = 1; k <= n; k++) {
        const t = k / n, x = a ? a[0] + (bx - a[0]) * t : bx, z = a ? a[1] + (bz - a[1]) * t : bz;
        if (inside(x, z, pad)) { close(); continue; }
        // keep the stroke's own points; a cut end is the last free sample
        const last = run[run.length - 1];
        if (k === n || !run.length || (n > 1 && inside(a[0] + (bx - a[0]) * (k + 1) / n, a[1] + (bz - a[1]) * (k + 1) / n, pad))) {
          if (last) len += Math.hypot(x - last[0], z - last[1]);
          run.push([x, z]);
        }
      }
    }
    close();
    if (pieces.length === 1 && pieces[0].length === pts.length) { out.push(s); continue; }
    pieces.forEach((points, k) => out.push({ ...s, points, seed: s.seed + k * 7919 }));
  }
  return out;
}

// Every main-street stroke, for the mesh and for the old prints along the paths (snow/prints.js).
export function streetStrokes(street, walkway) {
  const ways = street.lines.map(l => l.points ?? l); // the main street's lines (passports.js streetLines)
  const gates = gatesOnWays(street.main.plots, ways, streetGates);
  const strokes = [];
  ways.forEach((points, w) => {
    const range = chainageRange(points, walkway);
    const mine = gates.filter(g => g.way === w);
    // Front fence posts, in order along the street on each side.
    const posts = [];
    for (const side of [-1, 1]) {
      const row = [];
      for (const plot of street.main.plots) for (const f of plot.fences ?? []) {
        if (['side', 'back', 'return', 'filler'].includes(f.role)) continue;
        for (const q of [f.a, f.b]) { const pr = project(points, q[0], q[1]); if (pr.dist < 30 && Math.sign(pr.off) === side) row.push({ q, s: pr.s }); }
      }
      row.sort((a, b) => a.s - b.s).forEach(r => posts.push(r.q));
    }
    strokes.push(...troddenStrokes(mine, points, {
      roadHalf: MAIN_STREET_WIDTH / 2, posts, seed: 2611 + w * 97, patches: patchesOn(street.main.plots, mine, points),
      noPavement: s => !range || s < range[0] - 2 || s > range[1] + 2,
    }));
  });
  // The parked vehicles of the passports stand on them (gates of n-2343 and n-1944).
  return { gates, strokes: clearOfCars(strokes, street.main.plots.flatMap(p => p.cars ?? [])) };
}

// The trodden strokes' mesh, with the old prints along them (made before the visitor came, half
// filled: snow/prints.js oldTrailPrints) as a child: one more instanced draw, never updated.
// skip(x, z): no old print there (the verge pieces). mesh.userData.onTrodden(x, z): in a path's or a
// tyre track's trodden middle (life/index.js: live prints there are flat).
export function createStreetTrodden(street, walkway, { drawn, verge, quality = 'high', skip = null }) {
  const { strokes } = streetStrokes(street, walkway);
  const height = (x, z) => Math.max(drawn(x, z), verge(x, z));
  const mesh = createTroddenMesh(strokes, height);
  const ring = oldTrailPrints(strokes, { height, skip, max: quality === 'low' ? 3000 : 12000 });
  mesh.userData.onTrodden = strokeMask(strokes);
  if (ring.count) {
    const old = createPrintMesh(ring, { name: 'old prints (trails before the visitor)', fade: [45, 65] });
    old.sync();
    old.mesh.renderOrder = -1.15;
    mesh.add(old.mesh);
  }
  return mesh;
}
