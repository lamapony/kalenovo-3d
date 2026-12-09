// Pure layout and validation for the unnamed Школьная–Таёжная lane (no three.js).
// Coordinates in data/shkolnaya-tayozhnaya-lane.json are expressed in lane-local metres
// (e = east of lon 107.12256, s = south of lat 51.76041), which map directly onto the
// world local frame (x east, z south) produced by geo.toLocal.
import { toLocal } from '../geo.js';
import { ENUMS, isHex } from './passports.js';
import { frameOf, VERGE_DEFAULTS } from './kit/layout.js';
import { hashString } from './kit/spec.js';

export const LANE_VERSION = 1;
export const LANE_FENCE_TYPES = [...ENUMS.fence, 'palisade', 'leaning-palisade'];
export const LANE_POLE_KINDS = ['stub', 'aframe', 'braced-stub', 'strut'];
export const LANE_FIXTURE_KINDS = ['yield-sign', 'concrete-pit'];

const BANNED_NAME = /толстихин/i;
const URL_RE = /https?:\/\/|data:image/i;

export function laneOrigin(doc, meta) {
  return toLocal(doc.origin.lon, doc.origin.lat, meta);
}

export function laneToWorld(e, s, origin) {
  return [origin[0] + e, origin[1] + s];
}

export function validateLane(doc) {
  const errors = [];
  const err = m => errors.push(m);
  const num = (v, name, min, max) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) err(`${name} must be a number in [${min}, ${max}]`);
  };
  const oneOf = (v, list, name) => { if (!list.includes(v)) err(`${name} "${v}" not in ${list.join('|')}`); };
  const hex = (v, name) => { if (!isHex(v)) err(`${name} must be #rrggbb`); };
  if (!doc || typeof doc !== 'object') return ['lane document is not an object'];
  if (doc.version !== LANE_VERSION) err(`version must be ${LANE_VERSION}`);
  if (typeof doc.id !== 'string' || !/^[a-z0-9-]+$/.test(doc.id)) err('id must be kebab-case');
  if (BANNED_NAME.test(JSON.stringify(doc))) err('lane data must not name the lane улица Толстихина');
  if (URL_RE.test(JSON.stringify(doc))) err('lane data must hold derived parameters only (no URLs/images)');

  num(doc.origin?.lat, 'origin.lat', 51.70, 51.80);
  num(doc.origin?.lon, 'origin.lon', 107.05, 107.15);
  num(doc.southEnd?.lat, 'southEnd.lat', 51.70, 51.80);
  num(doc.southEnd?.lon, 'southEnd.lon', 107.05, 107.15);
  if (!Array.isArray(doc.centreline) || doc.centreline.length < 2) err('centreline needs at least 2 points');
  else for (const [i, pt] of doc.centreline.entries()) {
    if (!Array.isArray(pt) || pt.length !== 2) err(`centreline[${i}] must be [lon, lat]`);
    else { num(pt[0], `centreline[${i}].lon`, 107.05, 107.15); num(pt[1], `centreline[${i}].lat`, 51.70, 51.80); }
  }

  const ids = new Set();
  const uniqueId = (item, kind) => {
    if (typeof item?.id !== 'string' || !/^[a-z0-9-]+$/.test(item.id)) err(`${kind}.id must be kebab-case`);
    else if (ids.has(item.id)) err(`duplicate id ${item.id}`);
    else ids.add(item.id);
  };

  for (const h of doc.houses || []) {
    uniqueId(h, 'house');
    num(h.e, `${h.id}.e`, -100, 100);
    num(h.s, `${h.id}.s`, -60, 200);
    num(h.facadeYawDeg, `${h.id}.facadeYawDeg`, -180, 180);
    const b = h.house;
    if (!b || typeof b !== 'object') { err(`${h.id}.house required`); continue; }
    num(b.widthM, `${h.id}.widthM`, 3, 25);
    num(b.depthM, `${h.id}.depthM`, 3, 20);
    oneOf(b.floors, ENUMS.floors, `${h.id}.floors`);
    oneOf(b.wall?.material, ENUMS.wallMaterial, `${h.id}.wall.material`);
    hex(b.wall?.color, `${h.id}.wall.color`);
    oneOf(b.roof?.shape, ENUMS.roofShape, `${h.id}.roof.shape`);
    oneOf(b.roof?.ridge, ENUMS.ridge, `${h.id}.roof.ridge`);
    oneOf(b.roof?.material, ENUMS.roofMaterial, `${h.id}.roof.material`);
    hex(b.roof?.color, `${h.id}.roof.color`);
    if (h.westCladding) {
      num(h.westCladding.spanRatio, `${h.id}.westCladding.spanRatio`, .1, .8);
      hex(h.westCladding.color, `${h.id}.westCladding.color`);
    }
    if (h.brickAnnex) {
      oneOf(h.brickAnnex.side, ['left', 'right'], `${h.id}.brickAnnex.side`);
      num(h.brickAnnex.widthM, `${h.id}.brickAnnex.widthM`, 1.5, 8);
      num(h.brickAnnex.depthM, `${h.id}.brickAnnex.depthM`, 2, 14);
      hex(h.brickAnnex.color, `${h.id}.brickAnnex.color`);
    }
    if (h.balcony) {
      num(h.balcony.widthM, `${h.id}.balcony.widthM`, 2, 12);
      num(h.balcony.depthM, `${h.id}.balcony.depthM`, .5, 2.5);
      num(h.balcony.floorY, `${h.id}.balcony.floorY`, 2, 4);
      hex(h.balcony.railColor, `${h.id}.balcony.railColor`);
    }
  }

  for (const o of doc.outbuildings || []) {
    uniqueId(o, 'outbuilding');
    num(o.e, `${o.id}.e`, -100, 100);
    num(o.s, `${o.id}.s`, -60, 200);
    num(o.facadeYawDeg, `${o.id}.facadeYawDeg`, -180, 180);
    num(o.w, `${o.id}.w`, 1.5, 20);
    num(o.d, `${o.id}.d`, 1.5, 16);
    oneOf(o.kind, ENUMS.outbuilding, `${o.id}.kind`);
    if (o.material) oneOf(o.material, ENUMS.outbuildingMaterial, `${o.id}.material`);
    hex(o.color, `${o.id}.color`);
    if (o.roofColor) hex(o.roofColor, `${o.id}.roofColor`);
    if (o.doorColor) hex(o.doorColor, `${o.id}.doorColor`);
  }

  for (const f of doc.fences || []) {
    uniqueId(f, 'fence');
    if (!Array.isArray(f.a) || f.a.length !== 2 || !Array.isArray(f.b) || f.b.length !== 2) err(`${f.id} needs a and b [e, s]`);
    else {
      num(f.a[0], `${f.id}.a[0]`, -100, 100); num(f.a[1], `${f.id}.a[1]`, -60, 200);
      num(f.b[0], `${f.id}.b[0]`, -100, 100); num(f.b[1], `${f.id}.b[1]`, -60, 200);
    }
    oneOf(f.type, LANE_FENCE_TYPES, `${f.id}.type`);
    hex(f.color, `${f.id}.color`);
    num(f.heightM, `${f.id}.heightM`, .4, 3);
    for (const g of f.gates || []) {
      oneOf(g.type, [...ENUMS.gate, 'wicket'], `${f.id}.gate.type`);
      num(g.t, `${f.id}.gate.t`, 0, 150);
      num(g.width, `${f.id}.gate.width`, .7, 6);
      hex(g.color, `${f.id}.gate.color`);
    }
  }

  for (const t of doc.trees || []) {
    uniqueId(t, 'tree');
    oneOf(t.kind, ['spruce', 'birch', 'apple'], `${t.id}.kind`);
    num(t.e, `${t.id}.e`, -100, 100);
    num(t.s, `${t.id}.s`, -60, 200);
    num(t.scale, `${t.id}.scale`, .35, 3);
  }

  for (const v of doc.verge || []) {
    uniqueId(v, 'verge');
    oneOf(v.kind, ENUMS.vergeItem, `${v.id}.kind`);
    num(v.e, `${v.id}.e`, -100, 100);
    num(v.s, `${v.id}.s`, -60, 200);
    if (v.color) hex(v.color, `${v.id}.color`);
  }

  for (const fx of doc.fixtures || []) {
    uniqueId(fx, 'fixture');
    oneOf(fx.kind, LANE_FIXTURE_KINDS, `${fx.id}.kind`);
    num(fx.e, `${fx.id}.e`, -100, 100);
    num(fx.s, `${fx.id}.s`, -60, 200);
  }

  const poleIds = new Set();
  for (const p of doc.poles || []) {
    uniqueId(p, 'pole');
    poleIds.add(p.id);
    oneOf(p.kind, LANE_POLE_KINDS, `${p.id}.kind`);
    num(p.e, `${p.id}.e`, -100, 100);
    num(p.s, `${p.id}.s`, -60, 200);
    num(p.heightM, `${p.id}.heightM`, 5, 12);
  }
  for (const span of doc.wireSpans || []) {
    if (!Array.isArray(span) || span.length !== 2 || !poleIds.has(span[0]) || !poleIds.has(span[1])) {
      err(`wireSpan [${span}] references unknown pole`);
    }
  }

  for (const r of doc.reserved || []) {
    uniqueId(r, 'reserved');
    num(r.e0, `${r.id}.e0`, -100, 100); num(r.e1, `${r.id}.e1`, -100, 100);
    num(r.s0, `${r.id}.s0`, -60, 200); num(r.s1, `${r.id}.s1`, -60, 200);
    if (!(r.e1 > r.e0 && r.s1 > r.s0)) err(`${r.id} must have e1 > e0 and s1 > s0`);
  }
  return errors;
}

export function loadLane(doc) {
  const errors = validateLane(doc);
  if (errors.length) throw new Error(`invalid lane data:\n${errors.join('\n')}`);
  return doc;
}

// Compute world-space lane layout from validated lane data and scene meta. Pure (no three.js).
export function layoutLane(doc, meta) {
  const origin = laneOrigin(doc, meta);
  const W = (e, s) => laneToWorld(e, s, origin);
  const houses = [], outbuildings = [], kitFencePlots = [], palisades = [], trees = [], verge = [], fixtures = [], poles = [];
  const rects = [], colliders = [], plots = [], reserved = [];

  for (const r of doc.reserved || []) {
    const [x, z] = W((r.e0 + r.e1) / 2, (r.s0 + r.s1) / 2);
    const rect = { x, z, w: r.e1 - r.e0, d: r.s1 - r.s0, angle: 0, id: r.id };
    reserved.push(rect);
    plots.push({ id: `reserved-${r.id}`, lane: true, seed: hashString(r.id), rect, fences: [] });
  }

  for (const h of doc.houses || []) {
    const [x, z] = W(h.e, h.s);
    const frame = frameOf(x, z, h.facadeYawDeg);
    const houseRect = { x, z, w: h.house.widthM, d: h.house.depthM, angle: frame.angle, kind: 'house', id: h.id };
    const passport = { id: h.id, house: h.house };
    const entry = {
      id: h.id, refId: h.refId, lane: true, seed: hashString(h.id), frame, yardSide: h.yardSide ?? 1,
      passport, house: houseRect, westCladding: h.westCladding ?? null, extraFlue: h.extraFlue ?? null,
      extraBrickChimney: h.extraBrickChimney ?? null,
      brickAnnex: h.brickAnnex ?? null, balcony: h.balcony ?? null, fences: [],
    };
    houses.push(entry);
    rects.push(houseRect);
    if (h.brickAnnex) {
      const a = h.brickAnnex, side = a.side === 'right' ? 1 : -1;
      const lx = side * (h.house.widthM / 2 + a.widthM / 2);
      const lz = -h.house.depthM / 2 + a.depthM / 2 + .2;
      const [ax, az] = frame.world(lx, lz);
      rects.push({ x: ax, z: az, w: a.widthM, d: a.depthM, angle: frame.angle, kind: 'annex', id: `${h.id}-annex` });
    }
  }

  for (const o of doc.outbuildings || []) {
    const [x, z] = W(o.e, o.s);
    const angle = -o.facadeYawDeg * Math.PI / 180;
    const ob = {
      id: o.id, refId: o.refId, x, z, w: o.w, d: o.d, angle, kind: o.kind,
      material: o.material, color: o.color, roof: o.roof, roofColor: o.roofColor,
      doorColor: o.doorColor, doorWidthM: o.doorWidthM, heightM: o.heightM,
      blankFront: !!o.blankFront, roofFlip: !!o.roofFlip, seed: hashString(o.id),
    };
    outbuildings.push(ob);
    rects.push(ob);
  }

  const allFenceSegments = [];
  for (const f of doc.fences || []) {
    const a = W(f.a[0], f.a[1]), b = W(f.b[0], f.b[1]);
    const inside = f.inside ? W(f.inside[0], f.inside[1]) : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < .3) continue;
    const gates = (f.gates || []).map(g => ({ ...g }));
    const run = {
      id: f.id, refId: f.refId, a, b, t0: 0, t1: len, len, inside,
      type: f.type, color: f.color, height: f.heightM, role: 'lane', gates,
      picketTop: f.picketTop, endPostStart: !!f.endPostStart,
      leanDeg: f.leanDeg ?? 0, props: f.props ?? [], seed: hashString(f.id),
    };
    allFenceSegments.push(run);
    if (f.type === 'palisade' || f.type === 'leaning-palisade') {
      palisades.push(run);
    } else {
      kitFencePlots.push({ id: f.id, lane: true, seed: run.seed, frame: { x: inside[0], z: inside[1] }, fences: [run] });
    }
    let spans = [[0, len]];
    for (const g of gates) {
      const g0 = g.t - g.width / 2, g1 = g.t + g.width / 2;
      spans = spans.flatMap(([u, v]) => (g1 <= u || g0 >= v) ? [[u, v]] : [[u, g0], [g1, v]].filter(([p, q]) => q - p > .05));
    }
    for (const [u, v] of spans) {
      colliders.push({
        a: [a[0] + (b[0] - a[0]) * u / len, a[1] + (b[1] - a[1]) * u / len],
        b: [a[0] + (b[0] - a[0]) * v / len, a[1] + (b[1] - a[1]) * v / len],
      });
    }
  }
  // Attach all lane fence runs to one lane grass host plot so summer fence-foot grass follows them
  // cleanly without triggering main-street passport weeds or procedural plot trees.
  plots.push({ id: 'lane-fences', lane: true, seed: hashString(`${doc.id}-fences`), fences: allFenceSegments });

  for (const t of doc.trees || []) {
    const [x, z] = W(t.e, t.s);
    trees.push({
      id: t.id, refId: t.refId, x, z, scale: t.scale, angle: (hashString(t.id) % 628) / 100,
      spruce: t.kind === 'spruce', ...(t.liftM ? { lift: t.liftM } : {}),
    });
  }

  for (const v of doc.verge || []) {
    const [x, z] = W(v.e, v.s);
    const d = VERGE_DEFAULTS[v.kind] || VERGE_DEFAULTS.heap;
    verge.push({
      id: v.id, refId: v.refId, kind: v.kind, x, z,
      l: v.lengthM ?? d.l, w: v.widthM ?? d.w, h: v.heightM ?? d.h,
      angle: -(v.yawDeg ?? 0) * Math.PI / 180, color: v.color ?? null, seed: hashString(v.id),
    });
  }

  for (const fx of doc.fixtures || []) {
    const [x, z] = W(fx.e, fx.s);
    const item = { ...fx, x, z, seed: hashString(fx.id) };
    fixtures.push(item);
    if (fx.kind === 'concrete-pit') {
      rects.push({ x, z, w: fx.w, d: fx.d, angle: 0, kind: 'fixture', id: fx.id });
    }
  }

  const poleById = new Map();
  for (const p of doc.poles || []) {
    const [x, z] = W(p.e, p.s);
    const entry = { ...p, x, z, seed: hashString(p.id) };
    poles.push(entry);
    poleById.set(p.id, entry);
  }
  const wireSpans = (doc.wireSpans || []).map(([a, b]) => [poleById.get(a), poleById.get(b)]).filter(([a, b]) => a && b);

  // Subtle trodden-dirt aprons for landCover (CH.track = 2) at the T-junction mouths and the verge
  // apron in front of A3/A8/A9 so the summer lane joins Tayozhnaya and Shkolnaya without a lawn lip.
  const nMouth = W(0, 1.5), sMouth = W(0, 133.5), laneMid = W(0, 67.5), a9Verge = W(12, -2.0);
  const groundTracks = [
    { x: nMouth[0], z: nMouth[1], w: 12, d: 9, angle: 0, ch: 2, v: .92, f: 2.2 },
    { x: sMouth[0], z: sMouth[1], w: 11, d: 8, angle: 0, ch: 2, v: .88, f: 2.0 },
    { x: laneMid[0], z: laneMid[1], w: 5.6, d: 132, angle: 0, ch: 2, v: .72, f: 1.4 },
    { x: a9Verge[0], z: a9Verge[1], w: 56, d: 5.5, angle: 0.05, ch: 2, v: .75, f: 1.8 },
  ];

  return {
    id: doc.id, origin, houses, outbuildings, kitFencePlots, palisades, trees, verge, fixtures,
    poles, wireSpans, rects, reserved, colliders, plots, groundTracks,
  };
}
