import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ribbonProfile, ribbonVertices } from '../src/ribbon.js';
import { createWalkSurface, CURB } from '../src/life/surface.js';

// Synthetic straight road along +x from 0 to 40 m: width 6, bank 1.9, 16 columns, 19 rows.
const road = (extra = {}) => ({ points: [[0, 0], [40, 0]], width: 6, bank: 1.9, options: { columns: 16, lift: .1, ...extra }, layer: 'bank' });
const flat = () => 0, slope = (x, z) => .05 * x + .02 * z;
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);
const rowX = k => 40 * k / 19;

test('middle of the track: ground + lift + profile, on flat and sloped ground', () => {
  for (const g of [flat, slope]) {
    const s = createWalkSurface([road()], g);
    // Column 8 is the centreline (o = 0), rows every 40/19 m.
    near(s.height(rowX(9), 0), g(rowX(9), 0) + .1 + ribbonProfile(0, 3, 1.9, false), 1e-12);
    near(s.lift(rowX(9), 0), .12, 1e-9);
    // Off the vertices the drawn triangles are planar on flat ground.
    const o = 1.3, j = Math.floor((o + 4.9) / (9.8 / 16)), o0 = -4.9 + 9.8 * j / 16, o1 = o0 + 9.8 / 16, t = (o - o0) / (o1 - o0);
    const lerp = (1 - t) * ribbonProfile(o0, 3, 1.9, false) + t * ribbonProfile(o1, 3, 1.9, false);
    near(createWalkSurface([road()], flat).height(rowX(5), o), .1 + lerp, 1e-12);
  }
});

test('verge lip: the drawn (column-sampled) height, within 4.5 cm of the smooth profile', () => {
  const s = createWalkSurface([road()], flat), v = ribbonVertices([[0, 0], [40, 0]], 6, 1.9, flat, { columns: 16 });
  for (let j = 0; j <= 16; j++) {
    const o = v.offsets[j];
    if (Math.abs(o) > 3 + 1.9 * .45) continue; // opaque part of the bank
    near(s.height(rowX(7), o), v.pos[(7 * 17 + j) * 3 + 1], 1e-12, `column ${j}`);
  }
  near(s.height(rowX(7), -(3 + .95)), .1 + ribbonProfile(3.95, 3, 1.9, false), .045);
});

test('outside the ribbon and across its translucent edge: back to the ground, no step', () => {
  const s = createWalkSurface([road()], slope);
  assert.equal(s.height(20, 4.95), slope(20, 4.95));
  assert.equal(s.height(20, -7), slope(20, -7));
  let prev = s.height(20, 0), worst = 0;
  for (let o = .005; o < 6; o += .005) { const h = s.height(20, o); worst = Math.max(worst, Math.abs(h - prev)); prev = h; }
  assert.ok(worst < .0025, `largest 5 mm step ${worst}`);
});

test('free end fades to the ground without a step; a continued end keeps the lift', () => {
  const s = createWalkSurface([road({ fadeStart: 4.8 })], flat);
  near(s.height(0, 0), 0, 1e-12);
  near(s.height(rowX(5), 0), .12, 1e-12);
  let prev = s.height(0, 0), worst = 0;
  for (let x = .01; x < 8; x += .01) { const h = s.height(x, .4); worst = Math.max(worst, Math.abs(h - prev)); prev = h; }
  assert.ok(worst < .004, `largest 1 cm step ${worst}`);
  near(createWalkSurface([road()], flat).height(0, 0), .12, 1e-12);
});

test('overlapping ribbons: the highest drawn surface wins', () => {
  const a = road(), b = { points: [[20, -20], [20, 20]], width: 4, bank: 1.5, options: { columns: 16, lift: .14, water: true }, layer: 'ice' };
  const both = createWalkSurface([a, b], flat), sa = createWalkSurface([a], flat), sb = createWalkSurface([b], flat);
  for (const [x, z] of [[20, 0], [20.7, 1.1], [21.9, -2.5], [20, 4.3], [10, 0], [20, 12]]) {
    near(both.height(x, z), Math.max(sa.height(x, z), sb.height(x, z)), 1e-12, `${x},${z}`);
  }
  near(both.height(20, 12), .14 - .02, 1e-12);
});

test('curb pieces: top .24 m above the ground at their ends, sloping between them, ribbon elsewhere', () => {
  const curbs = [{ pts: [[10, -3.3], [11, -3.3], [12, -3.3]] }];
  const s = createWalkSurface([road()], slope, { curbs });
  near(s.height(10.5, -3.3), slope(10.5, -3.3) + CURB.top, 1e-12);
  // Was the ground at the piece middle (a level box, a step at every joint on a slope).
  near(s.height(11.2, -3.3 + .11), slope(11.2, -3.3) + CURB.top, 1e-12);
  near(s.height(10.999, -3.3), s.height(11.001, -3.3), 1e-4);
  assert.ok(s.height(11.2, -3.3 + .13) < s.height(11.2, -3.3));
  assert.equal(s.stats().pieces, 2);
  // Live prints: on the curb top no print, beside it (the ribbon) the road's own rule.
  assert.ok(s.height.onPiece(10.5, -3.3));
  assert.equal(s.height.onPiece(11.2, -3.3 + .13), false);
});

test('mitred bend and the corner / lane layers stay continuous and above the ground', () => {
  const bend = { points: [[0, 0], [20, 0], [34, 14]], width: 7, bank: 1.9, options: { columns: 16 }, layer: 'verge' };
  const lane = { points: [[20, 0], [20, 12]], width: 6, bank: 1.5, options: { columns: 20, fadeStart: 4, fadeEnd: 4 }, layer: 'lane' };
  const corner = { points: [[0, 6], [10, 6]], width: 6.4, bank: .6, options: { columns: 16, fadeStart: 2, fadeEnd: 2 }, layer: 'corner' };
  const s = createWalkSurface([bend, lane, corner], flat);
  let worst = 0;
  for (const [x0, z0, dx, dz] of [[19, -6, 0, .01], [14, 4, .01, .01], [1, 2, .01, 0]]) {
    let prev = s.height(x0, z0);
    for (let k = 1; k < 1200; k++) { const h = s.height(x0 + dx * k, z0 + dz * k); assert.ok(h >= 0); worst = Math.max(worst, Math.abs(h - prev)); prev = h; }
  }
  assert.ok(worst < .02, `largest step ${worst}`);
  near(s.height(20, -1.5), .1 + .02 * (1 - (1.5 / 3.5) ** 2), .01);
});
