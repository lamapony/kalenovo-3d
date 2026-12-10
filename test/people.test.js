import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonGeometry, PART, SLOT, VERTEX_STRIDE, PERSON_HEIGHT, JOINTS } from '../src/life/people/model.js';
import { createPeopleInstanceArray, writePeopleInstance, personInstance, PEOPLE_INSTANCE_STRIDE, PEOPLE_INSTANCE_OFFSETS } from '../src/life/people/instances.js';

test('person geometry: 300..380 triangles, every part, feet on the ground, 1.7..1.8 m with headwear, finite', () => {
  const g = buildPersonGeometry();
  assert.ok(g.triangles >= 300 && g.triangles <= 380, `${g.triangles} triangles`);
  assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
  assert.deepEqual(new Set(g.part), new Set(Object.values(PART)));
  assert.ok(g.interleaved.every(Number.isFinite));
  let y0 = Infinity, y1 = -Infinity, head = -Infinity;
  for (let i = 0; i < g.vertices; i++) {
    const y = g.position[i * 3 + 1];
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    if (g.part[i] === PART.head) head = Math.max(head, y);
  }
  assert.ok(Math.abs(y0) < 1e-6);
  assert.ok(Math.abs(head - PERSON_HEIGHT) < .02 && y1 < 1.82);
  // Paint slots: coat on the torso, trousers on the legs, headwear paint on the headwear parts.
  const slots = part => new Set([...g.slot].filter((_, i) => g.part[i] === part));
  assert.deepEqual(slots(PART.torso), new Set([SLOT.coat]));
  assert.deepEqual(slots(PART.thighL), new Set([SLOT.legs]));
  for (const p of [PART.scarf, PART.cap, PART.hat]) assert.deepEqual(slots(p), new Set([SLOT.hat]));
  assert.ok(slots(PART.head).has(SLOT.fixed) && !slots(PART.head).has(SLOT.coat));
  // Left parts on +x, right on -x (the rig mirrors the joints by the sign of x).
  for (let i = 0; i < g.vertices; i++) {
    if ([PART.armL, PART.thighL, PART.shinL].includes(g.part[i])) assert.ok(g.position[i * 3] > 0);
    if ([PART.armR, PART.thighR, PART.shinR].includes(g.part[i])) assert.ok(g.position[i * 3] < 0);
  }
  assert.ok(JOINTS.hipJoint[0] > 0 && JOINTS.knee[1] < JOINTS.hip[1]);
});

test('people instances: seven vec4 in one buffer, defaults, range check, actor -> instance', () => {
  assert.equal(PEOPLE_INSTANCE_STRIDE, 28);
  assert.equal(Object.keys(PEOPLE_INSTANCE_OFFSETS).length, 7);
  const arr = createPeopleInstanceArray(2);
  writePeopleInstance(arr, 1, { x: 1, y: 2, z: 3, yaw: .5, phase: NaN, look: .4, wave: 1 });
  assert.deepEqual([...arr.slice(28, 36)], [1, 2, 3, .5, 0, 0, 0, 1]);
  assert.equal(arr[28 + PEOPLE_INSTANCE_OFFSETS.pplBody + 2], 1); // head scale default
  assert.deepEqual([...arr.slice(28 + PEOPLE_INSTANCE_OFFSETS.pplReact, 28 + PEOPLE_INSTANCE_OFFSETS.pplReact + 4)].map(v => +v.toFixed(5)), [.4, 1, 0, 0]);
  assert.throws(() => writePeopleInstance(arr, 2, {}), RangeError);
  const a = { kind: 'tipsy', state: 'chat', phase: .3, amount: .5, run: 0, scale: 1, look: { coat: [.1, .2, .3], legs: [0, 0, 0], hat: [.4, .4, .4], variant: 2, skirt: 0, lean: .05, seed: .7, head: 1 } };
  const s = personInstance(a, { x: 5, y: 1, z: 6, heading: 2 });
  assert.equal(s.variant, 2); assert.equal(s.talk, 1); assert.ok(s.sway > 0);
  writePeopleInstance(arr, 0, s);
  assert.equal(arr[PEOPLE_INSTANCE_OFFSETS.pplCoat + 1], Math.fround(.2));
});
