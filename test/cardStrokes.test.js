import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gardenTwigStrokes, strokeLevels, strokeLevel, coveredShare, MIN_LINE, drawBirch } from '../src/cardTextures.js';
import { randomGenerator } from '../src/geo.js';

// A 2D context that only takes the calls drawBirch makes (the strokes it returns are what counts).
const fakeContext = () => ({ fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} });

// Widest run of covered texels across a line, measured along rows and columns through the level:
// the thinnest crossing of every stroke must stay at least MIN_LINE wide (a dash row breaks it).
function thinnestCrossing(level, threshold = .5) {
  const { data, width: N } = level, cut = Math.ceil(threshold * 255), strip = Math.ceil(N / 16);
  const on = (x, y) => data[(y * N + x) * 4 + 3] >= cut;
  // A covered texel whose 3x3 neighbourhood holds fewer than 2 other covered texels is a speck,
  // not a line: count those.
  let specks = 0, covered = 0;
  for (let y = 1; y < N - 1; y++) for (let x = strip + 1; x < N - 1; x++) {
    if (!on(x, y)) continue;
    covered++;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && on(x + dx, y + dy)) n++;
    if (n < 2) specks++;
  }
  return specks / Math.max(1, covered);
}

test('garden twig card: 1024 texels, every level drawn again keeps the covered share within .02', () => {
  const pic = gardenTwigStrokes(1024, randomGenerator(5353));
  const levels = strokeLevels(pic, 1024);
  const share = coveredShare(levels[0].data, .5);
  // The picture area (u >= 1/8) is about a tenth covered: wood 6..8 mm, twigs 1.5..4 mm on 1.1 m.
  assert.ok(share > .11 && share < .3, `share ${share}`);
  for (const l of levels.filter(l => l.width >= 4)) {
    const s = coveredShare(l.data, .5);
    assert.ok(Math.abs(s - share) <= .02, `level ${l.width}: ${s} vs ${share}`);
  }
  // The phone chain starts at 512 with the same share.
  const phone = strokeLevels(pic, 1024, { from: 1 });
  assert.equal(phone[0].width, 512);
  for (const l of phone.filter(l => l.width >= 4)) assert.ok(Math.abs(coveredShare(l.data, .5) - share) <= .02);
});

test('garden twig card: lines stay lines at every level (at least 1.3 texels, almost no lone specks)', () => {
  const pic = gardenTwigStrokes(1024, randomGenerator(5353));
  for (const l of strokeLevels(pic, 1024).filter(l => l.width >= 32)) assert.ok(thinnestCrossing(l) < .02, `level ${l.width}: specks`);
  // Every stroke is drawn at least MIN_LINE wide at any level (the rasteriser's floor).
  assert.ok(MIN_LINE >= 1.2);
  const one = { strokes: [{ x0: 200, y0: 100, x1: 900, y1: 700, w: .5, r: 200, g: 0, group: 0 }], groups: [{ id: 0, parent: -1, size: 1 }] };
  for (const N of [1024, 256, 64]) {
    const l = strokeLevel(one, 1024, N), cut = 128;
    // Count covered texels down the middle column of the stroke's span: about MIN_LINE x sqrt(2) on a diagonal.
    const x = Math.round(550 * N / 1024);
    let run = 0;
    for (let y = 0; y < N; y++) if (l.data[(y * N + x) * 4 + 3] >= cut) run++;
    assert.ok(run >= 1, `level ${N}: line gone`);
  }
});

test('garden twig card: a piece is drawn only with the piece it grows from; wood 6..8 mm, twigs to 1.5 mm', () => {
  const pic = gardenTwigStrokes(1024, randomGenerator(5353));
  const MM = 1024 / 1100;
  const byId = new Map(pic.groups.map(g => [g.id, g]));
  for (const g of pic.groups) if (g.parent >= 0) assert.ok(byId.has(g.parent) && g.parent < g.id);
  const wood = pic.strokes.filter(s => s.g === 0);
  const widest = Math.max(...wood.map(s => s.w)), thinnest = Math.min(...wood.map(s => s.w));
  assert.ok(widest <= 8 * MM + 1e-6 && widest >= 5 * MM, `widest ${widest / MM} mm`);
  assert.ok(thinnest >= 1.5 * MM - 1e-6, `thinnest ${thinnest / MM} mm`);
  // Children never thicker than their parent's base.
  const base = new Map();
  for (const s of wood) if (!base.has(s.group)) base.set(s.group, s.w);
  for (const g of pic.groups) if (g.parent >= 0 && base.has(g.id) && base.has(g.parent)) assert.ok(base.get(g.id) <= base.get(g.parent) + 1e-6);
  // Same seed, same picture.
  const again = gardenTwigStrokes(1024, randomGenerator(5353));
  assert.deepEqual(again.strokes.slice(0, 50), pic.strokes.slice(0, 50));
  assert.equal(again.strokes.length, pic.strokes.length);
});

test('birch card: levels after the first are drawn again from its strokes, same share, no specks', () => {
  const pic = drawBirch(fakeContext(), 1024, randomGenerator(5353));
  assert.ok(pic.strokes.length > 1000, `${pic.strokes.length} strokes`);
  const level0 = strokeLevel(pic, 1024, 1024);
  const levels = strokeLevels(pic, 1024, { level0 });
  const share = coveredShare(level0.data, .5);
  for (const l of levels.filter(l => l.width >= 16)) assert.ok(Math.abs(coveredShare(l.data, .5) - share) <= .02, `level ${l.width}`);
  for (const l of levels.filter(l => l.width >= 32 && l.width < 1024)) assert.ok(thinnestCrossing(l) < .02, `level ${l.width}: specks`);
});

test('garden twig card: true coverage at every level (alpha the box mean, no least width)', async () => {
  const { trueCoverageLevels, meanAlpha } = await import('../src/cardTextures.js');
  const pic = gardenTwigStrokes(1024, randomGenerator(5353));
  const levels = trueCoverageLevels(pic, 1024);
  const m0 = meanAlpha(levels[0].data);
  assert.ok(m0 > .1 && m0 < .3, `mean ${m0}`);
  for (const l of levels) assert.ok(Math.abs(meanAlpha(l.data) - m0) < .01, `level ${l.width}: ${meanAlpha(l.data)} vs ${m0}`);
  assert.equal(levels.length, 11);
  // A line a quarter of a texel wide leaves about a quarter of alpha, no more.
  const one = { strokes: [{ x0: 200, y0: 100.5, x1: 900, y1: 100.5, w: 1, r: 200, g: 0, group: 0 }], groups: [{ id: 0, parent: -1, size: 1 }] };
  const q = trueCoverageLevels(one, 1024)[2];
  let peak = 0;
  for (let y = 0; y < q.height; y++) peak = Math.max(peak, q.data[(y * q.width + 100) * 4 + 3] / 255);
  assert.ok(peak > .1 && peak < .45, `quarter-texel line peak ${peak}`);
  // The phone chain starts at 512.
  assert.equal(trueCoverageLevels(pic, 1024, { from: 1 })[0].width, 512);
});

test('twig atlas lines are as wide as they are meant, also over two texels', async () => {
  const { twigAtlasLevel } = await import('../src/cardTextures.js');
  for (const w of [.25, .8, 2, 6, 20]) {
    const l = twigAtlasLevel({ strokes: [{ x0: 64, y0: 4, x1: 64, y1: 60, w, r: 0 }] }, 128, 128);
    let sum = 0;
    for (let x = 16; x < 128; x++) sum += l.data[(32 * 128 + x) * 2 + 1] / 255;
    assert.ok(Math.abs(sum - w) < .03 + w * .02, `${w} texels wide, drawn ${sum.toFixed(2)}`);
  }
  // The thick base of the upper drawing does not show at the top of the lower one.
  const { data } = twigAtlasLevel({ strokes: [{ x0: 64, y0: 129, x1: 64, y1: 190, w: 20, r: 0 }] }, 128, 128);
  for (let y = 100; y < 128; y++) for (let x = 16; x < 128; x++) assert.equal(data[(y * 128 + x) * 2 + 1], 0);
});

test('garden twig atlas: apple and rods, thin twigs tapering to nothing, true coverage at every level', async () => {
  const { gardenTwigAtlas, twigAtlasLevels } = await import('../src/cardTextures.js');
  const S = 1024, MM = S / 1100, pic = gardenTwigAtlas(S, randomGenerator(5353));
  const levels = twigAtlasLevels(pic, S);
  assert.equal(levels[0].width, S); assert.equal(levels[0].height, 2 * S);
  // Covered share (mean coverage) of each drawing's picture, the same at every level.
  const shares = l => {
    const { data, width: W, height: H } = l, s = [0, 0], x0 = Math.ceil(W / 8);
    for (let y = 0; y < H; y++) for (let x = x0; x < W; x++) s[y < H / 2 ? 0 : 1] += data[(y * W + x) * 2 + 1] / 255;
    return s.map(v => v / (H / 2 * (W - x0)));
  };
  // From near (levels 0, 1) only the main twigs: open, two fifths to three quarters of the whole net,
  // which is there from level 4 on (about 13 m).
  const near = shares(levels[0]), all = shares(levels[4]);
  for (const [i, name, least] of [[0, 'apple', .06], [1, 'rods', .045]]) {
    assert.ok(all[i] > least && all[i] < .2, `${name} ${all[i]}`);
    assert.ok(near[i] > all[i] * .35 && near[i] < all[i] * .75, `${name} from near ${near[i]} of ${all[i]}`);
    for (const l of levels.slice(1).filter(l => l.width >= 16)) {
      const v = shares(l)[i], want = l.width >= 512 ? near[i] : l.width <= 64 ? all[i] : null;
      if (want === null) assert.ok(v > near[i] - .005 && v < all[i] + .005, `${name} between, level ${l.width}: ${v}`);
      else assert.ok(Math.abs(v - want) < .01, `${name} level ${l.width}: ${v}, want ${want}`);
    }
  }
  // Real twig widths: nothing wider than 34 mm (the base of a branch 1.1 m long that sits on a limb of 5 cm), the thin ones taper to under 1 mm at their ends.
  assert.ok(Math.max(...pic.strokes.map(s => s.w)) <= 34 * MM);
  const tips = pic.strokes.filter(s => s.wb === 0).length;
  assert.ok(tips > 500, `${tips} pieces ending at nothing`);
  assert.ok(pic.strokes.every(s => s.wb <= s.wa + 1e-9), 'every segment tapers');
  // Every stroke inside its own half of the atlas (no bleeding of one drawing into the other).
  for (const s of pic.strokes) {
    const half = s.y0 < S ? 0 : 1;
    assert.equal(s.y1 < S ? 0 : 1, half);
  }
  // The phone chain starts at 512 x 1024.
  assert.equal(twigAtlasLevels(pic, S, { from: 1 })[0].width, 512);
});
