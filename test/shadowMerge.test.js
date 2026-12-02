import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeParts, shadowMergeKey } from '../src/village/shadowMerge.js';

test('mergeParts concatenates attributes, offsets indices and returns draw ranges', () => {
  const a = { attributes: { position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uv: new Float32Array([0, 0, 1, 0, 0, 1]) }, index: new Uint32Array([0, 1, 2]) };
  const b = { attributes: { position: new Float32Array([5, 5, 5, 6, 5, 5, 5, 6, 5, 6, 6, 5]), uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]) }, index: new Uint32Array([0, 1, 2, 1, 3, 2]) };
  const m = mergeParts([a, b], { position: 3, uv: 2 });
  assert.deepEqual([...m.attributes.position], [...a.attributes.position, ...b.attributes.position]);
  assert.deepEqual([...m.attributes.uv], [...a.attributes.uv, ...b.attributes.uv]);
  assert.deepEqual([...m.index], [0, 1, 2, 3, 4, 5, 4, 6, 5]);
  assert.deepEqual(m.ranges, [{ start: 0, count: 3 }, { start: 3, count: 6 }]);
  assert.ok(m.index instanceof Uint32Array);
});

test('shadowMergeKey groups plain opaque materials by side and keeps special casters apart', () => {
  const plain = { side: 0, alphaTest: 0, transparent: false, shadowSide: null };
  assert.equal(shadowMergeKey(plain), 'side0');
  assert.equal(shadowMergeKey({ ...plain, side: 2 }), 'side2');
  assert.equal(shadowMergeKey({ ...plain, alphaTest: .5 }), null);
  assert.equal(shadowMergeKey({ ...plain, transparent: true }), null);
  assert.equal(shadowMergeKey({ ...plain, shadowSide: 1 }), null);
  assert.equal(shadowMergeKey({ ...plain, positionNode: { isNode: true } }), null);
  assert.equal(shadowMergeKey({ ...plain, maskNode: { isNode: true } }), null);
});
