import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCowGeometry, cowRig, COW_COATS, COW_DIMS, COW_GRAZE, COW_LEVELS, COW_MEASURE, patchMask } from '../src/life/animals/model.js';
import { PART, PART_COUNT, VERTEX_STRIDE } from '../src/life/dog/model.js';
import { createAnimalInstanceArray, writeAnimalInstance, animalInstance, ANIMAL_INSTANCE_OFFSETS, ANIMAL_INSTANCE_STRIDE } from '../src/life/animals/instances.js';
import { INSTANCE_LAYOUT } from '../src/life/dog/instances.js';
import { DOG_PAINTS, COW_PAINTS, cowHorns, herdLook } from '../src/life/actors/kinds.js';
import { markerViolations } from './markerRule.js';

test('cow geometry: every level within its budget, every quadruped part, hooves on the ground, cow sized, coat markers', () => {
  for (const [level, { budget }] of Object.entries(COW_LEVELS)) {
    const g = buildCowGeometry({ level });
    assert.ok(g.triangles <= budget && g.triangles > budget / 5, `${level}: ${g.triangles} triangles`);
    assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
    assert.ok(g.interleaved.every(Number.isFinite));
    assert.equal(new Set(g.part).size, PART_COUNT);
    let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < g.vertices; i++) {
      const y = g.position[i * 3 + 1], z = g.position[i * 3 + 2];
      y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      if (g.color[i * 3] < 0) assert.ok(g.color[i * 3 + 1] > .5);
    }
    assert.ok(Math.abs(y0) < 1e-6 && y1 > COW_DIMS.height - .05 && y1 < 1.45, `${level}: ${y0} ${y1}`);
    assert.ok(z1 - z0 > 2 && z0 < -1.1, 'head forward (-Z)');
    assert.equal(markerViolations(g), 0, level);
    const pivots = part => { const i = [...g.part].indexOf(part); return [g.pivot.slice(i * 3, i * 3 + 3), g.pivot2.slice(i * 3, i * 3 + 3)]; };
    const [kneeP, kneeP2] = pivots(PART.legFLl), [upP] = pivots(PART.legFLu);
    assert.deepEqual([...kneeP2], [...upP]);
    assert.ok(kneeP[1] < upP[1]);
  }
  assert.ok([0, 1].includes(patchMask(.3, 1, .2)));
  assert.equal(COW_COATS.length, COW_PAINTS);
  const rig = cowRig();
  assert.ok(rig.amps.walk.upper < .3 && rig.height === COW_DIMS.height && COW_GRAZE * .7 > 1.2);
});

test('cow proportions: measured off side photographs (shares of the withers height) within 3 %', () => {
  const g = buildCowGeometry(), H = COW_DIMS.height;
  const span = (pred, axis) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < g.vertices; i++) if (pred(i)) { const v = g.position[i * 3 + axis]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
  const near = (v, want, tol = .03) => assert.ok(Math.abs(v - want) <= tol, `${v.toFixed(3)} vs ${want}`);
  const body = i => g.part[i] === PART.body && g.color[i * 3] < 0;
  // Point of the shoulder to the pin bones (trunk without its two lids), chest depth at the girth.
  const [z0, z1] = span(i => body(i) && Math.abs(g.position[i * 3]) > .1 && g.position[i * 3 + 1] > .85 && g.position[i * 3 + 1] < 1.2, 2);
  near((z1 - z0) / H, COW_MEASURE.body, .035);
  const [b0, b1] = span(i => body(i) && Math.abs(g.position[i * 3 + 2] + .32) < .05, 1);
  near((b1 - b0) / H, COW_MEASURE.chest);
  // Udder underside, tail switch, horns' length against the forehead.
  const udder = span(i => g.part[i] === PART.body && g.color[i * 3] > 0 && g.position[i * 3 + 2] > .3, 1)[0];
  near(udder / H, COW_MEASURE.udder);
  near(span(i => g.part[i] === PART.tail, 1)[0] / H, COW_MEASURE.switch);
  // Cannon width (the lower leg's narrowest ring) and the thigh at the stifle.
  const [c0, c1] = span(i => g.part[i] === PART.legHRl && g.color[i * 3] < 0 && Math.abs(g.position[i * 3 + 1] - .13) < .03, 0);
  near((c1 - c0) / H, COW_MEASURE.cannon, .015);
  const [t0, t1] = span(i => g.part[i] === PART.legHRu && Math.abs(g.position[i * 3 + 1] - .78) < .025, 2);
  near((t1 - t0) / H, COW_MEASURE.thigh);
});

test('cow coats: six, horns on about half and not on all, no coat twice and both horn states in a herd', () => {
  assert.equal(COW_COATS.length, 6);
  let horns = 0;
  for (let k = 0; k < 400; k++) horns += cowHorns((k + .5) / 400);
  assert.ok(horns > 150 && horns < 250, `${horns} of 400 horned`);
  const rnd = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let s = 1; s <= 200; s++) {
    const r = rnd(s), herd = [];
    for (let k = 0; k < 4; k++) {
      const seed = r(), a = { kind: 'cow', herd: 0 };
      a.look = herdLook(a, { paint: Math.floor(r() * COW_PAINTS) % COW_PAINTS, seed, horns: cowHorns(seed) }, herd);
      herd.push(a);
    }
    assert.equal(new Set(herd.map(a => a.look.paint)).size, 4, `seed ${s}`);
    const h = herd.map(a => a.look.horns);
    assert.ok(h.includes(0) && h.includes(1), `seed ${s}`);
  }
});

test('marker rule: no cow triangle mixes coat markers with real colours', () => {
  assert.equal(markerViolations(buildCowGeometry()), 0);
});

test('animal instances: the dog rig vec4s plus a paint vec4; cows and dogs face their heading', () => {
  assert.equal(ANIMAL_INSTANCE_STRIDE, 24);
  for (const [k, i] of Object.keys(INSTANCE_LAYOUT).map((k, i) => [k, i])) assert.equal(ANIMAL_INSTANCE_OFFSETS[k], i * 4);
  const arr = createAnimalInstanceArray(1);
  const a = { lie: 1, scale: 1, pitch: .1, roll: 0, phase: .2, amount: 1, trot: 0, jaw: .1, sniff: 2, wag: .5, look: { seed: .3, paint: 2 } };
  const s = animalInstance(a, { x: 1, y: 2, z: 3, heading: .5 }, {}, .2);
  assert.ok(Math.abs(s.yaw - (.5 + Math.PI)) < 1e-12 && Math.abs(s.y - 1.8) < 1e-12 && s.paint === 2 && s.sniff === 2);
  writeAnimalInstance(arr, 0, s);
  assert.equal(arr[ANIMAL_INSTANCE_OFFSETS.lifePaint], 2);
  assert.equal(arr[ANIMAL_INSTANCE_OFFSETS.lifeTilt + 2], 1);
  assert.throws(() => writeAnimalInstance(arr, 1, s), RangeError);
  assert.ok(DOG_PAINTS.every(([dark, light]) => dark.every((v, k) => v < light[k])));
});

test('village dogs: the player dog model with one ear folded forward and down, everything else unchanged', async () => {
  const { foldEar } = await import('../src/life/animals/mesh.js');
  const { buildDogGeometry } = await import('../src/life/dog/model.js');
  const { validateDog } = await import('../src/life/dog/params.js');
  const { quadrupedRig } = await import('../src/life/rig.js');
  const { readFileSync } = await import('node:fs');
  const { dog } = validateDog(JSON.parse(readFileSync(new URL('../data/player-dog.json', import.meta.url))));
  const g = buildDogGeometry(dog, quadrupedRig({ height: dog.heightM, length: dog.lengthM })), f = foldEar(g);
  assert.equal(f.vertices, g.vertices);
  let moved = 0, tipBefore = -Infinity, tipAfter = -Infinity;
  for (let i = 0; i < g.vertices; i++) {
    const same = [0, 1, 2].every(k => f.position[i * 3 + k] === g.position[i * 3 + k]);
    if (g.part[i] === PART.earL) { if (!same) moved++; tipBefore = Math.max(tipBefore, g.position[i * 3 + 1]); tipAfter = Math.max(tipAfter, f.position[i * 3 + 1]); } else assert.ok(same);
  }
  assert.ok(moved > 0 && tipAfter < tipBefore - .03, `ear tip ${tipBefore.toFixed(3)} -> ${tipAfter.toFixed(3)}`);
});

test('cow winter nap only in winter', async () => {
  const { cowNap } = await import('../src/life/animals/mesh.js');
  assert.deepEqual(cowNap(false), [.04, .09]);
  assert.equal(cowNap(true), null);
});
