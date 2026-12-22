import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paintTint, hexLinear, linearLch } from '../src/village/kit/paint.js';

test('paintTint: light paints with a colour go in darker, same hue, at least the same saturation', () => {
  for (const hex of ['#e2b430', '#e8d4b0', '#e2703a', '#9cc0d8', '#42b2a8']) {
    const a = hexLinear(hex), b = paintTint(hex), [La, Ca, ha] = linearLch(a), [Lb, Cb, hb] = linearLch(b);
    const ya = .2126 * a[0] + .7152 * a[1] + .0722 * a[2], yb = .2126 * b[0] + .7152 * b[1] + .0722 * b[2];
    assert.ok(yb / ya >= .38 && yb / ya <= .71, `${hex} linear ratio ${yb / ya}`);
    assert.ok(Math.abs(hb - ha) < 5, `${hex} hue ${ha} -> ${hb}`);
    assert.ok(Cb / Lb >= Ca / La, `${hex} saturation`);
  }
  // The lighter the paint, the stronger: the peach darker by share than the yellow.
  const r = h => { const a = hexLinear(h), b = paintTint(h); return (b[0] + b[1] + b[2]) / (a[0] + a[1] + a[2]); };
  assert.ok(r('#e8d4b0') < r('#e2b430'));
});

test('paintTint: white, grey and dark paints stay', () => {
  for (const hex of ['#e6e6e0', '#f0efe8', '#dcdcd6', '#808080', '#2f84b6', '#1d7a2d', '#1c5a7c', '#000000']) {
    assert.deepEqual(paintTint(hex), hexLinear(hex), hex);
  }
});
