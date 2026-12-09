import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { birdView, clearance, streetView, yawTowards, STREET_NAME } from '../src/views.js';
import { streetLines, nearestOnLines } from '../src/village/passports.js';
import { MAIN_STREET_WIDTH, inRect, wayLines } from '../src/village/plan.js';
import * as world from './actorsWorld.js';
import { parseHeightmap } from '../src/heightfield.js';

const load = file => readFileSync(new URL(`../public/data/${file}`, import.meta.url));
const meta = JSON.parse(load('meta.json'));
const dem = JSON.parse(load('dem-info.json'));
const osm = JSON.parse(load('osm.geojson'));

test('yaw convention matches controls: forward = (-sin yaw, -cos yaw)', () => {
  assert.ok(Math.abs(yawTowards([0, 0], [0, -10])) < 1e-9); // north
  assert.ok(Math.abs(yawTowards([0, 0], [10, 0]) + 90) < 1e-9); // east
});

test('street view stands on the verge beside улица Толстихина at x = 0 and looks east along it', () => {
  const v = streetView(osm.features, meta);
  assert.ok(v, 'street found');
  assert.equal(v.axis[0], 0);
  assert.ok(Math.abs(v.axis[1] - 172.4) < 1, `axis z ${v.axis[1]}`);
  assert.equal(v.height, 1.6);
  // Half the 10 m street plus 1.5 m off its axis, square to it.
  const off = [v.x - v.axis[0], v.z - v.axis[1]];
  assert.ok(Math.abs(Math.hypot(...off) - (MAIN_STREET_WIDTH / 2 + 1.5)) < 1e-9);
  // The first vertex 300 m or more down the road is the bend at about (482, 415).
  assert.ok(Math.abs(v.target[0] - 482) < 1 && Math.abs(v.target[1] - 415.3) < 1, `target ${v.target}`);
  const rad = v.yaw * Math.PI / 180, dir = [-Math.sin(rad), -Math.cos(rad)];
  const len = Math.hypot(482 - v.axis[0], 415.3 - v.axis[1]);
  assert.ok(Math.abs(dir[0] - (482 - v.axis[0]) / len) < .01 && Math.abs(dir[1] - (415.3 - v.axis[1]) / len) < .01);
  const { dir: along } = nearestOnLines(v.axis[0], v.axis[1], streetLines(osm.features, meta, STREET_NAME));
  assert.ok(Math.abs(off[0] * along[0] + off[1] * along[1]) < 1e-6, 'sideways, not along the street');
});

test('street view as main.js builds it: off the road, on walkable ground, clear of houses and fences, on the freer verge', () => {
  const { osm: aligned, meta: m, rects, fences } = world;
  const v = streetView(aligned.features, m, { rects, fences });
  const lines = streetLines(aligned.features, m, STREET_NAME);
  const fromAxis = nearestOnLines(v.x, v.z, lines).distance;
  assert.ok(fromAxis >= MAIN_STREET_WIDTH / 2 + 1 && fromAxis <= MAIN_STREET_WIDTH / 2 + 3, `from the axis ${fromAxis}`);
  // Off every drawn road (beside it on the verge), inside the walkable map.
  for (const line of wayLines(aligned.features, m)) {
    const edge = nearestOnLines(v.x, v.z, [line.points]).distance - line.width / 2;
    assert.ok(edge >= 1, `${line.name ?? line.highway}: ${edge.toFixed(2)} m from its edge`);
  }
  assert.ok(Math.abs(v.x) < m.halfSizeM - 12 && Math.abs(v.z) < m.halfSizeM - 12);
  // The walker (radius .35, house margin .45) fits there.
  assert.equal(rects.some(r => inRect(v.x, v.z, r, .8)), false);
  assert.ok(clearance(v.x, v.z, { fences }) > 1);
  // The other verge is closer to houses or fences.
  const mirror = [2 * v.axis[0] - v.x, 2 * v.axis[1] - v.z];
  assert.ok(clearance(v.x, v.z, { rects, fences }) >= clearance(...mirror, { rects, fences }));
  // Still looking along the street.
  const rad = v.yaw * Math.PI / 180, { dir } = nearestOnLines(v.axis[0], v.axis[1], lines);
  assert.ok(Math.abs(-Math.sin(rad) * dir[0] - Math.cos(rad) * dir[1]) > .99);
});

test('clearance: 0 inside a house, distance to the nearest wall or fence outside', () => {
  const rects = [{ x: 0, z: 0, w: 4, d: 2, angle: Math.PI / 2 }], fences = [{ a: [10, -5], b: [10, 5] }];
  assert.equal(clearance(0, 1.5, { rects }), 0);
  assert.ok(Math.abs(clearance(3, 0, { rects }) - 2) < 1e-9);
  assert.ok(Math.abs(clearance(7, 0, { rects, fences }) - 3) < 1e-9);
  assert.equal(clearance(7, 0), Infinity);
});

test('bird view is 120-180 m up, looking down towards the highest DEM sample', () => {
  const buffer = load(dem.far.file);
  const far = parseHeightmap(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), dem.far.gridSize);
  const v = birdView(far, dem.far);
  assert.ok(v.height >= 120 && v.height <= 180);
  assert.ok(v.pitch < -15 && v.pitch > -35);
  assert.ok(Math.abs(v.peakElevation - dem.far.max) < 1e-3);
  // The camera sits on the village side, facing the peak.
  const rad = v.yaw * Math.PI / 180, dir = [-Math.sin(rad), -Math.cos(rad)];
  const to = [v.target[0] - v.x, v.target[1] - v.z], len = Math.hypot(...to);
  assert.ok(dir[0] * to[0] / len + dir[1] * to[1] / len > .999);
  assert.ok(Math.hypot(v.x, v.z) < 400);
});
