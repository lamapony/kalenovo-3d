// Наличники of улица Толстихина: a library of window-casing types, each named after the street
// imagery frame it was measured from (round "windows": every type drawn anew from its crop).
// Pure (no three.js): a type resolves to a list of parts in window-local metres, x across the
// window (0 = centre), y up from the bottom of the glazed opening (0) to its top (wh), z out of
// the wall from the casing base. Parts: boxes, outlines extruded off the wall ('shape', 'poly'),
// mouldings swept across the window ('sweep': cove, fillet, bead) and fretwork strokes ('stroke':
// a centre line sawn out of a board of width w). casingGeom.js turns them into triangles.
// Roles pick the colour: 'frame' (casing, sill, apron), 'crown' (frieze, cornice, pediment) and
// 'insert' (the laid-on fretwork and the contrasting lines). `lod: 'detail'` parts are drawn near.
//
// In every pediment type the cornice moulding itself is bent: one band of one thickness runs
// level from the end, turns up at the foot of the gable, climbs to the apex, comes down and runs
// level to the other end, mitred at the bends (`moulding`). Frieze and gable are one field (one
// board, one colour) under it, flaring from the casing's width at its foot to the moulding's
// (unless `straight`: then the moulding sticks out over the field's ends). Shares of the casing width W (outer edges of the side
// boards), measured on the crops (OUT/real/<type>.png):
//
//  type      cornice  pediment foot  rise  frieze  carving
//  east-003  1.16     .59            .29   .21     white edges and cornice, plaque (blue)
//  east-004  1.17     arch .90       .25   .23     round arch board, three-lobed crest
//  east-005  1.07     .53            .28   .15     pierced triangle of scrolls .5 W, bead line
//  east-007  1.28     -              -     .30     heavy flat cornice, diamond plaque
//  east-012  1.20     -              -     .19     leaf darts (herringbone) to a middle dot
//  east-016  1.36     .43            .19   .29     diamond between two darts, white edges, drops
//  east-019  1.22     -              -     .15     white bars and round dots
//  east-027  1.60     wings          .22   .30     arched head, winged crest, cluster, rosettes
//  east-030  1.25 (cove flare)  .30    .17   .18     two leaf darts each side of a small vase
//  west-002  1.13     .34            .24   .22     scroll band .74 W rising into the pediment
//  west-024  1.28     .45            .13   .25     diamond in the pediment, darts in the frieze
//  west-032  1.20     .51            .30   .28     white edges and cornice on a turquoise frieze
import { hashString } from './spec.js';
import { bez, scrollLine, partBounds, strokeOutline } from './casingGeom.js';

// ped: pediment { foot, rise, hollow (0 straight sides .. 1 deep hollow) }; band: moulding
// thickness (share of W, default .05), steps: a second narrower step on it, line: a thin line
// along it ('under' the moulding on the field, on its 'top' edge);
// arch: round arch board over the cornice; wings: the winged crest of east-027.
// roles: colour role of the cornice or moulding where not the default.
export const NALICHNIK_TYPES = {
  'east-003': { cornice: 1.16, frieze: .21, ped: { foot: .59, rise: .29, hollow: 0 }, band: .08, steps: 2, straight: true, carve: 'plaque', apron: 'none', drops: false, panels: 'plain', roles: { cornice: 'insert' } },
  'east-004': { cornice: 1.17, frieze: .23, ped: { foot: .86, rise: .25, ogee: true }, band: .035, archHead: .06, carve: 'fleur', carveRole: 'crown', apron: 'none', drops: false, panels: 'plain' },
  'east-005': { cornice: 1.07, frieze: .15, ped: { foot: .53, rise: .26, hollow: 0 }, band: .06, straight: true, line: 'under', carve: 'scrolls', apron: 'board', drops: true, panels: 'raised' },
  'east-007': { cornice: 1.28, flare: true, frieze: .30, heavy: true, carve: 'diamond', apron: 'legs', drops: false, panels: 'plain' },
  'east-012': { cornice: 1.20, flare: true, frieze: .19, carve: 'herringbone', apron: 'none', drops: false, panels: 'outlined', border: .17 },
  'east-016': { cornice: 1.36, frieze: .29, ped: { foot: .43, rise: .19, hollow: 0 }, line: 'top', carve: 'darts', apron: 'none', drops: true, dropRole: 'insert', panels: 'outlined' },
  'east-019': { cornice: 1.22, frieze: .15, line: 'top', carve: 'bars', apron: 'none', drops: false, panels: 'outlined' },
  'east-027': { cornice: 1.60, frieze: .30, wings: { rise: .2 }, archHead: .06, carve: 'rosettes', apron: 'board', drops: false, panels: 'inset', rows: 2, leafFrame: .2 },
  'east-030': { cornice: 1.25, frieze: .18, ped: { foot: .30, rise: .17, hollow: .55 }, line: 'under', carve: 'vase', apron: 'scallop', drops: true, panels: 'outlined', border: .17 },
  'west-002': { cornice: 1.13, frieze: .22, ped: { foot: .34, rise: .24, hollow: .6 }, straight: true, dentils: true, carve: 'band', apron: 'ogee', drops: true, dropL: .2, panels: 'raised' },
  'west-024': { cornice: 1.28, frieze: .25, ped: { foot: .45, rise: .13, hollow: 0 }, steps: 2, carve: 'diamond-ped', apron: 'legs', drops: false, panels: 'outlined' },
  'west-032': { cornice: 1.20, frieze: .28, ped: { foot: .51, rise: .30, hollow: 0 }, band: .06, carve: 'none', apron: 'legs', drops: false, panels: 'plain', roles: { cornice: 'insert' } },
};
export const NALICHNIK_TYPE_NAMES = Object.keys(NALICHNIK_TYPES);

// Type of a carved наличник: the passport type, else from the observed crown shape, else a
// deterministic pick among the common pediment types. Plain / no trim returns null.
export function nalichnikType(nal, id = '') {
  if (!nal || nal.style === 'none' || nal.style === 'plain' || nal.style === 'lace') return null;
  if (nal.type && NALICHNIK_TYPES[nal.type]) return nal.type;
  if (nal.shape === 'kokoshnik') return 'east-027';
  if (nal.shape === 'trapezoid') return 'east-007';
  const pool = nal.shape === 'pediment' ? ['east-005', 'east-016', 'east-030'] : ['east-030', 'east-016', 'east-012', 'east-005'];
  return pool[hashString(id) % pool.length];
}

// Casing dimensions shared with house.js (shutters cover the side boards when open).
export const CASING = { side: .1, depth: .045, head: .06, sillY: -.035, cornH: .065, cornP: .08 };

const box = (x, y, w, h, d, z, role, extra) => ({ kind: 'box', x, y, w, h, d, z, role, ...extra });
const shape = (pts, d, z, role, extra) => ({ kind: 'shape', pts, d, z, role, ...extra });
const stroke = (line, w, d, z, role, extra) => ({ kind: 'stroke', line, w, d, z, role, lod: 'detail', ...extra });
const diamond = (x, y, w, h, d, z, role, extra) => shape([[x, y - h / 2], [x + w / 2, y], [x, y + h / 2], [x - w / 2, y]], d, z, role, extra);
const disc = (x, y, r, d, z, role, n = 8) => shape(Array.from({ length: n }, (_, i) => [x + Math.cos(i / n * Math.PI * 2) * r, y + Math.sin(i / n * Math.PI * 2) * r]), d, z, role, { lod: 'detail' });
// Leaf dart (lens) from a to b, widest .35 along, half width hw.
function dart(a, b, hw, d, z, role) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), nx = -dy / l * hw, ny = dx / l * hw;
  const m = [a[0] + dx * .35, a[1] + dy * .35], m2 = [a[0] + dx * .7, a[1] + dy * .7];
  return shape([a, [m[0] - nx, m[1] - ny], [m2[0] - nx * .6, m2[1] - ny * .6], b, [m2[0] + nx * .6, m2[1] + ny * .6], [m[0] + nx, m[1] + ny]], d, z, role, { lod: 'detail' });
}
const mirror = line => line.map(([x, y]) => [-x, y]).reverse();
// The line moved off itself by d (up for a left-to-right line when d > 0), mitred like a stroke.
const offsetLine = (line, d) => { const o = strokeOutline(line, 2 * Math.abs(d)); return d > 0 ? o.slice(0, line.length) : o.slice(line.length).reverse(); };

// One side of a pediment from its foot (-F, y) to the apex (0, y + R); hollow pulls the control
// point down to the cornice line, so the shoulder rises out of it and the side is concave.
function pedSide(F, y, R, hollow, n = 4, ogee = false) {
  // Ogee (east-004): rises steep and full out of the foot, then pulls in under the knob.
  if (ogee) return cubic([-F, y], [-F * .92, y + R * .75], [-F * .12, y + R * .45], [0, y + R], 8);
  const mid = [-F / 2, y + R / 2], low = [-F * .42, y];
  const c = [mid[0] + (low[0] - mid[0]) * hollow * 1.6, mid[1] + (low[1] - mid[1]) * Math.min(1, hollow * 1.6)];
  return bez([-F, y], c, [0, y + R], hollow ? n : 1);
}

function cubic(a, b, c, d, n) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return [0, 1].map(j => k[0] * a[j] + k[1] * b[j] + k[2] * c[j] + k[3] * d[j]);
  });
}
// A band along a centre line whose width goes from w0 (at the line's start) to w1 (its end).
function taper(line, w0, w1) {
  const up = [], dn = [];
  line.forEach((q, i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const h = (w0 + (w1 - w0) * i / (line.length - 1)) / 2, nx = -(b[1] - a[1]) / l * h, ny = (b[0] - a[0]) / l * h;
    up.push([q[0] + nx, q[1] + ny]); dn.push([q[0] - nx, q[1] - ny]);
  });
  return [...dn, ...up.reverse()];
}
// Rosette: petals (lenses) round a centre, outer radius r.
function rosette(x, y, r, n, d, z, role, turn = 0) {
  // Petals without side walls (2 cm proud, read by their face).
  const out = [disc(x, y, r * .3, d + .004, z, role, 6)];
  for (let i = 0; i < n; i++) { const a = turn + i / n * Math.PI * 2; out.push({ ...dart([x + Math.cos(a) * r * .2, y + Math.sin(a) * r * .2], [x + Math.cos(a) * r, y + Math.sin(a) * r], r * .32, d, z, role), sides: false }); }
  return out;
}

// Cornice moulding profile: bead under it, a cove (flaring when `flare`), a fillet and the top.
function cornice(y, h0, h1, front, heavy) {
  const hc = CASING.cornH * (heavy ? 1.3 : 1), p = CASING.cornP * (heavy ? 1.3 : 1), prof = [];
  prof.push([y - .014, front, h0], [y - .014, front + .012, h0], [y - .004, front + .014, h0], [y, front + .006, h0]);
  for (let i = 0; i <= 3; i++) {
    const t = i / 3 * Math.PI / 2;
    prof.push([y + hc * Math.sin(t), front + .006 + p * (1 - Math.cos(t)), h0 + (h1 - h0) * (1 - Math.cos(t))]);
  }
  const zf = front + .006 + p;
  prof.push([y + hc + .022, zf, h1]);
  if (heavy) prof.push([y + hc + .022, zf + .02, h1], [y + hc + .05, zf + .02, h1]);
  return { prof, top: prof.at(-1)[0], front: prof.at(-1)[1] };
}

// Turned drop («ушко») hanging below the sill: half profile (radius share, depth share).
const DROP = [[1, 0], [1, -.12], [.55, -.2], [1, -.42], [.6, -.62], [.22, -.84], [0, -1]];
function drop(x, y, w, l, d, z, role) {
  const right = DROP.map(([r, t]) => [x + r * w / 2, y + t * l]);
  const left = DROP.slice(1, -1).map(([r, t]) => [x - r * w / 2, y + t * l]).reverse();
  return shape([...right, ...left, [x - w / 2, y]], d, z, role, { tag: 'drop' });
}

// Parts of one наличник. ww/wh: glazed opening; room: wall above the opening's bottom up to the
// eaves (the crown keeps CROWN_CLEAR under it: frieze and gable shrink together, the window
// stays). Returns { parts, top, W }.
export const CROWN_CLEAR = .05;
// half: the most the crown may reach out from the window's centre (half the wall to the next
// window less CROWN_GAP / 2): the flare gets smaller first, then the moulding's overhang.
export const CROWN_GAP = .08;
export function nalichnikParts(typeName, ww, wh, room = Infinity, half = Infinity) {
  const out = nalichnikParts1(typeName, ww, wh, half), yF = wh + .06;
  if (!(out.top > room - CROWN_CLEAR) || out.top <= yF) return out;
  // Squash the crown (every part from the frieze up) towards the frieze's foot; strokes keep
  // their width, so the moulding keeps its thickness.
  const k = Math.max(.2, (room - CROWN_CLEAR - yF) / (out.top - yF)), sq = y => yF + (y - yF) * k;
  for (const p of out.parts) {
    if (partBounds(p)[1] < yF - 1e-6) continue;
    if (p.kind === 'box') { p.y = sq(p.y); p.h *= k; }
    else if (p.kind === 'sweep') p.prof = p.prof.map(([y, ...r]) => [sq(y), ...r]);
    else if (p.kind === 'stroke') { p.line = p.line.map(([x, y]) => [x, sq(y)]); if (p.ml) p.ml = p.ml.map(([x, y]) => [x, sq(y)]); }
    else if (p.wing) {
      // The wings keep their thickness, like strokes.
      p.wing.line = p.wing.line.map(([x, y]) => [x, sq(y)]);
      const pts = taper(p.wing.line, p.wing.w0, p.wing.w1);
      p.pts = p.wing.flip ? pts.reverse() : pts;
    } else if (p.pts) p.pts = p.pts.map(([x, y]) => [x, sq(y)]);
    if (p.h != null && p.kind !== 'box') p.h *= k;
  }
  out.top = sq(out.top);
  // Not even the squashed crown fits (k at its floor, strokes keep their width): drop the crown
  // parts that still reach into the eaves, measured on the emitted bounds, and take the top from
  // what is left.
  const lim = room - CROWN_CLEAR + 1e-6;
  if (out.parts.some(p => partBounds(p)[1] >= yF - 1e-6 && partBounds(p)[3] > lim)) {
    out.parts = out.parts.filter(p => partBounds(p)[1] < yF - 1e-6 || partBounds(p)[3] <= lim);
    out.top = Math.max(yF, ...out.parts.filter(p => partBounds(p)[1] >= yF - 1e-6).map(p => partBounds(p)[3]));
  }
  return out;
}
function nalichnikParts1(typeName, ww, wh, half = Infinity) {
  const T = NALICHNIK_TYPES[typeName];
  if (!T) return { parts: [], top: wh, W: ww };
  const cw = CASING.side, cd = CASING.depth, W = ww + 2 * cw, parts = [], R = T.roles ?? {};
  // Side boards with a bead along the opening, the head board over it.
  for (const s of [-1, 1]) {
    parts.push(box(s * (ww / 2 + cw / 2), CASING.sillY, cw, wh - CASING.sillY, cd, 0, 'frame', { tag: 'side' }));
  }
  if (T.archHead) {
    // Arched head (east-027): a board over the corners of the opening, its lower edge an arch.
    const rise = T.archHead * W, pts = [[-W / 2, wh + .06], [-W / 2, wh], [-ww / 2, wh], [-ww / 2, wh - rise]];
    for (let i = 1; i < 8; i++) { const a = Math.PI * i / 8; pts.push([-Math.cos(a) * ww / 2, wh - rise + Math.sin(a) * (rise - .02)]); }
    pts.push([ww / 2, wh - rise], [ww / 2, wh], [W / 2, wh], [W / 2, wh + .06]);
    parts.push(shape(pts, cd * .8, 0, 'frame', { tag: 'head' }));
  } else parts.push(box(0, wh, W, .06, cd, 0, 'frame', { tag: 'head' }));
  // Frieze board, then the cornice (pediment types: one field under one bent moulding).
  const yF = wh + .06, fH = T.frieze * W, hw = Math.min(T.cornice * W / 2, Math.max(W / 2 + .015, half - .003));
  const front = cd + .005, yC = yF + fH;
  let top, pedY = 0, wingSpan = 0;
  if (T.ped) {
    const P = T.ped, F = P.foot * W / 2, Rr = P.rise * W, bt = (T.band ?? .05) * W, side = pedSide(F, yC, Rr, P.hollow, 4, P.ogee);
    // The moulding's line: level from the end to the gable's foot, up to the apex, down, level on.
    const ml = [[-hw, yC], ...side, ...mirror(side).slice(1), [hw, yC]];
    const fx = T.straight ? W / 2 + .01 : hw - .005;
    parts.push(shape([[-W / 2 - .01, yF], [W / 2 + .01, yF], [fx, yC], ...ml.slice(1, -1).reverse(), [-fx, yC]], front, 0, 'crown', { tag: 'frieze', h: fH }));
    const role = R.cornice ?? 'crown', bd = front + .03;
    parts.push({ ...stroke(ml, bt, bd, 0, role, { lod: undefined, tag: 'moulding' }), ml });
    const up = offsetLine(ml, bt / 4);
    if (T.steps) parts.push(stroke(up, bt / 2, .012, bd, role, { lod: undefined, tag: 'moulding-step' }));
    if (T.line === 'under') parts.push(stroke(offsetLine(ml, -bt / 2 - .006), .012, .006, front, 'insert', { lod: undefined, tag: 'line' }));
    if (T.line === 'top') parts.push(stroke(offsetLine(ml, bt / 2 - .006), .01, .004, bd, 'insert', { lod: undefined, tag: 'line' }));
    if (T.dentils) {
      // west-002: a row of small dentils under the moulding, level and up the gable, square to it.
      const dl = offsetLine(ml, -bt / 2 - .012 * W), dw = .022 * W, dh = .024 * W, step = .045 * W;
      let acc = step / 2;
      for (let i = 1; i < dl.length; i++) {
        const a = dl[i - 1], b = dl[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
        for (; acc < l; acc += step) {
          const cx = a[0] + tx * acc, cy = a[1] + ty * acc, u = [tx * dw / 2, ty * dw / 2], v = [-ty * dh / 2, tx * dh / 2];
          parts.push(shape([[cx - u[0] - v[0], cy - u[1] - v[1]], [cx + u[0] - v[0], cy + u[1] - v[1]], [cx + u[0] + v[0], cy + u[1] + v[1]], [cx - u[0] + v[0], cy - u[1] + v[1]]], .012, front, 'crown', { lod: 'detail', tag: 'dentil', sides: false }));
        }
        acc -= l;
      }
    }
    pedY = yC;
    top = Math.max(...strokeOutline(ml, bt).map(q => q[1])) + (T.steps ? .012 : 0);
  } else parts.push(box(0, yF, W + .02, fH, cd + .005, 0, 'crown', { tag: 'frieze' }));
  if (T.ped) { /* drawn above */ } else if (T.wings) {
    // Winged crest (east-027): the frieze's top swings up to the middle; two cream gull wings,
    // three steps deep, meet in the middle under a flower of four petals, each falling in an S
    // to a pointed tip outside and below the crown's top; a petal rosette each side on the field.
    const R0 = T.wings.rise * W;
    const yM = yC + R0 * .9, tip = [-hw + .035 * W, yC + .01 * W];
    const wing = cubic([0, yM], [-.3 * hw, yM + .05 * W], [-.62 * hw, yC + .1 * W], tip, 10);
    // The board's top runs under the wings (a little inside their lower half), so they sit on it.
    const wingY = x => { const ax = -Math.abs(x); for (let i = 1; i < wing.length; i++) if (wing[i][0] <= ax) { const [a, b] = [wing[i - 1], wing[i]], t = (ax - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * t; } return tip[1]; };
    const arcTop = [];
    for (let i = 0; i <= 10; i++) { const x = -W / 2 - .01 + i / 10 * (W + .02); arcTop.push([x, wingY(x) - .02 * W]); }
    parts.push(shape([[-W / 2 - .01, yC], [W / 2 + .01, yC], ...arcTop.reverse()], front, 0, 'crown', { tag: 'crest-board' }));
    for (let k = 0; k < 3; k++) {
      const f = 1 - k * .3, lift = k * .012 * W;
      for (const s of [-1, 1]) {
        const line = wing.map(([x, y]) => [s * x, y + lift * (1 - Math.abs(x) / hw)]);
        const w0 = .11 * W * f, w1 = .07 * W * f * (k ? .6 : 1), pts = taper(line, w0, w1);
        parts.push(shape(s > 0 ? pts : pts.reverse(), .016 + k * .009, front, 'insert', { lod: k === 2 ? 'detail' : undefined, tag: 'wings', sides: !k, wing: { line, w0, w1, flip: s < 0 } }));
      }
    }
    wingSpan = 2 * hw;
    // The flower over the joint: four petals, .24 W wide, .30 W high, hanging over the lower edge.
    const fz = front + .043, fyc = yM + .01 * W;
    parts.push(disc(0, fyc, .035 * W, .022, fz, 'insert'));
    parts.push(dart([0, fyc + .02 * W], [0, fyc + .15 * W], .05 * W, .02, fz, 'insert'));
    parts.push(dart([0, fyc - .02 * W], [0, fyc - .15 * W], .05 * W, .02, fz, 'insert'));
    for (const s of [-1, 1]) parts.push(dart([s * .02 * W, fyc], [s * .12 * W, fyc + .01 * W], .045 * W, .02, fz, 'insert'));
    for (const s of [-1, 1]) parts.push(...rosette(s * .25 * W, yF + fH * .55, .065 * W, 5, .02, front, 'insert', Math.PI / 2));
    top = fyc + .15 * W;
  } else {
    const C = cornice(yC, T.flare ? W / 2 + .01 : hw, hw, front, T.heavy);
    parts.push({ kind: 'sweep', prof: C.prof, z: 0, role: R.cornice ?? 'crown', tag: 'cornice' });
    top = C.top;
    // A white line along the cornice's top edge (east-019).
    if (T.line === 'top') parts.push(box(0, C.top - .022, 2 * hw + .004, .022, .004, C.front, 'insert', { tag: 'line' }));
    if (T.arch) {
      const aw = T.arch.width * W / 2, rise = T.arch.rise * W, y = C.top, pts = [];
      for (let i = 0; i <= 10; i++) { const a = Math.PI * i / 10; pts.push([Math.cos(a) * aw, y + Math.sin(a) * rise]); }
      parts.push(shape(pts.reverse(), .04, 0, 'crown', { tag: 'pediment', arch: true }));
      parts.push(stroke(pts, .026, .018, .04, 'crown', { tag: 'ped-edge' }));
      top = y + rise + .013;
    }
  }
  // Fretwork and lines laid on (insert role).
  const zF = front, zP = front;
  const fy = yF + fH / 2, ped = T.ped && { F: T.ped.foot * W / 2, R: T.ped.rise * W, y: pedY };
  switch (T.carve) {
    case 'scrolls': { // east-005: pierced triangle of scrolls .5 W x .24 W, its foot on the frieze's lower edge
      const yb = yF + .015, w = .5 * W, h = .24 * W;
      parts.push(stroke([[-w / 2, yb], [w / 2, yb]], .018, .016, zP, 'insert'));
      parts.push(stroke([[0, yb], [0, yb + h * .82]], .02, .016, zP, 'insert'));
      parts.push(diamond(0, yb + h * .88, .05 * W, .07 * W, .016, zP, 'insert', { lod: 'detail' }));
      for (const s of [-1, 1]) {
        parts.push(stroke(scrollLine(s * .14 * W, yb + .07 * W, .06 * W, s < 0 ? 0 : Math.PI, .8, s < 0 ? 1 : -1, 9), .016, .016, zP, 'insert'));
        parts.push(stroke(scrollLine(s * .07 * W, yb + .155 * W, .035 * W, s < 0 ? 0 : Math.PI, .75, s < 0 ? 1 : -1, 7), .014, .016, zP, 'insert'));
        parts.push(stroke(scrollLine(s * .215 * W, yb + .03 * W, .028 * W, s < 0 ? Math.PI / 2 : Math.PI / 2, .7, s < 0 ? 1 : -1, 6), .013, .016, zP, 'insert'));
      }
      break;
    }
    case 'band': { // west-002: a long scroll band .74 W, its middle stem rising into the pediment
      const w = .74 * W, a = .022 * W;
      for (const s of [-1, 1]) {
        const line = [];
        for (let i = 0; i <= 10; i++) { const t = i / 10; line.push([s * (.05 * W + t * (w / 2 - .05 * W)), fy + a * Math.sin(t * Math.PI * 3)]); }
        parts.push(stroke(s < 0 ? line.reverse() : line, .014, .014, zF, 'insert'));
        for (const [t, up] of [[1 / 6, 1], [.5, -1], [5 / 6, 1]]) {
          const x = s * (.05 * W + t * (w / 2 - .05 * W));
          parts.push(stroke(scrollLine(x + s * .02 * W, fy + up * (a + .02 * W), .022 * W, up > 0 ? -Math.PI / 2 : Math.PI / 2, .75, up * s > 0 ? -1 : 1, 6), .011, .014, zF, 'insert'));
        }
      }
      parts.push(stroke([[0, fy - fH * .3], [0, ped.y + ped.R * .55]], .018, .016, zF, 'insert'));
      parts.push(diamond(0, ped.y + ped.R * .6, .05 * W, .08 * W, .016, zP, 'insert', { lod: 'detail' }));
      for (const s of [-1, 1]) parts.push(stroke(scrollLine(s * .045 * W, ped.y + ped.R * .25, .03 * W, s < 0 ? 0 : Math.PI, .7, s < 0 ? 1 : -1, 6), .012, .014, zP, 'insert'));
      break;
    }
    case 'vase': { // east-030: two leaf darts each side of a small vase in the frieze
      const vh = fH * .78, vw = .075 * W, y0 = fy - vh / 2;
      parts.push(shape([[-vw * .3, y0], [vw * .3, y0], [vw * .18, y0 + vh * .15], [vw * .5, y0 + vh * .45], [vw * .42, y0 + vh * .7], [vw * .22, y0 + vh * .82], [vw * .36, y0 + vh], [-vw * .36, y0 + vh], [-vw * .22, y0 + vh * .82], [-vw * .42, y0 + vh * .7], [-vw * .5, y0 + vh * .45], [-vw * .18, y0 + vh * .15]], .016, zF, 'insert', { lod: 'detail' }));
      for (const s of [-1, 1]) {
        parts.push(dart([s * .07 * W, fy], [s * .27 * W, fy + fH * .18], fH * .2, .014, zF, 'insert'));
        parts.push(dart([s * .3 * W, fy], [s * .5 * W, fy - fH * .12], fH * .18, .014, zF, 'insert'));
      }
      break;
    }
    case 'darts': { // east-016: a diamond between two darts
      parts.push(diamond(0, fy, .07 * W, .075 * W, .014, zF, 'insert', { lod: 'detail' }));
      for (const s of [-1, 1]) parts.push(dart([s * .055 * W, fy], [s * .38 * W, fy], fH * .12, .014, zF, 'insert'));
      break;
    }
    case 'diamond-ped': { // west-024: a diamond in the pediment, darts in the frieze
      parts.push(diamond(0, ped.y + ped.R * .45, .1 * W, .1 * W, .014, zP, 'insert', { lod: 'detail' }));
      for (const s of [-1, 1]) parts.push(dart([s * .07 * W, fy], [s * .4 * W, fy - fH * .05], fH * .14, .014, zF, 'insert'));
      break;
    }
    case 'plaque': parts.push(box(0, fy - .035 * W, .16 * W, .07 * W, .012, zF, 'insert', { lod: 'detail' })); break;
    case 'diamond': parts.push(diamond(0, fy, .2 * W, .09 * W, .014, zF, 'insert', { lod: 'detail' })); break;
    case 'herringbone': { // east-012: leaf darts pointing to a middle dot
      parts.push(disc(0, fy, .025 * W, .014, zF, 'insert'));
      for (const s of [-1, 1]) {
        parts.push(stroke([[s * .06 * W, fy], [s * .42 * W, fy]], .012, .012, zF, 'insert'));
        for (let i = 0; i < 3; i++) {
          const x = s * (.12 + i * .1) * W;
          parts.push(stroke([[x + s * .05 * W, fy + fH * .28], [x, fy], [x + s * .05 * W, fy - fH * .28]], .012, .012, zF, 'insert'));
        }
      }
      break;
    }
    case 'bars': { // east-019: white bars and round dots
      for (const s of [-1, 1]) {
        parts.push(box(s * .3 * W, fy + fH * .12, .3 * W, .02, .01, zF, 'insert', { lod: 'detail' }));
        parts.push(box(s * .3 * W, fy - fH * .22, .3 * W, .02, .01, zF, 'insert', { lod: 'detail' }));
        parts.push(disc(s * .08 * W, fy, .03 * W, .014, zF, 'insert'));
      }
      parts.push(disc(0, fy, .035 * W, .014, zF, 'insert'));
      break;
    }
    case 'fleur': { // east-004: a knob on the apex between two volutes, a fan under them, all in the crown's blue
      const role = T.carveRole ?? 'insert', ya = ped.y + ped.R;
      parts.push({ ...disc(0, ya + .04 * W, .045 * W, .038, front, role), lod: undefined, tag: 'finial' });
      parts.push({ ...dart([0, ya + .07 * W], [0, ya + .13 * W], .025 * W, .042, front, role), tag: 'finial' });
      for (const s of [-1, 1]) parts.push(stroke(scrollLine(s * .06 * W, ya - .06 * W, .04 * W, s < 0 ? 0 : Math.PI, .8, s < 0 ? 1 : -1, 7), .018, .02, front, role));
      for (let i = -2; i <= 2; i++) { const a = Math.PI / 2 + i * .32; parts.push(stroke([[0, ya - .2 * W], [Math.cos(a) * .1 * W, ya - .2 * W + Math.sin(a) * .1 * W]], .014, .014, front, role)); }
      top = Math.max(top, ya + .13 * W);
      break;
    }
    default: break;
  }
  // Lower end: a thin sill, an apron (ogee or scalloped edge) and turned drops at both sides.
  const sy = CASING.sillY, hs = W / 2 + .035;
  parts.push({ kind: 'sweep', prof: [[sy - .03, cd, hs], [sy - .03, .085, hs], [sy - .008, .09, hs], [sy, .075, hs], [sy + .004, .05, hs]], z: 0, role: 'frame', tag: 'sill' });
  const ay = sy - .03, ah = .1 * W;
  if (T.apron === 'ogee') {
    const half = [[-W / 2 + .01, ay], [-W / 2 + .01, ay - ah * .35], ...bez([-W / 2 + .01, ay - ah * .35], [-.3 * W, ay - ah * .35], [-.26 * W, ay - ah * .68], 3).slice(1), ...bez([-.26 * W, ay - ah * .68], [-.22 * W, ay - ah], [-.12 * W, ay - ah], 3).slice(1)];
    parts.push(shape([...half, ...mirror(half)], .028, 0, 'frame', { tag: 'apron' }));
  } else if (T.apron === 'scallop') {
    const pts = [[-W / 2 + .01, ay], [-W / 2 + .01, ay - ah * .5]], n = 5, x0 = -W / 2 + .01, sw = (W - .02) / n;
    for (let i = 0; i < n; i++) for (let k = 1; k <= 4; k++) { const a = Math.PI * k / 4; pts.push([x0 + sw * i + sw * (1 - Math.cos(a)) / 2, ay - ah * .5 - Math.sin(a) * ah * (i === (n - 1) / 2 ? .5 : .35)]); }
    pts.push([W / 2 - .01, ay]);
    parts.push(shape(pts, .028, 0, 'frame', { tag: 'apron' }));
  } else if (T.apron === 'board' || T.apron === 'legs') {
    // A plain lower board; 'legs': the side boards run on below it as two short legs.
    parts.push(box(0, ay - .05 * W, W, .05 * W, .028, 0, 'frame', { tag: 'apron' }));
    if (T.apron === 'legs') for (const s of [-1, 1]) parts.push(box(s * (W / 2 - cw / 2), ay - .14 * W, cw, .09 * W, cd, 0, 'frame', { tag: 'leg' }));
  }
  if (T.drops) for (const s of [-1, 1]) parts.push(drop(s * (W / 2 - .05 * W), ay, .1 * W, (T.dropL ?? .17) * W, .04, 0, T.dropRole ?? 'frame'));
  layer(parts);
  return { parts, top, W, wingSpan };
}

// Laid-on pieces that touch on the same board get thicknesses 1.2 mm apart (greedy by their
// boxes), so no two front faces lie in one plane.
function layer(parts) {
  const done = [];
  for (const p of parts) {
    if (p.kind === 'box' || p.kind === 'sweep' || !p.d) continue;
    const b = partBounds(p), near = done.filter(q => Math.abs(q.p.z - p.z) < 1e-6 && q.b[0] < b[2] && q.b[2] > b[0] && q.b[1] < b[3] && q.b[3] > b[1]);
    let k = 0;
    while (near.some(q => Math.abs(q.p.z + q.p.d - (p.z + p.d + k * .0012)) < 6e-4)) k++;
    p.d += k * .0012;
    done.push({ p, b });
  }
}

// Shares of the casing width measured off the parts (for the tests against the table above).
export function nalichnikMeasure(typeName, ww = .9, wh = 1.25) {
  const { parts, W, wingSpan } = nalichnikParts(typeName, ww, wh);
  const cornice = parts.find(p => p.tag === 'cornice'), frieze = parts.find(p => p.tag === 'frieze'), band = parts.find(p => p.tag === 'moulding');
  const out = { frieze: frieze.h / W };
  if (band) {
    // The bent moulding: its ends give the cornice width, its level run ends at the gable's foot.
    const y = band.ml[0][1];
    out.cornice = 2 * Math.max(...band.ml.map(q => Math.abs(q[0]))) / W;
    out.foot = 2 * Math.abs(band.ml[1][0]) / W;
    out.rise = (Math.max(...band.ml.map(q => q[1])) - y) / W;
  } else if (cornice) out.cornice = 2 * Math.max(...cornice.prof.map(q => q[2])) / W;
  else out.cornice = wingSpan / W;
  return out;
}

// ------------------------------------------------------------ paint and snow ----

// Wear of the oil paint per house, 0 (fresh) .. 7 (half gone), from the id alone (no other
// random stream moves). Most casings on the street are well kept: fresh to slightly cracked
// (0 .. 2); more only where the picture of that very house shows it (WORN).
export const WEAR_LEVELS = 8;
export const WORN = { 'tolstikhina-n-0781': 6 };
export function paintWear(id) {
  if (WORN[id] != null) return WORN[id];
  const h = hashString(`paint:${id}`), r = (h % 1000) / 1000;
  return r < .45 ? 0 : r < .8 ? 1 : 2;
}
// The casing's paint is marked in its uv: u is shifted by CASING_U (+ HORIZONTAL_U for boards
// whose grain runs across the window) + 64 per wear level; plain painted surfaces keep u < 500.
export const CASING_U = 1000, HORIZONTAL_U = 2000;
// level null: no mark (the family house keeps its old casings, pixel for pixel).
export const casingU = (level, horizontal) => level == null ? 0 : CASING_U + (horizontal ? HORIZONTAL_U : 0) + 64 * level;
export function decodeCasingU(u) {
  if (u < 500) return null;
  const horizontal = u >= CASING_U + HORIZONTAL_U - 500, base = CASING_U + (horizontal ? HORIZONTAL_U : 0);
  return { horizontal, level: Math.round((u - base) / 64) + 0 };
}

// First snow on a casing: a thin broken line, 1 to 3 cm, on the cornice, the sill and the
// shoulders of the drops (none on upright faces); its own random stream from the seed.
export function casingSnow(parts, seed) {
  const rnd = randomStream(seed), out = [];
  const line = (x0, x1, y, z0, z1, hMin = .01, hMax = .03) => {
    let x = x0 + rnd() * .06;
    while (x < x1 - .05) {
      const len = Math.min(x1 - x, .12 + rnd() * .38), h = hMin + rnd() * (hMax - hMin), r = Math.min(.03, len / 3);
      const pts = [[x, y - .004], [x + len, y - .004], [x + len - r * .3, y + h * .6], [x + len - r, y + h], [x + r, y + h * (.85 + rnd() * .15)], [x + r * .3, y + h * .6]];
      out.push({ kind: 'shape', pts, z: z0, d: z1 - z0, role: 'snow', lod: 'detail', tag: 'snow' });
      x += len + .03 + rnd() * .14;
    }
  };
  for (const p of parts) {
    if (p.tag === 'cornice') {
      const top = p.prof.at(-1), h = top[2];
      line(-h + .01, h - .01, top[0], .006, top[1] - .003);
    } else if (p.tag === 'moulding') {
      // On the level runs of the bent moulding, from its ends to the gable's foot.
      const [a, b] = p.ml, y = a[1] + p.w / 2;
      line(a[0] + .01, b[0] - .02, y, .006, p.d - .003);
      line(-b[0] + .02, -a[0] - .01, y, .006, p.d - .003);
    } else if (p.tag === 'sill') {
      const h = p.prof[0][2], y = p.prof.at(-1)[0];
      line(-h + .01, h - .01, y, CASING.depth + .002, p.prof[1][1] - .006);
    } else if (p.tag === 'drop') {
      const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, w = Math.max(...xs) - Math.min(...xs);
      const yTop = Math.max(...ys), l = yTop - Math.min(...ys), y = yTop - .2 * l + .002, hh = .008 + rnd() * .008;
      out.push({ kind: 'shape', pts: [[cx - w * .28, y], [cx + w * .28, y], [cx + w * .14, y + hh], [cx - w * .14, y + hh]], z: .004, d: p.d - .006, role: 'snow', lod: 'detail', tag: 'snow' });
    }
  }
  return out;
}
function randomStream(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
