import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toLocal, segmentDistanceSq } from '../src/geo.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { roadWays, buildLaneGraph, summary, nextEdges, randomRoute, MAIN_STREET } from '../src/life/graph/laneGraph.js';

// Features prepared exactly as in main.js.
const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = read('meta.json');
let features = read('osm.geojson').features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const ways = roadWays(features, meta);
const graph = buildLaneGraph(ways, { halfSize: meta.halfSizeM });

const nodeNear = ([x, z], r = 1) => graph.nodes.find(n => Math.hypot(n.x - x, n.z - z) < r);
const waysAt = node => node.edges.flatMap(id => graph.edges[id].ways).sort();
const edgesOf = id => graph.edges.filter(e => e.ways.includes(id));

test('real roads: 9 road lines from the 10 OSM road ways (way/55906922 lies outside the tile)', () => {
  assert.equal(ways.length, 9);
  assert.ok(!ways.some(w => w.id === 'way/55906922'));
  assert.ok(ways.every(w => w.kind === 'road'));
  // way/327960006 ends in the observed east/001 mouth after alignWayEnd.
  assert.ok(ways.find(w => w.id === 'way/327960006').asphaltEndM > 0);
});

test('real topology: counts and lengths per surface', () => {
  const s = summary(graph);
  // 4 junctions + 5 portals + 3 dead ends; the other two OSM joints of the main street (east of the
  // mouth and at x -1498) are same-road joints merged into single edges.
  assert.deepEqual({ nodes: s.nodes, edges: s.edges, junctions: s.junctions, portals: s.portals, deadEnds: s.deadEnds },
    { nodes: 12, edges: 10, junctions: 4, portals: 5, deadEnds: 3 });
  // Main street (asphalt) 2162 + 448 + 336 m of the three OSM ways inside the tile; the rest is dirt.
  assert.ok(Math.abs(s.km.asphalt - 2.946) < .005, `asphalt ${s.km.asphalt}`);
  assert.ok(Math.abs(s.km.dirt - 6.576) < .005, `dirt ${s.km.dirt}`);
  assert.ok(graph.edges.filter(e => e.cls === 'asphalt').every(e => e.name === MAIN_STREET && e.width === 10));
});

test('real junctions: school corner, east/001 mouth, spawn T, and the north lane T', () => {
  // School corner: the residential road from the east and two tertiary roads share an OSM end vertex.
  const school = nodeNear(toLocal(107.1192529, 51.7590082, meta));
  assert.deepEqual(waysAt(school), ['way/327960005', 'way/327960007', 'way/327960008']);
  // East/001: the road from the south ends in the observed mouth, on the main street axis, which
  // splits the main street there; its OSM joint with way/1246237417 (8 m east) is merged away.
  const [lat, lon] = doc.junctionMouth.points.at(-1);
  const mouth = nodeNear(toLocal(lon, lat, meta), .5);
  assert.ok(mouth, 'node at the junction mouth');
  assert.equal(mouth.edges.length, 3);
  const mains = mouth.edges.map(id => graph.edges[id]).filter(e => e.name === MAIN_STREET);
  assert.equal(mains.length, 2);
  assert.ok(mains.some(e => e.ways.includes('way/1246237417')) && mains.some(e => e.ways.includes('way/327960004')));
  assert.ok(mouth.edges.some(id => graph.edges[id].ways.includes('way/327960006')));
  // Through traffic along the main street goes straight on at the mouth.
  const west = mains.find(e => e.ways.includes('way/327960004'));
  const intoMouth = west.b === mouth.id ? 'fwd' : 'bwd';
  const on = nextEdges(graph, west.id, intoMouth);
  assert.equal(on.length, 2);
  assert.ok(Math.abs(on.find(o => graph.edges[o.edge].name === MAIN_STREET).turn) < .35);
  // Spawn T: the tertiary road from the school corner ends at an interior vertex of the main street
  // (meta.defaultSpawn), so the main street is split there too.
  const spawn = nodeNear([meta.defaultSpawn.x, meta.defaultSpawn.z]);
  assert.deepEqual(waysAt(spawn), ['way/1246237418', 'way/327960004', 'way/327960004', 'way/327960007']);
  assert.equal(spawn.edges.length, 3);
  assert.equal(spawn.edges.filter(id => graph.edges[id].name === MAIN_STREET).length, 2);
  assert.ok(spawn.edges.some(id => graph.edges[id].ways.includes('way/327960007')));
  // North T: way/327960008 starts on an interior vertex of the residential way/327960009.
  const north = nodeNear(toLocal(107.1171672, 51.7603502, meta));
  assert.equal(north.edges.length, 3);
  assert.deepEqual(waysAt(north), ['way/327960008', 'way/327960009', 'way/327960009']);
  assert.equal(graph.nodes.filter(n => n.edges.length >= 3).length, 4);
});

test('real portals and dead ends', () => {
  const portalWays = graph.nodes.filter(n => n.portal).map(n => waysAt(n)[0]).sort();
  // way/327959387 crosses the south-west corner of the tile (two portals, no link to the village
  // inside the tile); the main street leaves west, the residential road east, the tertiary road south-east.
  assert.deepEqual(portalWays, ['way/1246237418', 'way/327959387', 'way/327959387', 'way/327960005', 'way/327960006']);
  for (const n of graph.nodes.filter(n => n.portal)) assert.ok(Math.max(Math.abs(n.x), Math.abs(n.z)) > meta.halfSizeM - 11);
  // Both ends of the residential way/327960009 and the east end of the main street (way/1246237417
  // stops there in OSM) are inside the tile.
  const deadWays = graph.nodes.filter(n => n.deadEnd).map(n => waysAt(n)[0]).sort();
  assert.deepEqual(deadWays, ['way/1246237417', 'way/327960009', 'way/327960009']);
});

test('real connectivity: the village roads are one component, way/327959387 is apart', () => {
  const seen = new Set([graph.edges.find(e => e.name === MAIN_STREET).a]), queue = [...seen];
  while (queue.length) {
    const n = queue.pop();
    for (const id of graph.nodes[n].edges) for (const m of [graph.edges[id].a, graph.edges[id].b]) if (!seen.has(m)) { seen.add(m); queue.push(m); }
  }
  assert.equal(seen.size, graph.nodes.length - 2);
  assert.ok(edgesOf('way/327959387').every(e => !seen.has(e.a) && !seen.has(e.b)));
  const r = randomRoute(graph, 11, edgesOf('way/327960007')[0].id, 'fwd', 3000);
  assert.ok(r.length >= 3000 || r.end === 'portal');
});

test('real lanes: inside the drawn road, right of travel, never stepping back', () => {
  const lineDist = (p, pts) => Math.sqrt(Math.min(...pts.slice(1).map((b, i) => segmentDistanceSq(p[0], p[1], pts[i], b))));
  for (const e of graph.edges) {
    const source = ways.filter(w => e.ways.includes(w.id)).map(w => w.points);
    for (const dir of ['fwd', 'bwd']) {
      const lane = e.lanes[dir], axis = dir === 'fwd' ? e.pts : e.pts.slice().reverse();
      for (let i = 0; i < lane.length; i++) {
        const p = lane[i];
        assert.ok(Math.min(...source.map(pts => lineDist(p, pts))) < e.width / 2 - .5, `edge ${e.id} ${dir} lane leaves the road`);
        if (!i) continue;
        const ax = axis[i][0] - axis[i - 1][0], az = axis[i][1] - axis[i - 1][1];
        assert.ok((lane[i][0] - lane[i - 1][0]) * ax + (lane[i][1] - lane[i - 1][1]) * az > 0, `edge ${e.id} ${dir} steps back`);
        // Right of travel: (-az, ax) is the right-hand normal with x east, z south.
        assert.ok((p[0] - axis[i][0]) * -az + (p[1] - axis[i][1]) * ax > 0, `edge ${e.id} ${dir} not on the right`);
      }
    }
  }
});
