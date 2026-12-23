import test from 'node:test';
import assert from 'node:assert/strict';
import { birchModel, winterBirchModel, birchShape, villageTrees, MODEL_H } from '../src/forestStands.js';
import { KIND } from '../src/forestPlace.js';

const tris = g => g.attributes.position.count / 3;

test('winter stand birch: a stand of them (a third young) at most 10 % more triangles than the old birch', () => {
  const old = [0, 1, 2].map(i => tris(birchModel(8100 + i * 37))).reduce((a, b) => a + b) / 3;
  const adult = [0, 1, 2].map(i => tris(winterBirchModel(8100 + i * 37))).reduce((a, b) => a + b) / 3;
  const young = [0, 1].map(i => tris(winterBirchModel(8300 + i * 53, { young: true }))).reduce((a, b) => a + b) / 2;
  assert.ok((2 * adult + young) / 3 <= old * 1.1, `old ${old}, adult ${adult}, young ${young}`);
});

test('winter stand birch: nothing sticks out above the tree, the trunk runs to the top', () => {
  for (const young of [false, true]) {
    const p = winterBirchModel(8100, { young }).attributes.position;
    let top = 0;
    for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
    assert.ok(top <= MODEL_H.birch * 1.06 && top >= MODEL_H.birch * .95, `top ${top}`);
  }
});

test('winter stand birch: every third young and heights .75..1.1 by a hash of the place, the same on every call', () => {
  let young = 0, n = 0;
  for (let x = 0; x < 300; x += 7.3) for (let z = 0; z < 300; z += 6.1) {
    const t = birchShape({ x, z, h: 12 });
    n++; if (t.young) young++;
    const k = t.h / 12 / (t.young ? .8 : 1);
    assert.ok(k >= .75 - 1e-9 && k <= 1.1 + 1e-9, `factor ${k}`);
    assert.equal(birchShape(t).h, t.h);
    assert.equal(birchShape({ x, z, h: 12 }).h, t.h);
  }
  assert.ok(Math.abs(young / n - 1 / 3) < .05, `young share ${young / n}`);
});

test('village birches: near chunks and far impostors share one shaped copy (no height jump at the handoff)', () => {
  const extra = [{ x: 3, z: 9, h: 12, kind: KIND.birch }, { x: 40, z: -7, h: 10, kind: KIND.birch }, { x: 1, z: 1, h: 15, kind: KIND.pine }];
  const winter = villageTrees(extra, false);
  for (let i = 0; i < extra.length; i++) {
    const want = extra[i].kind === KIND.birch ? birchShape({ ...extra[i] }).h : extra[i].h;
    assert.equal(winter[i].h, want);
    if (extra[i].kind === KIND.birch) assert.equal(birchShape(winter[i]).h, want, "shaped once");
    assert.ok(winter[i].extra && !winter[i].edge);
  }
  assert.deepEqual(villageTrees(extra, true).map(t => t.h), extra.map(t => t.h));
  assert.equal(extra[0].h, 12);
});
