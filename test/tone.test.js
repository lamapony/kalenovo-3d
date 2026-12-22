import test from 'node:test';
import assert from 'node:assert/strict';
import { TONE_SCALE, toneMappingOf, rendererExposure, acesExposure } from '../src/tone.js';
import { villageDim, VILLAGE_KEEP } from '../src/village/snowFill.js';
import { glassGain, dayLamp, LAMP_DAY } from '../src/village/glass.js';
import { lifeGain, coatAlbedoScale } from '../src/life/dog/params.js';

const afternoon = { exposure: 1.7, toneMapping: 'agx', intensity: 8, villageGain: .45, lifeGain: .38 };

test('tone mapping per look: the look\'s own, ?tm= wins, unknown falls back to ACES', () => {
  assert.equal(toneMappingOf(afternoon), 'agx');
  assert.equal(toneMappingOf({ exposure: .95 }), 'aces');
  assert.equal(toneMappingOf(afternoon, 'aces'), 'aces');
  assert.equal(toneMappingOf({ toneMapping: 'filmic' }), 'aces');
});

test('exposure: a look keeps its own; a ?tm= override keeps the tone-mapper input', () => {
  assert.equal(rendererExposure(afternoon), 1.7);
  assert.equal(rendererExposure({ exposure: .95 }), .95);
  const input = tm => rendererExposure(afternoon, tm) * TONE_SCALE[tm];
  assert.ok(Math.abs(input('aces') - input('agx')) < 1e-12);
  assert.ok(Math.abs(input('neutral') - input('agx')) < 1e-12);
});

test('ACES-equivalent exposure: unchanged for ACES looks, the same tone-mapper input under AgX', () => {
  for (const e of [.66, .95, 1.9]) assert.ok(Math.abs(acesExposure({ exposure: e }) - e) < 1e-12);
  assert.ok(Math.abs(acesExposure(afternoon) - 1.7 * .6) < 1e-12);
  // the coat scale reads the same tone-mapper input as before for ACES looks
  assert.equal(coatAlbedoScale({ intensity: 8, exposure: .7 }), Math.max(.15, Math.min(1, (2.96 / (8 * .7 / .6)) ** 1.4)));
});

test('village exposure: gain in the mid tones, 1 for white paint in the sun, rising, 1 without a gain', () => {
  assert.equal(villageDim(.05, .45), .45);
  assert.equal(villageDim(VILLAGE_KEEP[1], .45), 1);
  let last = 0;
  for (let x = 0; x <= 4; x += .05) { const v = villageDim(x, .45); assert.ok(v >= last - 1e-12); last = v; }
  for (const x of [0, .2, 1, 5]) assert.equal(villageDim(x), 1);
  // the lit colour x * dim(x) keeps rising, so no tone inverts
  let prev = 0;
  for (let x = .01; x <= 4; x += .01) { const y = x * villageDim(x, .45); assert.ok(y > prev); prev = y; }
});

test('glass and life gains: eased from the look, 1 for looks without one', () => {
  assert.equal(glassGain(), 1);
  assert.ok(glassGain(.45) > .45 && glassGain(.45) < 1);
  assert.equal(lifeGain({ exposure: .95 }), 1);
  assert.equal(lifeGain(undefined), 1);
  assert.equal(lifeGain(afternoon), .38);
  assert.equal(lifeGain({ lifeGain: 0 }), 1);
});

test('a window lit by day follows the afternoon look: the day glass gain, LAMP_DAY elsewhere', () => {
  assert.equal(dayLamp(), LAMP_DAY);
  assert.equal(dayLamp(afternoon.villageGain), LAMP_DAY * glassGain(afternoon.villageGain));
  // its tone-mapper input stays near the old afternoon's (ACES at exposure .7), not 1.46 x it
  const old = LAMP_DAY * .7 * TONE_SCALE.aces;
  const now = dayLamp(afternoon.villageGain) * rendererExposure(afternoon) * TONE_SCALE.agx;
  assert.ok(Math.abs(now / old - 1) < .15, `day lamp input ratio ${now / old}`);
});
