import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateDog, DEFAULT_DOG, COLOR_KEYS, isHexColor, hexToLinear } from '../src/life/dog/params.js';
import { buildDogGeometry, PART, PART_COUNT, VERTEX_STRIDE, VERTEX_OFFSETS } from '../src/life/dog/model.js';
import { INSTANCE_LAYOUT, INSTANCE_STRIDE, INSTANCE_OFFSETS, createInstanceArray, writeInstance } from '../src/life/dog/instances.js';
import { quadrupedRig } from '../src/life/rig.js';

const doc = JSON.parse(fs.readFileSync(new URL('../data/player-dog.json', import.meta.url), 'utf8'));

test('player-dog.json is complete and valid', () => {
  const { dog, errors } = validateDog(doc);
  assert.deepEqual(errors, []);
  for (const key of COLOR_KEYS) assert.ok(isHexColor(doc.colors[key]), key);
  assert.ok(doc.heightM >= .45 && doc.heightM <= .65 && doc.lengthM >= .55 && doc.lengthM <= .75);
  assert.equal(dog.earType, 'erect'); assert.equal(dog.tailType, 'ring');
});

test('invalid fields fall back to the neutral dog', () => {
  const { dog, errors } = validateDog({ heightM: 3, build: 'huge', colors: { nose: 'black', chest: '#ABCDEF' } });
  assert.deepEqual(errors.sort(), ['build', 'colors.nose', 'heightM']);
  assert.equal(dog.heightM, DEFAULT_DOG.heightM); assert.equal(dog.colors.nose, DEFAULT_DOG.colors.nose);
  assert.equal(dog.colors.chest, '#abcdef');
  assert.deepEqual(validateDog(null).errors, ['document']);
  assert.deepEqual(hexToLinear('#ffffff'), [1, 1, 1]);
  assert.deepEqual(hexToLinear('#000000'), [0, 0, 0]);
});

test('dog geometry: triangle budget, parts and pivots on every vertex', () => {
  const { dog } = validateDog(doc), rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
  const g = buildDogGeometry(dog, rig);
  assert.ok(g.triangles >= 450 && g.triangles <= 600, `${g.triangles} triangles`);
  assert.equal(g.part.length, g.vertices); assert.equal(g.pivot.length, g.vertices * 3); assert.equal(g.pivot2.length, g.vertices * 3);
  const seen = new Set(g.part);
  for (let id = 0; id < PART_COUNT; id++) assert.ok(seen.has(id), `part ${id}`);
  for (const v of [...g.position, ...g.normal, ...g.color, ...g.pivot, ...g.pivot2]) assert.ok(Number.isFinite(v));
  // Unit normals, the dog stands on y = 0 within its size.
  for (let i = 0; i < g.vertices; i++) {
    assert.ok(Math.abs(Math.hypot(g.normal[i * 3], g.normal[i * 3 + 1], g.normal[i * 3 + 2]) - 1) < 1e-5);
    const y = g.position[i * 3 + 1];
    assert.ok(y >= -1e-6 && y < dog.heightM * 1.6);
  }
  // Lower leg segments rotate about the knee, then the upper joint (pivot2).
  const i = g.part.indexOf(PART.legHLl);
  assert.notDeepEqual([...g.pivot.slice(i * 3, i * 3 + 3)], [...g.pivot2.slice(i * 3, i * 3 + 3)]);
  // Interleaved vertex buffer mirrors the separate arrays.
  assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
  const k = 37;
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    for (let c = 0; c < size; c++) assert.equal(g.interleaved[k * VERTEX_STRIDE + offset + c], g[name][k * size + c]);
});

test('geometry scales with the dog size', () => {
  const small = { ...DEFAULT_DOG, heightM: .4, lengthM: .5 };
  const g = buildDogGeometry(small, quadrupedRig({ height: .4, length: .5 }));
  let top = 0;
  for (let i = 1; i < g.position.length; i += 3) top = Math.max(top, g.position[i]);
  assert.ok(top < .7 && top > .4);
});

test('player dog coat tones keep clear contrast and paws rest on y = 0', () => {
  const { dog } = validateDog(doc), rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
  const luma = hex => { const [r, g, b] = hexToLinear(hex); return .2126 * r + .7152 * g + .0722 * b; };
  assert.ok(luma(dog.colors.nose) < luma(dog.colors.saddle));
  assert.ok(luma(dog.colors.saddle) < luma(dog.colors.flanks));
  assert.ok(luma(dog.colors.flanks) < luma(dog.colors.chest));
  assert.ok(luma(dog.colors.tailTop) < luma(dog.colors.tail) && luma(dog.colors.tail) < luma(dog.colors.tailTip));
  const g = buildDogGeometry(dog, rig);
  let minY = Infinity;
  for (let i = 0; i < g.vertices; i++) {
    const y = g.position[i * 3 + 1];
    if (y < minY) minY = y;
    for (let c = 0; c < 3; c++) assert.ok(g.color[i * 3 + c] >= 0 && g.color[i * 3 + c] <= 1);
  }
  assert.ok(Math.abs(minY) < 1e-6, `minY ${minY}`);
});

test('instance layout: five vec4 interleaved, defaults and capacity', () => {
  assert.equal(Object.keys(INSTANCE_LAYOUT).length * 4, INSTANCE_STRIDE);
  assert.deepEqual(INSTANCE_OFFSETS, { lifeXform: 0, lifeTilt: 4, lifeGait: 8, lifeAct: 12, lifePose: 16 });
  const a = createInstanceArray(2);
  writeInstance(a, 1, { x: 1, y: 2, z: 3, yaw: .5, phase: .25, amount: 1, bark: NaN, tuck: .5, squash: .25 });
  assert.deepEqual([...a.slice(20, 24)], [1, 2, 3, .5]);
  assert.equal(a[20 + 6], 1); // default scale
  assert.equal(a[20 + 8], .25); assert.equal(a[20 + 12], 0);
  assert.deepEqual([...a.slice(20 + 16, 20 + 20)], [.5, .25, 0, 0]);
  assert.throws(() => writeInstance(a, 2, {}), RangeError);
});
