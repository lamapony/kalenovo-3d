// Pure layout of the main-street plots from house passports (no three.js): house rects,
// plot extents between neighbours, fence runs (front garden палисадник, yard line with gates,
// side fences between plots), outbuildings, and the reserved areas where the generic
// procedural village must not build. World frame: x east, z south (geo.toLocal).
import { passportLocal, nearestOnLines } from '../passports.js';
import { rectsOverlap, fitRectangle } from '../plan.js';
import { hashString, resolveHouse, annexFootprint } from './spec.js';
import { yardLayout, SOLID_YARD } from './yard.js';
import { randomGenerator } from '../../geo.js';

// Fence types that form a low front garden in front of the house.
export const PALISADE_TYPES = new Set(['picket', 'lattice', 'mesh', 'metal-rail', 'concrete', 'poles']);
export const SOLID_TYPES = new Set(['plank', 'profiled', 'stripe']);
export const OUTBUILDING_SIZE = { shed: [3, 3.4], garage: [3.6, 6], barn: [6, 7], banya: [3.4, 3.8], greenhouse: [3, 6] };
export const GATE_WIDTH = { double: 3.2, swing: 2.8, sliding: 4, wicket: 1 };
export const WICKET_WIDTH = 1;
const MAX_YARD = 14, BACK_DEPTH = 20, NO_HOUSE_DEPTH = 4, ROAD_CLEAR = 6.2, MAX_OBSERVED_BARN = 20;
// Street fences in front of a facade: at most this tall when solid (lowered to FACADE_FENCE_LOW).
export const FACADE_FENCE_MAX = 1.35, FACADE_FENCE_LOW = 1.2;
// Weathered board colours for fences between and behind plots (grey timber, a few faded paints).
export const BOARD_PALETTE = ['#6c6153', '#5f574d', '#776a5a', '#655c50', '#585f63', '#5f6b58', '#6e6658', '#4f6670'];

// Passport sideLane on the plot side facing increasing (towardHigher) or decreasing chainage.
const laneToward = (i, towardHigher) => !!i.p.sideLane && i.p.sideLane.side === ((i.sign > 0) === towardHigher ? 'right' : 'left');

// Open side lane beside a plot (passport sideLane { side, widthM, depthM }): local rect from the
// plot edge outward, from the street fence line back depthM. Packed earth, no generic content.
export function sideLaneRect(plot) {
  const l = plot.passport?.sideLane;
  if (!l || plot.filler) return null;
  const edge = l.side === 'right' ? plot.s1 : plot.s0, dir = l.side === 'right' ? 1 : -1, zLine = Math.max(plot.zFront, plot.zFacade);
  return { x0: Math.min(edge, edge + dir * l.widthM), x1: Math.max(edge, edge + dir * l.widthM), zLine, zBack: zLine - l.depthM };
}

// Chainage (distance along the polyline) of the nearest point on a set of polylines.
export function chainage(x, z, lines) {
  let best = { distance: Infinity };
  lines.forEach((line, li) => {
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (!len) continue;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (len * len)));
      const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(x - px, z - pz);
      if (d < best.distance) best = { distance: d, line: li, s: acc + t * len, dir: [dx / len, dz / len] };
      acc += len;
    }
  });
  return best;
}

// Local house frame helpers: +x along the facade, +z toward the street.
export function frameOf(x, z, yawDeg) {
  const a = yawDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return {
    x, z, yaw: yawDeg, angle: -a,
    world: (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c],
  };
}
function localRect(frame, x0, x1, z0, z1, extra = {}) {
  const [x, z] = frame.world((x0 + x1) / 2, (z0 + z1) / 2);
  return { x, z, w: Math.abs(x1 - x0), d: Math.abs(z1 - z0), angle: frame.angle, ...extra };
}

// Front garden depth and where the fence line sits, from the fence type and the setback.
export function fencePlan(p) {
  const f = p.fence;
  if (!f || f.type === 'none') return null;
  const setback = p.setbackM;
  const palisade = PALISADE_TYPES.has(f.type);
  if (typeof f.gardenM === 'number') {
    if (f.gardenM <= 0) return { kind: 'flush', garden: 0 };
    return { kind: palisade ? 'palisade' : 'front', garden: f.gardenM };
  }
  if (palisade) {
    const garden = setback >= 8.5 ? Math.min(8, Math.max(1.2, setback - 7.5)) : 0;
    return { kind: garden > 0 ? 'palisade' : 'flush', garden };
  }
  if (setback > 20) return { kind: 'front', garden: Math.min(4, Math.max(1, setback - 9.5)) };
  return { kind: 'flush', garden: 0 };
}

// Main-street layout. passports: validated passports; lines: local street polylines.
// footprints: OSM/GBA footprints ({ring, source, index}, plan.collectFootprints) not already
// represented by a passport house; those inside a house plot become its barns (yard.js).
export function layoutMainStreet(passports, meta, lines, { footprints = [] } = {}) {
  const ownGba = new Set(passports.map(p => p.footprintIndex).filter(i => i !== null && i !== undefined));
  const fits = footprints.filter(f => !(f.source === 'gba' && ownGba.has(f.index))).map(f => fitRectangle(f.ring))
    // Merged detections longer than a farm barn are ambiguous (several buildings): skipped.
    .filter(r => r && Math.max(r.w, r.d) <= MAX_OBSERVED_BARN);
  const items = passports.map(p => {
    const [x, z] = passportLocal(p, meta);
    const c = chainage(x, z, lines);
    const frame = frameOf(x, z, p.facadeYawDeg);
    const ax = [Math.cos(p.facadeYawDeg * Math.PI / 180), -Math.sin(p.facadeYawDeg * Math.PI / 180)];
    const sign = Math.sign(ax[0] * c.dir[0] + ax[1] * c.dir[1]) || 1; // +x along increasing chainage?
    const half = p.house ? p.house.widthM / 2 : Math.max(1.5, (p.fence?.lengthM ?? 4) / 2);
    return { p, x, z, frame, c, sign, half, seed: hashString(p.id) };
  });
  // Plot extents: split the gap to the next passport on the same side and street line.
  for (const side of ['N', 'S']) {
    const row = items.filter(i => i.p.side === side).sort((a, b) => a.c.line - b.c.line || a.c.s - b.c.s);
    // A plot with no neighbour on its street line (line ends, junctions) still takes its own
    // plotExtentM (east/001 N mint section ends 3.5 m past the pale fence of n-2545).
    row.forEach(i => {
      const ext = towardHigher => i.p.plotExtentM?.[(i.sign > 0) === towardHigher ? 'right' : 'left'];
      i.lo = ext(false) ?? MAX_YARD * .6; i.hi = ext(true) ?? MAX_YARD * .6;
    });
    for (let k = 1; k < row.length; k++) {
      const a = row[k - 1], b = row[k];
      if (a.c.line !== b.c.line) continue;
      const gap = (b.c.s - a.c.s) - a.half - b.half;
      // plotExtentM { left, right }: the ref shows where the plot boundary is (its own fence,
      // garage or gate run on past the midpoint); the neighbour gets the rest of the gap.
      const own = (i, towardHigher) => i.p.plotExtentM?.[(i.sign > 0) === towardHigher ? 'right' : 'left'];
      const openSide = (i, towardHigher) => i.p.sideStreet === ((i.sign > 0) === towardHigher ? 'right' : 'left');
      const eb = own(b, false), ea = own(a, true);
      if (laneToward(a, true) || laneToward(b, false)) {
        // An open side lane between the two plots (east/022 S: the side street between the blue
        // house s-2163 and the shop s-2144): each plot stops at its own extent, no neighbour link.
        const la = laneToward(a, true) ? a.p.sideLane.widthM : 0, lb = laneToward(b, false) ? b.p.sideLane.widthM : 0;
        a.hi = ea ?? Math.max(.3, Math.min(MAX_YARD, gap - la - lb - (eb ?? 0)));
        b.lo = eb ?? Math.max(.3, Math.min(MAX_YARD, gap - la - lb - a.hi));
        continue;
      }
      if (openSide(a, true) || openSide(b, false)) {
        // Open side street between two plots (east/022 S east of the shop): keep each plot's
        // own extent and leave the gap unfenced.
        if (ea !== undefined) a.hi = Math.min(ea, Math.max(.3, gap - (eb ?? 0)));
        if (eb !== undefined) b.lo = Math.min(eb, Math.max(.3, gap - (ea ?? 0)));
        a.openPos = true; b.openNeg = true;
        continue;
      }
      if (gap > 2 * MAX_YARD) {
        // Far apart: default yards with open ground between, unless the ref shows a plot's
        // own fence running further (east/036 S teal fence); never into the neighbour's yard.
        if (ea !== undefined) a.hi = Math.min(ea, gap - b.lo);
        if (eb !== undefined) b.lo = Math.min(eb, gap - a.hi);
        continue;
      }
      const m = Math.max(.3, gap / 2);
      a.hi = Math.min(MAX_YARD, m); b.lo = Math.min(MAX_YARD, m);
      if (eb !== undefined) { b.lo = eb; a.hi = Math.max(.3, gap - eb); } else if (ea !== undefined) { a.hi = ea; b.lo = Math.max(.3, gap - ea); }
      a.next = b; b.prev = a;
    }
  }
  const plots = [], rects = [], reserved = [], colliders = [], outbuildings = [];
  for (const it of items) {
    const { p, frame } = it;
    // lo/hi are along the chainage; convert to house-local -x / +x.
    const extNeg = it.sign > 0 ? it.lo : it.hi, extPos = it.sign > 0 ? it.hi : it.lo;
    const s0 = -it.half - extNeg, s1 = it.half + extPos;
    const h = p.house, w = h?.widthM ?? 0, d = h?.depthM ?? 0;
    const plan = fencePlan(p);
    const garden = plan?.garden ?? 0;
    const zFacade = h ? d / 2 : 0;
    const zFront = zFacade + garden;
    // No house in the ref (hidden, far back, or an empty plot): the passport only owns the
    // street fence and its observed outbuildings. The ground behind stays open, so real
    // OSM/GBA footprints there (the houses and barns behind the fence) get built.
    const obBack = Math.max(0, ...(p.outbuildings || []).map(o => o.approxOffsetM[1] + (o.sizeM?.[1] ?? OUTBUILDING_SIZE[o.kind]?.[1] ?? 3.4) / 2));
    const zBack = h ? -d / 2 - BACK_DEPTH : -Math.max(NO_HOUSE_DEPTH, obBack + 1.5);
    const plot = { id: p.id, passport: p, frame, s0, s1, zFront, zBack, zFacade, garden, plan, fences: [], gates: [], outbuildings: [], seed: it.seed, house: null };
    if (h) {
      plot.house = localRect(frame, -w / 2, w / 2, -d / 2, d / 2, { kind: 'house', id: p.id });
      rects.push(plot.house);
    }
    // Yard side: the side with more room; gates and the drive go there.
    const gateSide = p.fence?.gateSide;
    const yardSide = gateSide === 'right' ? 1 : gateSide === 'left' ? -1 : h ? ((s1 - w / 2) >= (-w / 2 - s0) ? 1 : -1) : 1;
    plot.yardSide = yardSide;
    const fence = p.fence;
    const runs = [];
    const run = (x0, z0, x1, z1, type, color, color2, height, role) => {
      if (Math.hypot(x1 - x0, z1 - z0) < .4) return;
      const own = type === fence?.type && color === fence?.color;
      runs.push({
        x0, z0, x1, z1, type, color, color2, height, role, gates: [], pattern: type === fence?.type ? fence?.pattern : undefined,
        pillars: role === 'yard' ? fence?.pillarColor : undefined,
        pillarStyle: role === 'yard' ? fence?.pillarStyle : undefined,
        ornamental: type === 'metal-rail' ? !!fence?.ornamental : undefined,
        ...(role === 'yard' && fence?.yardCapColor ? { capColor: fence.yardCapColor } : {}),
        ...(own ? { picketTop: fence.picketTop, diamonds: fence.diamonds, braces: fence.braces, postColor: fence.postColor, capColor: fence.capColor, gapM: fence.picketGapM } : {}),
      });
    };
    if (fence && plan) {
      const solid = SOLID_TYPES.has(fence.type);
      const yardType = fence.yardType ?? (solid ? fence.type : 'plank');
      const yardColor = fence.yardType ? (fence.yardColor ?? fence.gate?.color ?? fence.color) : solid ? fence.color : (fence.gate?.color && fence.gate.color !== fence.color ? fence.gate.color : '#6d6255');
      const yardHeight = fence.yardHeightM ?? (solid ? fence.heightM : Math.max(1.6, fence.heightM));
      const yardEdge = h ? yardSide * (w / 2) : 0;
      const yardEnd = yardSide > 0 ? s1 : s0;
      if (!h) {
        // fence.spanPlot: the ref shows this fence running on along the whole plot frontage
        // (up to the neighbours), not only the observed length around the passport point.
        // Gates start at the run's x0 end: gateSide 'right' runs it from the +x end.
        const [a, b] = fence.spanPlot ? [s0, s1] : [-it.half, it.half];
        if (gateSide === 'right') run(b, 0, a, 0, fence.type, fence.color, fence.color2, fence.heightM, 'yard');
        else run(a, 0, b, 0, fence.type, fence.color, fence.color2, fence.heightM, 'yard');
      } else if (plan.kind === 'palisade') {
        // Front garden across the house front; it runs on to the far plot edge only when the
        // observed fence is longer than the house front plus its returns.
        const longer = fence.lengthM > w + 2 * garden + 1;
        const far = longer ? (yardSide > 0 ? s0 : s1) : -yardSide * (w / 2 + .4);
        // fence.returnAtM: the ref shows the garden turning back this far from the house centre
        // on the yard side (east/010 S: at a shed in front of the house corner), not past the corner.
        const turn = typeof fence.returnAtM === 'number' ? yardSide * fence.returnAtM : yardEdge + yardSide * .4;
        const lo = yardSide > 0 ? far : turn, hi = yardSide > 0 ? turn : far;
        run(lo, zFront, hi, zFront, fence.type, fence.color, fence.color2, fence.heightM, 'front');
        const returnX = yardSide > 0 ? hi : lo;
        run(returnX, zFront, returnX, zFacade + .05, fence.type, fence.color, fence.color2, fence.heightM, 'return');
        if (!longer) {
          run(far, zFront, far, zFacade + .05, fence.type, fence.color, fence.color2, fence.heightM, 'return');
          run(-yardSide * w / 2, zFacade + .05, yardSide > 0 ? s0 : s1, zFacade + .05, yardType, yardColor, fence.color2, yardHeight, 'front');
        }
        // Yard line on the facade line, from the house corner to the plot edge, with the gate.
        const yEnd = fence.yardLengthM ? yardEdge + yardSide * fence.yardLengthM : yardEnd;
        run(yardEdge, zFacade + .05, yEnd, zFacade + .05, yardType, yardColor, fence.color2, yardHeight, 'yard');
      } else if (plan.kind === 'front') {
        // House set far back: one fence across the plot; gates start next to the house.
        // fence.overrunM: the ref shows one continuous fence into the neighbour's frontage; the far
        // end runs on that far past the plot edge so the joint stays closed (west/013 N n-1258).
        const x0 = yardSide > 0 ? s0 : s1, x1 = (yardSide > 0 ? s1 : s0) + yardSide * (fence.overrunM ?? 0);
        run(x0, zFront, x1, zFront, fence.type, fence.color, fence.color2, fence.heightM, 'yard');
        const r = runs[runs.length - 1];
        // fence.gateOffsetM: the ref shows the gate this far past the house's yard-side corner.
        if (r) r.gateStart = Math.max(.35, Math.abs(yardEdge - x0) + (typeof fence.gateOffsetM === 'number' ? fence.gateOffsetM : .5));
      } else {
        // Flush with the facade on both sides of the house; the yard side carries the gate.
        run(-w / 2, zFacade + .05, s0, zFacade + .05, fence.type, fence.color, fence.color2, fence.heightM, yardSide < 0 ? 'yard' : 'front');
        run(w / 2, zFacade + .05, s1, zFacade + .05, fence.type, fence.color, fence.color2, fence.heightM, yardSide > 0 ? 'yard' : 'front');
      }
      // Second fence types on the street line (fence.extra): they replace the end of the line.
      if (fence.extra?.length) applyExtraRuns(runs, fence.extra, { s0, s1, zLine: plan.kind === 'front' ? zFront : zFacade + .05 });
      // Gate (and wicket) on the yard run, next to the house.
      const yard = runs.find(r => r.role === 'yard') ?? runs[0];
      if (fence.gate && yard && typeof fence.gateOffsetM === 'number' && yard.gateStart === undefined) yard.gateStart = fence.gateOffsetM;
      if (fence.gate && yard) placeGates(yard, fence.gate);
      for (const r of runs) if (r.extraGate) placeGates(r, r.extraGate);
    }
    // Owner's rule (round 4b): street fences do not hide the facade. A solid fence that runs
    // across the front of the house ('front' plan) drops to palisade height in front of it,
    // unless the passport says the ref shows a tall fence hiding the house (fence.hidesFacade).
    if (fence && plan?.kind === 'front' && h && !fence.hidesFacade) {
      for (const r of runs) {
        if (r.role !== 'yard' || Math.abs(r.z1 - r.z0) > .01 || !SOLID_TYPES.has(r.type) || r.height <= FACADE_FENCE_MAX) continue;
        const dir = Math.sign(r.x1 - r.x0) || 1, t = xx => (xx - r.x0) * dir;
        let a = Math.min(t(-w / 2 - .4), t(w / 2 + .4)), b = Math.max(t(-w / 2 - .4), t(w / 2 + .4));
        for (const g of r.gates) { const g0 = g.t - g.width / 2 - .15, g1 = g.t + g.width / 2 + .15; if (g1 > a && g0 < b) { if (g.t > (a + b) / 2) b = Math.min(b, g0); else a = Math.max(a, g1); } }
        if (b - a > .5) r.lowSpans = [[Math.max(0, a), b, FACADE_FENCE_LOW]];
      }
    }
    // Outbuildings from the passport offsets [along, back], pushed clear of the house.
    for (const [k, o] of (p.outbuildings || []).entries()) {
      const [ow, od] = o.sizeM ?? OUTBUILDING_SIZE[o.kind] ?? [3, 3.4];
      let ox = o.approxOffsetM[0], oz = -o.approxOffsetM[1];
      const make = () => localRect(frame, ox - ow / 2, ox + ow / 2, oz - od / 2, oz + od / 2, { kind: o.kind, id: `${p.id}-ob${k}`, roof: o.roof, color: o.color, material: o.material, doorColor: o.doorColor, doorTrim: o.doorTrim, doorWidthM: o.doorWidthM, roofFlip: o.roofFlip, blankFront: o.blankFront, heightM: o.heightM, roofColor: o.roofColor, pitchDeg: o.pitchDeg, upperBoardsM: o.upperBoardsM, upperColor: o.upperColor, rustyRoof: o.rustyRoof, seed: it.seed + k * 17 });
      let r = make();
      for (let tries = 0; tries < 12 && [...rects, ...outbuildings].some(q => rectsOverlap(q, r, .05)); tries++) {
        if (Math.abs(ox) >= Math.abs(oz)) ox += Math.sign(ox || 1) * .6; else oz -= .6;
        r = make();
      }
      r.local = { x: ox, z: oz, w: ow, d: od, kind: o.kind };
      outbuildings.push(r); plot.outbuildings.push(r);
    }
    // Lived-in yard: seeded generic content behind and beside the house (see yard.js).
    plot.yard = [];
    if (h) {
      const spec = resolveHouse(p), af = annexFootprint(spec, yardSide);
      const blockers = [{ kind: 'house', x: 0, z: 0, w: w + 2, d: d + 2 }];
      if (af) blockers.push({ kind: 'annex', x: (af.x0 + af.x1) / 2, z: (af.z0 + af.z1) / 2, w: af.w + 1, d: af.d + 1 });
      for (const o of plot.outbuildings) blockers.push({ ...o.local, w: o.local.w + 1, d: o.local.d + 1 });
      for (const r of runs) for (const g of r.gates) if (g.lx !== undefined && g.type !== 'wicket') blockers.push({ kind: 'drive', x: g.lx, z: zFacade - 3.5, w: g.width + 1.2, d: 7 });
      // Footprints whose centre is in the plot, in the house frame (long side along the frame axis it is closer to).
      const observed = [];
      for (const r of fits) {
        const dx = r.x - frame.x, dz = r.z - frame.z, c = Math.cos(frame.angle), sn = Math.sin(frame.angle);
        const lx = dx * c + dz * sn, lz = -dx * sn + dz * c;
        if (lx < s0 || lx > s1 || lz < zBack || lz > Math.max(zFront, zFacade)) continue;
        const across = Math.abs(Math.sin(r.angle - frame.angle)) > Math.SQRT1_2;
        observed.push({ x: lx, z: lz, w: across ? r.d : r.w, d: across ? r.w : r.d });
      }
      const items = yardLayout({ s0, s1, zBack, zFacade, garden, yardSide, seed: it.seed }, blockers, { kinds: (p.outbuildings || []).map(o => o.kind), observed });
      for (const item of items) {
        const { x: ix, z: iz, w: iw, d: id, ...props } = item;
        const r = localRect(frame, ix - iw / 2, ix + iw / 2, iz - id / 2, iz + id / 2, { ...props, id: `${p.id}-${item.kind}-${plot.yard.length}`, local: item });
        plot.yard.push(r);
        if (SOLID_YARD.has(item.kind)) rects.push(r);
      }
    }
    // Large garden trees observed in the ref (passport trees), behind the street fence line.
    // A leafy one (bird cherry / apple / elm thicket in the refs) is a dense low mound: a few
    // multi-stem crowns over bushy lower masses, not one scaled-up garden crown.
    for (const [k, t] of (p.trees || []).entries()) {
      const tz = Math.max(zFront, zFacade) - t.offsetM[1], R = t.scale * .75;
      const tr = randomGenerator(it.seed + 101 * (k + 1));
      // An apple is one spreading crown on a clear trunk (east/023 verge trees), no shrub mass.
      // An old leafy street tree (scale > 3.5, east/020 S): one dense dome ~2*scale m across down to
      // fence height, built from many normal-size crowns (a scaled-up garden crown is a few huge
      // see-through cards on a bare 5 m trunk): a central tree, a ring of mid crowns, crowns lifted
      // (no trunk) to close the top, and crowns sunk (no trunk) to ~.6 m (t.skirtM) as skirts around the edge.
      const S = t.scale, big = t.kind === 'leafy' && S > 3.5, skirt = t.skirtM ?? .6;
      const parts = big ? [['appleTree', 0, 0, S * .45],
          ...[0, 1, 2, 3, 4, 5].map(i => { const a = i * 1.047 + tr() * .5; return ['appleTree', Math.cos(a) * S * .55, Math.sin(a) * S * .42, S * (.33 + tr() * .06)]; }),
          ...[0, 1, 2].map(i => { const a = i * 2.094 + tr() * .7; return ['appleTree', Math.cos(a) * S * .25, Math.sin(a) * S * .2, S * .38, S * .55]; }),
          ...[0, 1, 2, 3, 4, 5].map(i => { const a = i * 1.047 + .5 + tr() * .5, s = S * (.34 + tr() * .05); return ['appleTree', Math.cos(a) * S * .72, Math.sin(a) * S * .48, s, skirt - 1.75 * s]; })]
        : t.kind === 'birch' ? [['birch', 0, 0, t.scale]] : t.kind === 'spruce' ? [['spruce', 0, 0, t.scale]] : t.kind === 'apple' ? [['appleTree', 0, 0, t.scale]]
        // A standalone shrub is a compact front-garden bush (east/015 N house 45).
        : t.kind === 'shrub' ? [['shrub', 0, 0, t.scale, undefined, true]]
        : [['appleTree', 0, 0, t.scale * .72],
          ...[0, 1, 2].map(i => { const a = i * 2.1 + tr() * .8; return ['appleTree', Math.cos(a) * R * .8, Math.sin(a) * R * .5, t.scale * (.5 + tr() * .12)]; }),
          ...[0, 1, 2, 3].map(i => { const a = i * 1.57 + tr() * .9; return ['shrub', Math.cos(a) * R, Math.sin(a) * R * .55, t.scale * (.75 + tr() * .2)]; })];
      // Winter: the trees of a leafy mound grow from one root (yardBuild.js `clump`), not as poles side by side.
      const clump = !big && parts.length > 1;
      for (const [pi, [kind, dx, dz, s, up, bush]] of parts.entries()) {
        const x = t.offsetM[0] + dx, z = tz + dz, w = (bush ? .8 : 1.2) * s, lift = up ?? t.liftM;
        // Winter (yardBuild.js): the old tree is one bare tree over the dome (`old` on its centre part).
        const item = { kind, x, z, w, d: w, scale: s, seed: Math.floor(tr() * 1e6), ...(clump ? { clump: k + 1 } : {}), ...(bush ? { bush: true } : {}), ...(lift ? { lift } : {}), ...(t.crownWidth ? { crownWidth: t.crownWidth } : {}), ...(big ? (pi ? { oldPart: true } : { old: S }) : {}) };
        plot.yard.push(localRect(frame, x - w / 2, x + w / 2, z - w / 2, z + w / 2, { kind, id: `${p.id}-tree${k}-${plot.yard.length}`, local: item }));
      }
    }
    // Fences between plots (one per boundary), at the ends of a row and along the back:
    // weathered boards, a few faded paints, vertical or horizontal, seeded per plot.
    if (h || fence) {
      const fr = randomGenerator(it.seed ^ 0x3c6ef372);
      const board = () => ({ color: BOARD_PALETTE[Math.floor(fr() * BOARD_PALETTE.length)], height: 1.5 + fr() * .5, pattern: fr() < .2 ? 'horizontal' : 'vertical' });
      const zStart = h ? zFacade - .3 : 0;
      const prevOnNeg = it.sign > 0 ? it.prev : it.next;
      // fence.sideFence: the ref shows that side fence from the street fence line back, in its own
      // colour/type (west/023 S pale planks; east/022-024 S black ornamental metal fence on the shop).
      const sf = fence?.sideFence;
      const sideRun = (x, b, own) => {
        const type = own ? (sf.type ?? 'plank') : 'plank';
        const o = own ? { color: sf.color, height: sf.heightM, pattern: 'vertical' } : b;
        const zTop = own ? Math.max(zFront, zFacade) : zStart;
        const zEnd = own && sf.lengthM ? zTop - sf.lengthM : zBack;
        let segs = [[zTop, zEnd]];
        if (own && h?.canopies?.length) {
          for (const c of h.canopies) {
            if (c.side !== sf.side) continue;
            const zc = sf.side === 'left' ? c.atM : -c.atM, hw = (c.widthM ?? 3) / 2;
            const stepNeg = c.steps === 'both' || c.steps === (sf.side === 'left' ? 'left' : 'right') ? 1.25 : .25;
            const stepPos = c.steps === 'both' || c.steps === (sf.side === 'left' ? 'right' : 'left') ? 1.25 : .25;
            const cHi = zc + hw + stepPos, cLo = zc - hw - stepNeg;
            segs = segs.flatMap(([hi, lo]) => (cLo >= hi || cHi <= lo) ? [[hi, lo]] : [[hi, cHi], [cLo, lo]].filter(([u, v]) => u - v > .4));
          }
        }
        for (const [hi, lo] of segs) {
          run(x, hi, x, lo, type, o.color, null, o.height, 'side');
          const r2 = runs[runs.length - 1]; if (r2) r2.pattern = o.pattern;
        }
      };
      sideRun(s1, board(), sf?.side === 'right');
      if (!prevOnNeg || sf?.side === 'left') sideRun(s0, board(), sf?.side === 'left');
      if (h) { const b = board(); run(s0, zBack, s1, zBack, 'plank', b.color, null, Math.min(1.6, b.height), 'back'); const r2 = runs[runs.length - 1]; if (r2) r2.pattern = fr() < .5 ? 'horizontal' : 'vertical'; }
    }
    // World segments.
    for (const r of runs) {
      const a = frame.world(r.x0, r.z0), b = frame.world(r.x1, r.z1), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const f = { a, b, t0: 0, t1: len, pattern: r.pattern, type: r.type, color: r.color, color2: r.color2, height: r.height, role: r.role, gates: r.gates, owner: p.id, pillars: r.pillars, pillarStyle: r.pillarStyle, ornamental: r.ornamental, picketTop: r.picketTop, diamonds: r.diamonds, braces: r.braces, postColor: r.postColor, capColor: r.capColor, gapM: r.gapM, lowSpans: r.lowSpans };
      plot.fences.push(f);
      let spans = [[0, len]];
      for (const g of r.gates) {
        const g0 = g.t - g.width / 2, g1 = g.t + g.width / 2;
        spans = spans.flatMap(([u, v]) => (g1 <= u || g0 >= v) ? [[u, v]] : [[u, g0], [g1, v]].filter(([q, w2]) => w2 - q > .05));
      }
      for (const [u, v] of spans) colliders.push({ a: [a[0] + (b[0] - a[0]) * u / len, a[1] + (b[1] - a[1]) * u / len], b: [a[0] + (b[0] - a[0]) * v / len, a[1] + (b[1] - a[1]) * v / len] });
    }
    // Parked vehicles seen in the street imagery: nose to the yard gate, on the verge.
    plot.cars = carPlacements(p, runs, Math.max(zFront, zFacade)).map((c, k) => ({ ...c, ...localRect(frame, c.lx - c.w / 2, c.lx + c.w / 2, c.lz - c.l / 2, c.lz + c.l / 2, { kind: 'car', vehicle: c.kind, id: `${p.id}-car${k}` }), angle: frame.angle + Math.PI + (c.yawDeg * Math.PI) / 180 }));
    rects.push(...plot.cars);
    // Verge items seen in the ref (slabs, stones, boards, a gravel heap) in front of the fence line.
    plot.verge = vergePlacements(p, Math.max(zFront, zFacade)).map((v, k) => {
      const [x, z] = frame.world(v.lx, v.lz);
      return { ...v, x, z, id: `${p.id}-verge${k}`, angle: frame.angle + (v.yawDeg * Math.PI) / 180 };
    });
    // Reserved: the whole plot from the street-side fence line to the back of the yard.
    plot.rect = localRect(frame, s0, s1, zBack, Math.max(zFront, zFacade) + .8);
    // Generic content also keeps out of the strip between the plot and the road.
    reserved.push(localRect(frame, s0, s1, Math.max(zFront, zFacade), Math.max(zFront, zFacade) + 5));
    reserved.push(plot.rect);
    const lane = sideLaneRect(plot);
    if (lane) reserved.push(localRect(frame, lane.x0, lane.x1, lane.zBack, lane.zLine + 5));
    plots.push(plot);
    const zLine = Math.max(zFront, zFacade) + .05;
    it.plot = plot;
    it.endPos = frame.world(it.sign > 0 ? s1 : s0, zLine); // end toward increasing chainage
    it.endNeg = frame.world(it.sign > 0 ? s0 : s1, zLine);
  }
  // Gaps between passport plots on the same side: the street fence line continues with
  // weathered boards (a village street is fenced end to end), and generic content keeps off it.
  const fillers = [];
  for (const side of ['N', 'S']) {
    const row = items.filter(i => i.p.side === side && i.plot).sort((a, b) => a.c.line - b.c.line || a.c.s - b.c.s);
    for (let k = 1; k < row.length; k++) {
      const a = row[k - 1], b = row[k];
      if (a.c.line !== b.c.line) continue;
      const p0 = a.endPos, p1 = b.endNeg, len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      // Along-street gap only: plots that meet but whose street lines differ in depth get no
      // diagonal filler (their side fences already close the gap).
      const signed = (p1[0] - p0[0]) * a.c.dir[0] + (p1[1] - p0[1]) * a.c.dir[1], along = Math.abs(signed);
      // Open side street or passport sideLane: leave unfenced, reserve the corridor, and record it for the ground mask.
      if (a.openPos || b.openNeg || laneToward(a, true) || laneToward(b, false)) {
        if (along > 3) {
          const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
          const [bx, bz] = a.frame.world(0, -1);
          const sx = bx - a.frame.x, sz = bz - a.frame.z;
          const near = nearestOnLines(mid[0], mid[1], lines).point ?? mid;
          const start = [near[0] + sx * 4.2, near[1] + sz * 4.2];
          const end = [near[0] + sx * 56, near[1] + sz * 56];
          const owner = b.p.sideStreet ? b.plot : a.p.sideStreet ? a.plot : b.p.sideLane ? b.plot : a.plot;
          owner.sideStreetCorridor = { start, end, width: Math.min(18, Math.max(8, along - 4)), apronWidth: along };
          reserved.push({ x: (start[0] + end[0]) / 2, z: (start[1] + end[1]) / 2, w: along, d: 52, angle: a.frame.angle });
        }
        continue;
      }
      // Plots that overlap along the street (a house set back inside the neighbour's observed
      // frontage, east/003 N n-2506 behind the n-2505 fence) get no filler running backwards.
      if (signed < 0) continue;
      if (len < .6 || len > 60 || along < 2.5 || along < len * .6) continue;
      const f = { a: p0, b: p1, t0: 0, t1: len, type: 'plank', color: '#6c6153', height: 1.7, role: 'filler', gates: [], owner: `${a.p.id}+` };
      const plot = { id: `${a.p.id}-gap`, filler: true, fences: [f], outbuildings: [], seed: a.seed ^ 0x9e37, frame: a.frame, rect: { x: (p0[0] + p1[0]) / 2, z: (p0[1] + p1[1]) / 2, w: len, d: .8, angle: Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) } };
      fillers.push(plot);
      reserved.push({ ...plot.rect, w: len, d: .6 });
      colliders.push({ a: p0, b: p1 });
    }
  }
  plots.push(...fillers);
  rects.push(...outbuildings);
  return { plots, rects, reserved, colliders, outbuildings };
}

// Front fence line must keep clear of the road: distance from the street centreline.
export function fenceClearOfRoad(plot, lines) {
  return plot.fences.filter(f => f.role !== 'side').every(f => [f.a, f.b].every(([x, z]) => nearestOnLines(x, z, lines).distance >= ROAD_CLEAR - 1.5));
}

// Brick pillar positions (chainage along a fence run): one each side of every gate leaf group
// and about every `step` metres along the solid spans; near-duplicates merged.
export function pillarStations(spans, gates, step = 3) {
  const ts = [];
  for (const g of gates) ts.push(g.t - g.width / 2 - .22, g.t + g.width / 2 + .22);
  const free = t => ts.every(q => Math.abs(q - t) > .6);
  for (const [s0, s1] of spans) {
    const n = Math.max(1, Math.round((s1 - s0) / step));
    for (let i = 0; i <= n; i++) { const t = s0 + (s1 - s0) * i / n; if (free(t)) ts.push(t); }
  }
  return ts.sort((a, b) => a - b);
}

// Vehicles from passport.cars ({ kind: 'car' | 'truck', color, yawDeg }): centred on the first
// vehicle gate (else the plot centre), nose toward the yard, rear toward the street, half a
// metre outside the fence line. Local frame; w/l are the footprint across/along the vehicle.
export const CAR_SIZE = { car: [1.75, 4.4], truck: [2.04, 4.46] }; // truck: UAZ-3303 (parked.js PARKED_DIMS)
export function carPlacements(p, runs, zLine) {
  const gate = runs.flatMap(r => r.gates).find(g => g.type !== 'wicket' && g.lx !== undefined);
  return (p.cars || []).map((c, k) => {
    const [w, l] = CAR_SIZE[c.kind] ?? CAR_SIZE.car;
    const baseZ = c.offsetM && gate && gate.lz !== undefined ? gate.lz : zLine;
    const [ox, oz] = c.offsetM ?? [0, .5];
    return { kind: c.kind, color: c.color, yawDeg: c.yawDeg ?? 0, w, l, lx: (gate ? gate.lx : 0) + ox + k * (w + .8), lz: baseZ + oz + l / 2 };
  });
}

// fence.extra: a second fence type at one end of the street line (house-local x from the
// plot edge inwards, `lengthM` long). Street-line runs (front/yard, parallel to the facade)
// are cut back where the extra run stands, never through a gate; the extra run sits on the
// line of the run it replaces (else zLine), moved `offsetM` toward the street. Pure; mutates runs.
// Verge items from passport.verge ({ kind, offsetM: [along, out], lengthM?, widthM?, heightM?,
// yawDeg? }) in the house frame: l along the item's own axis (the street unless yawDeg), w across.
export const VERGE_DEFAULTS = {
  slab: { l: 3, w: .35, h: .14 }, stone: { l: .4, w: .32, h: .22 }, board: { l: 1.8, w: .2, h: .04 }, heap: { l: 3, w: 2.4, h: .5 },
};
export function vergePlacements(p, zLine) {
  return (p.verge || []).map((v, k) => {
    const d = VERGE_DEFAULTS[v.kind];
    return { kind: v.kind, lx: v.offsetM[0], lz: zLine + v.offsetM[1], l: v.lengthM ?? d.l, w: v.widthM ?? d.w, h: v.heightM ?? d.h, yawDeg: v.yawDeg ?? 0, color: v.color ?? null, seed: hashString(`${p.id}-verge${k}`) };
  });
}

// Gate (and wicket first) on a run, from its x0 end (or run.gateStart).
function placeGates(run, gate) {
  const L = Math.hypot(run.x1 - run.x0, run.z1 - run.z0);
  const pat = { pattern: gate.pattern, patternColor: gate.patternColor, postColor: gate.postColor, material: gate.material ?? 'metal', ...(gate.top ? { top: gate.top } : {}), ...(gate.heightM ? { heightM: gate.heightM } : {}), ...(gate.railBreak === false ? { railBreak: false } : {}) };
  const wants = [];
  // gate.wicketSide ('left' | 'right' in the street view = house-local -x / +x): the ref shows
  // the wicket on that side of the gate (east/007 N); default: wicket first from the run start.
  const dir = Math.sign(run.x1 - run.x0) || 1;
  const wicketAfter = gate.wicketSide !== undefined && (gate.wicketSide === 'right') === (dir > 0);
  // gate.wicketColor: the ref shows the wicket in other boards than the gate (west/033 N brown plank door).
  const wc = gate.wicketColor ?? gate.color;
  if (gate.type === 'wicket') {
    wants.push({ type: 'wicket', width: gate.widthM ?? WICKET_WIDTH, color: gate.color, roofed: gate.roofed, ...pat });
  } else {
    if (gate.wicket && !wicketAfter) wants.push({ type: 'wicket', width: WICKET_WIDTH, color: wc, roofed: false, ...pat });
    // gate.widthM: the ref shows a wider (or narrower) gate than the type default (east/015 N 4.4 m double).
    wants.push({ type: gate.type, width: gate.widthM ?? GATE_WIDTH[gate.type] ?? 3, color: gate.color, roofed: gate.roofed, ...pat });
    if (gate.wicket && wicketAfter) wants.push({ type: 'wicket', width: WICKET_WIDTH, color: wc, roofed: false, ...pat });
  }
  let t = run.gateStart ?? .35;
  for (const g of wants) {
    if (t + g.width + .2 > L) { g.width = Math.max(0, L - t - .25); if (g.width < .9) break; }
    const u = (t + g.width / 2) / L;
    run.gates.push({ ...g, t: t + g.width / 2, lx: run.x0 + (run.x1 - run.x0) * u, lz: run.z0 + (run.z1 - run.z0) * u });
    t += g.width + (gate.pattern === 'vertical' ? .14 : .35);
  }
}

export function applyExtraRuns(runs, extras, { s0, s1, zLine }) {
  for (const x of extras) {
    const right = x.side === 'right';
    const inset = x.insetM ?? 0;
    let a = right ? s1 - inset - x.lengthM : s0 + inset, b = right ? s1 - inset : s0 + inset + x.lengthM;
    const street = runs.filter(r => (r.role === 'front' || r.role === 'yard') && Math.abs(r.z1 - r.z0) < .01);
    // Never through a gate: shrink the interval to stop short of any gate.
    for (const r of street) for (const g of r.gates || []) {
      const dir = Math.sign(r.x1 - r.x0) || 1;
      const gx = r.x0 + dir * g.t, g0 = gx - g.width / 2 - .2, g1 = gx + g.width / 2 + .2;
      if (right && g1 > a) a = Math.max(a, g1);
      if (!right && g0 < b) b = Math.min(b, g0);
    }
    if (b - a < .5) continue;
    const host = street.find(r => Math.min(r.x0, r.x1) <= (right ? b - .1 : a + .1) && Math.max(r.x0, r.x1) >= (right ? b - .1 : a + .1));
    const zHost = host ? host.z0 : zLine, z = zHost + (x.offsetM ?? 0);
    for (const r of x.keepLine ? [] : street) {
      const lo = Math.min(r.x0, r.x1), hi = Math.max(r.x0, r.x1);
      if (hi <= a || lo >= b) continue;
      const forward = r.x1 >= r.x0;
      // Keep the part outside [a, b] (one piece: extras start at a plot edge).
      const keep = right ? [lo, Math.min(hi, a)] : [Math.max(lo, b), hi];
      if (keep[1] - keep[0] < .3) { r.dead = true; continue; }
      // A trimmed start moves the run origin: the gate offset is measured from it.
      const shift = forward ? keep[0] - r.x0 : r.x0 - keep[1];
      if (r.gateStart !== undefined && shift > 0) r.gateStart = Math.max(.35, r.gateStart - shift);
      if (forward) { r.x0 = keep[0]; r.x1 = keep[1]; } else { r.x0 = keep[1]; r.x1 = keep[0]; }
    }
    for (let i = runs.length - 1; i >= 0; i--) if (runs[i].dead) runs.splice(i, 1);
    if (x.type === 'none') continue;
    // A run with a gate starts at the end nearer the house, so the gate sits next to it.
    const [x0, x1] = right || !x.gate ? [a, b] : [b, a];
    runs.push({
      x0, z0: z, x1, z1: z, type: x.type, color: x.color, color2: x.color2 ?? null, height: x.heightM ?? 1.5, role: 'extra', gates: [],
      picketTop: x.picketTop, gapM: x.picketGapM, diamonds: x.diamonds, braces: x.braces, postColor: x.postColor, capColor: x.capColor, extraGate: x.gate,
      // x.pattern: the ref shows this run in its own boards (east/033 N horizontal planks either side of the gate).
      ...(x.pattern ? { pattern: x.pattern } : {}),
    });
    if (x.returnEnd) {
      const xi = right ? a : b;
      runs.push({ x0: xi, z0: z, x1: xi, z1: zHost, type: x.type, color: x.color, color2: x.color2 ?? null, height: x.heightM ?? 1.5, role: 'return', gates: [], picketTop: x.picketTop, capColor: x.capColor });
    }
  }
  return runs;
}

// Sight lines from the street to each facade (round 4b check): from the nearest point of the
// street centreline to the middle of the facade, any street fence it crosses must be see-through
// (picket, lattice, mesh, metal rail) or no taller than FACADE_FENCE_MAX where it crosses, unless
// that plot's passport marks fence.hidesFacade. Returns [{ id, by, type, height }] offenders.
const SEE_THROUGH = new Set(['picket', 'lattice', 'mesh', 'metal-rail', 'poles']);
export function facadeBlockers(main, lines) {
  const out = [];
  const fences = main.plots.flatMap(p => p.fences.filter(f => f.role !== 'side' && f.role !== 'back' && f.role !== 'return').map(f => ({ f, owner: p })));
  for (const plot of main.plots) {
    const p = plot.passport;
    if (!p?.house || p.source === 'satellite') continue;
    const [fx, fz] = plot.frame.world(0, plot.zFacade + .05), near = nearestOnLines(fx, fz, lines);
    if (!near.point) continue;
    const [cx, cz] = near.point;
    for (const { f, owner } of fences) {
      if (SEE_THROUGH.has(f.type) || owner.passport?.fence?.hidesFacade) continue;
      const hit = segmentHit([cx, cz], [fx, fz], f.a, f.b);
      if (hit === null) continue;
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]), t = hit * len;
      if (f.gates.some(g => Math.abs(g.t - t) < g.width / 2)) continue; // seen over the gate leaves? gates are low-ish; skip
      const low = (f.lowSpans || []).find(([a, b]) => t >= a && t <= b);
      const height = low ? low[2] : f.height;
      if (height > FACADE_FENCE_MAX) out.push({ id: p.id, by: owner.id, type: f.type, height });
    }
  }
  return out;
}
// Parameter along c-d where segment a-b crosses it (0..1), else null.
function segmentHit(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const qp = [c[0] - a[0], c[1] - a[1]], t = (qp[0] * s[1] - qp[1] * s[0]) / den, u = (qp[0] * r[1] - qp[1] * r[0]) / den;
  return t > .02 && t < .98 && u >= 0 && u <= 1 ? u : null;
}
