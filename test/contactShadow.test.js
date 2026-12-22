import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeContact, CONTACT, CONTACT_FADE, CONTACT_STRIDE, createContactShadows } from '../src/life/contactShadow.js';

const slope = (x, z) => .1 * x - .05 * z;

test('contact shadow: on the surface, tilted to its slope, sized by kind, faded by distance and lift', () => {
  const a = new Float32Array(CONTACT_STRIDE), eye = { x: 0, z: 0 };
  assert.ok(writeContact(a, 0, 10, 4, .5, CONTACT.horse, slope, eye, {}));
  assert.ok(Math.abs(a[1] - slope(10, 4)) < 1e-5);
  assert.ok(Math.abs(a[6] - .1) < 1e-6 && Math.abs(a[7] + .05) < 1e-6);
  assert.ok(Math.abs(a[4] - CONTACT.horse.along) < 1e-6 && Math.abs(a[5] - CONTACT.horse.across) < 1e-6);
  assert.ok(Math.abs(a[8] - CONTACT.horse.alpha) < 1e-6);
  // Cars: the footprint; children smaller.
  writeContact(a, 0, 0, 0, 0, CONTACT.car, slope, eye, { sx: 1.1, sz: 2.3 });
  assert.ok(Math.abs(a[4] - 2.3 * CONTACT.car.along) < 1e-5 && Math.abs(a[5] - 1.1 * CONTACT.car.across) < 1e-5 && a[9] === 4);
  // Distance: full to 55 m, gone by 80 m.
  writeContact(a, 0, 50, 0, 0, CONTACT.person, slope, eye, {});
  assert.ok(Math.abs(a[8] - CONTACT.person.alpha) < 1e-6);
  assert.equal(writeContact(a, 0, CONTACT_FADE.far + .1, 0, 0, CONTACT.person, slope, eye, {}), false);
  // The jumping dog: fainter and wider while in the air, gone at .8 m.
  writeContact(a, 0, 1, 1, 0, CONTACT.player, slope, eye, { lift: .3 });
  assert.ok(a[8] < CONTACT.player.alpha && a[8] > 0 && a[4] > CONTACT.player.along);
  assert.equal(writeContact(a, 0, 1, 1, 0, CONTACT.player, slope, eye, { lift: .8 }), false);
  // Steep surfaces (a curb side) do not tip the quad over.
  const step = (x) => (x > 0 ? .24 : 0);
  writeContact(a, 0, 0, 0, 0, CONTACT.player, step, eye, {});
  assert.ok(Math.abs(a[6]) <= .4 + 1e-6);
});

test('contact shadows: one instanced mesh, count follows the adds, capacity holds', () => {
  const c = createContactShadows(3), eye = { x: 0, z: 0 }, o = {};
  c.begin();
  for (let i = 0; i < 5; i++) c.add(i, 0, 0, CONTACT.dog, slope, eye, o);
  c.add(500, 0, 0, CONTACT.dog, slope, eye, o);
  c.end();
  assert.equal(c.mesh.count, 3);
  assert.ok(c.mesh.visible && c.mesh.isInstancedMesh && !c.mesh.castShadow);
  c.begin(); c.end();
  assert.equal(c.mesh.visible, false);
  c.dispose();
});

test('contact shadows: a car is dark over its footprint and darkest where the tyres touch', async () => {
  const { carContactAlpha } = await import('../src/life/contactShadow.js');
  // The van as life/index.js packs it: half sizes of the quad, half wheelbase and half track.
  const along = 1.04 * 2.38 * .97, across = 1.1 * 1.085 * .98, car = { along, across, wheelZ: 1.15, wheelX: .72 };
  const at = (x, z) => carContactAlpha(x / across, z / along, car);
  // Road brightness under it is (1 - alpha) in linear; drawn, the AgX afternoon lifts it about to
  // its square root, so the targets on screen (60 % under the middle, 40 % at a tyre) need .3 and .12.
  assert.ok(1 - at(0, 0) <= .3, `middle ${at(0, 0)}`);
  for (const [x, z] of [[.72, 1.15], [-.72, 1.15], [.72, -1.15], [-.72, -1.15]]) assert.ok(1 - at(x, z) <= .12, `tyre ${at(x, z)}`);
  assert.ok(at(.72, 1.15) > at(0, 0));
  // Soft: nothing at the quad's rim, less at the body edge than inside.
  assert.ok(at(across, 0) < .01 && at(0, along) < .01);
  assert.ok(at(0, along * .85) < at(0, along * .4));
  const a = new Float32Array(CONTACT_STRIDE);
  writeContact(a, 0, 0, 0, 0, CONTACT.car, () => 0, { x: 0, z: 0 }, { sx: 1, sz: 2, wheelZ: 1.15, wheelX: .72 });
  assert.deepEqual([a[10], a[11]].map(v => +v.toFixed(2)), [1.15, .72]);
});
