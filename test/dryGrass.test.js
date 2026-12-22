import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dryTuftData, keepFreeTuft } from '../src/grass.js';

test('dead grass tufts: many thin stalks of different height, pale tips over a dark foot, a drift at the foot', () => {
  for (const seed of [11, 23, 37]) {
    const { pos, col, edge, idx } = dryTuftData(seed);
    const n = pos.length / 3;
    assert.equal(col.length, pos.length); assert.equal(edge.length, n);
    assert.ok(idx.every(i => i >= 0 && i < n));
    const tris = idx.length / 3;
    assert.ok(tris > 60 && tris < 130, `${seed}: ${tris} triangles`);
    // Stalk width: the two edge vertices of a pair lie at most 1 cm apart (old blades were 3..5 cm).
    for (let i = 0; i + 1 < n; i++) if (edge[i] === 1 && edge[i + 1] === -1) {
      const w = Math.hypot(pos[i * 3] - pos[i * 3 + 3], pos[i * 3 + 2] - pos[i * 3 + 5]);
      assert.ok(w < .013, `${seed}: stalk ${w * 100} cm wide`);
    }
    // Heights differ; tips (edge 0, above 5 cm) are paler than the foot (y = 0 stalk vertices).
    const tips = [], feet = [], drift = [];
    for (let i = 0; i < n; i++) {
      const y = pos[i * 3 + 1], l = col[i * 3] * .2126 + col[i * 3 + 1] * .7152 + col[i * 3 + 2] * .0722;
      if (edge[i] === 0 && y > .05) tips.push([y, l]);
      else if (edge[i] && y === 0) feet.push(l);
      if (!edge[i] && y < .05 && l > .7) drift.push(y);
    }
    const hs = tips.map(t => t[0]);
    assert.ok(Math.max(...hs) - Math.min(...hs) > .15, `${seed}: heights too even`);
    assert.ok(Math.min(...tips.map(t => t[1])) > 2 * Math.max(...feet), `${seed}: tips not paler than the foot`);
    assert.ok(drift.length >= 12 && Math.max(...drift) < .05, `${seed}: no snow drift at the foot`);
  }
});

test('free tufts on the open verge: about one in five kept, by place, not by a random draw', () => {
  let kept = 0, n = 0;
  for (let x = -300; x < 300; x += 1.37) for (let z = -40; z < 40; z += 2.11) { n++; if (keepFreeTuft(x, z)) kept++; }
  assert.ok(Math.abs(kept / n - .22) < .03, `${kept / n}`);
  assert.equal(keepFreeTuft(12.5, -3.25), keepFreeTuft(12.5, -3.25));
});
