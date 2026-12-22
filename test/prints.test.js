// Live prints (src/snow/prints.js): under the feet over the gait cycle, the ring buffer, no prints
// where the snow is not, same input same prints, no extra random draws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrintRing, createPrintFeeder, crossed, pawTouchdown, ANIMAL_FEET, PRINT, PRINT_STRIDE, PRINT_DEPTH, TYRE_STEP } from '../src/snow/prints.js';
import { advancePhase, gaitTarget, strideLength, quadrupedRig } from '../src/life/rig.js';

const flat = () => 0, deep = () => 1;
// An actor walking: position and gait phase as actors.js advances them (stride per kind).
const STRIDE = { adult: .95 + .45 * .67, cow: 1.5, horse: 1.6, dog: .45 + .2 * .67 };
function walk(a, d) {
  a.phase = ((a.phase ?? 0) + d / (STRIDE[a.kind] * (a.scale ?? 1))) % 1;
  a.amount = 1; a.x += Math.sin(a.heading) * d; a.z += Math.cos(a.heading) * d;
}
const prints = ring => Array.from({ length: ring.count }, (_, i) => Array.from(ring.array.subarray(i * PRINT_STRIDE, (i + 1) * PRINT_STRIDE)));

test('crossed: a cycle phase passing the touchdown point', () => {
  assert.equal(crossed(.2, .3), true);
  assert.equal(crossed(.3, .4), false);
  assert.equal(crossed(.9, 1.3), true);
  assert.equal(crossed(.3, 1.2), false);
  assert.equal(crossed(.3, .3), false);
});

// The player dog walking along -z at a steady speed for a few cycles, phase from rig.js.
function walkDog(speed, seconds, feeder) {
  const s = { x: 0, z: 0, heading: 0, phase: 0, gait: gaitTarget(speed), lift: 0 };
  const dt = 1 / 60;
  let cycles = 0;
  for (let t = 0; t < seconds; t += dt) {
    const d = speed * dt;
    s.z -= d; s.phase = advancePhase(s.phase, d, speed); cycles += d / strideLength(speed);
    feeder.dog(s, t);
  }
  s.cycles = cycles;
  return s;
}

test('every paw prints once a stride, under the feet, at walk, trot and gallop', () => {
  for (const speed of [1.5, 3.4, 8]) {
    const ring = createPrintRing(4000), feeder = createPrintFeeder(ring, { surface: deep, height: flat });
    const s = walkDog(speed, 4, feeder);
    const cycles = Math.floor(s.cycles);
    assert.ok(ring.count >= 4 * (cycles - 1) && ring.count <= 4 * (cycles + 1), `${speed} m/s: ${ring.count} prints for ${cycles} cycles`);
    for (const [x, , z, yaw, kind, , depth] of prints(ring)) {
      assert.equal(kind, PRINT.paw);
      assert.ok(Math.abs(x) < .1, `paw ${x} m off the line`);
      // Within a reach of the body (a galloping front foot lands about .5 m ahead).
      assert.ok(z <= .3 && z >= s.z - .55);
      assert.ok(Math.abs(Math.sin(yaw)) < 1e-6 && Math.cos(yaw) < 0, 'paw points the way the dog walked (-z)');
      assert.ok(Math.abs(depth - PRINT_DEPTH[PRINT.paw]) < 1e-6);
    }
  }
  // advancePhase is the game's own phase step; the test above uses the same rule.
  const step = .3 / strideLength(1.5);
  assert.ok(Math.abs(advancePhase(0, .3, 1.5) - (step - Math.floor(step))) < 1e-9);
});

test('a change of gait neither drops nor doubles a paw (walk to gallop and back)', () => {
  // Review: the leg offset of now was put on both ends of the step. The ramp crosses every blend.
  for (const [a, b] of [[1.5, 8], [8, 1.5], [3.4, 8]]) {
    const ring = createPrintRing(4000), feeder = createPrintFeeder(ring, { surface: deep, height: flat });
    const s = { x: 0, z: 0, heading: 0, phase: 0, gait: gaitTarget(a), lift: 0 };
    const dt = 1 / 60, T = 4;
    let cycles = 0;
    for (let t = 0; t < T; t += dt) {
      const speed = a + (b - a) * Math.min(1, t / (T * .8)), d = speed * dt;
      s.gait = gaitTarget(speed);
      s.z -= d; s.phase = advancePhase(s.phase, d, speed); cycles += d / strideLength(speed);
      feeder.dog(s, t);
    }
    assert.ok(Math.abs(ring.count - 4 * cycles) <= 6, `${a} -> ${b} m/s: ${ring.count} prints for ${cycles.toFixed(2)} cycles`);
  }
});

test('no prints in the air, standing, on slabs; faint on the road', () => {
  const ring = createPrintRing(100);
  const surface = (x, z) => (z < -2 ? 0 : z < -1 ? .25 : 1);
  const feeder = createPrintFeeder(ring, { surface, height: flat });
  const s = { x: 0, z: 0, heading: 0, phase: 0, gait: gaitTarget(1.5), lift: .3 };
  for (let i = 0; i < 120; i++) { s.z -= .025; s.phase += .025 / strideLength(1.5); feeder.dog(s, i); }
  assert.equal(ring.count, 0, 'in the air');
  s.lift = 0; s.z = 0; s.gait = gaitTarget(0);
  for (let i = 0; i < 60; i++) { s.phase += .01; feeder.dog(s, i); }
  assert.equal(ring.count, 0, 'standing');
  s.gait = gaitTarget(1.5);
  for (let i = 0; i < 200; i++) { s.z -= .025; s.phase += .025 / strideLength(1.5); feeder.dog(s, i); }
  const all = prints(ring);
  assert.ok(all.length > 4);
  for (const [, , z, , , , depth] of all) {
    assert.ok(z > -2.1, 'none on the slab');
    if (z < -1.1 && z > -1.9) assert.ok(Math.abs(depth - PRINT_DEPTH[PRINT.paw] * .25) < 1e-6, 'faint on the road');
  }
});

test('ring buffer keeps the newest prints and wraps', () => {
  const ring = createPrintRing(5);
  for (let i = 0; i < 12; i++) ring.add(i, 0, 0, 0, PRINT.boot, i, .05, 0);
  assert.equal(ring.count, 5);
  const xs = prints(ring).map(p => p[0]).sort((a, b) => a - b);
  assert.deepEqual(xs, [7, 8, 9, 10, 11]);
  assert.equal(ring.oldest, 7);
  assert.equal(ring.newest, 11);
});

test('people, cows, horses, village dogs and cars: true kinds, alternating sides, same input same prints', () => {
  const run = () => {
    const ring = createPrintRing(2000), feeder = createPrintFeeder(ring, { surface: deep, height: flat });
    const actors = ['adult', 'cow', 'horse', 'dog'].map((kind, i) => ({ kind, x: i * 10, z: 0, heading: 0 }));
    const car = {}, cs = { x: 50, z: 0, heading: 0 };
    for (let t = 0; t < 300; t++) {
      for (const a of actors) { walk(a, .02); feeder.actor(a, t); }
      cs.z += .1; feeder.vehicle(car, cs, { wheelbase: 2.38, track: 1.44 }, t);
    }
    return { ring, actors };
  };
  const { ring } = run();
  const all = prints(ring);
  const of = k => all.filter(p => p[4] === k);
  // A person: two boots a gait cycle, left and right of the way.
  const boots = of(PRINT.boot);
  assert.ok(Math.abs(boots.length - Math.floor(2 * 6 / STRIDE.adult)) <= 1, `boots ${boots.length}`);
  assert.ok(boots.some(p => p[0] > 0) && boots.some(p => p[0] < 0));
  assert.ok(of(PRINT.cloven).length > 10 && of(PRINT.hoof).length > 10 && of(PRINT.paw).length > 10);
  // Four wheels, a tyre segment each every .45 m.
  const tyres = of(PRINT.tyre);
  assert.ok(Math.abs(tyres.length - 4 * Math.floor(30 / TYRE_STEP)) <= 4, `tyres ${tyres.length}`);
  assert.deepEqual(Array.from(run().ring.array), Array.from(ring.array));
});

test('the feeders read no random stream', () => {
  const random = Math.random;
  let calls = 0;
  Math.random = () => { calls++; return random(); };
  try {
    const ring = createPrintRing(50), feeder = createPrintFeeder(ring, { surface: deep, height: flat });
    walkDog(3, 1, feeder);
    const a = { kind: 'cow', x: 0, z: 0, heading: 0 };
    for (let t = 0; t < 60; t++) { walk(a, .05); feeder.actor(a, t); }
  } finally { Math.random = random; }
  assert.equal(calls, 0);
});

test('no prints beyond the reach from the eye', () => {
  const ring = createPrintRing(100), eye = { x: 0, z: 0 };
  const feeder = createPrintFeeder(ring, { surface: deep, height: flat, eye, reach: 10 });
  const a = { kind: 'adult', x: 0, z: 0, heading: 0 }, b = { kind: 'adult', x: 30, z: 0, heading: 0 };
  for (let t = 0; t < 100; t++) { walk(a, .05); walk(b, .05); feeder.actor(a, t); feeder.actor(b, t); }
  assert.ok(ring.count > 5);
  for (const p of prints(ring)) assert.ok(Math.abs(p[0]) < 1);
});

test('paws land where the rig puts the feet at touchdown, for the dog of its own size', () => {
  for (const [h, l] of [[.55, .65], [.6, .72], [.4, .5]]) {
    const rig = quadrupedRig({ height: h, length: l });
    for (const speed of [1.5, 3.4, 8]) {
      const gait = gaitTarget(speed);
      for (let leg = 0; leg < 4; leg++) {
        const p = pawTouchdown(rig, leg, gait);
        // Front feet ahead of the shoulder, hind feet near the hip, sides by the pivots.
        if (leg < 2) assert.ok(p.f > -rig.shoulder.z, `${h} front ${p.f}`);
        else assert.ok(p.f > -rig.hip.z - .05 && p.f < pawTouchdown(rig, 0, gait).f - .2, `${h} hind ${p.f}`);
        assert.equal(Math.sign(p.r), leg % 2 ? 1 : -1);
      }
    }
    // A gallop reaches further than a walk.
    assert.ok(pawTouchdown(rig, 0, gaitTarget(8)).f > pawTouchdown(rig, 0, gaitTarget(1.5)).f);
  }
  // A bigger dog reaches further than a smaller one.
  assert.ok(pawTouchdown(quadrupedRig({ height: .6, length: .72 }), 0, gaitTarget(1.5)).f > pawTouchdown(quadrupedRig({ height: .4, length: .5 }), 0, gaitTarget(1.5)).f);
  // The feeder uses it: FL (walk offset .25) touches down as the phase wraps; its print lies there.
  const rig = quadrupedRig({ height: .6, length: .72 }), ring = createPrintRing(400);
  const feeder = createPrintFeeder(ring, { surface: deep, height: flat, rig });
  const s = { x: 0, z: 0, heading: 0, phase: .95, gait: gaitTarget(1.5), lift: 0 };
  feeder.dog(s, 0);
  s.phase = .05; s.z = -.05; feeder.dog(s, 1);
  const want = pawTouchdown(rig, 0, s.gait), got = prints(ring);
  assert.equal(got.length, 1);
  assert.ok(Math.abs(got[0][2] - (s.z - want.f)) < 1e-6 && Math.abs(got[0][0] - want.r) < 1e-6, `${got[0][0]}, ${got[0][2]}`);
});

// The drawn animals face -z (animals/instances.js yaw = heading + pi): their front soles are at
// model z < 0. The feeder's feet must lie under the drawn soles of the rest pose (within 4 cm).
test('cow, horse and village dog prints lie under the drawn feet (merge with the new models)', async () => {
  const { buildCowGeometry } = await import('../src/life/animals/model.js');
  const { buildHorseGeometry } = await import('../src/life/animals/horse.js');
  const { buildDogGeometry } = await import('../src/life/dog/model.js');
  const { validateDog } = await import('../src/life/dog/params.js');
  const { readFileSync } = await import('node:fs');
  const { dog } = validateDog(JSON.parse(readFileSync(new URL('../data/player-dog.json', import.meta.url), 'utf8')));
  const models = { cow: buildCowGeometry({ level: 'near' }), horse: buildHorseGeometry({}), dog: buildDogGeometry(dog, quadrupedRig({ height: dog.heightM, length: dog.lengthM })) };
  for (const [kind, g] of Object.entries(models)) {
    const soles = { front: [], hind: [] };
    for (let i = 0; i < g.position.length / 3; i++) if (g.position[i * 3 + 1] < .03) (g.position[i * 3 + 2] < 0 ? soles.front : soles.hind).push([Math.abs(g.position[i * 3]), -g.position[i * 3 + 2]]);
    const mean = (a, j) => a.reduce((s, p) => s + p[j], 0) / a.length, f = ANIMAL_FEET[kind];
    assert.ok(Math.abs(mean(soles.front, 1) - f.front) < .04, `${kind} front ${mean(soles.front, 1)}`);
    assert.ok(Math.abs(mean(soles.hind, 1) - f.hind) < .04, `${kind} hind ${mean(soles.hind, 1)}`);
    assert.ok(Math.abs(mean([...soles.front, ...soles.hind], 0) - f.wide) < .03, `${kind} wide`);
  }
  // A walking cow of scale 1.05: every print on one of its four drawn feet (heading 0: forward +z).
  const ring = createPrintRing(200), feeder = createPrintFeeder(ring, { surface: deep, height: flat });
  const a = { kind: 'cow', x: 0, z: 0, heading: 0, scale: 1.05 };
  for (let t = 0; t < 100; t++) { walk(a, .05); feeder.actor(a, t); }
  const f = ANIMAL_FEET.cow;
  assert.ok(ring.count > 8);
  for (const p of prints(ring)) {
    assert.ok(Math.abs(Math.abs(p[0]) - f.wide * 1.05) < .03, `across ${p[0]}`);
  }
});
