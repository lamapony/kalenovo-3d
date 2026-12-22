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
    assert.ok(t.branches.length > 2 && t.cards.length > 0, r.id);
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
    for (const c of t.cards) for (const p of cardCorners(c)) { assert.ok(ovalDistance(outer, p) <= 1 + 1e-6, `${r.id}: twigs outside the summer crown`); n++; }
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
