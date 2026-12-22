import test from 'node:test';
import assert from 'node:assert/strict';
import { cardColor, CARD_TWIG, OLD_TWIG } from '../src/village/kit/yardBuild.js';

const o = { cx: 0, cy: 2, cz: 0, rh: 1.5, rv: 1 };
const card = (x, y) => ({ p: [x, y, 0], d: [0, 1, 0], h: 0, s: [1, 0, 0], w: .2 });

test('twig cards: darker in the heart and at the foot, own tones, some pale old twigs', () => {
  const heart = [], rim = [];
  let old = 0;
  for (let i = 0; i < 600; i++) {
    const a = cardColor(card(0, 2), i, 17, o, false), b = cardColor(card(1.45, 2.1), i, 17, o, false);
    if (a === OLD_TWIG) { old++; continue; }
    heart.push(a[0] / CARD_TWIG[0]); rim.push(b[0] / CARD_TWIG[0]);
  }
  const mean = v => v.reduce((s, x) => s + x, 0) / v.length;
  assert.ok(Math.abs(mean(heart) - .4) < .05 && Math.abs(mean(rim) - 1) < .08, `${mean(heart)} ${mean(rim)}`);
  assert.ok(Math.min(...rim) < .8 && Math.max(...rim) > 1.2, 'own tone .75..1.25');
  assert.ok(old > 600 / 12 * .6 && old < 600 / 12 * 1.4, `old ${old}`);
  const foot = cardColor(card(1.2, 1.05), 3, 17, o, false);
  assert.ok(foot === OLD_TWIG || foot[0] < CARD_TWIG[0] * .6, 'foot dark');
});

test('lower third of shrubs and clumps loses about a third of its cards, nothing above', () => {
  let low = 0, high = 0;
  for (let i = 0; i < 900; i++) {
    if (!cardColor(card(.5, 1.3), i, 5, o, true)) low++;
    if (!cardColor(card(.5, 2.4), i, 5, o, true)) high++;
    assert.ok(cardColor(card(.5, 1.3), i, 5, o, false), 'trees keep all');
  }
  assert.ok(low > 900 * .27 && low < 900 * .41, `low ${low}`);
  assert.equal(high, 0);
});

test('greyer twig hue: chroma well below the old brown', () => {
  const c = CARD_TWIG.map(v => v ** (1 / 2.2));
  assert.ok(Math.max(...c) - Math.min(...c) < .04);
});
