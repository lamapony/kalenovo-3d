import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPointHash, createRectIndex, createRoadIndex } from '../src/life/actors/space.js';
import { actorCounts, KINDS, PEOPLE_ORDER } from '../src/life/actors/kinds.js';
import { createActors, lerpPose, ACTORS } from '../src/life/actors/actors.js';
import { personInstance } from '../src/life/people/instances.js';
import { animalInstance } from '../src/life/animals/instances.js';
import { inRect } from '../src/village/plan.js';
import { createFenceIndex } from '../src/playerMove.js';
import { randomGenerator } from '../src/geo.js';
import { graph, rects, fences, railings, meta, view, spawn } from './actorsWorld.js';

const limit = meta.halfSizeM - 12;

test('point hash: queries equal brute force, blocked uses item radii', () => {
  const r = randomGenerator(5), hash = createPointHash(8), items = [];
  for (let i = 0; i < 300; i++) items.push({ x: (r() - .5) * 200, z: (r() - .5) * 200, r: .2 + r() });
  for (const it of items) hash.insert(it);
  const out = [];
  for (let k = 0; k < 200; k++) {
    const x = (r() - .5) * 220, z = (r() - .5) * 220, rad = r() * 12;
    const want = items.filter(it => (it.x - x) ** 2 + (it.z - z) ** 2 <= rad * rad);
    assert.deepEqual(new Set(hash.query(x, z, rad, out)), new Set(want));
    const blocked = items.some(it => (it.x - x) ** 2 + (it.z - z) ** 2 < (it.r + .3) ** 2);
    assert.equal(hash.blocked(x, z, .3), blocked);
  }
  hash.clear();
  assert.equal(hash.query(0, 0, 500, out).length, 0);
});

test('rect index equals inRect over all rects; road index depth is positive only on roads', () => {
  const index = createRectIndex(rects), r = randomGenerator(9);
  for (let k = 0; k < 4000; k++) {
    const h = rects[Math.floor(r() * rects.length)], x = h.x + (r() - .5) * 30, z = h.z + (r() - .5) * 30, m = r() * .6;
    assert.equal(index.blocked(x, z, m), rects.some(q => inRect(x, z, q, m)));
  }
  const roads = createRoadIndex(graph), e = graph.edges[0], [x, z] = e.pts[5];
  assert.ok(Math.abs(roads.depth(x, z) - e.width / 2) < .01);
  const [x1, z1] = e.pts[6], tx = x1 - x, tz = z1 - z, l = Math.hypot(tx, tz);
  assert.ok(roads.depth(x + tz / l * (e.width / 2 + 2), z - tx / l * (e.width / 2 + 2)) < -1.9);
});

test('counts: 14 people, 4 cows in one herd, 3 dogs at density 1; 24, 8, 4 at 2; halved on WebGL2 and on low quality', () => {
  assert.deepEqual(actorCounts(1), { people: 14, dogs: 3, herds: [4], cows: 4, horses: 3 });
  assert.deepEqual(actorCounts(2), { people: 24, dogs: 4, herds: [4, 4], cows: 8, horses: 5 });
  assert.deepEqual(actorCounts(0), { people: 0, dogs: 0, herds: [], cows: 0, horses: 0 });
  assert.deepEqual(actorCounts(1, { webgl: true }), { people: 7, dogs: 2, herds: [3], cows: 3, horses: 2 });
  assert.deepEqual(actorCounts(2, { webgl: true }), { people: 12, dogs: 2, herds: [4], cows: 4, horses: 3 });
  assert.equal(actorCounts(2, { webgl: true, low: true }).people, 6);
  assert.equal(PEOPLE_ORDER.length, 24);
  for (const k of ['adult', 'child', 'granny', 'tipsy']) assert.ok(PEOPLE_ORDER.slice(0, 7).includes(k), k);
  assert.ok(Object.values(KINDS).every(k => k.r > 0 && k.obstacleR >= k.r));
});

// Runs actors for `seconds`, checking every step: centre outside every house, no move through a
// fence, finite. -> actors
function simulate(seed, seconds, counts = actorCounts(2), onStep = null) {
  const A = createActors({ graph, rects, fences, rails: railings, seed, counts, view, limit });
  const fenceIndex = createFenceIndex(fences);
  // Test-side house grid (by rect centre; every rect is smaller than the 3x3 cells around a point).
  const cell = 30, grid = new Map();
  for (const h of rects) { const k = `${Math.floor(h.x / cell)},${Math.floor(h.z / cell)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(h); }
  const inHouse = (x, z) => {
    for (let gx = Math.floor(x / cell) - 1; gx <= Math.floor(x / cell) + 1; gx++)
      for (let gz = Math.floor(z / cell) - 1; gz <= Math.floor(z / cell) + 1; gz++)
        for (const h of grid.get(`${gx},${gz}`) ?? []) if (inRect(x, z, h, 0)) return true;
    return false;
  };
  const ctx = { player: { x: spawn.x, z: spawn.z, r: .3 } };
  for (let i = 0; i < seconds / ACTORS.step; i++) {
    A.step(ctx);
    for (const a of A.actors) {
      for (const v of [a.x, a.z, a.y, a.heading, a.phase, a.amount]) assert.ok(Number.isFinite(v), `${a.kind} ${a.id} not finite`);
      assert.ok(!inHouse(a.x, a.z), `${a.kind} ${a.id} inside a house at ${(i * ACTORS.step).toFixed(1)} s`);
      if (!a.jumped) assert.ok(!fenceIndex.blockedMove(a.px, a.pz, a.x, a.z, 0), `${a.kind} ${a.id} through a fence at ${(i * ACTORS.step).toFixed(1)} s`);
    }
    onStep?.(A, i);
  }
  return A;
}

test('ten simulated minutes, 3 seeds, real data: never inside a house or through a fence, finite, everyone moves', () => {
  for (const seed of [1, 2, 3]) {
    const travelled = new Map(), states = new Set();
    const A = simulate(seed, 600, actorCounts(2), A => {
      for (const a of A.actors) {
        if (!a.jumped) travelled.set(a.id, (travelled.get(a.id) ?? 0) + Math.hypot(a.x - a.px, a.z - a.pz));
        states.add(`${a.kind}:${a.state}`);
      }
    });
    assert.equal(A.actors.length, 24 + 8 + 4 + 5);
    for (const a of A.actors) assert.ok((travelled.get(a.id) ?? 0) > 60, `seed ${seed}: ${a.kind} ${a.id} moved only ${travelled.get(a.id)?.toFixed(1)} m`);
    for (const s of ['adult:chat', 'granny:stand', 'cow:graze', 'cow:walk', 'dog:sniff', 'dog:trot']) assert.ok(states.has(s), `seed ${seed}: no ${s}`);
  }
});

test('herds keep together: followers stay near their leader', () => {
  let far = 0, n = 0;
  simulate(4, 300, actorCounts(1), A => {
    for (const a of A.actors) if (a.kind === 'cow' && !a.leader) { n++; if (Math.hypot(a.x - a.lead.x, a.z - a.lead.z) > 20) far++; }
  });
  assert.ok(far / n < .05, `followers away from the leader ${(100 * far / n).toFixed(1)} % of the time`);
});

test('deterministic by seed; the start view shows people, the first herd and a dog', () => {
  const a = simulate(7, 30), b = simulate(7, 30);
  assert.deepEqual(a.actors.map(x => [x.kind, x.x, x.z, x.heading]), b.actors.map(x => [x.kind, x.x, x.z, x.heading]));
  const A = createActors({ graph, rects, fences, rails: railings, seed: 7, counts: actorCounts(1), view, limit });
  const inView = x => { const dx = x.x - view.x, dz = x.z - view.z, d = Math.hypot(dx, dz); return d < 130 && (dx * view.fx + dz * view.fz) / d > .8; };
  assert.ok(A.actors.filter(x => x.kind !== 'cow' && x.kind !== 'dog' && inView(x)).length >= 5);
  assert.ok(A.actors.some(x => x.kind === 'cow' && x.leader && inView(x)));
  assert.ok(A.actors.some(x => x.kind === 'dog' && inView(x)));
  const p = lerpPose(A.actors[0], .5);
  assert.ok(Number.isFinite(p.x + p.y + p.z + p.heading));
});

test('spawn and despawn only out of view, far from the player', () => {
  const visible = (x, z) => Math.hypot(x - spawn.x, z - spawn.z) < 120 || (x - spawn.x) * view.fx + (z - spawn.z) * view.fz > 0;
  const A = createActors({ graph, rects, fences, rails: railings, seed: 11, counts: actorCounts(2), view, visible, limit });
  const ctx = { player: { x: spawn.x, z: spawn.z, r: .3 }, visible };
  let jumps = 0;
  for (let i = 0; i < 300 / ACTORS.step; i++) {
    const before = new Map(A.actors.map(a => [a.id, [a.x, a.z]]));
    A.step(ctx);
    for (const a of A.actors) {
      if (!a.jumped) continue;
      jumps++;
      const [ox, oz] = before.get(a.id);
      assert.ok(!visible(ox, oz) && !visible(a.x, a.z), 'a jump in view');
      const d = Math.hypot(a.x - spawn.x, a.z - spawn.z);
      assert.ok(Math.hypot(ox - spawn.x, oz - spawn.z) > ACTORS.despawn - 1 && d < ACTORS.far + 12, `respawn at ${d.toFixed(0)} m`);
    }
  }
  assert.ok(jumps > 0, 'nobody respawned in 5 minutes');
});

test('all fields packed for people and animals stay finite across many steps, and a trotting village dog raises trot above 0', () => {
  const A = createActors({ graph, rects, fences, rails: railings, seed: 1, counts: actorCounts(2), view, limit });
  const ctx = { player: { x: spawn.x, z: spawn.z, r: .3 } };
  const pose = {}, personState = {}, animalState = {};
  let maxDogTrot = 0, trottingSteps = 0;
  for (let i = 0; i < 120 / ACTORS.step; i++) {
    A.step(ctx);
    for (const a of A.actors) {
      lerpPose(a, .5, pose);
      const packed = a.kind === 'cow' || a.kind === 'dog' || a.kind === 'horse'
        ? animalInstance(a, pose, animalState, a.kind === 'dog' ? .2 : 0)
        : personInstance(a, pose, personState);
      for (const [k, v] of Object.entries(packed)) {
        assert.ok(typeof v === 'number' && Number.isFinite(v), `${a.kind} ${a.id} field ${k} = ${v} at step ${i}`);
      }
      if (a.kind === 'dog') {
        assert.ok(packed.trot >= 0 && packed.trot <= 1, `dog trot out of range: ${packed.trot}`);
        if (a.state === 'trot') {
          trottingSteps++;
          maxDogTrot = Math.max(maxDogTrot, packed.trot);
        }
      }
    }
  }
  assert.ok(trottingSteps > 0, 'expected village dogs to trot');
  assert.ok(maxDogTrot > .3, `expected trotting dog trot > 0.3, got ${maxDogTrot}`);
});
