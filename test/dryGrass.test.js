import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dryTuftData, keepFreeTuft, HEAD_STALK, HEAD_STROKES } from '../src/grass.js';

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

test('seed heads: a few thin straw strokes fanning from the top of a culm that keeps its width there', () => {
  let nHeads = 0;
  const lum = (c, i) => c[i * 3] * .2126 + c[i * 3 + 1] * .7152 + c[i * 3 + 2] * .0722;
  for (let seed = 1; seed < 60; seed++) {
    const { pos, col, edge, idx } = dryTuftData(seed);
    const P = i => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const footLum = Math.min(...[...edge.keys()].filter(i => edge[i] && pos[i * 3 + 1] === 0).map(i => lum(col, i)));
    // A stroke: a triangle (+1, -1, 0 edges, above the ground) whose base pair is in no other
    // triangle; a plain stalk's tip triangle shares its base with the stalk below. A head is the
    // strokes whose bases sit on the middle of one culm top (a pair in a triangle with the foot).
    const uses = new Map();
    for (const i of idx) uses.set(i, (uses.get(i) ?? 0) + 1);
    const key = p => p.map(v => v.toFixed(6)).join();
    const mid = (a, b) => P(a).map((v, i) => (v + P(b)[i]) / 2);
    const heads = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = idx.slice(t, t + 3);
      if (edge[a] !== 1 || edge[b] !== -1 || edge[c] !== 0 || pos[a * 3 + 1] <= 0) continue;
      if (uses.get(a) !== 1 || uses.get(b) !== 1) continue;
      const k = key(mid(a, b));
      if (!heads.has(k)) heads.set(k, []);
      heads.get(k).push([a, b, c]);
    }
    const tops = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      const tri = idx.slice(t, t + 3), feet = tri.filter(i => edge[i] && pos[i * 3 + 1] === 0);
      if (!feet.length) continue;
      for (const a of tri) if (edge[a] === 1 && edge[a + 1] === -1 && pos[a * 3 + 1] > 0) tops.set(key(mid(a, a + 1)), a);
    }
    for (const [k, strokes] of heads) {
      nHeads++;
      assert.equal(strokes.length, HEAD_STROKES, `${seed}: strokes per head`);
      // It starts at the top of its culm: a culm from the ground ends exactly where the strokes start.
      assert.ok(tops.has(k), `${seed}: the head floats, no culm under it`);
      const top = tops.get(k), culmTop = Math.hypot(pos[top * 3] - pos[top * 3 + 3], pos[top * 3 + 2] - pos[top * 3 + 5]);
      assert.ok(strokes.every(([a]) => pos[a * 3 + 1] === pos[top * 3 + 1]), `${seed}: strokes not at the culm top`);
      // The culm is not thinner at its top than the widest stroke, and strokes are thin (at most 3 mm).
      const widest = Math.max(...strokes.map(([a, b]) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 2] - pos[b * 3 + 2])));
      assert.ok(widest <= culmTop + 1e-9 && culmTop <= 2 * HEAD_STALK + 1e-9, `${seed}: culm ${culmTop}, stroke ${widest}`);
      assert.ok(widest <= .003, `${seed}: strokes ${widest * 1000} mm wide`);
      // Strokes reach up and out, 2..8.5 cm long, apexes above the top.
      const m = mid(top, top + 1);
      for (const [a, , c] of strokes) {
        const p = P(c), len = Math.hypot(p[0] - m[0], p[1] - m[1], p[2] - m[2]);
        assert.ok(len > .02 && len < .085 && p[1] > m[1], `${seed}: stroke ${len}`);
        // Straw toned or a little darker, never darker than the foot.
        assert.ok(lum(col, c) > 2 * footLum && lum(col, c) > .5 * lum(col, a), `${seed}: dark head`);
      }
      // Airy, not a filled diamond: seen from the side at eight azimuths, the strokes fill on
      // average under a quarter of the head's outline (convex hull) and never half; a filled
      // spindle (the old head) fills all of it.
      const shares = [];
      for (let k = 0; k < 8; k++) {
        const ux = Math.cos(k * Math.PI / 8), uz = Math.sin(k * Math.PI / 8);
        const q = i => { const p = P(i); return [p[0] * ux + p[2] * uz, p[1]]; };
        const pts = strokes.flat().map(q), tris = strokes.map(t => t.map(q));
        const hull = hullArea(pts);
        if (hull > 2e-5) shares.push(unionArea(tris, pts) / hull);
      }
      const mean = shares.reduce((x, y) => x + y, 0) / shares.length;
      assert.ok(mean < .25 && Math.max(...shares) < .5, `${seed}: head fills ${mean} (max ${Math.max(...shares)})`);
    }
  }
  assert.ok(nHeads > 30, `${nHeads} heads`);
});

// Area covered by the triangles (union, on a 0.25 mm grid over their bounds).
function unionArea(tris, pts) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), d = .00025;
  const side = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const inside = (t, p) => { const s0 = side(t[0], t[1], p), s1 = side(t[1], t[2], p), s2 = side(t[2], t[0], p); return (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0); };
  let n = 0;
  for (let x = Math.min(...xs); x < Math.max(...xs); x += d) for (let y = Math.min(...ys); y < Math.max(...ys); y += d) if (tris.some(t => inside(t, [x, y]))) n++;
  return n * d * d;
}

function hullArea(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length > 1 && cross(hi.at(-2), hi.at(-1), q) <= 0) hi.pop(); hi.push(q); }
  const h = [...lo.slice(0, -1), ...hi.slice(0, -1)];
  let s = 0;
  for (let i = 0; i < h.length; i++) { const [x0, y0] = h[i], [x1, y1] = h[(i + 1) % h.length]; s += x0 * y1 - x1 * y0; }
  return Math.abs(s) / 2;
}
