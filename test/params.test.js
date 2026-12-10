import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultQuality, dogPlays, parseParams } from '../src/params.js';

test('defaults: WebGPU preferred, high quality, no debug', () => {
  assert.deepEqual(parseParams(''), { forceWebGL: false, quality: 'high', debug: false, camera: null, tod: 'afternoon', view: null, nohud: false, toneMapping: 'aces', season: 'winter', fov: null, life: 1, player: 'dog', lifeDensity: 1, lifeSeed: 1, lifeFreeze: null, sound: 1, lifeDebug: null, dogModel: 'glb', capture: false });
});

test('life switches validate values and clamp density', () => {
  const p = parseParams('?life=1&player=dog&lifeDensity=1.5&lifeSeed=-12&lifeFreeze=0&sound=0');
  assert.deepEqual([p.life, p.player, p.lifeDensity, p.lifeSeed, p.lifeFreeze, p.sound], [1, 'dog', 1.5, -12, 0, 0]);
  assert.equal(parseParams('?player=walker').player, 'walker');
  assert.equal(parseParams('?lifeDensity=-3').lifeDensity, 0);
  assert.equal(parseParams('?lifeDensity=3').lifeDensity, 2);
  assert.equal(parseParams('?lifeFreeze=2.5').lifeFreeze, 2.5);
  const bad = parseParams('?life=maybe&player=cat&lifeDensity=&lifeSeed=1.5&lifeFreeze=-1&sound=yes');
  assert.deepEqual([bad.life, bad.player, bad.lifeDensity, bad.lifeSeed, bad.lifeFreeze, bad.sound], [1, 'dog', 1, 1, null, 1]);
  assert.equal(parseParams('?lifeDensity=Infinity&lifeSeed=abc&lifeFreeze=NaN').lifeDensity, 1);
  assert.equal(parseParams('?lifeDensity=Infinity&lifeSeed=abc&lifeFreeze=NaN').lifeSeed, 1);
  assert.equal(parseParams('?lifeDensity=Infinity&lifeSeed=abc&lifeFreeze=NaN').lifeFreeze, null);
});

test('life is on by default on every device, ?life=0 turns it off', () => {
  const envs = [{}, { coarse: true, screenMin: 390 }, { coarse: true, screenMin: 820 }, { coarse: false, screenMin: 390 }, { coarse: true, screenMin: 1024 }, { coarse: false, screenMin: 1440 }];
  for (const env of envs) {
    assert.equal(parseParams('', env).life, 1, JSON.stringify(env));
    assert.equal(parseParams('?life=0', env).life, 0, JSON.stringify(env));
  }
  assert.equal(parseParams('', { coarse: true, screenMin: 390 }).quality, 'low');
  for (const off of ['0', 'false', 'no', 'off', 'FALSE', 'No']) assert.equal(parseParams(`?life=${off}`).life, 0, off);
  for (const on of ['1', 'true', 'yes', '', '2']) assert.equal(parseParams(`?life=${on}`).life, 1, on);
  assert.equal(parseParams('?life').life, 1);
});

test('?life=0 keeps the other life switches as parsed', () => {
  const p = parseParams('?life=0&player=dog&lifeDensity=2&lifeSeed=7&lifeFreeze=3&sound=0&lifeDebug=lanes');
  assert.deepEqual([p.life, p.player, p.lifeDensity, p.lifeSeed, p.lifeFreeze, p.sound, p.lifeDebug], [0, 'dog', 2, 7, 3, 0, 'lanes']);
  const d = parseParams('?player=dog&lifeDensity=0.5');
  assert.deepEqual([d.life, d.player, d.lifeDensity], [1, 'dog', 0.5]);
});

test('the dog is the player on the plain link; ?player=walker gives the human walker', () => {
  const envs = [{}, { coarse: true, screenMin: 390 }, { coarse: false, screenMin: 1440 }];
  for (const env of envs) {
    const plain = parseParams('', env);
    assert.equal(plain.player, 'dog', JSON.stringify(env));
    assert.equal(dogPlays(plain), true, JSON.stringify(env));
    const walker = parseParams('?player=walker', env);
    assert.equal(walker.player, 'walker');
    assert.equal(dogPlays(walker), false);
  }
  for (const q of ['?quality=low', '?webgl=1', '?debug=1', '?lifeFreeze=20', '?season=summer', '?lifeDensity=2', '?player=', '?player=Walker', '?player=cat']) {
    assert.equal(parseParams(q).player, 'dog', q);
    assert.equal(dogPlays(parseParams(q)), true, q);
  }
  assert.equal(parseParams('?player=dog').player, 'dog');
  assert.equal(parseParams('?player=walker&quality=low').player, 'walker');
});

test('?life=0 has no dog: the walker, also with an explicit ?player=dog', () => {
  assert.equal(parseParams('?life=0').player, 'walker');
  assert.equal(dogPlays(parseParams('?life=0')), false);
  assert.equal(dogPlays(parseParams('?life=off&player=dog')), false);
  assert.equal(dogPlays(parseParams('?life=0&player=walker')), false);
});

test('inspection cameras keep the walker unless ?player=dog: ?view= presets hide an explicit dog, ?cam= places it', () => {
  for (const q of ['?view=street', '?view=bird', '?cam=1,2,90,-10,50', '?cam=ll:51.7,107.2,N,0,1.6', '?view=street&cam=1,2']) {
    assert.equal(parseParams(q).player, 'walker', q);
    assert.equal(dogPlays(parseParams(q)), false, q);
  }
  // An unknown ?view= is no preset: the dog stays the default.
  assert.equal(parseParams('?view=top').player, 'dog');
  const street = parseParams('?view=street&player=dog');
  assert.equal(street.player, 'dog');
  assert.equal(dogPlays(street), false);
  assert.equal(dogPlays(parseParams('?view=bird&player=dog')), false);
  assert.equal(dogPlays(parseParams('?cam=1,2,90&player=dog')), true);
  assert.equal(dogPlays(parseParams('?view=street&cam=1,2&player=dog')), true);
});

test('switches', () => {
  const p = parseParams('?webgl=1&quality=low&debug=1');
  assert.equal(p.forceWebGL, true);
  assert.equal(p.quality, 'low');
  assert.equal(p.debug, true);
  assert.equal(parseParams('?webgl=0').forceWebGL, false);
  assert.equal(parseParams('?quality=ultra').quality, 'high');
});

test('inspection camera', () => {
  assert.deepEqual(parseParams('?cam=1,2,90,-10,50').camera, { x: 1, z: 2, yaw: 90, pitch: -10, height: 50 });
  assert.deepEqual(parseParams('?cam=1,2').camera, { x: 1, z: 2, yaw: 0, pitch: 0, height: 1.7 });
  assert.equal(parseParams('?cam=a,b').camera, null);
});

test('time of day, named views, clean screenshots, tone mapping', () => {
  assert.equal(parseParams('?tod=sunset').tod, 'sunset');
  assert.equal(parseParams('?tod=night').tod, 'night');
  assert.equal(parseParams('?tod=noon').tod, 'afternoon');
  assert.equal(parseParams('?view=street').view, 'street');
  assert.equal(parseParams('?view=bird').view, 'bird');
  assert.equal(parseParams('?view=moon').view, null);
  assert.equal(parseParams('?nohud=1').nohud, true);
  assert.equal(parseParams('?nohud').nohud, true);
  assert.equal(parseParams('?tm=agx').toneMapping, 'agx');
});

test('season and field of view', () => {
  assert.equal(parseParams('?season=summer').season, 'summer');
  assert.equal(parseParams('?season=autumn').season, 'winter');
  assert.equal(parseParams('').season, 'winter');
  assert.equal(parseParams('?fov=58.3').fov, 58.3);
  assert.equal(parseParams('?fov=5').fov, null);
  assert.equal(parseParams('?fov=abc').fov, null);
  assert.equal(parseParams('?fov=200').fov, null);
});

test('street imagery camera ?cam=ll:', () => {
  assert.deepEqual(parseParams('?cam=ll:51.7546363,107.1180287,N,0,2.5').camera, { lat: 51.7546363, lon: 107.1180287, side: 'N', yaw: null, pitch: 0, height: 2.5 });
  assert.deepEqual(parseParams('?cam=ll:51.75,107.11,s').camera, { lat: 51.75, lon: 107.11, side: 'S', yaw: null, pitch: 0, height: 1.7 });
  assert.deepEqual(parseParams('?cam=ll:51.75,107.11,45,-3,2').camera, { lat: 51.75, lon: 107.11, side: null, yaw: 45, pitch: -3, height: 2 });
  assert.equal(parseParams('?cam=ll:91,107,N').camera, null);
  assert.equal(parseParams('?cam=ll:51.7,x,N').camera, null);
});

test('lane graph debug view switch', () => {
  assert.equal(parseParams('?lifeDebug=lanes').lifeDebug, 'lanes');
  assert.equal(parseParams('?lifeDebug=lanes').life, 1);
  assert.deepEqual([parseParams('?life=0&lifeDebug=lanes').life, parseParams('?life=0&lifeDebug=lanes').lifeDebug], [0, 'lanes']);
  assert.equal(parseParams('?life=1&lifeDebug=lanes').lifeDebug, 'lanes');
  assert.equal(parseParams('?lifeDebug=cars').lifeDebug, null);
  assert.equal(parseParams('?lifeDebug=').lifeDebug, null);
  assert.equal(parseParams('?lifeDebug').lifeDebug, null);
  assert.equal(parseParams('?lifeDebug=LANES').lifeDebug, null);
});

test('quality: narrow touch screens default to low, ?quality still wins', () => {
  const phone = { coarse: true, screenMin: 390 };
  assert.equal(defaultQuality(phone), 'low');
  assert.equal(defaultQuality({ coarse: true, screenMin: 820 }), 'low');
  assert.equal(defaultQuality({ coarse: true, screenMin: 1024 }), 'high');
  assert.equal(defaultQuality({ coarse: false, screenMin: 390 }), 'high');
  assert.equal(defaultQuality(), 'high');
  assert.equal(parseParams('', phone).quality, 'low');
  assert.equal(parseParams('?quality=high', phone).quality, 'high');
  assert.equal(parseParams('?quality=low', { coarse: false, screenMin: 1440 }).quality, 'low');
  assert.equal(parseParams('?quality=ultra', phone).quality, 'low');
  assert.equal(parseParams('', { coarse: false, screenMin: 900 }).quality, 'high');
});
