import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { buildHorseGeometry, HORSE_DIMS, HORSE_MEASURE, HORSE_LEVELS } from '../src/life/animals/horse.js';
import { glbToHorseLevels, horsePivots, HORSE_GLB_LIMITS, validateHorseLevel } from '../src/life/animals/horseGlb.js';
import { PART, PART_COUNT } from '../src/life/dog/model.js';
import { createLife } from '../src/life/index.js';
import { markerViolations } from './markerRule.js';
import { drawHairLocks, HAIR_LOCKS, HAIR_TONE_SCALE } from '../src/cardTextures.js';
import { randomGenerator } from '../src/geo.js';
import { horsePoses, posedVertex, skinTopology, flippedTriangles } from './horsePose.js';
import { osm, meta, rects, fences, railings } from './actorsWorld.js';

// The Blender horse (tools/blender/horse.py -> public/models/horse.glb, animals/horseGlb.js).
const FILE = new URL('../public/models/horse.glb', import.meta.url);
const levels = glbToHorseLevels(readFileSync(FILE));
const H = HORSE_DIMS.height;
const id = (g, i) => Math.floor(g.part[i] + .5);
const extent = (g, keep) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < g.vertices; i++) {
    if (!keep(i)) continue;
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.position[i * 3 + k]); hi[k] = Math.max(hi[k], g.position[i * 3 + k]); }
  }
  return { lo, hi };
};

test('horse.glb: at most 185 KB, near <= 7,000 triangles, mid no more than the procedural mid (the phone draws no more)', () => {
  assert.ok(statSync(FILE).size <= 185 * 1024, `${statSync(FILE).size} bytes`);
  assert.ok(levels.near.triangles <= 7000 && levels.near.triangles > 4 * levels.mid.triangles, `near ${levels.near.triangles}`);
  assert.ok(levels.mid.triangles <= buildHorseGeometry({ level: 'mid' }).triangles, `mid ${levels.mid.triangles}`);
  assert.ok(levels.mid.triangles <= HORSE_LEVELS.mid.triangles && HORSE_GLB_LIMITS.near <= 7000);
});

test('horse.glb: every part, every vertex a part and the procedural pivots of that part, finite, marker rule', () => {
  const pivots = horsePivots();
  for (const [level, g] of Object.entries(levels)) {
    assert.equal(new Set(Array.from(g.part, p => Math.floor(p + .5))).size, PART_COUNT, level);
    for (let i = 0; i < g.vertices; i++) {
      const p = id(g, i), w = g.part[i] - p;
      assert.ok(p >= 0 && p < PART_COUNT && w >= -1e-6 && w <= .4 + 1e-6, `${level} vertex ${i} part ${g.part[i]}`);
      const [a, b] = pivots.get(p);
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(g.pivot[i * 3 + k] - a[k]) < 1e-6 && Math.abs(g.pivot2[i * 3 + k] - b[k]) < 1e-6, `${level} pivot of part ${p}`);
    }
    assert.ok(g.interleaved.every(Number.isFinite));
    assert.equal(markerViolations(g), 0, `${level} marker rule`);
  }
});

test('horse.glb: proportions as HORSE_MEASURE (withers, body length, depth, hooves .07 of the height, on the ground)', () => {
  for (const [level, g] of Object.entries(levels)) {
    const body = extent(g, i => id(g, i) === PART.body), all = extent(g, () => true);
    assert.ok(Math.abs(body.hi[1] - H) < .05, `${level} withers ${body.hi[1].toFixed(3)}`);
    assert.ok(Math.abs(all.lo[1]) < .005, `${level} ground ${all.lo[1]}`);
    const length = (body.hi[2] - body.lo[2]) / H;
    assert.ok(Math.abs(length - HORSE_MEASURE.length) < .1, `${level} body length ${length.toFixed(3)}`);
    // Depth: withers to the bottom of the chest between the forelegs.
    const chest = extent(g, i => id(g, i) === PART.body && Math.abs(g.position[i * 3]) < .03 && Math.abs(g.position[i * 3 + 2] + .3) < .1);
    assert.ok(Math.abs((H - chest.lo[1]) / H - HORSE_MEASURE.depth) < .06, `${level} depth ${((H - chest.lo[1]) / H).toFixed(3)}`);
    // Hooves: real colours, top at .07 of the height.
    const hoof = extent(g, i => g.color[i * 3] >= 0 && g.position[i * 3 + 1] < .2);
    assert.ok(Math.abs(hoof.hi[1] / H - .07) < .005, `${level} hoof top ${hoof.hi[1].toFixed(3)}`);
    // Tail reaches .26 of the height, no lower than .25.
    const tail = extent(g, i => id(g, i) === PART.tail);
    assert.ok(tail.lo[1] / H > .25 && tail.lo[1] / H < .32, `${level} tail ${(tail.lo[1] / H).toFixed(3)}`);
  }
});

test('horse.glb skin: closed in every gait and the grazing pose, and (near) no fold that turns the skin inside out', () => {
  // Over stand, walk, trot, canter (20 phases each) and grazing (standing and walking): the open
  // edges of the welded skin stay the rest ones (a few round the nostril pits) in every pose, as
  // each skin vertex has one part and one weight. Inverted triangles: at most the share below per
  // pose (the shoulder and hip pivots of the rig sit ~.35 m inside the trunk, horse.py rig_of).
  const poses = horsePoses();
  for (const [level, g] of Object.entries(levels)) {
    const topo = skinTopology(g);
    assert.ok(topo.open <= 12, `${level} open edges at rest ${topo.open}`);
    // Every copy of a welded skin vertex lands on the same place in every pose (no gap opens).
    const copies = new Map();
    for (const tri of topo.tris) for (const i of tri) {
      const k = [0, 1, 2].map(c => Math.round(g.position[i * 3 + c] * 1e4)).join();
      (copies.get(k) ?? copies.set(k, []).get(k)).push(i);
    }
    for (const pose of poses) {
      let gap = 0;
      for (const list of copies.values()) {
        const p0 = posedVertex(g, list[0], pose);
        for (const i of list.slice(1)) gap = Math.max(gap, Math.hypot(...posedVertex(g, i, pose).map((v, c) => v - p0[c])));
      }
      assert.ok(gap < 1e-3, `${level} ${pose.name}: gap ${gap.toFixed(4)} m`);
    }
    if (level !== 'near') continue;
    let worst = 0, total = 0;
    for (const pose of poses) { const f = flippedTriangles(g, topo, pose); worst = Math.max(worst, f); total += f; }
    assert.ok(worst <= .01 * topo.tris.length, `near: ${worst} of ${topo.tris.length} skin triangles inverted in one pose`);
    // 260: since the chin turns with the head (rig_of), the nine grazing poses fold 14 small
    // triangles each in the jowl crease where the throat closes by 1.8 rad (8 before).
    assert.ok(total <= 260, `near: ${total} inverted over ${poses.length} poses`);
  }
});

test('horse.glb grazing: the head beyond the poll turns as one piece, the chin with it (near and mid)', () => {
  // horse.py rig_of: past .2 m along the head every vertex takes the head's full weight, so grazing
  // bends no part of it (the chin used to stay behind by up to 46 cm). Head axis: poll -> muzzle.
  const graze = horsePoses().find(p => p.name === 'graze');
  for (const [level, g] of Object.entries(levels)) {
    const head = [];
    for (let i = 0; i < g.vertices; i++) if (id(g, i) === PART.jaw && g.color[i * 3] > -1.5) head.push(i);
    const pv = [0, 1, 2].map(k => g.pivot[head[0] * 3 + k]);
    const tip = head.reduce((a, i) => (g.position[i * 3 + 2] < g.position[a * 3 + 2] ? i : a), head[0]);
    const axis = [0, 1, 2].map(k => g.position[tip * 3 + k] - pv[k]);
    const len = Math.hypot(...axis);
    const far = head.filter(i => [0, 1, 2].reduce((s, k) => s + (g.position[i * 3 + k] - pv[k]) * axis[k] / len, 0) > .22);
    assert.ok(far.length > 50, `${level}: ${far.length} head vertices`);
    const P = far.map(i => posedVertex(g, i, graze)), R = far.map(i => [0, 1, 2].map(k => g.position[i * 3 + k]));
    let worst = 0;
    for (let a = 0; a < far.length; a += 3) for (let b = a + 1; b < far.length; b += 7) {
      worst = Math.max(worst, Math.abs(Math.hypot(...P[a].map((v, k) => v - P[b][k])) - Math.hypot(...R[a].map((v, k) => v - R[b][k]))));
    }
    assert.ok(worst < .01, `${level}: the grazing head bends by ${(worst * 100).toFixed(1)} cm`);
  }
});

// The phone draws the mid level from near. Its mane once ran through the neck, only the tips came out:
// black specks on a bald side (tools/blender/lift-mane.mjs, run after horse.py, takes it over the skin).
test('horse.glb mid: the mane lies on the neck, neither under the skin nor standing off it (rest pose)', () => {
  const g = levels.mid, at = (i, k) => g.position[i * 3 + k], skin = [], cards = [];
  const mane = i => g.color[i * 3] < -1.5 && g.color[i * 3 + 2] > .5 && id(g, i) === PART.head;
  for (let t = 0; t < g.vertices; t += 3) {
    if (mane(t) && mane(t + 1) && mane(t + 2)) cards.push(t);
    else if (g.color[t * 3] > -1.5) skin.push(t);
  }
  const reach = (s, y, z) => {
    let out = null;
    for (const t of skin) {
      const ay = at(t, 1), az = at(t, 2), by = at(t + 1, 1) - ay, bz = at(t + 1, 2) - az, cy = at(t + 2, 1) - ay, cz = at(t + 2, 2) - az;
      const det = by * cz - bz * cy;
      if (Math.abs(det) < 1e-9) continue;
      const u = ((y - ay) * cz - (z - az) * cy) / det, v = (by * (z - az) - bz * (y - ay)) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const x = s * (at(t, 0) + u * (at(t + 1, 0) - at(t, 0)) + v * (at(t + 2, 0) - at(t, 0)));
      if (out === null || x > out) out = x;
    }
    return out;
  };
  let under = 0, off = 0, samples = 0;
  for (const t of cards) for (let a = 0; a <= 6; a++) for (let b = 0; a + b <= 6; b++) {
    const w = [a / 6, b / 6, (6 - a - b) / 6], mean = f => w.reduce((sum, x, k) => sum + x * f(t + k), 0);
    if (mean(i => -2 - g.color[i * 3]) < .3) continue; // the crest's own hair
    const x = mean(i => at(i, 0)), s = Math.sign(x), out = reach(s, mean(i => at(i, 1)), mean(i => at(i, 2)));
    if (out === null) continue;
    samples++;
    under = Math.max(under, out - s * x);
    off = Math.max(off, s * x - out);
  }
  assert.ok(cards.length >= 40 && samples > 400, `${cards.length} triangles, ${samples} samples over the neck`);
  assert.ok(under < .004, `${(under * 100).toFixed(1)} cm under the skin`);
  assert.ok(off < .16, `${(off * 100).toFixed(1)} cm off the skin`);
});

test('horse.glb hair cards: 80..100 in the mane (two layers and the crest hairs), some to the right, the forelock to the eyes, the tail to .26, an outline fringe (near)', () => {
  // Root vertex copies of the cards of a part (above the neck's axis for the mane: not the throat's fringe).
  const up = [0, .67, .74], pivot = [0, 1.12, -.52];
  const roots = (part, keep = () => true) => {
    let n = 0, right = 0;
    for (let i = 0; i < g.vertices; i++) {
      if (id(g, i) !== part || !(g.color[i * 3] < -1.5 && g.color[i * 3] > -2.02) || !keep(i)) continue;
      n++; if (g.position[i * 3] > .06) right++;
    }
    return { n, right };
  };
  const g = levels.near;
  // A card's root: two vertices, in one and two triangles of the strip, on two sides -> 6 copies.
  const mane = roots(PART.head, i => [0, 1, 2].reduce((d, k) => d + (g.position[i * 3 + k] - pivot[k]) * up[k], 0) > 0);
  const cards = mane.n / 6;
  assert.ok(cards >= 80 && cards <= 100, `mane cards ${cards}`);
  // Every card vertex names a drawn lock and its side: green lock + across in 0..HAIR_LOCKS, both
  // edges of the same lock on every card triangle (no lock mixed into another).
  for (let t = 0; t < g.vertices; t += 3) {
    if (!(g.color[t * 3] < -1.5)) continue;
    const ys = [0, 1, 2].map(k => g.color[(t + k) * 3 + 1]);
    for (const y of ys) assert.ok(y >= 0 && y <= HAIR_LOCKS + 1e-6, `green ${y}`);
    assert.ok(Math.max(...ys) - Math.min(...ys) <= 1 + 1e-6, `card triangle spans locks ${ys}`);
    assert.ok(new Set(ys.map(y => Math.round(y * 100))).size === 2, `card triangle not across the card ${ys}`);
  }
  let left = 0, right = 0;
  for (let i = 0; i < g.vertices; i++) if (id(g, i) === PART.head && g.color[i * 3] < -2.9) { if (g.position[i * 3] > .08) right++; else if (g.position[i * 3] < -.08) left++; }
  assert.ok(right > 0 && right < left / 2, `card tips to the right ${right}, to the left ${left}`);
  // Forelock tips reach the eyes (eye pieces: real colour on the jaw part, above the nostrils).
  const eye = extent(g, i => id(g, i) === PART.jaw && g.color[i * 3] >= 0 && g.position[i * 3 + 1] > 1.5);
  const forelock = extent(g, i => id(g, i) === PART.jaw && g.color[i * 3] < -1.5);
  assert.ok(forelock.lo[1] < eye.hi[1] + .03, `forelock ${forelock.lo[1].toFixed(3)} eye ${eye.hi[1].toFixed(3)}`);
  // Fringe on the body (belly line, elbows) and behind the fetlocks.
  assert.ok(roots(PART.body).n > 0 && roots(PART.legFLl).n > 0 && roots(PART.legHRl).n > 0);
});

test('horse.glb: unusable files throw (the procedural levels stay)', () => {
  const bytes = readFileSync(FILE);
  assert.throws(() => glbToHorseLevels(bytes.subarray(0, 100)));
  assert.throws(() => glbToHorseLevels(new Uint8Array(40)));
  const g = levels.mid, bad = { ...g, position: g.position.map((v, i) => (i % 3 === 1 ? v + .2 : v)) };
  assert.throws(() => validateHorseLevel(bad, 'mid'), /hooves/);
});

test('life: the Blender horse replaces near and mid after loading; a failed load keeps the procedural horse with one warning', async () => {
  const houses = { rects, fenceColliders: fences, railings };
  const make = loadHorseModel => createLife({ params: { life: 1, lifeDensity: 1, lifeSeed: 1, lifeFreeze: null }, meta, osm, houses, ground: () => 0, loadDogModel: () => null, loadVehicleModels: () => null, loadHorseModel });
  const lods = life => { let mesh = null; life.group.traverse(o => { if (o.name === 'life horses') mesh = o; }); return mesh.children.filter(c => c.name.includes(' lod')).map(c => c.geometry.attributes.position.count / 3); };
  const ok = make(() => Promise.resolve(levels));
  const before = lods(ok);
  ok.loadVehicles();
  assert.equal(await ok.horseModel, true);
  assert.deepEqual(lods(ok), [levels.near.triangles, levels.mid.triangles]);
  assert.notDeepEqual(before, lods(ok));
  ok.dispose();
  const warn = console.warn, warnings = [];
  console.warn = m => warnings.push(m);
  try {
    const bad = make(() => Promise.reject(new Error('HTTP 404')));
    const procedural = lods(bad);
    bad.loadVehicles();
    assert.equal(await bad.horseModel, false);
    assert.deepEqual(lods(bad), procedural);
    bad.dispose();
  } finally { console.warn = warn; }
  assert.equal(warnings.filter(w => /horse model unusable/.test(w)).length, 1);
});

test('horse colours: the points are not pitch black; hair, hoof and muzzle skin at least 8 L apart; chestnut not a painted toy', async () => {
  const { HORSE_COATS } = await import('../src/life/animals/horse.js');
  const L = rgb => { const y = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]; return y > .008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y; };
  const g = levels.near;
  let hoof = null;
  for (let i = 0; i < g.vertices && !hoof; i++) if (g.color[i * 3] >= 0 && g.position[i * 3 + 1] > .04 && g.position[i * 3 + 1] < .1) hoof = [0, 1, 2].map(k => g.color[i * 3 + k]);
  for (const [body, points] of HORSE_COATS) {
    // Muzzle skin: the near model's muzzle mixes .4 of the points into the body.
    const muzzle = body.map((v, k) => v + (points[k] - v) * .4);
    assert.ok(L(points) >= 9, `points L ${L(points).toFixed(1)}`);
    if (L(points) <= 20.5) { // dark points (bay, dark brown); the chestnut's and the grey's are not black
      assert.ok(L(hoof) - L(points) >= 8, `hoof L ${L(hoof).toFixed(1)} vs points ${L(points).toFixed(1)}`);
      assert.ok(Math.abs(L(muzzle) - L(points)) >= 8, `muzzle L ${L(muzzle).toFixed(1)} vs points ${L(points).toFixed(1)}`);
    }
  }
  // Chestnut body: hue (Lab) about 60..70 and chroma under 30.
  const lab = rgb => { const f = v => (v > .008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116); const X = (.4124 * rgb[0] + .3576 * rgb[1] + .1805 * rgb[2]) / .95047, Y = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2], Z = (.0193 * rgb[0] + .1192 * rgb[1] + .9505 * rgb[2]) / 1.08883; const a = 500 * (f(X) - f(Y)), b = 200 * (f(Y) - f(Z)); return { C: Math.hypot(a, b), h: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360 }; };
  // Chestnut: hue 58..66 in the paint, C at most 22 (light, AgX and the coat take about 10 off the
  // hue: 50..58 on screen in the first picture); mane and tail (the points) the same or a little lighter.
  const { C, h } = lab(HORSE_COATS[1][0]);
  assert.ok(h >= 58 && h <= 66 && C <= 22, `chestnut C ${C.toFixed(1)} h ${h.toFixed(0)}`);
  assert.ok(L(HORSE_COATS[1][1]) >= L(HORSE_COATS[1][0]) && L(HORSE_COATS[1][1]) - L(HORSE_COATS[1][0]) < 6);
  // Bay legs dark brown, not black (01.jpg: L 20; the photos 21..27, and at 12 m in the shade the
  // paint's L 20 drew 11: round horse4 L 24.7).
  assert.ok(Math.abs(L(HORSE_COATS[0][1]) - 24.5) < 2, `bay points L ${L(HORSE_COATS[0][1]).toFixed(1)}`);
});

test('drawn hair locks: 70..110 hairs a lock, closed at the root, tones .6..1.5 of the mean, every stroke in its own lock', () => {
  const W = 256 * HAIR_LOCKS, H = 512, segs = [], tones = new Set();
  let style = '';
  const g = {
    lineCap: '', lineWidth: 1,
    set strokeStyle(v) { style = v; }, get strokeStyle() { return style; },
    beginPath() {}, stroke() {},
    moveTo(x, y) { this.p = [x, y]; },
    lineTo(x, y) { segs.push([...this.p, x, y]); tones.add(style); },
  };
  const counts = drawHairLocks(g, W, H, randomGenerator(4021));
  assert.equal(counts.length, HAIR_LOCKS);
  for (const n of counts) assert.ok(n >= 70 && n <= 110, `hairs ${n}`);
  const levels = [...tones].map(t => Number(t.match(/\d+/)[0]) / 255 * HAIR_TONE_SCALE);
  assert.ok(Math.min(...levels) >= .59 && Math.max(...levels) <= 1.51 && Math.max(...levels) - Math.min(...levels) > .8, `tones ${levels}`);
  // Roots on the top row; no stroke crosses into the next lock (u sampled per lock).
  const roots = segs.filter(s => s[1] === 0);
  assert.ok(roots.length >= 4 * 40);
  for (const [x0, , x1] of segs) assert.equal(Math.floor(Math.min(x0, x1) / 256), Math.floor(Math.max(x0, x1) / 256), `stroke ${x0}..${x1}`);
});
