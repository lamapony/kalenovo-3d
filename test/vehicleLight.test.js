// Vehicles in the look's light (round 3b): the matte surfaces (rubber, dark plastic, canvas, the
// underside, boards) reflect as little as the look scales the colours of life, so tyres stay
// rubber, and the parked vehicles take the same light as the moving ones (lifeLook).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS } from '../src/atmosphere.js';
import { coatAlbedoScale, lifeGain, lifeLook, snowFillFactor } from '../src/life/dog/params.js';
import { createVehicleMesh, MATTE } from '../src/life/vehicles/mesh.js';
import { SURFACE } from '../src/life/vehicles/glb.js';
import { VEHICLE_TYPES } from '../src/life/vehicles/types.js';
import { createParkedVehicles } from '../src/village/parked.js';

test('lifeLook: albedo and snow fill scaled by lifeGain, gloss = lifeGain', () => {
  for (const look of Object.values(LOOKS)) {
    const g = lifeGain(look), l = lifeLook(look, 15);
    assert.equal(l.gloss, g);
    assert.ok(Math.abs(l.albedo - coatAlbedoScale(look) * g) < 1e-12);
    assert.ok(Math.abs(l.snowFill - snowFillFactor(15) * g) < 1e-12);
  }
  assert.equal(lifeLook(LOOKS.afternoon, 15).gloss, .38);
});

test('matte classes: rubber, dark, canvas, under and the boards; not paint, glass, chrome, lamps or snow', () => {
  for (const k of ['rubber', 'dark', 'canvas', 'under', 'wood', 'oldwood']) assert.ok(MATTE.includes(SURFACE[k]), k);
  for (const k of ['paint', 'glass', 'chrome', 'head', 'tail', 'snow']) assert.ok(!MATTE.includes(SURFACE[k]), k);
});

test('vehicle material: plain standard without a gloss, a physical one with a specular node under the afternoon', () => {
  const plain = createVehicleMesh({ type: VEHICLE_TYPES[0], capacity: 1 });
  assert.equal(plain.mesh.material.type, 'MeshStandardNodeMaterial');
  const lit = createVehicleMesh({ type: VEHICLE_TYPES[0], capacity: 1, ...lifeLook(LOOKS.afternoon, 15) });
  assert.equal(lit.mesh.material.type, 'MeshPhysicalNodeMaterial');
  assert.ok(lit.mesh.material.specularIntensityNode);
  for (const extra of ['clearcoat', 'sheen', 'iridescence', 'transmission', 'anisotropy']) assert.equal(lit.mesh.material[extra], 0, extra);
  plain.dispose(); lit.dispose();
});

test('parked vehicles take the gloss too', () => {
  const placements = [{ vehicle: 'car', x: 0, z: 0, angle: 0, color: '#b4b7b9' }];
  const parked = createParkedVehicles({ placements, ground: () => 0, ...lifeLook(LOOKS.afternoon, 15) });
  const meshes = []; parked.group.traverse(o => { if (o.isMesh) meshes.push(o); });
  assert.ok(meshes.length && meshes.every(m => m.material.type === 'MeshPhysicalNodeMaterial'));
  parked.dispose();
});
