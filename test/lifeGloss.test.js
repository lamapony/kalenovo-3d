// The matte coats and clothes of life under a look that exposes the snow brighter: the reflection
// is scaled with the colours, so a dark coat stays dark (src/life/matte.js), and the player's coat
// keeps its light legs and its cream (coatLook in src/life/dog/params.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import dogDoc from '../data/player-dog.json' with { type: 'json' };
import { LOOKS } from '../src/atmosphere.js';
import { matteMaterial } from '../src/life/matte.js';
import { coatLook, lifeGain, validateDog } from '../src/life/dog/params.js';
import { createDogMesh } from '../src/life/dog/mesh.js';
import { createPeopleMesh } from '../src/life/people/mesh.js';
import { createAnimalMesh } from '../src/life/animals/mesh.js';
import { buildHorseGeometry, horseRig, HORSE_COATS } from '../src/life/animals/horse.js';
import { quadrupedRig } from '../src/life/rig.js';

test('matte material: the plain standard material by default, a scaled reflection with a gloss', () => {
  const plain = matteMaterial({ roughness: .9 }), dimmed = matteMaterial({ gloss: .38, roughness: .9, metalness: 0 });
  assert.equal(plain.type, 'MeshStandardNodeMaterial');
  assert.equal(plain.roughness, .9);
  assert.equal(dimmed.specularIntensity, .38);
  assert.equal(dimmed.roughness, .9);
  for (const extra of ['clearcoat', 'sheen', 'iridescence', 'transmission', 'anisotropy']) assert.equal(dimmed[extra], 0, extra);
});

test('dog, animals and people take the gloss of the look', () => {
  const { dog } = validateDog(dogDoc), rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
  const make = {
    dog: options => createDogMesh(dog, rig, { coat: true, ...options }),
    people: options => createPeopleMesh({ capacity: 1, ...options }),
    horses: options => createAnimalMesh({ name: 'life horses', data: buildHorseGeometry(), rig: horseRig(), coats: HORSE_COATS, capacity: 1, ...options }),
  };
  for (const [name, create] of Object.entries(make)) {
    const old = create({}), now = create({ gloss: .38, albedo: .1, snowFill: .3 });
    // The player's coat is a physical material for its sheen: specularIntensity 1 is the plain reflection.
    assert.equal(old.mesh.material.specularIntensity, name === 'dog' ? 1 : undefined, name);
    assert.equal(now.mesh.material.specularIntensity, .38, name);
    old.dispose(); now.dispose();
  }
});

test('the player\'s coat: brighter than the rest of life in the winter afternoon, unchanged in every other look', () => {
  const day = coatLook(LOOKS.afternoon);
  assert.ok(day.gain > lifeGain(LOOKS.afternoon) && day.gain < 1);
  assert.ok(day.chroma > 1 && day.chroma < 2);
  for (const [key, look] of Object.entries(LOOKS)) if (key !== 'afternoon') assert.deepEqual(coatLook(look), { gain: 1, chroma: 1 }, key);
  assert.deepEqual(coatLook(undefined), { gain: 1, chroma: 1 });
  assert.deepEqual(coatLook({ lifeGain: .5, coatGain: 0, coatChroma: NaN }), { gain: .5, chroma: 1 });
});
