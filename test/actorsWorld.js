// Real village data for the actor tests, prepared exactly as in main.js and tools/reach.mjs:
// lane graph, house rects (generic plan, passport houses, annexes, the Школьная–Таёжная lane) and fence segments.
import fs from 'node:fs';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { collectFootprints, wayLines, planVillage, fenceColliders } from '../src/village/plan.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { resolveHouse, annexFootprint } from '../src/village/kit/spec.js';
import { roadWays, buildLaneGraph } from '../src/life/graph/laneGraph.js';
import { loadLane, layoutLane } from '../src/village/lane.js';

const read = f => JSON.parse(fs.readFileSync(new URL(f, import.meta.url)));
export const meta = read('../public/data/meta.json');
const osmDoc = read('../public/data/osm.geojson'), gba = read('../public/data/buildings-gba.geojson'), doc = read('../data/main-street-houses.json');
const lane = layoutLane(loadLane(read('../data/shkolnaya-tayozhnaya-lane.json')), meta);
let features = alignStreet(osmDoc.features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
export const osm = { features };
export const graph = buildLaneGraph(roadWays(features, meta), { halfSize: meta.halfSizeM });
const passports = loadPassports(doc), lines = streetLines(features, meta, doc.street);
const footprints = collectFootprints(features, gba.features, meta);
const main = layoutMainStreet(passports, meta, lines, { footprints });
const skipGba = new Set(passports.map(p => p.footprintIndex).filter(i => i !== null));
const plan = planVillage({ footprints, lines: wayLines(features, meta), halfSize: meta.halfSizeM, seed: 83, reserved: [...main.reserved, ...lane.reserved], skipGba, reservedFences: [...main.colliders, ...lane.colliders] });
const extra = [];
for (const plot of main.plots) {
  if (!plot.house) continue;
  const af = annexFootprint(resolveHouse(plot.passport), plot.yardSide ?? 1);
  if (!af) continue;
  const [x, z] = plot.frame.world((af.x0 + af.x1) / 2, (af.z0 + af.z1) / 2);
  extra.push({ x, z, w: af.w, d: af.d, angle: plot.frame.angle, kind: 'annex' });
}
export const rects = [...plan.rects, ...main.rects, ...lane.rects, ...extra];
export const fences = [...fenceColliders(plan.plots), ...main.colliders, ...lane.colliders];
export const spawn = meta.defaultSpawn;
export const view = { x: spawn.x, z: spawn.z, fx: -Math.sin(1.75), fz: -Math.cos(1.75) };
