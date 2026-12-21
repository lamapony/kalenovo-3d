import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createLife } from '../src/life/index.js';
import { dogPlays, parseParams } from '../src/params.js';

const meta = { halfSizeM: 1000, defaultSpawn: { x: 0, z: 0 } };
const flat = () => 0;

test('createLife with the dog is node-safe and keeps the walker otherwise', () => {
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, ground: flat });
  // The dog and the contact shadows (one mesh).
  assert.equal(life.group.children.length, 2);
  assert.deepEqual(life.stats(), { enabled: true, meshes: 2, actors: 1 });
  assert.equal(typeof life.createControls, 'function');
  const mesh = life.group.children[0];
  assert.ok(mesh.isInstancedMesh && mesh.castShadow && mesh.receiveShadow && mesh.count === 1 && mesh.visible);
  const camera = new THREE.PerspectiveCamera();
  const controls = life.createControls(camera, null, {});
  controls.update(1 / 60); life.update(1 / 60, camera);
  assert.equal(createLife({ params: { life: 1, player: 'walker' } }).createControls, null);
  assert.equal(createLife({ params: { life: 0, player: 'dog' } }).createControls, null);
});

test('the plain link plays the dog; ?player=walker, ?life=0 and ?view= presets build no player dog', () => {
  const plain = parseParams('');
  const life = createLife({ params: plain, meta, ground: flat, loadDogModel: () => null });
  assert.ok(dogPlays(plain) && typeof life.createControls === 'function' && life.player);
  assert.ok(life.group.children.some(m => m.name === 'life dogs'));
  assert.ok(Math.hypot(life.player.state.x - meta.defaultSpawn.x, life.player.state.z - meta.defaultSpawn.z) < .01);
  for (const q of ['?player=walker', '?life=0', '?view=street', '?view=bird', '?cam=10,20,90']) {
    const params = parseParams(q);
    const other = createLife({ params, meta, ground: flat, loadDogModel: () => null });
    assert.equal(dogPlays(params), false, q);
    assert.equal(other.createControls, null, q);
    assert.equal(other.player, null, q);
    assert.ok(!other.group.children.some(m => m.name === 'life dogs'), q);
  }
  // An explicit ?player=dog at a ?cam= point plays the dog there (main.js passes inspect).
  assert.equal(typeof createLife({ params: parseParams('?cam=10,20,90&player=dog'), meta, ground: flat, loadDogModel: () => null }).createControls, 'function');
});
