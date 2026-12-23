// House passports for the main street (data/main-street-houses.json): pure helpers, no three.js.
// A passport holds parameters observed in public street imagery (or satellite where there is none).
// Local frame as in geo.toLocal: x east, z south, metres.
//
// facadeYawDeg is the direction the street facade faces, as a rotation about +y applied to a house
// modelled with its facade towards +z (three.js `rotation.y = yaw`): facade normal = (sin yaw, cos yaw).
// 0 = faces south (+z), 90 = east (+x), 180 = north, -90 = west.
import { toLocal } from '../geo.js';
import { rectsOverlap } from './plan.js';
// Colours by role of a typed casing (windows second round), each optional: what the picture shows.
export const ROLE_KEYS = ['field', 'moulding', 'fretwork', 'boards', 'leaf', 'panelFrame', 'panelField', 'sash', 'lowerEnd'];

export const PASSPORT_VERSION = 1;

export const ENUMS = {
  source: ['street', 'satellite', 'owner'],
  confidence: ['high', 'medium', 'low'],
  side: ['N', 'S'],
  wallMaterial: ['log', 'siding', 'planks', 'brick', 'plaster'],
  cornerJoint: ['saddle', 'dovetail', 'boxed'],
  roofShape: ['gable', 'hip', 'half-hip', 'mansard', 'shed', 'gable-cross'],
  ridge: ['parallel', 'perpendicular'],
  roofMaterial: ['slate', 'profiled', 'metal-tile', 'seam', 'soft-tile', 'corrugated', 'rusty-corrugated'],
  gableFinish: ['planks', 'siding', 'log'],
  nalichnik: ['none', 'plain', 'carved', 'carved-crown', 'lace'],
  shutters: ['none', 'wooden', 'roller'],
  porchSide: ['front', 'left', 'right'],
  fence: ['picket', 'plank', 'profiled', 'stripe', 'lattice', 'mesh', 'metal-rail', 'concrete', 'none'],
  // Optional phase B refinements (kit details checked against the photos).
  gableBoards: ['vertical', 'horizontal', 'sunburst', 'chevron'],
  annexSide: ['left', 'right', 'yard'],
  fencePattern: ['vertical', 'horizontal'],
  gateSide: ['left', 'right'],
  crownShape: ['kokoshnik', 'pediment', 'trapezoid'],
  gate: ['swing', 'double', 'sliding', 'wicket'],
  outbuilding: ['shed', 'garage', 'banya', 'barn', 'greenhouse'],
  floors: [1, 1.5, 2],
  // Round 4 kit fields (all optional).
  chimneyType: ['brick', 'metal-pipe'],
  verandaSide: ['left', 'right'],
  picketTop: ['pointed', 'flat', 'rounded', 'fan'],
  gatePattern: ['vertical', 'chevron', 'x', 'diamond', 'frame', 'rails', 'scroll', 'chevron-diamond', 'frame-diamond'],
  gateTop: ['flat', 'arch'],
  outbuildingMaterial: ['boards', 'metal', 'siding', 'log'],
  vergeItem: ['slab', 'stone', 'board', 'heap'],
  // Round 4b: наличник library (src/village/kit/nalichniki.js) and shutter panels.
  nalichnikType: ['east-003', 'east-004', 'east-005', 'east-007', 'east-012', 'east-016', 'east-019', 'east-027', 'east-030', 'west-002', 'west-024', 'west-032'],
  shutterPanels: ['raised', 'outlined', 'inset', 'plain'],
  gateMaterial: ['metal', 'wood'],
  dormerKind: ['gable', 'skylight', 'inset'],
  pillarStyle: ['brick', 'round-gate'],
};

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = v => typeof v === 'string' && HEX.test(v);

// Validate a whole passports document. Returns a list of error strings (empty = valid).
// Satellite passports may leave attributes that cannot be seen from above as null
// (walls, windows, roof shape/colour when not legible); street/owner passports may not.
export function validatePassports(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return ['document is not an object'];
  if (doc.version !== PASSPORT_VERSION) errors.push(`version must be ${PASSPORT_VERSION}`);
  if (typeof doc.street !== 'string' || !doc.street) errors.push('street missing');
  if (typeof doc.source !== 'string' || !doc.source) errors.push('source missing');
  // Power poles measured in the street imagery: { lat, lon, ref } (powerLines.js pins).
  if (doc.poleRefs !== undefined) {
    if (!Array.isArray(doc.poleRefs)) errors.push('poleRefs must be an array');
    else for (const p of doc.poleRefs) {
      if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) errors.push('poleRefs entry needs lat and lon');
      if (typeof p?.ref !== 'string' || !p.ref) errors.push('poleRefs entry needs the ref it was measured in');
      if (p?.from !== undefined && !(Array.isArray(p.from) && p.from.length === 2 && p.from.every(Number.isFinite))) errors.push('poleRefs from must be [lat, lon]');
      if (p?.radiusM !== undefined && !(p.radiusM > 0 && p.radiusM <= 25)) errors.push('poleRefs radiusM must be 0..25 m');
      if (p?.sign !== undefined && p.sign !== 'crossing') errors.push('poleRefs sign must be crossing');
      if (p?.cage !== undefined && typeof p.cage !== 'boolean') errors.push('poleRefs cage must be boolean');
    }
  }
  // Generic village houses seen in the background of a street view (west/027 S): the GBA
  // footprint index of the generic house and only what the ref shows of it (wall material, roof,
  // gable and trim colours); size, place and everything else stay those of the generic plan.
  if (doc.genericLooks !== undefined) {
    const HEX = /^#[0-9a-f]{6}$/i;
    if (!Array.isArray(doc.genericLooks)) errors.push('genericLooks must be an array');
    else for (const g of doc.genericLooks) {
      if (!Number.isInteger(g?.gbaIndex) || g.gbaIndex < 0) errors.push('genericLooks entry needs gbaIndex');
      if (typeof g?.ref !== 'string' || !g.ref) errors.push('genericLooks entry needs the ref it was read from');
      if (g?.wall !== undefined && !['log', 'siding'].includes(g.wall)) errors.push('genericLooks wall must be log or siding');
      if (g?.roofMaterial !== undefined && !['metal', 'slate'].includes(g.roofMaterial)) errors.push('genericLooks roofMaterial must be metal or slate');
      for (const k of ['wallColor', 'roofColor', 'gableColor', 'trimColor']) if (g?.[k] !== undefined && !HEX.test(g[k])) errors.push(`genericLooks ${k} must be #rrggbb`);
    }
  }
  const isLL = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
  // Observed mouth of the road from the south (street.js alignWayEnd).
  if (doc.junctionMouth !== undefined) {
    const m = doc.junctionMouth;
    if (!isLL(m?.replaces) || !Array.isArray(m?.points) || !m.points.length || !m.points.every(isLL)) errors.push('junctionMouth needs replaces [lat, lon] and points [[lat, lon], ...]');
    if (!(m?.asphaltM >= 0 && m.asphaltM <= 60)) errors.push('junctionMouth asphaltM must be 0..60 m');
    if (m?.widthM !== undefined && !(m.widthM >= 3 && m.widthM <= 20)) errors.push('junctionMouth widthM must be 3..20 m');
    if (typeof m?.source !== 'string' || !m.source) errors.push('junctionMouth needs the refs it was read from');
    if (m?.corner !== undefined && (!Array.isArray(m.corner) || m.corner.length < 2 || !m.corner.every(isLL))) errors.push('junctionMouth corner must be [[lat, lon], ...] (two or more points)');
  }
  // Railing on the north verge: { from, to, source } (street.js sidewalkRuns north).
  if (doc.northRail !== undefined) {
    const r = doc.northRail;
    if (!isLL(r?.from) || !isLL(r?.to)) errors.push('northRail needs from and to [lat, lon]');
    if (typeof r?.source !== 'string' || !r.source) errors.push('northRail needs the refs it was read from');
  }
  if (!Array.isArray(doc.houses) || !doc.houses.length) return [...errors, 'houses must be a non-empty array'];
  const ids = new Set();
  for (const p of doc.houses) {
    const e = validatePassport(p);
    errors.push(...e.map(m => `${p?.id ?? '?'}: ${m}`));
    if (ids.has(p?.id)) errors.push(`duplicate id ${p.id}`);
    ids.add(p?.id);
  }
  return errors;
}

export function validatePassport(p) {
  const errors = [];
  const err = m => errors.push(m);
  const num = (v, name, min, max) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) err(`${name} must be a number in [${min}, ${max}]`);
  };
  const oneOf = (v, list, name) => { if (!list.includes(v)) err(`${name} "${v}" not in ${list.join('|')}`); };
  const hex = (v, name) => { if (!isHex(v)) err(`${name} must be #rrggbb`); };
  const opt = (v, fn) => { if (v !== null && v !== undefined) fn(v); };
  if (!p || typeof p !== 'object') return ['passport is not an object'];

  if (typeof p.id !== 'string' || !/^[a-z0-9-]+$/.test(p.id)) err('id must be kebab-case');
  if (!Array.isArray(p.refs)) err('refs must be an array');
  else for (const r of p.refs) if (typeof r !== 'string' || !/^(east|west|sat)\/\d{3}$/.test(r)) err(`bad ref ${r}`);
  oneOf(p.source, ENUMS.source, 'source');
  oneOf(p.confidence, ENUMS.confidence, 'confidence');
  if (p.source === 'street' && !p.refs?.length) err('street passport needs refs');
  num(p.lat, 'lat', 51.70, 51.80);
  num(p.lon, 'lon', 107.05, 107.15);
  oneOf(p.side, ENUMS.side, 'side');
  num(p.setbackM, 'setbackM', 0, 60);
  num(p.facadeYawDeg, 'facadeYawDeg', -180, 180);
  if (p.footprintIndex !== null && !(Number.isInteger(p.footprintIndex) && p.footprintIndex >= 0)) err('footprintIndex must be an integer or null');
  if (typeof p.mergedFootprint !== 'boolean') err('mergedFootprint must be boolean');
  if (p.footprintIndex === null && p.mergedFootprint) err('mergedFootprint without footprintIndex');
  if (typeof p.notes !== 'string') err('notes must be a string');
  const sat = p.source === 'satellite';

  if (p.house !== null) {
    const h = p.house;
    if (!h || typeof h !== 'object') err('house must be an object or null');
    else {
      num(h.widthM, 'house.widthM', 3, 30);
      num(h.depthM, 'house.depthM', 3, 30);
      if (!(sat && h.floors === null)) oneOf(h.floors, ENUMS.floors, 'house.floors');
      if (h.wall === null) { if (!sat) err('house.wall required'); } else {
        oneOf(h.wall?.material, ENUMS.wallMaterial, 'wall.material');
        hex(h.wall?.color, 'wall.color');
        opt(h.wall?.logDiameterCm, v => num(v, 'wall.logDiameterCm', 10, 45));
        if (h.wall?.cornerJoint !== null) oneOf(h.wall?.cornerJoint, ENUMS.cornerJoint, 'wall.cornerJoint');
        // wall.band: a horizontal painted band on siding/plaster walls (east/024 S shop: green
        // siding through the window row between grey-blue upper and lower siding).
        opt(h.wall?.band, b => {
          hex(b?.color, 'wall.band.color');
          num(b?.fromM, 'wall.band.fromM', 0, 6); num(b?.toM, 'wall.band.toM', 0.1, 7);
          if (!(b.toM > b.fromM)) err('wall.band.toM must be above fromM');
          if (h.wall.material === 'log' || h.wall.material === 'planks') err('wall.band only on box walls');
        });
        // wall.vertical: vertical profiled/corrugated metal siding (east/024 S shop) or vertical wooden boards (east/037 N, east/039 N).
        opt(h.wall?.vertical, v => {
          if (typeof v !== 'boolean') err('wall.vertical must be boolean');
          else if (v && h.wall.material !== 'siding' && h.wall.material !== 'planks') err('wall.vertical only on siding or planks walls');
        });
        // wall.cornerColor: contrasting painted boxed corner boards (east/037 N blue corner board on green planks).
        opt(h.wall?.cornerColor, v => hex(v, 'wall.cornerColor'));
        // wall.sideColor: differently clad or painted side walls (east/039 N dark green west wall on olive-green n-1799).
        opt(h.wall?.sideColor, v => hex(v, 'wall.sideColor'));
      }
      const r = h.roof;
      if (!r || typeof r !== 'object') err('house.roof required');
      else {
        if (!(sat && r.shape === null)) oneOf(r.shape, ENUMS.roofShape, 'roof.shape');
        if (!(sat && r.ridge === null)) oneOf(r.ridge, ENUMS.ridge, 'roof.ridge');
        if (!(sat && r.pitchDeg === null)) num(r.pitchDeg, 'roof.pitchDeg', 5, 80);
        if (!(sat && r.material === null)) oneOf(r.material, ENUMS.roofMaterial, 'roof.material');
        if (!(sat && r.color === null)) hex(r.color, 'roof.color');
        if (!(sat && r.overhangM === null)) num(r.overhangM, 'roof.overhangM', 0, 1.5);
        if (r.gableFinish !== null) oneOf(r.gableFinish, ENUMS.gableFinish, 'roof.gableFinish');
        opt(r.gableColor, v => hex(v, 'roof.gableColor'));
        opt(r.gableBoards, v => oneOf(v, ENUMS.gableBoards, 'roof.gableBoards'));
        opt(r.trimColor, v => hex(v, 'roof.trimColor'));
        // roof.endColor: contrasting hip-end slope colour (east/039 N rusty hip end on pale corrugated roof).
        opt(r.endColor, v => hex(v, 'roof.endColor'));
        opt(r.upperPitchDeg, v => num(v, 'roof.upperPitchDeg', 10, 50));
        opt(r.dormers, v => {
          if (!Array.isArray(v)) return err('roof.dormers must be an array');
          for (const dm of v) {
            oneOf(dm.side, ['left', 'right'], 'dormer.side');
            opt(dm.at, a => num(a, 'dormer.at', 0, 1));
            opt(dm.kind, k => oneOf(k, ENUMS.dormerKind, 'dormer.kind'));
            opt(dm.widthM, w2 => num(w2, 'dormer.widthM', .4, 3));
            opt(dm.heightM, h2 => num(h2, 'dormer.heightM', .5, 2.5));
          }
        });
        for (const k of ['gableArch', 'frieze', 'hipUpper', 'bareGable']) opt(r[k], v => { if (typeof v !== 'boolean') err(`roof.${k} must be boolean`); });
      }
      if (h.windows === null) { if (!sat) err('house.windows required'); } else {
        const w = h.windows;
        num(w?.street, 'windows.street', 0, 12);
        num(w?.side, 'windows.side', 0, 12);
        hex(w?.frameColor, 'windows.frameColor');
        opt(w?.heightM, v => num(v, 'windows.heightM', .5, 2.6));
        opt(w?.widthM, v => num(v, 'windows.widthM', .4, 2.8));
        opt(w?.panes, v => { if (!(Number.isInteger(v) && v >= 1 && v <= 4)) err('windows.panes must be 1..4'); });
        // streetSpanM [x0, x1]: house-local span of the street windows when the ref shows them in one
        // part of a long front only (east/043 N n-1706: two windows in the east half, logs to the west).
        opt(w?.streetSpanM, v => {
          if (!Array.isArray(v) || v.length !== 2) return err('windows.streetSpanM must be [x0, x1]');
          num(v[0], 'windows.streetSpanM[0]', -15, 15); num(v[1], 'windows.streetSpanM[1]', -15, 15);
          if (!(v[1] - v[0] >= 1)) err('windows.streetSpanM must span at least 1 m');
          if (Math.max(Math.abs(v[0]), Math.abs(v[1])) > h.widthM / 2) err('windows.streetSpanM must stay on the front');
        });
        // empty: the ref shows bare openings with no glass or casement (east/042 S derelict hut).
        opt(w?.empty, v => { if (typeof v !== 'boolean') err('windows.empty must be boolean'); });
        opt(w?.upper, u => {
          if (!u || typeof u !== 'object') return err('windows.upper must be an object');
          opt(u.widthM, v => num(v, 'windows.upper.widthM', .5, 4));
          opt(u.heightM, v => num(v, 'windows.upper.heightM', .5, 2.2));
          opt(u.xM, v => num(v, 'windows.upper.xM', -6, 6));
          opt(u.topGapM, v => num(v, 'windows.upper.topGapM', .05, 2));
          opt(u.panes, v => { if (!(Number.isInteger(v) && v >= 1 && v <= 4)) err('windows.upper.panes must be 1..4'); });
        });
        opt(w?.nalichnik, n => { oneOf(n.style, ENUMS.nalichnik, 'nalichnik.style'); hex(n.color, 'nalichnik.color'); opt(n.crownColor, v => hex(v, 'nalichnik.crownColor')); opt(n.crownShape, v => oneOf(v, ENUMS.crownShape, 'nalichnik.crownShape')); opt(n.type, v => oneOf(v, ENUMS.nalichnikType, 'nalichnik.type')); opt(n.insertColor, v => hex(v, 'nalichnik.insertColor')); opt(n.roles, r => { if (!r || typeof r !== 'object' || Array.isArray(r)) return err('nalichnik.roles must be an object'); for (const [k, v] of Object.entries(r)) { oneOf(k, ROLE_KEYS, 'nalichnik.roles'); hex(v, `nalichnik.roles.${k}`); } }); });
        opt(w?.shutters, s => {
          oneOf(s.type, ENUMS.shutters, 'shutters.type'); hex(s.color, 'shutters.color');
          opt(s.closed, v => { if (typeof v !== 'boolean') err('shutters.closed must be boolean'); });
          opt(s.panels, v => oneOf(v, ENUMS.shutterPanels, 'shutters.panels')); opt(s.panelColor, v => hex(v, 'shutters.panelColor'));
        });
      }
      for (const k of ['chimney', 'veranda']) if (!(sat && h[k] === null) && typeof h[k] !== 'boolean') err(`house.${k} must be boolean`);
      opt(h.chimneyType, v => oneOf(v, ENUMS.chimneyType, 'house.chimneyType'));
      opt(h.chimneyCount, v => { if (!(Number.isInteger(v) && v >= 1 && v <= 3)) err('house.chimneyCount must be 1..3'); });
      opt(h.chimneyColor, v => hex(v, 'house.chimneyColor'));
      opt(h.chimneyAt, v => num(v, 'house.chimneyAt', .05, .95));
      opt(h.verandaSide, v => oneOf(v, ENUMS.verandaSide, 'house.verandaSide'));
      opt(h.porch, v => { oneOf(v.side, ENUMS.porchSide, 'porch.side'); if (typeof v.roofed !== 'boolean') err('porch.roofed must be boolean'); });
      if (!(sat && h.basementM === null)) num(h.basementM, 'house.basementM', 0, 2);
      opt(h.plinthColor, v => hex(v, 'house.plinthColor'));
      opt(h.wallHeightM, v => num(v, 'house.wallHeightM', 2, 7));
      opt(h.annex, a => {
        oneOf(a.side, ENUMS.annexSide, 'annex.side');
        opt(a.widthM, v => num(v, 'annex.widthM', 1, 12)); opt(a.depthM, v => num(v, 'annex.depthM', 1, 15));
        opt(a.color, v => hex(v, 'annex.color'));
        opt(a.roofColor, v => hex(v, 'annex.roofColor'));
        opt(a.heightM, v => num(v, 'annex.heightM', 1.5, 4));
        opt(a.horizontal, v => { if (typeof v !== 'boolean') err('annex.horizontal must be boolean'); });
        opt(a.glazingColor, v => hex(v, 'annex.glazingColor'));
        if (typeof a.glazed !== 'boolean') err('annex.glazed must be boolean');
      });
      // Commercial arched entrance canopies with porch steps and railings (east/022-024 S shop).
      opt(h.canopies, list => {
        if (!Array.isArray(list)) return err('house.canopies must be an array');
        for (const c of list) {
          if (!c || typeof c !== 'object') { err('canopy must be an object'); continue; }
          oneOf(c.side, ENUMS.porchSide, 'canopy.side');
          num(c.atM, 'canopy.atM', -15, 15);
          opt(c.widthM, v => num(v, 'canopy.widthM', 1.2, 6));
          opt(c.depthM, v => num(v, 'canopy.depthM', .8, 3.5));
          hex(c.color, 'canopy.color');
          opt(c.frameColor, v => hex(v, 'canopy.frameColor'));
          opt(c.stepColor, v => hex(v, 'canopy.stepColor'));
          opt(c.steps, v => oneOf(v, ['front', 'left', 'right', 'both'], 'canopy.steps'));
          opt(c.sign, v => { if (typeof v !== 'boolean') err('canopy.sign must be boolean'); });
        }
      });
      // Satellite dish on the street wall (west/009 N n-1361: red dish at the green corner).
      opt(h.dish, v => { hex(v.color, 'dish.color'); oneOf(v.side, ENUMS.annexSide.slice(0, 2), 'dish.side'); });
      if (typeof h.notes !== 'string') err('house.notes must be a string');
    }
  }

  opt(p.fence, f => {
    // 'poles': a low post-and-rail front garden (east/020 S in front of s-2203).
    oneOf(f.type, [...ENUMS.fence, 'poles'], 'fence.type');
    hex(f.color, 'fence.color');
    if (f.type === 'stripe') hex(f.color2, 'fence.color2'); else opt(f.color2, v => hex(v, 'fence.color2'));
    num(f.heightM, 'fence.heightM', 0, 3.5);
    num(f.lengthM, 'fence.lengthM', 0, 80);
    opt(f.yardType, v => oneOf(v, ENUMS.fence, 'fence.yardType'));
    opt(f.yardColor, v => hex(v, 'fence.yardColor'));
    // Capped / flush painted plank yard line behind a different front garden (east/011 N n-2343).
    opt(f.yardCapColor, v => hex(v, 'fence.yardCapColor'));
    // The yard line behind a low garden fence is this tall in the ref (west/016 S 2.2 m green planks).
    opt(f.yardHeightM, v => num(v, 'fence.yardHeightM', .5, 3.5));
    opt(f.pattern, v => oneOf(v, ENUMS.fencePattern, 'fence.pattern'));
    opt(f.gateSide, v => oneOf(v, ENUMS.gateSide, 'fence.gateSide'));
    opt(f.gardenM, v => num(v, 'fence.gardenM', 0, 12));
    opt(f.yardLengthM, v => num(v, 'fence.yardLengthM', 1, 30));
    // Front garden turns back this far from the house centre on the yard side (default: past the corner).
    opt(f.returnAtM, v => num(v, 'fence.returnAtM', 0, 12));
    // Gap (m) along the yard line from the house corner to the first gate, as seen in the ref.
    opt(f.gateOffsetM, v => num(v, 'fence.gateOffsetM', -6, 20));
    opt(f.overrunM, v => num(v, 'fence.overrunM', 0, 3));
    opt(f.drive, v => oneOf(v, ['gravel', 'paving'], 'fence.drive'));
    opt(f.apronM, v => num(v, 'fence.apronM', 0, 20));
    // Plot side fence seen in the ref (west/023 S gate bay; east/022-024 S shop east fence): starts at the street fence line.
    opt(f.sideFence, v => {
      if (!v || typeof v !== 'object') return err('fence.sideFence must be an object');
      oneOf(v.side, ['left', 'right'], 'fence.sideFence.side');
      hex(v.color, 'fence.sideFence.color');
      num(v.heightM, 'fence.sideFence.heightM', .8, 3);
      opt(v.type, t => oneOf(t, ENUMS.fence, 'fence.sideFence.type'));
      opt(v.lengthM, l => num(l, 'fence.sideFence.lengthM', 1, 40));
    });
    opt(f.ornamental, v => { if (typeof v !== 'boolean') err('fence.ornamental must be boolean'); });
    opt(f.pillarColor, v => hex(v, 'fence.pillarColor'));
    opt(f.pillarStyle, v => oneOf(v, ENUMS.pillarStyle, 'fence.pillarStyle'));
    const gateCheck = g => {
      oneOf(g.type, ENUMS.gate, 'gate.type');
      hex(g.color, 'gate.color');
      if (typeof g.roofed !== 'boolean' || typeof g.wicket !== 'boolean') err('gate.roofed/wicket must be boolean');
      opt(g.pattern, v => oneOf(v, ENUMS.gatePattern, 'gate.pattern'));
      opt(g.patternColor, v => hex(v, 'gate.patternColor'));
      opt(g.material, v => oneOf(v, ENUMS.gateMaterial, 'gate.material'));
      // Side of the gate the wicket stands on in the street view (east/007 N: right of the gate).
      opt(g.wicketSide, v => { oneOf(v, ['left', 'right'], 'gate.wicketSide'); if (!g.wicket) err('gate.wicketSide needs a wicket'); });
      // railBreak false: the ref shows the street railing running on in front of this gate (east/044 S).
      opt(g.railBreak, v => { if (typeof v !== 'boolean') err('gate.railBreak must be boolean'); });
      // Gate width seen in the ref when it differs from the type default (GATE_WIDTH).
      opt(g.widthM, v => num(v, 'gate.widthM', g.type === 'wicket' ? .7 : 1.5, 6));
      // Wicket in other boards than the gate (west/033 N: brown plank door beside a green gate).
      opt(g.wicketColor, v => { hex(v, 'gate.wicketColor'); if (!g.wicket) err('gate.wicketColor needs a wicket'); });
      // Top edge of a metal gate (east/003 N n-2505: one segmental arch over the double gate, a
      // lower one over the wicket). 'scroll' (forged lyre scrolls, arched and middle rails, lattice
      // under the wicket rail) is drawn on arched metal gates only.
      // Gate height seen in the ref when the gate stands well above its fence (east/003 N: ~2.3 m).
      opt(g.heightM, v => num(v, 'gate.heightM', 1.2, 3));
      opt(g.top, v => { oneOf(v, ENUMS.gateTop, 'gate.top'); if (v === 'arch' && (g.material ?? 'metal') !== 'metal') err('gate.top arch needs a metal gate'); });
      if (g.pattern === 'scroll' && g.top !== 'arch') err('gate.pattern scroll needs gate.top arch');
      // Contrasting painted wooden gate posts and leaf perimeter frame (east/011 N teal posts around pale chevron gate).
      opt(g.postColor, v => hex(v, 'gate.postColor'));
    };
    opt(f.gate, gateCheck);
    opt(f.picketTop, v => oneOf(v, ENUMS.picketTop, 'fence.picketTop'));
    opt(f.picketGapM, v => num(v, 'fence.picketGapM', .01, .3));
    opt(f.diamonds, v => hex(v, 'fence.diamonds'));
    // Two crossed braces nailed over each picket section (west/010 S s-1349: white X on teal).
    opt(f.braces, v => hex(v, 'fence.braces'));
    opt(f.postColor, v => hex(v, 'fence.postColor'));
    // Painted cap board along the top of a picket fence (a different colour in the ref).
    opt(f.capColor, v => hex(v, 'fence.capColor'));
    opt(f.hidesFacade, v => { if (typeof v !== 'boolean') err('fence.hidesFacade must be boolean'); });
    opt(f.spanPlot, v => { if (typeof v !== 'boolean') err('fence.spanPlot must be boolean'); });
    opt(f.footWeeds, v => num(v, 'fence.footWeeds', 0, 1.5));
    opt(f.extra, list => {
      if (!Array.isArray(list)) return err('fence.extra must be an array');
      for (const x of list) {
        // 'poles' (прясло: posts and two long rails) only as an extra run (east/042 S broken rail fence).
        // 'none': the ref shows no fence on this end of the street line (east/044 S: open grass in
        // front of the east block of s-1723); it only cuts the line back.
        oneOf(x.type, [...ENUMS.fence, 'poles'], 'fence.extra.type');
        hex(x.color, 'fence.extra.color');
        oneOf(x.side, ['left', 'right'], 'fence.extra.side');
        num(x.lengthM, 'fence.extra.lengthM', .5, 40);
        opt(x.heightM, v => num(v, 'fence.extra.heightM', .3, 3.5));
        opt(x.offsetM, v => num(v, 'fence.extra.offsetM', -10, 10));
        // insetM: the ref shows this run ending this far short of the plot end (east/044 S: a barn wall
        // stands in the gap; a 'none' extra of that length clears the line there).
        opt(x.insetM, v => num(v, 'fence.extra.insetM', 0, 30));
        opt(x.picketTop, v => oneOf(v, ENUMS.picketTop, 'fence.extra.picketTop'));
        opt(x.picketGapM, v => num(v, 'fence.extra.picketGapM', .01, .3));
        opt(x.capColor, v => hex(v, 'fence.extra.capColor'));
        opt(x.pattern, v => oneOf(v, ENUMS.fencePattern, 'fence.extra.pattern'));
        // keepLine: the ref shows this run standing in front of (offsetM) the street line, which
        // carries on behind it (west/015 N lattice garden before the teal boards); returnEnd: it
        // turns back to the line at its inner end.
        opt(x.keepLine, v => { if (typeof v !== 'boolean') err('fence.extra.keepLine must be boolean'); });
        opt(x.returnEnd, v => { if (typeof v !== 'boolean') err('fence.extra.returnEnd must be boolean'); });
        if (x.returnEnd && !x.offsetM) err('fence.extra.returnEnd needs offsetM');
        // A second gate seen in the ref on this run (from its end nearer the house).
        opt(x.gate, gateCheck);
      }
    });
  });
  if (p.house === null && p.fence === null) err('passport needs a house or a fence');

  // Plot extent beyond the house half (m) on the house-local left (-x) / right (+x), from the ref.
  opt(p.plotExtentM, e => { for (const k of Object.keys(e)) { oneOf(k, ['left', 'right'], 'plotExtentM key'); num(e[k], `plotExtentM.${k}`, .3, 30); } });
  // Open side lane the ref shows on one side of the plot (a side street or a lane to the fields):
  // the plot stops at its plotExtentM on that side, no filler fence crosses to the neighbour, and
  // the lane is packed earth widthM wide from the street fence line back depthM.
  opt(p.sideLane, l => {
    oneOf(l.side, ['left', 'right'], 'sideLane.side');
    num(l.widthM, 'sideLane.widthM', 2, 30); num(l.depthM, 'sideLane.depthM', 2, 80);
    if (p.plotExtentM?.[l.side] === undefined) err('sideLane needs plotExtentM on the same side');
  });
  // Open side street beside this plot (east/022 S east of the shop): keeps both sides clear of filler fences.
  opt(p.sideStreet, v => oneOf(v, ['left', 'right'], 'sideStreet'));
  opt(p.cars, cars => {
    if (!Array.isArray(cars)) return err('cars must be an array');
    for (const c of cars) {
      oneOf(c.kind, ['car', 'truck'], 'car.kind'); hex(c.color, 'car.color'); opt(c.yawDeg, v => num(v, 'car.yawDeg', -60, 60));
      opt(c.offsetM, v => {
        if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite)) err('car.offsetM must be [along, out]');
        else { num(v[0], 'car.offsetM[0]', -12, 12); num(v[1], 'car.offsetM[1]', -2, 12); }
      });
    }
  });
  // Large garden trees seen in the ref in front of (often hiding) the house: [along, back] from
  // the passport point (along: + to the right in the street view; back: behind the fence line).
  opt(p.trees, trees => {
    if (!Array.isArray(trees)) return err('trees must be an array');
    for (const t of trees) {
      oneOf(t.kind, ['leafy', 'birch', 'spruce', 'apple', 'shrub'], 'tree.kind');
      if (!Array.isArray(t.offsetM) || t.offsetM.length !== 2 || !t.offsetM.every(Number.isFinite)) err('tree.offsetM must be [along, back]');
      // Young spruces (east/038 S, ~5 m) and garden shrubs (east/015 N house 45) go down to .35.
      // Old leafy street trees (east/020 S, one ~13 m crown by the road) go up to 7.
      num(t.scale, 'tree.scale', t.kind === 'spruce' || t.kind === 'shrub' ? .35 : .5, t.kind === 'leafy' ? 7 : 3.5);
      // liftM (spruce): the ref shows the lower branches gone up to this height above the ground.
      opt(t.liftM, v => { if (t.kind !== 'spruce') err('tree.liftM is for spruces'); num(v, 'tree.liftM', 0, 4); });
      // crownWidth (spruce): the ref shows a narrower (or wider) crown than the default cone (east/033 N).
      opt(t.crownWidth, v => { if (t.kind !== 'spruce') err('tree.crownWidth is for spruces'); num(v, 'tree.crownWidth', .5, 1.3); });
      // skirtM (old leafy street tree, scale > 3.5): the ref shows the lowest leaves of the crown
      // edge this high above the ground (west/017 N: over the gate, not down to .6 m).
      opt(t.skirtM, v => { if (!(t.kind === 'leafy' && t.scale > 3.5)) err('tree.skirtM is for old leafy trees (scale > 3.5)'); num(v, 'tree.skirtM', .3, 3); });
    }
  });
  // Things lying in the verge in front of the street fence, as seen in the ref: concrete
  // slabs / kerb beams, stones, boards, a gravel heap. offsetM = [along, out]: along as for
  // trees, out = metres in front of the street fence line toward the road.
  opt(p.verge, items => {
    if (!Array.isArray(items)) return err('verge must be an array');
    for (const v of items) {
      oneOf(v.kind, ENUMS.vergeItem, 'verge.kind');
      if (!Array.isArray(v.offsetM) || v.offsetM.length !== 2 || !v.offsetM.every(Number.isFinite)) err('verge.offsetM must be [along, out]');
      else num(v.offsetM[1], 'verge.offsetM[1]', 0, 12); // 12: wide verge at the east/001 junction
      opt(v.lengthM, x => num(x, 'verge.lengthM', .2, 12));
      opt(v.widthM, x => num(x, 'verge.widthM', .1, 5));
      opt(v.heightM, x => num(x, 'verge.heightM', .03, 1.5));
      opt(v.yawDeg, x => num(x, 'verge.yawDeg', -90, 90));
      // color: the ref shows a pile of another material (east/001 N orange sand heap).
      opt(v.color, x => hex(x, 'verge.color'));
    }
  });
  if (!Array.isArray(p.outbuildings)) err('outbuildings must be an array');
  else for (const o of p.outbuildings) {
    oneOf(o.kind, ENUMS.outbuilding, 'outbuilding.kind');
    if (typeof o.roof !== 'string') err('outbuilding.roof must be a string');
    hex(o.color, 'outbuilding.color');
    if (!Array.isArray(o.approxOffsetM) || o.approxOffsetM.length !== 2 || !o.approxOffsetM.every(Number.isFinite)) err('outbuilding.approxOffsetM must be [along, back]');
    opt(o.material, v => oneOf(v, ENUMS.outbuildingMaterial, 'outbuilding.material'));
    opt(o.doorColor, v => hex(v, 'outbuilding.doorColor'));
    opt(o.roofColor, v => hex(v, 'outbuilding.roofColor'));
    // sizeM [width along the street, depth]: the ref shows a building smaller or larger than the kind default.
    opt(o.sizeM, v => { if (!Array.isArray(v) || v.length !== 2) return err('outbuilding.sizeM must be [w, d]'); num(v[0], 'outbuilding.sizeM[0]', 1.5, 12); num(v[1], 'outbuilding.sizeM[1]', 1.5, 12); });
    // doorTrim: painted frame around each door leaf plus a middle rail (garage/barn double doors).
    opt(o.doorTrim, v => hex(v, 'outbuilding.doorTrim'));
    // doorWidthM: the ref shows a narrower double door than the kind default (east/035 N log shed).
    opt(o.doorWidthM, v => num(v, 'outbuilding.doorWidthM', .6, 4));
    opt(o.heightM, v => num(v, 'outbuilding.heightM', 1.1, 5));
    opt(o.roofFlip, v => { if (typeof v !== 'boolean') err('outbuilding.roofFlip must be boolean'); });
    // pitchDeg: the ref shows a steeper (or flatter) roof than the kind default (west/033 N log shed lean-to).
    opt(o.pitchDeg, v => num(v, 'outbuilding.pitchDeg', 5, 45));
    // blankFront: the ref shows a plain wall to the street (doors open into the yard).
    opt(o.blankFront, v => { if (typeof v !== 'boolean') err('outbuilding.blankFront must be boolean'); });
    // upperBoardsM / upperColor: the ref shows a log barn finished with vertical boards above the logs (east/044 S).
    opt(o.upperBoardsM, v => num(v, 'outbuilding.upperBoardsM', .3, 2.5));
    opt(o.upperColor, v => hex(v, 'outbuilding.upperColor'));
    // rustyRoof: the ref shows old rust-brown corrugated iron on the outbuilding (east/044 S lean-to).
    opt(o.rustyRoof, v => { if (typeof v !== 'boolean') err('outbuilding.rustyRoof must be boolean'); });
  }
  return errors;
}

// ------------------------------------------------------------------ geometry ----

export function passportLocal(p, meta) {
  return toLocal(p.lon, p.lat, meta);
}

// Facade normal (unit vector in x, z) for a yaw in degrees.
export function facadeDirection(yawDeg) {
  const a = yawDeg * Math.PI / 180;
  return [Math.sin(a), Math.cos(a)];
}

// Yaw (degrees, -180..180) of a facade facing along the vector (dx, dz).
export function yawFromVector(dx, dz) {
  return Math.atan2(dx, dz) * 180 / Math.PI;
}

// Local polylines of a named OSM street (LineString / MultiLineString features).
export function streetLines(features, meta, name) {
  const lines = [];
  for (const f of features) {
    if (f.properties?.name !== name) continue;
    const g = f.geometry;
    const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const part of parts) lines.push(part.map(([lon, lat]) => toLocal(lon, lat, meta)));
  }
  return lines;
}

// Nearest point on a set of polylines: { distance, point: [x, z], dir: unit segment direction }.
export function nearestOnLines(x, z, lines) {
  let best = { distance: Infinity, point: null, dir: null };
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1], len2 = dx * dx + dz * dz;
    if (!len2) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
    const px = a[0] + t * dx, pz = a[1] + t * dz, d = Math.hypot(x - px, z - pz);
    if (d < best.distance) { const l = Math.sqrt(len2); best = { distance: d, point: [px, pz], dir: [dx / l, dz / l] }; }
  }
  return best;
}

// Yaw of a facade at (x, z) facing perpendicular to the nearest street segment, towards the street.
export function yawTowardStreet(x, z, lines) {
  const { point, dir } = nearestOnLines(x, z, lines);
  if (!point) return 0;
  let nx = -dir[1], nz = dir[0];
  if (nx * (point[0] - x) + nz * (point[1] - z) < 0) { nx = -nx; nz = -nz; }
  return yawFromVector(nx, nz);
}

// Signed smallest difference between two yaws, degrees in (-180, 180].
export function yawDelta(a, b) {
  const d = ((a - b) % 360 + 540) % 360 - 180;
  return d === -180 ? 180 : d;
}

// Oriented house rectangle in the plan.js convention: w along (cos angle, sin angle), d across.
// w = widthM runs along the street (perpendicular to the facade normal), d = depthM.
export function passportRect(p, meta) {
  if (!p.house) return null;
  const [x, z] = passportLocal(p, meta);
  return { x, z, w: p.house.widthM, d: p.house.depthM, angle: -p.facadeYawDeg * Math.PI / 180 };
}

// Pairs of passport ids whose house rectangles overlap (shrunk by `margin` metres on each side).
export function overlappingHouses(passports, meta, margin = 0) {
  const rects = passports.map(p => [p.id, passportRect(p, meta)]).filter(([, r]) => r);
  const shrunk = rects.map(([id, r]) => [id, { ...r, w: Math.max(.1, r.w - 2 * margin), d: Math.max(.1, r.d - 2 * margin) }]);
  const pairs = [];
  for (let i = 0; i < shrunk.length; i++) for (let j = i + 1; j < shrunk.length; j++)
    if (rectsOverlap(shrunk[i][1], shrunk[j][1])) pairs.push([shrunk[i][0], shrunk[j][0]]);
  return pairs;
}

// Parse + validate; throws with all errors so a bad file fails loudly at load time.
export function loadPassports(doc) {
  const errors = validatePassports(doc);
  if (errors.length) throw new Error(`invalid passports:\n${errors.join('\n')}`);
  return doc.houses;
}
