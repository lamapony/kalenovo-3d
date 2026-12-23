import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { glbToDogGeometry, TRIANGLE_RANGE } from '../src/life/dog/glb.js';
import { validateDog } from '../src/life/dog/params.js';
import { PART, buildDogGeometry } from '../src/life/dog/model.js';
import { quadrupedRig } from '../src/life/rig.js';
import { INSTANCE_OFFSETS, INSTANCE_STRIDE } from '../src/life/dog/instances.js';
import { createDogMesh, shellLayers, shellsAt, SHELL } from '../src/life/dog/mesh.js';
import { sunLitOnly } from '../src/snow/decal.js';
import { buildLockNoise, LOCK_NOISE_SIZE } from '../src/life/dog/lockNoise.js';
import {
  BARE_LUMA, FUR_LENGTH, FUR_OFFSETS, FUR_SCALE, FUR_SHELLS, FUR_STRIDE, PAW, buildFurAttributes, shellHeights, shellOffset,
} from '../src/life/dog/fur.js';

const doc = JSON.parse(fs.readFileSync(new URL('../data/player-dog.json', import.meta.url), 'utf8'));
const { dog } = validateDog(doc);
const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
const glb = glbToDogGeometry(fs.readFileSync(new URL('../public/models/player-dog.glb', import.meta.url)), dog);
const procedural = buildDogGeometry(dog, rig);
const luma = (g, i) => .2126 * g.color[i * 3] + .7152 * g.color[i * 3 + 1] + .0722 * g.color[i * 3 + 2];
const len = (f, i) => f[i * FUR_STRIDE + 3];
const k = dog.heightM / .6;

test('fur layout: three vec4 per vertex; the shell triangle budget holds for the shipped dog model', () => {
  assert.equal(FUR_STRIDE, 16);
  assert.deepEqual(FUR_OFFSETS, { furDir: 0, furComb: 4, furTone: 8, furCard: 12 });
  assert.ok(glb.triangles <= TRIANGLE_RANGE[1]);
  // The shells are transparent: the scene pass draws them once, the GTAO pre-pass (opaque) never.
  assert.ok(FUR_SHELLS.high * glb.triangles <= 60000, 'high: at most +60k triangles');
  // 6 x 2,022 = 12,132: 1 % over the +12k asked for the phone (the glb has no part to leave out).
  assert.ok(FUR_SHELLS.low * glb.triangles <= 12200, 'low: about +12k triangles');
  assert.ok(FUR_SHELLS.high >= 18 && FUR_SHELLS.low === 6);
  assert.deepEqual(shellHeights(4), [.25, .5, .75, 1]);
  for (const g of [glb, procedural]) assert.equal(buildFurAttributes(g, dog).array.length, g.vertices * FUR_STRIDE);
});

for (const [name, g] of [['glb', glb], ['procedural', procedural]]) {
  test(`fur data (${name}): no hair on the nose, eyes and paws; long ruff, back and tail, short face, ears, legs`, () => {
    const { array: f, maxLength } = buildFurAttributes(g, dog);
    const byPart = {};
    for (let i = 0; i < g.vertices; i++) {
      const l = len(f, i);
      assert.ok(Number.isFinite(l) && l >= 0);
      if (luma(g, i) < BARE_LUMA) assert.equal(l, 0, 'nose and eyes are bare');
      const lower = [PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl].includes(g.part[i]);
      if (lower && g.position[i * 3 + 1] < PAW.bottom * k) assert.equal(l, 0, 'paws are bare');
      (byPart[g.part[i]] ??= []).push(l);
    }
    const max = id => Math.max(...byPart[id]);
    assert.ok(maxLength <= FUR_LENGTH.tail * k + 1e-9);
    assert.ok(max(PART.body) >= FUR_LENGTH.ruff * k * .9, 'ruff');
    assert.ok(max(PART.tail) >= FUR_LENGTH.tail * k * .99, 'tail');
    for (const id of [PART.earL, PART.earR, PART.jaw]) assert.ok(max(id) <= .005 * k, 'ears and jaw short');
    for (const id of [PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl]) assert.ok(max(id) <= FUR_LENGTH.lowerLeg * k + 1e-9, 'lower legs short');
    assert.ok(max(PART.head) < max(PART.body) / 1.5, 'face shorter than the ruff');
  });

  test(`fur data (${name}): shells do not tear (same offset at shared places), comb lies in the surface`, () => {
    const { array: f } = buildFurAttributes(g, dog);
    const seen = new Map();
    for (let i = 0; i < g.vertices; i++) {
      const o = i * FUR_STRIDE, n = [f[o], f[o + 1], f[o + 2]], c = [f[o + 4], f[o + 5], f[o + 6]];
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-4, 'unit shell direction');
      assert.ok(Math.abs(Math.hypot(...c) - 1) < 1e-4, 'unit comb');
      assert.ok(Math.abs(n[0] * c[0] + n[1] * c[1] + n[2] * c[2]) < 1e-4, 'comb in the surface plane');
      assert.ok(f[o + 7] >= 0 && f[o + 7] <= 1, 'bend 0..1');
      const key = `${g.part[i]}|${[0, 1, 2].map(c => Math.round(g.position[i * 3 + c] * 2e3)).join(',')}`;
      const off = shellOffset(f, i, 1);
      if (seen.has(key)) assert.ok(off.every((v, c) => Math.abs(v - seen.get(key)[c]) < 1e-6), 'shared place, same shell offset');
      else seen.set(key, off);
    }
  });

  test(`fur data (${name}): zone tone stays the colour inside a zone and between the zone colours at an edge`, () => {
    const { array: f } = buildFurAttributes(g, dog);
    const range = {};
    for (let i = 0; i < g.vertices; i++) {
      const r = range[g.part[i]] ??= [[1, 1, 1], [0, 0, 0]];
      for (let c = 0; c < 3; c++) { r[0][c] = Math.min(r[0][c], g.color[i * 3 + c]); r[1][c] = Math.max(r[1][c], g.color[i * 3 + c]); }
    }
    let edge = 0;
    for (let i = 0; i < g.vertices; i++) {
      const o = i * FUR_STRIDE + 8, t = [f[o], f[o + 1], f[o + 2]], own = [0, 1, 2].map(c => g.color[i * 3 + c]), r = range[g.part[i]];
      for (let c = 0; c < 3; c++) assert.ok(t[c] >= r[0][c] - 1e-6 && t[c] <= r[1][c] + 1e-6, 'tone within the part colours');
      if (len(f, i) === 0) assert.deepEqual(t.map(v => +v.toFixed(5)), own.map(v => +v.toFixed(5)), 'bare places keep their colour');
      if (Math.max(...t.map((v, c) => Math.abs(v - own[c]))) > .02) edge++;
    }
    assert.ok(edge > 0, 'some zone edges are blended');
    assert.ok(edge < g.vertices / 2, 'most of the coat keeps its own colour');
  });
}

test('fur scale: low quality hair is shorter by FUR_SCALE.low', () => {
  const a = buildFurAttributes(glb, dog).array, b = buildFurAttributes(glb, dog, { scale: FUR_SCALE.low }).array;
  for (let i = 0; i < glb.vertices; i += 37) assert.ok(Math.abs(len(b, i) - len(a, i) * FUR_SCALE.low) < 1e-7);
});

test('createDogMesh coat: one shell mesh child, no shadow casting, the player instance per shell with its height', () => {
  const dogs = createDogMesh(dog, rig, { furShells: 5 });
  const shells = dogs.shells;
  assert.ok(shells?.isInstancedMesh);
  assert.equal(shells.parent, dogs.mesh);
  assert.equal(shells.castShadow, false);
  assert.equal(shells.receiveShadow, true);
  assert.equal(shells.boundingSphere, dogs.mesh.boundingSphere, 'culled with the dog');
  assert.equal(shells.geometry.getAttribute('position').data, dogs.mesh.geometry.getAttribute('position').data, 'one vertex buffer');
  assert.ok(shells.geometry.getAttribute('furDir') && dogs.mesh.geometry.getAttribute('furTone'));
  const state = { x: 3, y: 1, z: -2, yaw: .5, phase: .3, amount: 1, tuck: .4, squash: .2, seed: .7 };
  dogs.update([state]);
  assert.equal(shells.count, 5);
  assert.equal(shells.visible, true);
  const arr = shells.geometry.getAttribute('lifePose').data.array, base = dogs.mesh.geometry.getAttribute('lifePose').data.array;
  for (let s = 0; s < 5; s++) {
    for (let j = 0; j < INSTANCE_STRIDE; j++) {
      if (j === INSTANCE_OFFSETS.lifePose + 2) assert.ok(Math.abs(arr[s * INSTANCE_STRIDE + j] - (s + 1) / 5) < 1e-6, 'shell height in pose2');
      else if (j === INSTANCE_OFFSETS.lifePose + 3) assert.equal(arr[s * INSTANCE_STRIDE + j], 1, 'whole shells: weight 1 in pose3');
      else assert.equal(arr[s * INSTANCE_STRIDE + j], base[j], 'same pose as the player');
    }
  }
  dogs.update([{ ...state, scale: 0 }]);
  assert.equal(shells.count, 0, 'hidden player, no coat');
  dogs.setPending(true); dogs.update([state]);
  assert.equal(shells.visible, false, 'no coat while the model is pending');
  dogs.setPending(false);
  // A new model keeps the shell instance buffer and shares the new vertex buffer.
  const instances = shells.geometry.getAttribute('lifePose').data;
  dogs.setModel(glb);
  assert.equal(shells.geometry.getAttribute('lifePose').data, instances);
  assert.equal(shells.geometry.getAttribute('position').data, dogs.mesh.geometry.getAttribute('position').data);
  assert.equal(shells.geometry.getAttribute('furDir').count, glb.vertices);
  dogs.update([state]);
  assert.equal(shells.count, 5);
  dogs.dispose();
  assert.equal(shells.parent, null);
});

test('createDogMesh without fur: no shells, no fur attributes (village look unchanged)', () => {
  const dogs = createDogMesh(dog, rig);
  assert.equal(dogs.shells, null);
  assert.equal(dogs.mesh.geometry.getAttribute('furDir'), undefined);
  assert.equal(dogs.mesh.children.length, 0);
  assert.ok(dogs.mesh.material instanceof THREE.MeshStandardNodeMaterial);
  dogs.dispose();
});

test('player coat: lock shading on the dog mesh and blended coat shells over it (both qualities)', () => {
  const dogs = createDogMesh(dog, rig, { coat: true, furShells: FUR_SHELLS.low });
  assert.ok(dogs.shells?.isInstancedMesh);
  assert.equal(dogs.mesh.children.length, 1);
  const sm = dogs.shells.material;
  assert.ok(sm.transparent && !sm.depthWrite, 'blended, no depth write: the GTAO pre-pass skips them');
  assert.equal(dogs.shells.castShadow, false);
  assert.ok(readsLockNoise(sm.opacityNode), 'coverage reads the strand noise');
  assert.ok(dogs.mesh.geometry.getAttribute('furTone') && dogs.mesh.geometry.getAttribute('furComb'));
  // The coat shading reaches the material: colour and snow fill read the lock noise and the zone tone.
  const { colorNode, emissiveNode } = dogs.mesh.material;
  assert.ok(readsLockNoise(colorNode), 'colour reads the lock noise');
  assert.ok(readsLockNoise(emissiveNode), 'snow fill reads the lock noise');
  assert.ok(readsAttribute(colorNode, 'furTone'), 'colour reads the zone tone');
  dogs.dispose();
  // Without the coat: the smooth village look, no noise.
  const plain = createDogMesh(dog, rig);
  assert.ok(!readsLockNoise(plain.mesh.material.colorNode));
  plain.dispose();
});

function someNode(node, test, seen = new Set()) {
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (test(node)) return true;
  for (const child of node.getChildren?.() ?? []) if (someNode(child, test, seen)) return true;
  return false;
}
const readsLockNoise = node => someNode(node, n => n.value?.isData3DTexture === true);
const readsAttribute = (node, name) => someNode(node, n => n._attributeName === name);

test('lock noise: even spread per channel, smooth (locks span several voxels), tiles, independent channels', () => {
  const n = LOCK_NOISE_SIZE, a = buildLockNoise(n), count = n * n * n;
  assert.equal(a.length, count * 4);
  assert.deepEqual(buildLockNoise(n), a, 'deterministic');
  const at = (x, y, z, c) => a[(((x + n) % n) + ((y + n) % n) * n + ((z + n) % n) * n * n) * 4 + c];
  for (let c = 0; c < 4; c++) {
    const hist = new Array(4).fill(0);
    let step = 0, wrap = 0;
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      hist[at(x, y, z, c) >> 6]++;
      step += Math.abs(at(x + 1, y, z, c) - at(x, y, z, c));
      if (x === n - 1) wrap += Math.abs(at(0, y, z, c) - at(x, y, z, c));
    }
    for (const h of hist) assert.ok(Math.abs(h / count - .25) < .01, 'even quarters');
    // Neighbours differ by a small part of the range (white noise would differ by about 85).
    assert.ok(step / count < 30, `smooth: mean neighbour step ${(step / count).toFixed(1)}`);
    assert.ok(wrap / (n * n) < 35, 'the last voxel meets the first: it tiles');
  }
  let same = 0;
  for (let i = 0; i < count; i++) if (Math.abs(a[i * 4] - a[i * 4 + 1]) < 8) same++;
  assert.ok(same / count < .15, 'r and g are independent');
});

test('coat shells thin out with distance: all near, evenly to 8 from 6 to 14 m, none from 16 m, no jump', () => {
  assert.equal(shellsAt(0, 18), 18);
  assert.equal(shellsAt(6, 18), 18);
  assert.equal(shellsAt(14, 18), SHELL.far);
  assert.equal(shellsAt(16, 18), 0);
  assert.equal(shellsAt(3, 6), 6, 'the phone keeps its 6 near');
  assert.equal(shellsAt(14, 6), 6, 'never more than furShells');
  let last = 18;
  for (let d = 0; d < 16; d += .05) {
    const n = shellsAt(d, 18);
    assert.ok(n <= last && last - n <= 1, 'one shell at a time');
    last = n;
  }
  // The coat fades out over 14..16 m before the last shells go.
  const dogs = createDogMesh(dog, rig, { coat: true, furShells: 18 });
  const state = { x: 0, y: 0, z: 0, yaw: 0, phase: 0, amount: 1, tuck: 0, squash: 0, seed: .5 };
  dogs.update([state], { x: 0, y: 1, z: 2.5 });
  assert.equal(dogs.shells.count, 18);
  dogs.update([state], { x: 0, y: 1, z: 10 });
  assert.ok(dogs.shells.count < 18 && dogs.shells.count > 8);
  dogs.update([state], { x: 0, y: 0, z: 20 });
  assert.equal(dogs.shells.count, 0);
  assert.equal(dogs.shells.visible, false);
  dogs.update([state]);
  assert.equal(dogs.shells.count, 18, 'no eye: all shells');
  // Against the light: the glow reads the sun's direction and the sun shadow (none in the shade).
  assert.ok(someNode(dogs.shells.material.emissiveNode, n => n.isUniformNode && n.value?.isVector3), 'emissive reads the sun direction');
  // Without a shadow node (low quality) the glow is off, not a fixed share that glows in the shade.
  assert.ok(someNode(dogs.shells.material.emissiveNode, n => n.shaderNode && n.shaderNode === sunLitOnly().shaderNode), 'glow: sun shadow or none');
  dogs.dispose();
});

test('coat shells: heights and weights move continuously with the eye distance (no jump between layers)', () => {
  const dogs = createDogMesh(dog, rig, { coat: true, furShells: 18 });
  const state = { x: 0, y: 0, z: 0, yaw: 0, phase: 0, amount: 1, tuck: 0, squash: 0, seed: .5 };
  const buf = dogs.shells.geometry.getAttribute('lifePose').data.array, base = INSTANCE_OFFSETS.lifePose;
  const read = () => {
    const out = [];
    for (let s = 0; s < dogs.shells.count; s++) out.push([buf[s * INSTANCE_STRIDE + base + 2], buf[s * INSTANCE_STRIDE + base + 3]]);
    return out;
  };
  let last = null, worst = 0;
  for (let d = 4; d < 15.9; d += .01) {
    dogs.update([state], { x: 0, y: 0, z: d });
    const now = read(), c = shellLayers(d, 18);
    assert.ok(now.every(([h, w], s) => h > 0 && h <= 1 && w > 0 && w <= 1 && (s === 0 || h >= now[s - 1][0])), 'heights rise inner to outer, up to the tip');
    assert.ok(Math.abs(now.reduce((a, [, w]) => a + w, 0) - c) < 1e-5, 'weights add up to the layers');
    if (last) {
      for (let s = 0; s < Math.max(now.length, last.length); s++) {
        const [h0, w0] = last[s] ?? [1, 0], [h1, w1] = now[s] ?? [1, 0];
        worst = Math.max(worst, Math.abs(h1 - h0), Math.abs(w1 - w0));
      }
    }
    last = now;
  }
  // 1 cm of distance moves no shell by more than 2 % of the hair length or of its weight (the layers
  // change by 1.25 a metre; whole shells used to come and go at once, a weight step of 1).
  assert.ok(worst < .02, `largest step ${worst.toFixed(4)}`);
  dogs.dispose();
});
