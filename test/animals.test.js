import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCowGeometry, cowRig, COW_COATS, COW_DIMS, COW_GRAZE, patchMask } from '../src/life/animals/model.js';
import { PART, PART_COUNT, VERTEX_STRIDE } from '../src/life/dog/model.js';
import { createAnimalInstanceArray, writeAnimalInstance, animalInstance, ANIMAL_INSTANCE_OFFSETS, ANIMAL_INSTANCE_STRIDE } from '../src/life/animals/instances.js';
import { INSTANCE_LAYOUT } from '../src/life/dog/instances.js';
import { DOG_PAINTS, COW_PAINTS } from '../src/life/actors/kinds.js';
import { markerViolations } from './markerRule.js';

test('cow geometry: 300..400 triangles, every quadruped part, hooves on the ground, cow sized, coat markers with patches', () => {
  const g = buildCowGeometry();
  assert.ok(g.triangles >= 300 && g.triangles <= 400, `${g.triangles} triangles`);
  assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
  assert.ok(g.interleaved.every(Number.isFinite));
  assert.equal(new Set(g.part).size, PART_COUNT);
  let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity, coat = 0, patches = 0;
  for (let i = 0; i < g.vertices; i++) {
    const y = g.position[i * 3 + 1], z = g.position[i * 3 + 2];
    y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    if (g.color[i * 3] < 0) { coat++; patches += g.color[i * 3 + 2]; assert.ok(g.color[i * 3 + 1] > .5); }
  }
  assert.ok(Math.abs(y0) < 1e-6 && y1 > COW_DIMS.height - .05 && y1 < 1.45);
  assert.ok(z1 - z0 > 2 && z0 < -1.1, 'head forward (-Z)');
  assert.ok(patches / coat > .2 && patches / coat < .6, `patch share ${patches / coat}`);
  assert.ok([0, 1].includes(patchMask(.3, 1, .2)));
  // Joint chain: lower legs and head children carry their parent's pivot as pivot2.
  const pivots = part => { const i = [...g.part].indexOf(part); return [g.pivot.slice(i * 3, i * 3 + 3), g.pivot2.slice(i * 3, i * 3 + 3)]; };
  const [kneeP, kneeP2] = pivots(PART.legFLl), [upP] = pivots(PART.legFLu);
  assert.deepEqual([...kneeP2], [...upP]);
  assert.ok(kneeP[1] < upP[1]);
  assert.equal(COW_COATS.length, COW_PAINTS);
  const rig = cowRig();
  assert.ok(rig.amps.walk.upper < .3 && rig.height === COW_DIMS.height && COW_GRAZE * .7 > 1.2);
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
