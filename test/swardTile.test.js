import test from 'node:test';
import assert from 'node:assert/strict';
import { bakeSwardTile, coverBias, tileCover, SWARD_TILE_M, SWARD_RANGE } from '../src/swardTile.js';
import { hexTilingJS } from '../src/hexTile.js';
import { plotShapes, rasterizeMask, maskBounds, PLOT_IN, PLOT_BAND } from '../src/village/kit/groundMask.js';

const tile = bakeSwardTile({ size: 256 });

test('sward tile: deterministic, seamless, hummocks of a few cm', () => {
  const again = bakeSwardTile({ size: 256 });
  assert.deepEqual(again.data, tile.data);
  const { data, size } = tile;
  // Seamless: the step across the wrap is no larger than steps inside the tile.
  let wrap = 0, inner = 0;
  for (let y = 0; y < size; y++) {
    wrap += Math.abs(data[(y * size + size - 1) * 4] - data[(y * size) * 4]);
    inner += Math.abs(data[(y * size + 100) * 4] - data[(y * size + 101) * 4]);
  }
  assert.ok(wrap < inner * 2.5 + size * 2, `wrap ${wrap} inner ${inner}`);
  let max = 0;
  for (let k = 0; k < size * size; k++) max = Math.max(max, data[k * 4] / 255 * SWARD_RANGE);
  assert.ok(max > .04 && max <= SWARD_RANGE, `max height ${max}`);
});

test('sward tile: the bias gives the share of snow asked for', () => {
  for (const share of [.81, .88, .95]) {
    const bias = coverBias(tile, share);
    let c = 0, n = 0;
    for (let z = 0; z < SWARD_TILE_M; z += .02) for (let x = 0; x < SWARD_TILE_M; x += .02) { c += tileCover(tile, x, z, bias); n++; }
    assert.ok(Math.abs(c / n - share) < .04, `${share}: ${c / n}`);
  }
});

test('sward tile: the slow field has patches, not one level', () => {
  const { data, size } = tile;
  let lo = 0, hi = 0;
  for (let k = 0; k < size * size; k++) { const g = data[k * 4 + 1]; if (g < 90) lo++; if (g > 165) hi++; }
  assert.ok(lo > size * size * .05 && hi > size * size * .05);
});

test('hexTilingJS: weights sum to one, offsets in a unit square', () => {
  for (const [u, v] of [[0, 0], [1.3, -2.7], [40.1, 17.9]]) {
    const t = hexTilingJS(u, v, { cell: .55 });
    assert.ok(Math.abs(t[2] + t[5] + t[8] - 1) < 1e-9);
    for (let i = 0; i < 9; i += 3) assert.ok(t[i] - u >= 0 && t[i] - u < 1 && t[i + 1] - v >= 0 && t[i + 1] - v < 1);
  }
});

test('plot mask: PLOT_IN inside a plot, a band up to PLOT_BAND round it, 0 beyond, under a track', () => {
  const rect = { x: 0, z: 0, w: 10, d: 10, angle: 0 };
  const shapes = [...plotShapes([], [{ rect }]), { x: 0, z: 0, w: 1, d: 20, angle: 0, ch: 2, v: 1, f: .1 }];
  const m = rasterizeMask(shapes, maskBounds(shapes, 4), .25);
  const at = (x, z) => m.data[(Math.floor((z - m.z0) / m.res) * m.width + Math.floor((x - m.x0) / m.res)) * 4 + 2] / 255;
  assert.ok(Math.abs(at(3, 0) - PLOT_IN) < .01);
  assert.ok(at(5.4, 0) > .01 && at(5.4, 0) <= PLOT_BAND + .005);
  assert.equal(at(7.5, 0), 0);
  assert.ok(at(0, 0) > .9);
});
