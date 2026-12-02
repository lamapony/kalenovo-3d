import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLife } from '../src/life/index.js';

test('life is disabled and inert by default', () => {
  const life = createLife();
  assert.equal(life.enabled, false);
  assert.equal(life.blockers(0, 0), false);
  assert.deepEqual(life.stats(), { enabled: false, meshes: 0, actors: 0 });
  assert.equal(life.group.name, 'life');
  assert.equal(life.group.children.length, 0);
  assert.equal(life.group.matrixAutoUpdate, false);
  assert.equal(life.player, null);
});

test('enabled life remains inert through repeated updates', () => {
  const life = createLife({ params: { life: 1 } });
  for (let i = 0; i < 1000; i++) life.update(0.016, null);
  assert.equal(life.enabled, true);
  assert.equal(life.blockers(1, 2), false);
  assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0 });
  assert.equal(life.group.children.length, 0);
  assert.equal(life.player, null);
});
