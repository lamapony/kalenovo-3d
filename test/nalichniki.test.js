// Round "windows": the наличник library drawn anew from the street crops.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NALICHNIK_TYPES, NALICHNIK_TYPE_NAMES, nalichnikParts, nalichnikMeasure } from '../src/village/kit/nalichniki.js';
import { partTris, partBounds, earClip, strokeOutline, signedArea } from '../src/village/kit/casingGeom.js';

const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));

// Shares of the casing width W measured on the crops (REPORT.md); the parts must keep them.
const MEASURED = {
  'east-003': { cornice: 1.16, foot: .59, rise: .29, frieze: .21 },
  'east-004': { cornice: 1.17, frieze: .23 },
  'east-005': { cornice: 1.07, foot: .53, rise: .28, frieze: .15 },
  'east-007': { cornice: 1.28, frieze: .30 },
  'east-012': { cornice: 1.20, frieze: .19 },
  'east-016': { cornice: 1.36, foot: .43, rise: .19, frieze: .29 },
  'east-019': { cornice: 1.22, frieze: .15 },
  'east-027': { cornice: 1.60, frieze: .30 },
  'east-030': { cornice: 1.25, foot: .30, rise: .17, frieze: .18 },
  'west-002': { cornice: 1.13, foot: .34, rise: .24, frieze: .22 },
  'west-024': { cornice: 1.28, foot: .45, rise: .13, frieze: .25 },
  'west-032': { cornice: 1.20, foot: .51, rise: .30, frieze: .28 },
};

test('twelve types, one per crop, each in the measured shares within .03', () => {
  assert.ok(NALICHNIK_TYPE_NAMES.length >= 12);
  assert.deepEqual(Object.keys(MEASURED).sort(), [...NALICHNIK_TYPE_NAMES].sort());
  for (const [name, m] of Object.entries(MEASURED)) for (const [ww, wh] of [[.92, 1.22], [.66, 1.24], [1, 1.3]]) {
    const got = nalichnikMeasure(name, ww, wh);
    for (const [k, v] of Object.entries(m)) assert.ok(Math.abs(got[k] - v) <= .03, `${name} ${k} ${got[k]?.toFixed(3)} vs ${v} (${ww} x ${wh})`);
  }
});

test('every type in the passports exists in the library', () => {
  for (const p of doc.houses) {
    const t = p.house?.windows?.nalichnik?.type;
    if (t) assert.ok(NALICHNIK_TYPES[t], `${p.id}: ${t}`);
  }
});

test('ear clipping and strokes: simple outlines, areas kept', () => {
  const L = [[0, 0], [2, 0], [2, 1], [1, .2], [0, 1]];
  const tris = earClip(L);
  assert.equal(tris.length, 3);
  const a = tris.reduce((s, [i, j, k]) => s + signedArea([L[i], L[j], L[k]]), 0);
  assert.ok(Math.abs(a - signedArea(L)) < 1e-9);
  const o = strokeOutline([[0, 0], [1, 0]], .1);
  assert.ok(Math.abs(Math.abs(signedArea(o)) - .1) < 1e-9);
});

// Point in a 2D polygon (even-odd).
function inPoly(p, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
const normal = t => {
  const a = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]], b = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n);
  return { n: n.map(v => v / l), area: l / 2 };
};

test('triangles wound outwards, inside the bounding box', () => {
  for (const name of NALICHNIK_TYPE_NAMES) {
    const { parts, top, W } = nalichnikParts(name, .92, 1.22);
    for (const p of parts) {
      const tris = partTris(p);
      assert.ok(tris.length > 0, `${name} ${p.tag ?? p.kind} has triangles`);
      const [x0, y0, x1, y1] = partBounds(p);
      assert.ok(x0 >= -.82 * W - .02 && x1 <= .82 * W + .02 && y1 <= top + 1e-6 && y0 >= -.3, `${name} ${p.tag ?? p.kind} inside the casing box`);
      let outline = null, zr = null;
      if (p.kind === 'shape' || p.kind === 'poly') outline = p.pts;
      else if (p.kind === 'stroke') outline = strokeOutline(p.line, p.w);
      else if (p.kind === 'box') outline = [[p.x - p.w / 2, p.y], [p.x + p.w / 2, p.y], [p.x + p.w / 2, p.y + p.h], [p.x - p.w / 2, p.y + p.h]];
      if (outline) zr = [p.z, p.z + p.d];
      for (const t of tris) {
        const { n, area } = normal(t);
        assert.ok(area > 1e-10, `${name} ${p.tag ?? p.kind} no degenerate triangle`);
        const c = [0, 1, 2].map(i => (t[0][i] + t[1][i] + t[2][i]) / 3);
        if (outline) {
          const inside = q => inPoly([q[0], q[1]], outline) && q[2] > zr[0] - 1e-9 && q[2] < zr[1] + 1e-9;
          const e = 2e-4, out = c.map((v, i) => v + n[i] * e), inn = c.map((v, i) => v - n[i] * e);
          // Front faces: just in front of them is outside, just behind them inside.
          if (Math.abs(n[2]) > .9) assert.ok(n[2] > 0, `${name} ${p.tag ?? p.kind} front faces look out`);
          else assert.ok(!inPoly([out[0], out[1]], outline) && inPoly([inn[0], inn[1]], outline), `${name} ${p.tag ?? p.kind} side wall looks out`);
          assert.ok(inside(inn) || Math.abs(n[2]) > .9, 'inside behind a wall');
        } else if (p.kind === 'sweep') {
          const sec = [[p.prof[0][0], 0], ...p.prof.map(q => [q[0], q[1]]), [p.prof.at(-1)[0], 0]];
          if (t.every(q => q[0] > 0) || t.every(q => q[0] < 0)) continue; // end caps
          const e = 2e-4, out = [c[1] + n[1] * e, c[2] - p.z + n[2] * e], inn = [c[1] - n[1] * e, c[2] - p.z - n[2] * e];
          assert.ok(!inPoly(out, sec) && inPoly(inn, sec), `${name} sweep ${p.tag} face looks out ${JSON.stringify(t)} ${n}`);
        }
      }
    }
  }
});

// Two parts must never put faces in one plane over the same area (z-fighting).
function overlap2(a, b) {
  const axes = [];
  for (const T of [a, b]) for (let i = 0; i < 3; i++) { const p = T[i], q = T[(i + 1) % 3]; axes.push([-(q[1] - p[1]), q[0] - p[0]]); }
  for (const ax of axes) {
    const pa = a.map(p => p[0] * ax[0] + p[1] * ax[1]), pb = b.map(p => p[0] * ax[0] + p[1] * ax[1]), l = Math.hypot(...ax) || 1;
    if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) < 2e-4 * l) return false;
  }
  return true;
}
test('no two parts put a face in one plane over the same area', () => {
  for (const name of NALICHNIK_TYPE_NAMES) {
    const { parts } = nalichnikParts(name, .92, 1.22);
    const faces = parts.map((p, k) => partTris(p).map(t => ({ k, t, ...normal(t) })).filter(f => f.area > 1e-8)).flat();
    const fronts = faces.filter(f => f.n[2] > .999);
    for (let i = 0; i < fronts.length; i++) for (let j = i + 1; j < fronts.length; j++) {
      const a = fronts[i], b = fronts[j];
      if (a.k === b.k || Math.abs(a.t[0][2] - b.t[0][2]) > 5e-4) continue;
      assert.ok(!overlap2(a.t, b.t), `${name}: parts ${parts[a.k].tag ?? parts[a.k].kind} and ${parts[b.k].tag ?? parts[b.k].kind} share a plane at z ${a.t[0][2].toFixed(3)}`);
    }
  }
});
