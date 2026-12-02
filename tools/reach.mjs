import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { segmentDistanceSq } from '../src/geo.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { collectFootprints, wayLines, planVillage, fenceColliders } from '../src/village/plan.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { resolveHouse, annexFootprint } from '../src/village/kit/spec.js';
import { colliderBounds, makeGrid, rasterize, flood, diffMasks, cluster } from './reachGrid.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i++) {
  const key = args[i];
  if (!['--cell', '--bounds', '--min-area', '--png', '--crop', '--json'].includes(key) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Invalid option: ${key}`);
  options[key.slice(2)] = args[++i];
}
const tuple = value => {
  const a = value.split(',').map(Number);
  if (a.length !== 4 || !a.every(Number.isFinite) || a[2] <= a[0] || a[3] <= a[1]) throw new Error('Expected x0,z0,x1,z1');
  return a;
};
const cell = options.cell === undefined ? .25 : Number(options.cell), minArea = options['min-area'] === undefined ? .2 : Number(options['min-area']);
if (!Number.isFinite(minArea) || minArea < 0) throw new Error('Invalid minimum area');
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
const bounds = options.bounds ? tuple(options.bounds) : colliderBounds(rects, fences);
const grid = makeGrid(bounds, cell);
const walkerBlocked = rasterize(grid, rects, fences, .45, .35), dogBlocked = rasterize(grid, rects, fences, .28, .28);
const walker = flood(grid, walkerBlocked, meta.defaultSpawn), dog = flood(grid, dogBlocked, meta.defaultSpawn);
const diff = diffMasks(dog.mask, walker.mask);
const allPockets = cluster(grid, diff, meta), pockets = allPockets.filter(p => p.area >= minArea);
const plots = [...plan.plots, ...main.plots].filter(p => p.house);
for (const p of pockets.slice(0, 25)) {
  let nearest = null, distance = Infinity;
  for (const plot of plots) {
    const d = Math.hypot(p.centroid.x - plot.house.x, p.centroid.z - plot.house.z);
    if (d < distance) { distance = d; nearest = plot; }
  }
  p.nearest = nearest ? { id: nearest.id, distance } : null;
  const { x, z } = p.centroid;
  let fenceDistance = Infinity, endDistance = Infinity, wallDistance = Infinity;
  for (const f of fences) {
    fenceDistance = Math.min(fenceDistance, Math.sqrt(segmentDistanceSq(x, z, f.a, f.b)));
    endDistance = Math.min(endDistance, Math.hypot(x - f.a[0], z - f.a[1]), Math.hypot(x - f.b[0], z - f.b[1]));
  }
  for (const r of rects) wallDistance = Math.min(wallDistance, Math.max(0, Math.hypot(x - r.x, z - r.z) - Math.hypot(r.w, r.d) / 2));
  p.guess = endDistance < 2 && wallDistance < 2 ? 'Possible fence-end and building clearance'
    : endDistance < 2 ? 'Possible narrow fence opening or gate bay'
      : fenceDistance < 2 ? 'Possible narrow space along fence'
        : wallDistance < 2 ? 'Possible narrow space near building' : 'Inspect access route and surrounding colliders';
}
const area = count => (count * cell * cell).toFixed(2);
const total = pockets.reduce((sum, p) => sum + p.area, 0);
const boundsUsed = [grid.x0, grid.z0, grid.x0 + grid.width * cell, grid.z0 + grid.height * cell];
const summary = [`Grid: ${grid.width} x ${grid.height} (${cell} m cells), bounds ${boundsUsed.map(n => n.toFixed(2)).join(', ')} m; default padding 40 m`,
  `Walker reachable: ${area(walker.count)} m²; dog reachable: ${area(dog.count)} m²`,
  `Dog-only pockets >= ${minArea} m²: ${pockets.length}, ${total.toFixed(2)} m² (all ${allPockets.length}, ${allPockets.reduce((s, p) => s + p.area, 0).toFixed(2)} m²)`,
  `Spawn walker: ${walker.x.toFixed(2)}, ${walker.z.toFixed(2)}${walker.moved ? ' (nearest free cell)' : ''}; dog: ${dog.x.toFixed(2)}, ${dog.z.toFixed(2)}${dog.moved ? ' (nearest free cell)' : ''}`,
  'Grid approximates point collision at cell centers; 8-connected paths may cross blocked corners. Results are not a movement simulation.',
  ...pockets.slice(0, 25).map((p, i) => `${i + 1}. ${p.area.toFixed(2)} m² at ${p.centroid.x.toFixed(2)}, ${p.centroid.z.toFixed(2)}; ${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}; nearest plot ${p.nearest?.id ?? 'unknown'} (${p.nearest?.distance.toFixed(1) ?? '?'} m). ${p.guess}.`)];
console.log(summary.join('\n'));
if (options.json) writeFileSync(options.json, JSON.stringify({ grid, bounds: boundsUsed, walker: { count: walker.count, spawn: { x: walker.x, z: walker.z, moved: walker.moved } }, dog: { count: dog.count, spawn: { x: dog.x, z: dog.z, moved: dog.moved } }, minArea, totalArea: total, pockets }, null, 2) + '\n');

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([len, name, data, crc]);
}
function png(path, crop) {
  const [x0, z0, x1, z1] = crop || boundsUsed;
  const left = Math.max(0, Math.floor((x0 - grid.x0) / cell)), top = Math.max(0, Math.floor((z0 - grid.z0) / cell));
  const right = Math.min(grid.width, Math.ceil((x1 - grid.x0) / cell)), bottom = Math.min(grid.height, Math.ceil((z1 - grid.z0) / cell));
  if (right <= left || bottom <= top) throw new Error('Crop does not overlap grid');
  const scale = Math.max(1, Math.ceil((right - left) / 4000), Math.ceil((bottom - top) / 4000));
  const w = Math.ceil((right - left) / scale), h = Math.ceil((bottom - top) / scale), raw = Buffer.alloc((w * 3 + 1) * h);
  const sx = Math.floor((walker.start % grid.width - left) / scale), sy = Math.floor((Math.floor(walker.start / grid.width) - top) / scale);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = Math.min(bottom - 1, top + y * scale) * grid.width + Math.min(right - 1, left + x * scale);
    const color = (x - sx) ** 2 + (y - sy) ** 2 <= 9 ? [36, 110, 255] : diff[k] ? [220, 48, 42] : walker.mask[k] ? [78, 159, 92] : dogBlocked[k] ? [48, 48, 48] : [190, 190, 190];
    const offset = y * (w * 3 + 1) + 1 + x * 3; raw.set(color, offset);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(w); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
  writeFileSync(path, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
if (options.png) png(options.png, options.crop ? tuple(options.crop) : null);
