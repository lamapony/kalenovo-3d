import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { glbToDogGeometry } from '../src/life/dog/glb.js';
import { validateDog } from '../src/life/dog/params.js';
import { PART, VERTEX_STRIDE, VERTEX_OFFSETS } from '../src/life/dog/model.js';
import { quadrupedRig } from '../src/life/rig.js';
import { createDogMesh } from '../src/life/dog/mesh.js';
import { randomGenerator } from '../src/geo.js';
import { CARD, CARD_HAIRS, CARD_LOCKS, CARD_U0, FUR_STRIDE, buildFurAttributes, buildHairCards, hairCardStrokes } from '../src/life/dog/fur.js';

const doc = JSON.parse(fs.readFileSync(new URL('../data/player-dog.json', import.meta.url), 'utf8'));
const { dog } = validateDog(doc);
const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
const glb = glbToDogGeometry(fs.readFileSync(new URL('../public/models/player-dog.glb', import.meta.url)), dog);
const fur = buildFurAttributes(glb, dog).array;
const k = dog.heightM / .6;

test('hair cards: seeded, budget, two sides of two triangles, every vertex flagged as a card', () => {
  const a = buildHairCards(glb, fur, dog, { count: CARD.count.high }), b = buildHairCards(glb, fur, dog, { count: CARD.count.high });
  assert.deepEqual(a.interleaved, b.interleaved, 'same cards on every load');
  assert.equal(a.cards, CARD.count.high);
  assert.equal(a.vertices, CARD.count.high * 6);
  // Measured at the start view (the card draw range on and off in one frame): desktop high draws
  // the dog's triangles 5 times (scene, GTAO pre-pass, shadow cascades), phone low 2 times.
  assert.ok(CARD.count.high * 2 * 7 <= 9000, 'desktop: at most +9,000 triangles, with room for a cascade more');
  assert.ok(CARD.count.low * 2 * 2.1 <= 3000, 'phone: at most +3,000 triangles');
  for (let v = 0; v < a.vertices; v++) {
    assert.equal(a.fur[v * FUR_STRIDE + 14], 1);
    assert.ok(a.fur[v * FUR_STRIDE + 3] > 0, 'haired, so the coat shading applies');
  }
  for (let v = 0; v < glb.vertices; v++) assert.equal(fur[v * FUR_STRIDE + 14], 0, 'skin is no card');
});

test('hair cards: on ruff, back, breeches, elbows and a tail brush; none on face, ears, lower legs and paws', () => {
  const c = buildHairCards(glb, fur, dog, { count: CARD.count.high });
  const count = {}, len = {};
  const skin = new Map();
  for (let i = 0; i < glb.vertices; i++) {
    const o = i * VERTEX_STRIDE;
    skin.set(`${glb.interleaved[o + VERTEX_OFFSETS.part[0]]}|${[...glb.interleaved.slice(o + VERTEX_OFFSETS.pivot[0], o + VERTEX_OFFSETS.pivot[0] + 6)].join(',')}`, true);
  }
  for (let card = 0; card < c.cards; card++) {
    const o = card * 6 * VERTEX_STRIDE, part = c.interleaved[o + VERTEX_OFFSETS.part[0]];
    count[part] = (count[part] ?? 0) + 1;
    // Joints of a skin vertex of the same part: the rig moves the card with the body.
    const key = `${part}|${[...c.interleaved.slice(o + VERTEX_OFFSETS.pivot[0], o + VERTEX_OFFSETS.pivot[0] + 6)].join(',')}`;
    assert.ok(skin.has(key), 'card joints from the skin');
    // Root (middle of corners 0 and 1) to tip (corners 2 and 3, vertices 2 and 5): length.
    const p = i => [0, 1, 2].map(ch => c.interleaved[(card * 6 + i) * VERTEX_STRIDE + ch]);
    const mid = (a, b) => a.map((v, j) => (v + b[j]) / 2);
    const r = mid(p(0), p(1)), t = mid(p(2), p(5)), l = Math.hypot(t[0] - r[0], t[1] - r[1], t[2] - r[2]);
    (len[part] ??= []).push(l);
  }
  assert.ok((count[PART.head] ?? 0) <= CARD.count.high * .03, 'head: at most a few on the neck');
  for (const id of [PART.jaw, PART.earL, PART.earR, PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl]) assert.ok(!count[id], `no cards on part ${id}`);
  assert.ok(count[PART.tail] >= CARD.count.high * .3, 'the tail gets the most: a brush');
  assert.ok(count[PART.body] >= CARD.count.high * .3, 'ruff, back, belly line');
  assert.ok((count[PART.legHLu] ?? 0) + (count[PART.legHRu] ?? 0) >= 15, 'breeches');
  assert.ok((count[PART.legFLu] ?? 0) + (count[PART.legFRu] ?? 0) >= 3, 'elbows');
  const max = id => Math.max(...len[id]), min = id => Math.min(...len[id]);
  assert.ok(max(PART.tail) <= CARD.tail[1] * k + 1e-6 && min(PART.tail) >= CARD.tail[0] * k - 1e-6, 'tail 4.5..6.5 cm');
  assert.ok(max(PART.body) <= CARD.ruff[1] * k + 1e-6, `ruff at most 4 cm: ${max(PART.body)} k ${k}`);
  assert.ok(min(PART.body) >= CARD.back[0] * k - 1e-6, 'back at least 1 cm');
  const breeches = [...(len[PART.legHLu] ?? []), ...(len[PART.legHRu] ?? [])];
  assert.ok(Math.max(...breeches) >= CARD.breeches[0] * k * .95, 'breeches 4..5 cm');
});

test('hair card picture: single hairs in their own columns, roots at the bottom, pointed, ragged tips, a rank each', () => {
  const S = 256, { strokes, groups } = hairCardStrokes(S, randomGenerator(4242));
  const col = S * (1 - CARD_U0) / CARD_LOCKS;
  assert.ok(groups.length >= CARD_LOCKS * CARD_HAIRS[0] && groups.length <= CARD_LOCKS * CARD_HAIRS[1]);
  const tops = [];
  for (const g of groups) {
    const mine = strokes.filter(s => s.group === g.id);
    const lock = Math.floor((mine[0].x0 - S * CARD_U0) / col);
    for (const s of mine) for (const x of [s.x0, s.x1]) {
      assert.ok(x >= S * CARD_U0 + col * lock && x <= S * CARD_U0 + col * (lock + 1), 'stays in its lock');
    }
    assert.ok(mine[0].y0 <= S * .06 + 1e-9, 'root at the bottom');
    assert.ok(mine.at(-1).w <= mine[0].w * .3, 'runs to a point, no blunt end');
    assert.ok(new Set(mine.map(s => s.g)).size === 1 && mine[0].g >= 0 && mine[0].g <= 255, 'one rank a hair');
    tops.push(Math.max(...mine.map(s => s.y1)) / S);
  }
  assert.ok(Math.min(...tops) < .65 && Math.max(...tops) > .95, 'tips end at different heights');
});

test('createDogMesh cards: the same mesh and draw, card vertices after the model, alpha-tested, shadow cut', () => {
  const dogs = createDogMesh(dog, rig, { coat: true, cards: 100 });
  assert.equal(dogs.mesh.children.length, 0, 'no extra mesh');
  assert.equal(dogs.cardTriangles, 200);
  dogs.setModel(glb);
  assert.equal(dogs.mesh.geometry.getAttribute('furCard').count, glb.vertices + 600);
  assert.equal(dogs.mesh.geometry.getAttribute('position').count, glb.vertices + 600);
  assert.equal(dogs.mesh.material.alphaTest, .5);
  assert.equal(dogs.mesh.material.side, THREE.DoubleSide, 'cards seen from both sides');
  assert.equal(dogs.mesh.material.shadowSide, THREE.BackSide, 'the body casts as before');
  assert.ok(dogs.mesh.material.maskShadowNode, 'the shadow pass cuts the hairs');
  assert.equal(dogs.triangles, glb.triangles, 'the model is unchanged');
  dogs.dispose();
  const plain = createDogMesh(dog, rig, { coat: true });
  assert.equal(plain.cardTriangles, 0);
  assert.equal(plain.mesh.material.alphaTest, 0);
  assert.equal(plain.mesh.material.side, THREE.FrontSide);
  plain.dispose();
});
