import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REACT, personHears, attending, lookYaw, waveEnvelope, stepAwayTarget, sideOf, fleeSide, dogHears, barkPose } from '../src/life/actors/reactions.js';
import { createActors, ACTORS } from '../src/life/actors/actors.js';
import { actorCounts } from '../src/life/actors/kinds.js';
import { randomGenerator } from '../src/geo.js';
import { nearestOnGraph } from '../src/life/graph/laneGraph.js';
import { graph, rects, fences, railings, meta, view, osm } from './actorsWorld.js';
import { createLife } from '../src/life/index.js';

const limit = meta.halfSizeM - 12;
const H = ACTORS.step;

test('person hears a bark: seeded look time, some wave, some step aside, nothing beyond 12 m', () => {
  assert.equal(personHears(12.01, randomGenerator(1)), null);
  assert.equal(personHears(NaN, randomGenerator(1)), null);
  const plans = Array.from({ length: 400 }, (_, i) => personHears(5, randomGenerator(i + 1)));
  assert.ok(plans.every(p => p.time >= REACT.person.look[0] && p.time <= REACT.person.look[1]));
  const waves = plans.filter(p => p.wave).length, steps = plans.filter(p => p.step).length;
  assert.ok(waves > 100 && waves < 180, `waves ${waves}`);
  assert.ok(steps > 50 && steps < 120, `steps ${steps}`);
  assert.ok(plans.every(p => !(p.wave && p.step)) && plans.filter(p => p.step).every(p => p.step >= 1 && p.step <= 2));
  assert.deepEqual(personHears(5, randomGenerator(7)), personHears(5, randomGenerator(7)));
});

test('attention: starts within 2.5 m, ends beyond 3.5 m; head turn clamped; wave envelope', () => {
  assert.equal(attending(false, 2.4), true);
  assert.equal(attending(false, 3), false);
  assert.equal(attending(true, 3.4), true);
  assert.equal(attending(true, 3.6), false);
  assert.equal(attending(true, Infinity), false);
  assert.ok(Math.abs(lookYaw(0, 0, 0, 1, 1) - Math.PI / 4) < 1e-12); // forward is +z, left +x
  assert.equal(lookYaw(0, 0, 0, 0, -1), REACT.person.maxLook * Math.sign(Math.atan2(0, -1)));
  assert.equal(waveEnvelope(-1, 3), 0);
  assert.equal(waveEnvelope(1.5, 3), 1);
  assert.ok(waveEnvelope(.15, 3) > 0 && waveEnvelope(.15, 3) < 1);
  assert.equal(waveEnvelope(3.1, 3), 0);
});

test('step aside: along the verge away from the dog; cows flee to the far side of the road', () => {
  const p = stepAwayTarget(0, 0, 1, 0, -3, 1, 1.5);
  assert.deepEqual(p, { x: 1.5, z: 0 });
  assert.deepEqual(stepAwayTarget(0, 0, 1, 0, 3, 1, 1.5), { x: -1.5, z: 0 });
  assert.equal(sideOf(0, 1, 0, 0, 1, 0), -1);
  assert.equal(sideOf(0, -1, 0, 0, 1, 0), 1);
  assert.equal(fleeSide(1, 1), -1);
  assert.equal(fleeSide(1, -1), 1);
  assert.equal(fleeSide(-1, 0), -1);
  assert.equal(fleeSide(0, 0), 1);
});

test('village dog: bark-back plan within 25 m, bark head and jaw pulse like the player', () => {
  assert.equal(dogHears(25.5, randomGenerator(2)), null);
  const plan = dogHears(20, randomGenerator(2));
  assert.ok(plan.delay >= .2 && plan.delay <= .7 && plan.approach >= 3 && plan.approach <= 5);
  assert.deepEqual(barkPose(-1), { bark: 0, jaw: 0 });
  const mid = barkPose(REACT.dog.bark / 2);
  assert.ok(Math.abs(mid.bark - 1) < 1e-12 && mid.jaw > .5);
  assert.deepEqual(barkPose(REACT.dog.bark), { bark: 0, jaw: 0 });
});

// Real village actors (density 2), warmed up; a stand-in player that the test moves.
function world(seed = 1) {
  const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(2), view, limit });
  const ctx = { player: { x: 1e6, z: 1e6, r: .3 } };
  for (let i = 0; i < 20 / H; i++) A.step(ctx);
  return { A, ctx };
}
const run = (A, ctx, seconds, each) => { for (let i = 0; i < seconds / H; i++) { A.step(ctx); each?.(); } };
const dist = (a, x, z) => Math.hypot(a.x - x, a.z - z);
// A spot 6 m from the actor, off to its side (the player stands there and barks).
function besideOf(a, d = 6) { return { x: a.x + Math.cos(a.heading) * d, z: a.z - Math.sin(a.heading) * d }; }
// A spot d m ahead of the actor along its walk (on its verge).
function aheadOf(a, d) { return { x: a.x + Math.sin(a.heading) * d, z: a.z + Math.cos(a.heading) * d }; }

test('people within 12 m turn to a bark, some wave or step aside, then walk on; deterministic by seed', () => {
  const summary = seed => {
    const { A, ctx } = world(seed);
    const people = A.actors.filter(a => a.kind !== 'cow' && a.kind !== 'dog' && !a.clearing && a.state !== 'chat');
    const out = [];
    for (const a of people.slice(0, 8)) {
      const b = besideOf(a);
      Object.assign(ctx.player, b); // the dog barks where it stands
      A.hear(b.x, b.z);
      A.step(ctx);
      if (dist(a, b.x, b.z) > REACT.person.hear) continue;
      assert.equal(a.react?.mode, 'look', `${a.kind} ${a.id} reacts`);
      const x0 = a.x, z0 = a.z;
      run(A, ctx, .9);
      // Facing the bark within the head and body turn (or stepping aside along the verge first).
      const facing = Math.abs(Math.atan2(Math.sin(Math.atan2(b.x - a.x, b.z - a.z) - a.heading - a.headYaw), Math.cos(Math.atan2(b.x - a.x, b.z - a.z) - a.heading - a.headYaw)));
      if (!a.react.step) assert.ok(facing < .6, `${a.kind} ${a.id} faces the dog (${facing.toFixed(2)})`);
      out.push([a.id, a.react.wave, Boolean(a.react.step), +Math.hypot(a.x - x0, a.z - z0).toFixed(3)]);
      run(A, ctx, REACT.person.look[1] + .5);
      assert.equal(a.react, null);
      assert.ok(a.state === 'walk' || a.state === 'chat' || a.state === 'stand' || a.clearing, a.state);
    }
    return out;
  };
  const one = summary(1);
  assert.ok(one.length >= 6, `${one.length} heard`);
  assert.deepEqual(summary(1), one);
  const all = [...one, ...summary(2), ...summary(3)];
  assert.ok(all.some(r => r[1]), 'someone waves');
  assert.ok(all.some(r => r[2] && r[3] > .5), 'someone steps aside');
});

test('a walking person the dog comes close to stops and watches it, then walks on when it leaves', () => {
  const { A, ctx } = world(1);
  const a = A.actors.find(p => p.kind === 'adult' && p.state === 'walk' && !p.clearing && !p.link);
  // The dog right in front of it.
  Object.assign(ctx.player, { x: a.x + Math.sin(a.heading) * 1.6, z: a.z + Math.cos(a.heading) * 1.6 });
  run(A, ctx, 1);
  assert.equal(a.react?.mode, 'attend');
  assert.equal(a.speed, 0);
  const x0 = a.x, z0 = a.z;
  run(A, ctx, 2);
  assert.ok(Math.hypot(a.x - x0, a.z - z0) < .05, 'stands still');
  assert.ok(a.attend > .9);
  Object.assign(ctx.player, { x: a.x + 10, z: a.z + 10 });
  run(A, ctx, 1);
  assert.equal(a.react, null);
  run(A, ctx, 3);
  assert.ok(Math.hypot(a.x - x0, a.z - z0) > 1, 'walks on');
});

test('cows within 15 m of a bark trot away to the far verge, then graze', () => {
  const { A, ctx } = world(1);
  const cow = A.actors.find(c => c.kind === 'cow' && c.leader && !c.clearing);
  const n = nearestOnGraph(graph, cow.x, cow.z, 30);
  // The dog 6 m from the cow, toward the road axis side the cow is on.
  const b = besideOf(cow, 6);
  A.hear(b.x, b.z);
  A.step(ctx);
  assert.equal(cow.state, 'flee');
  const d0 = dist(cow, b.x, b.z);
  let maxSpeed = 0, trot = 0;
  run(A, ctx, REACT.cow.time + .5, () => { maxSpeed = Math.max(maxSpeed, cow.speed); trot = Math.max(trot, cow.trot); });
  assert.ok(dist(cow, b.x, b.z) > d0 + 2, `away: ${d0.toFixed(1)} -> ${dist(cow, b.x, b.z).toFixed(1)}`);
  assert.ok(maxSpeed > 1.2 && trot > .5, `trot ${maxSpeed}`);
  assert.notEqual(cow.state, 'flee');
  if (n) {
    const e = graph.edges[n.edge], p = e.pts, i = Math.min(p.length - 2, Math.floor(n.s / e.length * (p.length - 1)));
    const tx = p[i + 1][0] - p[i][0], tz = p[i + 1][1] - p[i][1], l = Math.hypot(tx, tz);
    const dogSide = sideOf(b.x, b.z, p[i][0], p[i][1], tx / l, tz / l), cowSide = sideOf(cow.x, cow.z, p[i][0], p[i][1], tx / l, tz / l);
    if (dogSide) assert.equal(cowSide, -dogSide, 'far side from the dog');
  }
  // A far bark does nothing.
  const other = A.actors.find(c => c.kind === 'cow' && c.state !== 'flee');
  const far = besideOf(other, 30);
  A.hear(far.x, far.z);
  A.step(ctx);
  assert.notEqual(other.state, 'flee');
});

test('village dogs within 25 m bark back once (an event) and trot toward the player dog, stopping short', () => {
  const { A, ctx } = world(1);
  const dog = A.actors.find(d => d.kind === 'dog' && !d.clearing && d.state !== 'lie');
  const b = aheadOf(dog, 14);
  Object.assign(ctx.player, b);
  A.hear(b.x, b.z);
  const barks = [];
  let maxBark = 0;
  const d0 = dist(dog, b.x, b.z);
  for (let i = 0; i < 6 / H; i++) {
    A.step(ctx);
    for (const e of A.events) barks.push({ ...e, t: i * H });
    maxBark = Math.max(maxBark, dog.bark);
  }
  const mine = barks.filter(e => e.actor === dog);
  assert.equal(mine.length, 1);
  assert.ok(mine[0].t >= REACT.dog.delay[0] - H && mine[0].t <= REACT.dog.delay[1] + H);
  assert.ok(maxBark > .9);
  assert.ok(dist(dog, b.x, b.z) < d0 - 3, `closer: ${d0.toFixed(1)} -> ${dist(dog, b.x, b.z).toFixed(1)}`);
  assert.ok(dist(dog, b.x, b.z) >= REACT.dog.stop - .5);
});

test('createLife: a bark reaches the actors; under lifeFreeze nothing reacts', () => {
  const houses = { rects, fenceColliders: fences, railings };
  const make = params => createLife({ params: { life: 1, lifeDensity: 1, lifeSeed: 1, player: 'dog', ...params }, meta, osm, houses, ground: () => 0, loadDogModel: () => null });
  for (const freeze of [null, 5]) {
    const life = make({ lifeFreeze: freeze });
    const camera = { position: { x: meta.defaultSpawn.x, y: 2, z: meta.defaultSpawn.z } };
    life.update(1 / 60, null);
    const person = life.actors.actors.find(a => a.kind === 'adult' && !a.clearing);
    life.player.place(person.x + 4, person.z, 0);
    life.player.bark();
    const before = person.react;
    for (let i = 0; i < 10; i++) life.update(1 / 60, null, { player: life.player, camera });
    if (freeze === null) assert.equal(person.react?.mode, 'look');
    else assert.equal(person.react, before);
    life.dispose();
  }
});

test('village bark sound: lower pitch than the player, quieter with distance, silent past 60 m', async () => {
  const { VILLAGE_BARK, villageBarkParams } = await import('../src/audio/sounds.js');
  assert.equal(villageBarkParams(61), null);
  assert.equal(villageBarkParams(NaN), null);
  const near = villageBarkParams(3, () => 0), mid = villageBarkParams(12, () => 1);
  assert.equal(near.gain, VILLAGE_BARK.gain);
  assert.ok(Math.abs(mid.gain - VILLAGE_BARK.gain / 2) < 1e-12);
  assert.equal(near.rate, VILLAGE_BARK.rate[0]);
  assert.equal(mid.rate, VILLAGE_BARK.rate[1]);
  assert.ok(VILLAGE_BARK.rate[1] < .95, 'below the player bark (0.95..1.05)');
});
