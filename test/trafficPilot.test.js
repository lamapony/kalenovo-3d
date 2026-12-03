import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { segmentDistanceSq } from '../src/geo.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { roadWays, buildLaneGraph, MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { createLanePilot, makePiece, samplePiece, uturnPiece, uturnReach, seededStart, PILOT } from '../src/life/traffic/lanePilot.js';

// Real roads prepared exactly as in main.js (as test/laneGraph.real.test.js does).
const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = read('meta.json');
let features = read('osm.geojson').features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const graph = buildLaneGraph(roadWays(features, meta), { halfSize: meta.halfSizeM });
const main = graph.edges.find(e => e.name === MAIN_STREET && e.length > 1500);

const H = PILOT.step;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const lineDist = (x, z, pts) => {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, segmentDistanceSq(x, z, pts[i - 1], pts[i]));
  return Math.sqrt(best);
};
// Signed offset of (x, z) from an edge axis, positive right of the given travel direction.
function sideOf(edge, dir, x, z) {
  const axis = dir === 'fwd' ? edge.pts : edge.pts.slice().reverse();
  let best = { d: Infinity, side: 0 };
  for (let i = 1; i < axis.length; i++) {
    const a = axis[i - 1], b = axis[i], d = Math.sqrt(segmentDistanceSq(x, z, a, b));
    if (d < best.d) best = { d, side: Math.sign((x - a[0]) * -(b[1] - a[1]) + (z - a[1]) * (b[0] - a[0])) };
  }
  return best.side * best.d;
}

// A long drive on the real graph, recording every step.
function drive(seed, start, seconds, onStep) {
  const pilot = createLanePilot(graph, { seed, start });
  let prev = { ...pilot.state };
  for (let i = 0; i < seconds / H; i++) {
    pilot.advance(H);
    onStep?.(pilot, prev);
    prev = { ...pilot.state };
  }
  return pilot;
}

test('pieces: arc length, headings and curvature of a quarter circle', () => {
  const R = 10, pts = Array.from({ length: 31 }, (_, i) => { const a = i / 30 * Math.PI / 2; return [R * Math.sin(a), R - R * Math.cos(a)]; });
  const p = makePiece(pts);
  assert.ok(Math.abs(p.length - Math.PI * R / 2) < .02);
  const mid = samplePiece(p, p.length / 2);
  assert.ok(Math.abs(Math.abs(mid.curvature) - 1 / R) < .005, `curvature ${mid.curvature}`);
  assert.ok(Math.abs(wrap(mid.heading - (Math.PI / 2 - Math.PI / 4))) < .02);
  const end = samplePiece(p, 1e9);
  assert.deepEqual([end.x, end.z].map(v => Math.round(v * 1e6) / 1e6), [10, 10]);
});

test('U-turn bulb: turns round onto the opposite lane, radius never below the bulb radius', () => {
  const a = { x: 0, z: 0, heading: 0 }, b = { x: 4.8, z: 0, heading: Math.PI }; // +z forward, left is +x
  const p = uturnPiece(a, b, 4.5);
  const end = samplePiece(p, p.length);
  assert.ok(Math.hypot(end.x - b.x, end.z - b.z) < 1e-6);
  assert.ok(Math.abs(wrap(end.heading - Math.PI)) < .05);
  const reach = Math.max(...p.pts.map(q => q[1]));
  assert.ok(Math.abs(reach - uturnReach(4.8, 4.5)) < .05, `reach ${reach}`);
  for (let i = 2; i < p.curv.length - 2; i++) assert.ok(Math.abs(p.curv[i]) < 1 / 4.5 * 1.15, `curvature ${p.curv[i]}`);
});

test('ten simulated minutes on the real graph: on the lane, right of the road, continuous, finite', () => {
  for (const seed of [1, 2, 7]) {
    let worstLane = 0, maxJump = 0, maxTurn = 0, laneSteps = 0;
    const kinds = new Set();
    const pilot = drive(seed, { edge: main.id, dir: seed % 2 ? 'bwd' : 'fwd', s: 300 }, 600, (p, prev) => {
      const s = p.state;
      for (const v of [s.x, s.z, s.heading, s.speed, s.odometer]) assert.ok(Number.isFinite(v));
      maxJump = Math.max(maxJump, Math.hypot(s.x - prev.x, s.z - prev.z));
      maxTurn = Math.max(maxTurn, Math.abs(wrap(s.heading - prev.heading)));
      kinds.add(p.piece.kind);
      // Both axles on one lane piece (away from its ends): the body sits on that lane, right of the axis.
      const piece = p.piece;
      if (piece.kind === 'lane' && p.pieceU > PILOT.wheelbase + 1 && p.pieceU < piece.length - 1) {
        const edge = graph.edges[piece.edge];
        worstLane = Math.max(worstLane, lineDist(s.x, s.z, edge.lanes[piece.dir]));
        const side = sideOf(edge, piece.dir, s.x, s.z);
        assert.ok(side > edge.laneOffset - .3 && side < edge.laneOffset + .3, `seed ${seed}: ${side} m from the axis (lane ${edge.laneOffset})`);
        laneSteps++;
      }
    });
    assert.ok(laneSteps > 20000);
    // Chord sagitta on the tightest lane fillets (wheelbase^2 / 8R) is about 0.2 m.
    assert.ok(worstLane < .25, `seed ${seed}: ${worstLane} m off the lane`);
    // 25 km/h is 0.116 m per step; heading never snaps (joints, connectors, U-turns).
    assert.ok(maxJump < 25 / 3.6 * H + 1e-6, `jump ${maxJump}`);
    assert.ok(maxTurn < .04, `turn ${maxTurn} rad per step`);
    assert.ok(pilot.state.odometer > 3000, `odometer ${pilot.state.odometer}`);
    assert.ok(kinds.has('lane') && (kinds.has('connector') || kinds.has('uturn')));
  }
});

test('junction connectors: position and heading continuous at both joints', () => {
  let checked = 0;
  for (const seed of [2, 4, 6, 8, 10, 12]) {
    const pilot = createLanePilot(graph, { seed, start: { edge: main.id, dir: 'bwd', s: 1900 } });
    const pieces = [pilot.piece];
    for (let i = 0; i < 240 / H; i++) {
      pilot.advance(H);
      if (pilot.piece !== pieces[pieces.length - 1]) pieces.push(pilot.piece);
    }
    for (let i = 1; i < pieces.length; i++) {
      const a = samplePiece(pieces[i - 1], pieces[i - 1].length), b = samplePiece(pieces[i], 0);
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-6, `gap ${pieces[i - 1].kind} -> ${pieces[i].kind}`);
      assert.ok(Math.abs(wrap(a.heading - b.heading)) < .03, `heading jump ${wrap(a.heading - b.heading)} ${pieces[i - 1].kind} -> ${pieces[i].kind}`);
      if (pieces[i].kind === 'connector') checked++;
    }
  }
  assert.ok(checked >= 6, `connectors checked: ${checked}`);
});

test('speed: cruise by surface, slow through connectors, U-turns and curves', () => {
  let asphalt = 0, dirt = 0;
  drive(2, { edge: main.id, dir: 'fwd', s: 300 }, 900, p => {
    const s = p.state, piece = p.piece, cls = piece.cls;
    const cap = Math.max(PILOT.minCurve, Math.sqrt(PILOT.latAccel / Math.max(Math.abs(s.curvature), 1e-4)));
    assert.ok(s.speed <= PILOT.cruise.asphalt + 1e-9);
    assert.ok(s.speed <= cap * 1.1 + .05, `speed ${s.speed} over curve cap ${cap}`);
    if (piece.kind !== 'lane' && p.pieceU > PILOT.wheelbase) assert.ok(s.speed <= piece.cap + 1e-6 && piece.cap <= PILOT.through + 1e-9);
    if (piece.kind === 'uturn' && p.pieceU > PILOT.wheelbase) assert.ok(s.speed <= PILOT.turn + 1e-6);
    if (cls === 'asphalt') asphalt = Math.max(asphalt, s.speed);
    if (cls === 'dirt') { dirt = Math.max(dirt, s.speed); assert.ok(s.speed <= PILOT.cruise.dirt + 1e-9); }
  });
  assert.ok(asphalt > 24 / 3.6, `asphalt top ${asphalt * 3.6} km/h`);
  assert.ok(dirt > 14 / 3.6, `dirt top ${dirt * 3.6} km/h`);
});

test('acceleration and braking stay smooth without obstacles', () => {
  let maxUp = 0, maxDown = 0;
  drive(3, { edge: main.id, dir: 'fwd', s: 300 }, 400, (p, prev) => {
    const a = (p.state.speed - prev.speed) / H;
    maxUp = Math.max(maxUp, a); maxDown = Math.min(maxDown, a);
  });
  assert.ok(maxUp <= PILOT.accel + 1e-6, `accel ${maxUp}`);
  assert.ok(maxDown >= -PILOT.brake * 1.5 - 1e-6, `brake ${maxDown}`);
});

test('obstacle on the lane: brakes, stops with the bumper 2 m short, never touches, restarts when clear', () => {
  const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
  pilot.fastForward(12);
  assert.ok(pilot.state.speed > 24 / 3.6);
  const p = pilot.pointAt(PILOT.overhang + 14), dog = { x: p.x, z: p.z, r: .3 };
  const gapOf = () => {
    const s = pilot.state, along = (dog.x - s.x) * Math.sin(s.heading) + (dog.z - s.z) * Math.cos(s.heading);
    return along - PILOT.wheelbase / 2 - PILOT.overhang - dog.r;
  };
  let minGap = Infinity;
  for (let i = 0; i < 20 / H; i++) { pilot.advance(H, [dog]); minGap = Math.min(minGap, gapOf()); }
  assert.equal(pilot.state.speed, 0);
  assert.ok(pilot.state.blocked && pilot.state.braking);
  assert.ok(Math.abs(gapOf() - PILOT.obstacle.gap) < .05, `stopped ${gapOf()} m short`);
  assert.ok(minGap > PILOT.obstacle.gap - .05);
  // Still waiting after the dog leaves, for the hold time, then away again.
  pilot.advance(PILOT.obstacle.hold * .5, []);
  assert.equal(pilot.state.speed, 0);
  for (let i = 0; i < 4 / H; i++) pilot.advance(H, []);
  assert.ok(pilot.state.speed > 3, `restart ${pilot.state.speed}`);
  assert.ok(!pilot.state.blocked);
});

test('obstacle stepping in right in front: hard stop, the bumper keeps its minimum gap', () => {
  const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
  pilot.fastForward(12);
  const p = pilot.pointAt(PILOT.overhang + 3), dog = { x: p.x, z: p.z, r: .3 };
  for (let i = 0; i < 5 / H; i++) pilot.advance(H, [dog]);
  const s = pilot.state, along = (dog.x - s.x) * Math.sin(s.heading) + (dog.z - s.z) * Math.cos(s.heading);
  assert.equal(s.speed, 0);
  assert.ok(along - PILOT.wheelbase / 2 - PILOT.overhang - dog.r >= PILOT.obstacle.minGap - 1e-6);
});

test('obstacles beside the corridor or behind do not stop the car', () => {
  const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
  pilot.fastForward(12);
  const s = pilot.state, rx = -Math.cos(s.heading), rz = Math.sin(s.heading), fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  const verge = { x: s.x + fx * 10 + rx * 3.5, z: s.z + fz * 10 + rz * 3.5, r: .3 }; // 3.5 m right of the lane
  const behind = { x: s.x - fx * 6, z: s.z - fz * 6, r: .3 };
  const v = s.speed;
  pilot.advance(1, [verge, behind]);
  assert.ok(!pilot.state.blocked && pilot.state.speed >= v - .01);
});

test('deterministic by seed, fastForward equals stepping, respawn is the only jump', () => {
  const start = seededStart(graph, 9);
  const a = createLanePilot(graph, { seed: 9, start }), b = createLanePilot(graph, { seed: 9, start });
  a.fastForward(120);
  for (let i = 0; i < 240; i++) b.advance(.5);
  assert.equal(a.time, b.time);
  assert.deepEqual(a.state, b.state);
  const c = createLanePilot(graph, { seed: 9, start });
  for (let i = 0; i < 120 * 60; i++) c.advance(H);
  assert.deepEqual(c.state, a.state);
  // Other seeds take other turns.
  const ends = new Set([1, 2, 3, 4, 5, 6].map(seed => {
    const p = createLanePilot(graph, { seed, start: { edge: main.id, dir: 'bwd', s: 1900 } });
    p.fastForward(300);
    return `${Math.round(p.state.x)},${Math.round(p.state.z)}`;
  }));
  assert.ok(ends.size >= 2);
  assert.deepEqual(seededStart(graph, 9), start);
  const p = a.respawn({ edge: main.id, dir: 'fwd', s: 500 });
  assert.equal(a.time, 0); assert.equal(p.speed, 0);
  assert.ok(lineDist(p.x, p.z, main.lanes.fwd) < .1);
});

test('U-turn at a dead end and at a portal, never leaving the graph', () => {
  const deadEdge = graph.edges.find(e => graph.nodes[e.b].deadEnd && e.length < 600);
  const portalEdge = graph.edges.find(e => graph.nodes[e.b].portal && graph.nodes[e.a].edges.length > 1);
  for (const edge of [deadEdge, portalEdge]) {
    const pilot = createLanePilot(graph, { seed: 3, start: { edge: edge.id, dir: 'fwd', s: Math.max(0, edge.length - 80) } });
    const seen = [];
    for (let i = 0; i < 90 / H; i++) {
      pilot.advance(H);
      const k = pilot.piece.kind;
      if (seen[seen.length - 1] !== k) seen.push(k);
      const n = graph.nodes[edge.b], s = pilot.state;
      assert.ok(Math.max(Math.abs(s.x), Math.abs(s.z)) < meta.halfSizeM, 'stays in the tile');
      assert.ok(Math.hypot(s.x - n.x, s.z - n.z) > 1, 'turns round before the end node');
    }
    assert.ok(seen.includes('uturn'), `${edge.id}: ${seen}`);
    const piece = pilot.piece;
    assert.equal(piece.kind, 'lane');
    assert.equal(piece.edge, edge.id); assert.equal(piece.dir, 'bwd');
  }
});
