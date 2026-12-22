import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  snowFillColor, snowFillStrength, groundView, sunMask, shadeLift, snowFillAmount, SHADE_LIFT, SHADE_KNEE,
} from '../src/village/snowFill.js';
import { LOOKS } from '../src/atmosphere.js';

const lum = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];

test('fill strength by season and sun height: full by day, less at dusk, none at night or in summer', () => {
  assert.equal(snowFillStrength(12, false), 1);
  const dusk = snowFillStrength(1, false);
  assert.ok(dusk > 0 && dusk < 1);
  assert.equal(snowFillStrength(-10, false), 0);
  assert.equal(snowFillStrength(12, true), 0);
});

test('face direction: none facing up, full on walls and faces looking down', () => {
  assert.equal(groundView(1), 0);
  assert.equal(groundView(0), 1);
  assert.equal(groundView(-1), 1);
  assert.ok(groundView(.5) > 0 && groundView(.5) < 1);
});

test('faces turned to the sun keep most of their look', () => {
  assert.equal(sunMask(-.5), 1);
  assert.equal(sunMask(0), 1);
  assert.ok(Math.abs(sunMask(.9) - .2) < 1e-9);
  assert.ok(sunMask(.1) > sunMask(.2));
});

test('the lift raises the dark shade several times, a sunlit wall and white paint barely', () => {
  assert.ok(shadeLift(.006) > 3.5); // log wall in the shade
  assert.ok(shadeLift(.11) < 1.3); // white casing in the shade
  assert.ok(shadeLift(1) < 1.001); // sunlit snow, white walls
  assert.equal(shadeLift(.006, 0), 1);
});

test('the lifted value keeps rising with the light (no inversions, no grey veil at black)', () => {
  assert.ok(SHADE_LIFT < 3);
  let prev = -1;
  for (let i = 0; i <= 4000; i++) {
    const x = i / 4000 * SHADE_KNEE * 20;
    const y = x * shadeLift(x);
    assert.ok(y >= prev, `falls at ${x}`);
    prev = y;
  }
  assert.equal(0 * shadeLift(0), 0);
});

test('fill colour: luminance 1, cool like the snow in the shade, with some of the sun', () => {
  const day = snowFillColor(LOOKS.afternoon), dusk = snowFillColor(LOOKS.sunset);
  assert.ok(Math.abs(lum(day) - 1) < 1e-9 && Math.abs(lum(dusk) - 1) < 1e-9);
  assert.ok(day[2] > day[0] && dusk[2] > dusk[0]);
  const skyOnly = snowFillColor({ hemi: [LOOKS.afternoon.hemi[0]], light: LOOKS.afternoon.hemi[0] });
  assert.ok(day[0] / day[2] > skyOnly[0] / skyOnly[2]); // a little of the sun's warmth
});

test('amount for a face combines sun height, direction and sun mask', () => {
  const sun = [0, .2, -.98];
  const shadeWall = snowFillAmount([0, 0, 1], { elevation: 12, sunDirection: sun, summer: false });
  const sunWall = snowFillAmount([0, 0, -1], { elevation: 12, sunDirection: sun, summer: false });
  const roof = snowFillAmount([0, 1, 0], { elevation: 12, sunDirection: sun, summer: false });
  assert.equal(shadeWall, 1);
  assert.ok(sunWall < .25);
  assert.equal(roof, 0);
  assert.equal(snowFillAmount([0, 0, 1], { elevation: -12, sunDirection: sun, summer: false }), 0);
  assert.equal(snowFillAmount([0, 0, 1], { elevation: 12, sunDirection: sun, summer: true }), 0);
});
