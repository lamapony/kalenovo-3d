// The mane of horse.glb's mid level OVER the neck, not through it; run after tools/blender/horse.py. The mid level's few
// long cards have three points (crest, middle, tip) while the neck between them is round, so they ran under the skin
// and on the phone, which draws this level from near, only their tips came out: black specks on a bald side.
// The x of each card's middle and tip moves out by the least that takes the whole card over the skin. Where that would
// leave the card standing off the neck (at the withers, where the neck widens into the shoulder) the card gets shorter
// first, as a mane is there. In place: size, order and everything else in the file stay as they are, and running it
// again changes nothing. test/horseGlb.test.js measures the result.
// Usage: node tools/blender/lift-mane.mjs [file, default public/models/horse.glb]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localMatrix, parseGlb, readAccessor } from '../../src/life/dog/glb.js';

const LIFT = .012; // m over the skin
const CROWN = .3; // the first share of a card's length, at the crest, may lie in the hair of the crest
const NEAR = .075; // m a card may stand off the skin; more, and it gets shorter
const SHORTEST = .3, NECK = 1, LEVEL = 'mid', N = 8;

const file = process.argv[2] ?? fileURLToPath(new URL('../../public/models/horse.glb', import.meta.url));
const bytes = readFileSync(file);
const glb = parseGlb(bytes), { json } = glb;
const node = json.nodes.find(n => n.name === LEVEL && n.mesh !== undefined);
const m = localMatrix(node), scale = [0, 4, 8].map(k => Math.hypot(m[k], m[k + 1], m[k + 2]));
const [prim, ...more] = json.meshes[node.mesh].primitives;
if (more.length) throw new Error('one primitive expected');
const pos = readAccessor(glb, prim.attributes.POSITION).data, col = readAccessor(glb, prim.attributes.COLOR_0).data, rig = readAccessor(glb, prim.attributes._RIG).data;
const count = pos.length / 3, index = prim.indices !== undefined ? readAccessor(glb, prim.indices).data : Array.from({ length: count }, (_, i) => i);
const P = Array.from({ length: count }, (_, i) => scale.map((s, k) => pos[i * 3 + k] * s));
// COLOR_0 of a card: r .5 + .5 v (v 0 at the root .. 1 at the tip), g which edge of the card, b 1 in mane and tail.
const card = i => col[i * 4 + 3] > .5 && col[i * 4] >= .25, along = i => (col[i * 4] - .5) * 2, edge = i => col[i * 4 + 1].toFixed(3);
const mane = i => card(i) && col[i * 4 + 2] > .5 && rig[i * 2] === NECK;
const kind = i => (along(i) < .05 ? 0 : along(i) < .95 ? 1 : 2);

const skin = [], triangles = [];
for (let t = 0; t < index.length; t += 3) {
  const v = [index[t], index[t + 1], index[t + 2]];
  if (v.every(mane)) triangles.push(v);
  else if (!v.some(card) && Math.min(...v.map(i => P[i][2])) < -.25) skin.push(v.map(i => P[i]));
}
// How far out the skin reaches on side s (-1 left, 1 right) at height y and length z; null beside the neck.
function reach(s, y, z) {
  let out = null;
  for (const [a, b, c] of skin) {
    const by = b[1] - a[1], bz = b[2] - a[2], cy = c[1] - a[1], cz = c[2] - a[2], det = by * cz - bz * cy;
    if (Math.abs(det) < 1e-9) continue;
    const u = ((y - a[1]) * cz - (z - a[2]) * cy) / det, v = (by * (z - a[2]) - bz * (y - a[1])) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const x = s * (a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]));
    if (out === null || x > out) out = x;
  }
  return out;
}
// Cards: triangles that share a vertex position (both sides of a card do).
const key = i => P[i].map(v => v.toFixed(4)).join(' ');
const parent = new Map(), root = k => { while (parent.get(k) !== k) k = parent.get(k); return k; };
for (const v of triangles) {
  for (const i of v) if (!parent.has(key(i))) parent.set(key(i), key(i));
  for (const i of v) parent.set(root(key(i)), root(key(v[0])));
}
const cards = new Map();
for (const v of triangles) {
  const k = root(key(v[0]));
  if (!cards.has(k)) cards.set(k, []);
  cards.get(k).push(v);
}

// The least [middle, tip] (m out from the middle plane) that takes a card with these points over the skin, or null.
function clear(list, Q, s, x0) {
  const samples = [];
  let widest = 0;
  for (const v of list) for (let a = 0; a <= N; a++) for (let b = 0; a + b <= N; b++) {
    const w = [a / N, b / N, (N - a - b) / N], mean = f => v.reduce((sum, i, n) => sum + w[n] * f(i), 0);
    if (mean(along) < CROWN) continue;
    const out = reach(s, mean(i => Q.get(i)[1]), mean(i => Q.get(i)[2]));
    if (out === null) continue;
    widest = Math.max(widest, out);
    samples.push({ share: [0, 1, 2].map(k => mean(i => (kind(i) === k ? 1 : 0))), out, need: out + LIFT });
  }
  let best = null;
  for (let mid = x0[1]; mid <= Math.max(x0[1], widest + LIFT) + .004; mid += .002) {
    let tip = x0[2];
    const fits = samples.every(({ share: [r, c, t], need }) => {
      const has = r * x0[0] + c * mid;
      if (t < 1e-6) return has >= need - .002;
      if (has + t * tip < need - .002) tip = (need - has) / t;
      return true;
    });
    const cost = (mid - x0[1]) + .6 * (tip - x0[2]);
    if (fits && (!best || cost < best.cost)) best = { cost, mid, tip };
  }
  if (best) best.off = Math.max(0, ...samples.map(({ share: [r, c, t], out }) => r * x0[0] + c * best.mid + t * best.tip - out));
  return best;
}

const next = new Map();
let shorter = 0, far = 0;
for (const list of cards.values()) {
  const all = [...new Set(list.flat())], s = Math.sign(all.reduce((sum, i) => sum + P[i][0], 0)) || -1;
  const x0 = [0, 1, 2].map(k => { const of = all.filter(i => kind(i) === k); return of.reduce((sum, i) => sum + s * P[i][0], 0) / of.length; });
  const middle = i => P[all.find(j => kind(j) === 1 && edge(j) === edge(i))];
  const now = clear(list, new Map(all.map(i => [i, P[i]])), s, x0);
  if (now && now.cost < .004) continue; // over the skin already
  let done = null;
  for (let length = 1; !(done?.best.off <= NEAR) && length >= SHORTEST - 1e-6; length -= .05) {
    // Shorter: the tip goes back towards the middle along its edge of the card.
    const Q = new Map(all.map(i => [i, kind(i) < 2 ? P[i] : P[i].map((v, k) => middle(i)[k] + (v - middle(i)[k]) * length)]));
    const tip0 = x0[1] + (x0[2] - x0[1]) * length, best = clear(list, Q, s, [x0[0], x0[1], tip0]);
    if (best && (!done || best.off < done.best.off)) done = { Q, length, best, tip0 };
  }
  if (!done) throw new Error('a mane card finds no way over the neck');
  if (done.length < .999) shorter++;
  if (process.env.SAY) console.log(`crest z ${P[all[0]][2].toFixed(2)}, side ${s}: length ${done.length.toFixed(2)}, middle ${((done.best.mid - x0[1]) * 100).toFixed(1)} and tip ${((done.best.tip - done.tip0) * 100).toFixed(1)} cm out, at most ${(done.best.off * 100).toFixed(1)} cm off the skin`);
  for (const i of all) {
    const k = kind(i), q = [...done.Q.get(i)], shift = [0, done.best.mid - x0[1], done.best.tip - done.tip0][k];
    q[0] += s * shift;
    if (Math.hypot(...q.map((v, j) => v - P[i][j])) < .0021) continue;
    far = Math.max(far, shift);
    next.set(i, q);
  }
}

// Back into the file: only the positions of the moved vertices.
const acc = json.accessors[prim.attributes.POSITION], view = json.bufferViews[acc.bufferView];
if (acc.componentType !== 5122 || !acc.normalized) throw new Error('int16 normalized positions expected');
const bin = 20 + bytes.readUInt32LE(12) + 8, stride = view.byteStride ?? 6;
for (const [i, q] of next) for (let k = 0; k < 3; k++) {
  const v = q[k] / scale[k]; // the bounds are in the normalized unit, as horse.py writes them
  if (v < acc.min[k] - 1e-4 || v > acc.max[k] + 1e-4) throw new Error(`the bounds of the accessor would have to grow: ${v.toFixed(4)}, axis ${k}`);
  bytes.writeInt16LE(Math.round(v * 32767), bin + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0) + i * stride + k * 2);
}
if (next.size) writeFileSync(file, bytes);
console.log(`${LEVEL}: ${cards.size} mane cards, ${shorter} made shorter, ${next.size} vertices moved, by up to ${(far * 100).toFixed(1)} cm out`);
