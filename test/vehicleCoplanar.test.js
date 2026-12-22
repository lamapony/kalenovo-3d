import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glbToVehicleGeometries, VEHICLE_LODS } from '../src/life/vehicles/glb.js';
import { VEHICLE_TYPES } from '../src/life/vehicles/types.js';
import { coplanarPlaces } from './vehicleCoplanar.js';

// No two kinds of surface in one plane or closer than 3 mm (over 2 cm2) on any level: the grille,
// slots, lamps, shut lines, plates and windows stand 6 to 8 mm proud of the paint, so nothing
// fights for the same depth in the game.
const models = glbToVehicleGeometries(readFileSync(new URL('../public/models/vehicles.glb', import.meta.url)), VEHICLE_TYPES);

for (const type of VEHICLE_TYPES) {
  for (const lod of VEHICLE_LODS) {
    test(`coplanar: ${type.name}.${lod} has no two surfaces in one plane`, () => {
      const places = coplanarPlaces(models[type.name][lod]);
      assert.deepEqual(places.map(p => `${p.key} ${(p.area * 1e4).toFixed(0)} cm2 gap ${(p.gap * 1000).toFixed(1)} mm`), []);
    });
  }
}

test('coplanar: the check finds a grille laid into its face', () => {
  // Two triangles of a dark square on a paint square in the plane z = 1, and one 7 mm in front.
  const quad = (z, s) => ({ p: [[0, 0, z], [1, 0, z], [1, 1, z], [0, 0, z], [1, 1, z], [0, 1, z]], s });
  const geometry = list => {
    const position = list.flatMap(q => q.p.flat());
    return { triangles: position.length / 9, position, pivot: new Array(position.length).fill(0), surface: list.flatMap(q => q.p.map(() => q.s)) };
  };
  assert.equal(coplanarPlaces(geometry([quad(1, 0), quad(1, 1)])).length, 1);
  assert.equal(coplanarPlaces(geometry([quad(1, 0), quad(1.007, 1)])).length, 0);
});
