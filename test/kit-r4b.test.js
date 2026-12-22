// Round 4b: наличник library, metal gates, facades visible from the street, street windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NALICHNIK_TYPES, NALICHNIK_TYPE_NAMES, nalichnikType, nalichnikParts } from '../src/village/kit/nalichniki.js';
import { partBounds } from '../src/village/kit/casingGeom.js';
import { resolveHouse } from '../src/village/kit/spec.js';
import { gateOverlay } from '../src/village/kit/fencePatterns.js';
import { layoutMainStreet, facadeBlockers, FACADE_FENCE_LOW } from '../src/village/kit/layout.js';
import { ENUMS, loadPassports, streetLines, validatePassport } from '../src/village/passports.js';

const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url), 'utf8'));
const meta = JSON.parse(fs.readFileSync(new URL('../public/data/meta.json', import.meta.url)));
const osm = JSON.parse(fs.readFileSync(new URL('../public/data/osm.geojson', import.meta.url))).features;
const lines = streetLines(osm, meta, doc.street);
const main = layoutMainStreet(loadPassports(doc), meta, lines);

test('the schema enum lists every library type', () => {
  assert.deepEqual([...ENUMS.nalichnikType].sort(), [...NALICHNIK_TYPE_NAMES].sort());
  assert.ok(NALICHNIK_TYPE_NAMES.length >= 8);
});

test('every type has a crown in the proportions of the ref windows', () => {
  for (const name of NALICHNIK_TYPE_NAMES) {
    const ww = .92, wh = 1.22, { parts, top, W } = nalichnikParts(name, ww, wh);
    const rise = top - wh;
    assert.ok(rise > .2 * wh && rise < .7 * wh, `${name} crown rise ${rise.toFixed(2)}`);
    const xs = parts.flatMap(p => { const b = partBounds(p); return [b[0], b[2]]; });
    assert.ok(Math.max(...xs) - Math.min(...xs) < 1.62 * W + .02, `${name} not wider than its cornice`);
    assert.ok(parts.some(p => p.role === 'insert') || name === 'west-032' || name === 'east-004', `${name} carries a contrasting insert`);
    assert.ok(parts.every(p => ['frame', 'crown', 'insert'].includes(p.role)));
  }
  // Pediments: the cornice moulding itself bends up into the gable (LOOK-FIXES 1); frieze types
  // and the arches have no gable.
  const ped = n => nalichnikParts(n, .92, 1.22).parts.some(p => p.tag === 'moulding');
  assert.ok(ped('east-005') && ped('east-016') && ped('east-030') && !ped('east-007') && !ped('east-012'));
  // east-004 (LOOK-FIXES table): two S-curves rise to a knob (it was a round arch board).
  assert.ok(ped('east-004') && nalichnikParts('east-004', .92, 1.22).parts.some(p => p.tag === 'finial'));
});

test('types resolve from the passport, the crown shape or the id; plain trims stay plain', () => {
  assert.equal(nalichnikType({ style: 'carved-crown', type: 'east-012' }), 'east-012');
  assert.equal(nalichnikType({ style: 'carved-crown', shape: 'kokoshnik' }), 'east-027');
  assert.equal(nalichnikType({ style: 'plain' }), null);
  assert.ok(NALICHNIK_TYPES[nalichnikType({ style: 'carved' }, 'any-id')]);
  for (const p of doc.houses) {
    const n = p.house?.windows?.nalichnik;
    if (n && (n.style === 'carved' || n.style === 'carved-crown') && p.source === 'street') assert.ok(n.type, `${p.id} has a library type`);
  }
});

test('metal gates by default with welded frames; the board patterns only where set', () => {
  const gates = main.plots.flatMap(p => p.fences.flatMap(f => f.gates));
  assert.ok(gates.length > 50 && gates.every(g => g.material === 'metal' || g.material === 'wood'));
  // Owner: mostly metal. Wooden board gates only where the ref shows them (east/016 S, 031 N,
  // 032 S, 034 S, 035 N, 039 N, 041 N weathered plank gates in plank fences; 017 N pale grey-green board gate;
  // west/010 S grey plank double gate and wicket of s-1363; west/015 N brown plank wicket and gate
  // of n-1227; west/016 S sage-green plank gate and wicket of s-1237; west/018 S green chevron plank gate and
  // wicket of s-1173; west/021 S teal chevron board double gate of s-1077 and teal plank gate of s-1061;
  // west/026 N tall weathered plank double gate and wicket of n-0893; west/027 S slab double gate and
  // plank wicket of s-0894; west/032 N weathered plank wicket of n-0781; west/033 N faded green plank
  // double gate, second green wicket and brown plank door of n-0743; east/033 N pale blue chevron board
  // double gate and wicket of n-1904; west/011 N weathered plank double gate and wicket of n-1306;
  // east/011 N teal-framed pale chevron wooden double gate and wicket of n-2343; east/020 S green
  // vertical-plank wooden double gate and right-side wicket of s-2203; east/007 N teal-green chevron
  // board double gate and wicket of n-2427 next to its metal gate; east/008 S grey board double gate and
  // wicket of s-2443; east/031 N weathered plank wicket and double gate of n-1981). Still mostly metal
  // (.726 after west/026-027, .697 after east/033 N, .675 after west/032-033, .661 after west/011,
  // .647 after east/011, .632 after east/020, .602 after merging east/007-008 and east/031, where the refs show wooden gates);
  // the refWood allowlist below is the real guard: wood only on passports whose ref shows it.
  assert.ok(gates.filter(g => g.material === 'metal').length / gates.length > .6);
  const woodOwners = new Set(main.plots.flatMap(p => p.fences.filter(f => f.gates.some(g => g.material === 'wood')).map(f => f.owner)));
  const refWood = ['s-2266', 's-2203', 's-1954', 'n-1944', 's-1913', 'n-1870', 'n-1789', 'n-1754', 'n-2234', 'n-2343', 's-1363', 'n-1306', 'n-1227', 's-1237', 's-1173', 's-1077', 's-1061', 'n-0893', 's-0894', 'n-0781', 'n-0743', 'n-1904', 'n-1488', 'n-2427', 's-2443', 'n-1981'].map(s => `tolstikhina-${s}`);
  assert.deepEqual([...woodOwners].filter(id => !refWood.includes(id)), []);
  for (const pat of ['frame', 'rails']) {
    const o = gateOverlay(pat, 1.5, 1.9);
    assert.ok(o.length >= 3 && o.every(b => Math.abs(b.x) <= .76 && b.y >= 0 && b.y <= 1.9));
  }
});

test('from the street every facade shows over or through its fences', () => {
  assert.deepEqual(facadeBlockers(main, lines), []);
  const lowered = main.plots.flatMap(p => p.fences).filter(f => f.lowSpans?.length);
  assert.ok(lowered.length > 0 && lowered.every(f => f.lowSpans.every(s => s[2] === FACADE_FENCE_LOW)));
});

test('every house has windows to the street', () => {
  for (const p of doc.houses) if (p.house && p.house.widthM >= 4) assert.ok(resolveHouse(p).windows.street >= 2, p.id);
});

test('round 4b fields are validated', () => {
  const p = structuredClone(doc.houses.find(h => h.id === 'tolstikhina-n-2025'));
  assert.deepEqual(validatePassport(p), []);
  p.house.windows.nalichnik.type = 'baroque'; p.house.windows.shutters.panels = 'carved'; p.fence.gate.material = 'glass'; p.fence.hidesFacade = 'yes';
  const e = validatePassport(p).join('\n');
  for (const k of ['nalichnik.type', 'shutters.panels', 'gate.material', 'hidesFacade']) assert.match(e, new RegExp(k.replace('.', '\\.')));
});
