import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  edgeKinds, insetPolygon, emitRoofSnow, slipOf, snowDepth, ribPeriod, meltRing, bandOf, EDGE_KIND, SLIP_SCALE,
  SHEET, SHED, SHED_ALL, TILE_ROW, sheetOf, shedOf, shedOfSlip, coverKeep,
} from '../src/village/kit/roofSnow.js';
import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { roofSnowEdge } from '../src/village/materials.js';

// A gable slope 6 m along the eave, 4 m up the slope at 30 degrees: eave at y 3, ridge at y 5.
const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
const slope = [[-3, 3, 2], [3, 3, 2], [3, 3 + 4 * s, 2 - 4 * c], [-3, 3 + 4 * s, 2 - 4 * c]];
const n = [0, c, s];

// Minimal builder: per-vertex colour from setColor, indexed triangles.
function fakeBuilder() {
  const b = { pos: [], col: [], idx: [], color: [1, 1, 1] };
  b.setColor = v => { b.color = v; };
  b.vertex = (x, y, z) => { b.pos.push([x, y, z]); b.col.push([...b.color]); return b.pos.length - 1; };
  b.tri = (i, j, k) => b.idx.push([i, j, k]);
  return b;
}

test('roof snow: edges of a slope are eave, rakes and ridge', () => {
  assert.deepEqual(edgeKinds(slope), [EDGE_KIND.eave, EDGE_KIND.rake, EDGE_KIND.ridge, EDGE_KIND.rake]);
});

test('roof snow: the inner polygon lies the band in from every edge, smaller on small slopes', () => {
  const { inner, band } = insetPolygon(slope, n, .35);
  assert.equal(band, .35);
  // Eave and ridge rows moved .35 m up and down the slope, rakes .35 m in.
  assert.ok(Math.abs(inner[0][0] + 2.65) < 1e-9 && Math.abs(inner[1][0] - 2.65) < 1e-9);
  assert.ok(Math.abs(inner[0][1] - (3 + .35 * s)) < 1e-9 && Math.abs(inner[2][1] - (3 + 3.65 * s)) < 1e-9);
  const tiny = [[0, 0, 0], [.4, 0, 0], [.4, 0, -.4], [0, 0, -.4]];
  assert.ok(insetPolygon(tiny, [0, 1, 0], .35).band <= .08 + 1e-9);
  // A hip triangle keeps its inner points inside.
  const hip = [[-2, 0, 0], [2, 0, 0], [0, 1, -1.5]];
  const h = insetPolygon(hip, [0, .83, .55], .35).inner;
  for (const p of h) assert.ok(p[1] > 0 && p[1] < 1);
});

test('roof snow: as many triangles as the old slab (top and sides), outward, data in the colour', () => {
  const b = fakeBuilder();
  const count = emitRoofSnow(b, slope, n, q => [q[0] / .2, q[1]], { slip: .5 });
  assert.equal(count, 2 + 4 * 2); // the slab: 2 top + 8 sides
  for (const [i, j, k] of b.idx) {
    const [a, p, q] = [b.pos[i], b.pos[j], b.pos[k]];
    const u = p.map((v, t) => v - a[t]), w = q.map((v, t) => v - a[t]);
    const f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    assert.ok(f[0] * n[0] + f[1] * n[1] + f[2] * n[2] > 0, 'wound to face up the slope normal');
  }
  // r 0 on the outer edge, 1 inside; slip scaled so b = 1 stays "not a roof cover".
  const outer = b.col.filter(cl => cl[0] === 0), innerC = b.col.filter(cl => cl[0] === 1);
  assert.equal(outer.length, 8);
  assert.ok(innerC.length > 0);
  for (const cl of b.col) assert.ok(Math.abs(cl[2] - .5 * SLIP_SCALE) < 1e-12 && cl[2] < .95);
  assert.ok(outer.some(cl => cl[1] === EDGE_KIND.eave) && outer.some(cl => cl[1] === EDGE_KIND.ridge));
});

test('roof snow: 3 to 8 cm, slip by sheet and pitch, rib pitch by sheet, melt ring round a stack', () => {
  assert.equal(snowDepth(0), .03);
  assert.ok(Math.abs(snowDepth(1) - .08) < 1e-12);
  assert.equal(slipOf('roof-slate', .87), 0);
  assert.equal(slipOf('roof-profiled', .87), .55);
  assert.equal(slipOf('roof-seam', .34), 1);
  assert.ok(bandOf(1) > bandOf(0));
  assert.equal(ribPeriod('roof-corrugated'), .076);
  assert.equal(ribPeriod('unknown'), .2);
  const ring = meltRing(10, -4, .5);
  assert.equal(ring.length, 10);
  for (const [x, z] of ring) { const r = Math.hypot(x - 10, z + 4); assert.ok(r >= .5 - 1e-9 && r <= .7 + 1e-9); }
  assert.deepEqual(meltRing(10, -4, .5), ring); // by place, no random draw
});

const nyOf = deg => Math.cos(deg * Math.PI / 180);

test('roof snow: steep smooth metal sheds its cover, gentle roofs and other sheets keep it', () => {
  assert.equal(sheetOf('roof-metal-tile'), SHEET.tile);
  for (const k of ['corrugated', 'profiled', 'seam', 'roof-rusty-corrugated']) assert.equal(sheetOf(k), SHEET.ribbed);
  for (const k of ['slate', 'soft-tile', 'roof-slate']) assert.equal(sheetOf(k), SHEET.plain);
  // The street's three steep metal roofs: house 45 (metal tile 68), s-2230 (corrugated 70),
  // s-2064 (profiled 55): the cover goes, thin remains stay.
  for (const [k, deg] of [['metal-tile', 68], ['corrugated', 70], ['profiled', 55], ['metal-tile', 51]]) {
    assert.ok(shedOf(k, nyOf(deg)) >= SHED_ALL, `${k} ${deg}`);
  }
  // Gentle metal (house 45's upper slope 25.5, the many 35 degree gables) as before.
  for (const deg of [10, 25.5, 35, 36]) for (const k of ['metal-tile', 'corrugated', 'profiled']) assert.equal(shedOf(k, nyOf(deg)), 0);
  // Other sheets never shed, however steep (their thin crust stays).
  for (const deg of [25, 55, 70]) assert.equal(shedOf('slate', nyOf(deg)), 0);
  // 37..50 degrees: rises smoothly (a widening bare edge, the cover still there).
  let last = 0;
  for (let deg = 36; deg <= 52; deg += .5) {
    const s = shedOf('profiled', nyOf(deg));
    assert.ok(s >= last - 1e-12 && s - last < .12, `smooth at ${deg}`);
    last = s;
  }
  assert.ok(shedOf('profiled', nyOf(43)) > .2 && shedOf('profiled', nyOf(43)) < .6);
  assert.ok(shedOf('profiled', nyOf(48)) < SHED_ALL);
  assert.equal(shedOfSlip(0), 0);
  assert.equal(shedOfSlip(1), 1);
});

test('roof snow: the sheet goes into the colour (g = kind + 2 x sheet), plain roofs unchanged', () => {
  for (const sheet of [SHEET.plain, SHEET.tile, SHEET.ribbed]) {
    const b = fakeBuilder();
    const count = emitRoofSnow(b, slope, n, q => [q[0] / .2, q[1]], { slip: .9, sheet });
    assert.equal(count, 10);
    for (const cl of b.col) {
      const decoded = Math.floor(cl[1] * .5 + .1); // the material's decode
      assert.equal(decoded, sheet);
      assert.ok([0, .5, 1].includes(cl[1] - 2 * sheet));
      assert.ok(cl[2] < .95);
    }
  }
  const plain = fakeBuilder(), dflt = fakeBuilder();
  emitRoofSnow(plain, slope, n, q => [q[0], q[1]], { slip: .3, sheet: SHEET.plain });
  emitRoofSnow(dflt, slope, n, q => [q[0], q[1]], { slip: .3 });
  assert.deepEqual(plain.col, dflt.col);
});

test('roof snow: the cover leaves steep metal gradually, no pitch drops it at once', () => {
  const keepAt = (k, deg) => coverKeep(shedOf(k, nyOf(deg)));
  // The street as it is: every gable up to 48 degrees keeps its whole cover (s-2021, n-0995 are
  // profiled 48), the three steep metal roofs keep none (only the remains).
  for (const deg of [25.5, 35, 43, 47, 48]) for (const k of ['metal-tile', 'profiled', 'corrugated']) assert.equal(keepAt(k, deg), 1, `${k} ${deg}`);
  for (const [k, deg] of [['metal-tile', 68], ['corrugated', 70], ['profiled', 55]]) assert.equal(keepAt(k, deg), 0, `${k} ${deg}`);
  for (const deg of [25, 55, 70]) assert.equal(keepAt('slate', deg), 1);
  // Through the threshold the held share falls in small steps (it dropped from 1 to 0 at SHED_ALL).
  let last = 1, between = 0;
  for (let deg = 47; deg <= 51; deg += .05) {
    const kp = keepAt('profiled', deg);
    assert.ok(kp <= last + 1e-12 && last - kp < .08, `smooth at ${deg.toFixed(2)}: ${last} -> ${kp}`);
    if (kp > .05 && kp < .95) between++;
    last = kp;
  }
  assert.ok(between >= 10);
  assert.equal(coverKeep(SHED_ALL), 1);
  assert.equal(coverKeep(1), 0);
});

// The roof-snow shader as built (no GPU): it reads the shed thresholds and the tile course, so
// removing the shedding from roofSnowEdge fails here, not only in a frame.
test('roof snow shader: the cover is cut by the shed ramp, the narrowing past SHED_ALL and the courses', () => {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = vec3(1);
  const { cover, remains } = roofSnowEdge(m);
  const seen = new Set();
  const walk = x => { if (!x || seen.has(x)) return; seen.add(x); for (const c of x.getChildren()) walk(c); };
  walk(cover); walk(remains);
  const nodes = [...seen], num = x => (x?.isConstNode && typeof x.value === 'number' ? x.value : null);
  const steps = nodes.filter(x => x.isMathNode && x.method === 'smoothstep');
  const has = (lo, hi) => steps.some(s => num(s.aNode) === lo && num(s.bNode) === hi);
  assert.ok(has(SHED[0], SHED[1]), 'shed ramp');
  assert.ok(has(SHED_ALL, 1), 'cover narrows past SHED_ALL');
  assert.ok(nodes.some(x => num(x) === TILE_ROW), 'tile courses');
  assert.ok(nodes.some(x => x.isMathNode && x.method === 'fract'));
  for (const s of steps) {
    const lo = num(s.aNode), hi = num(s.bNode);
    if (lo !== null && hi !== null) assert.ok(lo < hi, `smoothstep(${lo}, ${hi}, x)`);
  }
});
