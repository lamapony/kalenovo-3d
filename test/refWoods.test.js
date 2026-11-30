import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REF_WOODS, REF_WOOD_BIRCH } from '../src/refWoods.js';
import { toLocal, pointInRing, segmentDistanceSq } from '../src/geo.js';

const meta = JSON.parse(readFileSync(new URL('../public/data/meta.json', import.meta.url)));
const osm = JSON.parse(readFileSync(new URL('../public/data/osm.geojson', import.meta.url)));
const street = osm.features.filter(f => f.properties.name === 'улица Толстихина')
  .map(f => f.geometry.coordinates.map(p => toLocal(...p, meta)));

test('ref woods are simple rings of known kinds inside the near tile', () => {
  assert.ok(REF_WOODS.length > 0);
  for (const w of REF_WOODS) {
    assert.ok(w.kind in REF_WOOD_BIRCH, w.name);
    assert.ok(w.ring.length >= 3, w.name);
    for (const [x, z] of w.ring) assert.ok(Math.abs(x) <= meta.halfSizeM && Math.abs(z) <= meta.halfSizeM, `${w.name} ${x},${z}`);
  }
});

test('ref woods keep at least 80 m off улица Толстихина (plots sit between)', () => {
  for (const w of REF_WOODS) for (const line of street) for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i], len = Math.hypot(bx - ax, bz - az);
    for (let d = 0; d <= len; d += 5) {
      const x = ax + (bx - ax) * d / len, z = az + (bz - az) * d / len;
      assert.ok(!pointInRing(x, z, w.ring), `${w.name} covers the street at ${x | 0},${z | 0}`);
    }
    for (const [x, z] of w.ring) assert.ok(segmentDistanceSq(x, z, line[i - 1], line[i]) >= 80 * 80, `${w.name} vertex ${x},${z} too close`);
  }
});
