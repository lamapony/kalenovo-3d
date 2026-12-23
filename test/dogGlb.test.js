import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseGlb, glbToDogGeometry, fetchDogModel, PART_PARENT, TRIANGLE_RANGE } from '../src/life/dog/glb.js';
import { validateDog, DEFAULT_DOG, snowFillFactor, coatAlbedoScale } from '../src/life/dog/params.js';
import { PART, VERTEX_STRIDE, VERTEX_OFFSETS, buildDogGeometry } from '../src/life/dog/model.js';
import { quadrupedRig } from '../src/life/rig.js';
import { createLife } from '../src/life/index.js';
import { INSTANCE_OFFSETS } from '../src/life/dog/instances.js';
import { CARD } from '../src/life/dog/fur.js';
import * as THREE from 'three/webgpu';

const file = new URL('../public/models/player-dog.glb', import.meta.url);
const bytes = fs.readFileSync(file);
const doc = JSON.parse(fs.readFileSync(new URL('../data/player-dog.json', import.meta.url), 'utf8'));
const { dog } = validateDog(doc);
const rig = quadrupedRig({ height: dog.heightM, length: dog.lengthM });
const vec = (a, i) => [...a.slice(i * 3, i * 3 + 3)];
const close = (a, b, eps = 1e-4) => a.every((v, i) => Math.abs(v - b[i]) < eps);

// Repack a (modified) glb: JSON chunk padded with spaces, BIN chunk with zeros.
function packGlb(json, bin) {
  const pad = (b, fill) => { const n = (4 - b.length % 4) % 4; return Buffer.concat([b, Buffer.alloc(n, fill)]); };
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20), b = pad(Buffer.from(bin), 0);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  jh.writeUInt32LE(j.length, 0); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(b.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jh, j, bh, b]);
}
const fresh = () => { const { json, bin } = parseGlb(bytes); return { json: structuredClone(json), bin: Buffer.from(bin) }; };

test('Blender glb: small, every rig part, triangle budget, finite data on y = 0', () => {
  assert.ok(bytes.length < 150 * 1024, `${bytes.length} bytes`);
  const { json } = parseGlb(bytes);
  assert.ok(!json.extensionsUsed?.length, 'no extensions (no draco)');
  assert.equal(json.materials, undefined);
  const g = glbToDogGeometry(bytes, dog);
  const [lo, hi] = TRIANGLE_RANGE;
  assert.ok(g.triangles >= lo && g.triangles <= hi && g.triangles >= 1800 && g.triangles <= 2100, `${g.triangles} triangles`);
  assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    for (const k of [0, 777, g.vertices - 1])
      for (let c = 0; c < size; c++) assert.equal(g.interleaved[k * VERTEX_STRIDE + offset + c], g[name][k * size + c]);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < g.vertices; i++) {
    minY = Math.min(minY, g.position[i * 3 + 1]); maxY = Math.max(maxY, g.position[i * 3 + 1]);
    assert.ok(Math.abs(Math.hypot(...vec(g.normal, i)) - 1) < 1e-5);
  }
  assert.ok(Math.abs(minY) < .005, `minY ${minY}`);
  assert.ok(maxY > dog.heightM * 1.25 && maxY < dog.heightM * 1.6, `maxY ${maxY}`);
});

test('Blender glb: pivots sit on the rig joints, children rotate with their parent', () => {
  const g = glbToDogGeometry(bytes, dog);
  const first = id => g.part.indexOf(id);
  for (const [name, joint, s] of [['legFLu', rig.shoulder, -1], ['legFRu', rig.shoulder, 1], ['legHLu', rig.hip, -1], ['legHRu', rig.hip, 1]]) {
    const i = first(PART[name]);
    assert.ok(close(vec(g.pivot, i), [s * joint.x, joint.y, joint.z]), `${name} ${vec(g.pivot, i)}`);
    assert.deepEqual(vec(g.pivot2, i), vec(g.pivot, i));
  }
  for (const [child, parent] of Object.entries(PART_PARENT)) {
    const i = first(PART[child]), j = first(PART[parent]);
    assert.deepEqual(vec(g.pivot2, i), vec(g.pivot, j), child);
    assert.notDeepEqual(vec(g.pivot, i), vec(g.pivot, j), child);
  }
  // Knees at the rig segment lengths below the upper joints.
  const knee = vec(g.pivot, first(PART.legFLl)), hock = vec(g.pivot, first(PART.legHLl));
  assert.ok(Math.abs(knee[1] - (rig.shoulder.y - rig.frontUpper)) < 1e-4);
  assert.ok(Math.abs(hock[1] - (rig.hip.y - rig.hindUpper)) < 1e-4);
});

test('Blender glb: coat zones keep the laika contrast (dark saddle on top, cream below, white tail tip)', () => {
  const g = glbToDogGeometry(bytes, dog);
  const luma = i => .2126 * g.color[i * 3] + .7152 * g.color[i * 3 + 1] + .0722 * g.color[i * 3 + 2];
  const avg = pick => { let s = 0, n = 0; for (let i = 0; i < g.vertices; i++) if (pick(i)) { s += luma(i); n++; } return s / n; };
  const body = i => g.part[i] === PART.body && Math.abs(g.position[i * 3 + 2]) < .2;
  const top = avg(i => body(i) && g.normal[i * 3 + 1] > .8), belly = avg(i => body(i) && g.normal[i * 3 + 1] < -.8);
  const legs = avg(i => g.part[i] === PART.legFLl), tailTop = avg(i => g.part[i] === PART.tail && g.position[i * 3 + 1] > .74);
  assert.ok(top > .03 && top < .12, `saddle ${top}`);
  assert.ok(belly > top * 3, `belly ${belly} vs saddle ${top}`);
  assert.ok(legs > .3, `legs ${legs}`);
  assert.ok(tailTop > top * 2, `tail plume ${tailTop}`);
});

test('Blender glb: the saddle is a crisp marking, its edge one narrow band on the flank', () => {
  const g = glbToDogGeometry(bytes, dog);
  const lin = hex => [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  const lumaOf = ([r, gg, b]) => .2126 * r + .7152 * gg + .0722 * b;
  const luma = i => lumaOf(vec(g.color, i));
  const dark = lumaOf(lin(dog.colors.saddle)), light = lumaOf(lin(dog.colors.flanks));
  // Right flank of the mid trunk: no corner in the middle of the saddle-to-flank range.
  const side = i => g.part[i] === PART.body && Math.abs(g.position[i * 3 + 2]) < .15 && g.position[i * 3] > .05 && Math.abs(g.normal[i * 3 + 1]) < .6;
  let n = 0, mid = 0;
  for (let i = 0; i < g.vertices; i++) if (side(i)) { n++; const t = (luma(i) - dark) / (light - dark); if (t > .3 && t < .7) mid++; }
  assert.ok(n > 30 && mid === 0, `${mid} of ${n} flank corners are half-tone`);
  // Two-tone triangles (the edge band) are thin and sit about the middle of the flank.
  let band = 0, maxSpan = 0, sumY = 0;
  for (let t = 0; t < g.vertices; t += 3) {
    if (![t, t + 1, t + 2].every(side)) continue;
    const ls = [t, t + 1, t + 2].map(luma), ys = [t, t + 1, t + 2].map(i => g.position[i * 3 + 1]);
    if (Math.min(...ls) > (dark + light) / 2 || Math.max(...ls) < (dark + light) / 2) continue;
    band++; maxSpan = Math.max(maxSpan, Math.max(...ys) - Math.min(...ys)); sumY += ys.reduce((a, b) => a + b) / 3;
  }
  assert.ok(band >= 4, `${band} edge triangles`);
  assert.ok(maxSpan < .045, `edge band ${maxSpan.toFixed(3)} m tall`);
  const edgeY = sumY / band / dog.heightM;
  assert.ok(edgeY > .72 && edgeY < .9, `edge at ${edgeY.toFixed(2)} of the height`);
});

test('Blender glb: leg hinges have no seam (shared outline and normals at knee and hock)', () => {
  const g = glbToDogGeometry(bytes, dog);
  for (const leg of ['FL', 'FR', 'HL', 'HR']) {
    const up = PART[`leg${leg}u`], lo = PART[`leg${leg}l`];
    const pivotY = g.pivot[g.part.indexOf(lo) * 3 + 1];
    const ring = (part, y) => {
      const out = [];
      for (let i = 0; i < g.vertices; i++) if (g.part[i] === part && Math.abs(g.position[i * 3 + 1] - y) < .0015) out.push(i);
      return out;
    };
    const upper = ring(up, pivotY), lower = ring(lo, pivotY - .002);
    assert.ok(upper.length >= 8 && lower.length >= 8, `${leg}: rings ${upper.length}/${lower.length}`);
    for (const i of lower) {
      let best = Infinity, dot = 0;
      for (const j of upper) {
        const d = Math.hypot(g.position[i * 3] - g.position[j * 3], g.position[i * 3 + 2] - g.position[j * 3 + 2]);
        if (d < best) { best = d; dot = vec(g.normal, i).reduce((s, v, k) => s + v * g.normal[j * 3 + k], 0); }
      }
      // The hock point stands out behind the hind hinge on purpose.
      const behind = leg[0] === 'H' && g.position[i * 3 + 2] > g.pivot[g.part.indexOf(lo) * 3 + 2] + .005;
      if (!behind) assert.ok(best < .004, `${leg}: outline step ${best.toFixed(4)} m`);
      assert.ok(dot > .98, `${leg}: normal mismatch ${dot.toFixed(3)}`);
      assert.ok(Math.abs(g.normal[i * 3 + 1]) < .05, `${leg}: hinge normal not horizontal`);
    }
  }
});

test('Blender glb scales with the dog size like the procedural model', () => {
  const small = { ...DEFAULT_DOG, heightM: .45, lengthM: .5, build: 'stocky' };
  const g = glbToDogGeometry(bytes, small), r = quadrupedRig({ height: .45, length: .5 });
  const i = g.part.indexOf(PART.legHRu);
  assert.ok(close(vec(g.pivot, i), [r.hip.x * 1.12, r.hip.y, r.hip.z]), `${vec(g.pivot, i)}`);
  let maxY = 0;
  for (let k = 1; k < g.position.length; k += 3) maxY = Math.max(maxY, g.position[k]);
  assert.ok(maxY < .45 * 1.6 && maxY > .45 * 1.2);
});

test('invalid glb data is rejected: magic, missing part, NaN, triangle budget, size extras', () => {
  assert.throws(() => glbToDogGeometry(new Uint8Array(40), dog), /not a glb/);
  let m = fresh();
  m.json.nodes.find(n => n.name === 'earL').name = 'earX';
  assert.throws(() => glbToDogGeometry(packGlb(m.json, m.bin), dog), /missing parts earL/);
  m = fresh();
  const acc = m.json.accessors[m.json.meshes[m.json.nodes.find(n => n.name === 'tail').mesh].primitives[0].attributes.POSITION];
  m.bin.writeFloatLE(NaN, (m.json.bufferViews[acc.bufferView].byteOffset ?? 0) + (acc.byteOffset ?? 0));
  assert.throws(() => glbToDogGeometry(packGlb(m.json, m.bin), dog), /not finite/);
  m = fresh();
  for (const mesh of m.json.meshes) for (const p of mesh.primitives) if (p.indices !== undefined) m.json.accessors[p.indices].count = 3;
  assert.throws(() => glbToDogGeometry(packGlb(m.json, m.bin), dog), /triangles outside/);
  m = fresh();
  delete m.json.scenes[0].extras;
  assert.throws(() => glbToDogGeometry(packGlb(m.json, m.bin), dog), /model size/);
});

test('fetchDogModel: HTTP errors throw, a good response converts', async () => {
  await assert.rejects(fetchDogModel('/x.glb', dog, async () => ({ ok: false, status: 404 })), /HTTP 404/);
  const g = await fetchDogModel('/x.glb', dog, async () => ({ ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }));
  assert.ok(g.triangles > 1000);
});

const meta = { halfSizeM: 1000, defaultSpawn: { x: 3, z: 4 } };
const scaleOf = mesh => mesh.geometry.getAttribute('lifeTilt').data.array[INSTANCE_OFFSETS.lifeTilt + 2];
const procedural = buildDogGeometry(dog, rig);
// Model vertices drawn (the player's hair cards follow them in the same buffer).
const vertexCount = mesh => mesh.geometry.getAttribute('position').count - CARD.count.high * 6;
// The dog is drawn while it is the active controller (main.js without a ?view= preset).
const control = life => life.createControls(new THREE.PerspectiveCamera(), null, { doc: null, win: null });

test('createLife swaps in the glb dog: hidden (scale 0) while loading, same mesh and material', async () => {
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, loadDogModel: d => fetchDogModel('/m.glb', d, async () => ({ ok: true, arrayBuffer: async () => bytes })) });
  const mesh = life.group.children[0], material = mesh.material;
  assert.ok(mesh.visible && mesh.count === 1);
  assert.equal(scaleOf(mesh), 0, 'pending dog drawn at scale 0');
  assert.equal(vertexCount(mesh), procedural.vertices);
  await life.ready;
  control(life);
  life.update(1 / 60);
  assert.equal(life.group.children.length, 2); // the dog and its contact shadow
  assert.equal(mesh.material, material);
  assert.equal(vertexCount(mesh), glbToDogGeometry(bytes, dog).vertices);
  assert.equal(scaleOf(mesh), 1);
});

test('createLife falls back to the procedural dog with one warning', async () => {
  const warn = console.warn, messages = [];
  console.warn = (...a) => messages.push(a.join(' '));
  try {
    for (const loadDogModel of [async () => { throw new Error('HTTP 404'); }, async d => { const m = fresh(); m.json.nodes.find(n => n.name === 'jaw').name = 'mouth'; return glbToDogGeometry(packGlb(m.json, m.bin), d); }]) {
      messages.length = 0;
      const life = createLife({ params: { life: 1, player: 'dog' }, meta, loadDogModel });
      await life.ready;
      control(life);
      life.update(1 / 60);
      const mesh = life.group.children[0];
      assert.equal(messages.length, 1, messages.join('\n'));
      assert.match(messages[0], /procedural/);
      assert.equal(vertexCount(mesh), procedural.vertices);
      assert.equal(scaleOf(mesh), 1);
      assert.ok(mesh.visible);
    }
  } finally { console.warn = warn; }
  // No loader (node, ?dogModel=procedural): procedural at once, nothing pending.
  const life = createLife({ params: { life: 1, player: 'dog' }, meta, loadDogModel: () => null });
  assert.equal(scaleOf(life.group.children[0]), 1);
});

test('snow fill fades with the sun: full by day, half at sunset, none at night', () => {
  assert.equal(snowFillFactor(15.3), 1);
  assert.equal(snowFillFactor(51.6), 1);
  assert.ok(snowFillFactor(2.85) > .35 && snowFillFactor(2.85) < .6);
  assert.equal(snowFillFactor(-37.9), 0);
  assert.equal(snowFillFactor(undefined), 1);
  for (let e = -10; e < 20; e++) assert.ok(snowFillFactor(e + 1) >= snowFillFactor(e));
});

test('coat albedo scale follows the scene key light', () => {
  const winter = coatAlbedoScale({ intensity: 8, exposure: .7 }), summer = coatAlbedoScale({ intensity: 3.3, exposure: .66 });
  assert.ok(winter > .17 && winter < .23, `winter ${winter}`);
  assert.ok(summer > .7 && summer < .8, `summer ${summer}`);
  assert.equal(coatAlbedoScale({ intensity: .7, exposure: 1.9 }), 1);
  assert.equal(coatAlbedoScale(undefined), 1);
  assert.ok(coatAlbedoScale({ intensity: 100, exposure: 1 }) >= .15);
});
