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

test('paint and glass: reflection scaled by gloss squared, the paint pulled to its own colour, the cabin by type', async () => {
  const { PAINTED, PAINT_GLOSS, PAINT_ADAPT, WINDOW_BAND, CABIN, GLASS_REFLECT } = await import('../src/life/vehicles/mesh.js');
  for (const k of ['paint', 'rim', 'glass']) assert.ok(PAINTED.includes(SURFACE[k]), k);
  for (const k of PAINTED) assert.ok(!MATTE.includes(k));
  assert.ok(PAINT_GLOSS >= 1 && PAINT_ADAPT > 0 && PAINT_ADAPT < 1 && GLASS_REFLECT >= 0);
  // every drawn type has a window band inside its height, low glass under high glass
  for (const name of ['uaz', 'niva', 'bukhanka', 'truck', 'car']) {
    const [lo, hi] = WINDOW_BAND[name];
    assert.ok(lo > .8 && hi > lo + .3 && hi < 2.1, name);
  }
  // a dark cabin: the far windows and the seats far under the outside
  assert.ok(CABIN.wall < CABIN.seat && CABIN.seat < CABIN.far && CABIN.far <= .1);
  // other looks (gloss 1) keep the plain standard material, no output node
  const plain = createVehicleMesh({ type: VEHICLE_TYPES[1], capacity: 1 });
  assert.equal(plain.mesh.material.outputNode, null);
  const lit = createVehicleMesh({ type: VEHICLE_TYPES[1], capacity: 1, ...lifeLook(LOOKS.afternoon, 15) });
  assert.ok(lit.mesh.material.outputNode);
  plain.dispose(); lit.dispose();
});

test('cabin exit: an axis-aligned view ray never divides by zero', async () => {
  const { boxExit } = await import('../src/life/vehicles/mesh.js');
  for (const [p, dir] of [[0, 0], [.3, 0], [-.3, 0], [0, -0], [.2, 1e-9], [.2, -.5], [-.4, .7]]) {
    const t = boxExit(p, dir, .8);
    assert.ok(Number.isFinite(t) && t > 0, `${p} ${dir} -> ${t}`);
  }
  // an ordinary ray reaches the wall it heads for
  assert.ok(Math.abs(boxExit(.2, .5, .8) - 1.2) < 1e-9);
  assert.ok(Math.abs(boxExit(.2, -.5, .8) - 2) < 1e-9);
});
