// The street's trodden snow (winter): gates from the passports, strokes (trodden.js), one mesh
// (troddenMesh.js). Built once at start.
import { MAIN_STREET_WIDTH } from '../village/plan.js';
import { chainageRange } from '../village/street.js';
import { streetGates, troddenStrokes, project } from './trodden.js';
import { createTroddenMesh, gatesOnWays } from './troddenMesh.js';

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
  return { gates, strokes };
}

export function createStreetTrodden(street, walkway, { drawn, verge }) {
  const { strokes } = streetStrokes(street, walkway);
  return createTroddenMesh(strokes, (x, z) => Math.max(drawn(x, z), verge(x, z)));
}
