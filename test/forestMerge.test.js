// forestStands.js mergeJob: a level's merge part, stepped over frames, builds its mesh once.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeJob } from '../src/forestStands.js';

test('a finished merge part is not built again when stepped later', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
  const t = { kind: 0, seed: .3, x: 1, y: 2, z: 3, h: 15, lean: .5, angle: 0 };
  const job = mergeJob([{ geo, t, model: 'pine' }, { geo, t: { ...t, x: 5 }, model: 'pine' }], new THREE.MeshBasicMaterial(), true);
  // A deadline in the past: one tree a step.
  assert.equal(job.step(-Infinity), false);
  assert.equal(job.step(-Infinity), true);
  const mesh = job.mesh;
  assert.ok(mesh && mesh.geometry.attributes.position.count === 2 * geo.attributes.position.count);
  // Stepped again while another part of the level still works: the same mesh, nothing rebuilt.
  assert.equal(job.step(Infinity), true);
  assert.equal(job.step(-Infinity), true);
  assert.equal(job.mesh, mesh);
});
