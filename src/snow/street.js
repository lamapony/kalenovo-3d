// The street's trodden snow (winter): gates from the passports, strokes (trodden.js), one mesh
// (troddenMesh.js). Built once at start.
import { MAIN_STREET_WIDTH } from '../village/plan.js';
import { chainageRange } from '../village/street.js';
import { streetGates, troddenStrokes, project } from './trodden.js';
import { createTroddenMesh, gatesOnWays } from './troddenMesh.js';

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
      roadHalf: MAIN_STREET_WIDTH / 2, posts, seed: 2611 + w * 97,
      noPavement: s => !range || s < range[0] - 2 || s > range[1] + 2,
    }));
  });
  return { gates, strokes };
}

export function createStreetTrodden(street, walkway, { drawn, verge }) {
  const { strokes } = streetStrokes(street, walkway);
  return createTroddenMesh(strokes, (x, z) => Math.max(drawn(x, z), verge(x, z)));
}
