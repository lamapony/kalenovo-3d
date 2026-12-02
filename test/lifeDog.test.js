import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createLife } from '../src/life/index.js';

const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } };
const flat = () => 0;

test('createLife with the dog is node-safe and keeps the walker otherwise', () => {
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, ground: flat });
  assert.equal(life.group.children.length, 1);
  assert.deepEqual(life.stats(), { enabled: true, meshes: 1, actors: 1 });
  assert.equal(typeof life.createControls, 'function');
  const mesh = life.group.children[0];
  assert.ok(mesh.isInstancedMesh && mesh.castShadow && mesh.receiveShadow && mesh.count === 1 && mesh.visible);
  const camera = new THREE.PerspectiveCamera();
  const controls = life.createControls(camera, null, {});
  controls.update(1 / 60); life.update(1 / 60, camera);
  assert.equal(createLife({ params: { life: 1, player: 'walker' } }).createControls, null);
  assert.equal(createLife({ params: { life: 0, player: 'dog' } }).createControls, null);
});
