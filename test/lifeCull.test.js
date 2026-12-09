import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cullInstances, ACTOR_DRAW_DISTANCE, VEHICLE_DRAW_DISTANCE, SHADOW_DISTANCE } from '../src/life/cull.js';

const at = (x, z, scale) => ({ x, z, ...(scale === undefined ? {} : { scale }) });

test('cull: drawn within the draw distance, casters within the shadow distance come first', () => {
  const states = [at(150, 0), at(10, 0), at(0, 250), at(0, -70), at(199, 0), at(201, 0)];
  const r = cullInstances(states, { x: 0, z: 0 }, { draw: 200, shadow: 80 });
  assert.equal(r.casters, 2);
  // Casters in input order, then the rest in input order.
  assert.deepEqual(r.list, [states[1], states[3], states[0], states[4]]);
});

test('cull: eye offset, boundaries inclusive, scale 0 never drawn', () => {
  const eye = { x: 100, z: -50 };
  const states = [at(100, 30), at(100, 150), at(100, -50, 0), at(180, -50), at(100.1, 150)];
  const r = cullInstances(states, eye, { draw: 200, shadow: 80 });
  assert.equal(r.casters, 2); // 80 m exactly casts
  assert.deepEqual(r.list, [states[0], states[3], states[1]]);
});

test('cull: shadow distance never exceeds the draw distance; out is reused', () => {
  const out = { list: [], casters: 0 };
  const states = [at(0, 50), at(0, 90)];
  cullInstances(states, { x: 0, z: 0 }, { draw: 60, shadow: 100 }, out);
  assert.deepEqual([out.list.length, out.casters], [1, 1]);
  cullInstances([], { x: 0, z: 0 }, {}, out);
  assert.deepEqual([out.list.length, out.casters], [0, 0]);
});

test('cull: defaults keep vehicles further than actors and shadows nearest', () => {
  assert.ok(SHADOW_DISTANCE < ACTOR_DRAW_DISTANCE && ACTOR_DRAW_DISTANCE < VEHICLE_DRAW_DISTANCE);
  const r = cullInstances([at(0, ACTOR_DRAW_DISTANCE + 1), at(0, SHADOW_DISTANCE - 1)], { x: 0, z: 0 });
  assert.deepEqual([r.list.length, r.casters], [1, 1]);
});

test('cull: visible instances beyond draw distance stay drawn without casting shadows, and drop once out of view', () => {
  const inFront = (x, z) => z < 0;
  const states = [at(0, -50), at(0, -350), at(0, 350), at(0, -400, 0)];
  const r = cullInstances(states, { x: 0, z: 0 }, { draw: 280, shadow: 120, visible: inFront });
  assert.equal(r.casters, 1, 'only the near one casts a shadow');
  assert.deepEqual(r.list, [states[0], states[1]], 'visible distant actor stays drawn, out-of-view distant actor is culled, scale 0 stays hidden');
  const behind = cullInstances(states, { x: 0, z: 0 }, { draw: 280, shadow: 120, visible: () => false });
  assert.deepEqual(behind.list, [states[0]]);
});
