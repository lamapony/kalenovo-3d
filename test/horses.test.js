import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHorseGeometry, horseRig, horseGait, horseStride, HORSE_COATS, HORSE_DIMS, HORSE_GRAZE, HORSE_LEG } from '../src/life/animals/horse.js';
import { buildCowGeometry, cowRig } from '../src/life/animals/model.js';
import { PART, PART_COUNT, VERTEX_STRIDE } from '../src/life/dog/model.js';
import { legAngles, strideLength, GAIT_SPEEDS, quadrupedRig, blendOffsets } from '../src/life/rig.js';
import { animalInstance } from '../src/life/animals/instances.js';
import { createActors, ACTORS } from '../src/life/actors/actors.js';
import { actorCounts, KINDS, HORSE_PAINTS } from '../src/life/actors/kinds.js';
import { REACT, horseRunSpeed } from '../src/life/actors/reactions.js';
import { createTraffic, fleetSize, viewCone } from '../src/life/traffic/traffic.js';
import { createLanePilot, PILOT } from '../src/life/traffic/lanePilot.js';
import { MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { inFootprint } from '../src/life/vehicles/pose.js';
import { createFenceIndex } from '../src/playerMove.js';
import { inRect } from '../src/village/plan.js';
import { markerViolations } from './markerRule.js';
import { graph, rects, fences, railings, meta, view, spawn } from './actorsWorld.js';

const limit = meta.halfSizeM - 12;
const H = ACTORS.step;
const fenceIndex = createFenceIndex(fences);
const inHouse = (x, z) => rects.some(h => Math.abs(h.x - x) < 40 && Math.abs(h.z - z) < 40 && inRect(x, z, h, 0));

test('horse geometry: every part, at most 1,000 triangles (round trunk and thighs, skin neck base), finite, hooves on y = 0, horse sized, marker rule', () => {
  const g = buildHorseGeometry();
  assert.ok(g.triangles <= 1000 && g.triangles > 500, `${g.triangles} triangles`);
  assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
  assert.ok(g.interleaved.every(Number.isFinite));
  assert.equal(new Set(g.part).size, PART_COUNT);
  assert.equal(markerViolations(g), 0);
  let y0 = Infinity, top = { body: 0, head: 0 }, z0 = Infinity, z1 = -Infinity, ground = 0, second = 0, coat = 0;
  for (let i = 0; i < g.vertices; i++) {
    const y = g.position[i * 3 + 1], z = g.position[i * 3 + 2], p = g.part[i];
    y0 = Math.min(y0, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    if (p === PART.body) top.body = Math.max(top.body, y);
    if (p === PART.head || p === PART.jaw) top.head = Math.max(top.head, y);
    if (y < 1e-6) ground++;
    if (g.color[i * 3] < 0) { coat++; if (g.color[i * 3 + 2] > .5) second++; }
  }
  assert.ok(Math.abs(y0) < 1e-6 && ground >= 4 * 6, 'four hooves on the ground');
  // Withers ~1.4 m, the head carried above the back line, long (nose -Z to the tail).
  assert.ok(Math.abs(top.body - HORSE_DIMS.height) < .05, `withers ${top.body}`);
  assert.ok(top.head > top.body + .3, 'head above the back line');
  assert.ok(z1 - z0 > 2.3 && z0 < -1.3, 'head forward (-Z)');
  // Second colour (mane, tail, lower legs) is a real share of the coat.
  assert.ok(second / coat > .2 && second / coat < .6, `second colour share ${second / coat}`);
  assert.equal(HORSE_COATS.length, HORSE_PAINTS);
  assert.ok(HORSE_COATS.every(c => (c.length === 2 || c.length === 3) && c.flat().every(v => v >= 0 && v <= 1)));
  // Joint chain: lower legs carry the upper pivot as pivot2; head (jaw part) hinges at the poll under the neck.
  const pivots = part => { const i = [...g.part].indexOf(part); return [[...g.pivot.slice(i * 3, i * 3 + 3)], [...g.pivot2.slice(i * 3, i * 3 + 3)]]; };
  assert.deepEqual(pivots(PART.legHLl)[1], pivots(PART.legHLu)[0]);
  assert.deepEqual(pivots(PART.jaw)[1], pivots(PART.head)[0]);
  assert.ok(pivots(PART.jaw)[0][1] > 1.6, 'poll high');
});

test('marker rule holds for every markers geometry (cow and horse)', () => {
  for (const g of [buildCowGeometry(), buildHorseGeometry()]) assert.equal(markerViolations(g), 0);
});

test('grazing pose: the muzzle reaches the ground, the face near vertical, the neck never inside the chest underline', () => {
  const g = buildHorseGeometry();
  const rotX = (p, c, a) => { const y = p[1] - c[1], z = p[2] - c[2], co = Math.cos(a), s = Math.sin(a); return [p[0], c[1] + y * co - z * s, c[2] + y * s + z * co]; };
  const neckPitch = -.7 * HORSE_GRAZE.sniff, headPitch = -.5 * HORSE_GRAZE.jaw;
  let low = Infinity, muzzle = null;
  for (let i = 0; i < g.vertices; i++) {
    const p = g.part[i];
    if (p !== PART.jaw) continue;
    const v = [g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]];
    const piv = [...g.pivot.slice(i * 3, i * 3 + 3)], piv2 = [...g.pivot2.slice(i * 3, i * 3 + 3)];
    const w = rotX(rotX(v, piv, headPitch), piv2, neckPitch);
    if (w[1] < low) { low = w[1]; muzzle = w; }
  }
  assert.ok(low > -.05 && low < .12, `muzzle at ${low.toFixed(3)} m`);
  assert.ok(muzzle[2] < -.7, 'muzzle in front of the forelegs');
});

test('horse rig: own amplitudes and level stance; the dog and the cow rigs and the shared stride table unchanged', () => {
  const rig = horseRig(), dog = quadrupedRig({ height: .55, length: .65 });
  assert.equal(rig.height, HORSE_DIMS.height);
  assert.deepEqual(rig.stand, { hindUpper: 0, hindLower: 0 });
  assert.ok(rig.amps.walk.upper !== dog.amps.walk.upper && rig.amps.gallop.upper < dog.amps.gallop.upper);
  assert.deepEqual(cowRig().stand, { hindUpper: -.08, hindLower: .12 });
  assert.equal(strideLength(1.5), .75);
  assert.equal(GAIT_SPEEDS.walkFull, .9);
});

test('horse gait and stride: walk at 1 m/s, trot at 2.5, canter from 4; the hooves do not slide (the dog stride would)', () => {
  const rig = horseRig();
  const w = horseGait(1), t = horseGait(2.6), c = horseGait(4.6);
  assert.ok(w.amount === 1 && w.trot === 0 && w.gallop === 0);
  assert.ok(t.trot === 1 && t.gallop === 0);
  assert.ok(c.trot === 1 && c.gallop === 1);
  // Net slip of a front hoof over its stance half cycle (world frame), as a share of the stride.
  const slip = (stride, g) => {
    const L = HORSE_LEG, footZ = phase => -L * Math.sin(legAngles(rig, { phase, ...g })[0].upper);
    // Stance of the front left leg: cos(a) < 0, a = 2 pi (phase + offset) in (pi/2, 3pi/2); the body
    // moves forward (-Z) by half a stride meanwhile, the hoof back relative to it.
    const off = blendOffsets(g.trot, g.gallop)[0], p0 = .25 - off, p1 = .75 - off;
    return Math.abs(stride / 2 - (footZ(p1) - footZ(p0))) / stride;
  };
  for (const speed of [.9, 1.2, 3, 4.5]) {
    const g = horseGait(speed);
    assert.ok(slip(horseStride(rig, g.amount, g.trot, g.gallop), g) < .05, `speed ${speed}`);
  }
  // The dog's stride table on the horse legs: the hooves slide by more than a quarter of a stride.
  const g = horseGait(1);
  assert.ok(slip(strideLength(1), g) > .25, `dog stride slip ${slip(strideLength(1), g)}`);
  assert.ok(horseStride(rig, 0, 0, 0) >= .3);
});

test('counts: one group of 3 horses at density 1, 5 at 2, halved like the cows (at least 2), none where the cows vanish', () => {
  assert.equal(actorCounts(1).horses, 3);
  assert.equal(actorCounts(2).horses, 5);
  assert.equal(actorCounts(1, { webgl: true }).horses, 2);
  assert.equal(actorCounts(1, { low: true }).horses, 2);
  assert.equal(actorCounts(1, { webgl: true, low: true }).horses, 2);
  assert.equal(actorCounts(2, { webgl: true }).horses, 3);
  assert.equal(actorCounts(.1).horses, 0);
  for (let d = 0; d <= 2.0001; d += .01) for (const o of [{}, { webgl: true }, { low: true }, { webgl: true, low: true }]) {
    const c = actorCounts(d, o);
    assert.equal(c.horses === 0, c.cows === 0, `density ${d.toFixed(2)} ${JSON.stringify(o)}`);
    assert.ok(c.horses === 0 || c.horses >= 2);
  }
  assert.equal(KINDS.horse.r > KINDS.cow.r && KINDS.horse.speed[0], .9);
});

test('determinism: every other actor keeps its place, look and route with the horses added; horses repeat by seed', () => {
  for (const seed of [1, 2, 9]) {
    const counts = actorCounts(1), without = { ...counts, horses: 0 };
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts, view, limit });
    const B = createActors({ graph, rects, fences, rails: railings, seed, counts: without, view, limit });
    const others = A.actors.filter(a => a.kind !== 'horse');
    assert.equal(others.length, B.actors.length);
    others.forEach((a, i) => {
      const b = B.actors[i];
      assert.deepEqual([a.kind, a.x, a.z, a.heading, a.look, a.route], [b.kind, b.x, b.z, b.heading, b.look, b.route]);
    });
    // Horses come last, after every other actor.
    assert.ok(A.actors.slice(-counts.horses).every(a => a.kind === 'horse'));
    const A2 = createActors({ graph, rects, fences, rails: railings, seed, counts, view, limit });
    assert.deepEqual(A2.actors.filter(a => a.kind === 'horse').map(a => [a.x, a.z, a.look.paint]), A.actors.filter(a => a.kind === 'horse').map(a => [a.x, a.z, a.look.paint]));
  }
});

test('start view: the whole group 13..30 m ahead inside the phone cone (was 35..70 m in the wide cone), the leader within 22 m, on free ground, apart from the cows; else wholly out of view; 10 seeds x 3 backends', () => {
  const startVisible = viewCone(view);
  for (const opt of [{}, { webgl: true }, { webgl: true, low: true }]) {
    let shown = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]) {
      const traffic = createTraffic({ graph, seed, max: fleetSize(1), view });
      const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1, opt), view, limit, cars: traffic.vehicles });
      const horses = A.actors.filter(a => a.kind === 'horse'), cows = A.actors.filter(a => a.kind === 'cow');
      assert.equal(horses.length, actorCounts(1, opt).horses);
      const inView = horses.map(h => { const dx = h.x - view.x, dz = h.z - view.z, d = Math.hypot(dx, dz); return d >= 13 && d <= 30 && (dx * view.fx + dz * view.fz) / d > .962; });
      if (inView.every(Boolean)) { const L = horses.find(h => h.leader); assert.ok(Math.hypot(L.x - view.x, L.z - view.z) <= 22, `seed ${seed}: leader too far`); }
      // Never half a group: either all of it in the start view or none of it visible.
      if (inView.every(Boolean)) shown++;
      else assert.ok(horses.every(h => !startVisible(h.x, h.z)), `seed ${seed} ${JSON.stringify(opt)}: group partly in view`);
      if (seed === 1) assert.ok(inView.every(Boolean), `default seed ${JSON.stringify(opt)}: not in the start view`);
      for (const h of horses) {
        assert.ok(!inHouse(h.x, h.z), `seed ${seed}: in a house`);
        assert.ok(!fenceIndex.blockedMove(horses[0].x, horses[0].z, h.x, h.z, 0), `seed ${seed}: fence inside the group`);
        for (const v of traffic.vehicles) assert.ok(!inFootprint(h.x, h.z, v.pilot.state, h.r, v.type.footprint), `seed ${seed}: on a car`);
        for (const b of A.actors) if (b !== h) assert.ok(Math.hypot(b.x - h.x, b.z - h.z) > b.r + h.r + 1, `seed ${seed}: overlaps ${b.kind}`);
        if (inView.every(Boolean)) for (const c of cows) assert.ok(Math.hypot(c.x - h.x, c.z - h.z) > 10, `seed ${seed}: next to the cows`);
      }
    }
    assert.ok(shown >= 9, `${JSON.stringify(opt)}: group in the start view for only ${shown} of 10 seeds`);
  }
});

test('followers never stand on the leader or another horse: spawn for 20 seeds and densities 1, 2, and after a respawn', () => {
  const gaps = horses => { let m = Infinity; for (const a of horses) for (const b of horses) if (a !== b) m = Math.min(m, Math.hypot(a.x - b.x, a.z - b.z)); return m; };
  for (let seed = 1; seed <= 20; seed++) for (const dens of [1, 2]) {
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(dens, { webgl: true }), view, limit });
    const horses = A.actors.filter(a => a.kind === 'horse');
    assert.ok(gaps(horses) > 2 * KINDS.horse.r, `seed ${seed}: spawn gap ${gaps(horses).toFixed(2)}`);
    // The player far away and nothing visible: the whole group respawns on the ring.
    const x0 = horses[0].x;
    const ctx = { player: { x: view.x + 900, z: view.z + 900, r: .3 }, visible: () => false };
    for (let i = 0; i < ACTORS.cycle * 2; i++) A.step(ctx);
    assert.ok(horses[0].x !== x0, `seed ${seed}: no respawn`);
    assert.ok(gaps(horses) > 2 * KINDS.horse.r, `seed ${seed}: respawn gap ${gaps(horses).toFixed(2)}`);
  }
});

// The dog barks `dist` m from the horse group's leader, on its side of the road.
function barkAt(A, dist) {
  const L = A.actors.find(a => a.kind === 'horse' && a.leader);
  const b = { x: L.x + Math.sin(L.heading + Math.PI / 2) * dist, z: L.z + Math.cos(L.heading + Math.PI / 2) * dist };
  return { L, b };
}

test('bark within 18 m: heads up, they run off (3..5 m/s, trot into canter) 15..25 m away, look back at the dog, graze; nothing crossed', () => {
  for (const seed of [1, 3, 5]) {
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1), view, limit });
    const { b } = barkAt(A, 6);
    const player = { x: b.x, z: b.z, r: .3 }, ctx = { player };
    const horses = A.actors.filter(a => a.kind === 'horse');
    const near = horses.filter(h => Math.hypot(h.x - b.x, h.z - b.z) <= REACT.horse.hear);
    const start = new Map(horses.map(h => [h, [h.x, h.z, Math.hypot(h.x - b.x, h.z - b.z)]]));
    A.hear(b.x, b.z);
    A.step(ctx);
    for (const h of near) assert.equal(h.state, 'flee');
    const seen = new Map(horses.map(h => [h, { top: 0, gallop: 0, phases: new Set(), bark: 0, lookFacing: null }]));
    for (let i = 0; i < 25 / H; i++) {
      A.step(ctx);
      for (const h of horses) {
        const s = seen.get(h);
        s.top = Math.max(s.top, h.speed); s.gallop = Math.max(s.gallop, h.gallop ?? 0); s.bark = Math.max(s.bark, h.bark);
        if (h.flee) s.phases.add(h.flee.phase);
        if (h.flee?.phase === 'look' && h.flee.t > 1.5 && s.lookFacing === null) {
          const want = Math.atan2(b.x - h.x, b.z - h.z), diff = Math.atan2(Math.sin(want - h.heading), Math.cos(want - h.heading));
          s.lookFacing = Math.abs(diff);
        }
        assert.ok(!fenceIndex.blockedMove(h.px, h.pz, h.x, h.z, 0) || h.jumped, `seed ${seed}: through a fence`);
        assert.ok(!inHouse(h.x, h.z), `seed ${seed}: inside a house`);
        assert.ok(Math.hypot(h.x - b.x, h.z - b.z) > h.r + player.r, `seed ${seed}: touched the dog`);
      }
    }
    for (const h of near) {
      const s = seen.get(h), [x0, z0, d0] = start.get(h);
      assert.ok(s.phases.has('alert') && s.phases.has('run') && s.phases.has('look'), `seed ${seed}: phases ${[...s.phases]}`);
      assert.ok(s.bark > .8, 'head up');
      assert.ok(s.top >= 2.8 && s.top <= 5.01, `seed ${seed}: top speed ${s.top.toFixed(2)}`);
      assert.ok(Math.hypot(h.x - x0, h.z - z0) > 8 && Math.hypot(h.x - b.x, h.z - b.z) > d0 + 5, `seed ${seed}: ran ${Math.hypot(h.x - x0, h.z - z0).toFixed(1)} m`);
      assert.ok(s.lookFacing !== null && s.lookFacing < .5, `seed ${seed}: looks back (${s.lookFacing})`);
      assert.ok(!h.flee && (h.state === 'graze' || h.state === 'walk' || h.state === 'stand'), `seed ${seed}: after: ${h.state}`);
    }
    assert.ok(near.some(h => seen.get(h).gallop > .5), `seed ${seed}: nobody cantered`);
    // Nothing beyond 18 m.
    const B = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1), view, limit });
    const far = barkAt(B, REACT.horse.hear + 6).b;
    B.hear(far.x, far.z); B.step({ player: { ...far, r: .3 } });
    for (const h of B.actors.filter(a => a.kind === 'horse')) if (Math.hypot(h.x - far.x, h.z - far.z) > REACT.horse.hear) assert.notEqual(h.state, 'flee');
  }
  assert.ok(horseRunSpeed(0, 5) < 1 && horseRunSpeed(20, 4) === 4);
});

test('a car waits behind a horse standing on the road (an animal: it honks) and drives on after', () => {
  const main = graph.edges.find(e => e.name === MAIN_STREET && e.length > 1500);
  const pilot = createLanePilot(graph, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
  pilot.fastForward(12);
  const A = createActors({ graph, rects, fences, rails: railings, seed: 1, counts: actorCounts(1), view, limit });
  const horse = A.obstacles.find(o => o.kind === 'horse'), p = pilot.pointAt(PILOT.overhang + 20);
  const o = { ...horse, x: p.x, z: p.z };
  assert.ok(o.slow && o.honk && o.r === KINDS.horse.obstacleR);
  let minGap = Infinity;
  for (let i = 0; i < 30 / PILOT.step; i++) {
    pilot.advance(PILOT.step, [o]);
    const s = pilot.state, along = (o.x - s.x) * Math.sin(s.heading) + (o.z - s.z) * Math.cos(s.heading);
    minGap = Math.min(minGap, along - PILOT.wheelbase / 2 - PILOT.overhang - o.r);
  }
  assert.equal(pilot.state.speed, 0);
  assert.equal(pilot.state.blockedBy, o);
  assert.ok(minGap > PILOT.obstacle.minGap);
  for (let i = 0; i < 6 / PILOT.step; i++) pilot.advance(PILOT.step, []);
  assert.ok(pilot.state.speed > 3);
});

test('ten minutes with cars, 2 seeds, density 2: no horse stuck, NaN, inside a house, through a fence, inside a car or a person or another animal', () => {
  for (const seed of [1, 4]) {
    const visible = viewCone(view);
    const traffic = createTraffic({ graph, seed, max: fleetSize(2), view });
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(2), view, limit, cars: traffic.vehicles });
    const player = { x: spawn.x, z: spawn.z, r: .35 }, ctx = { player, visible };
    const horses = A.actors.filter(a => a.kind === 'horse'), travelled = new Map(), still = new Map(), obstacles = [];
    assert.equal(horses.length, 5);
    for (let i = 0; i < 600 / PILOT.step; i++) {
      obstacles.length = 0;
      for (const o of A.obstacles) obstacles.push(o);
      traffic.update(PILOT.step, obstacles, ctx);
      A.update(PILOT.step, { cars: traffic.vehicles, player, visible });
      if (i % 2) continue;
      for (const h of horses) {
        for (const v of [h.x, h.z, h.y, h.heading, h.phase, h.amount, h.trot, h.gallop, h.sniff, h.jaw, h.bark, h.wag]) assert.ok(Number.isFinite(v), `seed ${seed}: horse ${h.id} NaN`);
        assert.ok(!inHouse(h.x, h.z), `seed ${seed}: horse ${h.id} inside a house at ${(i * PILOT.step).toFixed(1)} s`);
        if (!h.jumped) {
          assert.ok(!fenceIndex.blockedMove(h.px, h.pz, h.x, h.z, 0), `seed ${seed}: horse ${h.id} through a fence`);
          travelled.set(h, (travelled.get(h) ?? 0) + Math.hypot(h.x - h.px, h.z - h.pz));
        }
        for (const v of traffic.vehicles) assert.ok(!inFootprint(h.x, h.z, v.pilot.state, 0, v.type.footprint), `seed ${seed}: horse ${h.id} inside a car`);
        for (const b of A.actors) if (b !== h && b.kind !== 'horse') assert.ok(Math.hypot(b.x - h.x, b.z - h.z) > b.r + h.r - .02, `seed ${seed}: horse ${h.id} inside a ${b.kind}`);
        const s = h.speed < .05 && h.state === 'walk' && !h.waiting ? (still.get(h) ?? 0) + 2 * PILOT.step : 0;
        still.set(h, s);
        assert.ok(s < 60, `seed ${seed}: horse ${h.id} stuck walking in place`);
      }
    }
    for (const h of horses) assert.ok(travelled.get(h) > 60, `seed ${seed}: horse ${h.id} moved only ${travelled.get(h)?.toFixed(1)} m`);
  }
});

test('horse instance: gallop and the negative jaw (head lift) reach the rig', () => {
  const a = { scale: 1, pitch: 0, roll: 0, phase: .3, amount: 1, trot: 1, gallop: .7, jaw: HORSE_GRAZE.jaw, sniff: 2, wag: .5, bark: 0, look: { seed: .1, paint: 3 } };
  const s = animalInstance(a, { x: 0, y: 0, z: 0, heading: 0 });
  assert.equal(s.gallop, .7);
  assert.equal(s.jaw, HORSE_GRAZE.jaw);
  assert.equal(s.paint, 3);
  // Cows and dogs (no gallop field) still pack gallop 0.
  assert.equal(animalInstance({ ...a, gallop: undefined }, { x: 0, y: 0, z: 0, heading: 0 }).gallop, 0);
});

test('hooves are closed at the top: a lid at the coronet over every hoof, the lower leg ends inside it (no gap shows the snow)', () => {
  const g = buildHorseGeometry();
  // Lid: hoof colour (a real colour, not a coat marker), facing up, at the coronet height.
  const lids = new Set();
  for (let i = 0; i < g.vertices; i++) {
    if (g.color[i * 3] < 0 || Math.abs(g.position[i * 3 + 1] - .085) > .002 || g.normal[i * 3 + 1] < .9) continue;
    lids.add(`${g.position[i * 3] > 0 ? 'R' : 'L'}${g.position[i * 3 + 2] < 0 ? 'F' : 'H'}`);
  }
  assert.deepEqual([...lids].sort(), ['LF', 'LH', 'RF', 'RH']);
  for (const p of [PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl]) {
    let low = Infinity;
    for (let i = 0; i < g.vertices; i++) if (g.part[i] === p && g.color[i * 3] < 0) low = Math.min(low, g.position[i * 3 + 1]);
    assert.ok(low < .085, `leg ${p} ends at ${low.toFixed(3)} m, above the lid`);
  }
});

test('horse coats: about 70 % bay over 200 seeds, at least two bay of the three at density 1, grey at most one in twenty', async () => {
  const { horseCoat, herdLook, HORSE_BAY } = await import('../src/life/actors/kinds.js');
  const rnd = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let bay = 0, grey = 0, all = 0;
  for (let s = 1; s <= 200; s++) {
    const r = rnd(s * 7919), group = [];
    for (let k = 0; k < 3; k++) {
      const a = { kind: 'horse' };
      a.look = herdLook(a, { paint: horseCoat(r()), seed: r() }, group);
      group.push(a);
    }
    const b = group.filter(a => a.look.paint === HORSE_BAY).length;
    assert.ok(b >= 2, `seed ${s}: ${b} bay`);
    bay += b; grey += group.filter(a => a.look.paint === 3).length; all += 3;
  }
  assert.ok(bay / all > .62 && bay / all < .8, `bay ${(bay / all).toFixed(2)}`);
  assert.ok(grey / all <= .05, `grey ${(grey / all).toFixed(3)}`);
});

test('horse winter shape: body length and depth, shares of the withers height (measured), within 3 %', async () => {
  const { HORSE_MEASURE } = await import('../src/life/animals/horse.js');
  const g = buildHorseGeometry(), H = HORSE_DIMS.height;
  let z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < g.vertices; i++) {
    if (g.part[i] !== PART.body) continue;
    const x = g.position[i * 3], y = g.position[i * 3 + 1], z = g.position[i * 3 + 2];
    if (Math.abs(x) > .12 && y > .9 && y < 1.2) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    if (Math.abs(z + .2) < .12) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  assert.ok(Math.abs((z1 - z0) / H - HORSE_MEASURE.length) <= .03, `length ${((z1 - z0) / H).toFixed(3)}`);
  assert.ok(Math.abs((y1 - y0) / H - HORSE_MEASURE.depth) <= .03, `depth ${((y1 - y0) / H).toFixed(3)}`);
});

test('summer horse: no winter hair on the lower legs, same mesh otherwise', () => {
  const w = buildHorseGeometry(), s = buildHorseGeometry({ summer: true });
  assert.equal(s.triangles, w.triangles);
  assert.equal(markerViolations(s), 0);
  // Widest lower-leg vertex below 0.2 m (fetlock) about the leg's own axis, front left leg.
  const width = g => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < g.vertices; i++) {
      if (g.part[i] !== PART.legFLl || g.position[i * 3 + 1] > .2 || g.position[i * 3 + 1] < .05) continue;
      lo = Math.min(lo, g.position[i * 3]); hi = Math.max(hi, g.position[i * 3]);
    }
    return hi - lo;
  };
  assert.ok(width(s) < width(w) * .8, `summer fetlock ${width(s).toFixed(3)} vs winter ${width(w).toFixed(3)}`);
});
