// Prints one can see (src/snow/prints.js): hole sizes per kind and ground, the touchdown at the
// drawn foot over whole gait cycles for every kind and gait, the minimum pixel width, the old trails
// (same seed same trails, no other random stream touched).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRINT, PRINT_HOLE, PRINT_FLAT, PRINT_DEPTH, PRINT_STRIDE, DEEP, MIN_PIXELS, OLD_SEED, OLD_FILL,
  printHole, printGrow, createPrintRing, createPrintFeeder, oldTrailPrints, legOffset,
} from '../src/snow/prints.js';
import { legAngles, quadrupedRig } from '../src/life/rig.js';
import { cowRig } from '../src/life/animals/model.js';
import { horseRig } from '../src/life/animals/horse.js';
import { JOINTS } from '../src/life/people/model.js';

const cm = v => Math.round(v * 200); // full size in cm from a half size in m

test('hole sizes: loose snow beside the road and packed snow, per kind', () => {
  // Loose first snow: dog 10..12 x 9, cow 14..16, horse 16..18, boot 32 x 13 cm.
  const [dog, boot, cow, horse] = [PRINT.paw, PRINT.boot, PRINT.cloven, PRINT.hoof].map(k => printHole(k, PRINT_DEPTH[k]));
  assert.ok(cm(dog[1]) >= 10 && cm(dog[1]) <= 12 && cm(dog[0]) === 9, `dog ${dog}`);
  assert.ok(cm(boot[1]) === 32 && cm(boot[0]) === 13, `boot ${boot}`);
  for (const v of cow) assert.ok(cm(v) >= 14 && cm(v) <= 16, `cow ${cow}`);
  for (const v of horse) assert.ok(cm(v) >= 16 && cm(v) <= 18, `horse ${horse}`);
  // 5 to 8 cm deep.
  for (const k of [PRINT.paw, PRINT.boot, PRINT.cloven, PRINT.hoof]) assert.ok(PRINT_DEPTH[k] >= .05 && PRINT_DEPTH[k] <= .08);
  // Packed snow (the road takes a quarter of the depth): the flat print, smaller, true to size.
  for (const k of [PRINT.paw, PRINT.boot, PRINT.cloven, PRINT.hoof]) {
    const flat = printHole(k, PRINT_DEPTH[k] * .25);
    assert.deepEqual(flat, PRINT_FLAT[k].slice());
    assert.ok(flat[0] < PRINT_HOLE[k][0] && flat[1] < PRINT_HOLE[k][1]);
  }
  assert.ok(PRINT_DEPTH[PRINT.paw] * .25 < DEEP[0] && PRINT_DEPTH[PRINT.paw] > DEEP[1]);
});

test('a print never narrower than MIN_PIXELS: it grows, its contrast falls by the same factor', () => {
  for (const k of [PRINT.paw, PRINT.boot, PRINT.cloven, PRINT.hoof, PRINT.tyre]) {
    for (const depth of [PRINT_DEPTH[k], PRINT_DEPTH[k] * .25]) {
      // A 1280 x 800 view with a 60 degree vertical field: metres per pixel at a distance.
      const angle = 2 * Math.tan(Math.PI / 6) / 800;
      for (const d of [2, 5, 15, 40, 80, 200]) {
        const pixel = d * angle, grow = printGrow(k, depth, pixel), width = 2 * printHole(k, depth)[0] * grow;
        assert.ok(grow >= 1);
        assert.ok(width / pixel >= MIN_PIXELS - 1e-9, `${k} at ${d} m: ${(width / pixel).toFixed(2)} px`);
        if (grow > 1) assert.ok(Math.abs(width / pixel - MIN_PIXELS) < 1e-9);
      }
      // Up close true size.
      assert.equal(printGrow(k, depth, .001), 1);
    }
  }
});

// World position of a quadruped's drawn foot at a gait state (rig.js legAngles, the GPU's formula),
// the actor at (x, z) heading h (forward (sin h, cos h), the drawn right (-cos h, sin h)).
function drawnFoot(rig, leg, gait, a) {
  const { upper, lower } = legAngles(rig, gait)[leg], front = leg < 2;
  const pivot = front ? rig.shoulder : rig.hip;
  const u = front ? rig.frontUpper : rig.hindUpper, l = front ? rig.frontLower : rig.hindLower;
  const f = (-pivot.z + u * Math.sin(upper) + l * Math.sin(upper + lower)) * a.scale, r = (leg % 2 ? 1 : -1) * pivot.x * a.scale;
  const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
  return [a.x + fx * f - fz * r, a.z + fz * f + fx * r];
}

test('every foot prints at its touchdown, under the drawn foot, every kind and gait, over whole cycles', () => {
  const villageDog = quadrupedRig({ height: .6, length: .72 });
  const rigs = { dog: villageDog, cow: cowRig(), horse: horseRig() };
  const gaits = { walk: [0, 0], trot: [1, 0], gallop: [0, 1], between: [.5, .3] };
  for (const kind of ['dog', 'cow', 'horse']) {
    for (const [name, [trot, gallop]] of Object.entries(gaits)) {
      const ring = createPrintRing(500), feeder = createPrintFeeder(ring, { surface: () => 1, height: () => 0, villageDog });
      const a = { kind, x: 3, z: -2, heading: .7, phase: .9, amount: 1, trot, gallop, scale: 1.08 };
      const dPhase = .004;
      let expected = 0, worst = 0;
      feeder.actor(a, 0);
      for (let step = 1; step <= 3 / dPhase; step++) {
        const prev = a.phase;
        a.phase = (a.phase + dPhase) % 1;
        a.x += Math.sin(a.heading) * .01; a.z += Math.cos(a.heading) * .01;
        const before = ring.count;
        feeder.actor(a, step);
        // Which legs touched down: each print must be the drawn foot at the phase it crossed .25.
        for (let leg = 0; leg < 4; leg++) {
          const off = legOffset(leg, a), at = ((.25 - off) % 1 + 1) % 1;
          const crossedHere = (prev < at && a.phase >= at) || (prev > a.phase && (at > prev || at <= a.phase));
          if (!crossedHere) continue;
          expected++;
          const [fx, fz] = drawnFoot(rigs[kind], leg, { phase: at, amount: 1, trot, gallop }, a);
          let best = Infinity;
          for (let i = before; i < ring.count; i++) best = Math.min(best, Math.hypot(ring.array[i * PRINT_STRIDE] - fx, ring.array[i * PRINT_STRIDE + 2] - fz));
          worst = Math.max(worst, best);
        }
      }
      assert.equal(ring.count, expected, `${kind} ${name}: one print per touchdown`);
      assert.ok(expected >= 11, `${kind} ${name}: ${expected} touchdowns in 3 cycles`);
      // Within a centimetre of the drawn foot (the actor moved 1 cm a step).
      assert.ok(worst < .012, `${kind} ${name}: ${worst.toFixed(4)} m off the drawn foot`);
    }
  }
  // People: the +x boot at phase .25, the other at .75, the leg swung forward (people/rigNode.js).
  for (const run of [0, 1]) for (const skirt of [0, 1]) {
    const ring = createPrintRing(100), feeder = createPrintFeeder(ring, { surface: () => 1, height: () => 0 });
    const a = { kind: 'adult', x: 0, z: 0, heading: 0, phase: .2, amount: 1, run, scale: 1, look: { skirt } };
    feeder.actor(a, 0);
    a.phase = .3; feeder.actor(a, 1);
    a.phase = .8; feeder.actor(a, 2);
    assert.equal(ring.count, 2);
    const amp = (run ? .78 : .42) * (skirt ? .4 : 1), hip = JOINTS.hipJoint;
    // Heading 0: forward +z, the model's +x side is world +x.
    const [l, r] = [0, 1].map(i => [ring.array[i * PRINT_STRIDE], ring.array[i * PRINT_STRIDE + 2]]);
    assert.ok(Math.abs(l[0] - hip[0]) < 1e-6 && Math.abs(r[0] + hip[0]) < 1e-6);
    assert.ok(Math.abs(l[1] - hip[1] * Math.sin(amp)) < 1e-6 && Math.abs(r[1] - hip[1] * Math.sin(amp)) < 1e-6);
    assert.equal(ring.array[4], PRINT.boot);
  }
});

test('old trails: along the strokes, half filled, same seed same trails, no other random stream', () => {
  const strokes = [
    { kind: 0, points: [[0, 0], [0, 8]], width: .9, seed: .3 },
    { kind: 1, points: [[5, 0], [5, 8]], width: 2.2, seed: .4 },
    { kind: 2, points: [[10, 0], [10, 20]], width: .55, seed: .5 },
    { kind: 3, points: [[20, 0], [24, 6]], width: .4, seed: .6 },
  ];
  const random = Math.random;
  let calls = 0;
  Math.random = () => { calls++; return random(); };
  let a, b;
  try {
    a = oldTrailPrints(strokes, { height: () => 1 });
    b = oldTrailPrints(strokes, { height: () => 1 });
  } finally { Math.random = random; }
  assert.equal(calls, 0);
  assert.deepEqual(Array.from(a.array), Array.from(b.array));
  assert.ok(a.fixed && a.count === a.capacity && a.count > 40);
  const all = Array.from({ length: a.count }, (_, i) => Array.from(a.array.subarray(i * PRINT_STRIDE, (i + 1) * PRINT_STRIDE)));
  const kinds = new Set(all.map(p => p[4]));
  assert.ok(kinds.has(PRINT.boot) && kinds.has(PRINT.cloven) && kinds.has(PRINT.paw) && !kinds.has(PRINT.tyre));
  for (const [x, y, , , kind, , depth, seed] of all) {
    assert.ok(seed >= OLD_SEED && seed < OLD_SEED + 1, 'marked old');
    assert.equal(y, 1);
    assert.ok(depth <= PRINT_DEPTH[kind] * OLD_FILL + 1e-9, 'half filled at most');
    assert.ok(Math.abs(x - 5) > 1, 'none on the tyre stroke');
  }
  // Beside the path some holes (deeper), in it flat prints.
  const boots = all.filter(p => p[4] === PRINT.boot);
  assert.ok(boots.some(p => Math.abs(p[0]) > .45) && boots.some(p => Math.abs(p[0]) < .2));
  // Another seed, other trails.
  assert.notDeepEqual(Array.from(oldTrailPrints(strokes, { height: () => 1, seed: 7 }).array), Array.from(a.array));
});

test('old trails on the real street: thinned evenly to the budget, never truncated', async () => {
  const { street } = await import('./actorsWorld.js');
  const { streetStrokes } = await import('../src/snow/street.js');
  const { strokes } = streetStrokes(street, null);
  const all = oldTrailPrints(strokes, { height: () => 0, max: 1e6 }), phone = oldTrailPrints(strokes, { height: () => 0, max: 3000 });
  assert.ok(all.count > 5000 && phone.count <= 3000 && phone.count > 2000, `${all.count} / ${phone.count}`);
  // The last strokes keep their share (evenly thinned, not cut off at the end of the list).
  const tail = r => Array.from({ length: r.count }, (_, i) => r.array[i * PRINT_STRIDE]).filter((x, i, a) => i > a.length * .8).length / r.count;
  assert.ok(Math.abs(tail(all) - tail(phone)) < .05);
});

test('old trails keep off the verge pieces (skip), with no random draw moved', async () => {
  const { street } = await import('./actorsWorld.js');
  const { streetStrokes } = await import('../src/snow/street.js');
  const { lyingPieces, pieceMask } = await import('../src/village/kit/vergeSnow.js');
  const { randomGenerator } = await import('../src/geo.js');
  const { strokes } = streetStrokes(street, null);
  const pieces = lyingPieces(street.main.plots, () => 0, randomGenerator), onPiece = pieceMask(pieces);
  assert.ok(pieces.length > 10);
  // The middle of every piece is on it.
  for (const { pose: p } of pieces) assert.ok(onPiece(p.x, p.z));
  const all = oldTrailPrints(strokes, { height: () => 0, max: 1e6 }), kept = oldTrailPrints(strokes, { height: () => 0, max: 1e6, skip: onPiece });
  let on = 0;
  for (let i = 0; i < all.count; i++) if (onPiece(all.array[i * PRINT_STRIDE], all.array[i * PRINT_STRIDE + 2])) on++;
  for (let i = 0; i < kept.count; i++) assert.ok(!onPiece(kept.array[i * PRINT_STRIDE], kept.array[i * PRINT_STRIDE + 2]), 'an old print on a slab');
  assert.equal(kept.count, all.count - on, 'only the prints on pieces go, the rest unchanged');
});

test('live prints: the trodden middle of a gate path or a tyre track is packed (strokeMask)', async () => {
  const { strokeMask, KINDS } = await import('../src/snow/trodden.js');
  const mask = strokeMask([
    { kind: KINDS.path, points: [[0, 0], [0, 10]], width: 1 },
    { kind: KINDS.tyre, points: [[10, 0], [14, 0]], width: 2.2 },
    { kind: KINDS.dog, points: [[20, 0], [20, 10]], width: .4 },
  ]);
  assert.ok(mask(0, 5) && mask(.3, 9) && !mask(.6, 5), 'path middle');
  assert.ok(mask(12, .5) && !mask(12, 1.2), 'tyre track');
  assert.ok(!mask(20, 5), 'animal trails stay loose snow');
  assert.ok(!mask(-50, -50));
});
