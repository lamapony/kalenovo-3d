import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLaneGraph, sampleLane, samplePath, nearestOnGraph, nextEdges, connector, randomRoute, summary, laneOffsetFor, LANE_OFFSETS } from '../src/life/graph/laneGraph.js';

const road = (points, extra = {}) => ({ points, width: 5, kind: 'road', highway: 'residential', ...extra });
const close = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, msg ?? `${a} vs ${b}`);
const degree = (g, n) => g.nodes[n].edges.length;
const junctions = g => g.nodes.filter(n => n.edges.length >= 3);

test('lane offsets by road width', () => {
  assert.deepEqual(LANE_OFFSETS, { 10: 2.4, 7: 1.8, 5: 1.2 });
  assert.equal(laneOffsetFor(10), 2.4);
  assert.equal(laneOffsetFor(7), 1.8);
  assert.equal(laneOffsetFor(5), 1.2);
  assert.equal(laneOffsetFor(4.5), 1.08);
});

test('straight road: one edge, two dead ends, resampled about every 2 m, right-hand lanes', () => {
  const g = buildLaneGraph([road([[0, 0], [100, 0]], { width: 10, name: 'улица Толстихина' })]);
  assert.equal(g.nodes.length, 2);
  assert.equal(g.edges.length, 1);
  const e = g.edges[0];
  assert.equal(e.cls, 'asphalt');
  assert.equal(e.laneOffset, 2.4);
  close(e.length, 100);
  assert.equal(e.pts.length, 51);
  assert.ok(g.nodes.every(n => n.deadEnd && !n.portal));
  // Eastbound (a -> b) drives on the south side (+z is south): right of travel.
  const [na, nb] = [g.nodes[e.a], g.nodes[e.b]];
  assert.ok(na.x < nb.x);
  for (const p of e.lanes.fwd) close(p[1], 2.4);
  for (const p of e.lanes.bwd) close(p[1], -2.4);
  assert.deepEqual(e.lanes.bwd[0].map(Math.round), [100, -2]);
  assert.equal(summary(g).km.asphalt, .1);
});

test('right-hand traffic on a northbound polyline with a bend', () => {
  // North is -z: travelling north the right-hand side is east (+x).
  const g = buildLaneGraph([road([[0, 0], [0, -60], [40, -100]], { width: 7, highway: 'tertiary' })]);
  const e = g.edges[0];
  assert.equal(e.cls, 'dirt');
  const f = sampleLane(e, 'fwd', 20), b = sampleLane(e, 'bwd', e.length - 20);
  close(f.x, 1.8, 1e-6); close(f.z, -20, 1e-6);
  close(b.x, -1.8, 1e-6); close(b.z, -20, 1e-6);
  // Heading: direction (sin h, cos h); north (0, -1) is h = ±pi, south is 0.
  close(Math.abs(f.heading), Math.PI, 1e-6);
  close(b.heading, 0, 1e-6);
  // The bend turns right for the northbound lane (north to north-east): negative curvature,
  // left for the southbound lane.
  const bendF = sampleLane(e, 'fwd', 60), bendB = sampleLane(e, 'bwd', e.length - 60);
  assert.ok(bendF.curvature < 0, `fwd curvature ${bendF.curvature}`);
  assert.ok(bendB.curvature > 0, `bwd curvature ${bendB.curvature}`);
  // Lanes never step backwards at the bend (fillet radius above the offset).
  for (const dir of ['fwd', 'bwd']) {
    const lane = e.lanes[dir], axis = dir === 'fwd' ? e.pts : e.pts.slice().reverse();
    for (let i = 1; i < lane.length; i++) {
      const dot = (lane[i][0] - lane[i - 1][0]) * (axis[i][0] - axis[i - 1][0]) + (lane[i][1] - lane[i - 1][1]) * (axis[i][1] - axis[i - 1][1]);
      assert.ok(dot > 0);
    }
  }
});

test('X junction: four arm ends 1 to 3 m apart glue into one node', () => {
  const g = buildLaneGraph([
    road([[-100, 0], [-1.5, 0]]), road([[100, 0], [2, .5]]),
    road([[0, -100], [.5, -1]]), road([[0, 100], [-.4, 2.6]]),
  ]);
  assert.equal(g.edges.length, 4);
  assert.equal(junctions(g).length, 1);
  const j = junctions(g)[0];
  assert.equal(degree(g, j.id), 4);
  assert.ok(Math.hypot(j.x, j.z) < 3);
  assert.equal(g.nodes.filter(n => n.deadEnd).length, 4);
  // Every arm ends exactly at the node.
  for (const e of g.edges) {
    const end = e.a === j.id ? e.pts[0] : e.pts[e.pts.length - 1];
    assert.deepEqual(end, [j.x, j.z]);
  }
});

test('X junction of two through roads crossing in their interiors splits both', () => {
  const g = buildLaneGraph([road([[-100, 0], [100, 0]]), road([[0, -100], [0, 100]])]);
  assert.equal(g.edges.length, 4);
  assert.equal(junctions(g).length, 1);
  const j = junctions(g)[0];
  close(j.x, 0); close(j.z, 0);
});

test('T junction: a stem ending 1 to 3 m short of a through road splits it at the projection', () => {
  for (const gap of [1, 2, 3]) {
    const g = buildLaneGraph([road([[-100, 0], [100, 0]], { width: 10, name: 'main' }), road([[0, 100], [3, gap]])]);
    assert.equal(g.edges.length, 3, `gap ${gap}`);
    const j = junctions(g)[0];
    // The node keeps the through road axis exact.
    close(j.x, 3); close(j.z, 0);
    const through = g.edges.filter(e => e.name === 'main');
    assert.equal(through.length, 2);
    close(through.reduce((s, e) => s + e.length, 0), 200, 1e-6);
  }
  // Beyond the tolerance it stays apart.
  const far = buildLaneGraph([road([[-100, 0], [100, 0]]), road([[0, 100], [0, 3.5]])]);
  assert.equal(far.edges.length, 2);
  assert.equal(junctions(far).length, 0);
});

test('T junction where a way end touches the interior exactly (shared OSM vertex)', () => {
  const g = buildLaneGraph([road([[-100, 0], [-20, 0], [100, 0]]), road([[-20, -80], [-20, 0]])]);
  assert.equal(g.edges.length, 3);
  const j = junctions(g)[0];
  close(j.x, -20); close(j.z, 0);
});

test('way ends 2 m apart: same road merges into one edge, a different road keeps a joint', () => {
  const sameRoad = buildLaneGraph([road([[0, 0], [50, 0]], { name: 'a' }), road([[52, 0], [100, 0]], { name: 'a' })]);
  assert.equal(sameRoad.edges.length, 1);
  assert.equal(sameRoad.nodes.length, 2);
  assert.deepEqual(sameRoad.edges[0].ways, ['way0', 'way1']);
  close(sameRoad.edges[0].length, 100, .01);
  const joint = buildLaneGraph([road([[0, 0], [50, 0]], { name: 'a' }), road([[52, 0], [100, 0]], { name: 'b', width: 7 })]);
  assert.equal(joint.edges.length, 2);
  const mid = joint.nodes.find(n => n.edges.length === 2);
  assert.ok(mid && !mid.portal && !mid.deadEnd);
});

test('portals at the clipped tile border, dead ends inside', () => {
  // wayLines clips a way at halfSize - width.
  const g = buildLaneGraph([road([[-95, 10], [0, 10]]), road([[0, 10], [40, 93]], { width: 7 })], { halfSize: 100 });
  const portals = g.nodes.filter(n => n.portal), dead = g.nodes.filter(n => n.deadEnd);
  assert.equal(portals.length, 2);
  assert.equal(dead.length, 0);
  const inside = buildLaneGraph([road([[-80, 10], [0, 10]])], { halfSize: 100 });
  assert.equal(inside.nodes.filter(n => n.deadEnd).length, 2);
  assert.equal(summary(g).portals, 2);
});

test('waterways and footways are not roads', () => {
  const g = buildLaneGraph([
    road([[0, 0], [100, 0]]),
    { points: [[50, -50], [50, 50]], width: 3.2, kind: 'water', waterway: 'stream' },
    road([[0, 20], [100, 20]], { highway: 'footway', foot: true, width: 1.6 }),
  ]);
  assert.equal(g.edges.length, 1);
  assert.equal(junctions(g).length, 0);
});

test('extraWays join the graph (a lane to the interior of a road)', () => {
  const base = [road([[-100, 0], [100, 0]])];
  const g = buildLaneGraph(base, { extraWays: [{ points: [[30, 1.5], [30, 135]], width: 5, name: null }] });
  assert.equal(g.edges.length, 3);
  assert.equal(junctions(g).length, 1);
  assert.ok(g.edges.some(e => e.wayId === 'extra0'));
  assert.equal(buildLaneGraph(base).edges.length, 1);
});

test('nearest query: side of the axis picks the lane', () => {
  const g = buildLaneGraph([road([[0, 0], [100, 0]])]);
  const south = nearestOnGraph(g, 50, 3);
  assert.equal(south.edge, 0); close(south.s, 50); close(south.d, 3); assert.equal(south.dir, 'fwd'); close(south.sDir, 50);
  const north = nearestOnGraph(g, 30, -1);
  assert.equal(north.dir, 'bwd'); close(north.sDir, 70);
  assert.equal(nearestOnGraph(g, 50, 30, 10), null);
});

// T: through road west-east (edges W and E), stem from the south (S), node at the origin.
function tGraph() {
  const g = buildLaneGraph([road([[-100, 0], [100, 0]], { width: 7 }), road([[0, 100], [0, 0]], { width: 5 })]);
  const j = junctions(g)[0];
  const edge = pred => g.edges.find(pred);
  const W = edge(e => e.pts.some(p => p[0] < -50)), E = edge(e => e.pts.some(p => p[0] > 50)), S = edge(e => e.pts.some(p => p[1] > 50));
  const into = e => (e.b === j.id ? 'fwd' : 'bwd'), outOf = e => (e.a === j.id ? 'fwd' : 'bwd');
  return { g, j, W, E, S, into, outOf };
}

test('next edges: no U-turn at a junction, U-turn at a dead end, nothing at a portal', () => {
  const { g, W, E, S, into, outOf } = tGraph();
  const fromS = nextEdges(g, S.id, into(S));
  assert.deepEqual(fromS.map(o => o.edge).sort(), [W.id, E.id].sort());
  // Coming north up the stem, east is a right turn (negative), west a left turn.
  assert.ok(fromS.find(o => o.edge === E.id).turn < -1 && fromS.find(o => o.edge === W.id).turn > 1);
  const fromW = nextEdges(g, W.id, into(W));
  assert.equal(fromW.length, 2);
  close(fromW.find(o => o.edge === E.id).turn, 0, .05);
  const atDead = nextEdges(g, E.id, outOf(E));
  assert.deepEqual(atDead.map(o => [o.edge, o.dir]), [[E.id, into(E)]]);
  const p = buildLaneGraph([road([[-95, 0], [0, 0]])], { halfSize: 100 });
  const toPortal = p.nodes[p.edges[0].a].portal ? 'bwd' : 'fwd';
  assert.deepEqual(nextEdges(p, 0, toPortal), []);
});

test('connectors: continuous with both lanes, tangent at the ends, right turns tighter than left', () => {
  const { g, W, E, S, into, outOf } = tGraph();
  const heading = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]);
  const diff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const lengths = {};
  for (const [from, to, name] of [[S, E, 'right'], [S, W, 'left'], [W, E, 'straight'], [E, S, 'left2'], [W, S, 'right2']]) {
    const c = connector(g, from.id, into(from), to.id, outOf(to), { samples: 64 });
    const p0 = sampleLane(from, into(from), c.fromS), p3 = sampleLane(to, outOf(to), c.toS);
    close(c.pts[0][0], p0.x, 1e-9); close(c.pts[0][1], p0.z, 1e-9);
    const last = c.pts[c.pts.length - 1];
    close(last[0], p3.x, 1e-9); close(last[1], p3.z, 1e-9);
    assert.ok(diff(heading(c.pts[0], c.pts[1]), p0.heading) < .05, `${name} start tangent`);
    assert.ok(diff(heading(c.pts[c.pts.length - 2], last), p3.heading) < .05, `${name} end tangent`);
    close(c.fromS, from.length - 5); close(c.toS, 5);
    lengths[name] = c.length;
  }
  close(lengths.straight, 10, .01);
  assert.ok(lengths.right < lengths.left && lengths.right2 < lengths.left2);
  assert.ok(lengths.right > 4 && lengths.left < 16);
  // Dead-end U-turn: from the east lane end back onto the other lane, 2 x 1.8 m apart.
  const u = connector(g, E.id, outOf(E), E.id, into(E));
  const a = u.pts[0], b = u.pts[u.pts.length - 1];
  close(Math.hypot(b[0] - a[0], b[1] - a[1]), 3.6, .01);
});

test('samplePath walks any polyline', () => {
  const p = samplePath([[0, 0], [10, 0], [10, 10]], 15);
  assert.deepEqual([p.x, p.z], [10, 5]);
  close(p.heading, 0);
});

test('random routes are deterministic per seed and stop at portals', () => {
  const g = buildLaneGraph([
    road([[-95, 0], [95, 0]], { width: 5 }), road([[0, 0], [0, 60]]), road([[40, 0], [40, -50]]),
  ], { halfSize: 100 });
  const a = randomRoute(g, 7, 0, 'fwd', 2000), b = randomRoute(g, 7, 0, 'fwd', 2000);
  assert.deepEqual(a, b);
  const routes = new Set([1, 2, 3, 4, 5, 6, 7, 8].map(s => JSON.stringify(randomRoute(g, s, 0, 'fwd', 2000).steps)));
  assert.ok(routes.size > 1);
  for (const s of [1, 2, 3, 4, 5]) {
    const r = randomRoute(g, s, 0, 'fwd', 1e6);
    assert.equal(r.end, 'portal');
    // Each step starts where the previous one ended.
    for (let i = 1; i < r.steps.length; i++) {
      const prev = g.edges[r.steps[i - 1].edge], cur = g.edges[r.steps[i].edge];
      const end = r.steps[i - 1].dir === 'fwd' ? prev.b : prev.a, start = r.steps[i].dir === 'fwd' ? cur.a : cur.b;
      assert.equal(end, start);
    }
  }
  const short = randomRoute(g, 3, 0, 'fwd', 1);
  assert.equal(short.steps.length, 1);
  assert.equal(short.end, 'length');
});

test('summary counts', () => {
  const s = summary(buildLaneGraph([road([[-95, 0], [95, 0]], { width: 10, name: 'улица Толстихина' }), road([[0, 0], [0, 60]])], { halfSize: 100 }));
  assert.deepEqual({ ...s, km: undefined }, { nodes: 4, edges: 3, junctions: 1, portals: 2, deadEnds: 1, km: undefined, totalKm: .25 });
  assert.deepEqual(s.km, { asphalt: .19, dirt: .06 });
});
