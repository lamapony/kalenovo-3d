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

test('paint wear: per house from the id alone, fresh and old houses, the uv mark decodes', async () => {
  const { paintWear, casingU, decodeCasingU, WEAR_LEVELS } = await import('../src/village/kit/nalichniki.js');
  const ids = doc.houses.map(h => h.id), levels = ids.map(paintWear);
  assert.deepEqual(levels, ids.map(paintWear), 'same id, same wear');
  assert.ok(levels.every(l => Number.isInteger(l) && l >= 0 && l < WEAR_LEVELS));
  // Well kept by default (LOOK-FIXES 3): fresh to slightly cracked; worn through only where seen.
  assert.ok(levels.every((l, i) => l <= 2 || ids[i] === 'tolstikhina-n-0781'), 'fresh to slightly cracked');
  assert.ok(levels.filter(l => l === 0).length > ids.length * .3 && paintWear('tolstikhina-n-0781') >= 5);
  for (let l = 0; l < WEAR_LEVELS; l++) for (const h of [false, true]) for (const x of [-1.4, 0, 1.4]) assert.deepEqual(decodeCasingU(casingU(l, h) + x), { horizontal: h, level: l });
  assert.equal(decodeCasingU(374), null); // the largest u of any other painted surface (base build)
});

test('first snow: a thin broken line on cornice, sill and drops; same seed same snow; no other stream', async () => {
  const { casingSnow } = await import('../src/village/kit/nalichniki.js');
  const rnd = Math.random;
  Math.random = () => { throw new Error('Math.random called'); };
  try {
    for (const name of NALICHNIK_TYPE_NAMES) {
      const { parts } = nalichnikParts(name, .92, 1.22), a = casingSnow(parts, 77), b = casingSnow(parts, 77), c = casingSnow(parts, 78);
      assert.deepEqual(a, b);
      if (parts.some(p => p.tag === 'cornice')) assert.notDeepEqual(a, c);
      const sill = parts.find(p => p.tag === 'sill'), cornice = parts.find(p => p.tag === 'cornice');
      const sillLen = 2 * sill.prof[0][2], onSill = a.filter(p => Math.abs(p.pts[0][1] - sill.prof.at(-1)[0] + .004) < 1e-9);
      const covered = onSill.reduce((s, p) => s + p.pts[1][0] - p.pts[0][0], 0);
      assert.ok(covered < sillLen * .9 && covered > sillLen * .4, `${name}: the sill line is broken (${(covered / sillLen).toFixed(2)})`);
      for (const p of a) {
        const ys = p.pts.map(q => q[1]), h = Math.max(...ys) - Math.min(...ys) - .004;
        assert.ok(p.tag === 'snow' && h <= .03 + 1e-9 && h > 0, `${name}: snow 1 to 3 cm (${h.toFixed(3)})`);
        if (cornice && Math.abs(p.pts[0][1] - cornice.prof.at(-1)[0] + .004) < 1e-9) assert.ok(p.z + p.d <= cornice.prof.at(-1)[1], 'on the cornice top, not in front of it');
        for (const t of partTris(p)) { const n = normal(t).n; if (Math.abs(n[1]) < .2 && Math.abs(n[0]) < .2) assert.ok(n[2] > 0); }
      }
    }
  } finally { Math.random = rnd; }
});

// LOOK-FIXES part 1: in a pediment type the cornice moulding itself is bent, one line from end to
// end with the gable in it; frieze and gable are one field under it; the fretwork stays inside it.
function inside(poly, [x, y], tol = .004) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    const dx = xj - xi, dy = yj - yi, t = Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(xi + t * dx - x, yi + t * dy - y) < tol) return true;
  }
  return c;
}
const outline = p => p.kind === 'stroke' ? strokeOutline(p.line, p.w) : p.kind === 'shape' ? p.pts : p.kind === 'box' ? [[p.x - p.w / 2, p.y], [p.x + p.w / 2, p.y + p.h]] : [];
test('pediment types: one bent moulding over one field, nothing above it, fretwork inside the field', () => {
  for (const name of NALICHNIK_TYPE_NAMES.filter(n => NALICHNIK_TYPES[n].ped)) for (const [ww, wh] of [[.92, 1.22], [.66, 1.24]]) {
    const { parts, top } = nalichnikParts(name, ww, wh);
    assert.ok(!parts.some(p => p.tag === 'cornice' || p.tag === 'pediment'), `${name}: no level cornice or separate pediment`);
    const bands = parts.filter(p => p.tag === 'moulding'), field = parts.filter(p => p.tag === 'frieze');
    assert.equal(bands.length, 1, name); assert.equal(field.length, 1, name);
    const ml = bands[0].ml, y0 = ml[0][1], apex = Math.max(...ml.map(q => q[1]));
    // One line: level, up to a whole apex (a point, not a flat), down, level; ends at the same height.
    assert.equal(ml.at(-1)[1], y0, name);
    assert.equal(ml.filter(q => q[1] === apex).length, 1, `${name}: apex cut flat`);
    const iA = ml.findIndex(q => q[1] === apex);
    for (let i = 1; i <= iA; i++) assert.ok(ml[i][1] >= ml[i - 1][1] - 1e-9, `${name}: climbs to the apex`);
    for (let i = iA + 1; i < ml.length; i++) assert.ok(ml[i][1] <= ml[i - 1][1] + 1e-9, `${name}: comes down`);
    assert.ok(apex - y0 > .1 * (ww + .2), `${name}: the gable is in the moulding`);
    // Nothing above the moulding.
    for (const p of parts) if (!['moulding', 'moulding-step', 'line'].includes(p.tag)) for (const q of outline(p)) assert.ok(q[1] <= top + 1e-6, `${name}: ${p.tag ?? p.kind} above the moulding`);
    // Fretwork on the field.
    const poly = field[0].pts;
    for (const p of parts.filter(p => p.role === 'insert' && !['moulding', 'moulding-step', 'line', 'drop'].includes(p.tag))) {
      for (const q of outline(p)) assert.ok(inside(poly, q), `${name}: ${p.tag ?? p.kind} at ${q.map(v => v.toFixed(3))} off the field`);
    }
  }
});

// LOOK-FIXES part 4: under the eaves the crown keeps 5 cm of wall above its apex; frieze and
// gable shrink together, the window stays, the fretwork stays on the field.
// Second round: east-027's gull wings meet in the middle under a four-petal flower, rosettes have
// petals; west-002 has dentils under its moulding, up the gable too; east-004 rises in S-curves.
test('second round crowns: gull wings and flower, petal rosettes, dentils up the gable, ogee gable', () => {
  const W = .92 + .2, e27 = nalichnikParts('east-027', .92, 1.22).parts;
  const wings = e27.filter(p => p.tag === 'wings');
  assert.equal(wings.length, 6, 'two wings, three steps each');
  for (const w of wings.slice(0, 2)) {
    const xs = w.pts.map(q => q[0]), ys = w.pts.map(q => q[1]);
    assert.ok(Math.min(...xs.map(Math.abs)) < .01, 'each wing reaches the middle');
    assert.ok(Math.max(...xs.map(Math.abs)) > .75 * W, 'and its tip is outside');
    const tipY = ys[xs.map(Math.abs).indexOf(Math.max(...xs.map(Math.abs)))], midY = Math.max(...ys);
    assert.ok(tipY < midY - .1 * W, 'the tip lies below the middle');
  }
  assert.ok(e27.filter(p => p.kind === 'shape' && p.lod === 'detail' && p.role === 'insert').length >= 14, 'flower and petal rosettes');
  const w2 = nalichnikParts('west-002', .92, 1.22), d = w2.parts.filter(p => p.tag === 'dentil'), ml = w2.parts.find(p => p.tag === 'moulding').ml;
  assert.ok(d.length > 15, 'a row of dentils');
  assert.ok(d.some(p => Math.max(...p.pts.map(q => q[1])) > ml[0][1] + .1 * W), 'dentils up the gable');
  const m4 = nalichnikMeasure('east-004'), side = nalichnikParts('east-004', .92, 1.22).parts.find(p => p.tag === 'moulding').ml;
  assert.ok(m4.rise > .2 && side.length > 12, 'east-004: a curved gable');
});

// Second round, part 4: between the crowns of two neighbouring windows at least 8 cm of wall stay
// free: the crown keeps within the half it is given (the flare first, then the overhang).
test('neighbours: a crown keeps within its half, 8 cm between two crowns', async () => {
  const { leafRoom } = await import('../src/village/kit/house.js');
  const { CROWN_GAP } = await import('../src/village/kit/nalichniki.js');
  const a = { name: 'front', x: 0, y0: 1, wdt: .9 }, b = { name: 'front', x: 1.4, y0: 1, wdt: .9 };
  const lr = leafRoom(a, [a, b]), half = .45 + Math.min(...lr) - CROWN_GAP / 2;
  for (const name of NALICHNIK_TYPE_NAMES) {
    const { parts } = nalichnikParts(name, .9, 1.22, Infinity, half);
    const xs = parts.filter(p => partBounds(p)[3] > 1.22 + .06).flatMap(p => { const q = partBounds(p); return [q[0], q[2]]; });
    // Right edge of a's crown and left edge of b's (the same crown moved by 1.4 m).
    assert.ok(1.4 + Math.min(...xs) - Math.max(...xs) >= .08 - 1e-6, `${name}: ${(1.4 + Math.min(...xs) - Math.max(...xs)).toFixed(3)} m between crowns`);
  }
});

test('crown under the eaves: 5 cm free above the apex, frieze and gable shrink together', () => {
  for (const name of NALICHNIK_TYPE_NAMES) for (const extra of [.05, .08, .12, .2, .3, .45, 2]) {
    const ww = .92, wh = 1.22, room = wh + .06 + extra, full = nalichnikParts(name, ww, wh), got = nalichnikParts(name, ww, wh, room);
    assert.ok(got.top <= room - .05 + 1e-6, `${name} room ${extra}: top ${got.top.toFixed(3)}`);
    // Measured on what is emitted: no crown part reaches into the eaves.
    for (const p of got.parts) if (partBounds(p)[1] >= wh + .06 - 1e-6) assert.ok(partBounds(p)[3] <= room - .05 + 1e-6, `${name} room ${extra}: ${p.tag ?? p.kind} in the eaves`);
    if (full.top <= room - .05) assert.deepEqual(got, full, `${name}: untouched when there is room`);
    // Below the frieze nothing moves.
    const isLow = p => partBounds(p)[1] < wh + .06 - 1e-6;
    for (const q of full.parts.filter(isLow)) assert.ok(got.parts.some(p => JSON.stringify(p) === JSON.stringify(q)), name);
    const field = got.parts.find(p => p.tag === 'frieze');
    // (Strokes keep their width: on a crown squashed under half its height the fretwork may touch the edge.)
    if (NALICHNIK_TYPES[name].ped && extra >= .3) for (const p of got.parts.filter(p => p.role === 'insert' && !['moulding', 'moulding-step', 'line', 'drop'].includes(p.tag))) {
      for (const q of outline(p)) assert.ok(inside(field.pts, q, .006), `${name} room ${extra}: ${p.tag ?? p.kind} off the field`);
    }
  }
});

test('east-027 leaves: the frame round the fields is .18 to .22 of the leaf width', async () => {
  const { NALICHNIK_TYPES } = await import('../src/village/kit/nalichniki.js');
  const t = NALICHNIK_TYPES['east-027'];
  assert.equal(t.rows, 2);
  assert.ok(t.leafFrame >= .18 && t.leafFrame <= .22);
});
