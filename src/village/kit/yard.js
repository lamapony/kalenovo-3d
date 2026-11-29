// Pure yard content for the main-street plots (no three.js): only what a source shows. Barns
// where OSM/GBA footprints show buildings inside the plot; no random beds, banyas, sheds,
// woodpiles, greenhouses, outhouses or garden trees (those come from the passport). Everything is in the plot's house frame (x along the street,
// +z toward the street) as axis-aligned rects {x, z, w, d}; nothing overlaps the house, its
// annex, the passport outbuildings, the front garden or another item, and all stays inside
// the plot.
import { randomGenerator } from '../../geo.js';

export const YARD_SIZES = {
  banya: [3.4, 3.8], shed: [2.8, 2.4], woodpile: [3.6, 1.0], outhouse: [1.2, 1.3],
  greenhouse: [3, 6], appleTree: [2.6, 2.6], shrub: [1.8, 1.8], birch: [1.2, 1.2],
};
const MARGIN = .7; // clear space kept around buildings and between items

export const rectOverlap = (a, b, m = 0) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + m && Math.abs(a.z - b.z) < (a.d + b.d) / 2 + m;
export const rectInside = (r, box, m = 0) =>
  r.x - r.w / 2 >= box.x0 + m && r.x + r.w / 2 <= box.x1 - m && r.z - r.d / 2 >= box.z0 + m && r.z + r.d / 2 <= box.z1 - m;

// plot: { s0, s1, zBack, zFacade, garden, yardSide, seed }
// blockers: local rects already taken (house incl. a 1 m apron, annex, passport outbuildings).
// kinds: passport outbuilding kinds present (a passport barn means no footprint barns).
// observed: local rects {x, z, w, d} of mapped/detected buildings in the plot (become barns).
export function yardLayout(plot, blockers = [], { kinds = [], observed = [] } = {}) {
  const random = randomGenerator((plot.seed ^ 0x6a09e667) >>> 0 || 1);
  const box = { x0: plot.s0 + .4, x1: plot.s1 - .4, z0: plot.zBack + .4, z1: plot.zFacade - .2 };
  const items = [];
  const taken = () => [...blockers, ...items];
  const free = (r, m = MARGIN) => rectInside(r, box) && !taken().some(b => rectOverlap(b, r, m));
  const back = blockers.find(b => b.kind === 'house');
  const houseBack = back ? back.z - back.d / 2 : plot.zFacade - 6;
  const behind = { x0: box.x0, x1: box.x1, z0: box.z0, z1: Math.min(houseBack - .8, box.z1) };
  const depth = behind.z1 - behind.z0, width = box.x1 - box.x0;
  if (depth < 3 || width < 4) return items;

  // 0. Barns only where a source shows a building: `observed` are OSM / GlobalBuildingAtlas
  // footprints inside the plot (local rects, see layout.js). No barn is placed at random. A
  // footprint over the house is cut back to the part behind or beside it; what does not fit
  // the dvor is dropped.
  const house = back;
  for (const o of kinds.includes('barn') ? [] : observed) {
    let x0 = Math.max(o.x - o.w / 2, box.x0 + .1), x1 = Math.min(o.x + o.w / 2, box.x1 - .1);
    let z0 = Math.max(o.z - o.d / 2, box.z0 + .1), z1 = Math.min(o.z + o.d / 2, box.z1 - .1);
    if (house) {
      const h0 = house.x - house.w / 2 - .5, h1 = house.x + house.w / 2 + .5, hb = house.z - house.d / 2 - .5, hf = house.z + house.d / 2 + .5;
      if (x0 < h1 && x1 > h0 && z0 < hf && z1 > hb) {
        // Keep the largest piece: behind the house, or beside it on either side.
        const cuts = [[x0, x1, z0, Math.min(z1, hb)], [Math.max(x0, h1), x1, z0, z1], [x0, Math.min(x1, h0), z0, z1]];
        [x0, x1, z0, z1] = cuts.reduce((a, c) => ((c[1] - c[0]) * (c[3] - c[2]) > (a[1] - a[0]) * (a[3] - a[2]) ? c : a));
      }
    }
    const w = x1 - x0, d = z1 - z0;
    if (w < 2.4 || d < 2.4) continue;
    const r = {
      kind: 'barn', x: (x0 + x1) / 2, z: (z0 + z1) / 2, w, d, observed: true,
      roof: w * d < 20 ? 'shed' : 'gable', seed: Math.floor(random() * 1e6), metal: random() < .25, shade: .62 + random() * .2,
    };
    if (free(r, .4)) items.push(r);
  }
  // Nothing else is placed at random: beds, greenhouses, banyas, sheds, woodpiles, outhouses and
  // garden trees on these plots come only from the passport (outbuildings, trees), i.e. from what
  // the street imagery shows. The vegetable gardens behind are the land-cover strips.
  return items;
}

// Which yard items stop a walker (soft items and trees do not).
export const SOLID_YARD = new Set(['barn', 'banya', 'shed', 'greenhouse', 'outhouse', 'woodpile']);
