// Side profile points of the Blender vehicles, read from the near model's vertices (not a picture),
// against the points measured off the reference photographs (metres, give or take 5 cm; leans in
// degrees). z is the distance from the front axle (+ ahead of it), y the height above the ground.
// Used by test/vehicleLikeness.test.js and by the measuring script of the likeness round.
import { SURFACE } from '../src/life/vehicles/glb.js';

function points(g) {
  const out = [];
  for (let i = 0; i < g.vertices; i++) {
    out.push({
      x: g.position[i * 3], y: g.position[i * 3 + 1], z: g.position[i * 3 + 2],
      nx: g.normal[i * 3], ny: g.normal[i * 3 + 1], nz: g.normal[i * 3 + 2], s: g.surface[i],
    });
  }
  return out;
}

const max = (list, key) => list.reduce((m, p) => Math.max(m, p[key]), -Infinity);
const min = (list, key) => list.reduce((m, p) => Math.min(m, p[key]), Infinity);
const mean = (list, key) => list.reduce((m, p) => m + p[key], 0) / list.length;

// Lean of a pane from the vertical in degrees: + when its top is further back (-z) than its foot.
function lean(list) {
  const my = mean(list, 'y'), mz = mean(list, 'z');
  let syy = 0, syz = 0;
  for (const p of list) { syy += (p.y - my) ** 2; syz += (p.y - my) * (p.z - mz); }
  return Math.atan(-syz / syy) * 180 / Math.PI;
}

const front = p => p.s === SURFACE.glass && p.nz > .4;
const rear = p => p.s === SURFACE.glass && p.nz < -.4;
const side = p => p.s === SURFACE.glass && Math.abs(p.nx) > .6;
const paint = p => p.s === SURFACE.paint;
// Foot of the windshield: the z of its lowest glass (front axle frame).
// The tail's plan outline at height y (paint and lamp vertices behind the rear axle, x >= 0).
const tailRow = (ps, y) => ps.filter(p => Math.abs(p.y - y) < .004 && p.z < -1.6 && p.x >= -1e-6 && p.s !== SURFACE.glass).sort((a, b) => a.x - b.x);
function outline(ps, y, x) {
  const row = tailRow(ps, y);
  for (let k = 0; k + 1 < row.length; k++) {
    const a = row[k], b = row[k + 1];
    if (a.x <= x && x <= b.x) return a.z + (b.z - a.z) * (x - a.x) / Math.max(b.x - a.x, 1e-9);
  }
  return row.length ? row[0].z : NaN;
}
// Circumradius of the outline at x hw - .002, hw - .026, hw - .07 (the corner from the side).
function cornerRadius(ps, y) {
  const hw = max(tailRow(ps, y), 'x'), P = [.002, .026, .07].map(d => [hw - d, outline(ps, y, hw - d)]);
  const [[ax, az], [bx, bz], [cx, cz]] = P, ab = Math.hypot(bx - ax, bz - az), bc = Math.hypot(cx - bx, cz - bz), ca = Math.hypot(ax - cx, az - cz);
  const area2 = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
  return ab * bc * ca / (2 * area2);
}
const glassFoot = (ps, zf) => { const f = ps.filter(front), y0 = min(f, 'y'); return mean(f.filter(p => p.y < y0 + .03), 'z') - zf; };
// Door shut lines: thin dark strips on the flank (x = half width), grouped by z.
function seams(ps, hw, y0, y1) {
  const zs = ps.filter(p => p.s === SURFACE.dark && p.x > hw - .01 && p.x < hw + .012 && Math.abs(p.nx) > .9 && p.y > y0 && p.y < y1).map(p => p.z).sort((a, b) => b - a);
  const groups = [];
  for (const z of zs) if (!groups.length || groups[groups.length - 1] - z > .03) groups.push(z);
  return groups;
}

// name -> [label, real, tolerance, measure(points, frontAxleZ)]
export const LIKENESS = {
  uaz: [
    ['front panel, z', .46, .05, (ps, zf) => max(ps.filter(p => paint(p) && Math.abs(p.x) < .45 && p.y > .75 && p.y < 1.0), 'z') - zf],
    ['bumper tip, z', .56, .05, (ps, zf) => max(ps.filter(p => p.s === SURFACE.dark && p.y < .62), 'z') - zf],
    ['top of the hood lip, y', 1.17, .05, (ps, zf) => max(ps.filter(p => paint(p) && Math.abs(p.x) < .5 && p.z > zf + .4), 'y')],
    ['hood at the windshield, y', 1.36, .05, (ps, zf) => { const w = glassFoot(ps, zf) + zf; return max(ps.filter(p => paint(p) && Math.abs(p.x) < .5 && p.z > w + .05 && p.z < w + .16), 'y'); }],
    ['windshield base, z', -.63, .05, glassFoot],
    ['windshield leans back, deg', 22, 4, ps => lean(ps.filter(front))],
    ['belt line of the doors, y', 1.30, .05, ps => max(ps.filter(p => paint(p) && Math.abs(p.x) > .875 && Math.abs(p.nx) > .7 && p.z > -.8 && p.z < .4), 'y')],
    ['windows, lower edge y', 1.40, .05, ps => min(ps.filter(side), 'y')],
    ['windows, upper edge y', 1.86, .05, ps => max(ps.filter(side), 'y')],
    ['end of the body behind the rear axle', .80, .05, (ps, zf) => -(min(ps.filter(paint), 'z') + zf)],
  ],
  bukhanka: [
    ['windshield, lower edge y', 1.38, .05, ps => min(ps.filter(front), 'y')],
    ['windshield, upper edge y', 1.86, .05, ps => max(ps.filter(front), 'y')],
    ['windshield leans back, deg', 27.5, 4, ps => lean(ps.filter(front))],
    ['windshield base at the corner, z', .73, .05, (ps, zf) => { const f = ps.filter(front), y0 = min(f, 'y'), low = f.filter(p => p.y < y0 + .05); const x = max(low, 'x'); return mean(low.filter(p => p.x > x - .12), 'z') - zf; }],
    ['foremost point of the nose, z', 1.0, .05, (ps, zf) => max(ps.filter(paint), 'z') - zf],
    ['foremost point of the nose, y', 1.0, .05, ps => { const p = ps.filter(paint), z = max(p, 'z'); return mean(p.filter(q => q.z > z - .01), 'y'); }],
    ['lamps from the middle', .61, .05, ps => mean(ps.filter(p => p.s === SURFACE.head && p.x > 0), 'x')],
    ['lamps, y', 1.0, .05, ps => mean(ps.filter(p => p.s === SURFACE.head), 'y')],
    ['side windows, lower edge y', 1.47, .05, ps => min(ps.filter(side), 'y')],
    ['side windows, upper edge y', 1.93, .05, ps => max(ps.filter(side), 'y')],
    ['cab door, front z', .75, .05, (ps, zf) => seams(ps, .975, .62, 2.0)[0] - zf],
    ['cab door, rear z', -.40, .05, (ps, zf) => seams(ps, .975, .62, 2.0)[1] - zf],
  ],
  // The parked UAZ-3303 flatbed (tolstikhina-n-1944), data sheet sizes (parked.glb, near).
  truck: [
    ['cab roof, y', 2.055, .05, ps => max(ps.filter(paint), 'y')],
    ['bed floor, y', 1.04, .05, ps => min(ps.filter(p => p.s === SURFACE.wood && p.ny > .9 && Math.abs(p.x) < .8), 'y')],
    ['old board tops, y', 2.1, .05, ps => max(ps.filter(p => p.s === SURFACE.oldwood && p.ny > .9 && [.42, -.36, -1.14, -1.92].every(z => Math.abs(p.z - z) > .08)), 'y')],
    ['upright tops above the cab roof', .1, .05, ps => max(ps.filter(p => p.s === SURFACE.oldwood), 'y') - max(ps.filter(paint), 'y')],
    ['wheelbase', 2.3, .05, ps => { const t = ps.filter(p => p.s === SURFACE.rubber && p.y < .2); return mean(t.filter(p => p.z > 0), 'z') - mean(t.filter(p => p.z < 0), 'z'); }],
    ['tyre radius', .39, .05, ps => max(ps.filter(p => p.s === SURFACE.rubber && p.y < 1 && Math.abs(p.x) > .55 && Math.abs(p.z - 1.15) < .5), 'y') / 2],
    ['length', 4.46, .05, ps => max(ps, 'z') - min(ps, 'z')],
  ],
  // The parked silver liftback (tolstikhina-n-2343), passport length 4.4, wheelbase 2.7.
  car: [
    ['roof top, y', 1.49, .05, ps => max(ps.filter(paint), 'y')],
    ['tail lip, y', 1.04, .05, ps => mean(ps.filter(p => p.s === SURFACE.dark && p.y > .95 && p.z < -1.8), 'y')],
    ['tail: the skin swells out below the plate field (middle, .5 m against .75 m)', .11, .02, ps => outline(ps, .75, 0) - outline(ps, .5, 0)],
    ['tail: in plan the middle lies behind the corners (x .645, at .75 m)', .14, .02, ps => outline(ps, .75, .645) - outline(ps, .75, 0)],
    ['tail: corner radius in plan (at .75 m)', .22, .04, ps => cornerRadius(ps, .75)],
    ['tail lip juts out behind the rear glass (model value, guard)', .27, .05, ps => min(ps.filter(p => p.s === SURFACE.glass && p.z < -1.3 && p.ny > .3), 'z') - min(ps.filter(p => p.s === SURFACE.dark && p.y > .95), 'z')],
    ['rear window lies back from the vertical, deg (model value, guard)', 71, 4, ps => -lean(ps.filter(p => p.s === SURFACE.glass && p.z < -.9 && p.ny > .3))],
    ['front overhang', .85, .05, (ps, zf) => max(ps, 'z') - zf],
    ['rear overhang (bumper)', .88, .05, (ps, zf) => -min(ps, 'z') - zf],
    ['bumper, lower edge y', .25, .05, ps => min(ps.filter(p => paint(p) && p.z < -2.1), 'y')],
  ],
  niva: [
    ['front panel, z', .55, .05, (ps, zf) => max(ps.filter(p => p.s === SURFACE.dark && Math.abs(p.x) < .4 && p.y > .62 && p.y < .85), 'z') - zf],
    ['belt line, y', 1.11, .05, ps => max(ps.filter(p => paint(p) && Math.abs(p.x) > .808 && Math.abs(p.nx) > .7 && p.z > -.2 && p.z < .5), 'y')],
    ['windows, lower edge y', 1.11, .05, ps => min(ps.filter(side), 'y')],
    ['windows, upper edge y', 1.50, .05, ps => max(ps.filter(side), 'y')],
    ['windshield leans back, deg', 43, 4, ps => lean(ps.filter(front))],
    ['tailgate leans forward, deg', 25, 4, ps => -lean(ps.filter(rear))],
    ['hood at the windshield, y', 1.15, .05, (ps, zf) => { const w = glassFoot(ps, zf) + zf; return max(ps.filter(p => paint(p) && Math.abs(p.x) < .4 && p.z > w + .03 && p.z < w + .12), 'y'); }],
    ['hood at the front edge, y', .96, .05, ps => { const z = max(ps.filter(p => paint(p) && Math.abs(p.x) < .4), 'z'); return max(ps.filter(p => paint(p) && Math.abs(p.x) < .4 && p.z > z - .06), 'y'); }],
  ],
};

// geometry (glb.js level) + type dims -> [{ label, real, tolerance, ours }]
export function measureLikeness(name, g, dims) {
  const ps = points(g), zf = dims.wheelbase / 2;
  return LIKENESS[name].map(([label, real, tolerance, fn]) => ({ label, real, tolerance, ours: fn(ps, zf) }));
}
