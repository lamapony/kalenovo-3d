// Main-street fences from passports: штакетник (pointed pickets), сплошной plank fence,
// профнастил (real trapezoid ribs on steel posts), painted stripe boards, diamond lattice,
// chain-link mesh, metal rails, decorative concrete panels; double/swing gates and wickets,
// optionally roofed. Merged into the shared TiledBuilders; every piece follows the ground.
import * as THREE from 'three/webgpu';
import { jitter, lin } from '../materials.js';
import { randomGenerator } from '../../geo.js';
import { isRawWood, woodTint } from './house.js';
import { season } from '../../season.js';
import { pillarStations } from './layout.js';
import { picketHeightFactor, picketLean, diamondStations, gateOverlay, archRise, polyBars, scrollMotif, latticeBars } from './fencePatterns.js';

const UP = new THREE.Vector3(0, 1, 0);
const picketGeos = {};
// Unit-height picket (scaled to the fence height): pointed, flat or rounded top.
function picket(top = 'pointed') {
  const key = top === 'fan' ? 'rounded' : top;
  if (picketGeos[key]) return picketGeos[key];
  const w = .085, s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0);
  if (key === 'flat') { s.lineTo(w / 2, 1); s.lineTo(-w / 2, 1); } else if (key === 'rounded') {
    s.lineTo(w / 2, .96); s.absarc(0, .96, w / 2, 0, Math.PI, false);
  } else { s.lineTo(w / 2, .92); s.lineTo(0, 1); s.lineTo(-w / 2, .92); }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: .02, bevelEnabled: false, curveSegments: 3 });
  g.translate(0, 0, -.01);
  return (picketGeos[key] = g);
}
const woodKey = hex => (isRawWood(hex) ? 'logs' : 'painted');

export function buildKitFences(B, ground, plots) {
  let pieces = 0;
  for (const plot of plots) {
    const random = randomGenerator(plot.seed ^ 0x2545f491);
    const centre = plot.rect ? [plot.rect.x, plot.rect.z] : [plot.frame.x, plot.frame.z];
    for (const f of plot.fences) {
      const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz);
      if (len < .3) continue;
      const ux = dx / len, uz = dz / len;
      const X = new THREE.Vector3(ux, 0, uz), Z = new THREE.Vector3().crossVectors(X, UP);
      const mx = f.a[0] + dx / 2, mz = f.a[1] + dz / 2;
      const plotSide = Math.sign((centre[0] - mx) * Z.x + (centre[1] - mz) * Z.z) || 1;
      const P = t => [f.a[0] + ux * t, f.a[1] + uz * t];
      const M = (t, yOff = 0) => { const [x, z] = P(t); return new THREE.Matrix4().makeBasis(X, UP, Z).setPosition(x, ground(x, z) + yOff, z); };
      let spans = [[0, len]];
      for (const g of f.gates) {
        const g0 = g.t - g.width / 2 - .1, g1 = g.t + g.width / 2 + .1;
        spans = spans.flatMap(([a, c]) => (g1 <= a || g0 >= c) ? [[a, c]] : [[a, g0], [g1, c]].filter(([p, q]) => q - p > .25));
      }
      const color = woodTint(f.color), h = f.height;
      // Lowered stretches in front of a facade (layout.js lowSpans): split the spans there.
      const cut = [];
      for (const [s0, s1] of spans) {
        let pts = [s0, s1];
        for (const [a, b] of f.lowSpans || []) pts.push(a, b);
        pts = [...new Set(pts.filter(t => t >= s0 && t <= s1))].sort((p, q) => p - q);
        for (let i = 0; i < pts.length - 1; i++) {
          const mid = (pts[i] + pts[i + 1]) / 2, low = (f.lowSpans || []).find(([a, b]) => mid > a && mid < b);
          if (pts[i + 1] - pts[i] > .2) cut.push([pts[i], pts[i + 1], low ? low[2] : h]);
        }
      }
      for (const [s0, s1, hh] of cut) pieces += fenceSpan(B, ground, f, { s0, s1, P, M, X, Z, plotSide, color, h: hh, random });
      for (const g of f.gates) gate(B, ground, f, g, { P, M, plotSide, random });
      if (f.pillars) pieces += f.pillarStyle === 'round-gate'
        ? roundGatePillars(B, f, { len, P, M, h: f.height, tint: lin(f.pillars) })
        : brickPillars(B, f, { len, spans, P, M, h: f.height, tint: lin(f.pillars) });
    }
  }
  return { pieces };
}

// Round painted gate pillars (east/015 N n-2267): cylindrical posts with domed caps flanking
// only the gate and wicket (none breaking up the stripe fence run).
function roundGatePillars(B, f, { len, P, M, h, tint }) {
  const raw = [];
  for (const g of f.gates) raw.push(g.t - g.width / 2 - .14, g.t + g.width / 2 + .14);
  raw.sort((a, b) => a - b);
  const ts = [];
  for (const t of raw) {
    if (t < -.3 || t > len + .3) continue;
    if (ts.length && t - ts[ts.length - 1] < .55) ts[ts.length - 1] = (ts[ts.length - 1] + t) / 2;
    else ts.push(t);
  }
  const ph = h + .12;
  for (const t of ts) {
    const [x, z] = P(t), b = B.get('paintedMetal', x, z);
    b.setMatrix(M(t)); b.setColor(tint);
    b.cylinder(.16, .15, -.25, ph, 0, 0, 12);
    b.setColor(tint.map(v => v * 1.1));
    b.cylinder(.18, .12, ph, ph + .08, 0, 0, 12);
    b.cylinder(.06, .03, ph + .08, ph + .15, 0, 0, 8);
  }
  return ts.length;
}

// Brick pillars (кирпичные столбы) on yard fences: one each side of every gate leaf group and
// about every 3 m along the solid spans, a stepped cap on top.
function brickPillars(B, f, { len, spans, P, M, h, tint }) {
  const ts = pillarStations(spans, f.gates).filter(t => t > -.3 && t < len + .3);
  const ph = Math.min(2.6, h + .3);
  for (const t of ts) {
    // Painted / rendered brick: the observed colour on the plaster noise material.
    const [x, z] = P(t), b = B.get('concrete', x, z);
    b.setMatrix(M(t)); b.setColor(tint.map(v => v / .58));
    b.box(.38, ph + .3, .38, 0, (ph - .3) / 2, 0, { uo: t * .7 });
    const c = b;
    c.setColor(tint.map(v => v * 1.2 / .58));
    c.box(.46, .06, .46, 0, ph + .03, 0); c.box(.3, .08, .3, 0, ph + .1, 0);
  }
  return ts.length;
}

function posts(B, f, { s0, s1, P, M, step = 2.4, size = .1, key = 'logs', tint, h, steel = false, zOff = 0 }) {
  const n = Math.max(1, Math.ceil((s1 - s0) / step));
  for (let i = 0; i <= n; i++) {
    const t = s0 + (s1 - s0) * i / n, [x, z] = P(t);
    const b = B.get(steel ? 'darkMetal' : key, x, z);
    b.setMatrix(M(t)); b.setColor(steel ? [1.4, 1.4, 1.4] : tint);
    b.box(size, h + .35, size, 0, (h - .35) / 2, zOff);
  }
  return n + 1;
}

function rails(B, f, { s0, s1, P, M, ground, plotSide, key, tint, heights, size = [.07, .035] }) {
  // One rail per post interval, tilted to follow the ground slope so panels never stair-step.
  const n = Math.max(1, Math.ceil((s1 - s0) / 2.4));
  for (let i = 0; i < n; i++) {
    const a = s0 + (s1 - s0) * i / n, c = s0 + (s1 - s0) * (i + 1) / n, [xa, za] = P(a), [xc, zc] = P(c);
    const W = c - a, dy = ground ? ground(xc, zc) - ground(xa, za) : 0;
    const len = Math.hypot(W, dy), ang = Math.atan2(dy, W);
    const b = B.get(key, xa, za);
    for (const y of heights) {
      const m = M((a + c) / 2, y);
      if (ground) {
        const yMid = (ground(xa, za) + ground(xc, zc)) / 2;
        m.elements[13] = yMid + y;
        if (Math.abs(ang) > 1e-4) m.multiply(new THREE.Matrix4().makeRotationZ(ang));
      }
      b.setMatrix(m); b.setColor(tint);
      b.box(len, size[0], size[1], 0, 0, plotSide * .04);
    }
  }
}

// Fences between and behind plots are long and mostly seen from afar: beyond the first few
// metres from the street they are board panels (one skewed slab per post interval, plank
// texture) instead of individual boards.
export const BOARD_DETAIL_M = 6;
function slabSpan(B, ground, f, { s0, s1, P, color, h, random }) {
  const L = s1 - s0, n = Math.max(1, Math.ceil(L / 2.6));
  const b = B.get('planks', ...P(s0));
  b.setMatrix(new THREE.Matrix4());
  const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1, nx = -dz / len * .012, nz = dx / len * .012;
  for (let i = 0; i < n; i++) {
    const t0 = s0 + L * i / n, t1 = s0 + L * (i + 1) / n, [x0, z0] = P(t0), [x1, z1] = P(t1);
    const y0 = ground(x0, z0) + .04, y1 = ground(x1, z1) + .04, hh = h * (.96 + random() * .08);
    b.setColor(jitter(color.map(v => v * 1.4), random, .1));
    const front = [[x0 + nx, y0, z0 + nz], [x1 + nx, y1, z1 + nz], [x1 + nx, y1 + hh, z1 + nz], [x0 + nx, y0 + hh, z0 + nz]];
    const back = [[x1 - nx, y1, z1 - nz], [x0 - nx, y0, z0 - nz], [x0 - nx, y0 + hh, z0 - nz], [x1 - nx, y1 + hh, z1 - nz]];
    b.quad(front, [[t0, y0], [t1, y1], [t1, y1 + hh], [t0, y0 + hh]]);
    b.quad(back, [[t1, y1], [t0, y0], [t0, y0 + hh], [t1, y1 + hh]]);
  }
  return n;
}

function fenceSpan(B, ground, f, o) {
  const { s0, s1, P, M, plotSide, color, h, random } = o;
  if ((f.role === 'side' || f.role === 'back') && f.type === 'plank') {
    if (f.role === 'back' || s0 >= BOARD_DETAIL_M) return slabSpan(B, ground, f, o) + posts(B, f, { s0, s1, P, M, key: 'logs', tint: color.map(v => v * .8), h, size: .12, step: 2.6 });
    if (s1 > BOARD_DETAIL_M + .5) {
      return fenceSpan(B, ground, { ...f, role: 'side-near' }, { ...o, s1: BOARD_DETAIL_M }) + fenceSpan(B, ground, f, { ...o, s0: BOARD_DETAIL_M });
    }
  }
  const L = s1 - s0;
  let count = 0;
  if (f.type === 'picket' || f.type === 'stripe' || f.type === 'plank') {
    const painted = !isRawWood(f.color) || f.type === 'stripe';
    const key = f.type === 'stripe' ? 'painted' : woodKey(f.color);
    const bw = f.type === 'picket' ? .085 : f.type === 'stripe' ? .1 : .15;
    const pitch = f.gapM ? bw + f.gapM : f.type === 'picket' ? .15 : f.type === 'stripe' ? .125 : .165;
    const top = f.type === 'picket' ? (f.picketTop ?? 'pointed') : null, fan = top === 'fan';
    rails(B, f, { s0, s1, P, M, plotSide, key, tint: color.map(v => v * .85), heights: fan ? [.25, h * .55] : [.3, h - .3] });
    // Painted stripe palisades carry a flat cap board along the top (capColor when it contrasts, e.g. green over yellow-green).
    // Capped plank fences (west/033 N lower framed green fence) carry flush boards between street-side top and bottom rails.
    if (f.type === 'stripe') rails(B, f, { s0, s1, P, M, ground, plotSide: 0, key, tint: f.capColor ? woodTint(f.capColor) : color, heights: [h + .04], size: [.09, .08] });
    else if (f.capColor && f.type === 'picket') rails(B, f, { s0, s1, P, M, ground, plotSide: -plotSide, key: woodKey(f.capColor), tint: woodTint(f.capColor), heights: [f.diamonds ? h * .73 : h - .1], size: f.diamonds ? [.075, .03] : [.15, .03] });
    else if (f.capColor && f.type === 'plank') {
      const ct = woodTint(f.capColor), ck = woodKey(f.capColor);
      rails(B, f, { s0, s1, P, M, ground, plotSide: 0, key: ck, tint: ct, heights: [h + .035], size: [.08, .08] });
      rails(B, f, { s0, s1, P, M, ground, plotSide: -plotSide, key: ck, tint: ct.map(v => v * .94), heights: [.12, h - .06], size: [.1, .045] });
    }
    const postTint = f.postColor ? woodTint(f.postColor) : color.map(v => v * .8);
    const flushPlank = f.type === 'plank' && !!f.capColor;
    count += posts(B, f, { s0, s1, P, M, key: f.postColor ? woodKey(f.postColor) : key, tint: postTint, h: fan ? h * 1.02 : h, size: f.type === 'plank' ? (flushPlank ? .1 : .14) : f.postColor ? .12 : .1, zOff: flushPlank ? plotSide * .055 : 0 });
    if (f.diamonds && f.type === 'picket') count += diamondInserts(B, f, { s0, s1, P, M, plotSide, h, tint: woodTint(f.diamonds) });
    if (f.braces && f.type === 'picket') count += braceInserts(B, f, { s0, s1, P, M, plotSide, h, tint: woodTint(f.braces) });
    if (f.type === 'plank' && f.pattern === 'horizontal') {
      // Horizontal slabs (горбыль) between the posts, uneven widths, ends overlapping the posts.
      const m = Math.max(1, Math.ceil(L / 2.4));
      for (let i = 0; i < m; i++) {
        const a = s0 + L * i / m, c = s0 + L * (i + 1) / m, b = B.get(key, ...P(a));
        for (let y = .05; y < h - .05;) {
          const sh = Math.min(h - y, .16 + random() * .12);
          b.setMatrix(M((a + c) / 2, y + sh / 2)); b.setColor(jitter(color, random, .14));
          b.log(-(c - a) / 2 - .08, (c - a) / 2 + .08, 0, -plotSide * .02, sh * .5, .045, { segments: 5, arc: [-Math.PI / 2, Math.PI / 2], outward: -plotSide, caps: [false, false], uo: random() * 3, vo: random() * 5 });
          y += sh * .92; count++;
        }
      }
      return count;
    }
    if (fan) {
      // Fan palisade (веер): per post section the pickets splay from the bottom middle and
      // their tops dip towards the middle of the section.
      const sections = Math.max(1, Math.ceil(L / 2.4));
      for (let i = 0; i < sections; i++) {
        const a = s0 + L * i / sections, c = s0 + L * (i + 1) / sections, m = Math.max(3, Math.round((c - a - .12) / pitch));
        for (let k = 0; k < m; k++) {
          const t = a + .06 + (k + .5) * (c - a - .12) / m, [x, z] = P(t), b = B.get(key, x, z);
          const hh = h * picketHeightFactor('fan', k, m) * (.98 + random() * .04), lean = picketLean('fan', k, m);
          b.setMatrix(M(t, .05)); b.setColor(jitter(color, random, .04));
          b.geometry(picket('fan'), new THREE.Matrix4().makeRotationZ(lean).multiply(new THREE.Matrix4().makeScale(1, hh, 1)));
          count++;
        }
      }
      return count;
    }
    const n = Math.max(1, Math.round(L / pitch));
    for (let k = 0; k < n; k++) {
      const t = s0 + (k + .5) * L / n, [x, z] = P(t);
      // Alternating second colour: stripe boards, and pickets painted in two colours (west/024 N).
      const c2 = (f.type === 'stripe' || f.type === 'picket') && k % 2 && f.color2 ? woodTint(f.color2) : color;
      const b = B.get(key, x, z);
      const hh = f.type === 'plank' ? (f.capColor ? h : h * (.95 + random() * .1)) : f.type === 'picket' ? h * (.98 + random() * .04) : h;
      b.setMatrix(M(t, .05));
      b.setColor(jitter(c2, random, painted ? .04 : .12));
      if (f.type === 'picket') b.geometry(picket(top), new THREE.Matrix4().makeScale(1, hh, 1));
      else b.box(f.type === 'plank' ? (f.capColor ? pitch - .008 : bw * (.8 + random() * .4)) : bw, hh, .025, 0, hh / 2, 0, { uo: random() * 5 });
      count++;
    }
  } else if (f.type === 'profiled') {
    // Trapezoid ribs (С8/С20) across the whole span, bottom following the ground.
    const key = 'paintedMetal', period = .23, cols = [0, .08, .38, .46];
    const b = B.get(key, ...P(s0));
    b.setMatrix(new THREE.Matrix4()); b.setColor(color);
    const n = Math.max(1, Math.round(L / period)), pts = [];
    for (let k = 0; k <= n; k++) for (const c of (k < n ? cols : [0])) {
      const t = s0 + (k + c) * L / n, [x, z] = P(t), y = ground(x, z) + .05;
      const off = (c > .05 && c < .4 ? .025 : 0) * -plotSide;
      pts.push([x + o.Z.x * off, y, z + o.Z.z * off, t]);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0, z0, t0] = pts[i], [x1, y1, z1, t1] = pts[i + 1];
      const q = [[x0, y0, z0], [x1, y1, z1], [x1, y1 + h, z1], [x0, y0 + h, z0]];
      b.quad(q, [[t0, 0], [t1, 0], [t1, h], [t0, h]]);
      b.quad([q[1], q[0], q[3], q[2]], [[t1, 0], [t0, 0], [t0, h], [t1, h]], .85);
    }
    count += posts(B, f, { s0, s1, P, M, h, size: .06, steel: true });
    rails(B, f, { s0, s1, P, M, plotSide, key: 'darkMetal', tint: [1.3, 1.3, 1.3], heights: [.35, h - .3], size: [.04, .02] });
  } else if (f.type === 'lattice') {
    const key = 'painted', step = .2, y0 = .1, y1 = h - .06;
    // Light garden lattice: posts only every ~6 m, a flat cap board, thin slats.
    // postColor + capColor: full painted frame (west/029 S white posts, cap and bottom board).
    // capColor alone: contrasting top cap board with matching posts and bottom rail (west/032 N).
    const capTint = f.capColor ? woodTint(f.capColor) : null;
    const framed = !!(capTint && f.postColor);
    count += posts(B, f, { s0, s1, P, M, key, tint: f.postColor ? woodTint(f.postColor) : color, h, size: f.postColor ? .1 : .085, step: f.postColor ? 4 : 6 });
    rails(B, f, { s0, s1, P, M, ground, plotSide: 0, key, tint: capTint ?? color.map(v => v * 1.08), heights: [y1 + .02], size: capTint ? (framed ? [.12, .17] : [.085, .12]) : [.03, .11] });
    rails(B, f, { s0, s1, P, M, ground, plotSide, key, tint: framed ? capTint : color, heights: [y0], size: framed ? [.16, .05] : [.05, .03] });
    const n = Math.max(1, Math.ceil(L / 2.4));
    for (let i = 0; i < n; i++) {
      const a = s0 + L * i / n, c = s0 + L * (i + 1) / n, [xa, za] = P(a), [xc, zc] = P(c), base = M(a);
      const b = B.get(key, xa, za);
      b.setColor(color);
      const W = c - a, slope = (ground(xc, zc) - ground(xa, za)) / (W || 1);
      // Two families of slats following the ground slope so panels stay continuous without stair-steps.
      for (const fam of [1, -1]) {
        const k0 = Math.floor((fam > 0 ? -y1 : y0) / step) - 1, k1 = Math.ceil((fam > 0 ? W - y0 : W + y1) / step) + 1;
        for (let k = k0; k <= k1; k++) {
          const cc = k * step;
          const lo = fam > 0 ? Math.max(0, cc + y0) : Math.max(0, cc - y1), hi = fam > 0 ? Math.min(W, cc + y1) : Math.min(W, cc - y0);
          if (hi - lo < .05) continue;
          const p0 = [lo, (fam > 0 ? lo - cc : cc - lo) + slope * lo];
          const p1 = [hi, (fam > 0 ? hi - cc : cc - hi) + slope * hi];
          const sl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
          const m = base.clone().multiply(new THREE.Matrix4().makeTranslation((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, fam * .012)).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(p1[1] - p0[1], p1[0] - p0[0])));
          b.setMatrix(m);
          b.box(sl, .04, .016);
        }
      }
    }
  } else if (f.type === 'mesh') {
    // capColor: painted posts and a broad painted top bar (east/010 s-2388: green frame round the mesh).
    const cap = f.capColor ? woodTint(f.capColor) : null;
    count += cap ? posts(B, f, { s0, s1, P, M, h, size: .07, key: 'paintedMetal', tint: cap }) : posts(B, f, { s0, s1, P, M, h, size: .05, steel: true });
    if (cap) rails(B, f, { s0, s1, P, M, plotSide, key: 'paintedMetal', tint: cap, heights: [h - .03], size: [.12, .05] });
    const b = B.get('meshFence', ...P(s0));
    b.setMatrix(new THREE.Matrix4()); b.setColor(color);
    const n = Math.max(1, Math.ceil(L / 2));
    for (let i = 0; i < n; i++) {
      const t0 = s0 + L * i / n, t1 = s0 + L * (i + 1) / n, [x0, z0] = P(t0), [x1, z1] = P(t1), g0 = ground(x0, z0) + .05, g1 = ground(x1, z1) + .05;
      b.quad([[x0, g0, z0], [x1, g1, z1], [x1, g1 + h, z1], [x0, g0 + h, z0]], [[t0, 0], [t1, 0], [t1, h], [t0, h]]);
    }
    rails(B, f, { s0, s1, P, M, plotSide, key: 'paintedMetal', tint: color, heights: [h], size: [.03, .03] });
  } else if (f.type === 'metal-rail') {
    // Black or painted wrought-iron / welded metal rail fence: slender square posts, bottom/mid/top
    // rails, thin vertical pickets, and (when ornamental) a scalloped arch/scroll top frieze
    // (east/022-024 S shop front and east fence).
    const step = f.ornamental ? 2.1 : 2.4;
    count += posts(B, f, { s0, s1, P, M, h: f.ornamental ? h + .04 : h, size: .05, key: 'paintedMetal', tint: color, step });
    const yBot = .14, yMid = h * .72, yTop = h - .03;
    rails(B, f, { s0, s1, P, M, plotSide: 0, key: 'paintedMetal', tint: color, heights: f.ornamental ? [yBot, yMid, yTop] : [yBot, h * .55, yTop], size: [.032, .032] });
    const barPitch = .16, nb = Math.max(1, Math.round(L / barPitch)), barH = yTop - yBot;
    for (let k = 0; k < nb; k++) {
      const t = s0 + (k + .5) * L / nb, [x, z] = P(t), b = B.get('paintedMetal', x, z);
      b.setMatrix(M(t)); b.setColor(color);
      b.box(.018, barH, .018, 0, yBot + barH / 2, 0);
      count++;
    }
    if (f.ornamental) {
      // Decorative arch/scroll frieze between yMid and yTop (one arch spanning every two picket bays).
      const archPitch = barPitch * 2, na = Math.max(1, Math.round(L / archPitch)), bh = yTop - yMid;
      const radX = archPitch * .48, radY = bh * .88;
      for (let k = 0; k < na; k++) {
        const t = s0 + (k + .5) * L / na, [x, z] = P(t), b = B.get('paintedMetal', x, z, 'detail');
        b.setColor(color);
        const segs = 4;
        for (let s = 0; s < segs; s++) {
          const a0 = Math.PI * s / segs, a1 = Math.PI * (s + 1) / segs;
          const x0 = Math.cos(a0) * radX, y0 = yMid + Math.sin(a0) * radY;
          const x1 = Math.cos(a1) * radX, y1 = yMid + Math.sin(a1) * radY;
          const sl = Math.hypot(x1 - x0, y1 - y0) + .012;
          b.setMatrix(M(t).multiply(new THREE.Matrix4().makeTranslation((x0 + x1) / 2, (y0 + y1) / 2, 0)).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(y1 - y0, x1 - x0))));
          b.box(sl, .016, .016);
        }
        count++;
      }
    }
  } else if (f.type === 'poles') {
    // Field fence (прясло): split posts every ~3 m and two long poles, weathered grey.
    const n = Math.max(1, Math.ceil(L / 3.2));
    const b = B.get('logs', ...P(s0));
    for (let i = 0; i <= n; i++) {
      const t = s0 + L * i / n, hh = h * (.9 + random() * .2);
      b.setMatrix(M(t)); b.setColor(jitter(color, random, .1));
      b.box(.1, hh + .3, .1, 0, (hh - .3) / 2, 0, { faces: ['px', 'nx', 'pz', 'nz', 'py'], uo: random() * 3 });
    }
    for (let i = 0; i < n; i++) {
      const a = s0 + L * i / n, c = s0 + L * (i + 1) / n, [xa, za] = P(a), [xc, zc] = P(c);
      for (const y of [h * .45, h * .88]) {
        const ya = ground(xa, za) + y, yc = ground(xc, zc) + y + (random() - .5) * .08;
        const ang = Math.atan2(yc - ya, c - a);
        b.setMatrix(M(a).multiply(new THREE.Matrix4().makeTranslation((c - a) / 2, (ya + yc) / 2 - ground(xa, za), .07)).multiply(new THREE.Matrix4().makeRotationZ(ang)));
        b.setColor(jitter(color, random, .1));
        b.box(Math.hypot(c - a, yc - ya) + .3, .08, .08, 0, 0, 0, { faces: ['pz', 'nz', 'py', 'ny'], uo: random() * 4 });
      }
    }
    count += n;
  } else if (f.type === 'concrete') {
    const n = Math.max(1, Math.ceil(L / 2));
    for (let i = 0; i < n; i++) {
      const t0 = s0 + L * i / n, t1 = s0 + L * (i + 1) / n, b = B.get('euroFence', ...P(t0));
      b.setMatrix(M((t0 + t1) / 2)); b.setColor([1, 1, 1]);
      b.box(t1 - t0 - .12, h * .78, .06, 0, h * .39 + .02, 0);
    }
    const tint = color.map(v => v / .58);
    count += posts(B, f, { s0, s1, P, M, h, size: .14, key: 'concrete', tint, step: 2 });
  }
  return count;
}

// Pale diamond (rhombus) inserts nailed over the pickets on the street side, one per post
// section. With capColor (east/037 N teal picket with a white upper rail above the diamonds),
// the hollow diamonds sit cleanly below that rail without a centre bar crossing them.
function diamondInserts(B, f, { s0, s1, P, M, plotSide, h, tint }) {
  let n = 0;
  const key = isRawWood(f.diamonds) ? 'logs' : 'painted', zf = -plotSide * .035;
  const topRail = !!f.capColor, cy = topRail ? h * .38 : h * .5;
  for (const { t, w } of diamondStations(s0, s1)) {
    const [x, z] = P(t), b = B.get(key, x, z), hy = topRail ? Math.min(h * .25, w * .26) : Math.min(h * .3, w * .32);
    const corners = [[0, -hy], [w / 2, 0], [0, hy], [-w / 2, 0]];
    b.setColor(tint);
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4], len = Math.hypot(bx - ax, by - ay) + .05;
      b.setMatrix(M(t, .05).multiply(new THREE.Matrix4().makeTranslation((ax + bx) / 2, cy + (ay + by) / 2, zf)).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(by - ay, bx - ax))));
      b.box(len, .06, .02);
    }
    if (!topRail) { b.setMatrix(M(t, .05)); b.box(w * 1.25, .05, .02, 0, cy, zf * .7); n++; }
    n += 4;
  }
  return n;
}

// Crossed braces (X) over the pickets on the street side, one X per ~3 m section between the
// rails, as on the teal palisade of west/010 S.
function braceInserts(B, f, { s0, s1, P, M, plotSide, h, tint }) {
  const L = s1 - s0, n = Math.max(1, Math.round(L / 3)), key = isRawWood(f.braces) ? 'logs' : 'painted', zf = -plotSide * .035;
  const y0 = .3, y1 = h - .3;
  for (let i = 0; i < n; i++) {
    const a = s0 + L * i / n, c = s0 + L * (i + 1) / n, W = c - a, b = B.get(key, ...P(a));
    const len = Math.hypot(W, y1 - y0), ang = Math.atan2(y1 - y0, W);
    b.setColor(tint);
    for (const sgn of [1, -1]) {
      b.setMatrix(M((a + c) / 2, 0).multiply(new THREE.Matrix4().makeTranslation(0, (y0 + y1) / 2, zf + sgn * .006)).multiply(new THREE.Matrix4().makeRotationZ(sgn * ang)));
      b.box(len, .07, .02);
    }
  }
  return 2 * n;
}

function gate(B, ground, f, g, { P, M, plotSide, random }) {
  const [x, z] = P(g.t), color = woodTint(g.color);
  // Owner's rule (round 4b): gates are metal unless the passport says wood: painted sheet (or
  // profiled sheet in a profiled fence) in a tube frame, with welded rails / frames / motifs.
  const metal = (g.material ?? 'metal') === 'metal';
  const profiled = f.type === 'profiled';
  // Flush with the fence top on tall fences and framed sheet patterns (batch 2); gate.heightM (arched gates) wins.
  const flushTop = f.height >= 1.85 || g.pattern === 'vertical' || g.pattern === 'frame' || g.pattern === 'chevron-diamond' || g.pattern === 'frame-diamond';
  const h = g.heightM ?? (flushTop ? f.height : Math.max(f.height, g.type === 'wicket' ? f.height : Math.min(2.1, f.height + .1)));
  const leaves = g.type === 'wicket' ? [[0, g.width - .06]] : [[-g.width / 4, g.width / 2 - .05], [g.width / 4, g.width / 2 - .05]];
  const key = profiled || metal ? 'paintedMetal' : woodKey(g.color);
  const b = B.get(key, x, z);
  const base = M(g.t, .07);
  // Arched metal gate (gate.top 'arch'): the wicket a little taller with a low arch of its own.
  const arch = metal && g.top === 'arch' ? (g.type === 'wicket' ? { lift: .1, rise: .1 } : { lift: 0, rise: .3 }) : null;
  for (const [lx, lw] of leaves) {
    b.setMatrix(base); b.setColor(color);
    if (arch) { archedLeaf(B, b, g, { x, z, base, lx, lw, hh: h - .1 + arch.lift, rise: arch.rise, plotSide }); continue; }
    if (metal) {
      const mc = lin(g.color), hh = h - .1;
      b.setColor(mc);
      // Profiled sheet: ribs on a solid backing sheet (the ribs alone left see-through slits).
      if (profiled && g.pattern !== 'vertical') {
        b.box(lw - .02, hh - .02, .012, lx, hh / 2, 0);
        for (let k = 0; k < Math.round(lw / .115); k++) b.box(.06, hh, .02 + (k % 2) * .015, lx - lw / 2 + .06 + k * .115, hh / 2, 0);
      } else b.box(lw - .02, hh - .02, .015, lx, hh / 2, 0);
      const fr = B.get('paintedMetal', x, z);
      const zf = -plotSide * .02;
      if (g.pattern === 'vertical') {
        // Plain flat sheet metal gate (east/015 N house 45): slim matching edge trim, no cross-frame.
        fr.setMatrix(base); fr.setColor(mc.map(v => v * .82));
        fr.box(lw, .035, .03, lx, hh - .018, zf * .6);
        fr.box(.035, hh, .03, lx - lw / 2 + .018, hh / 2, zf * .6);
        fr.box(.035, hh, .03, lx + lw / 2 - .018, hh / 2, zf * .6);
        continue;
      }
      if (g.pattern === 'frame' && g.patternColor) {
        // Outer perimeter contrasting frame + horizontal middle rail (east/015 N n-2267 white-framed green gate).
        const pc = lin(g.patternColor);
        fr.setMatrix(base); fr.setColor(pc);
        fr.box(lw, .055, .042, lx, .028, zf); fr.box(lw, .055, .042, lx, hh - .028, zf);
        fr.box(.055, hh, .042, lx - lw / 2 + .028, hh / 2, zf); fr.box(.055, hh, .042, lx + lw / 2 - .028, hh / 2, zf);
        fr.box(lw, .055, .042, lx, hh * .5, zf);
        continue;
      }
      if (g.pattern === 'frame-diamond') {
        // Contrasting perimeter frame, upper frieze rail, lower rail, and solid vertical diamond plaque in the main panel (east/037 N teal gate & wicket).
        const pc = g.patternColor ? lin(g.patternColor) : lin('#e2e0d6');
        fr.setMatrix(base); fr.setColor(pc);
        fr.box(lw, .055, .042, lx, hh - .028, zf);
        fr.box(lw, .05, .042, lx, hh * .74, zf);
        fr.box(lw, .055, .042, lx, hh * .17, zf);
        fr.box(.055, hh - .04, .042, lx - lw / 2 + .028, hh / 2, zf);
        fr.box(.055, hh - .04, .042, lx + lw / 2 - .028, hh / 2, zf);
        const py = hh * .46, sz = Math.min(.26, lw * .32);
        fr.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(lx, py, zf * 1.4)).multiply(new THREE.Matrix4().makeScale(.65, 1.35, 1)).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 4)));
        fr.box(sz, sz, .025);
        continue;
      }
      if (g.pattern === 'chevron-diamond') {
        // Vertical lower wainscot + diagonal chevron upper battens + small pale vertical diamond plaque (east/013 N n-2314).
        const pc = g.patternColor ? lin(g.patternColor) : lin('#e6e2d3');
        fr.setMatrix(base); fr.setColor(mc.map(v => v * .84));
        fr.box(lw, .045, .035, lx, .022, zf); fr.box(lw, .045, .035, lx, hh - .022, zf);
        fr.box(.045, hh, .035, lx - lw / 2 + .022, hh / 2, zf); fr.box(.045, hh, .035, lx + lw / 2 - .022, hh / 2, zf);
        fr.box(lw, .04, .032, lx, hh * .28, zf);
        for (const o of gateOverlay('chevron', lw, hh * .74)) {
          if (o.frame) continue;
          fr.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(lx + o.x, hh * .26 + o.y, zf * 1.1)).multiply(new THREE.Matrix4().makeRotationZ(o.angle)));
          fr.box(o.len, .045, .016);
        }
        // Small crisp vertical diamond plaque in the centre of the upper panel.
        fr.setColor(pc);
        const py = hh * .66, sz = Math.min(.22, lw * .2);
        fr.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(lx, py, zf * 1.5)).multiply(new THREE.Matrix4().makeScale(.62, 1.25, 1)).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 4)));
        fr.box(sz, sz, .022);
        continue;
      }
      // Tube frame round the leaf, a little darker, standing proud on the street side.
      fr.setMatrix(base); fr.setColor(mc.map(v => v * .78));
      fr.box(lw, .05, .04, lx, .025, zf); fr.box(lw, .05, .04, lx, hh - .025, zf);
      fr.box(.05, hh, .04, lx - lw / 2 + .025, hh / 2, zf); fr.box(.05, hh, .04, lx + lw / 2 - .025, hh / 2, zf);
      const pat = g.pattern && g.pattern !== 'vertical' ? g.pattern : 'frame';
      const pc = g.patternColor ? lin(g.patternColor) : mc.map(v => v * .78);
      fr.setColor(pc);
      for (const o of gateOverlay(pat, lw, hh)) {
        fr.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(lx + o.x, o.y, zf * 1.6)).multiply(new THREE.Matrix4().makeRotationZ(o.angle)));
        fr.box(o.len, o.frame || pat === 'frame' || pat === 'rails' ? .04 : .08, .025);
      }
      continue;
    }
    if (profiled) {
      for (let k = 0; k < Math.round(lw / .115); k++) b.box(.06, h - .1, .03 + (k % 2) * .02, lx - lw / 2 + .06 + k * .115, (h - .1) / 2, 0);
      b.box(lw, .05, .05, lx, h - .1, 0);
    } else {
      const n = Math.max(2, Math.round(lw / .13));
      for (let k = 0; k < n; k++) { b.setColor(jitter(color, random, .05)); b.box(lw / n - .012, h - .1, .03, lx - lw / 2 + (k + .5) * lw / n, (h - .1) / 2, 0); }
      b.setColor(color.map(v => v * .85));
      b.box(lw - .04, .1, .03, lx, .35, plotSide * .03); b.box(lw - .04, .1, .03, lx, h - .4, plotSide * .03);
      const diag = Math.hypot(lw - .1, h - .85), ang = Math.atan2(h - .85, lw - .1);
      b.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(lx, h / 2 - .02, plotSide * .03)).multiply(new THREE.Matrix4().makeRotationZ(ang)));
      b.box(diag, .09, .03);
      // Street-side board pattern (gate.pattern): chevron, X braces or a diamond frame.
      if (g.pattern && g.pattern !== 'vertical') {
        const pc = g.patternColor ? woodTint(g.patternColor) : color.map(v => v * 1.18 + .01);
        const ob = B.get(g.patternColor ? woodKey(g.patternColor) : key, x, z);
        ob.setColor(pc);
        for (const o of gateOverlay(g.pattern, lw, h - .1)) {
          ob.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(lx + o.x, o.y, -plotSide * .03)).multiply(new THREE.Matrix4().makeRotationZ(o.angle)));
          ob.box(o.len, o.frame ? .08 : .1, .025);
        }
      }
      if (g.postColor) {
        // Painted outer leaf frame matching the gate posts (east/011 N teal frame around pale chevron boards).
        const fb = B.get(woodKey(g.postColor), x, z), hh = h - .1, zf = -plotSide * .032;
        fb.setMatrix(base); fb.setColor(woodTint(g.postColor));
        fb.box(lw, .065, .035, lx, .032, zf); fb.box(lw, .065, .035, lx, hh - .032, zf);
        fb.box(.065, hh, .035, lx - lw / 2 + .032, hh / 2, zf); fb.box(.065, hh, .035, lx + lw / 2 - .032, hh / 2, zf);
      }
    }
  }
  const steel = (profiled || metal) && !g.roofed;
  const pk = steel ? 'paintedMetal' : woodKey(g.postColor ?? g.color);
  const pb = B.get(pk, x, z);
  pb.setMatrix(M(g.t)); pb.setColor(g.postColor ? woodTint(g.postColor) : steel ? lin(g.color).map(v => v * .7) : color.map(v => v * .88));
  const cappedWicket = !steel && g.type === 'wicket' && !!(f.capColor || g.postColor);
  const tallWoodPost = !steel && (g.type !== 'wicket' || cappedWicket);
  const framedWoodPost = steel && g.pattern === 'frame-diamond';
  const ps = framedWoodPost ? .17 : steel ? .08 : tallWoodPost ? .19 : .15;
  const ph = g.roofed ? h + .5 : arch ? h + arch.lift + .25 : cappedWicket ? Math.max(h + .26, 1.8) : tallWoodPost ? h + .22 : framedWoodPost ? h + .2 : h + .06;
  if (f.pillarStyle !== 'round-gate') {
    for (const s of [-1, 1]) pb.box(ps, ph + .35, ps, s * (g.width / 2 + ps / 2), (ph - .35) / 2, 0);
    if (cappedWicket) pb.box(g.width + ps * 2, .055, .055, 0, ph - .14, 0);
  }
  // Arched gate posts (east/003 N): square tubes with a flat cap a little wider than the post.
  if (arch) for (const s of [-1, 1]) pb.box(ps + .05, .04, ps + .05, s * (g.width / 2 + ps / 2), ph + .02, 0);
  if (g.roofed) {
    pb.box(g.width + ps * 2 + .3, .16, .16, 0, ph, 0);
    const rw = g.width + ps * 2 + .6;
    for (const s of [-1, 1]) {
      pb.setMatrix(M(g.t).multiply(new THREE.Matrix4().makeTranslation(0, ph + .2, s * .2)).multiply(new THREE.Matrix4().makeRotationX(s * .55)));
      pb.box(rw, .03, .5);
      if (!season.summer) {
        const sn = B.get('snow', x, z);
        sn.setMatrix(M(g.t).multiply(new THREE.Matrix4().makeTranslation(0, ph + .27, s * .2)).multiply(new THREE.Matrix4().makeRotationX(s * .55)));
        sn.setColor([1, 1, 1]); sn.box(rw - .06, .1, .46);
      }
    }
  }
}

// One leaf of an arched metal gate (gate.top 'arch', east/003 N n-2505): vertical ribbed sheet
// strips whose tops follow one segmental arch over the gate, a tube frame along the arch, and
// with pattern 'scroll' an arched rail under the top, a middle rail, a forged lyre scroll and
// (wicket only) a diamond lattice under the rail. Leaf-local x is gate-local (lx is the leaf centre).
function archedLeaf(B, b, g, { x, z, base, lx, lw, hh, rise, plotSide }) {
  const mc = lin(g.color), half = g.width / 2, top = u => hh + archRise(u, half, rise);
  const x0 = lx - lw / 2 + .01, x1 = lx + lw / 2 - .01, n = Math.max(3, Math.round((x1 - x0) / .115));
  b.setColor(mc);
  for (let k = 0; k < n; k++) {
    const u = x0 + (k + .5) * (x1 - x0) / n, th = top(u) - .02;
    b.box((x1 - x0) / n + .004, th, .012 + (k % 2) * .012, u, th / 2, 0);
  }
  const fr = B.get('paintedMetal', x, z), zf = -plotSide * .02;
  const bars = (list, z0, thick, depth = .03) => {
    for (const o of list) {
      fr.setMatrix(base.clone().multiply(new THREE.Matrix4().makeTranslation(o.x, o.y, z0)).multiply(new THREE.Matrix4().makeRotationZ(o.angle)));
      fr.box(o.len + thick * .5, thick, depth);
    }
  };
  const arc = (dy, a = x0, c = x1) => { const pts = []; for (let k = 0; k <= 8; k++) { const u = a + (c - a) * k / 8; pts.push([u, top(u) - dy]); } return pts; };
  fr.setColor(mc.map(v => v * .78));
  bars(polyBars(arc(.025)), zf, .05, .04);
  bars([{ x: (x0 + x1) / 2, y: .025, len: x1 - x0, angle: 0 }], zf, .05, .04);
  for (const u of [x0 + .025, x1 - .025]) bars([{ x: u, y: top(u) / 2, len: top(u), angle: Math.PI / 2 }], zf, .05, .04);
  if (g.pattern !== 'scroll') return;
  const pc = g.patternColor ? lin(g.patternColor) : mc.map(v => v * 1.5);
  const ix0 = x0 + .1, ix1 = x1 - .1, rail = Math.min(.68, hh * .33);
  bars(polyBars(arc(.3, ix0, ix1)), zf * 1.4, .035);
  bars([{ x: (ix0 + ix1) / 2, y: rail, len: ix1 - ix0, angle: 0 }], zf * 1.4, .035);
  for (const u of [ix0, ix1]) bars([{ x: u, y: (rail + top(u) - .3) / 2, len: top(u) - .3 - rail, angle: Math.PI / 2 }], zf * 1.4, .03);
  if (g.type === 'wicket') bars(latticeBars(ix0, ix1, .12, rail - .03), zf * 1.4, .022);
  fr.setColor(pc);
  const mw = Math.min(.5, (ix1 - ix0) * .7), my0 = rail + .08, my1 = top(lx) - .38;
  bars(scrollMotif(lx, (my0 + my1) / 2, mw, my1 - my0), zf * 1.8, .028, .02);
}
