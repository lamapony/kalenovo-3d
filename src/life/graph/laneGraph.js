// Lane graph of the roads the model draws (pure, no three.js). Input: road polylines as produced by
// wayLines (local metres, x east, z south) after alignStreet/alignWayEnd. Way ends that met in OSM
// no longer coincide after those two steps, so junctions are glued by tolerance: way ends close
// together, a way end close to the interior of another way (T, that way is split there) and
// interior crossings all become one node. Clipped ends at the tile border are portals, other free
// ends dead ends. Right-hand traffic (Russia): each edge has two lanes, each offset to the right of
// its own direction of travel.
import { wayLines } from '../../village/plan.js';
import { offsetPolyline } from '../../village/street.js';
import { randomGenerator } from '../../geo.js';

export const MAIN_STREET = 'улица Толстихина';

// Lane centre offset from the road axis (m) by drawn road width (m). The 10 m main street carries a
// ~7 m asphalt lane, so a car centre 2.4 m right of the axis keeps inside it; 7 m tertiary 1.8 m; 5 m
// dirt 1.2 m (in practice one track, cars keep close to the ruts). Other widths: 0.24 x width.
export const LANE_OFFSETS = { 10: 2.4, 7: 1.8, 5: 1.2 };
export const laneOffsetFor = width => LANE_OFFSETS[width] ?? Math.round(width * 24) / 100;

// Surface class: the main street is asphalt (the summer model draws it as worn asphalt), every other
// road is drawn as a dirt road. A way may override it with `cls`.
const surfaceClass = way => way.cls ?? (way.name === MAIN_STREET ? 'asphalt' : 'dirt');

// wayLines per feature, so each road line keeps its OSM id (`id`). Waterways and footways are dropped.
// The Школьная–Таёжная dirt lane (properties.lane, drawn from data/shkolnaya-tayozhnaya-lane.json)
// stays out: a narrow observed track, not one of the OSM roads the traffic was tuned on.
export function roadWays(features, meta) {
  return features.flatMap(f => (f.properties?.layer === 'road' && !f.properties.lane ? wayLines([f], meta) : [])
    .map(line => ({ ...line, id: f.properties.osm_id ?? null })));
}

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function chainages(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return cum;
}

// Point at chainage s of a polyline with cumulative lengths cum.
function pointAt(pts, cum, s) {
  if (s <= 0) return pts[0];
  const n = pts.length - 1;
  if (s >= cum[n]) return pts[n];
  let i = 1;
  while (cum[i] < s) i++;
  const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1), a = pts[i - 1], b = pts[i];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Part of a polyline between chainages s0 < s1.
function slice(pts, cum, s0, s1) {
  const out = [pointAt(pts, cum, s0)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push(pts[i]);
  out.push(pointAt(pts, cum, s1));
  return out;
}

// Nearest point of polyline to p: { d, s, x, z }.
function projectOn(p, pts, cum) {
  let best = { d: Infinity, s: 0, x: pts[0][0], z: pts[0][1] };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
    const x = a[0] + dx * t, z = a[1] + dz * t, d = Math.hypot(p[0] - x, p[1] - z);
    if (d < best.d) best = { d, s: cum[i - 1] + t * Math.sqrt(l2), x, z };
  }
  return best;
}

// Interior vertices rounded by radius R (quadratic Bezier through the vertex, limited to half of each
// adjacent segment), so lanes offset from the axis stay clean at OSM corners.
function fillet(pts, R) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], p = pts[i], b = pts[i + 1], lin = dist(a, p), lout = dist(p, b);
    const u = [(p[0] - a[0]) / lin, (p[1] - a[1]) / lin], v = [(b[0] - p[0]) / lout, (b[1] - p[1]) / lout];
    const angle = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    if (angle < .02) { out.push(p); continue; }
    const t = Math.min(R * Math.tan(Math.min(angle, 3) / 2), lin / 2, lout / 2);
    const p0 = [p[0] - u[0] * t, p[1] - u[1] * t], p1 = [p[0] + v[0] * t, p[1] + v[1] * t];
    const k = Math.max(2, Math.ceil(2 * t));
    for (let j = 0; j <= k; j++) {
      const s = j / k, w0 = (1 - s) ** 2, w1 = 2 * s * (1 - s), w2 = s * s;
      out.push([w0 * p0[0] + w1 * p[0] + w2 * p1[0], w0 * p0[1] + w1 * p[1] + w2 * p1[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out.filter((q, i) => !i || dist(q, out[i - 1]) > 1e-6);
}

// Points every length/n metres (n = round(length / step)), both ends kept.
function resampleUniform(pts, step) {
  const cum = chainages(pts), length = cum[cum.length - 1], n = Math.max(1, Math.round(length / step));
  return { pts: Array.from({ length: n + 1 }, (_, k) => pointAt(pts, cum, k * length / n)), length };
}

function segmentCrossing(a, b, c, d) {
  const rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1], den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = c[0] - a[0], qz = c[1] - a[1], t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

function makeUnion(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  return { find, union: (i, j) => { parent[find(i)] = find(j); } };
}

// Build the graph. ways: [{ points, width, kind?, name?, highway?, id?, cls?, foot? }] (wayLines output;
// kind 'water' and foot ways are ignored); extraWays: more road polylines of the same shape (e.g. a lane
// that is not in OSM). halfSize: tile half size, for portal detection (ends clipped at halfSize - width).
export function buildLaneGraph(ways, { tolerance = 3, extraWays = [], laneOffset = laneOffsetFor, halfSize = null, step = 2, filletRadius = 6 } = {}) {
  const roads = [];
  [...ways, ...extraWays].forEach((w, i) => {
    if (!w || (w.kind && w.kind !== 'road') || w.foot) return;
    const pts = (w.points || []).filter((p, j, arr) => !j || dist(p, arr[j - 1]) > .01);
    if (pts.length < 2) return;
    const cum = chainages(pts);
    if (cum[cum.length - 1] < .5) return;
    roads.push({ pts, cum, len: cum[cum.length - 1], width: w.width ?? 5, name: w.name ?? null, highway: w.highway ?? null,
      cls: surfaceClass(w), wayId: w.id ?? (i < ways.length ? `way${i}` : `extra${i - ways.length}`) });
  });

  // Split points: every way end, T projections of ends onto other ways, interior crossings.
  const splits = [];
  const add = (r, s, x, z, end) => splits.push({ r, s, x, z, end });
  roads.forEach((road, r) => { add(r, 0, ...road.pts[0], true); add(r, road.len, ...road.pts[road.pts.length - 1], true); });
  roads.forEach((road, r) => {
    for (const p of [road.pts[0], road.pts[road.pts.length - 1]]) roads.forEach((other, o) => {
      if (o === r) return;
      const hit = projectOn(p, other.pts, other.cum);
      if (hit.d <= tolerance) add(o, hit.s, hit.x, hit.z, hit.s < 1e-6 || hit.s > other.len - 1e-6);
    });
  });
  for (let r = 0; r < roads.length; r++) for (let o = r + 1; o < roads.length; o++) {
    const A = roads[r], B = roads[o];
    for (let i = 1; i < A.pts.length; i++) for (let j = 1; j < B.pts.length; j++) {
      const a = A.pts[i - 1], b = A.pts[i], c = B.pts[j - 1], d = B.pts[j];
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])
        || Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
      const hit = segmentCrossing(a, b, c, d);
      if (!hit) continue;
      const x = a[0] + (b[0] - a[0]) * hit.t, z = a[1] + (b[1] - a[1]) * hit.t;
      add(r, A.cum[i - 1] + hit.t * (A.cum[i] - A.cum[i - 1]), x, z, false);
      add(o, B.cum[j - 1] + hit.u * (B.cum[j] - B.cum[j - 1]), x, z, false);
    }
  }

  // Glue split points closer than the tolerance into nodes.
  const uf = makeUnion(splits.length);
  for (let i = 0; i < splits.length; i++) for (let j = i + 1; j < splits.length; j++) {
    if (Math.hypot(splits[i].x - splits[j].x, splits[i].z - splits[j].z) <= tolerance) uf.union(i, j);
  }
  const clusters = new Map();
  splits.forEach((sp, i) => { const k = uf.find(i); if (!clusters.has(k)) clusters.set(k, []); clusters.get(k).push(sp); });
  // A node sits on the widest through way (an interior split keeps its axis exact), else at the end
  // of the widest way.
  const nodePos = [];
  for (const members of clusters.values()) {
    const best = members.reduce((m, sp) => {
      const rank = sp => roads[sp.r].width * 2 + (sp.end ? 0 : 1);
      return rank(sp) > rank(m) ? sp : m;
    });
    const id = nodePos.length;
    nodePos.push([best.x, best.z]);
    for (const sp of members) sp.node = id;
  }

  // Cut each way at its split points; cuts of one node that are close along the way merge (an end wins).
  let raw = [];
  roads.forEach((road, r) => {
    const cuts = splits.filter(sp => sp.r === r).sort((p, q) => p.s - q.s);
    const merged = [];
    for (const c of cuts) {
      const last = merged[merged.length - 1];
      if (last && last.node === c.node && c.s - last.s < 2 * tolerance) {
        if (c.end) { last.s = c.s; last.end = true; } else if (!last.end) last.s = (last.s + c.s) / 2;
      } else merged.push({ ...c });
    }
    for (let k = 1; k < merged.length; k++) {
      const c0 = merged[k - 1], c1 = merged[k];
      if (c1.s - c0.s < .5) continue;
      const pts = slice(road.pts, road.cum, c0.s, c1.s);
      pts[0] = nodePos[c0.node].slice(); pts[pts.length - 1] = nodePos[c1.node].slice();
      raw.push({ pts, a: c0.node, b: c1.node, road: r, ways: [road.wayId] });
    }
  });

  // Merge the two edges at a node of degree 2 when they are the same road (name, width, surface).
  const same = (e, f) => roads[e.road].name === roads[f.road].name && roads[e.road].width === roads[f.road].width && roads[e.road].cls === roads[f.road].cls;
  for (;;) {
    const degree = new Map();
    raw.forEach((e, i) => { for (const n of [e.a, e.b]) { if (!degree.has(n)) degree.set(n, []); degree.get(n).push(i); } });
    const hit = [...degree.entries()].find(([, list]) => list.length === 2 && list[0] !== list[1] && same(raw[list[0]], raw[list[1]]));
    if (!hit) break;
    const [n, [i, j]] = hit;
    const e = raw[i], f = raw[j];
    const ePts = e.b === n ? e.pts : e.pts.slice().reverse(), eStart = e.b === n ? e.a : e.b;
    const fPts = f.a === n ? f.pts : f.pts.slice().reverse(), fEnd = f.a === n ? f.b : f.a;
    const joined = { pts: [...ePts, ...fPts.slice(1)], a: eStart, b: fEnd, road: e.road, ways: [...new Set([...e.ways, ...f.ways])] };
    raw = raw.filter((_, k) => k !== i && k !== j).concat(joined);
  }

  // Renumber nodes that still carry edges.
  const used = [...new Set(raw.flatMap(e => [e.a, e.b]))].sort((p, q) => p - q);
  const index = new Map(used.map((n, i) => [n, i]));
  const nodes = used.map((n, id) => ({ id, x: nodePos[n][0], z: nodePos[n][1], edges: [], portal: false, deadEnd: false }));
  // Stable edge order: by way, then along it (west to east is not implied).
  raw.sort((p, q) => p.road - q.road || index.get(p.a) - index.get(q.a));
  const edges = raw.map((e, id) => {
    const road = roads[e.road], off = typeof laneOffset === 'function' ? laneOffset(road.width, road) : laneOffset;
    const { pts, length } = resampleUniform(fillet(e.pts, filletRadius), step);
    const a = index.get(e.a), b = index.get(e.b);
    nodes[a].edges.push(id); if (b !== a) nodes[b].edges.push(id);
    return {
      id, wayId: e.ways[0], ways: e.ways, name: road.name, highway: road.highway, cls: road.cls, width: road.width,
      length, ds: length / (pts.length - 1), pts, a, b, laneOffset: off,
      lanes: { fwd: offsetPolyline(pts, off), bwd: offsetPolyline(pts.slice().reverse(), off) },
    };
  });
  for (const node of nodes) {
    if (node.edges.length !== 1 || edges[node.edges[0]].a === edges[node.edges[0]].b) continue;
    const width = edges[node.edges[0]].width;
    const portal = halfSize !== null && Math.max(Math.abs(node.x), Math.abs(node.z)) >= halfSize - width - .5;
    node.portal = portal; node.deadEnd = !portal;
  }
  return { nodes, edges, tolerance };
}

// ------------------------------------------------------------- queries ----

// Heading convention: direction (sin h, cos h) in (x, z), i.e. rotation.y of a +Z-forward model.
// Curvature dh/ds (1/m): positive turns left (seen from above, x east, z south).
const headingOf = (dx, dz) => Math.atan2(dx, dz);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

function tangentAt(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  return headingOf(b[0] - a[0], b[1] - a[1]);
}

// Point of a lane: dir 'fwd' (traffic a -> b) or 'bwd' (b -> a), s = metres travelled along the edge
// axis from the entry node (0..edge.length; lane points sit beside axis points). -> {x, z, heading, curvature}
export function sampleLane(edge, dir, s) {
  const lane = edge.lanes[dir], n = lane.length - 1;
  const f = Math.max(0, Math.min(n, s / edge.ds)), i = Math.min(n - 1, Math.floor(f)), t = f - i;
  const p = lane[i], q = lane[i + 1];
  const h0 = tangentAt(lane, i), h1 = tangentAt(lane, i + 1), dh = wrap(h1 - h0);
  return { x: p[0] + (q[0] - p[0]) * t, z: p[1] + (q[1] - p[1]) * t, heading: wrap(h0 + dh * t), curvature: dh / (dist(p, q) || 1) };
}

// Point of any polyline at arc length s: {x, z, heading}.
export function samplePath(pts, s) {
  const cum = chainages(pts), n = pts.length - 1;
  const c = Math.max(0, Math.min(cum[n], s));
  let i = 1;
  while (i < n && cum[i] < c) i++;
  const p = pointAt(pts, cum, c), a = pts[i - 1], b = pts[i];
  return { x: p[0], z: p[1], heading: headingOf(b[0] - a[0], b[1] - a[1]) };
}

// Nearest axis point of the graph within maxDist: {edge, s (from node a), d, dir (lane on that side),
// sDir (s in the travel direction of dir)} or null.
export function nearestOnGraph(graph, x, z, maxDist = Infinity) {
  let best = null;
  for (const e of graph.edges) {
    const pts = e.pts;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
      if (d <= maxDist && (!best || d < best.d)) {
        const s = (i - 1 + t) * e.ds, right = (x - a[0]) * -dz + (z - a[1]) * dx > 0;
        best = { edge: e.id, s, d, dir: right ? 'fwd' : 'bwd', sDir: right ? s : e.length - s };
      }
    }
  }
  return best;
}

const endNode = (edge, dir) => (dir === 'fwd' ? edge.b : edge.a);
const startNode = (edge, dir) => (dir === 'fwd' ? edge.a : edge.b);

// Ways on from the end of a lane: [{edge, dir, turn}] (turn: heading change in radians, + left).
// No U-turn back onto the same edge unless the node is a dead end; a portal leads out of the tile ([]).
export function nextEdges(graph, edgeId, dir) {
  const edge = graph.edges[edgeId], node = graph.nodes[endNode(edge, dir)];
  if (node.portal) return [];
  const inHeading = sampleLane(edge, dir, edge.length).heading;
  const out = [];
  for (const id of node.edges) {
    const e = graph.edges[id];
    for (const d of ['fwd', 'bwd']) {
      if (startNode(e, d) !== node.id || (id === edgeId && d !== dir)) continue;
      out.push({ edge: id, dir: d, turn: wrap(sampleLane(e, d, 0).heading - inHeading) });
    }
  }
  if (!out.length && node.deadEnd) out.push({ edge: edgeId, dir: dir === 'fwd' ? 'bwd' : 'fwd', turn: Math.PI });
  return out;
}

// Smooth turn through a node: leaves the incoming lane `trim` metres before its end, joins the outgoing
// lane `trim` metres after its start (trim up to 5 m, at most 0.45 of either edge), cubic Bezier with
// end tangents along both lanes. -> {pts, length, fromS, toS}
export const connectorTrim = (edge, trim = 5) => Math.min(trim, .45 * edge.length);

export function connector(graph, fromEdge, fromDir, toEdge, toDir, { trim = 5, samples = 12 } = {}) {
  const e0 = graph.edges[fromEdge], e1 = graph.edges[toEdge];
  const t0 = connectorTrim(e0, trim), t1 = connectorTrim(e1, trim);
  const fromS = e0.length - t0, toS = t1;
  const p0 = sampleLane(e0, fromDir, fromS), p3 = sampleLane(e1, toDir, toS);
  const k = Math.max(Math.hypot(p3.x - p0.x, p3.z - p0.z) / 3, .6 * Math.min(t0, t1));
  const c1 = [p0.x + Math.sin(p0.heading) * k, p0.z + Math.cos(p0.heading) * k];
  const c2 = [p3.x - Math.sin(p3.heading) * k, p3.z - Math.cos(p3.heading) * k];
  const pts = [];
  for (let j = 0; j <= samples; j++) {
    const s = j / samples, w0 = (1 - s) ** 3, w1 = 3 * s * (1 - s) ** 2, w2 = 3 * s * s * (1 - s), w3 = s ** 3;
    pts.push([w0 * p0.x + w1 * c1[0] + w2 * c2[0] + w3 * p3.x, w0 * p0.z + w1 * c1[1] + w2 * c2[1] + w3 * p3.z]);
  }
  return { pts, length: chainages(pts)[samples], fromS, toS };
}

// Deterministic random drive from (edgeId, dir) until at least minLength metres or a portal.
// -> {steps: [{edge, dir}], length, end: 'length' | 'portal'}
export function randomRoute(graph, seed, edgeId, dir, minLength = 500) {
  const random = randomGenerator(seed >>> 0);
  const steps = [{ edge: edgeId, dir }];
  let length = graph.edges[edgeId].length;
  while (length < minLength && steps.length < 10000) {
    const last = steps[steps.length - 1], options = nextEdges(graph, last.edge, last.dir);
    if (!options.length) return { steps, length, end: 'portal' };
    const next = options[Math.floor(random() * options.length)];
    steps.push({ edge: next.edge, dir: next.dir });
    length += graph.edges[next.edge].length;
  }
  return { steps, length, end: 'length' };
}

// Counts and lengths: {nodes, edges, junctions (3+ edge ends), portals, deadEnds, km: {asphalt, dirt, ...}, totalKm}.
export function summary(graph) {
  const km = {};
  for (const e of graph.edges) km[e.cls] = (km[e.cls] ?? 0) + e.length / 1000;
  for (const k of Object.keys(km)) km[k] = Math.round(km[k] * 1000) / 1000;
  const ends = node => node.edges.reduce((n, id) => n + (graph.edges[id].a === graph.edges[id].b ? 2 : 1), 0);
  return {
    nodes: graph.nodes.length, edges: graph.edges.length,
    junctions: graph.nodes.filter(n => ends(n) >= 3).length,
    portals: graph.nodes.filter(n => n.portal).length, deadEnds: graph.nodes.filter(n => n.deadEnd).length,
    km, totalKm: Math.round(graph.edges.reduce((s, e) => s + e.length, 0)) / 1000,
  };
}
