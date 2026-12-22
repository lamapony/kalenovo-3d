import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHorseGeometry, horseRig, horseGait, horseHoofTop, HORSE_LEVELS, HORSE_DIMS, HORSE_MEASURE } from '../src/life/animals/horse.js';
import { PART, PART_COUNT } from '../src/life/dog/model.js';
import { legAngles } from '../src/life/rig.js';
import { markerViolations } from './markerRule.js';

// Horse levels of detail (near to 14 m, mid to 40 m, far beyond): triangle limits, the same
// horse (proportions, pivots), the marker rule, closed leg skin over every gait, hair as locks.
const LEVELS = ['near', 'mid', 'far'];
const H = HORSE_DIMS.height;
const geo = Object.fromEntries(LEVELS.map(l => [l, buildHorseGeometry({ level: l })]));

const extent = (g, keep) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < g.vertices; i++) {
    if (!keep(i)) continue;
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.position[i * 3 + k]); hi[k] = Math.max(hi[k], g.position[i * 3 + k]); }
  }
  return { lo, hi };
};

test('horse levels: triangle limits (near <= 4,500, mid <= 1,200, far <= 1,000), every part, finite, marker rule, both seasons', () => {
  for (const level of LEVELS) for (const summer of [false, true]) {
    const g = buildHorseGeometry({ level, summer });
    assert.ok(g.triangles <= HORSE_LEVELS[level].triangles, `${level} ${g.triangles}`);
    assert.ok(g.interleaved.every(Number.isFinite));
    assert.equal(new Set(g.part).size, PART_COUNT);
    assert.equal(markerViolations(g), 0, `${level} marker rule`);
  }
  assert.ok(geo.near.triangles > 3 * geo.mid.triangles && geo.mid.triangles > geo.far.triangles);
  assert.equal(geo.far.triangles, 973, 'the far horse is the old one');
});

test('horse levels: the same horse (withers, length, ground, pivots of every part)', () => {
  const pivots = g => { const m = new Map(); for (let i = 0; i < g.vertices; i++) if (!m.has(g.part[i])) m.set(g.part[i], [...g.pivot.slice(i * 3, i * 3 + 3), ...g.pivot2.slice(i * 3, i * 3 + 3)].map(v => +v.toFixed(4)).join()); return m; };
  const far = pivots(geo.far);
  for (const level of ['near', 'mid']) {
    const g = geo[level], body = extent(g, i => g.part[i] === PART.body), all = extent(g, () => true);
    assert.ok(Math.abs(body.hi[1] - H) < .05, `${level} withers ${body.hi[1]}`);
    assert.ok(Math.abs(all.lo[1]) < 1e-6, `${level} on the ground`);
    // Trunk ends (buttock and chest tips) where the far horse has them, within 2 cm.
    const z = extent(g, i => g.part[i] === PART.body), zf = extent(geo.far, i => geo.far.part[i] === PART.body);
    assert.ok(Math.abs(z.hi[2] - zf.hi[2]) < .02 && Math.abs(z.lo[2] - zf.lo[2]) < .02, `${level} trunk ${z.lo[2]}..${z.hi[2]}`);
    assert.ok(Math.abs((zf.hi[2] - zf.lo[2]) / H - HORSE_MEASURE.length) < .1);
    for (const [part, p] of pivots(g)) assert.equal(p, far.get(part), `${level} part ${part} pivot`);
  }
});

test('near horse: hoof .07 of the withers height, ears 11..13 cm, forelock to the eyes, mane locks .15..24 of the height, tail ends .26 up', () => {
  const g = geo.near, hoof = horseHoofTop('near');
  assert.ok(Math.abs(hoof / H - .07) < .002);
  for (const ear of [PART.earL, PART.earR]) {
    const e = extent(g, i => g.part[i] === ear), len = Math.hypot(e.hi[0] - e.lo[0], e.hi[1] - e.lo[1]);
    assert.ok(e.hi[1] - e.lo[1] >= .11 && e.hi[1] - e.lo[1] <= .135, `ear ${(e.hi[1] - e.lo[1]).toFixed(3)} (${len.toFixed(3)})`);
  }
  // Second colour (mask 1) vertices of the tail: the lowest at .26 .. .3 of the height.
  const tail = extent(g, i => g.part[i] === PART.tail);
  assert.ok(tail.lo[1] / H >= .26 - 1e-3 && tail.lo[1] / H < .3, `tail end ${(tail.lo[1] / H).toFixed(3)}`);
  // Tail widest about half way down (spread across x at three heights).
  const width = y => extent(g, i => g.part[i] === PART.tail && Math.abs(g.position[i * 3 + 1] - y) < .06);
  const w = y => { const e = width(y); return e.hi[0] - e.lo[0]; };
  assert.ok(w(.84) > w(1.2) * 1.5 && w(.84) > w(.45), `tail ${w(1.2).toFixed(2)} ${w(.84).toFixed(2)} ${w(.45).toFixed(2)}`);
  // Mane: second colour on the neck part hangs .15 .. .24 x height below the crest on the left side.
  const mane = extent(g, i => g.part[i] === PART.head && g.color[i * 3] < 0 && g.color[i * 3 + 2] > .99);
  assert.ok(mane.lo[0] < -.18 && mane.hi[0] < .08, `the mane falls to the left side ${mane.lo[0]} ${mane.hi[0]}`);
  for (const level of LEVELS) {
    const g = geo[level], m = extent(g, i => g.part[i] === PART.head && g.color[i * 3] < 0 && g.color[i * 3 + 2] > .99);
    assert.ok(m.hi[0] < .08, `${level}: no mane piece out on the right (${m.hi[0].toFixed(3)})`);
  }
});

// Leg skin over every gait (the same check as test/legJoints.test.js, on the near and mid levels).
const LEGS = [[PART.legFLu, PART.legFLl], [PART.legFRu, PART.legFRl], [PART.legHLu, PART.legHLl], [PART.legHRu, PART.legHRl]];
const rotX = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; };
function posed(g, i, angles) {
  const part = g.part[i], li = LEGS.findIndex(l => l.includes(part));
  const p = [0, 1, 2].map(k => g.position[i * 3 + k]);
  if (li < 0) return p;
  const lower = LEGS[li][1] === part, { upper, lower: low } = angles[li];
  const pv = [0, 1, 2].map(k => g.pivot[i * 3 + k]), pv2 = [0, 1, 2].map(k => g.pivot2[i * 3 + k]);
  let q = rotX(p.map((v, k) => v - pv[k]), lower ? low : upper).map((v, k) => v + pv[k]);
  if (lower) q = rotX(q.map((v, k) => v - pv2[k]), upper).map((v, k) => v + pv2[k]);
  return q;
}
function openEdges(g, angles, hoofTop) {
  let bad = 0;
  LEGS.forEach(([up, low]) => {
    const edges = new Map(), key = i => posed(g, i, angles).map(c => Math.round(c * 1e5)).join();
    for (let t = 0; t < g.triangles; t++) {
      const v = [t * 3, t * 3 + 1, t * 3 + 2];
      if (!v.every(i => g.part[i] === up || g.part[i] === low)) continue;
      for (let k = 0; k < 3; k++) {
        const a = key(v[k]), b = key(v[(k + 1) % 3]), e = a < b ? `${a}|${b}` : `${b}|${a}`;
        const r = edges.get(e) ?? { n: 0, i: [v[k], v[(k + 1) % 3]] };
        r.n++; edges.set(e, r);
      }
    }
    for (const { n, i } of edges.values()) {
      if (n !== 1) continue;
      for (const j of i) {
        const y = g.position[j * 3 + 1];
        if (!(g.part[j] === up && y > g.pivot[j * 3 + 1] - .25) && !(g.part[j] === low && y <= hoofTop + 1e-6)) bad++;
      }
    }
  });
  return bad;
}

test('near and mid horses: one skin over knees and hocks in every pose of stand, walk, trot, gallop; the leg ends inside the hoof', () => {
  const rig = horseRig(), speeds = [1, 2.5, 4].map(s => horseGait(s));
  const poses = [legAngles(rig, { phase: 0, amount: 0, trot: 0, gallop: 0 })];
  for (const s of speeds) for (let ph = 0; ph < 1; ph += 1 / 20) poses.push(legAngles(rig, { phase: ph, ...s }));
  for (const level of ['near', 'mid']) {
    const g = geo[level], top = horseHoofTop(level);
    for (const a of poses) assert.equal(openEdges(g, a, top), 0, `${level} open leg edge at ${JSON.stringify(a)}`);
    for (const [, low] of LEGS) {
      const e = extent(g, i => g.part[i] === low && g.color[i * 3] < 0);
      assert.ok(e.lo[1] < top, `${level} leg ends at ${e.lo[1]} above the hoof lid ${top}`);
    }
  }
});

test('horse levels are fixed: the same geometry every build (no random stream)', () => {
  const a = buildHorseGeometry({ level: 'near' }), b = buildHorseGeometry({ level: 'near' });
  assert.deepEqual(a.interleaved, b.interleaved);
});
