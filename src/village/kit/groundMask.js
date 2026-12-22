// Pure ground mask for the main street (no three.js): where the ground is trodden dirt (R),
// gravel (G), tilled soil (B) and concrete paving tiles (A), as feathered world rectangles rasterised into an
// RGBA8 grid that the terrain shader samples. Driven by the passport layout: yards beside the
// houses, driveways from each gate to the road, paths
// from wickets, beds, and the trampled ground around sheds, banyas and woodpiles.
import { nearestOnLines } from '../passports.js';
import { MAIN_STREET_WIDTH } from '../plan.js';
import { randomGenerator } from '../../geo.js';
import { sideLaneRect } from './layout.js';

export const MASK_RES = .7; // metres per texel (coarser if the street would not fit maxSize)
const CH = { dirt: 0, gravel: 1, soil: 2, paving: 3 };

function worldRect(frame, x0, x1, z0, z1) {
  const [x, z] = frame.world((x0 + x1) / 2, (z0 + z1) / 2);
  return { x, z, w: Math.abs(x1 - x0), d: Math.abs(z1 - z0), angle: frame.angle };
}
const shape = (rect, ch, v, f) => ({ ...rect, ch: CH[ch], v, f });

// Rect from point a to point b (world), width w: a strip along the segment.
function strip(a, b, w) {
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || .01;
  return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, w: len, d: w, angle: Math.atan2(dz, dx) };
}

// Paved drives (passport fence.drive 'paving') as oriented slabs: centre, length along the drive
// (u, from 3.5 m inside the gate out to the kerb), width across (v), angle of +u in the xz plane
// (atan2(dz, dx), as the mask rects), and whether a kerb crosses the outer end. The slab mesh
// (yardBuild buildPavedDrives) lays crisp rectangular pavers with kerbs there (Street View
// east/015: a rectangular paved apron from the red gate of Толстихина 45 to a kerb).
export function pavedDrives(plots, lines, { roadHalf = MAIN_STREET_WIDTH / 2 } = {}) {
  const out = [];
  for (const plot of plots) {
    if (plot.filler || !plot.frame || plot.passport?.fence?.drive !== 'paving') continue;
    for (const f of plot.fences) {
      if (f.role === 'side' || f.role === 'back' || f.role === 'return') continue;
      const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
      const mid = [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2];
      let nx = -dz / len, nz = dx / len;
      const toRoad = nearestOnLines(mid[0], mid[1], lines);
      if (toRoad.point && (toRoad.point[0] - mid[0]) * nx + (toRoad.point[1] - mid[1]) * nz < 0) { nx = -nx; nz = -nz; }
      for (const g of f.gates) {
        if (g.type === 'wicket') continue;
        const gx = f.a[0] + dx * g.t / len, gz = f.a[1] + dz * g.t / len;
        const near = nearestOnLines(gx, gz, lines);
        const dist = near.point ? Math.max(1, near.distance - roadHalf + .5) : 4;
        const kerb = plot.plan?.kind === 'palisade' && plot.garden > 0 ? Math.min(dist, plot.garden + .3) : dist;
        const inner = 3.5, length = inner + kerb, c = (kerb - inner) / 2;
        out.push({ x: gx + nx * c, z: gz + nz * c, length, width: g.width + .6, angle: Math.atan2(nz, nx), gate: [gx, gz], inner, kerb, kerbEnd: kerb < dist - .5 });
      }
    }
  }
  return out;
}

export function groundShapes(plots, lines, { roadHalf = MAIN_STREET_WIDTH / 2, pavingMesh = false, vergePatches = false } = {}) {
  const out = [];
  for (const plot of plots) {
    if (plot.filler || !plot.frame) continue;
    const F = plot.frame, h = plot.passport?.house;
    // Open side lane (passport sideLane): packed earth from the road edge back along the lane
    // (east/022 S: the side street beside the shop is bare wet earth with puddles).
    const lane = sideLaneRect(plot);
    if (lane) {
      const [mx, mz] = F.world((lane.x0 + lane.x1) / 2, lane.zLine);
      const near = nearestOnLines(mx, mz, lines);
      const reach = near.point ? Math.max(0, near.distance - roadHalf + 1) : 3;
      out.push(shape(worldRect(F, lane.x0, lane.x1, lane.zBack, lane.zLine + reach), 'dirt', .95, 2));
    }
    if (h) {
      const w = h.widthM, d = h.depthM, ys = plot.yardSide ?? 1;
      const edge = ys > 0 ? plot.s1 : plot.s0;
      // Dvor: the gate side of the house and the whole width behind it down to the barn row are
      // packed earth (aerials air-initial / air-steep-dir314, Street View east/015 through the
      // gate); the vegetable beds and grass stay only at the back of the 20 m plot.
      const back = Math.max(plot.zBack ?? -Infinity, -d / 2 - 10);
      out.push(shape(worldRect(F, ys * (w / 2 + .2), edge, plot.zFacade, back), 'dirt', .9, 1.8));
      out.push(shape(worldRect(F, plot.s0 + .3, plot.s1 - .3, back + 1, -d / 2 + .2), 'dirt', .7, 1.6));
    }
    for (const f of plot.fences) {
      if (f.role === 'side' || f.role === 'back' || f.role === 'return') continue;
      const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
      const mid = [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2];
      let nx = -dz / len, nz = dx / len;
      const toRoad = nearestOnLines(mid[0], mid[1], lines);
      if (toRoad.point && (toRoad.point[0] - mid[0]) * nx + (toRoad.point[1] - mid[1]) * nz < 0) { nx = -nx; nz = -nz; }
      // Outside the street fences the verge stays grass (the street imagery shows continuous
      // sward from the track to the boards); bare ground only at the gates and wickets below.
      // Unless the passport records a trodden mud apron in front of the fence (fence.apronM).
      const apron = plot.passport?.fence?.apronM;
      if (apron && toRoad.point) {
        const reach = Math.max(1, Math.min(apron, toRoad.distance - roadHalf + .5)), o = .45 + reach / 2;
        const ux = dx / len * .8, uz = dz / len * .8;
        out.push(shape(strip([f.a[0] - ux + nx * o, f.a[1] - uz + nz * o], [f.b[0] + ux + nx * o, f.b[1] + uz + nz * o], reach), 'dirt', .95, 1.2));
      }
      // Summer: the rank verge grass is broken by bare trodden patches a metre or two across
      // (Street View east/005, west/027), seeded per fence so the layout is stable.
      const gap = toRoad.point ? toRoad.distance - roadHalf : 0;
      if (vergePatches && gap > 2.2) {
        const rnd = randomGenerator(1 + Math.round(Math.abs(mid[0] * 7.13 + mid[1] * 13.31)) % 100003);
        for (let t = f.t0 + rnd() * 6; t < f.t1 - 1; t += 3 + rnd() * 5) {
          const keep = rnd() < .6, o = .7 + rnd() * (gap - 1.4), w = 1.5 + rnd() * 2, d = 1 + rnd() * 1.2, tilt = (rnd() - .5) * .7, v = .75 + rnd() * .2;
          if (!keep || f.gates.some(g => Math.abs(g.t - t) < g.width / 2 + 1.5)) continue;
          out.push({ x: f.a[0] + dx * t / len + nx * o, z: f.a[1] + dz * t / len + nz * o, w, d, angle: Math.atan2(dz, dx) + tilt, ch: CH.dirt, v, f: .6 });
        }
      }
      for (const g of f.gates) {
        const gx = f.a[0] + dx * g.t / len, gz = f.a[1] + dz * g.t / len;
        const near = nearestOnLines(gx, gz, lines);
        const dist = near.point ? Math.max(1, near.distance - roadHalf + .5) : 4;
        const outer = [gx + nx * dist, gz + nz * dist], inner = [gx - nx * 3.5, gz - nz * 3.5];
        if (g.type === 'wicket') out.push(shape(strip(inner, outer, 1.1), 'dirt', .85, .5));
        else {
          // Drive: gravel by default, concrete tiles where the passport says so (fence.drive).
          const ch = plot.passport?.fence?.drive === 'paving' ? 'paving' : 'gravel';
          // A paved drive beside a front garden (gate on the facade line) is laid only as deep as
          // the garden and ends at a kerb; from there to the track the ground is bare trodden
          // earth, wider than the drive (Street View east/015: Толстихина 45).
          const kerb = ch === 'paving' && plot.plan?.kind === 'palisade' && plot.garden > 0 ? Math.min(dist, plot.garden + .3) : dist;
          const end = [gx + nx * kerb, gz + nz * kerb];
          // With the slab mesh (summer) the ground under it is trodden earth: no blurred mask
          // pavers bleed past the crisp slab edges and no grass tufts poke through it.
          const under = ch === 'paving' && pavingMesh ? 'dirt' : ch;
          out.push(shape(strip([gx, gz], end, g.width + .6), under, 1, ch === 'paving' ? .25 : .7));
          if (kerb < dist - .5 && h) {
            // The kerb runs from the front-garden corner across the drive and on past the plot
            // edge; beyond it the whole strip down to the track is bare earth (the grass stays
            // between the kerb and the fences only).
            const ys = plot.yardSide ?? 1, edge = ys > 0 ? plot.s1 : plot.s0;
            out.push(shape(worldRect(F, ys * (h.widthM / 2 + .4), edge + ys * 3, plot.zFront - .1, plot.zFront + dist - kerb + 1.5), 'dirt', .95, 1.4));
          }
          out.push(shape(strip(inner, [gx, gz], g.width + .4), under, .9, ch === 'paving' ? .25 : 1));
        }
      }
    }
    for (const y of plot.yard || []) {
      if (y.kind === 'beds') out.push({ x: y.x, z: y.z, w: y.w + .3, d: y.d + .3, angle: y.angle, ch: CH.soil, v: 1, f: .35 });
      else if (y.kind === 'barn' || y.kind === 'banya' || y.kind === 'shed' || y.kind === 'woodpile' || y.kind === 'outhouse' || y.kind === 'greenhouse')
        out.push({ x: y.x, z: y.z, w: y.w + 2.4, d: y.d + 2.4, angle: y.angle, ch: CH.dirt, v: .6, f: 1 });
    }
    if (plot.sideStreetCorridor) {
      // Open side street turning off Толстихина (east/022 S east of the shop): wide dry packed-earth
      // junction apron narrowing to a dirt track running back between the plots.
      const { start, end, width, apronWidth } = plot.sideStreetCorridor;
      const dx = end[0] - start[0], dz = end[1] - start[1], len = Math.hypot(dx, dz) || 1;
      const ux = dx / len, uz = dz / len;
      const apronEnd = [start[0] + ux * 18, start[1] + uz * 18];
      out.push(shape(strip(start, apronEnd, Math.max(width, apronWidth * .85)), 'dirt', .95, 2.2));
      out.push(shape(strip(start, end, width * .62), 'dirt', .9, 2.0));
    }
    for (const o of plot.outbuildings || []) out.push({ x: o.x, z: o.z, w: o.w + 2.6, d: o.d + 2.6, angle: o.angle, ch: CH.dirt, v: .65, f: 1.1 });
  }
  return out;
}

// Walkway behind a curb line (local points, plot on the right of the direction of travel): trodden
// dirt from `from` to `to` metres behind it (junctionMouth.corner, Street View east/002 S: a dusty
// walkway between the curb and the railing round the corner).
export function walkwayStrips(curb, { from = .15, to = 1.75 } = {}) {
  const out = [], o = (from + to) / 2;
  for (let i = 1; i < curb.length; i++) {
    const a = curb[i - 1], b = curb[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len, ux = (b[0] - a[0]) / len * .3, uz = (b[1] - a[1]) / len * .3;
    out.push(shape(strip([a[0] - ux + nx * o, a[1] - uz + nz * o], [b[0] + ux + nx * o, b[1] + uz + nz * o], to - from), 'dirt', .95, .35));
  }
  return out;
}

// Plots for the sward (terrain shader), rasterised into the track channel (B) of the land mask
// under its tracks (which are 1): PLOT_IN inside every plot (main street and the generic village),
// up to PLOT_BAND in a band 1.2 m out round each, where the snow drifts against the fences.
export const PLOT_IN = .12, PLOT_BAND = .05;
export function plotShapes(mainPlots, genericPlots = [], bounds = null) {
  const out = [];
  const add = r => {
    if (bounds && (r.x < bounds.x0 || r.x > bounds.x1 || r.z < bounds.z0 || r.z > bounds.z1)) return;
    out.push({ ...r, w: r.w + 2.4, d: r.d + 2.4, ch: 2, v: PLOT_BAND, f: 1.2 });
    out.push({ ...r, ch: 2, v: PLOT_IN, f: .6 });
  };
  for (const plot of mainPlots) {
    if (plot.filler || !plot.frame) continue;
    add(worldRect(plot.frame, plot.s0, plot.s1, plot.zFront, plot.zBack ?? plot.zFront - 30));
  }
  for (const plot of genericPlots) if (plot.rect) add(plot.rect);
  return out;
}

export function maskBounds(shapes, pad = 6) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const s of shapes) {
    const r = Math.hypot(s.w, s.d) / 2;
    x0 = Math.min(x0, s.x - r); x1 = Math.max(x1, s.x + r); z0 = Math.min(z0, s.z - r); z1 = Math.max(z1, s.z + r);
  }
  return { x0: x0 - pad, z0: z0 - pad, x1: x1 + pad, z1: z1 + pad };
}

// Rasterise shapes into RGBA8 (A = paving). Texel (i, j) covers x0 + (i + .5) * res,
// z0 + (j + .5) * res; row 0 is the smallest z. Channels combine by maximum.
export function rasterizeMask(shapes, bounds, res = MASK_RES, maxSize = 4096) {
  res = Math.max(res, (bounds.x1 - bounds.x0) / maxSize, (bounds.z1 - bounds.z0) / maxSize);
  const width = Math.min(maxSize, Math.ceil((bounds.x1 - bounds.x0) / res));
  const height = Math.min(maxSize, Math.ceil((bounds.z1 - bounds.z0) / res));
  const data = new Uint8Array(width * height * 4);
  for (const s of shapes) {
    const c = Math.cos(s.angle), sn = Math.sin(s.angle), hw = s.w / 2, hd = s.d / 2, r = Math.hypot(hw, hd);
    const i0 = Math.max(0, Math.floor((s.x - r - bounds.x0) / res)), i1 = Math.min(width - 1, Math.ceil((s.x + r - bounds.x0) / res));
    const j0 = Math.max(0, Math.floor((s.z - r - bounds.z0) / res)), j1 = Math.min(height - 1, Math.ceil((s.z + r - bounds.z0) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = bounds.x0 + (i + .5) * res - s.x, dz = bounds.z0 + (j + .5) * res - s.z;
      const u = dx * c + dz * sn, v = -dx * sn + dz * c;
      const inside = Math.min(hw - Math.abs(u), hd - Math.abs(v));
      if (inside <= 0) continue;
      const k = Math.min(1, inside / Math.max(.01, s.f)) * s.v;
      const idx = (j * width + i) * 4 + s.ch, val = Math.round(k * 255);
      if (val > data[idx]) data[idx] = val;
    }
  }
  return { data, width, height, x0: bounds.x0, z0: bounds.z0, res, sizeX: width * res, sizeZ: height * res };
}

export function sampleMask(mask, x, z) {
  const i = Math.floor((x - mask.x0) / mask.res), j = Math.floor((z - mask.z0) / mask.res);
  if (i < 0 || j < 0 || i >= mask.width || j >= mask.height) return [0, 0, 0, 0];
  const k = (j * mask.width + i) * 4;
  return [mask.data[k] / 255, mask.data[k + 1] / 255, mask.data[k + 2] / 255, mask.data[k + 3] / 255];
}
