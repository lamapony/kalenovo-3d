// Street railings are solid for cows and horses, and their targets know about them (rails.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRails } from '../src/life/actors/rails.js';
import { createActors, ACTORS, vergeAt } from '../src/life/actors/actors.js';
import { actorCounts } from '../src/life/actors/kinds.js';
import { REACT } from '../src/life/actors/reactions.js';
import { createRoadIndex } from '../src/life/actors/space.js';
import { createTraffic, fleetSize, viewCone } from '../src/life/traffic/traffic.js';
import { PILOT } from '../src/life/traffic/lanePilot.js';
import { nearestOnGraph } from '../src/life/graph/laneGraph.js';
import { createFenceIndex } from '../src/playerMove.js';
import { graph, rects, fences, railings, meta, view, spawn } from './actorsWorld.js';

const limit = meta.halfSizeM - 12;
const railSegments = railings.flatMap(r => r.pts.slice(1).map((b, i) => ({ a: r.pts[i], b })));
const railIndex = createFenceIndex(railSegments), fenceIndex = createFenceIndex(fences);
const crossesRail = a => !a.jumped && railIndex.blockedMove(a.px, a.pz, a.x, a.z, 0);
const herd = a => a.kind === 'cow' || a.kind === 'horse';

test('the railing runs: south runs plus the north run and the corner; each faces the road', () => {
  const R = createRails(railings, createRoadIndex(graph));
  assert.equal(R.runs.length, railings.length);
  assert.ok(R.runs.length > 30);
  const roads = createRoadIndex(graph);
  for (const run of R.runs) for (const s of run.segs) {
    const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
    assert.ok(roads.depth(mx + s.nx, mz + s.nz) > roads.depth(mx - s.nx, mz - s.nz), 'normal toward the road');
  }
});

test('guide: a target behind a railing moves in front of it; behind one, round its nearer end; push off a railing', () => {
  // A straight railing along x from 0 to 10 at z = 0, the road at z < 0.
  const roads = { depth: (x, z) => -z };
  const R = createRails([{ pts: [[0, 0], [5, 0], [10, 0]] }], roads), r = .5;
  assert.deepEqual(R.guide(4, -2, r, 7, -1.5), { x: 7, z: -1.5, mode: 'direct' });
  const front = R.guide(4, -2, r, 6, 3);
  assert.equal(front.mode, 'front');
  assert.ok(Math.abs(front.x - 6) < 1e-9 && front.z < -r && front.z > -1.5);
  const round = R.guide(3, 2, r, 6, -3);
  assert.equal(round.mode, 'round');
  assert.ok(round.x < -r && round.z > 0, `round ${round.x}, ${round.z}`);
  // Past the end already: to a spot beside the end on the road side, from where the goal is open.
  const past = R.guide(-1.7, 0, r, 3, .8);
  assert.equal(past.mode, 'round');
  assert.ok(past.z < 0);
  assert.ok(!R.blockedMove(past.x, past.z, 3, -(r + .45), r));
  assert.equal(R.guide(past.x, past.z, r, 3, .8).mode, 'front');
  const out = R.pushOut(5, .2, r);
  assert.ok(out && Math.abs(out.z - (r + .1)) < 1e-9);
  assert.equal(R.pushOut(5, -2, r), null);
});

test('ten minutes with cars, seeds 1 to 4, density 1 and 2: no cow or horse crosses a railing or walks on the spot over 30 s, no car is held over 60 s', () => {
  const H = PILOT.step;
  for (const dens of [1, 2]) for (const seed of [1, 2, 3, 4]) {
    const visible = viewCone(view);
    const traffic = createTraffic({ graph, seed, max: fleetSize(dens), view });
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(dens), view, limit, cars: traffic.vehicles });
    const player = { x: spawn.x, z: spawn.z, r: .35 }, ctx = { player, visible }, obstacles = [];
    const win = new Map(), hold = new Map();
    let crossings = 0, walkInPlace = 0, held = 0;
    for (let i = 0; i < 600 / H; i++) {
      obstacles.length = 0;
      for (const o of A.obstacles) obstacles.push(o);
      traffic.update(H, obstacles, ctx);
      A.update(H, { cars: traffic.vehicles, player, visible });
      const t = i * H;
      for (const a of A.actors) {
        if (!herd(a)) continue;
        if (crossesRail(a)) crossings++;
        // Walking on the spot: walking (or stepping off the road) all the time, never 1.5 m from
        // where the window started. (People are left as they were: a running child already zigzags
        // on one spot for up to 40 s with or without railings.)
        if (!((a.state === 'walk' || a.clearing) && !a.waiting) || a.jumped) { win.delete(a); continue; }
        let w = win.get(a);
        if (!w) win.set(a, w = { t, x: a.x, z: a.z });
        if (Math.hypot(a.x - w.x, a.z - w.z) > 1.5) win.set(a, { t, x: a.x, z: a.z });
        else walkInPlace = Math.max(walkInPlace, t - w.t);
      }
      for (const v of traffic.vehicles) {
        const s = v.pilot.state, h = Math.abs(s.speed) < .05 && s.blockedBy?.actor ? (hold.get(v) ?? 0) + H : 0;
        hold.set(v, h);
        held = Math.max(held, h);
      }
    }
    assert.equal(crossings, 0, `density ${dens} seed ${seed}: railing crossings`);
    assert.ok(walkInPlace < 30, `density ${dens} seed ${seed}: walked on the spot ${walkInPlace.toFixed(1)} s`);
    assert.ok(held < 60, `density ${dens} seed ${seed}: a car held ${held.toFixed(1)} s`);
  }
});

// Railing places on the real street: the middle of the longest runs, spread along it, plus the
// north run. -> [{ x, z, nx, nz }] (railing point, road normal)
function railPlaces(n) {
  const R = createRails(railings, createRoadIndex(graph));
  const runs = R.runs.map(run => ({ run, len: run.segs.reduce((s, g) => s + g.l, 0) })).filter(o => o.len >= 12);
  const north = runs.filter(o => railings[R.runs.indexOf(o.run)].side === 1);
  runs.sort((a, b) => a.run.segs[0].ax - b.run.segs[0].ax);
  const picked = [...north];
  for (let k = 0; picked.length < n; k++) picked.push(runs[Math.floor(k * runs.length / (n - north.length))]);
  return picked.map(({ run }) => { const s = run.segs[Math.floor(run.segs.length / 2)]; return { x: s.ax, z: s.az, nx: s.nx, nz: s.nz, tx: s.tx, tz: s.tz }; });
}

// Puts a herd (leader first) in the road in front of the railing at p, in a line along it, its
// route on that road edge.
function placeHerd(group, p) {
  const [L] = group, n = nearestOnGraph(graph, p.x, p.z, 30);
  group.forEach((a, k) => {
    const along = (k - 1) * 2.6, lat = a.r + .8 + (k % 2) * .6;
    Object.assign(a, { x: p.x + p.tx * along + p.nx * lat, z: p.z + p.tz * along + p.nz * lat, state: 'graze', timer: 30, flee: null, clearing: null, rejoin: null, hold: null, link: null });
    Object.assign(a, { px: a.x, pz: a.z, heading: Math.atan2(p.tx, p.tz) });
  });
  const e = graph.edges[n.edge], c = vergeAt(e, n.s, 1, 0);
  const side = Math.sign((L.x - c.x) * c.tz - (L.z - c.z) * c.tx) || 1;
  L.route = { edge: n.edge, s: n.s, dir: 1, side, off: e.width / 2 - 1 };
  for (const a of group.slice(1)) a.route = L.route;
}

test('a bark beside a railing at 6 places: the horses and the cows run off, cross no railing or fence, look back (horses) and graze', () => {
  const places = railPlaces(6);
  assert.equal(places.length, 6);
  for (const [i, p] of places.entries()) for (const kind of ['horse', 'cow']) {
    const A = createActors({ graph, rects, fences, rails: railings, seed: 1 + i, counts: actorCounts(1), view, limit });
    const L = A.actors.find(a => a.kind === kind && a.leader), group = [L, ...L.members];
    // Keep everyone else away.
    for (const a of A.actors) if (!group.includes(a)) Object.assign(a, { x: a.x + 5000, z: a.z + 5000, px: a.x + 5000, pz: a.z + 5000 });
    placeHerd(group, p);
    // The dog: across the road (even places) or on the road behind them (odd places).
    const b = i % 2 ? { x: p.x - p.tx * 8 + p.nx * 2, z: p.z - p.tz * 8 + p.nz * 2 } : { x: p.x + p.nx * 9, z: p.z + p.nz * 9 };
    const player = { x: b.x, z: b.z, r: .3 }, ctx = { player };
    A.step(ctx);
    A.hear(b.x, b.z);
    A.step(ctx);
    const hear = kind === 'horse' ? REACT.horse.hear : REACT.cow.hear;
    const near = group.filter(a => Math.hypot(a.x - b.x, a.z - b.z) <= hear);
    assert.ok(near.length >= 2, `place ${i} ${kind}: ${near.length} heard`);
    for (const a of near) assert.equal(a.state, 'flee', `place ${i} ${kind}: flees`);
    const start = new Map(near.map(a => [a, [a.x, a.z]])), seen = new Map(near.map(a => [a, { phases: new Set(), look: null, grazed: false, fled: false }]));
    for (let k = 0; k < 30 / ACTORS.step; k++) {
      A.step(ctx);
      for (const a of group) {
        assert.ok(!crossesRail(a), `place ${i} ${kind} ${a.id}: crossed a railing`);
        assert.ok(!fenceIndex.blockedMove(a.px, a.pz, a.x, a.z, 0) || a.jumped, `place ${i} ${kind} ${a.id}: through a fence`);
      }
      for (const a of near) {
        const s = seen.get(a);
        if (a.flee) { s.fled = true; if (a.flee.phase) s.phases.add(a.flee.phase); }
        if (a.flee?.phase === 'look' && a.flee.t > 1.5 && s.look === null) {
          const want = Math.atan2(b.x - a.x, b.z - a.z);
          s.look = Math.abs(Math.atan2(Math.sin(want - a.heading), Math.cos(want - a.heading)));
        }
        if (s.fled && !a.flee && a.state === 'graze') s.grazed = true;
      }
    }
    for (const a of near) {
      const s = seen.get(a), [x0, z0] = start.get(a), ran = Math.hypot(a.x - x0, a.z - z0);
      assert.ok(ran > 3, `place ${i} ${kind} ${a.id}: ran ${ran.toFixed(1)} m`);
      assert.ok(s.grazed, `place ${i} ${kind} ${a.id}: grazed after running`);
      if (kind === 'horse') {
        assert.ok(s.phases.has('run') && s.phases.has('look'), `place ${i}: phases ${[...s.phases]}`);
        assert.ok(s.look !== null && s.look < .5, `place ${i} horse ${a.id}: looks back (${s.look})`);
      }
    }
  }
});

test('people and village dogs keep their start places, looks and routes with the railings, for the same lifeSeed', () => {
  for (const seed of [1, 2, 3, 4, 9]) for (const dens of [1, 2]) {
    const counts = actorCounts(dens);
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts, view, limit });
    const B = createActors({ graph, rects, fences, seed, counts, view, limit });
    const others = X => X.actors.filter(a => !herd(a)).map(a => [a.id, a.kind, a.x, a.z, a.heading, JSON.stringify(a.look), JSON.stringify(a.route)]);
    assert.deepEqual(others(A), others(B), `seed ${seed} density ${dens}`);
  }
});
