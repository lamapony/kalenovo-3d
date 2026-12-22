import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glbToVehicleGeometries, glbToParkedGeometries } from '../src/life/vehicles/glb.js';
import { PARKED_DIMS } from '../src/village/parked.js';
import { VEHICLE_TYPES } from '../src/life/vehicles/types.js';
import { measureLikeness } from './vehicleLikeness.js';

// The side profile of each Blender vehicle against the points measured off the reference
// photographs (test/vehicleLikeness.js): every point within 5 cm, every lean within 4 degrees.
const models = glbToVehicleGeometries(readFileSync(new URL('../public/models/vehicles.glb', import.meta.url)), VEHICLE_TYPES);
const CHECKED = ['uaz', 'bukhanka', 'niva'];

for (const name of CHECKED) {
  test(`likeness: ${name} side profile matches the photographs`, () => {
    const dims = VEHICLE_TYPES.find(t => t.name === name).dims;
    for (const { label, real, tolerance, ours } of measureLikeness(name, models[name].near, dims))
      assert.ok(Math.abs(ours - real) <= tolerance + 1e-9, `${name} ${label}: ${ours.toFixed(3)} vs ${real}`);
  });
}

// The parked vehicles (parked.glb near level) against their data sheets and the panorama.
const parkedTypes = Object.entries(PARKED_DIMS).map(([name, dims]) => ({ name, dims }));
const parked = glbToParkedGeometries(readFileSync(new URL('../public/models/parked.glb', import.meta.url)), parkedTypes);
for (const name of ['truck', 'car']) {
  test(`likeness: parked ${name} matches its data sheet`, () => {
    for (const { label, real, tolerance, ours } of measureLikeness(name, parked[name].near, PARKED_DIMS[name]))
      assert.ok(Math.abs(ours - real) <= tolerance + 1e-9, `${name} ${label}: ${ours.toFixed(3)} vs ${real}`);
  });
}
