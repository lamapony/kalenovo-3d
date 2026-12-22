import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTraffic, fleetSize, viewCone } from '../src/life/traffic/traffic.js';
import { createLanePilot, PILOT } from '../src/life/traffic/lanePilot.js';
import { MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { createActors } from '../src/life/actors/actors.js';
import { actorCounts } from '../src/life/actors/kinds.js';
import { graph, rects, fences, railings, meta, view, spawn } from './actorsWorld.js';

const H = PILOT.step;
const main = graph.edges.find(e => e.name === MAIN_STREET && e.length > 1500);
// Distance from a circle centre to a vehicle footprint rectangle (0 inside).
function rectDistance(x, z, v) {
  const s = v.pilot.state, f = v.type.footprint, dx = x - s.x, dz = z - s.z, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  const a = Math.max(0, Math.abs(dx * fx + dz * fz) - f.halfLength), b = Math.max(0, Math.abs(dx * fz - dz * fx) - f.halfWidth);
  return Math.hypot(a, b);
}

test('fleet plus actors for ten minutes, 3 seeds: no car ever touches a person or an animal, none stands 60 s', () => {
  for (const seed of [1, 2, 3]) {
    const visible = viewCone(view);
    const traffic = createTraffic({ graph, seed, max: fleetSize(2), view });
    const actors = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(2), view, limit: meta.halfSizeM - 12 });
    const player = { x: spawn.x, z: spawn.z, r: .35 }, ctx = { player, visible };
    const obstacles = [];
    let close = 0, slowing = 0;
    const still = new Map();
    for (let i = 0; i < 600 / H; i++) {
      obstacles.length = 0;
      // The player stands in the spawn junction (cars would queue for it): actors only here.
      obstacles.push(...actors.obstacles);
      traffic.update(H, obstacles, ctx);
      actors.update(H, { cars: traffic.vehicles, player, visible });
      for (const v of traffic.vehicles) {
        if (v.pilot.state.slowing) slowing++;
        // Nobody blocks a car for good: actors step off the road for a waiting car.
        const t = Math.abs(v.pilot.state.speed) < .05 ? (still.get(v.id) ?? 0) + H : 0;
        still.set(v.id, t);
        assert.ok(t < 60, `seed ${seed}: car ${v.id} stood for 60 s`);
        for (const a of actors.actors) {
          if (Math.abs(a.x - v.pilot.state.x) > 8 || Math.abs(a.z - v.pilot.state.z) > 8) continue;
          const d = rectDistance(a.x, a.z, v);
          assert.ok(d > a.r, `seed ${seed}: car ${v.id} touches ${a.kind} ${a.id} (${d.toFixed(2)} m) at ${(i * H).toFixed(1)} s`);
          if (d < 1.5) close++;
        }
      }
    }
    assert.ok(close > 0 && slowing > 0, `seed ${seed}: cars never met actors (close ${close}, slowing ${slowing})`);
  }
});

test('a car stops for a person in its corridor, says who blocks it, and goes on when they leave', () => {
  const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
  pilot.fastForward(12);
  const p = pilot.pointAt(PILOT.overhang + 14), person = { x: p.x, z: p.z, r: .35, slow: true, honk: false };
  for (let i = 0; i < 15 / H; i++) pilot.advance(H, [person]);
  assert.equal(pilot.state.speed, 0);
  assert.equal(pilot.state.blockedBy, person);
  for (let i = 0; i < 5 / H; i++) pilot.advance(H, []);
  assert.ok(pilot.state.speed > 3 && !pilot.state.blocked && pilot.state.blockedBy === null);
});

test('a cow standing on the road: the car waits behind it (blocked by an animal) and drives on after', () => {
  const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
  pilot.fastForward(12);
  const p = pilot.pointAt(PILOT.overhang + 20), cow = { x: p.x, z: p.z, r: 1.1, slow: true, honk: true };
  let minGap = Infinity;
  for (let i = 0; i < 30 / H; i++) {
    pilot.advance(H, [cow]);
    const s = pilot.state, along = (cow.x - s.x) * Math.sin(s.heading) + (cow.z - s.z) * Math.cos(s.heading);
    minGap = Math.min(minGap, along - PILOT.wheelbase / 2 - PILOT.overhang - cow.r);
  }
  assert.equal(pilot.state.speed, 0);
  assert.ok(pilot.state.blockedBy?.honk);
  assert.ok(minGap > PILOT.obstacle.minGap);
  for (let i = 0; i < 6 / H; i++) pilot.advance(H, []);
  assert.ok(pilot.state.speed > 3);
});

test('passing a person on the verge closer than 3 m: about 10 km/h, without stopping; farther: full speed', () => {
  const run = lateral => {
    const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
    pilot.fastForward(12);
    const s = pilot.state, p = pilot.pointAt(PILOT.overhang + 40), rx = -Math.cos(p.heading), rz = Math.sin(p.heading);
    const person = { x: p.x + rx * lateral, z: p.z + rz * lateral, r: .35, slow: true };
    let passing = Infinity, min = Infinity;
    for (let i = 0; i < 12 / H; i++) {
      pilot.advance(H, [person]);
      const along = (person.x - s.x) * Math.sin(s.heading) + (person.z - s.z) * Math.cos(s.heading);
      if (Math.abs(along) < 1) passing = Math.min(passing, s.speed);
      min = Math.min(min, s.speed);
    }
    return { passing, min };
  };
  const near = run(.9 + 2.2 + .35), far = run(.9 + 4.5 + .35);
  assert.ok(near.passing <= 10 / 3.6 + .05, `passing at ${(near.passing * 3.6).toFixed(1)} km/h`);
  assert.ok(near.min > 2, 'it must not stop');
  assert.ok(far.passing > 24 / 3.6, `far: ${(far.passing * 3.6).toFixed(1)} km/h`);
});

test('initial placement and respawns keep every herd member, person and dog clear of car footprints (seed 45, density 2)', () => {
  // Seed 45 (cow follower) and seed 46 (cow leader) at density 2 previously spawned inside a car at t = 0.
  for (const seed of [45, 46]) {
    const visible = viewCone(view);
    const traffic = createTraffic({ graph, seed, max: fleetSize(2), view });
    const actors = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(2), view, cars: traffic.vehicles, limit: meta.halfSizeM - 12 });
    const checkAll = label => {
      for (const a of actors.actors) for (const v of traffic.vehicles) {
        if (Math.abs(a.x - v.pilot.state.x) > 8 || Math.abs(a.z - v.pilot.state.z) > 8) continue;
        const d = rectDistance(a.x, a.z, v);
        assert.ok(d > a.r, `seed ${seed} (${label}): ${a.kind} ${a.id} overlaps car ${v.id} (dist ${d.toFixed(3)} <= r ${a.r})`);
      }
    };
    checkAll('t=0');
    const player = { x: spawn.x, z: spawn.z, r: .35 };
    for (let i = 0; i < 60 / H; i++) {
      traffic.update(H, [...actors.obstacles], { player, visible });
      actors.update(H, { cars: traffic.vehicles, player, visible });
      checkAll(`t=${(i * H).toFixed(2)}`);
    }
  }

  // Respawns: park cars directly on road lanes near spawn candidates and move the player to trigger herd, people and dog respawns.
  const traffic = createTraffic({ graph, seed: 45, max: fleetSize(2), view });
  const actors = createActors({ graph, rects, fences, rails: railings, seed: 45, counts: actorCounts(2), view, cars: traffic.vehicles, limit: meta.halfSizeM - 12 });
  let herdRespawns = 0, otherRespawns = 0;
  for (let step = 0; step < 300; step++) {
    const px = spawn.x + Math.sin(step * .25) * 400, pz = spawn.z + Math.cos(step * .19) * 300;
    actors.step({ cars: traffic.vehicles, player: { x: px, z: pz, r: .35 }, visible: () => false });
    for (const a of actors.actors) {
      if (a.jumped) { if (a.kind === 'cow') herdRespawns++; else otherRespawns++; }
      for (const v of traffic.vehicles) {
        if (Math.abs(a.x - v.pilot.state.x) > 8 || Math.abs(a.z - v.pilot.state.z) > 8) continue;
        const d = rectDistance(a.x, a.z, v);
        assert.ok(d > a.r, `respawn step ${step}: ${a.kind} ${a.id} overlaps car ${v.id} (dist ${d.toFixed(3)} <= r ${a.r})`);
      }
    }
  }
  assert.ok(herdRespawns > 0 && otherRespawns > 0, `expected respawns (herds ${herdRespawns}, others ${otherRespawns})`);
});
