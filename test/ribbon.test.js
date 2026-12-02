import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { ribbonProfile, ribbonVertices } from '../src/ribbon.js';
import { createPaths, mainStreetLift } from '../src/paths.js';
import { setSeason } from '../src/season.js';

// Materials only need texture objects in node (no image decoding).
THREE.TextureLoader.prototype.load = () => new THREE.Texture();

const meta = { centerLat: 51.75, centerLon: 107.11, metersPerDegLat: 111320, metersPerDegLon: 68906.5, halfSizeM: 1000 };
const ll = ([x, z]) => [meta.centerLon + x / meta.metersPerDegLon, meta.centerLat - z / meta.metersPerDegLat];
const way = (pts, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: pts.map(ll) } });
// A bent residential road with a free end, and a stream crossing it.
const features = [
  way([[-40, 0], [0, 0], [25, 18]], { layer: 'road', highway: 'residential' }),
  way([[5, -30], [5, 30]], { layer: 'waterway', waterway: 'stream' }),
];
const ground = (x, z) => .03 * x - .02 * z + .5 * Math.sin(x / 9);

test('profile: track crown, winter lip, summer lip, water', () => {
  setSeason('winter');
  assert.equal(ribbonProfile(0, 3, 1.9, false), .02);
  assert.equal(ribbonProfile(3, 3, 1.9, false), 0);
  assert.ok(Math.abs(ribbonProfile(3.95, 3, 1.9, false) - .17 * .875) < 1e-12);
  assert.equal(mainStreetLift(5.95), .1 + ribbonProfile(5.95, 5, 1.9, false));
  setSeason('summer');
  assert.ok(Math.abs(ribbonProfile(4, 3, 2, false) - .08) < 1e-12);
  setSeason('winter');
  assert.equal(ribbonProfile(1, 3, 1, true), -.02);
});

for (const name of ['winter', 'summer']) {
  test(`drawn ribbons (${name}) are the shared vertex grid, bit for bit in float32`, () => {
    setSeason(name);
    const paths = createPaths(features, meta, ground);
    const geometries = [...new Set(paths.group.children.map(m => m.geometry))];
    assert.equal(geometries.length, 2);
    for (const line of paths.lines) {
      const water = line.kind === 'water', bank = water ? 1.6 : name === 'summer' ? 1.5 : 1.9;
      // Both ends are free: they fade out over max(3, 0.8 width) metres.
      const fadeLen = Math.max(3, line.width * .8);
      const v = ribbonVertices(line.points, line.width, bank, ground, { water, columns: water ? 12 : 16, lift: water ? .14 : .1, fadeStart: fadeLen, fadeEnd: fadeLen });
      const drawn = geometries.find(g => g.attributes.position.count === v.pos.length / 3);
      assert.ok(drawn, `${line.kind} geometry`);
      const p = drawn.attributes.position.array;
      for (let i = 0; i < v.pos.length; i++) assert.equal(p[i], Math.fround(v.pos[i]));
      const fade = drawn.attributes.fade.array;
      for (let i = 0; i < v.rows; i++) assert.equal(fade[i * (v.columns + 1)], Math.fround(v.fades[i]));
    }
    setSeason('winter');
  });
}
