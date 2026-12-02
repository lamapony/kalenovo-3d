// Lane graph of the model roads: node lat/lon list, summary, optional JSON and a plan-view PNG.
// node tools/lanes.mjs [--json out.json] [--png out.png] [--crop x0,z0,x1,z1] [--mpp metres-per-pixel] [--tolerance 3]
// PNG: drawn road widths grey, forward lanes (a -> b) orange, backward lanes blue, junction connectors
// green; nodes: junction yellow, portal magenta, dead end red, same-road joint grey. North is up.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { roadWays, buildLaneGraph, summary, nextEdges, connector } from '../src/life/graph/laneGraph.js';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i++) {
  const key = args[i];
  if (!['--json', '--png', '--crop', '--mpp', '--tolerance'].includes(key) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Invalid option: ${key}`);
  options[key.slice(2)] = args[++i];
}
const number = (key, fallback) => {
  if (options[key] === undefined) return fallback;
  const v = Number(options[key]);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid --${key}`);
  return v;
};

// Features prepared as in main.js.
const meta = read('public/data/meta.json'), osm = read('public/data/osm.geojson'), doc = read('data/main-street-houses.json');
let features = alignStreet(osm.features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const ways = roadWays(features, meta);
const graph = buildLaneGraph(ways, { halfSize: meta.halfSizeM, tolerance: number('tolerance', 3) });

const latLon = (x, z) => [meta.centerLat - z / meta.metersPerDegLat, meta.centerLon + x / meta.metersPerDegLon];
const kind = n => (n.portal ? 'portal' : n.deadEnd ? 'dead end' : n.edges.length >= 3 ? 'junction' : 'joint');
const nodes = graph.nodes.map(n => {
  const [lat, lon] = latLon(n.x, n.z);
  return { id: n.id, kind: kind(n), x: +n.x.toFixed(2), z: +n.z.toFixed(2), lat: +lat.toFixed(7), lon: +lon.toFixed(7), edges: n.edges };
});
const edges = graph.edges.map(e => ({ id: e.id, ways: e.ways, name: e.name, highway: e.highway, cls: e.cls, width: e.width, laneOffset: e.laneOffset, length: +e.length.toFixed(1), a: e.a, b: e.b }));
const sum = summary(graph);

console.log(`Lane graph: ${sum.nodes} nodes, ${sum.edges} edges, ${sum.junctions} junctions, ${sum.portals} portals, ${sum.deadEnds} dead ends, ${sum.totalKm} km (${Object.entries(sum.km).map(([k, v]) => `${k} ${v} km`).join(', ')})`);
for (const n of nodes) console.log(`node ${String(n.id).padStart(2)} ${n.kind.padEnd(8)} ${n.lat.toFixed(7)}, ${n.lon.toFixed(7)}  (x ${n.x}, z ${n.z})  edges ${n.edges.join(',')}`);
for (const e of edges) console.log(`edge ${String(e.id).padStart(2)} ${String(e.a).padStart(2)} -> ${String(e.b).padEnd(2)} ${e.cls.padEnd(7)} ${String(e.width).padStart(2)} m, lane ${e.laneOffset} m, ${String(e.length).padStart(7)} m  ${e.name || e.highway}  ${e.ways.join(' + ')}`);

if (options.json) writeFileSync(options.json, `${JSON.stringify({ summary: sum, nodes, edges }, null, 1)}\n`);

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

function png(path) {
  let x0, z0, x1, z1;
  if (options.crop) {
    [x0, z0, x1, z1] = options.crop.split(',').map(Number);
    if (![x0, z0, x1, z1].every(Number.isFinite) || x1 <= x0 || z1 <= z0) throw new Error('Expected --crop x0,z0,x1,z1');
  } else {
    const xs = graph.nodes.map(n => n.x).concat(graph.edges.flatMap(e => e.pts.map(p => p[0])));
    const zs = graph.nodes.map(n => n.z).concat(graph.edges.flatMap(e => e.pts.map(p => p[1])));
    [x0, z0, x1, z1] = [Math.min(...xs) - 30, Math.min(...zs) - 30, Math.max(...xs) + 30, Math.max(...zs) + 30];
  }
  const mpp = number('mpp', Math.max((x1 - x0) / 3000, (z1 - z0) / 3000, .05));
  const w = Math.ceil((x1 - x0) / mpp), h = Math.ceil((z1 - z0) / mpp), rgb = Buffer.alloc(w * h * 3, 236);
  const dot = (px, pz, r, color) => {
    const cx = (px - x0) / mpp, cy = (pz - z0) / mpp, rr = Math.max(.5, r / mpp);
    for (let y = Math.floor(cy - rr); y <= Math.ceil(cy + rr); y++) for (let x = Math.floor(cx - rr); x <= Math.ceil(cx + rr); x++) {
      if (x < 0 || y < 0 || x >= w || y >= h || (x - cx) ** 2 + (y - cy) ** 2 > rr * rr) continue;
      rgb.set(color, (y * w + x) * 3);
    }
  };
  // Polyline of half width r metres (at least one pixel).
  const line = (pts, r, color) => {
    const step = Math.max(mpp, r) / 2;
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
      for (let k = 0; k <= n; k++) dot(ax + (bx - ax) * k / n, az + (bz - az) * k / n, r, color);
    }
  };
  const thin = Math.max(.2, mpp * .7);
  for (const way of ways) line(way.points, way.width / 2, [196, 196, 196]);
  for (const e of graph.edges) {
    for (const dir of ['fwd', 'bwd']) {
      line(e.lanes[dir], thin, dir === 'fwd' ? [235, 100, 20] : [20, 150, 235]);
      for (const next of nextEdges(graph, e.id, dir)) line(connector(graph, e.id, dir, next.edge, next.dir).pts, thin * .8, [70, 190, 40]);
      // Arrow ticks every 15 m: a short dot trail ahead of a bigger dot shows the travel direction.
      const lane = e.lanes[dir];
      for (let s = 7.5; s < e.length; s += 15) {
        const i = Math.min(lane.length - 2, Math.round(s / e.ds));
        dot(...lane[i + 1], thin * 2.5, dir === 'fwd' ? [160, 60, 0] : [0, 90, 170]);
      }
    }
  }
  const colors = { junction: [235, 190, 0], portal: [200, 40, 220], 'dead end': [220, 20, 20], joint: [120, 120, 120] };
  for (const n of nodes) dot(n.x, n.z, Math.max(2.5, 6 * mpp), colors[n.kind]);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const header = Buffer.alloc(13); header.writeUInt32BE(w); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  console.log(`PNG ${w}x${h}, ${mpp.toFixed(3)} m/px: ${path}`);
}
if (options.png) png(options.png);
