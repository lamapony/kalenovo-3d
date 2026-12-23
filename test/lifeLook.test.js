// The live layer takes its light from the look: in the winter afternoon every coat and all clothes
// get the scaled reflection (src/life/matte.js), in the other looks the plain material.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLife } from '../src/life/index.js';
import { lifeGain } from '../src/life/dog/params.js';
import { LOOKS } from '../src/atmosphere.js';
import { osm, meta, rects, fences, railings } from './actorsWorld.js';

const COATS = ['life dogs', 'life people', 'life cows', 'life horses', 'life village dogs'];
const houses = { rects, fenceColliders: fences, railings };
const glossOf = (look, elevation) => {
  const life = createLife({
    params: { life: 1, lifeDensity: 1, lifeSeed: 1, lifeFreeze: null, player: 'dog' }, meta, osm, houses,
    ground: () => 0, loadDogModel: () => null, atmosphere: { look, sun: { elevation } },
  });
  const out = Object.fromEntries(life.group.children.filter(m => COATS.includes(m.name)).map(m => [m.name, m.material.specularIntensity]));
  life.dispose();
  return out;
};

test('winter afternoon: coats and clothes reflect as little as their colours are scaled', () => {
  const gloss = glossOf(LOOKS.afternoon, 15.3);
  assert.deepEqual(Object.keys(gloss).sort(), [...COATS].sort());
  for (const name of COATS) assert.equal(gloss[name], lifeGain(LOOKS.afternoon), name);
});

test('sunset and night: the plain material', () => {
  // The player's coat is a physical material for its sheen: specularIntensity 1 is the plain reflection.
  for (const key of ['sunset', 'night']) for (const [name, value] of Object.entries(glossOf(LOOKS[key], 2.9))) assert.equal(value, name === 'life dogs' ? 1 : undefined, `${key}: ${name}`);
});
