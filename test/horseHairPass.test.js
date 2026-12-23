import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { positionView } from 'three/tsl';
import { buildHorseGeometry, HORSE_COATS, horseRig } from '../src/life/animals/horse.js';
import { createAnimalMesh, HORSE_HAIR } from '../src/life/animals/mesh.js';
import { CONTACT, CONTACT_OFFSET, createContactShadows } from '../src/life/contactShadow.js';

// Every node reachable from `root` (TSL graph, cycles guarded).
function reaches(root, target) {
  const seen = new Set(), stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object' || seen.has(n)) continue;
    seen.add(n);
    if (n === target) return true;
    if (typeof n.getChildren === 'function') for (const c of n.getChildren()) stack.push(c);
  }
  return false;
}

test('horse cards: the shadow pass cuts by the viewer distance, not the pass camera (no positionView in the mask)', () => {
  const m = createAnimalMesh({ name: 'test horses', data: buildHorseGeometry(), rig: horseRig(), coats: HORSE_COATS, hair: HORSE_HAIR, capacity: 2 });
  const mask = m.mesh.material.maskShadowNode, opacity = m.mesh.material.opacityNode;
  assert.ok(mask && opacity, 'cards have a mask');
  assert.ok(!reaches(mask, positionView), 'the shadow mask reads positionView (the shadow camera there)');
  assert.ok(!reaches(opacity, positionView), 'the opacity reads positionView');
  assert.ok(m.viewer && reaches(mask, m.viewer), 'the mask reads the viewer uniform');
  m.update([], 0, { x: 3, y: 1.7, z: -4 });
  assert.deepEqual(m.viewer.value.toArray(), [3, 1.7, -4]);
  m.update([], 0, { x: 5, z: 6 }); // no height: kept
  assert.deepEqual(m.viewer.value.toArray(), [5, 1.7, 6]);
  // Cows and dogs have no hair cards and no viewer.
  const cow = createAnimalMesh({ name: 'test', data: buildHorseGeometry(), rig: horseRig(), coats: HORSE_COATS, capacity: 1 });
  assert.equal(cow.viewer, null);
});

test('horse shader masks: smoothstep edges ascending, also with node edges (undefined in GLSL otherwise)', () => {
  const src = readFileSync('src/life/animals/mesh.js', 'utf8'), bad = [];
  const id = String.raw`([\w.]+(?:\([^()]*\))?)`;
  const patterns = [
    new RegExp(String.raw`smoothstep\(${id}, \1\.sub\(`, 'g'), // (a, a - d)
    new RegExp(String.raw`smoothstep\(${id}\.add\([^()]*\), \1\.sub\(`, 'g'), // (a + d, a - d)
    new RegExp(String.raw`smoothstep\(${id}, \1 - `, 'g'),
    new RegExp(String.raw`smoothstep\(${id}, \1 \* \.`, 'g'), // (a, a * k), k < 1
    /smoothstep\([\w.]+, 0,/g, // (r, 0, x)
  ];
  for (const re of patterns) for (const m of src.matchAll(re)) bad.push(m[0]);
  for (const m of src.matchAll(/smoothstep\(([\w.]+(?:\([^()]*\))?)\.sub\(([\d.]+)\), \1\.sub\(([\d.]+)\)/g)) if (+m[2] < +m[3]) bad.push(m[0]);
  assert.deepEqual(bad, []);
});

test('contact shadows: horses on their own mesh with the small offset, everyone else keeps the old one', () => {
  const c = createContactShadows(8, { horses: 3 }), flat = () => 0, eye = { x: 0, z: 0 };
  assert.deepEqual([c.mesh.material.polygonOffsetFactor, c.mesh.material.polygonOffsetUnits], [...CONTACT_OFFSET.all]);
  assert.deepEqual(CONTACT_OFFSET.all, [-4, -8]);
  assert.deepEqual([c.horseMesh.material.polygonOffsetFactor, c.horseMesh.material.polygonOffsetUnits], [...CONTACT_OFFSET.horse]);
  assert.equal(c.horseMesh.material.opacityNode, c.mesh.material.opacityNode);
  c.begin();
  c.add(1, 1, 0, CONTACT.horse, flat, eye);
  c.add(2, 1, 0, CONTACT.cow, flat, eye);
  c.add(3, 1, 0, CONTACT.person, flat, eye);
  c.add(4, 1, 0, CONTACT.horse, flat, eye);
  c.end();
  assert.equal(c.mesh.count, 2);
  assert.equal(c.horseMesh.count, 2);
  assert.equal(c.count, 4);
  assert.ok(c.mesh.visible && c.horseMesh.visible);
  c.begin(); c.add(2, 1, 0, CONTACT.cow, flat, eye); c.end();
  assert.equal(c.horseMesh.visible, false);
  c.dispose();
  // Without horses: one mesh, as before.
  const one = createContactShadows(4);
  assert.equal(one.horseMesh, null);
  one.begin(); one.add(1, 1, 0, CONTACT.horse, flat, eye); one.end();
  assert.equal(one.mesh.count, 1);
});
