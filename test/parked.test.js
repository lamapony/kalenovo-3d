// The parked vehicles (src/village/parked.js, public/models/parked.glb): the box fallback, the
// pose on the ground, the Blender models' budgets and their snow.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { PART } from '../src/life/vehicles/model.js';
import { buildParkedBoxes, parkedState, PARKED_DIMS, SNOW_SINK } from '../src/village/parked.js';
import { glbToParkedGeometries, PARKED_TRIANGLES } from '../src/life/vehicles/glb.js';

const file = new URL('../public/models/parked.glb', import.meta.url);
const bytes = () => { const b = readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const types = Object.entries(PARKED_DIMS).map(([name, dims]) => ({ name, dims }));

test('the box fallback is finite geometry standing on the ground', () => {
  for (const kind of ['truck', 'car']) {
    const g = buildParkedBoxes(kind);
    assert.ok(g.triangles > 50 && g.interleaved.every(Number.isFinite), kind);
    let minY = Infinity;
    for (let i = 1; i < g.position.length; i += 3) minY = Math.min(minY, g.position[i]);
    assert.ok(Math.abs(minY) < .01, `${kind} lowest ${minY}`);
  }
  // the car keeps the old kit's headlights (front, +z) and tail lamps (back)
  const g = buildParkedBoxes('car'), z = part => { const a = []; for (let i = 0; i < g.vertices; i++) if (g.part[i] === part) a.push(g.position[i * 3 + 2]); return a; };
  assert.ok(z(PART.head).length >= 16 && z(PART.head).every(v => v > 2), 'headlights at the front');
  assert.ok(z(PART.lamp).length >= 16 && z(PART.lamp).every(v => v < -2), 'tail lamps at the back');
});

test('a parked vehicle takes the placement angle, the ground pose and sinks into the snow in winter', () => {
  const ground = x => .1 * x + 2;
  const c = { vehicle: 'truck', x: 10, z: -4, angle: 3.5 };
  const w = parkedState(c, ground), s = parkedState(c, ground, { winter: false });
  assert.equal(w.yaw, -3.5);
  assert.ok(Math.abs(s.y - ground(10, -4)) < 1e-9);
  assert.ok(Math.abs(s.y - w.y - SNOW_SINK) < 1e-9);
  assert.ok(Math.abs(w.pitch) > .01 || Math.abs(w.roll) > .01, 'tilted on the slope');
});

test('parked.glb: every type in budget (near also the phone limit), snow only in winter', () => {
  const winter = glbToParkedGeometries(bytes(), types, { onError: e => assert.fail(e.message) });
  const summer = glbToParkedGeometries(bytes(), types, { winter: false, onError: e => assert.fail(e.message) });
  assert.ok(Object.keys(winter).length >= 1);
  for (const [name, levels] of Object.entries(winter)) {
    for (const lod of ['near', 'far']) {
      const [lo, hi] = PARKED_TRIANGLES[lod];
      assert.ok(levels[lod].triangles >= lo && levels[lod].triangles <= hi, `${name} ${lod} ${levels[lod].triangles}`);
      assert.ok(summer[name][lod].triangles < levels[lod].triangles, `${name} ${lod}: summer drops the snow`);
      assert.ok(!Array.from(summer[name][lod].surface).includes(12), `${name} ${lod}: no snow surface in summer`);
    }
  }
});

test('all vehicle files together stay under 480 KB', () => {
  const total = ['vehicles.glb', 'parked.glb'].reduce((n, f) => n + statSync(new URL(`../public/models/${f}`, import.meta.url)).size, 0);
  assert.ok(total <= 480 * 1024, `${total} bytes`);
});

test('dispose is idempotent, and a load still pending then swaps nothing in', async () => {
  const { createParkedVehicles } = await import('../src/village/parked.js');
  const placements = [{ vehicle: 'truck', x: 0, z: 0, angle: 0 }, { vehicle: 'car', x: 9, z: 0, angle: 0 }];
  const parked = createParkedVehicles({ placements, ground: () => 0 });
  let resolve;
  const fetchImpl = () => new Promise(r => { resolve = r; });
  const pending = parked.load('parked.glb', fetchImpl);
  await new Promise(r => setTimeout(r, 20));
  parked.dispose();
  assert.equal(parked.group.children.length, 0);
  assert.doesNotThrow(() => parked.dispose());
  resolve({ ok: true, arrayBuffer: async () => bytes() });
  assert.equal(await pending, false);
  assert.equal(parked.loaded, false);
  assert.equal(await parked.load('parked.glb', fetchImpl), false);
});
