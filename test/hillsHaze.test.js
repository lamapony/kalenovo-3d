import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS } from '../src/atmosphere.js';
import { aerialAmount, hazeDensity } from '../src/haze.js';

// The hills round: only the winter afternoon's haze changed.
test('sunset, night and summer keep their haze', () => {
  assert.deepEqual(
    Object.fromEntries(['sunset', 'night', 'summer'].map(k => [k, [LOOKS[k].aerial, LOOKS[k].fogDensity, LOOKS[k].valleyMist, LOOKS[k].fogGlow, LOOKS[k].fogAloft, LOOKS[k].fogPower, LOOKS[k].fogSky]])),
    {
      sunset: [[.2, .16, .4], 1 / 6000, .16, undefined, undefined, undefined, undefined],
      night: [[.008, .012, .03], 1 / 5000, .14, undefined, undefined, undefined, undefined],
      summer: [[.72, .86, 1.12], 1 / 1800, .04, .25, 1 / 6500, undefined, undefined],
    });
  for (const k of ['sunset', 'night']) for (const d of [500, 3000, 7000]) assert.equal(aerialAmount(LOOKS[k], d), 1 - Math.exp(-d * LOOKS[k].fogDensity));
});

test('winter afternoon: woods 1 to 3 km crisp, far ranges step back', () => {
  const look = LOOKS.afternoon, at = d => aerialAmount(look, d, hazeDensity(look, 12));
  assert.ok(at(1000) < .01 && at(3000) < .1, `${at(1000)} ${at(3000)}`);
  assert.ok(at(6000) > .25 && at(7000) > .45, `${at(6000)} ${at(7000)}`);
  for (let d = 500; d < 7500; d += 500) assert.ok(at(d + 500) > at(d)); // each range paler than the one before
});
