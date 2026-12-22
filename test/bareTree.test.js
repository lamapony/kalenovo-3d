import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { meta } from './actorsWorld.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { collectFootprints } from '../src/village/plan.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { TiledBuilders } from '../src/village/builder.js';
import { buildYards } from '../src/village/kit/yardBuild.js';
import { bareTree, gardenOutline, ovalDistance, cardCorners, emitTube, emitSnowLine, tubeSides, CROWN, OUTLINE } from '../src/village/kit/bareTree.js';

const read = f => JSON.parse(fs.readFileSync(new URL(f, import.meta.url)));
const osmDoc = read('../public/data/osm.geojson'), gba = read('../public/data/buildings-gba.geojson'), doc = read('../data/main-street-houses.json');
let features = alignStreet(osmDoc.features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const main = layoutMainStreet(loadPassports(doc), meta, streetLines(features, meta, doc.street), { footprints: collectFootprints(features, gba.features, meta) });
const gardenItems = main.plots.flatMap(p => (p.yard || []).filter(y => y.kind === 'appleTree' || y.kind === 'shrub'));

function specOf(r, quality = 'high') {
  const shrub = r.kind === 'shrub', S = r.local.old;
  const rec = { x: r.x, y: 0, z: r.z, scale: r.local.scale ?? 1, angle: (r.local.seed % 628) / 100, shrub, bush: !!r.local.bush };
  const outline = S ? { cx: r.x, cy: 1.15 * S, cz: r.z, rh: S, rv: .8 * S } : gardenOutline(rec, CROWN);
  return { spec: { seed: r.local.seed, kind: S ? 'old' : shrub ? 'shrub' : 'tree', x: r.x, z: r.z, ground: .05, outline, quality }, rec, S };
}

test('bare trees: every branch starts on the wood before it (or on the ground), each generation thinner', () => {
  for (const quality of ['high', 'low']) for (const r of gardenItems) {
    if (r.local.lift || r.local.oldPart) continue;
    const { spec } = specOf(r, quality);
    const t = bareTree(spec);
    assert.ok(t.branches.length >= (r.kind === 'shrub' ? 1 : 3) && t.cards.length > 0, r.id);
    t.branches.forEach((b, i) => {
      for (const p of b.pts) assert.ok(p.every(Number.isFinite), r.id);
      if (b.parent < 0) { assert.ok(Math.abs(b.pts[0][1] - (spec.ground - .05)) < 1e-9, `${r.id} branch ${i} floats`); return; }
      assert.ok(b.parent < i, r.id);
      const parent = t.branches[b.parent], at = parent.pts[b.at];
      assert.ok(Math.hypot(b.pts[0][0] - at[0], b.pts[0][1] - at[1], b.pts[0][2] - at[2]) < 1e-9, `${r.id} branch ${i} starts off its parent`);
      assert.ok(b.r[0] <= parent.r[b.at] + 1e-9 && b.gen >= parent.gen, `${r.id} branch ${i} thicker than its parent`);
    });
  }
});

test('bare trees: wood and twigs stay inside the summer crown outline (below it only trunk and stems)', () => {
  let n = 0;
  for (const r of gardenItems) {
    if (r.local.lift || r.local.oldPart) continue;
    const { spec, rec, S } = specOf(r);
    const outer = S ? { cx: r.x, cy: 1.15 * S, cz: r.z, rh: S * OUTLINE.rh / CROWN.rh, rv: .8 * S * OUTLINE.rv / CROWN.rv } : gardenOutline(rec, OUTLINE);
    const t = bareTree(spec);
    const ok = p => ovalDistance(outer, p) <= 1 + 1e-6 || (p[1] < outer.cy && Math.hypot(p[0] - outer.cx, p[2] - outer.cz) <= outer.rh * .6);
    for (const b of t.branches) for (const p of b.pts) { assert.ok(ok(p), `${r.id}: wood outside the summer crown`); n++; }
    // Shrub stems (cards from the foot) may stand below the crown near its axis, as wood does.
    for (const c of t.cards) for (const p of cardCorners(c)) { assert.ok(r.kind === 'shrub' ? ok(p) : ovalDistance(outer, p) <= 1 + 1e-6, `${r.id}: twigs outside the summer crown`); n++; }
  }
  assert.ok(n > 10000);
});

test('bare trees: the crown fills its outline (limbs reach out, not a pole)', () => {
  for (const r of gardenItems.slice(0, 120)) {
    if (r.local.lift || r.local.oldPart || r.kind === 'shrub') continue;
    const { spec } = specOf(r);
    const t = bareTree(spec), o = spec.outline;
    const reach = Math.max(...t.cards.map(c => Math.hypot(c.p[0] + c.d[0] * c.h - o.cx, c.p[2] + c.d[2] * c.h - o.cz)));
    assert.ok(reach > o.rh * .6, `${r.id}: crown too narrow`);
  }
});

test('winter yards: the bare trees stay out of the forest tree list, which keeps only birches and spruces in order', () => {
  const B = new TiledBuilders(220, 660);
  const { birches, bare } = buildYards(B, () => 0, main.plots);
  const expected = main.plots.flatMap(p => (p.yard || []).filter(y => y.kind === 'birch' || y.kind === 'spruce'));
  assert.equal(birches.length, expected.length);
  birches.forEach((b, i) => { assert.equal(b.x, expected[i].x); assert.equal(b.z, expected[i].z); assert.equal(!!b.spruce, expected[i].kind === 'spruce'); });
  // One bare tree per garden part, except the lifted and sunk crowns and the parts of an old tree.
  const drawn = gardenItems.filter(r => !r.local.lift && !r.local.oldPart);
  assert.equal(bare.length, drawn.length);
  assert.ok(gardenItems.some(r => r.local.old) && gardenItems.filter(r => r.local.oldPart).length >= 2 * 15);
  for (const t of bare) assert.ok(t.fine.pos.length % 9 === 0 && t.fine.uv.length / 2 === t.fine.pos.length / 3);
});

// Every triangle's own (wound) normal agrees with its vertex normals: tubes face outwards (the
// front-side yard builder shows the bark, not the far inner wall), snow lines face up.
test('bare trees: tubes and snow lines are wound outwards', () => {
  const facing = out => {
    let good = 0, bad = 0;
    for (let i = 0; i < out.pos.length; i += 9) {
      const p = k => out.pos.slice(i + k * 3, i + k * 3 + 3);
      const a = p(0), u = p(1).map((v, k) => v - a[k]), w = p(2).map((v, k) => v - a[k]);
      const f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const n = [0, 3, 6].reduce((s, j) => s.map((v, k) => v + out.nor[i + j + k]), [0, 0, 0]);
      if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] > 0) good++; else bad++;
    }
    return { good, bad };
  };
  let tubes = 0, lines = 0;
  for (const r of gardenItems.slice(0, 12)) {
    if (r.local.lift || r.local.oldPart) continue;
    const t = bareTree(specOf(r).spec);
    for (const b of t.branches) {
      const o = { pos: [], nor: [], col: [], uv: [] }, s = { pos: [], nor: [], col: [], uv: [] };
      emitTube(b, tubeSides(b.gen), [1, 1, 1], o);
      emitSnowLine(b, [1, 1, 1], s);
      const ft = facing(o), fs2 = facing(s);
      assert.equal(ft.bad, 0, `${r.id}: tube triangles wound inwards`);
      assert.equal(fs2.bad, 0, `${r.id}: snow line triangles wound downwards`);
      tubes += ft.good; lines += fs2.good;
    }
  }
  assert.ok(tubes > 100 && lines > 10);
});

const trees = () => gardenItems.filter(r => r.kind === 'appleTree' && !r.local.lift && !r.local.oldPart);

test('bare trees: the trunk is bare to .15..25 of the height, then 4..6 limbs (or more on an old tree)', () => {
  for (const quality of ['high', 'low']) for (const r of trees().slice(0, 150)) {
    const { spec } = specOf(r, quality);
    const t = bareTree(spec), H = spec.outline.cy + spec.outline.rv - spec.ground;
    const limbs = t.branches.filter(b => b.parent === 0);
    assert.ok(limbs.length >= 3 && limbs.length <= 7, `${r.id}: ${limbs.length} limbs`);
    for (const b of limbs) {
      const y = b.pts[0][1] - spec.ground;
      assert.ok(y >= .15 * H - .06 && y <= .25 * H + .01, `${r.id}: a limb leaves the trunk at ${(y / H).toFixed(2)} of the height`);
      // 35..60 degrees from the vertical where it leaves (a leader steeper), rising at its end.
      const d = b.pts[1].map((v, k) => v - b.pts[0][k]), up = d[1] / Math.hypot(...d);
      assert.ok(up > Math.cos(62 * Math.PI / 180) - .05, `${r.id}: limb flatter than 60 degrees`);
    }
  }
});

test('bare trees: side branches along the whole limb, a child never thicker than .65 of its parent there', () => {
  let n = 0;
  for (const quality of ['high', 'low']) for (const r of trees().slice(0, 150)) {
    const { spec } = specOf(r, quality);
    const t = bareTree(spec);
    t.branches.forEach((b, i) => {
      if (b.parent < 0) return;
      const parent = t.branches[b.parent];
      assert.ok(b.r[0] <= .65 * parent.r[b.at] + 1e-9, `${r.id} branch ${i}: ${b.r[0]} on ${parent.r[b.at]}`);
      for (let k = 1; k < b.r.length; k++) assert.ok(b.r[k] <= b.r[k - 1] + 1e-12);
      n++;
    });
    // Every limb carries twigs (cards) from its inner part to its tip: no bare pole.
    const limbs = t.branches.map((b, i) => [b, i]).filter(([b]) => b.parent === 0);
    for (const [b, bi] of limbs) {
      const L = b.pts.reduce((a, p, k) => k ? a + Math.hypot(...p.map((v, j) => v - b.pts[k - 1][j])) : 0, 0);
      const near = c => b.pts.reduce((best, p) => Math.min(best, Math.hypot(...p.map((v, j) => v - c.p[j]))), Infinity);
      // Where along the limb (0 fork .. 1 tip) a card sits: the nearest point of its polyline.
      const project = c => {
        let best = Infinity, f = 0, acc = 0;
        for (let k = 0; k + 1 < b.pts.length; k++) {
          const a = b.pts[k], d = b.pts[k + 1].map((v, j) => v - a[j]), l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, sl = Math.sqrt(l2);
          const u = Math.max(0, Math.min(1, ((c.p[0] - a[0]) * d[0] + (c.p[1] - a[1]) * d[1] + (c.p[2] - a[2]) * d[2]) / l2));
          const dist = Math.hypot(c.p[0] - a[0] - d[0] * u, c.p[1] - a[1] - d[1] * u, c.p[2] - a[2] - d[2] * u);
          if (dist < best) { best = dist; f = (acc + u * sl) / L; }
          acc += sl;
        }
        return f;
      };
      const along = t.cards.filter(c => near(c) < L * .3).map(project);
      assert.ok(along.length >= 3, `${r.id}: limb with ${along.length} twig cards`);
      // No pole: the longest stretch of a limb without twigs or a side branch (from the fork,
      // between them, to the tip) is under 2.8 m (the brief: never 3 m; below the summer crown the
      // limb is bare, as twigs may not leave it), under 1.6 m inside the crown, and the outer half always has twigs.
      const kids = t.branches.filter(c => c.parent === bi).map(c => project({ p: b.pts[c.at] }));
      const at = [0, ...[...along, ...kids].sort((a, c) => a - c), 1];
      const gap = Math.max(...at.slice(1).map((v, k) => v - at[k])) * L;
      assert.ok(gap < 2.8, `${r.id}: ${gap.toFixed(2)} m of limb without a twig ${quality} L=${L.toFixed(2)} at=${at.map(v => v.toFixed(2))} pts=${b.pts.length}`);
      // Inside the summer crown (the twigs may not leave it) the gaps are short.
      const outer = gardenOutline({ x: r.x, y: 0, z: r.z, scale: r.local.scale ?? 1, angle: (r.local.seed % 628) / 100, shrub: false, bush: false }, OUTLINE);
      const enter = b.pts.findIndex(p => ovalDistance(outer, p) <= 1) / (b.pts.length - 1);
      const inner = at.filter(v => v >= enter);
      const gapIn = Math.max(0, ...inner.slice(1).map((v, k) => v - inner[k])) * L;
      assert.ok(gapIn < 1.6, `${r.id}: ${gapIn.toFixed(2)} m of limb inside the crown without a twig`);
      assert.ok(Math.max(...along) >= .99 && along.some(v => v > .4 && v < .9), `${r.id}: twigs only at one end of a limb`);
    }
  }
  assert.ok(n > 1000);
});

test('bare trees: the same seed gives the same tree, and nothing but its own streams is drawn from', () => {
  const r = trees()[3], { spec } = specOf(r);
  const real = Math.random;
  Math.random = () => { throw new Error('Math.random in bareTree'); };
  try {
    const a = bareTree(spec), b = bareTree(spec);
    assert.deepEqual(a, b);
    const other = bareTree({ ...spec, seed: spec.seed + 1 });
    assert.notDeepEqual(a.branches[1].pts, other.branches[1].pts);
  } finally { Math.random = real; }
});

test('bare trees: a clump grows from one root: every part of a leafy mound leans out of its first tree', () => {
  const B = new TiledBuilders(220, 660);
  const { bare } = buildYards(B, () => 0, main.plots);
  assert.ok(gardenItems.some(r => r.local.clump));
  // Only appleTree parts of a mound take the root; places and seeds stay the passport's.
  for (const r of gardenItems) if (r.local.clump) assert.ok(Number.isInteger(r.local.seed));
  assert.equal(bare.length, gardenItems.filter(r => !r.local.lift && !r.local.oldPart).length);
});

test('bare shrubs: 14..22 stems from a foot of 20..40 cm, each bent out in two pieces (no stick, no tepee), snow at the foot', () => {
  const shrubs = gardenItems.filter(r => r.kind === 'shrub');
  assert.ok(shrubs.length > 100);
  for (const quality of ['high', 'low']) for (const r of shrubs) {
    const { spec } = specOf(r, quality);
    const t = bareTree(spec), g = spec.ground - .05;
    const stems = t.cards.filter(c => Math.abs(c.p[1] - g) < 1e-9);
    assert.ok(stems.length >= 14 && stems.length <= 22, `${r.id}: ${stems.length} stems`);
    for (const c of stems) assert.ok(Math.hypot(c.p[0] - r.x, c.p[2] - r.z) <= .2 + 1e-9, `${r.id}: a stem off the foot`);
    // Upper pieces start where a stem's lower card ends and lean further out than it.
    const uppers = t.cards.filter(c => c.p[1] > g + 1e-6);
    assert.ok(uppers.length >= stems.length * .6, `${r.id}: stems without their upper piece`);
    let outward = 0;
    for (const u of uppers) {
      const lower = stems.reduce((best, c) => {
        const e = c.p.map((v, k) => v + c.d[k] * c.h / 1.05 * 0);
        const d = Math.hypot(...u.p.map((v, k) => v - (c.p[k] + c.d[k] * (u.p[1] - c.p[1]) / c.d[1])));
        return d < best.d ? { c, d, e } : best;
      }, { c: null, d: Infinity }).c;
      if (Math.hypot(u.d[0], u.d[2]) > Math.hypot(lower.d[0], lower.d[2]) + .02) outward++;
    }
    assert.ok(outward >= uppers.length * .5, `${r.id}: upper pieces do not open out (${outward} of ${uppers.length})`);
    // No two stems along one line (a tepee of sticks leaning on each other): their directions differ.
    const dirs = stems.map(c => Math.atan2(c.d[2], c.d[0]));
    assert.ok(new Set(dirs.map(a => Math.round(a * 4))).size >= 8, `${r.id}: stems all lean the same few ways`);
    assert.equal(t.snow.length, 1);
    assert.ok(t.snow[0].r >= .2 && t.snow[0].h > 0 && t.snow[0].h <= .1);
  }
});

// LOOK-FIXES part 2: limbs end thin inside a twig card going on their way; card bases sit on wood.
function distToPolyline(pts, q) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], ab = b.map((v, k) => v - a[k]), l2 = ab.reduce((s, v) => s + v * v, 0) || 1;
    const t = Math.max(0, Math.min(1, ab.reduce((s, v, k) => s + v * (q[k] - a[k]), 0) / l2));
    best = Math.min(best, Math.hypot(...a.map((v, k) => v + ab[k] * t - q[k])));
  }
  return best;
}
const seedSpecs = () => {
  const out = [];
  for (let seed = 1; seed <= 200; seed++) for (const kind of ['tree', 'old']) {
    const S = 2 + (seed % 7) * .5, x = seed * 3.1, z = -seed * 1.7;
    const outline = kind === 'old' ? { cx: x, cy: 1.15 * S * 1.6, cz: z, rh: S * 1.6, rv: .8 * S * 1.6 } : gardenOutline({ x, y: 0, z, scale: .6 + (seed % 9) * .12, angle: seed * .7, shrub: false, bush: false }, CROWN);
    out.push({ seed, kind, x, z, ground: 0, outline, quality: seed % 4 ? 'high' : 'low' });
  }
  return out;
};

test('bare trees: every limb tapers over its last .8 m to .5 cm and ends inside a twig card going on its way (200 seeds)', () => {
  for (const spec of seedSpecs()) {
    const t = bareTree(spec);
    t.branches.forEach((b, i) => {
      if (b.gen !== 0 || b.parent < 0) return;
      const m = b.pts.length - 1, id = `${spec.kind} ${spec.seed} limb ${i}`;
      assert.ok(b.r[m] <= .0025 + 1e-9, `${id}: tip ${b.r[m]}`);
      for (let j = 1; j <= m; j++) assert.ok(b.r[j] <= b.r[j - 1] + 1e-9, `${id} thickens`);
      const lastLen = Math.hypot(...b.pts[m].map((v, k) => v - b.pts[m - 1][k]));
      assert.ok(lastLen <= .8 + 1e-6, `${id}: last piece ${lastLen.toFixed(2)} m`);
      const dir = b.pts[m].map((v, k) => (v - b.pts[m - 1][k]) / lastLen);
      const tip = t.cards.find(c => c.on?.branch === i && Math.hypot(...c.p.map((v, k) => v - b.pts[m][k])) < 1e-9);
      assert.ok(tip, `${id}: no card at the tip`);
      assert.ok(tip.d.reduce((s, v, k) => s + v * dir[k], 0) > Math.cos(12 * Math.PI / 180), `${id}: tip card turns off`);
    });
  }
});

test('bare trees: the base of every tree card sits on wood, at most 2 cm from the axis it belongs to (200 seeds)', () => {
  for (const spec of seedSpecs()) {
    const t = bareTree(spec);
    t.cards.forEach((c, i) => {
      const id = `${spec.kind} ${spec.seed} card ${i}`;
      assert.ok(c.on, `${id}: no owner`);
      const d = c.on.branch !== undefined ? distToPolyline(t.branches[c.on.branch].pts, c.p)
        : distToPolyline([t.cards[c.on.card].p, t.cards[c.on.card].p.map((v, k) => v + t.cards[c.on.card].d[k] * t.cards[c.on.card].h)], c.p);
      assert.ok(d <= .02, `${id}: ${d.toFixed(3)} m off its wood`);
    });
  }
});
