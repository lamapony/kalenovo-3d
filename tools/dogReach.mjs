// Dog-only pockets with the dog's collision seals (src/life/dog/seal.js): same grid flood as
// tools/reach.mjs, the dog raster also gets the seal segments. Prints before/after totals.
// node tools/dogReach.mjs [--min-area 0.2] [--top 10] [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { segmentDistanceSq } from '../src/geo.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { collectFootprints, wayLines, planVillage, fenceColliders } from '../src/village/plan.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { resolveHouse, annexFootprint } from '../src/village/kit/spec.js';
import { colliderBounds, makeGrid, rasterize, flood, diffMasks, cluster } from './reachGrid.mjs';
import { sealGaps } from '../src/life/dog/seal.js';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const args = process.argv.slice(2), opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const minArea = Number(opt('min-area', .2)), topN = Number(opt('top', 10)), cell = .25;
const meta = read('public/data/meta.json'), osm = read('public/data/osm.geojson'), gba = read('public/data/buildings-gba.geojson'), doc = read('data/main-street-houses.json');
let features = alignStreet(osm.features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const passports = loadPassports(doc), lines = streetLines(features, meta, doc.street);
const footprints = collectFootprints(features, gba.features, meta);
const main = layoutMainStreet(passports, meta, lines, { footprints });
const skipGba = new Set(passports.map(p => p.footprintIndex).filter(i => i !== null));
const plan = planVillage({ footprints, lines: wayLines(features, meta), halfSize: meta.halfSizeM, seed: 83, reserved: main.reserved, skipGba, reservedFences: main.colliders });
const extraRects = [];
for (const plot of main.plots) {
  if (!plot.house) continue;
  const af = annexFootprint(resolveHouse(plot.passport), plot.yardSide ?? 1);
  if (!af) continue;
  const [x, z] = plot.frame.world((af.x0 + af.x1) / 2, (af.z0 + af.z1) / 2);
  extraRects.push({ x, z, w: af.w, d: af.d, angle: plot.frame.angle, kind: 'annex', id: `${plot.passport.id}-annex` });
}
const rects = [...plan.rects, ...main.rects, ...extraRects], fences = [...fenceColliders(plan.plots), ...main.colliders];
const t0 = performance.now(), seals = sealGaps(rects, fences), sealMs = performance.now() - t0;
const bounds = colliderBounds(rects, fences), grid = makeGrid(bounds, cell);
const walker = flood(grid, rasterize(grid, rects, fences, .45, .35), meta.defaultSpawn);
const result = { seals: seals.length, sealMs: Math.round(sealMs) };
for (const [name, dogFences] of [['before', fences], ['after', [...fences, ...seals]]]) {
  const dog = flood(grid, rasterize(grid, rects, dogFences, .28, .28), meta.defaultSpawn);
  const pockets = cluster(grid, diffMasks(dog.mask, walker.mask), meta).filter(p => p.area >= minArea);
  const total = pockets.reduce((s, p) => s + p.area, 0);
  result[name] = { pockets: pockets.length, area: +total.toFixed(2), over100: pockets.filter(p => p.area >= 100).length, top: pockets.slice(0, topN).map(p => ({ area: p.area, x: +p.centroid.x.toFixed(1), z: +p.centroid.z.toFixed(1) })) };
  console.log(`${name}: ${pockets.length} dog-only pockets >= ${minArea} m², ${total.toFixed(1)} m²; >= 100 m²: ${result[name].over100}`);
  for (const p of result[name].top) console.log(`  ${p.area.toFixed(1)} m² at ${p.x}, ${p.z}`);
}
console.log(`${seals.length} seal segments in ${result.sealMs} ms`);
if (opt('json')) writeFileSync(opt('json'), JSON.stringify(result, null, 1));
