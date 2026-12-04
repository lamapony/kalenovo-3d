import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUazGeometry, PART, VERTEX_STRIDE, VERTEX_OFFSETS, VEHICLE_DIMS, hexToLinear } from '../src/life/vehicles/model.js';
import { VEHICLE_INSTANCE_LAYOUT, VEHICLE_INSTANCE_STRIDE, VEHICLE_INSTANCE_OFFSETS, createVehicleInstanceArray, writeVehicleInstance } from '../src/life/vehicles/instances.js';
import { groundPose, smoothPose, inFootprint, FOOTPRINT } from '../src/life/vehicles/pose.js';
import { VEHICLE_TYPES, typeByName } from '../src/life/vehicles/types.js';

const g = buildUazGeometry();

test('4x4 model: triangle budget, interleaved layout, finite', () => {
  assert.ok(g.triangles >= 250 && g.triangles <= 500, `${g.triangles} triangles`);
  assert.equal(g.vertices, g.triangles * 3);
  assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
  const used = Object.values(VERTEX_OFFSETS).reduce((s, [, n]) => s + n, 0);
  assert.equal(used, VERTEX_STRIDE);
  assert.ok(g.interleaved.every(Number.isFinite));
  // Same values in the interleaved buffer as in the plain arrays.
  for (const i of [0, 77, g.vertices - 1]) {
    assert.equal(g.interleaved[i * VERTEX_STRIDE + VERTEX_OFFSETS.part[0]], g.part[i]);
    assert.equal(g.interleaved[i * VERTEX_STRIDE + 1], g.position[i * 3 + 1]);
  }
});

test('4x4 model: boxy UAZ proportions on the ground, facing +Z', () => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < g.vertices; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], g.position[i * 3 + k]); max[k] = Math.max(max[k], g.position[i * 3 + k]); }
  assert.ok(Math.abs(max[0] - min[0] - VEHICLE_DIMS.width) < .05, `width ${max[0] - min[0]}`);
  assert.ok(Math.abs(max[1] - VEHICLE_DIMS.height) < .05, `height ${max[1]}`);
  assert.ok(min[1] >= 0 && min[1] < .03, `lowest ${min[1]}`);
  assert.ok(max[2] - min[2] > 4 && max[2] - min[2] < 4.35, `length ${max[2] - min[2]}`);
  // The spare wheel hangs on the back (-Z), the headlights look forward (+Z).
  assert.ok(-min[2] > max[2]);
  // Ground clearance: nothing but the wheels below 0.3 m.
  for (let i = 0; i < g.vertices; i++) if (g.part[i] === PART.body || g.part[i] === PART.glass) assert.ok(g.position[i * 3 + 1] >= VEHICLE_DIMS.clearance - 1e-6);
});

test('4x4 model: part on every vertex, wheels pivot on their hubs', () => {
  const ids = new Set(Object.values(PART));
  const count = {};
  for (let i = 0; i < g.vertices; i++) { assert.ok(ids.has(g.part[i])); count[g.part[i]] = (count[g.part[i]] ?? 0) + 1; }
  for (const id of Object.values(PART)) if (id !== PART.paint) assert.ok(count[id] > 0, `part ${id} has vertices`);
  const r = VEHICLE_DIMS.wheelRadius;
  for (let i = 0; i < g.vertices; i++) {
    const id = g.part[i], p = [g.pivot[i * 3], g.pivot[i * 3 + 1], g.pivot[i * 3 + 2]];
    if (id < PART.wheelFL || id > PART.wheelRR) { assert.deepEqual(p, [0, 0, 0]); continue; }
    assert.ok(Math.abs(p[1] - r) < 1e-6);
    assert.equal(Math.sign(p[2]), id <= PART.wheelFR ? 1 : -1); // front wheels at +Z
    assert.equal(Math.sign(p[0]), id === PART.wheelFL || id === PART.wheelRL ? 1 : -1); // left is +X
    const d = Math.hypot(g.position[i * 3 + 1] - p[1], g.position[i * 3 + 2] - p[2]);
    assert.ok(d <= r + 1e-5, 'wheel vertex inside its radius');
  }
  assert.deepEqual(hexToLinear('#ffffff'), [1, 1, 1]);
});

test('vehicle instances: three vec4 in one interleaved buffer', () => {
  assert.equal(Object.keys(VEHICLE_INSTANCE_LAYOUT).length * 4, VEHICLE_INSTANCE_STRIDE);
  assert.deepEqual(VEHICLE_INSTANCE_OFFSETS, { carXform: 0, carTilt: 4, carWheel: 8 });
  const a = createVehicleInstanceArray(3);
  writeVehicleInstance(a, 1, { x: 1, y: 2, z: 3, yaw: .5, pitch: .1, brake: 1, spin: 4, steer: NaN });
  assert.deepEqual([...a.slice(12, 24)].map(v => Math.round(v * 100) / 100), [1, 2, 3, .5, .1, 0, 1, 1, 4, 0, 0, 0]);
  assert.throws(() => writeVehicleInstance(a, 3, {}), RangeError);
});

test('ground pose: flat, slope along and across the heading, clamped', () => {
  assert.deepEqual(groundPose(() => 2, 5, 5, 1), { y: 2, pitch: 0, roll: 0 });
  // Rising to the south (+z), heading south (h = 0): nose up (pitch < 0), no roll.
  const up = groundPose((x, z) => z * .1, 0, 0, 0);
  assert.ok(Math.abs(up.pitch + Math.atan(.1)) < 1e-9 && Math.abs(up.roll) < 1e-9 && Math.abs(up.y) < 1e-9);
  // Rising to the east (+x), heading south: the left side (east) is higher (roll > 0).
  const side = groundPose(x => x * .1, 0, 0, 0);
  assert.ok(Math.abs(side.roll - Math.atan(.1)) < 1e-9 && Math.abs(side.pitch) < 1e-9);
  assert.ok(Math.abs(groundPose(x => x * 5, 0, 0, 0).roll - .3) < 1e-9);
  // A step of the ground (curb) is eased, pitch and roll lag.
  const s = smoothPose({ y: 0, pitch: 0, roll: 0, ty: 0 }, { y: .3, pitch: .2, roll: -.2 }, .12, .12);
  assert.ok(Math.abs(s.y - .3 * (1 - Math.exp(-1))) < 1e-9);
  assert.ok(Math.abs(s.pitch - .2 * (1 - Math.exp(-1))) < 1e-9);
  // A slope driven at speed is followed without lag.
  let p = smoothPose(null, { y: 0, pitch: 0, roll: 0 }, 0);
  for (let i = 1; i <= 120; i++) p = smoothPose(p, { y: i * .0117, pitch: 0, roll: 0 }, 1 / 60);
  assert.ok(Math.abs(p.y - 120 * .0117) < 1e-9);
  assert.deepEqual(smoothPose(null, { y: 1, pitch: 0, roll: 0 }, .01), { y: 1, pitch: 0, roll: 0, ty: 1 });
});

test('footprint: oriented 2.0 x 4.4 m rectangle, grown by a margin', () => {
  const car = { x: 10, z: 20, heading: Math.PI / 2 }; // facing east: length along x
  assert.equal(FOOTPRINT.halfWidth * 2, 2); assert.equal(FOOTPRINT.halfLength * 2, 4.4);
  assert.ok(inFootprint(10, 20, car));
  assert.ok(inFootprint(12.1, 20.9, car));
  assert.ok(!inFootprint(12.3, 20, car));
  assert.ok(!inFootprint(10, 21.1, car));
  assert.ok(inFootprint(10, 21.1, car, .3));
  assert.ok(!inFootprint(10, 22.3, car, .3));
});

test('vehicle types: Niva and bukhanka on budget, proportions, parts and wheel pivots, paints', () => {
  const budget = { uaz: [250, 500], niva: [300, 450], bukhanka: [350, 500] };
  for (const type of VEHICLE_TYPES) {
    const m = type.build(), d = type.dims;
    assert.ok(m.triangles >= budget[type.name][0] && m.triangles <= budget[type.name][1], `${type.name}: ${m.triangles} triangles`);
    assert.ok(m.interleaved.every(Number.isFinite));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.vertices; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], m.position[i * 3 + k]); max[k] = Math.max(max[k], m.position[i * 3 + k]); }
    if (type.name !== 'uaz') {
      assert.ok(Math.abs(max[2] - min[2] - d.length) < .02, `${type.name} length ${max[2] - min[2]}`);
      assert.ok(Math.abs(max[1] - d.height) < .02, `${type.name} height ${max[1]}`);
      assert.ok(max[0] - min[0] >= d.width - .02 && max[0] - min[0] <= d.width + .1, `${type.name} width ${max[0] - min[0]}`);
      assert.ok(m.part.includes(PART.paint) && m.part.includes(PART.glass) && m.part.includes(PART.lamp));
      assert.ok(type.paints.length >= 2 && type.paints.length <= 3);
    }
    assert.ok(min[1] >= 0 && min[1] < .03);
    // Wheels: each on its hub, front at +Z, left at +X; the body never below the clearance.
    for (let i = 0; i < m.vertices; i++) {
      const id = m.part[i], p = [m.pivot[i * 3], m.pivot[i * 3 + 1], m.pivot[i * 3 + 2]];
      if (id < PART.wheelFL || id > PART.wheelRR) {
        assert.deepEqual(p, [0, 0, 0]);
        assert.ok(m.position[i * 3 + 1] >= d.clearance - 1e-6, `${type.name}: body vertex below the clearance`);
        continue;
      }
      assert.ok(Math.abs(p[1] - d.wheelRadius) < 1e-6 && Math.abs(Math.abs(p[2]) - d.wheelbase / 2) < 1e-6 && Math.abs(Math.abs(p[0]) - d.track / 2) < 1e-6);
      assert.equal(Math.sign(p[2]), id <= PART.wheelFR ? 1 : -1);
      assert.equal(Math.sign(p[0]), id === PART.wheelFL || id === PART.wheelRL ? 1 : -1);
    }
    // Footprint: the body plus a little air.
    assert.ok(type.footprint.halfLength * 2 > d.length && type.footprint.halfLength * 2 < d.length + .5);
    assert.ok(type.footprint.halfWidth * 2 > d.width && type.footprint.halfWidth * 2 < d.width + .3);
  }
  assert.deepEqual(typeByName('uaz').footprint, FOOTPRINT);
  assert.equal(typeByName('niva').dims.length, 3.74);
  assert.equal(typeByName('bukhanka').dims.width, 1.97);
});
