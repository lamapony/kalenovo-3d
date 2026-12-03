import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { roadWays, buildLaneGraph } from '../src/life/graph/laneGraph.js';
import { rectsOverlap, PILOT } from '../src/life/traffic/lanePilot.js';
import { createTraffic, fleetSize, viewCone, FLEET } from '../src/life/traffic/traffic.js';

// Real roads prepared exactly as in main.js.
const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = read('meta.json');
let features = read('osm.geojson').features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const graph = buildLaneGraph(roadWays(features, meta), { halfSize: meta.halfSizeM });
const spawn = meta.defaultSpawn;
const view = { x: spawn.x, z: spawn.z, fx: -Math.sin(1.75), fz: -Math.cos(1.75) };
const H = PILOT.step;
const rect = v => ({ x: v.pilot.state.x, z: v.pilot.state.z, h: v.pilot.state.heading, l: v.type.footprint.halfLength, w: v.type.footprint.halfWidth });

// Runs a fleet for `seconds`, checking every step: no overlapping footprints, finite states, no car
// standing still for more than 60 s. -> {stops: longest stand (s), ids, final states}
function run(traffic, seconds, ctx = {}, onStep = null) {
  const still = new Map(), ids = new Set();
  let longest = 0;
  for (let i = 0; i < seconds / H; i++) {
    traffic.update(H, [], ctx);
    const vs = traffic.vehicles;
    for (const v of vs) {
      ids.add(v.id);
      const s = v.pilot.state;
      for (const x of [s.x, s.z, s.heading, s.speed, s.steer]) assert.ok(Number.isFinite(x), `car ${v.id} not finite`);
      const t = Math.abs(s.speed) < .05 ? (still.get(v.id) ?? 0) + H : 0;
      still.set(v.id, t); longest = Math.max(longest, t);
    }
    for (let a = 0; a < vs.length; a++) for (let b = a + 1; b < vs.length; b++)
      assert.ok(!rectsOverlap(rect(vs[a]), rect(vs[b])), `cars ${vs[a].id} and ${vs[b].id} overlap at ${(i * H).toFixed(1)} s`);
    assert.ok(longest < 60, `a car stood still for 60 s at ${(i * H).toFixed(1)} s`);
    onStep?.(traffic, i);
  }
  return { longest, ids, states: traffic.vehicles.map(v => ({ id: v.id, ...v.pilot.state })) };
}

test('fleet size by density, view cone', () => {
  assert.deepEqual([0, .5, 1, 1.5, 2, 5].map(fleetSize), [0, 2, 4, 5, 6, 6]);
  const cone = viewCone(view);
  assert.ok(cone(view.x + view.fx * 100, view.z + view.fz * 100));
  assert.ok(!cone(view.x - view.fx * 100, view.z - view.fz * 100));
  assert.ok(cone(view.x - view.fx * 10, view.z - view.fz * 10), 'near the viewer counts as visible');
});

test('spawn and despawn off screen: 10 minutes, 3 seeds, 6 cars, never in view, deterministic', () => {
  for (const seed of [1, 2, 3]) {
    const make = () => createTraffic({ graph, seed, view, max: 6 });
    const traffic = make(), visible = viewCone(view), ctx = { player: { x: spawn.x, z: spawn.z }, visible };
    // Initial fleet: the showcase car ahead in view, the others off screen and far.
    assert.equal(traffic.vehicles.length, 6);
    traffic.vehicles.slice(1).forEach(v => {
      const s = v.pilot.state;
      assert.ok(!visible(s.x, s.z) && Math.hypot(s.x - spawn.x, s.z - spawn.z) >= FLEET.minPlayer, `car ${v.id} starts off screen`);
    });
    let known = new Set(traffic.vehicles.map(v => v.id)), spawned = 0, left = 0;
    const res = run(traffic, 600, ctx, t => {
      const now = new Set(t.vehicles.map(v => v.id));
      for (const v of t.vehicles) if (!known.has(v.id)) {
        spawned++;
        const s = v.pilot.state;
        assert.ok(!visible(s.x, s.z), 'spawned in view');
        assert.ok(Math.hypot(s.x - spawn.x, s.z - spawn.z) >= FLEET.minPlayer);
      }
      for (const id of known) if (!now.has(id)) left++;
      assert.ok(t.vehicles.length <= 6);
      known = now;
    });
    assert.ok(spawned > 3 && left > 3, `seed ${seed}: ${spawned} spawned, ${left} left`);
    const again = run(make(), 600, ctx);
    assert.deepEqual(again.states, res.states, `seed ${seed} deterministic`);
  }
});

test('dense traffic near the junctions: 8 cars, 10 minutes, 3 seeds, no overlap, nobody waits 60 s', () => {
  let yieldingAll = 0;
  for (const seed of [1, 2, 3]) {
    const starts = Array.from({ length: 8 }, (_, k) => {
      const e = graph.edges[[1, 6, 7, 8, 9, 2][k % 6]];
      return { edge: e.id, dir: k % 2 ? 'fwd' : 'bwd', s: e.length * (.15 + .7 * ((k * .37 + seed * .13) % 1)) };
    });
    let turning = 0, yielding = 0;
    run(createTraffic({ graph, seed, max: 8, starts }), 600, {}, t => {
      for (const v of t.vehicles) { if (v.pilot.piece.kind === 'turn') turning++; if (v.yielding) yielding++; }
    });
    assert.ok(turning > 60 / H, `seed ${seed}: turns round`);
    yieldingAll += yielding;
  }
  assert.ok(yieldingAll > 0, 'yields at junctions');
});

// Two cars `back` metres before the ends of their lanes; the first junction each enters.
function meet(seed, a, b, seconds = 40) {
  const st = ([edge, dir, back]) => ({ edge, dir, s: graph.edges[edge].length - back });
  const traffic = createTraffic({ graph, seed, max: 2, starts: [st(a), st(b)] });
  const enter = {}, stopped = {}, yielded = {};
  for (let i = 0; i < seconds / H; i++) {
    traffic.update(H, [], {});
    for (const v of traffic.vehicles) {
      const j = v.pilot.junction(40);
      if (enter[v.id]) continue;
      if (v.yielding) yielded[v.id] = true;
      if (Math.abs(v.pilot.state.speed) < .01 && i > 60) stopped[v.id] = true;
      if (j && j.dist <= 0) enter[v.id] = { t: i * H, node: j.node, turn: j.turn };
    }
  }
  return { enter, stopped, yielded };
}

test('junction: the dirt road yields to the main street, the car on the left to the car on the right', () => {
  // Node 6: main street (edge 1 towards it) and a dirt road (edge 6) arriving together.
  for (const back of [30, 40, 50]) {
    const r = meet(1, [1, 'fwd', back], [6, 'fwd', 25]);
    assert.equal(r.enter[0].node, r.enter[1].node);
    assert.ok(r.yielded[1] && r.stopped[1] && !r.yielded[0], `back ${back}: the dirt car waits`);
    assert.ok(r.enter[1].t > r.enter[0].t + 1, `back ${back}: main street first`);
  }
  // Node 7: three dirt roads; the car from edge 7 has the other one on its right and waits.
  const r = meet(1, [7, 'bwd', 30], [9, 'fwd', 30]);
  assert.ok(r.yielded[0] && !r.yielded[1] && r.enter[0].t > r.enter[1].t);
});

test('junction: a left turn yields to oncoming traffic going straight', () => {
  // Node 5 on the main street: from edge 2 (towards node 5) and from edge 1 (towards node 5).
  let checked = 0;
  for (let seed = 1; seed <= 40 && checked < 2; seed++) {
    const r = meet(seed, [2, 'bwd', 30], [1, 'bwd', 32]);
    if (!r.enter[0] || !r.enter[1] || r.enter[0].node !== r.enter[1].node) continue;
    const left = t => t > PILOT.turnAngle, straight = t => Math.abs(t) < PILOT.turnAngle;
    for (const [me, other] of [[0, 1], [1, 0]]) {
      if (!left(r.enter[me].turn) || !straight(r.enter[other].turn)) continue;
      assert.ok(r.yielded[me] && !r.yielded[other], `seed ${seed}: the left turn waits`);
      assert.ok(r.enter[me].t > r.enter[other].t);
      checked++;
    }
  }
  assert.ok(checked >= 1, 'found a left turn against oncoming traffic');
});

test('following: a queue stops behind a car stopped for the player, 5 m bumper gaps, no contact', () => {
  const main = graph.edges.find(e => e.length > 1500 && e.cls === 'asphalt');
  const starts = [{ edge: main.id, dir: 'fwd', s: 300 }, { edge: main.id, dir: 'fwd', s: 280 }, { edge: main.id, dir: 'fwd', s: 255 }];
  const traffic = createTraffic({ graph, seed: 5, max: 3, starts });
  const lead = traffic.vehicles[0].pilot, p = lead.pointAt(60), dog = { x: p.x, z: p.z, r: .3 };
  let minGap = Infinity;
  for (let i = 0; i < 40 / H; i++) {
    traffic.update(H, [dog], {});
    const [a, b, c] = traffic.vehicles.map(v => v.pilot.state);
    for (const [f, r] of [[a, b], [b, c]]) {
      const gap = Math.hypot(f.x - r.x, f.z - r.z) - 2 * PILOT.footprint.halfLength;
      minGap = Math.min(minGap, gap);
    }
  }
  const states = traffic.vehicles.map(v => v.pilot.state);
  assert.ok(states.every(s => s.speed === 0), 'the queue stands');
  for (const [f, r] of [[states[0], states[1]], [states[1], states[2]]]) {
    const gap = Math.hypot(f.x - r.x, f.z - r.z) - 2 * PILOT.footprint.halfLength;
    assert.ok(gap > PILOT.follow.gap - .5 && gap < PILOT.follow.gap + 1.5, `standing gap ${gap.toFixed(2)} m`);
  }
  assert.ok(minGap > PILOT.follow.minGap, `closest ${minGap.toFixed(2)} m`);
  // The player leaves: the queue drives off.
  for (let i = 0; i < 10 / H; i++) traffic.update(H, [], {});
  assert.ok(traffic.vehicles.every(v => v.pilot.state.speed > 3));
});

test('freeze with a fleet equals stepping with the same context', () => {
  const ctx = { player: { x: spawn.x, z: spawn.z }, visible: viewCone(view) };
  const a = createTraffic({ graph, seed: 2, view, max: 4, freeze: 30 });
  a.update(H, [], ctx);
  const b = createTraffic({ graph, seed: 2, view, max: 4 });
  for (let i = 0; i < 30 / H; i++) b.update(H, [], ctx);
  assert.deepEqual(a.vehicles.map(v => [v.id, v.pilot.state.x, v.pilot.state.z]), b.vehicles.map(v => [v.id, v.pilot.state.x, v.pilot.state.z]));
  const held = JSON.stringify(a.instances);
  a.update(1, [], ctx);
  assert.equal(JSON.stringify(a.instances), held);
});
