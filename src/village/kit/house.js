// Passport-driven house kit: round-log, clapboard, siding, brick and plaster houses with
// gable, hip, half-hip, mansard, shed and cross-gable roofs, carved window trim (наличники),
// shutters, roller shutters, boarded gables, chimneys, verandas, porches and outbuildings.
// Geometry is stamped into the shared TiledBuilders (merged per material and tile), so the
// whole street adds only a handful of draw calls. House frame: x along the facade, +z to the street.
import * as THREE from 'three/webgpu';
import { randomGenerator } from '../../geo.js';
import { trimTemplates } from '../templates.js';
import { lin, jitter, SNOW_COLOR } from '../materials.js';
import { paintTint } from './paint.js';
import { context, groundStats, wallFrames, T, RY, S, mul, basis } from '../house.js';
import { season } from '../../season.js';
import { nalichnikType, nalichnikParts, NALICHNIK_TYPES, CASING, CROWN_GAP, paintWear, casingU, casingSnow } from './nalichniki.js';
import { partTris, partBounds, shapeTris, boxTris } from './casingGeom.js';
import { emitRoofSnow, edgeKinds, slipOf, sheetOf, snowDepth, ribPeriod, meltRing } from './roofSnow.js';
import { resolveHouse, roofGeometry, ridgeToHouse, windowSlots, boardPolygons, hashString, annexFootprint, chimneyPositions, PLATE_LIFT } from './spec.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return scl(a, 1 / l); };
const V3 = a => new THREE.Vector3(a[0], a[1], a[2]);

// Newell normal of a planar polygon.
function newell(pts) {
  const n = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return unit(n);
}
// Convex polygon as a triangle fan, wound to face `outward` when given.
function fan(b, pts, uvs, outward = null, shade = 1) {
  let P = pts, U = uvs;
  if (outward && dot(newell(pts), outward) < 0) { P = [...pts].reverse(); U = [...uvs].reverse(); }
  for (let i = 1; i < P.length - 1; i++) b.triangle([P[0], P[i], P[i + 1]], [U[0], U[i], U[i + 1]], shade);
}
// Quad with per-vertex shade (fake occlusion under clapboard laps).
function gquad(b, p, uvs, shades) {
  const n = newell(p);
  const i = p.map((q, k) => b.vertex(q[0], q[1], q[2], n[0], n[1], n[2], uvs[k][0], uvs[k][1], shades[k]));
  b.quadIdx(i[0], i[1], i[2], i[3]);
}

// Unpainted timber (browns of low lightness) uses the rough wood texture; paint uses 'painted'.
const _c = new THREE.Color(), _hsl = {};
export function isRawWood(hex) {
  _c.set(hex).getHSL(_hsl);
  const h = _hsl.h * 360;
  return h >= 8 && h <= 52 && _hsl.l < .48 && _hsl.s < .8;
}
const woodMat = hex => (isRawWood(hex) ? 'logs' : 'painted');
// Raw wood in winter takes its passport colour as it is: pbrMaterial already divides the texture
// by its mean, so the old x1.35 lift counted twice and turned sunlit boards orange. Summer (the
// overcast imagery the passports match) keeps the lift.
export const woodTint = hex => (isRawWood(hex) && season.summer ? lin(hex).map(v => v * 1.35) : lin(hex));
const brighten = (rgb, k, addv = 0) => rgb.map(v => v * k + addv);

// ----------------------------------------------------------------- walls ----

function logWalls(ctx, spec, openings, random) {
  const P = spec.coursePitch, rz = spec.wall.logD / 2, ry = P * .58, n = spec.courses, H = n * P;
  const tint = lin(spec.wall.color);
  const saddle = spec.wall.corner !== 'boxed';
  const ov = rz + .24, capColor = brighten(tint, 1.35, .03);
  const frames = wallFrames(spec.w, spec.d);
  for (const [name, f] of Object.entries(frames)) {
    const ops = openings[name] || [];
    const offset = f.A ? P / 2 : 0, count = f.A ? n : n + 1;
    const end = saddle ? f.L / 2 : f.L / 2 + rz;
    for (let k = 0; k < count; k++) {
      const y = offset + k * P;
      const logTint = jitter(random() < .12 ? tint.map(v => v * .82) : tint, random, .08);
      const uo = random() * 3, vo = random() * 6;
      if (saddle) {
        const cb = ctx.b('logs', f.m, 'detail');
        cb.setColor(logTint);
        cb.log(-f.L / 2 - ov, -f.L / 2 + .02, y, 0, ry, rz, { segments: 8, caps: [true, false], uo, vo, capColor });
        cb.log(f.L / 2 - .02, f.L / 2 + ov, y, 0, ry, rz, { segments: 8, caps: [false, true], uo, vo, capColor });
      }
      let pieces = [[-end, end]];
      for (const o of ops) {
        if (y + ry * .55 <= o.y0 || y - ry * .55 >= o.y1) continue;
        pieces = pieces.flatMap(([a, c]) => (o.x1 <= a || o.x0 >= c) ? [[a, c]] : [[a, o.x0], [o.x1, c]].filter(([p, q]) => q - p > .03));
      }
      const b = ctx.b('logs', f.m);
      b.setColor(logTint);
      for (const [a, c] of pieces) b.log(a, c, y, 0, ry, rz, { segments: 7, arc: [-Math.PI / 2 - .3, Math.PI / 2 + .3], caps: [false, false], uo, vo });
    }
  }
  // Dark caulked core behind the logs, so no light leaks between the courses.
  const core = ctx.b('logs');
  core.setColor(tint.map(v => v * .35));
  core.box(spec.w - .02, H, spec.d - .02, 0, H / 2, 0, { faces: ['px', 'nx', 'pz', 'nz'] });
  if (!saddle) cornerBoards(ctx, spec.w + 2 * rz, spec.d + 2 * rz, H, brighten(tint, 1.1), woodMat(spec.wall.color));
  return { H, surf: rz };
}

function cornerBoards(ctx, w, d, H, tint, material) {
  const t = ctx.b(material);
  t.setColor(tint);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    t.box(.19, H, .035, sx * (w / 2 - .06), H / 2, sz * (d / 2 + .045));
    t.box(.035, H, .19, sx * (w / 2 + .045), H / 2, sz * (d / 2 - .06));
  }
}

// Horizontal clapboard or vertical board cladding (обшивка доской), split at openings.
function boardWalls(ctx, spec, openings, random, H) {
  const tint = woodTint(spec.wall.color), mat = woodMat(spec.wall.color), bh = .15;
  const sideHex = spec.wall.sideColor ?? spec.wall.color;
  const sideTint = woodTint(sideHex), sideMat = woodMat(sideHex);
  const core = ctx.b(mat);
  core.setColor(tint.map(v => v * .45));
  core.box(spec.w, H, spec.d, 0, H / 2, 0, { faces: ['pz', 'nz'] });
  const score = ctx.b(sideMat);
  score.setColor(sideTint.map(v => v * .45));
  score.box(spec.w, H, spec.d, 0, H / 2, 0, { faces: ['px', 'nx'] });
  for (const [name, f] of Object.entries(wallFrames(spec.w, spec.d))) {
    const ops = openings[name] || [], isSide = name === 'left' || name === 'right';
    const wt = isSide ? sideTint : tint, wm = isSide ? sideMat : mat, b = ctx.b(wm, f.m);
    if (spec.wall.vertical) {
      const bw = .14;
      for (let x = -f.L / 2; x < f.L / 2 - .01; x += bw) {
        const x1 = Math.min(f.L / 2, x + bw);
        let pieces = [[0, H]];
        for (const o of ops) {
          if (x1 <= o.x0 + .01 || x >= o.x1 - .01) continue;
          pieces = pieces.flatMap(([a, c]) => (o.y1 <= a || o.y0 >= c) ? [[a, c]] : [[a, o.y0], [o.y1, c]].filter(([p, q]) => q - p > .03));
        }
        b.setColor(jitter(wt, random, .05));
        const uo = random() * 4;
        for (const [a, c] of pieces) {
          gquad(b, [[x, a, .026], [x1, a, .016], [x1, c, .016], [x, c, .026]], [[x * .5 + uo, a], [x1 * .5 + uo, a], [x1 * .5 + uo, c], [x * .5 + uo, c]], [1.03, .78, .78, 1.03]);
          b.quad([[x1, a, .016], [x1, a, .006], [x1, c, .006], [x1, c, .016]], [[0, a], [.015, a], [.015, c], [0, c]], .55);
        }
      }
      continue;
    }
    for (let y = 0; y < H - .01; y += bh) {
      const y1 = Math.min(H, y + bh);
      let pieces = [[-f.L / 2, f.L / 2]];
      for (const o of ops) {
        if (y1 <= o.y0 + .01 || y >= o.y1 - .01) continue;
        pieces = pieces.flatMap(([a, c]) => (o.x1 <= a || o.x0 >= c) ? [[a, c]] : [[a, o.x0], [o.x1, c]].filter(([p, q]) => q - p > .03));
      }
      b.setColor(jitter(wt, random, .05));
      const uo = random() * 4;
      for (const [a, c] of pieces) {
        // uv: grain of the wood texture runs along v, so v follows the board.
        gquad(b, [[a, y, .03], [c, y, .03], [c, y1, .006], [a, y1, .006]], [[y * .5 + uo, a], [y * .5 + uo, c], [y1 * .5 + uo, c], [y1 * .5 + uo, a]], [.7, .7, 1.04, 1.04]);
        b.quad([[a, y, .006], [c, y, .006], [c, y, .03], [a, y, .03]], [[a, 0], [c, 0], [c, .02], [a, .02]], .5);
      }
    }
  }
  const cHex = spec.wall.cornerColor;
  cornerBoards(ctx, spec.w + .06, spec.d + .06, H, cHex ? woodTint(cHex) : brighten(tint, 1.08), cHex ? woodMat(cHex) : mat);
  // Clapboard is framed: a frieze board under the eaves and a water-table board with a drip
  // over the plinth, both standing proud of the laps (logs have neither).
  const fr = ctx.b(mat);
  fr.setColor(brighten(tint, 1.08));
  fr.box(spec.w + .1, .17, spec.d + .1, 0, H - .085, 0, { faces: ['px', 'nx', 'pz', 'nz'] });
  fr.box(spec.w + .14, .13, spec.d + .14, 0, .065, 0, { faces: ['px', 'nx', 'pz', 'nz', 'py'] });
  return { H, surf: .03 };
}

function boxWalls(ctx, spec, H, material) {
  const tint = lin(spec.wall.color), mat = material === 'siding' && spec.wall.vertical ? 'verticalSiding' : material;
  const b = ctx.b(mat);
  b.setColor(tint);
  const faces = { faces: ['px', 'nx', 'pz', 'nz'] }, band = spec.wall.band;
  if (band) {
    // Painted band (wall.band): lower wall, upper wall, then the band (ctx.b may hand back the
    // same builder, so the band colour is set last).
    const y0 = Math.min(band.fromM, H), y1 = Math.min(band.toM, H);
    if (y0 > 0) b.box(spec.w, y0, spec.d, 0, y0 / 2, 0, faces);
    if (y1 < H) b.box(spec.w, H - y1, spec.d, 0, (y1 + H) / 2, 0, faces);
    const bb = ctx.b(mat);
    bb.setColor(lin(band.color));
    bb.box(spec.w + .004, y1 - y0, spec.d + .004, 0, (y0 + y1) / 2, 0, faces);
    if (spec.wall.vertical) {
      // Crisp horizontal flashing trim strips separating the green band from the blue-grey siding.
      const fl = ctx.b('paintedMetal');
      fl.setColor(lin(band.color).map(v => v * .72));
      fl.box(spec.w + .04, .028, spec.d + .04, 0, y0, 0, faces);
      fl.box(spec.w + .04, .028, spec.d + .04, 0, y1, 0, faces);
    }
  } else b.box(spec.w, H, spec.d, 0, H / 2, 0, faces);
  if (material === 'siding') {
    // Vinyl or metal corner trims and a starter strip.
    const t = ctx.b('painted');
    const trimC = spec.wall.vertical ? lin('#c8ccd0') : brighten(tint, 1.04);
    t.setColor(trimC);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) t.box(.09, H, .09, sx * (spec.w / 2 + .012), H / 2, sz * (spec.d / 2 + .012));
    t.box(spec.w + .05, .05, spec.d + .05, 0, .025, 0, { faces: ['px', 'nx', 'pz', 'nz'] });
  }
  return { H, surf: .012 };
}

// --------------------------------------------------------------- windows ----

// Window in a wall frame (local z outward, surf = outer wall face). Recessed glass, reveal
// boards, a T-shaped casement, the наличник by style, wooden or roller shutters.
// Sash paint of a typed casing: the passport's sash colour; else the white (or cream) of the
// casing when it has one, as light as the crown's white in the pictures; else the frame colour
// raised to paint (the passports took it from pixels in the shade of the opening).
const luma = h => { const c = parseInt(h.slice(1), 16); return (.2126 * (c >> 16) + .7152 * (c >> 8 & 255) + .0722 * (c & 255)) / 255; };
export function sashColor(W) {
  const nal = W.nalichnik ?? {};
  if (nal.roles?.sash) return nal.roles.sash;
  const light = [nal.color, nal.insert, W.shutters?.panelColor].filter(c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) && luma(c) > .78);
  if (light.length) return light.sort((a, b) => luma(b) - luma(a))[0];
  const c = parseInt(W.frame.slice(1), 16), rgb = [c >> 16, c >> 8 & 255, c & 255], k = Math.max(1, 236 / Math.max(1, ...rgb));
  return '#' + rgb.map(v => Math.min(255, Math.round(v * k)).toString(16).padStart(2, '0')).join('');
}

// Room for an open shutter leaf on each side of a window: half the wall between it and the next
// window of the same row ([left, right], Infinity without a neighbour).
export function leafRoom(win, wins) {
  const r = [Infinity, Infinity];
  for (const o of wins) {
    if (o === win || o.name !== win.name || Math.abs(o.y0 - win.y0) > .3) continue;
    if (o.x > win.x) r[1] = Math.min(r[1], (o.x - o.wdt / 2 - win.x - win.wdt / 2) / 2);
    else r[0] = Math.min(r[0], (win.x - win.wdt / 2 - o.x - o.wdt / 2) / 2);
  }
  return r;
}

function kitWindow(ctx, frameM, x, y0, ww, wh, spec, { surf, log = false, lit = 0, random, crown = 0, shutters = true, cut = true, panes = 0, blind = false, room = Infinity, leafRoom: lr = [Infinity, Infinity] }) {
  const at = (lx, ly, lz) => mul(frameM, T(lx, ly, lz));
  const W = spec.windows, frameC = lin(W.frame), nal = W.nalichnik, nalC = nal ? paintTint(nal.color) : frameC;
  const T0 = trimTemplates();
  // Log and clapboard walls are cut around the opening (recessed glass); box walls (siding,
  // brick, plaster) are not, so their glass sits just proud of the wall face.
  // The glass sits a few millimetres in front of the dark caulked core of log and board walls
  // (core face at -0.01 and 0): it used to sit behind it, so the panes showed the core's wood.
  const glassZ = log ? -.004 : cut ? Math.max(surf - .06, .004) : surf + .006;
  // Reveal boards and an empty opening keep the old depth (hidden behind the opaque pane where it moved).
  const z0 = log ? -.02 : cut ? surf - .06 : surf + .006;
  if (W.empty) {
    // Empty opening (windows.empty, derelict hut at east/042 S): a dark interior, no glass.
    const d = ctx.b('painted', at(x, y0, z0 - .04));
    d.setColor(lin('#16120e'));
    d.box(ww + .02, wh + .02, .02, 0, wh / 2, 0);
  } else {
    const g = ctx.b('kitGlass', at(x, y0, glassZ));
    g.setColor([lit, panes >= 2 && !blind ? 0 : random(), 0]);
    g.quad([[-ww / 2, 0, 0], [ww / 2, 0, 0], [ww / 2, wh, 0], [-ww / 2, wh, 0]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  // Reveal boards (обсада on log walls) from the glass to the wall face.
  const depth = Math.max(.03, surf - z0 + .01);
  const rv = ctx.b('painted', at(x, y0, cut ? (z0 + surf) / 2 : surf + .015));
  rv.setColor(log ? brighten(frameC, .85) : frameC);
  rv.box(ww + .1, .05, depth, 0, -.025, 0); rv.box(ww + .1, .05, depth, 0, wh + .025, 0);
  rv.box(.05, wh, depth, -ww / 2 - .025, wh / 2, 0); rv.box(.05, wh, depth, ww / 2 + .025, wh / 2, 0);
  // No casement, наличник or shutters in an empty opening.
  if (W.empty) return;
  // Casement: 3-bay modern plastic window when panes === 3 (house 45 upper window), else T-shaped переплёт.
  const sb = ctx.b('painted', at(x, y0, glassZ + .022));
  sb.setColor(nal && nalichnikType(nal, spec.id) && spec.id !== 'tolstikhina-45' ? lin(sashColor(W)) : frameC);
  // The sash is painted like its casing (the paint mark; none on the family house).
  const sashU = { uo: casingU(nal && nalichnikType(nal, spec.id) && spec.id !== 'tolstikhina-45' ? paintWear(spec.id) : null, false) };
  sb.box(ww, .055, .04, 0, .028, 0, sashU); sb.box(ww, .055, .04, 0, wh - .028, 0, sashU);
  sb.box(.055, wh, .04, -ww / 2 + .028, wh / 2, 0, sashU); sb.box(.055, wh, .04, ww / 2 - .028, wh / 2, 0, sashU);
  if (panes === 3 && blind) {
    const x1 = -ww / 2 + ww * .2, x2 = -ww / 2 + ww * .72;
    sb.box(.065, wh, .04, x1, wh / 2, .004);
    sb.box(.065, wh, .04, x2, wh / 2, .004);
    // Horizontal bar in the open right bay; pale roller blind / frosted curtain in left and middle bays.
    sb.box(ww / 2 - x2, .04, .035, (x2 + ww / 2) / 2, wh * .48, .004);
    const bl = ctx.b('painted', at(x, y0, glassZ + .005));
    bl.setColor(lin('#d6d4c8'));
    bl.box(x2 - (-ww / 2) - .06, wh - .08, .01, (-ww / 2 + x2) / 2, wh / 2, 0);
  } else if (panes >= 2) {
    // Modern multi-pane PVC window (east/022-024 S wide 3-pane shop windows): crisp vertical mullions.
    for (let i = 1; i < panes; i++) sb.box(.06, wh, .042, -ww / 2 + ww * i / panes, wh / 2, .005);
  } else {
    sb.box(.045, wh * .68, .035, 0, wh * .34, .004, sashU);
    sb.box(ww, .05, .035, 0, wh * .68, .004, sashU);
    if (ww > .8) sb.box(.04, wh * .32, .03, -ww * .18, wh * .84, .004, sashU);
  }
  const z = surf + .016;
  const typed = nal && nalichnikType(nal, spec.id);
  // The family house (tolstikhina-45) stays as it was: no paint wear on its casings.
  const wear = spec.id === 'tolstikhina-45' ? null : paintWear(spec.id), seed = hashString(`${spec.id}:${Math.round(x * 100)}:${Math.round(y0 * 100)}:${Math.round(surf * 1000)}`);
  if (typed) typedNalichnik(ctx, at, x, y0, z, ww, wh, nal, typed, wear, seed, room, ww / 2 + Math.min(...lr) - CROWN_GAP / 2);
  else if (nal && nal.style === 'lace') {
    // Distinctive 4-sided white lacy/filigree flat surround (east/015 N house 45):
    // flat white casing on all four sides with a dark-shaded recessed scroll/lattice band
    // and repeating white filigree diamonds so the lacy border reads cleanly from the street.
    const bw = .088, W2 = ww + 2 * bw, H2 = wh + 2 * bw;
    const o = ctx.b('painted', at(x, y0, z));
    o.setColor(nalC);
    o.box(bw, H2, .022, -ww / 2 - bw / 2, wh / 2, .006);
    o.box(bw, H2, .022, ww / 2 + bw / 2, wh / 2, .006);
    o.box(W2, bw, .022, 0, wh + bw / 2, .006);
    o.box(W2, bw, .022, 0, -bw / 2, .006);
    // Recessed darker lace-shadow groove inside each white strip (simulating pierced fretwork).
    const shd = ctx.b('painted', at(x, y0, z + .018));
    shd.setColor(nal.insert ? lin(nal.insert) : nalC.map(v => v * .58));
    const iw = bw * .46;
    shd.box(iw, H2 - bw * .45, .006, -ww / 2 - bw / 2, wh / 2, 0);
    shd.box(iw, H2 - bw * .45, .006, ww / 2 + bw / 2, wh / 2, 0);
    shd.box(W2 - bw * .45, iw, .006, 0, wh + bw / 2, 0);
    shd.box(W2 - bw * .45, iw, .006, 0, -bw / 2, 0);
    // Repeating white filigree diamond links along all four borders.
    const step = .088, dsz = iw * .76;
    const placeDot = (px, py) => {
      const dm = mul(at(x + px, y0 + py, z + .022), new THREE.Matrix4().makeRotationZ(Math.PI / 4));
      const d = ctx.b('painted', dm);
      d.setColor(nalC);
      d.box(dsz, dsz, .008);
    };
    const ny = Math.max(4, Math.round(wh / step)), nx = Math.max(4, Math.round(ww / step));
    for (const s of [-1, 1]) {
      const px = s * (ww / 2 + bw / 2);
      for (let i = 0; i <= ny; i++) placeDot(px, -bw * .35 + (wh + bw * .7) * i / ny);
    }
    for (const py of [-bw / 2, wh + bw / 2]) {
      for (let i = 0; i <= nx; i++) placeDot(-ww / 2 - bw * .25 + (ww + bw * .5) * i / nx, py);
    }
  } else if (nal) {
    // Casing boards stand 4-5 cm proud of the wall; a projecting cornice shelf (полочка) with a
    // moulding under it, and a thick sill board with a drip strip, so they cast real shadows.
    const o = ctx.b('painted', at(x, y0, z));
    o.setColor(nalC);
    // The paint's mark in u (worn oil paint, paintWear.js): side boards up, the rest across.
    const uv = { uo: casingU(wear, false) }, uh = { uo: casingU(wear, true) };
    o.box(.12, wh + .16, .045, -ww / 2 - .06, wh / 2, .004, uv);
    o.box(.12, wh + .16, .045, ww / 2 + .06, wh / 2, .004, uv);
    o.box(ww + .3, .12, .05, 0, wh + .12, .008, uh);
    o.box(ww + .5, .055, .15, 0, wh + .205, .055, uh);
    o.box(ww + .4, .03, .09, 0, wh + .165, .036, uh);
    o.box(ww + .46, .055, .16, 0, -.035, .06, uh);
    o.box(ww + .3, .06, .03, 0, -.09, .012, uh);
    if (nal.style !== 'plain') {
      // Fretwork: pierced crown on the shelf, drops under it, cut side boards over the casing,
      // and (fully carved style) a pierced apron under the sill.
      const C = T0.carved, crownC = paintTint(nal.crown ?? nal.color);
      const ci = { kokoshnik: 0, pediment: 1, trapezoid: 2 }[nal.shape] ?? (nal.style === 'carved' ? 0 : crown % 3);
      // Crowns scaled to the street imagery: about the casing width and a low profile (the
      // earlier 1.4 m lace read oversized next to the photos).
      const k = (ww + .3) / 1.08, ky = k * (ci === 0 ? .58 : .62);
      const cr = ctx.b('painted', at(x, y0 + wh + .232, z + .045), 'detail');
      cr.setColor(crownC);
      cr.geometry(C.crowns[ci], S(k, ky, 1));
      // Contrasting board behind the pierced rosette (the "filigree insert" of the photos).
      const sh = W.shutters;
      if (sh && sh.type === 'wooden') {
        const ins = ctx.b('painted', at(x, y0 + wh + .232, z + .018), 'detail');
        ins.setColor(paintTint(sh.color));
        ins.box(k * .44, ky * (ci === 0 ? .34 : .28), .012, 0, ky * (ci === 0 ? .27 : .2), 0);
      }
      const dr = ctx.b('painted', at(x, y0 + wh + .178, z + .1), 'detail');
      dr.setColor(crownC);
      const nd = 2;
      for (let i = 0; i < nd; i++) dr.geometry(C.drop, mul(T(-(ww + .2) / 2 + (ww + .2) * (i + .5) / nd, 0, 0), S(.75, .75, 1)));
      const sd = ctx.b('painted', at(x, y0 - .02, z + .032), 'detail');
      sd.setColor(brighten(nalC, 1.06));
      for (const s of [-1, 1]) sd.geometry(C.side, mul(T(s * (ww / 2 + .06), 0, 0), S(1, wh + .14, 1)));
      if (nal.style === 'carved') {
        const ap = ctx.b('painted', at(x, y0 - .12, z + .01), 'detail');
        ap.setColor(nalC);
        ap.geometry(C.apron, S(ww + .24, .62, 1));
      }
    }
  } else {
    // Siding and plain walls: a slim J-trim around the window.
    const o = ctx.b('painted', at(x, y0, surf + .008));
    o.setColor(frameC);
    o.box(.06, wh + .12, .02, -ww / 2 - .03, wh / 2, 0); o.box(.06, wh + .12, .02, ww / 2 + .03, wh / 2, 0);
    o.box(ww + .12, .06, .02, 0, wh + .03, 0); o.box(ww + .16, .04, .08, 0, -.02, .03);
  }
  const sh = W.shutters;
  const panels = sh?.panels ?? (typed ? NALICHNIK_TYPES[typed].panels : 'raised');
  if (sh && shutters && sh.type === 'wooden' && typed) {
    typedShutters(ctx, at, x, y0, z, ww, wh, nal.roles ? { ...sh, color: nal.roles.leaf ?? sh.color, panelColor: (panels === 'inset' ? nal.roles.panelField : nal.roles.panelFrame) ?? sh.panelColor, panelFrame: nal.roles.panelFrame, panelField: nal.roles.panelField } : sh, panels, NALICHNIK_TYPES[typed].rows ?? 3, surf, wear, NALICHNIK_TYPES[typed].border, lr, NALICHNIK_TYPES[typed].leafFrame);
  } else if (sh && shutters && sh.type === 'wooden' && panels !== 'raised') {
    // Shutters of plain casings: plain boarded leaves, leaves with three outlined
    // panels (white or a second colour), or leaves with three filled inset panels.
    const shC = paintTint(sh.color), closed = sh.closed, pw = closed ? ww / 2 : ww / 2 + .02, ph = closed ? wh : wh + .06;
    const pc = paintTint(sh.panelColor ?? (panels === 'inset' ? '#e6d4b4' : '#e6e5df'));
    const zz = closed ? surf + .004 : z - .004;
    const leaf = ctx.b('painted', at(x, y0, zz));
    const dd = ctx.b('painted', at(x, y0, zz + .02), 'detail');
    leaf.setColor(shC); dd.setColor(pc);
    for (const side of [-1, 1]) {
      const cx = closed ? side * ww / 4 : side * (ww / 2 + .13 + pw / 2 + .005);
      leaf.box(pw - .01, ph, .035, cx, wh / 2, 0);
      // Closed: the joint between the leaves is dark (nothing of the white sash shows through it).
      if (closed && side > 0) { const j = ctx.b('painted', at(x, y0, zz - .006)); j.setColor(JOINT_DARK); j.box(.014, ph, .03, 0, wh / 2, 0); }
      if (panels === 'plain') {
        const seam = ctx.b('painted', at(x, y0, zz + .019), 'detail');
        seam.setColor(brighten(shC, .7));
        seam.box(.012, ph - .04, .004, cx, wh / 2, 0);
        for (const hy of [ph * .2, ph * .8]) seam.box(pw - .06, .04, .006, cx, hy, 0);
        continue;
      }
      const m = .055, pwid = pw - 2 * m, rows = [[.06, .3], [.36, .64], [.7, .94]];
      for (const [a, b] of rows) {
        const py0 = ph * a, py1 = ph * b, cy = (py0 + py1) / 2, hh = py1 - py0;
        if (panels === 'inset') dd.box(pwid, hh, .006, cx, cy, 0);
        else {
          const t = .028;
          dd.box(pwid, t, .006, cx, py0, 0); dd.box(pwid, t, .006, cx, py1, 0);
          dd.box(t, hh, .006, cx - pwid / 2, cy, 0); dd.box(t, hh, .006, cx + pwid / 2, cy, 0);
        }
      }
    }
  } else if (sh && shutters && sh.type === 'wooden') {
    const shC = paintTint(sh.color), molding = sh.closed ? brighten(shC, .72) : nal && Math.abs(nalC[0] - shC[0]) + Math.abs(nalC[2] - shC[2]) > .08 ? nalC : brighten(shC, 1.4, .02);
    const closed = sh.closed, pw = closed ? ww / 2 : ww / 2 + .03, ph = closed ? wh : wh + .06;
    const zz = closed ? surf + .004 : z - .004;
    const leaf = ctx.b('painted', at(x, y0, zz));
    leaf.setColor(shC);
    const dd = ctx.b('painted', at(x, y0, zz + .022), 'detail');
    dd.setColor(molding);
    for (const side of [-1, 1]) {
      const cx = closed ? side * ww / 4 : side * (ww / 2 + (typed ? .1 : .13) + pw / 2);
      leaf.box(pw - .01, ph, .035, cx, wh / 2, 0);
      // Two raised panels per leaf (filёнки), upper one taller, a raised field with a diamond
      // in each, and two strap hinges on the outer edge.
      for (const [py0, py1] of [[.08, wh * .4], [wh * .46, wh - .08]]) {
        const pwid = pw - .14, phh = py1 - py0, cy = (py0 + py1) / 2;
        dd.box(pwid, .025, .012, cx, py0, 0); dd.box(pwid, .025, .012, cx, py1, 0);
        dd.box(.025, phh, .012, cx - pwid / 2, cy, 0); dd.box(.025, phh, .012, cx + pwid / 2, cy, 0);
      }
      // Raised diamond fields, a shade lighter than the leaf.
      const df = ctx.b('painted', at(x, y0, zz + .02), 'detail');
      df.setColor(brighten(shC, 1.12, .01));
      for (const [py0, py1] of [[.08, wh * .4], [wh * .46, wh - .08]]) {
        const pwid = pw - .14, phh = py1 - py0;
        df.geometry(T0.diamond, mul(T(cx, (py0 + py1) / 2, 0), S(Math.min(pwid * .55, phh * .45), Math.min(phh * .55, pwid * .9), 1)));
      }
      const hg = ctx.b('darkMetal', at(x, y0, zz + .02), 'detail');
      hg.setColor([1.2, 1.2, 1.2]);
      const hx = closed ? side * (ww / 2 - .12) : side * (ww / 2 + .2);
      for (const hy of [wh * .18, wh * .82]) hg.box(.2, .035, .01, hx, hy, 0);
    }
  } else if (sh && shutters && sh.type === 'roller') {
    const rc = lin(sh.color), laced = nal?.style === 'lace';
    const box = ctx.b('painted', at(x, y0, surf + (laced ? .08 : .1)));
    box.setColor(rc);
    if (laced) {
      // Compact roller cassette box sitting cleanly above the top lacy surround, with a crisp shadow lip under it.
      box.setColor(brighten(rc, 1.08));
      box.box(ww + .26, .14, .18, 0, wh + .155, .02);
      box.setColor(rc.map(v => v * .55));
      box.box(ww + .24, .028, .17, 0, wh + .082, .015);
      box.setColor(rc);
      box.box(.035, wh, .04, -ww / 2 + .005, wh / 2, -.045); box.box(.035, wh, .04, ww / 2 - .005, wh / 2, -.045);
    } else {
      // Compact painted metal roller-shutter cassette box above the window + vertical guide channels.
      box.setColor(brighten(rc, 1.05));
      box.box(ww + .18, .22, .22, 0, wh + .14, .01);
      box.setColor(rc.map(v => v * .48));
      box.box(ww + .17, .035, .21, 0, wh + .025, .01);
      box.setColor(rc);
      box.box(.05, wh + .04, .055, -ww / 2 - .038, wh / 2, -.055); box.box(.05, wh + .04, .055, ww / 2 + .038, wh / 2, -.055);
    }
    if (sh.closed) {
      const r = ctx.b('roller', at(x, y0, surf + .042));
      r.setColor(rc);
      r.box(laced ? ww - .02 : ww + .06, wh - (laced ? .01 : 0), .02, 0, wh / 2, 0);
    }
  }
}

// Insert colour: the passport insertColor, else white on dark crowns and a deep shade of the
// crown on light ones (the white-crowned east-030 type then gets its blue filigree shadow).
function insertTint(nal) {
  if (nal.insert) return paintTint(nal.insert);
  const c = paintTint(nal.crown ?? nal.color), l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  return l < .35 ? lin('#e7e6e0') : c.map(v => v * .35);
}

// Triangles of a casing part into a builder: uv in metres across the face (front faces x, y;
// faces looking up or down x, z; side faces z, y), so the paint's brush lines run along the board.
function emitTris(b, tris, ox = 0, oy = 0) {
  for (const t of tris) {
    const ax = t[1][0] - t[0][0], ay = t[1][1] - t[0][1], az = t[1][2] - t[0][2], bx = t[2][0] - t[0][0], by = t[2][1] - t[0][1], bz = t[2][2] - t[0][2];
    const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
    const uv = nz >= nx && nz >= ny ? q => [q[0] + ox, q[1] + oy] : ny >= nx ? q => [q[0] + ox, q[2] + oy] : q => [q[2] + ox, q[1] + oy];
    b.triangle(t, t.map(uv));
  }
}

// A typed наличник (nalichniki.js) on the window at (x, y0) of a wall frame.
function typedNalichnik(ctx, at, x, y0, z, ww, wh, nal, typeName, wear, seed, room, half) {
  const tint = { frame: paintTint(nal.color), crown: paintTint(nal.crown ?? nal.color), insert: insertTint(nal) };
  const roles = nal.roles ?? {}, byRole = {};
  for (const [k, v] of Object.entries(roles)) byRole[k] = paintTint(v);
  const { parts } = nalichnikParts(typeName, ww, wh, room, half);
  const near = ctx.b('painted', at(x, y0, z + .004)), detail = ctx.b('paintedFine', at(x, y0, z + .004), 'detail');
  for (const p of parts) {
    const b = p.lod === 'detail' ? detail : near;
    b.setColor(byRole[roleOf(p)] ?? tint[p.role]);
    // Low quality (phone): outlines and fretwork without their side walls (mouldings keep theirs).
    // The paint's mark in u: wear level and the grain (across the window for wide pieces).
    const bb = partBounds(p);
    emitTris(b, partTris(ctx.low && p.kind !== 'sweep' && p.kind !== 'box' ? { ...p, sides: false } : p), casingU(wear, p.kind === 'sweep' || bb[2] - bb[0] > bb[3] - bb[1]));
  }
  if (season.summer) return;
  // First snow: a thin broken line on the cornice, the sill and the drops.
  detail.setColor(lin(SNOW_COLOR));
  for (const p of casingSnow(parts, seed)) emitTris(detail, partTris(ctx.low ? { ...p, sides: false } : p));
}

// Colour role of a casing part (passport nalichnik.roles), by its tag; the contrast lines keep
// the insert colour.
const ROLE_OF_TAG = { frieze: 'field', 'crest-board': 'field', pediment: 'field', moulding: 'moulding', 'moulding-step': 'moulding', cornice: 'moulding', wings: 'moulding', dentil: 'moulding', side: 'boards', head: 'boards', sill: 'lowerEnd', apron: 'lowerEnd', drop: 'lowerEnd', leg: 'lowerEnd' };
function roleOf(p) {
  if (p.tag === 'line') return null;
  return ROLE_OF_TAG[p.tag] ?? (p.role === 'insert' ? 'fretwork' : null);
}

// Shutters of a typed наличник. Frame (stiles and rails) and panels set 1.7 cm back with a
// moulding round each, tall, low, tall in the proportion 3:2:3 (two equal panels for rows 2);
// plain: boards with two battens. Open leaves are as high as the sash and cover the side
// boards of the casing; closed ones meet in a 4 mm joint, an iron bar across (not on raised).
// Role colours a typed leaf draws beside its leaf and panel colour: an inset leaf's stiles and
// rails (panelFrame), an outlined leaf's field inside the ring (panelField, when unlike the leaf).
export function shutterRoles(sh, panels) {
  return {
    frame: panels === 'inset' && sh.panelFrame ? sh.panelFrame : null,
    field: panels === 'outlined' && sh.panelField && sh.panelField.toLowerCase() !== sh.color.toLowerCase() ? sh.panelField : null,
  };
}
const OUTLINE_ROWS = [.36, .16, .33];
export const JOINT_DARK = [.006, .005, .004];
function typedShutters(ctx, at, x, y0, z, ww, wh, sh, panels, rows, surf, wear, border, lr = [Infinity, Infinity], leafFrame = 0) {
  const UV = casingU(wear, false), UH = casingU(wear, true);
  const shC = paintTint(sh.color), closed = !!sh.closed, pw = ww / 2 - (closed ? .002 : 0), ph = wh, fd = .035;
  const pc = paintTint(sh.panelColor ?? (panels === 'inset' ? '#e6d4b4' : '#e6e5df'));
  // Roles: an inset leaf's stiles and rails take panelFrame, an outlined leaf's field panelField.
  const roleHex = shutterRoles(sh, panels), frameC = roleHex.frame ? paintTint(roleHex.frame) : shC, fieldC = roleHex.field ? paintTint(roleHex.field) : null;
  // Raised: no line at all, the recessed panel shows by its shadow.
  const mould = panels === 'raised' ? shC : pc;
  const zz = closed ? surf + .004 : z + .004 + CASING.depth + .004;
  // leafFrame (east-027): stiles and rails that share of the leaf's width, two fields, the upper
  // one a little longer (from the bottom: lower, upper).
  const share = rows === 2 ? (leafFrame ? [1, 1.12] : [1, 1]) : [3, 2, 3], sum = share.reduce((a, v) => a + v, 0);
  const sw = leafFrame ? leafFrame * pw : .055, rh = sw, inner = ph - rh * (share.length + 1);
  for (const side of [-1, 1]) {
    // An open leaf is drawn in its own frame, hinged at the casing's edge; where the next
    // window leaves less wall than the leaf is wide it stands half open, turned out on its
    // hinge, so it never lies over the neighbour's leaf (its picture narrows with it).
    const room = lr[side < 0 ? 0 : 1], turn = closed || room >= pw + .004 ? 0 : Math.acos(Math.max(.3, (room - .004) / pw));
    const m = closed ? at(x, y0, zz) : mul(at(x + side * ww / 2, y0, zz), new THREE.Matrix4().makeRotationY(-side * turn));
    const leaf = ctx.b('painted', m), dd = ctx.b('paintedFine', m, 'detail');
    const cx = closed ? side * (ww / 4 + .001) : side * (pw / 2 + .004), x0 = cx - pw / 2;
    leaf.setColor(shC);
    if (panels === 'plain') {
      emitTris(leaf, boxTris({ x: cx, y: 0, w: pw, h: ph, d: fd * .8, z: 0 }), UV);
      dd.setColor(brighten(shC, .62));
      for (let i = 1; i < 3; i++) emitTris(dd, shapeTris([[x0 + pw * i / 3 - .004, .03], [x0 + pw * i / 3 + .004, .03], [x0 + pw * i / 3 + .004, ph - .03], [x0 + pw * i / 3 - .004, ph - .03]], fd * .8, .0015, { sides: false }), UV);
      leaf.setColor(brighten(shC, .92));
      for (const hy of [ph * .18, ph * .8]) emitTris(leaf, boxTris({ x: cx, y: hy - .035, w: pw - .05, h: .07, d: .022, z: fd * .8 }), UH);
      continue;
    }
    if (panels === 'outlined') {
      // Outlined (east-030, 012, 016, 019, west-024): a flat leaf and on it one closed painted
      // ring per panel, panels .36 / .16 / .33 of the leaf's height (east-030's picture), the
      // ring .12 of the leaf's width (broad border types) or a thin line .1 of it, the field
      // inside .45 of the width. All in shares of the leaf, so a narrower leaf keeps the picture.
      emitTris(leaf, boxTris({ x: cx, y: 0, w: pw, h: ph, d: fd, z: 0 }), UV);
      const shares = rows === 2 ? [.42, .42] : OUTLINE_ROWS, gap = (1 - shares.reduce((a, v) => a + v, 0)) / (shares.length + 1);
      const t = (border ? .12 : .1) * pw, ow = .45 * pw + 2 * t, a = cx - ow / 2, b2 = cx + ow / 2;
      const side2 = { sides: false }, d = .004;
      let py = ph * gap;
      for (const s of shares) {
        const h = ph * s;
        // A field of its own colour (roles.panelField unlike the leaf) inside the ring.
        if (fieldC) { dd.setColor(fieldC); emitTris(dd, shapeTris([[a + t, py + t], [b2 - t, py + t], [b2 - t, py + h - t], [a + t, py + h - t]], fd, d * .5, side2), UV); }
        dd.setColor(pc);
        emitTris(dd, shapeTris([[a, py], [b2, py], [b2, py + t], [a, py + t]], fd, d, side2), UH);
        emitTris(dd, shapeTris([[a, py + h - t], [b2, py + h - t], [b2, py + h], [a, py + h]], fd, d, side2), UH);
        emitTris(dd, shapeTris([[a, py + t], [a + t, py + t], [a + t, py + h - t], [a, py + h - t]], fd, d, side2), UV);
        emitTris(dd, shapeTris([[b2 - t, py + t], [b2, py + t], [b2, py + h - t], [b2 - t, py + h - t]], fd, d, side2), UV);
        py += h + ph * gap;
      }
      dd.setColor(brighten(shC, .7));
      const hx = closed ? side * (ww / 2 - .07) : side * (pw - .07);
      for (const hy of [ph * .16, ph * .84]) emitTris(dd, shapeTris([[hx - .06, hy - .011], [hx + .06, hy - .011], [hx + .06, hy + .011], [hx - .06, hy + .011]], fd, .003, { sides: false }), UH);
      continue;
    }
    // The leaf's body (it alone casts the shadow), its face is the panels' plane, 1.7 cm behind
    // the frame of stiles and rails laid on it.
    const pz = fd - .017, iw = pw - 2 * sw;
    emitTris(leaf, boxTris({ x: cx, y: 0, w: pw, h: ph, d: pz, z: 0 }), UV);
    dd.setColor(frameC);
    for (const s of [-1, 1]) emitTris(dd, boxTris({ x: cx + s * (pw / 2 - sw / 2), y: 0, w: sw, h: ph, d: .017, z: pz }), UV);
    let y = 0;
    for (let i = 0; i <= share.length; i++) {
      dd.setColor(frameC);
      emitTris(dd, boxTris({ x: cx, y, w: iw, h: rh, d: .017, z: pz }), UH);
      if (i === share.length) break;
      const h = inner * share[i] / sum, py = y + rh, a = cx - iw / 2, b2 = cx + iw / 2;
      if (panels === 'inset') {
        dd.setColor(pc);
        emitTris(dd, shapeTris([[a, py], [b2, py], [b2, py + h], [a, py + h]], pz, .001, { sides: false }), UV);
      } else {
        // A moulding round the panel.
        dd.setColor(mould);
        const t = border ? border * pw : .02, d = .007;
        emitTris(dd, shapeTris([[a, py], [b2, py], [b2, py + t], [a, py + t]], pz, d, { sides: false }), UH);
        emitTris(dd, shapeTris([[a, py + h - t], [b2, py + h - t], [b2, py + h], [a, py + h]], pz, d, { sides: false }), UH);
        emitTris(dd, shapeTris([[a, py + t], [a + t, py + t], [a + t, py + h - t], [a, py + h - t]], pz, d, { sides: false }), UV);
        emitTris(dd, shapeTris([[b2 - t, py + t], [b2, py + t], [b2, py + h - t], [b2 - t, py + h - t]], pz, d, { sides: false }), UV);
      }
      y = py + h;
    }
    // Two strap hinges on the outer edge, painted over with the leaf.
    dd.setColor(brighten(shC, .7));
    const hx = closed ? side * (ww / 2 - .07) : side * (pw - .07);
    for (const hy of [ph * .16, ph * .84]) emitTris(dd, shapeTris([[hx - .06, hy - .011], [hx + .06, hy - .011], [hx + .06, hy + .011], [hx - .06, hy + .011]], fd, .003, { sides: false }), UH);
  }
  if (closed) {
    // The joint between the closed leaves is dark: a near-black strip right behind it, so the
    // white sash no longer shows through it as a bright line.
    const j = ctx.b('painted', at(x, y0, zz));
    j.setColor(JOINT_DARK);
    emitTris(j, boxTris({ x: 0, y: 0, w: .008, h: ph, d: fd - .006, z: -.004 }), UV);
  }
  if (closed && panels !== 'plain' && panels !== 'raised') {
    // Iron bar across the closed leaves, painted over darker.
    const dd = ctx.b('paintedFine', at(x, y0, zz), 'detail');
    dd.setColor(brighten(shC, .5));
    emitTris(dd, boxTris({ x: 0, y: ph * .5 - .018, w: ww + .14, h: .036, d: .01, z: fd + .002 }), UH);
  }
}

function doorAt(ctx, frameM, x, w, h, spec, { surf, log, random }) {
  const at = (lx, ly, lz) => mul(frameM, T(lx, ly, lz));
  const dz = log ? -.02 : surf - .04;
  const d = ctx.b('logs', at(x, 0, dz));
  d.setColor(lin(spec.door));
  d.box(w, h, .05, 0, h / 2, 0, { uo: random() * 3 });
  const t = ctx.b('painted', at(x, 0, (dz + surf) / 2));
  t.setColor(lin(spec.windows.nalichnik?.color ?? spec.windows.frame));
  const depth = surf - dz + .02;
  t.box(.1, h + .1, depth, -w / 2 - .05, h / 2, 0); t.box(.1, h + .1, depth, w / 2 + .05, h / 2, 0);
  t.box(w + .2, .12, depth, 0, h + .06, 0);
}

// ------------------------------------------------------------------ roof ----

// Shared geometry for an inset dormer cutout in a steep perpendicular mansard lower slope.
function insetDormerBox(spec, rg, dm) {
  const side = dm.side === 'right' ? 1 : -1;
  const y0 = spec.wallH + PLATE_LIFT;
  const zc = ((dm.at ?? .8) - .5) * spec.d, half = (dm.widthM ?? 1.0) / 2;
  const hgt = dm.heightM ?? 1.15;
  const pitch = spec.roof.pitchDeg * Math.PI / 180, inset = 1 / Math.tan(pitch);
  const xSlope = y => side * (spec.w / 2 - (y - y0) * inset);
  const nSlope = [side * Math.sin(pitch), Math.cos(pitch), 0];
  const yb = y0 + .56, yt = Math.min((rg.kneeY ?? y0 + 2.4) - .18, yb + hgt);
  return { side, zc, half, z0: zc - half, z1: zc + half, yb, yt, xSlope, nSlope };
}

function buildRoof(ctx, spec, rg, deco, random) {
  const map = q => ridgeToHouse(spec.roof.ridge, q);
  const roofKey = `roof-${spec.roof.material}`, tint = lin(spec.roof.color);
  const t = .05, T0 = trimTemplates();
  const fasciaC = deco.trim, whiteSoffit = spec.wall.material === 'siding' && !!spec.roof.trimColor;
  const soffitC = whiteSoffit ? deco.trim.map(v => v * .94) : [.12, .1, .085];
  const insetDormers = rg.shape === 'mansard' && spec.roof.ridge === 'perpendicular'
    ? (spec.roof.dormers || []).filter(dm => dm.kind === 'inset').map(dm => insetDormerBox(spec, rg, dm))
    : [];
  const emitSlope = (pts, eave, down, o, keyOverride = null, tintOverride = null) => {
    let p = pts;
    let n = newell(p);
    if (n[1] < 0) { p = [...p].reverse(); n = scl(n, -1); }
    const uvOf = q => [dot(sub(q, o), eave), -dot(sub(q, o), down)];
    const top = p.map(q => add(q, scl(n, t)));
    const b = ctx.b(keyOverride ?? roofKey);
    b.setColor(tintOverride ?? tint);
    fan(b, top, top.map(uvOf), n);
    const centre = p.reduce((a, q) => add(a, scl(q, 1 / p.length)), [0, 0, 0]);
    for (let i = 0; i < p.length; i++) {
      const a = p[i], c = p[(i + 1) % p.length];
      const mid = scl(add(a, c), .5), outv = sub(mid, centre);
      fan(b, [a, c, top[(i + 1) % p.length], top[i]], [[0, 0], [1, 0], [1, .05], [0, .05]], outv, .8);
    }
    const so = ctx.b(whiteSoffit ? 'painted' : 'logs');
    so.setColor(soffitC);
    fan(so, p, p.map(uvOf), scl(n, -1));
    if (!season.summer && n[1] > .28) {
      // The first snow: a thin cover with an uneven edge (roofSnow.js); steep slopes (mansard)
      // a thinner crust; steep smooth metal sheds it (sheetOf, the roof-snow material). The one
      // random draw of the old slab stays.
      const st = n[1] > .55 ? snowDepth(random()) : .025;
      const key = keyOverride ?? roofKey, P = ribPeriod(key);
      const sn = p.map(q => add(q, scl(n, t + st)));
      emitRoofSnow(ctx.b('snow'), sn, n, q => { const [u, v] = uvOf(q); return [u / P, v]; }, { kinds: edgeKinds(p), slip: slipOf(key, n[1]), sheet: sheetOf(key) });
    }
  };
  const endTint = spec.roof.endColor ? lin(spec.roof.endColor) : null;
  for (const s of rg.slopes) {
    const pts = s.pts.map(map);
    const eave = map(s.eave), down = map(s.down), o = map(s.eaveA);
    const hipEnd = endTint && rg.shape === 'hip' && pts.length === 3;
    // Split a lower mansard side slope around any recessed inset dormers so their glass and cheeks are unobstructed.
    const yMin = Math.min(...pts.map(p => p[1])), yMax = Math.max(...pts.map(p => p[1]));
    const isLowerMansard = insetDormers.length && pts.length === 4 && yMin <= rg.eaveY + .05 && yMax <= rg.kneeY + .05;
    const slopeSide = isLowerMansard ? Math.sign(pts[0][0]) : 0;
    const cuts = isLowerMansard ? insetDormers.filter(d => d.side === slopeSide).sort((a, c) => a.z0 - c.z0) : [];
    if (cuts.length) {
      const zMin = Math.min(...pts.map(p => p[2])), zMax = Math.max(...pts.map(p => p[2]));
      const { xSlope } = cuts[0];
      const strip = (za, zb, ya, yb) => {
        if (zb - za < .03 || yb - ya < .03) return;
        emitSlope([[xSlope(ya), ya, za], [xSlope(ya), ya, zb], [xSlope(yb), yb, zb], [xSlope(yb), yb, za]], eave, down, o);
      };
      let zCur = zMin;
      for (const c of cuts) {
        const c0 = Math.max(zCur, c.z0), c1 = Math.min(zMax, c.z1);
        if (c1 <= c0) continue;
        strip(zCur, c0, yMin, yMax);
        strip(c0, c1, yMin, c.yb);
        strip(c0, c1, c.yt, yMax);
        zCur = c1;
      }
      strip(zCur, zMax, yMin, yMax);
    } else emitSlope(pts, eave, down, o, hipEnd ? 'roof-rusty-corrugated' : null, hipEnd ? endTint : null);
  }
  // Fascia boards along the eaves; carved valance (подзор) under them on decorated houses.
  for (const e of rg.eaves) {
    if (e.short) continue;
    const a = map(e.a), c = map(e.b), out = map(e.out), len = Math.hypot(...sub(c, a));
    let X = unit(sub(c, a));
    if (dot(cross(X, [0, 1, 0]), out) < 0) X = scl(X, -1);
    const hipKnee = rg.shape === 'mansard' && rg.kneeY && Math.abs(e.a[1] - rg.kneeY) < .05;
    const fh = hipKnee ? .11 : .19;
    const mid = add(scl(add(a, c), .5), [0, hipKnee ? -.045 : -.07, 0]);
    const f = ctx.b('painted', basis(V3(add(mid, scl(out, -.005))), V3(X), new THREE.Vector3(0, 1, 0)));
    f.setColor(hipKnee ? fasciaC.map(v => v * .9) : fasciaC);
    f.box(len, fh, .03);
    if (deco.frieze) {
      const start = add(add(mid, scl(X, -len / 2)), [0, -.07, 0]);
      const v = ctx.b('painted', basis(V3(add(start, scl(out, .01))), V3(X), new THREE.Vector3(0, 1, 0)), 'detail');
      v.setColor(fasciaC);
      v.geometry(T0.rake, S(len, .9, 1));
    }
  }
  // White gutter downspout at the front-left corner of a trimmed siding mansard (house 45, east/015 N).
  if (whiteSoffit && rg.shape === 'mansard' && spec.roof.ridge === 'perpendicular') {
    const dp = ctx.b('painted');
    dp.setColor(fasciaC);
    const px = -spec.w / 2 - .055, pz = spec.d / 2 + .03;
    dp.cylinder(.042, .042, -.05, spec.wallH - .05, px, pz, 8);
    dp.box(.26, .07, .07, px - .1, spec.wallH - .03, pz);
  }
  // Rake (verge) boards: carved причелины on decorated houses, plain boards otherwise.
  for (const r of rg.rakes) {
    const a = map(r.a), c = map(r.b), len = Math.hypot(...sub(c, a));
    const xPlane = Math.abs(Math.abs(r.a[0]) - Math.abs(r.b[0])) < 1e-3 && Math.abs(r.a[0]) > .1;
    const N = xPlane ? map([Math.sign(r.a[0]), 0, 0]) : map([0, 0, Math.sign(r.a[2] || 1)]);
    const X = unit(sub(c, a));
    let Yd = unit(cross(N, X));
    if (Yd[1] > 0) Yd = scl(Yd, -1);
    const origin = add(add(a, scl(N, .025)), scl(Yd, -.07));
    const rb = ctx.b('painted', basis(V3(origin), V3(X), V3(scl(Yd, -1))), deco.carvedRakes ? 'detail' : 'near');
    rb.setColor(deco.rake);
    if (deco.carvedRakes) {
      rb.geometry(T0.rake, S(len, 1.25, 1));
      const fb = ctx.b('painted', basis(V3(origin), V3(X), V3(scl(Yd, -1))), 'far');
      fb.setColor(deco.rake);
      fb.box(len, .2, .03, len / 2, -.1, 0);
    } else rb.box(len, .24, .035, len / 2, -.1, 0);
  }
  // Ridge and hip caps.
  for (const [a0, b0] of rg.ridges) {
    const a = map(a0), c = map(b0), len = Math.hypot(...sub(c, a));
    const cap = ctx.b(roofKey, basis(V3(add(scl(add(a, c), .5), [0, t + .03, 0])), V3(unit(sub(c, a))), new THREE.Vector3(0, 1, 0)));
    cap.setColor(tint.map(v => v * .82));
    cap.box(len + .04, .06, .32);
  }
  for (const [a0, b0] of rg.hips) {
    const a = map(a0), c = map(b0), len = Math.hypot(...sub(c, a)), X = unit(sub(c, a));
    const up = unit(sub([0, 1, 0], scl(X, X[1])));
    const cap = ctx.b(roofKey, basis(V3(add(scl(add(a, c), .5), scl(up, t + .03))), V3(X), V3(up)));
    cap.setColor(tint.map(v => v * .82));
    cap.box(len, .05, .24);
  }
}

// Gable walls: boards (vertical, horizontal or sunburst) over a dark backing, a cornice
// shelf at the gable base (arched on the "curved eave" gables of the old houses).
function buildGables(ctx, spec, rg, deco, surfOff, random) {
  const map = q => ridgeToHouse(spec.roof.ridge, q);
  const r = spec.roof, gTint = woodTint(r.gableColor), mat = r.gableFinish === 'siding' ? 'siding' : woodMat(r.gableColor);
  for (const gw of rg.gableWalls) {
    const N = gw.axis === 'x' ? map([gw.outward, 0, 0]) : map([0, 0, gw.outward]);
    const toWorld = (c, y, off) => (gw.axis === 'x' ? map([gw.at + gw.outward * off, y, c]) : map([c, y, gw.at + gw.outward * off]));
    const street = N[2] > .7;
    if (r.gableFinish === 'siding' || (spec.wall.material !== 'log' && spec.wall.material !== 'planks' && r.gableFinish !== 'planks')) {
      const b = ctx.b(mat);
      b.setColor(gTint);
      fan(b, gw.poly.map(([c, y]) => toWorld(c, y, surfOff)), gw.poly.map(([c, y]) => [c, y]), N);
    } else {
      const back = ctx.b(mat);
      back.setColor(gTint.map(v => v * .35));
      fan(back, gw.poly.map(([c, y]) => toWorld(c, y, surfOff - .004)), gw.poly.map(([c, y]) => [c, y]), N);
      const pattern = r.gableFinish === 'log' ? 'horizontal' : (street ? r.gableBoards : (r.gableBoards === 'sunburst' ? 'vertical' : r.gableBoards));
      const boards = boardPolygons(gw.poly, { pattern, board: r.gableFinish === 'log' ? .2 : .135 });
      const b = ctx.b(mat);
      for (const { poly, index, angle, disc } of boards) {
        b.setColor(disc ? brighten(gTint, 1.25) : jitter(gTint, random, .06));
        const off = surfOff + (disc ? .03 : index % 2 ? .014 : .006);
        const ca = Math.cos(angle), sa = Math.sin(angle);
        // uv: v along the board (wood grain), u across it.
        fan(b, poly.map(([c, y]) => toWorld(c, y, off)), poly.map(([c, y]) => [-c * sa + y * ca + index * .37, c * ca + y * sa]), N);
      }
      // Trim boards framing the sheathing: along both rakes inside the gable, a base board,
      // and a centre board where diagonal boards meet.
      const tr = ctx.b('painted');
      tr.setColor(deco.trim);
      const cen = gw.poly.reduce((a, q) => [a[0] + q[0] / gw.poly.length, a[1] + q[1] / gw.poly.length], [0, 0]);
      for (let i = 0; i < gw.poly.length; i++) {
        const A = gw.poly[i], Bp = gw.poly[(i + 1) % gw.poly.length];
        const dx = Bp[0] - A[0], dy = Bp[1] - A[1], L = Math.hypot(dx, dy);
        if (L < .3) continue;
        let nx = -dy / L, ny = dx / L;
        if ((cen[0] - A[0]) * nx + (cen[1] - A[1]) * ny < 0) { nx = -nx; ny = -ny; }
        const wd = Math.abs(dy) < 1e-3 ? .12 : .14, o2 = surfOff + .03;
        const q = [A, Bp, [Bp[0] + nx * wd, Bp[1] + ny * wd], [A[0] + nx * wd, A[1] + ny * wd]];
        fan(tr, q.map(([c, y]) => toWorld(c, y, o2)), q.map(([c, y]) => [c, y]), N);
      }
      if (pattern === 'chevron') {
        const top = Math.max(...gw.poly.map(q => q[1])), y0 = Math.min(...gw.poly.map(q => q[1]));
        const q = [[-.06, y0], [.06, y0], [.06, top - .1], [-.06, top - .1]];
        fan(tr, q.map(([c, y]) => toWorld(c, y, surfOff + .03)), q.map(([c, y]) => [c, y]), N);
      }
      // Towel board (полотенце) hanging under the apex of a carved street gable.
      if (street && deco.carvedRakes && rg.shape !== 'shed') {
        const top = Math.max(...gw.poly.map(q => q[1]));
        const T0 = trimTemplates();
        const tw = ctx.b('painted', basis(V3(toWorld(0, top - .06, surfOff + .045)), V3([N[2], 0, -N[0]]), new THREE.Vector3(0, 1, 0)), 'detail');
        tw.setColor(deco.rake);
        tw.geometry(T0.towel, S(1.3, 1.3, 1));
      }
    }
    // Cornice shelf at the gable base (street gable and every gable of a log house).
    // roof.bareGable: the ref shows the logs running up into the gable with no shelf (east/042 S hut).
    if (gw.axis === 'x' && (street || spec.wall.material === 'log') && rg.shape !== 'shed' && spec.wall.material !== 'siding' && !r.bareGable) {
      const hs = rg.S / 2, y0 = rg.y0, archH = street && r.gableArch ? Math.min(1.1, rg.rise * .36) : 0;
      const proj = .3, n = archH ? 18 : 1, pts = [];
      for (let i = 0; i <= n; i++) {
        const c = -hs - .15 + (2 * hs + .3) * i / n, k = Math.abs(c) / (hs * .78);
        pts.push([c, y0 + .02 + (archH && k < 1 ? archH * Math.sqrt(1 - k * k) : 0)]);
      }
      const front = ctx.b('painted'), soff = ctx.b('logs');
      front.setColor(deco.trim); soff.setColor([.13, .11, .09]);
      for (let i = 0; i < pts.length - 1; i++) {
        const [c0, y0a] = pts[i], [c1, y1a] = pts[i + 1];
        const fo = surfOff + proj;
        fan(front, [toWorld(c0, y0a - .2, fo), toWorld(c1, y1a - .2, fo), toWorld(c1, y1a, fo), toWorld(c0, y0a, fo)], [[c0, 0], [c1, 0], [c1, .2], [c0, .2]], N);
        fan(soff, [toWorld(c0, y0a - .2, surfOff), toWorld(c1, y1a - .2, surfOff), toWorld(c1, y1a - .2, fo), toWorld(c0, y0a - .2, fo)], [[c0, 0], [c1, 0], [c1, .3], [c0, .3]], [0, -1, 0]);
        fan(front, [toWorld(c0, y0a, surfOff), toWorld(c0, y0a, fo), toWorld(c1, y1a, fo), toWorld(c1, y1a, surfOff)], [[c0, 0], [c0, .3], [c1, .3], [c1, 0]], [0, 1, 0]);
      }
      if (deco.frieze || archH) {
        // Scalloped valance hanging under the cornice.
        const T0 = trimTemplates();
        for (let i = 0; i < pts.length - 1; i++) {
          const a = toWorld(pts[i][0], pts[i][1] - .2, surfOff + proj + .01), c = toWorld(pts[i + 1][0], pts[i + 1][1] - .2, surfOff + proj + .01);
          const len = Math.hypot(...sub(c, a));
          const X = unit(sub(c, a));
          let up = unit(cross(N, X));
          if (up[1] < 0) up = scl(up, -1);
          const v = ctx.b('painted', basis(V3(a), V3(X), V3(up)), 'detail');
          v.setColor(deco.trim);
          v.geometry(T0.rake, S(len, .8, 1));
        }
      }
    }
  }
}

// Roof windows / dormers on a side slope: flush skylight (east/015 N house 45 west slope),
// recessed inset dormer with white cheeks (east/013 N house 45 east slope), or small gable dormer.
function dormer(ctx, spec, rg, dm, deco, random) {
  const side = dm.side === 'right' ? 1 : -1, ridgeAlongZ = spec.roof.ridge === 'perpendicular';
  if (!ridgeAlongZ) return;
  const { w, d } = spec, y0 = spec.wallH + PLATE_LIFT;
  const zc = ((dm.at ?? .8) - .5) * d, half = (dm.widthM ?? (dm.kind === 'skylight' ? .68 : dm.kind === 'inset' ? 1.0 : .9)) / 2;
  const hgt = dm.heightM ?? (dm.kind === 'skylight' ? 1.15 : dm.kind === 'inset' ? 1.15 : 1.25);
  const pitch = spec.roof.pitchDeg * Math.PI / 180, inset = 1 / Math.tan(pitch);
  const xSlope = y => side * (w / 2 - (y - y0) * inset);
  const nSlope = [side * Math.sin(pitch), Math.cos(pitch), 0];
  if (dm.kind === 'skylight') {
    const yb = y0 + .5, yt = Math.min((rg.kneeY ?? y0 + 2.4) - .18, yb + hgt);
    const off = .072, pt = (y, dz, o = off) => [xSlope(y) + nSlope[0] * o, y + nSlope[1] * o, zc + dz];
    const trim = ctx.b('painted');
    trim.setColor(deco.trim.map(v => v * .72));
    const frame = [pt(yb, -half), pt(yb, half), pt(yt, half), pt(yt, -half)];
    fan(trim, frame, [[0, 0], [1, 0], [1, 1], [0, 1]], nSlope);
    // Slim sash lip + dark roof glazing.
    const inner = .055, gPts = [pt(yb + inner, -half + inner, off + .01), pt(yb + inner, half - inner, off + .01), pt(yt - inner, half - inner, off + .01), pt(yt - inner, -half + inner, off + .01)];
    const gl = ctx.b('kitGlass');
    gl.setColor([0, random(), 0]);
    fan(gl, gPts, [[0, 0], [1, 0], [1, 1], [0, 1]], nSlope);
    return;
  }
  if (dm.kind === 'inset') {
    // True recessed dormer in a steep mansard cutout (east/013 N house 45): vertical window set
    // back inside the cutout, crisp white triangular cheeks, sloped white sill and slim flashing.
    const box = insetDormerBox(spec, rg, dm);
    const { z0, z1, yb, yt } = box, t = .05;
    const xBack = xSlope(yt) - side * .12, xFront = xSlope(yb) + nSlope[0] * t, xTopOut = xSlope(yt) + nSlope[0] * t;
    const trim = ctx.b('painted');
    trim.setColor(deco.trim);
    // Bottom sill, top soffit and side cheeks enclosing the recessed cutout cleanly.
    fan(trim, [[xBack, yb, z0], [xBack, yb, z1], [xFront + side * .02, yb, z1], [xFront + side * .02, yb, z0]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]);
    fan(trim, [[xBack, yt, z0], [xBack, yt, z1], [xTopOut, yt, z1], [xTopOut, yt, z0]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, -1, 0], .85);
    for (const sz of [-1, 1]) {
      const zFace = sz > 0 ? z1 : z0;
      const cheek = [[xBack, yb, zFace], [xFront, yb, zFace], [xTopOut, yt, zFace], [xBack, yt, zFace]];
      fan(trim, cheek, [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 0, -sz]);
      fan(trim, cheek, [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 0, sz], .85);
    }
    // Slim white outer flashing rim on the slope plane around the cutout.
    const off = t + .014, pt = (y, dz) => [xSlope(y) + nSlope[0] * off, y + nSlope[1] * off, zc + dz];
    const fw = .038;
    fan(trim, [pt(yt, -half - fw), pt(yt, half + fw), pt(yt + fw, half + fw), pt(yt + fw, -half - fw)], [[0, 0], [1, 0], [1, 1], [0, 1]], nSlope);
    fan(trim, [pt(yb - fw, -half - fw), pt(yb - fw, half + fw), pt(yb, half + fw), pt(yb, -half - fw)], [[0, 0], [1, 0], [1, 1], [0, 1]], nSlope);
    for (const sz of [-1, 1]) {
      const a = sz > 0 ? half : -half - fw, b = sz > 0 ? half + fw : -half;
      fan(trim, [pt(yb, a), pt(yb, b), pt(yt, b), pt(yt, a)], [[0, 0], [1, 0], [1, 1], [0, 1]], nSlope);
    }
    // Vertical PVC window frame + center mullion + recessed dark glass at xBack.
    const mw = .065;
    fan(trim, [[xBack, yb, z0], [xBack, yb, z1], [xBack, yt, z1], [xBack, yt, z0]], [[0, 0], [1, 0], [1, 1], [0, 1]], [side, 0, 0]);
    const gl = ctx.b('kitGlass');
    gl.setColor([0, random(), 0]);
    const gx = xBack + side * .014;
    fan(gl, [[gx, yb + mw, z0 + mw], [gx, yb + mw, z1 - mw], [gx, yt - mw, z1 - mw], [gx, yt - mw, z0 + mw]], [[0, 0], [1, 0], [1, 1], [0, 1]], [side, 0, 0]);
    const mm = ctx.b('painted');
    mm.setColor(deco.trim);
    const mx = gx + side * .008;
    fan(mm, [[mx, yb + mw, zc - .02], [mx, yb + mw, zc + .02], [mx, yt - mw, zc + .02], [mx, yt - mw, zc - .02]], [[0, 0], [1, 0], [1, 1], [0, 1]], [side, 0, 0]);
    return;
  }
  const xFace = side * (w / 2 - .02), yb = y0 + .3, yt = yb + hgt;
  const xIn = side * (w / 2 - (yt - y0) * inset - .25);
  const wall = ctx.b(spec.roof.gableFinish === 'siding' ? 'siding' : 'painted');
  wall.setColor(lin(spec.roof.gableColor));
  const out = [side, 0, 0];
  fan(wall, [[xFace, yb, zc - half], [xFace, yb, zc + half], [xFace, yt, zc + half], [xFace, yt, zc - half]], [[0, yb], [1, yb], [1, yt], [0, yt]], out);
  for (const sz of [-1, 1]) fan(wall, [[xFace, yb, zc + sz * half], [xFace, yt, zc + sz * half], [xIn, yt, zc + sz * half]], [[0, yb], [0, yt], [1, yt]], [0, 0, sz]);
  const cap = ctx.b(`roof-${spec.roof.material}`);
  cap.setColor(lin(spec.roof.color));
  const ya = yt + .32;
  for (const sz of [-1, 1]) {
    const a = [xFace + side * .12, yt - .05, zc + sz * (half + .12)], b = [xIn, yt - .05, zc + sz * (half + .12)], c = [xIn, ya, zc], e = [xFace + side * .12, ya, zc];
    fan(cap, [a, b, c, e], [[0, 0], [1, 0], [1, .6], [0, .6]], [0, 1, sz]);
  }
  const frameM = mul(T(xFace, 0, zc), RY(side > 0 ? Math.PI / 2 : -Math.PI / 2));
  kitWindow(ctx, frameM, 0, yb + .22, half * 1.2, hgt - .42, { ...spec, windows: { ...spec.windows, shutters: null, nalichnik: null } }, { surf: .01, log: false, lit: 0, random, cut: false });
}

// Height of the roof surface above the floor at house-local (x, z) for gable-type roofs
// (ridge frame: distance across the ridge), clamped to the eave.
function roofYAt(spec, rg, x, z) {
  const across = spec.roof.ridge === 'perpendicular' ? x : z;
  const t = Math.tan(spec.roof.pitchDeg * Math.PI / 180);
  return Math.max(rg.eaveY ?? rg.y0, rg.ridgeY - Math.abs(across) * t) + .05;
}

// Thin metal flue (печная труба из нержавейки): a pipe out of the slope a metre or so above
// the ridge line, a pipe collar, a conical rain hat on three legs, and on tall pipes a guy wire
// down to the roof.
function metalFlue(ctx, spec, rg, at, random) {
  const { x, z } = at, ys = roofYAt(spec, rg, x, z), top = Math.max(ys + .9, rg.ridgeY + .45) + random() * .35;
  chimneyMelt(ctx, spec, rg, x, z, .3);
  const r = .065 + random() * .02, baseDrop = spec.chimneyColor ? .35 : .1, len = top - ys + baseDrop;
  const painted = !!spec.chimneyColor, mat = painted ? 'paintedMetal' : 'darkMetal';
  const steel = random() < .7, tone = painted ? lin(spec.chimneyColor) : steel ? [1.9, 1.9, 1.95] : [.55, .55, .55];
  const p = ctx.b(mat, mul(T(x, ys - baseDrop, z), new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
  p.setColor(tone);
  p.log(0, len, 0, 0, r, r, { segments: 8, caps: [false, true] });
  const c = ctx.b(mat, mul(T(x, ys - .02, z), new THREE.Matrix4().makeRotationZ(Math.PI / 2)), 'detail');
  c.setColor(tone.map(v => v * .8));
  c.log(0, .12, 0, 0, r * 2.2, r * 2.2, { segments: 8, caps: [false, true] });
  // Rain hat: a flat cone of 8 facets.
  const hat = ctx.b(mat, T(x, top + .14, z));
  hat.setColor(tone.map(v => v * 1.05));
  const R = r * 2.6, hh = .1;
  for (let i = 0; i < 8; i++) {
    const a0 = i / 8 * Math.PI * 2, a1 = (i + 1) / 8 * Math.PI * 2;
    const A = [Math.cos(a0) * R, 0, Math.sin(a0) * R], Bv = [Math.cos(a1) * R, 0, Math.sin(a1) * R];
    hat.triangle([[0, hh, 0], Bv, A], [[.5, 1], [1, 0], [0, 0]]);
    hat.triangle([[0, -.005, 0], A, Bv], [[.5, 1], [0, 0], [1, 0]], .6);
  }
  const legs = ctx.b(mat, T(x, top, z), 'detail');
  legs.setColor(tone);
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; legs.box(.015, .16, .015, Math.cos(a) * r, .07, Math.sin(a) * r); }
  if (top - ys > 1.2) {
    // Guy wire from two thirds up the pipe down the slope toward the ridge.
    const gy = ys + (top - ys) * .66, dir = spec.roof.ridge === 'perpendicular' ? [0, 0, -1] : [-1, 0, 0];
    const fx = x + dir[0] * 1.3, fz = z + dir[2] * 1.3, fy = roofYAt(spec, rg, fx, fz);
    const dx = fx - x, dy = fy - gy, dz = fz - z, L = Math.hypot(dx, dy, dz);
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), new THREE.Vector3(dx, dy, dz), new THREE.Vector3(0, 1, 0));
    const w = ctx.b('darkMetal', mul(T(x + dx / 2, gy + dy / 2, z + dz / 2), m), 'detail');
    w.setColor([.7, .7, .7]);
    w.box(.008, .008, L);
  }
  return new THREE.Vector3(x, top + .3, z).applyMatrix4(ctx.M).toArray();
}

function chimney(ctx, spec, rg, random) {
  const spots = chimneyPositions(spec, rg.L, random);
  if (spec.chimneyType === 'metal-pipe') return spots.map(at => metalFlue(ctx, spec, rg, at, random))[0];
  return spots.map(at => brickChimney(ctx, spec, rg, at, random))[0];
}

// Bare roof round a chimney or flue in winter (the warm stack melts the first snow): an uneven
// ring of the roof's own sheet just over the snow cover. Gable roofs only (roofYAt is their plane).
function chimneyMelt(ctx, spec, rg, x, z, r0) {
  if (season.summer || rg.shape !== 'gable') return;
  const key = `roof-${spec.roof.material}`, lift = .09;
  const b = ctx.b(key);
  b.setColor(lin(spec.roof.color));
  const ring = meltRing(x, z, r0).map(([px, pz]) => [px, roofYAt(spec, rg, px, pz) + lift, pz]);
  const c = [x, roofYAt(spec, rg, x, z) + lift, z], uv = q => [q[0], q[2]];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], d = ring[(i + 1) % ring.length];
    b.triangle([c, d, a], [uv(c), uv(d), uv(a)]);
  }
}

function brickChimney(ctx, spec, rg, at, random) {
  const x = at.x, z = at.z, y0 = spec.wallH - .3, top = rg.ridgeY + (spec.chimneyColor ? .55 : .6 + random() * .2);
  chimneyMelt(ctx, spec, rg, x, z, .5);
  if (spec.chimneyColor) {
    // Metal-clad painted chimney matching the roof (east/015 N house 45).
    const c = lin(spec.chimneyColor), b = ctx.b('paintedMetal');
    b.setColor(c);
    b.box(.48, top - y0, .48, x, (top + y0) / 2, z);
    b.setColor(c.map(v => v * .5));
    b.box(.58, .08, .58, x, top + .02, z);
    return new THREE.Vector3(x, top + .25, z).applyMatrix4(ctx.M).toArray();
  }
  const b = ctx.b('brick');
  b.setColor(jitter(lin('#8f4f3c'), random, .08));
  b.box(.52, top - y0, .52, x, (top + y0) / 2, z, { uo: random() * 2, vo: random() * 2 });
  b.box(.62, .09, .62, x, top - .1, z, { faces: ['px', 'nx', 'pz', 'nz', 'ny', 'py'] });
  const cap = ctx.b('darkMetal', null, 'detail');
  cap.setColor([1.6, 1.6, 1.6]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cap.box(.03, .22, .03, x + sx * .22, top + .11, z + sz * .22);
  const hood = ctx.b('darkMetal');
  hood.setColor([1.8, 1.8, 1.8]);
  hood.box(.68, .03, .68, x, top + .24, z);
  return new THREE.Vector3(x, top + .35, z).applyMatrix4(ctx.M).toArray();
}

// Lower annex: a glazed veranda (small panes) or a closed plank annex, shed roof against the house.
function annex(ctx, spec, a, deco, random, gsMin) {
  const { x0, x1, z0, z1, glazed, outward } = a;
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, H = a.heightM ?? 2.3;
  const colHex = a.color ?? spec.roof.gableColor;
  const wallC = a.horizontal ? woodTint(colHex) : lin(colHex), mat = woodMat(colHex);
  const rawWood = !glazed && isRawWood(colHex);
  const pl = ctx.b(rawWood ? 'logs' : 'concrete');
  pl.setColor(rawWood ? [.2, .17, .14] : [1, 1, 1]);
  const plPad = a.horizontal && !glazed ? -.02 : .06;
  pl.box(w + plPad, .02 - gsMin + .3, d + plPad, cx, (gsMin - .3 + .02) / 2, cz, { faces: ['px', 'nx', 'pz', 'nz', 'py'] });
  const body = ctx.b(mat);
  body.setColor(a.horizontal ? wallC.map(v => v * .45) : wallC);
  const lower = glazed ? .9 : H;
  body.box(w, lower, d, cx, lower / 2, cz, { faces: ['px', 'nx', 'pz', 'nz'] });
  const yHigh = Math.min(spec.wallH - .05, H + .65), yLow = H + .02, ov = .3;
  const ox = outward[0], oz = outward[1];
  if (a.horizontal && !glazed) {
    // Horizontal clapboards matching the main house (west/032 N n-0781 brown plank annex),
    // including the triangular front/back spandrels up to the sloping shed roof.
    const bh = .15, b = ctx.b(mat);
    const yStart = Math.min(0, Math.floor((gsMin - .35) / bh) * bh);
    const xInner = ox > 0 ? x0 : x1, xOuter = ox > 0 ? x1 : x0;
    const roofY = px => {
      const t = Math.max(0, Math.min(1, (px - xInner) / ((xOuter - xInner) || 1)));
      return yHigh + (yLow - yHigh) * t;
    };
    for (const sz of [-1, 1]) {
      const zf = cz + sz * (d / 2), nZ = [0, 0, sz];
      for (let y = yStart; y < yHigh - .01; y += bh) {
        const y1 = Math.min(yHigh, y + bh);
        let xa = x0, xb = x1;
        if (y1 > yLow) {
          const frac = Math.max(0, Math.min(1, (yHigh - y) / ((yHigh - yLow) || .01)));
          const xCut = xInner + (xOuter - xInner) * frac;
          if (ox > 0) xb = Math.min(xb, xCut); else xa = Math.max(xa, xCut);
          if (xb - xa < .06) continue;
        }
        const y1a = Math.min(y1, roofY(xa)), y1b = Math.min(y1, roofY(xb));
        b.setColor(jitter(wallC, random, .05));
        const uo = random() * 4;
        const pts = sz > 0
          ? [[xa, y, zf + .024], [xb, y, zf + .024], [xb, y1b, zf + .005], [xa, y1a, zf + .005]]
          : [[xb, y, zf - .024], [xa, y, zf - .024], [xa, y1a, zf - .005], [xb, y1b, zf - .005]];
        const uvs = [[y * .5 + uo, xa], [y * .5 + uo, xb], [y1 * .5 + uo, xb], [y1 * .5 + uo, xa]];
        gquad(b, pts, uvs, [.72, .72, 1.04, 1.04]);
      }
      void nZ;
    }
    const xf = ox > 0 ? x1 : x0;
    for (let y = yStart; y < H - .01; y += bh) {
      const y1 = Math.min(H, y + bh), uo = random() * 4;
      b.setColor(jitter(wallC, random, .05));
      const pts = ox > 0
        ? [[xf + .024, y, z1], [xf + .024, y, z0], [xf + .005, y1, z0], [xf + .005, y1, z1]]
        : [[xf - .024, y, z0], [xf - .024, y, z1], [xf - .005, y1, z1], [xf - .005, y1, z0]];
      gquad(b, pts, [[y * .5 + uo, z0], [y * .5 + uo, z1], [y1 * .5 + uo, z1], [y1 * .5 + uo, z0]], [.72, .72, 1.04, 1.04]);
    }
  } else if (!glazed && ox) {
    // Close the front/back triangular spandrels under the sloping roof.
    const sp = ctx.b(mat);
    sp.setColor(wallC);
    const xInner = ox > 0 ? x0 : x1, xOuter = ox > 0 ? x1 : x0;
    for (const sz of [-1, 1]) {
      const zf = cz + sz * (d / 2 + .004);
      fan(sp, [[xInner, H, zf], [xOuter, H, zf], [xInner, yHigh, zf]], [[0, 0], [w, 0], [0, yHigh - H]], [0, 0, sz]);
    }
  }
  if (glazed) {
    body.box(w, .3, d, cx, H - .15, cz, { faces: ['px', 'nx', 'pz', 'nz'] });
    const gl = ctx.b('kitGlass');
    const faces = [[[cx, cz + d / 2], [1, 0], [0, 1], w], [[cx, cz - d / 2], [-1, 0], [0, -1], w], [[cx + w / 2, cz], [0, -1], [1, 0], d], [[cx - w / 2, cz], [0, 1], [-1, 0], d]];
    for (const [[fx, fz], [ux, uz], [nx, nz], L] of faces) {
      if (nx === -outward[0] && nz === -outward[1]) continue; // the face against the house
      // Glazed gallery (застеклённая веранда): a run of sashes, each split into small panes by
      // thin glazing bars (three rows, the top row shorter), posts between the sashes.
      const n = Math.max(2, Math.round(L / .62));
      gl.setColor([0, random(), 0]);
      const p = (s, y, o = 0) => [fx + ux * s + nx * o, y, fz + uz * s + nz * o];
      gl.quad([p(-L / 2, .92, -.03), p(L / 2, .92, -.03), p(L / 2, H - .3, -.03), p(-L / 2, H - .3, -.03)], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      const bars = ctx.b('painted', mul(T(fx, 0, fz), RY(Math.atan2(nx, nz))));
      const glazeC = spec.annex?.glazingColor ? lin(spec.annex.glazingColor) : deco.glazing;
      bars.setColor(glazeC);
      const gh = H - 1.22;
      for (let i = 0; i <= n; i++) bars.box(i % n ? .06 : .09, gh, .06, -L / 2 + L * i / n, .92 + gh / 2, 0);
      const fine = ctx.b('painted', mul(T(fx, 0, fz), RY(Math.atan2(nx, nz))), 'detail');
      fine.setColor(glazeC);
      for (let i = 0; i < n; i++) fine.box(.025, gh, .03, -L / 2 + L * (i + .5) / n, .92 + gh / 2, 0);
      for (const f of [.42, .74]) bars.box(L, .035, .04, 0, .92 + gh * f, 0);
      bars.box(L, .06, .08, 0, .92, .01);
      bars.box(L, .06, .06, 0, H - .3, .01);
    }
  }
  // Shed roof falling away from the house.
  const corners = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const px = cx + sx * (w / 2 + ov), pz = cz + sz * (d / 2 + ov);
    const along = ((px - cx) * ox + (pz - cz) * oz) / ((ox ? w : d) / 2 + ov);
    corners.push([px, yHigh + (yLow - yHigh) * (along + 1) / 2 - (along > 0 ? .05 : 0), pz]);
  }
  const key = `roof-${spec.roof.material}`, tint = lin(a.roofColor ?? spec.roof.color);
  const rb = ctx.b(key);
  rb.setColor(tint);
  const eave = ox ? [0, 0, 1] : [1, 0, 0];
  const top = corners.map(q => add(q, [0, .055, 0]));
  fan(rb, top, top.map(q => [dot(q, eave), q[1] * 1.4 + (q[0] * ox + q[2] * oz) * -1]), [0, 1, 0]);
  // Visible edge thickness along the roof perimeter (shows clearly when roofColor contrasts, e.g. blue roof on west/032).
  const rCen = corners.reduce((acc, q) => add(acc, scl(q, 1 / corners.length)), [0, 0, 0]);
  for (let i = 0; i < corners.length; i++) {
    const j = (i + 1) % corners.length, mid = scl(add(corners[i], corners[j]), .5);
    fan(rb, [corners[i], corners[j], top[j], top[i]], [[0, 0], [1, 0], [1, .06], [0, .06]], sub(mid, rCen), .9);
  }
  const so = ctx.b('logs');
  so.setColor([.12, .1, .085]);
  fan(so, corners, corners.map(q => [q[0], q[2]]), [0, -1, 0]);
  return { H };
}

// Satellite dish on a short arm off the street wall near one corner, under the eaves, turned
// up and toward the side (west/009 N n-1361: red dish at the green corner of the shop).
function satelliteDish(ctx, spec, dish) {
  const side = dish.side === 'left' ? -1 : 1, x = side * (spec.w / 2 - .45), y = spec.wallH - .55, z = spec.d / 2;
  const arm = ctx.b('darkMetal', T(x, y - .12, z + .16));
  arm.setColor([1.4, 1.4, 1.4]);
  arm.box(.04, .04, .32);
  const m = mul(T(x, y, z + .34), new THREE.Matrix4().makeRotationY(side * .35).multiply(new THREE.Matrix4().makeRotationX(-.25)));
  const b = ctx.b('painted', m);
  b.setColor(lin(dish.color));
  const R = .32, dep = .07, n = 16;
  for (let i = 0; i < n; i++) {
    const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
    const A = [Math.cos(a0) * R, Math.sin(a0) * R, 0], Bv = [Math.cos(a1) * R, Math.sin(a1) * R, 0], C = [0, 0, -dep];
    b.triangle([C, A, Bv], [[.5, .5], [0, 0], [1, 0]]);
    b.triangle([C, Bv, A], [[.5, .5], [1, 0], [0, 0]], .7);
  }
}

// ----------------------------------------------------------------- house ----

export function buildKitHouse(B, ground, plot, { quality = 'high' } = {}) {
  const p = plot.passport, spec = resolveHouse(p);
  const random = randomGenerator(hashString(p.id) ^ 0x51ed);
  const { frame } = plot, angle = frame.angle;
  const { w, d } = spec;
  const pre = context(B, frame.x, frame.z, 0, angle);
  const gs = groundStats(pre, ground, w, d);
  const base = gs.max + spec.basement;
  const ctx = context(B, frame.x, frame.z, base, angle);
  ctx.low = quality === 'low';
  const gsMin = gs.min - base;
  spec.door = pick(random, ['#5d4532', '#6b4b33', '#4f5d4a', '#7a5a3c']);
  const frames = wallFrames(w, d);
  const log = spec.wall.material === 'log';
  const nal = spec.windows.nalichnik;
  // Roof trim (fascia, cornice, carved valance, rakes): the passport trim colour, else the
  // gable boards a shade lighter (plain houses) or the наличник colour (frieze houses).
  const gableTrim = brighten(lin(spec.roof.gableColor), 1.15);
  const trim = spec.roof.trimColor ? lin(spec.roof.trimColor) : spec.roof.frieze && nal ? lin(nal.color) : gableTrim;
  const deco = {
    trim, glazing: nal ? lin(nal.color) : lin(spec.windows.frame),
    rake: spec.roof.trimColor || spec.roof.frieze ? trim : brighten(lin(spec.roof.gableColor), .82),
    carvedRakes: !!spec.roof.frieze,
    frieze: spec.roof.frieze,
  };
  const crown = hashString(p.id) % 4;

  // Openings. Street windows: lower row (plus an upper one in the street gable for 1.5 floors).
  const W = spec.windows, ww = W.width, wh = W.height, sill = W.sill;
  const openings = { front: [], back: [], left: [], right: [] }, wins = [];
  const upperStreet = spec.floors >= 1.5 && spec.floors < 2 && spec.roof.ridge === 'perpendicular' ? 1 : 0;
  // A hut under 4 m may show no street window at all (east/046 S s-1669; spec.js keeps 2+ on bigger fronts).
  const lowerStreet = W.street === 0 ? 0 : Math.max(1, W.street - upperStreet - (spec.floors >= 2 ? Math.floor(W.street / 2) : 0));
  const addWin = (name, xs, y0, hh = wh, wdt = ww, kind = 'window') => xs.forEach(x => {
    openings[name].push({ x0: x - wdt / 2 - .05, x1: x + wdt / 2 + .05, y0: y0 - .05, y1: y0 + hh + .05 });
    wins.push({ name, x, y0, hh, wdt, kind });
  });
  const canopies = spec.canopies || [];
  const canopyAvoid = side => canopies.filter(c => c.side === side).map(c => [c.atM - (c.widthM ?? 3) / 2 - .5, c.atM + (c.widthM ?? 3) / 2 + .5]);
  // windows.streetSpanM: the ref shows the street windows in one part of the front only.
  const span = W.streetSpan;
  addWin('front', span ? windowSlots(span[1] - span[0], lowerStreet, ww, { margin: 0 }).map(x => x + (span[0] + span[1]) / 2) : windowSlots(w, lowerStreet, ww, { avoid: canopyAvoid('front') }), sill);
  if (spec.floors >= 2) addWin('front', windowSlots(w, Math.floor(W.street / 2), ww), sill + 2.75);
  const yardSide = plot.yardSide ?? 1;
  const doorWall = spec.porch?.side === 'front' ? 'front' : (spec.porch?.side === 'left' ? 'left' : spec.porch?.side === 'right' ? 'right' : (yardSide > 0 ? 'right' : 'left'));
  // Wall-local x of the door: near the back on a side wall.
  const doorX = doorWall === 'front' ? (yardSide * (w / 2 - .9)) : doorWall === 'right' ? d / 2 - 1.1 : -d / 2 + 1.1;
  const veranda = spec.veranda || spec.annex;
  for (const name of ['left', 'right']) {
    const avoid = [...(name === doorWall && !canopies.length ? [[doorX - .7, doorX + .7]] : []), ...canopyAvoid(name)];
    addWin(name, windowSlots(d, W.side, ww, { avoid }), sill);
    if (spec.floors >= 2) addWin(name, windowSlots(d, W.side, ww), sill + 2.75);
  }
  if (w > 7) addWin('back', windowSlots(w, 1, ww), sill);
  const annexSide = spec.annex?.side === 'right' ? 'right' : spec.annex?.side === 'left' ? 'left' : (yardSide > 0 ? 'right' : 'left');
  const hasDoor = !canopies.length && !(veranda && doorWall === annexSide);
  if (hasDoor) openings[doorWall].push({ x0: doorX - .5, x1: doorX + .5, y0: -.1, y1: 2.0 });

  // Plinth (цоколь) from below the lowest ground point to the floor.
  const pl = ctx.b('concrete');
  pl.setColor(spec.plinthColor ? lin(spec.plinthColor).map(v => v / .58) : [1, 1, 1]);
  const pw = log ? w + .1 : w + .08, pd = log ? d + .1 : d + .08;
  pl.box(pw, .04 - gsMin + .3, pd, 0, (gsMin - .3 + .04) / 2, 0, { faces: ['px', 'nx', 'pz', 'nz', 'py'] });

  const m = spec.wall.material;
  const wallInfo = m === 'log' ? logWalls(ctx, spec, openings, random)
    : m === 'planks' ? boardWalls(ctx, spec, openings, random, spec.wallH)
      : boxWalls(ctx, spec, spec.wallH, m === 'siding' ? 'siding' : m === 'brick' ? 'brick' : 'concrete');
  spec.wallH = wallInfo.H;
  const surf = wallInfo.surf;

  for (const win of wins) {
    const lit = random() < .6 ? .5 + random() * .5 : 0;
    kitWindow(ctx, frames[win.name].m, win.x, win.y0, win.wdt, win.hh, spec, { surf, log, lit, random, crown, shutters: win.name !== 'back', cut: m === 'log' || m === 'planks', panes: W.panes, room: spec.wallH - win.y0, leafRoom: leafRoom(win, wins) });
  }
  if (hasDoor) doorAt(ctx, frames[doorWall].m, doorX, .9, 1.95, spec, { surf, log, random });

  // Roof, gables, upper window in the street gable, chimney.
  const rg = roofGeometry(spec);
  buildRoof(ctx, spec, rg, deco, random);
  buildGables(ctx, spec, rg, deco, log ? surf * .9 : surf, random);
  if (upperStreet) {
    const up = W.upper;
    const uh = up?.heightM ?? 1.05, uw = up?.widthM ?? Math.min(1.25, w * .2), ux = up?.xM ?? 0;
    const y0 = up?.topGapM !== undefined && rg.kneeY ? rg.kneeY - PLATE_LIFT - up.topGapM - uh : spec.wallH + .65;
    kitWindow(ctx, mul(frames.front.m, T(0, 0, 0)), ux, y0, uw, uh, { ...spec, windows: { ...W, shutters: null } }, { surf, log: false, lit: random() < .3 ? .6 : 0, random, crown, cut: false, panes: up?.panes ?? 0, blind: true });
  }
  const chimneyTop = spec.chimney ? chimney(ctx, spec, rg, random) : null;
  for (const dm of spec.roof.dormers || []) dormer(ctx, spec, rg, dm, deco, random);

  // Veranda / annex on the yard side.
  const extraRects = [];
  const af = annexFootprint(spec, yardSide);
  if (af) {
    const { x0, x1, z0, z1, glazed, side } = af;
    annex(ctx, spec, { x0, x1, z0, z1, glazed, outward: [side, 0], color: spec.annex?.color, roofColor: spec.annex?.roofColor, heightM: spec.annex?.heightM, horizontal: spec.annex?.horizontal }, deco, random, gsMin);
    const [ax, az] = frame.world((x0 + x1) / 2, (z0 + z1) / 2);
    extraRects.push({ x: ax, z: az, w: af.w, d: af.d, angle, kind: 'annex', id: `${p.id}-annex` });
  }
  if (spec.porch) porch(ctx, ground, spec, frames[doorWall].m, doorWall, doorX, surf, deco, random);
  for (const [ci, c] of canopies.entries()) {
    canopyEntrance(ctx, ground, spec, frames[c.side].m, c, surf, random);
    const cw = c.widthM ?? 3, cd = c.depthM ?? 1.85;
    const lx = c.side === 'left' ? -w / 2 - cd / 2 : c.side === 'right' ? w / 2 + cd / 2 : c.atM;
    const lz = c.side === 'left' ? c.atM : c.side === 'right' ? -c.atM : d / 2 + cd / 2;
    const [cx, cz] = frame.world(lx, lz);
    extraRects.push({ x: cx, z: cz, w: c.side === 'front' ? cw : cd, d: c.side === 'front' ? cd : cw, angle, kind: 'porch', id: `${p.id}-canopy${ci}` });
  }
  if (spec.dish) satelliteDish(ctx, spec, spec.dish);
  const top = new THREE.Vector3(0, rg.ridgeY + .9, 0).applyMatrix4(ctx.M);
  return { base, height: rg.ridgeY, chimneyTop, smoke: !!chimneyTop && random() < .75, extraRects, top: top.toArray(), spec };
}

function pick(random, list) { return list[Math.floor(random() * list.length) % list.length]; }

// Porch (крыльцо): a plank deck at floor level on a boarded skirt, solid steps down to the
// ground in front, a balustrade (flat balusters, handrail) on the deck sides and down the
// stairs, and on roofed porches a small gable canopy on two turned posts with a boarded pediment.
function porch(ctx, ground, spec, frameM, wallName, doorX, surf, deco, random) {
  const at = (lx, ly, lz) => mul(frameM, T(lx, ly, lz));
  const Wd = 1.7, D = 1.35, tread = .28;
  const foot = new THREE.Vector3(doorX, 0, surf + D + .6).applyMatrix4(mul(ctx.M, frameM));
  const rise = Math.min(1.4, Math.max(.2, foot.y - ground(foot.x, foot.z)));
  const n = Math.max(2, Math.round(rise / .18));
  const wood = ctx.b('logs', at(doorX, 0, surf));
  const deck = lin('#6f5c47');
  wood.setColor(deck);
  wood.box(Wd, .07, D, 0, -.035, D / 2, { uo: random() });
  wood.setColor(deck.map(v => v * .8));
  wood.box(Wd - .04, rise + .2, .03, 0, -(rise + .2) / 2 - .07, D - .03, { faces: ['pz'] });
  for (const sx of [-1, 1]) wood.box(.03, rise + .2, D, sx * (Wd / 2 - .03), -(rise + .2) / 2 - .07, D / 2, { faces: [sx > 0 ? 'px' : 'nx'] });
  const sw = 1.2;
  for (let k = 1; k < n; k++) {
    const top = -rise * k / n, z0 = D + (k - 1) * tread;
    wood.setColor(jitter(deck, random, .06));
    wood.box(sw, .05, tread + .03, 0, top - .025, z0 + tread / 2 + .015, { uo: random() * 3 });
    wood.setColor(deck.map(v => v * .7));
    wood.box(sw - .02, rise / n, .025, 0, top + rise / n / 2 - .05, z0 + .012, { faces: ['pz'] });
    wood.box(sw, top + rise + .1, tread, 0, (top - rise - .1) / 2 - .05, z0 + tread / 2, { faces: ['px', 'nx'] });
  }
  // Balustrade: flat sawn balusters between a bottom rail and a handrail.
  const rl = ctx.b('painted', at(doorX, 0, surf));
  rl.setColor(deco.trim);
  const runZ = (n - 1) * tread;
  for (const sx of [-1, 1]) {
    const x = sx * (Wd / 2 - .05);
    rl.box(.07, .05, D - .1, x, .9, D / 2 - .05); rl.box(.05, .05, D - .1, x, .08, D / 2 - .05);
    for (let z = .12; z < D - .1; z += .13) rl.box(.025, .8, .09, x, .48, z);
    rl.box(.1, 1.0, .1, x, .45, D - .05);
    if (runZ > .2) {
      // Sloped handrail and balusters down the stairs, outside the treads.
      const xs = sx * (sw / 2 + .05), ang = Math.atan2(rise * (n - 1) / n, runZ), len = Math.hypot(runZ, rise * (n - 1) / n);
      const hr = ctx.b('painted', mul(at(doorX + xs, .9, surf + D), new THREE.Matrix4().makeRotationX(ang)));
      hr.setColor(deco.trim);
      hr.box(.06, .05, len, 0, 0, len / 2);
      for (let k = 1; k < n; k++) rl.box(.025, .8, .09, xs, -rise * k / n + .45, D + (k - .5) * tread);
      rl.box(.09, 1.0, .09, xs, -rise * (n - 1) / n + .45 - .05, D + runZ - .05);
    }
  }
  if (spec.porch.roofed) {
    const H = 2.35, pz = D - .08, rw = Wd + .45, pitch = .62, rs = rw / 2 / Math.cos(pitch);
    const t = ctx.b('painted', at(doorX, 0, surf));
    t.setColor(deco.trim);
    for (const sx of [-1, 1]) {
      const x = sx * (Wd / 2 - .05);
      t.box(.11, H, .11, x, H / 2 - .02, pz);
      t.box(.16, .08, .16, x, H - .1, pz); t.box(.15, .06, .15, x, .95, pz);
      t.box(.07, .07, pz + .1, x, H - .02, pz / 2);
    }
    t.box(Wd + .1, .14, .1, 0, H - .02, pz);
    const ry = H + .06, apex = ry + Math.tan(pitch) * rw / 2, len = D + .45;
    const roofM = `roof-${spec.roof.material}`;
    for (const sx of [-1, 1]) {
      const r = ctx.b(roofM, mul(at(doorX + sx * rw / 4, (ry + apex) / 2, surf + len / 2), new THREE.Matrix4().makeRotationZ(-sx * pitch)));
      r.setColor(lin(spec.roof.color));
      r.box(rs + .04, .04, len, 0, 0, 0, { faces: ['py', 'ny', 'pz', 'px', 'nx'] });
    }
    // Boarded pediment (фронтон) under the canopy, with a carved board on decorated houses.
    const pd = ctx.b(woodMat(spec.roof.gableColor), at(doorX, 0, surf + pz + .06));
    pd.setColor(woodTint(spec.roof.gableColor));
    fan(pd, [[-Wd / 2 - .1, ry, 0], [Wd / 2 + .1, ry, 0], [0, apex - .06, 0]], [[0, 0], [1, 0], [.5, 1]], [0, 0, 1]);
    if (!season.summer) {
      for (const sx of [-1, 1]) {
        const sn = ctx.b('snow', mul(at(doorX + sx * rw / 4, (ry + apex) / 2 + .07, surf + len / 2), new THREE.Matrix4().makeRotationZ(-sx * pitch)));
        sn.setColor([1, 1, 1]); sn.box(rs - .05, .08, len - .06);
      }
    }
  }
  void wallName;
}

// Commercial entrance with an arched polycarbonate canopy (козырёк), dark door, concrete porch
// deck, steps and black metal handrails (east/022-024 S shop east entrances).
function canopyEntrance(ctx, ground, spec, frameM, c, surf, random) {
  const atX = c.atM, W = c.widthM ?? 3, D = c.depthM ?? 1.85, steps = c.steps ?? 'left';
  const at = (lx, ly, lz) => mul(frameM, T(lx, ly, lz));
  const worldM = mul(ctx.M, frameM);
  const footDrops = [[-W / 2, D], [W / 2, D], [-W / 2 - 1.1, D / 2], [W / 2 + 1.1, D / 2], [0, D + 1.1]].map(([lx, lz]) => {
    const p = new THREE.Vector3(atX + lx, 0, surf + lz).applyMatrix4(worldM);
    return p.y - ground(p.x, p.z);
  });
  const rise = Math.min(1.5, Math.max(.42, Math.max(...footDrops)));

  // Commercial entrance door centred under the canopy.
  const dw = 1.05, dh = 2.08;
  const dr = ctx.b('paintedMetal', at(atX, 0, surf + .018));
  dr.setColor(c.frameColor ? lin(c.frameColor).map(v => v * .88) : lin('#423630'));
  dr.box(dw, dh, .045, 0, dh / 2, 0);
  const dfr = ctx.b(c.frameColor ? 'paintedMetal' : 'darkMetal', at(atX, 0, surf + .03));
  dfr.setColor(c.frameColor ? lin(c.frameColor) : [.7, .7, .72]);
  dfr.box(.08, dh + .08, .06, -dw / 2 - .04, dh / 2, 0); dfr.box(.08, dh + .08, .06, dw / 2 + .04, dh / 2, 0);
  dfr.box(dw + .16, .09, .06, 0, dh + .045, 0);
  const dg = ctx.b('kitGlass', at(atX, 1.18, surf + .044));
  dg.setColor([0, random(), 0]);
  dg.quad([[-.28, 0, 0], [.28, 0, 0], [.28, .66, 0], [-.28, .66, 0]], [[0, 0], [1, 0], [1, 1], [0, 1]]);

  // Porch deck & foundation skirt down into the ground (concrete by default, or painted steps when stepColor is set).
  const conc = ctx.b('concrete', at(atX, 0, surf));
  conc.setColor((c.stepColor ? lin(c.stepColor) : lin('#7e7b76')).map(v => v / .58));
  conc.box(W, rise + .35, D, 0, -(rise + .35) / 2, D / 2);
  conc.setColor((c.stepColor ? lin(c.stepColor).map(v => v * 1.1) : lin('#9c9891')).map(v => v / .58));
  conc.box(W + .08, .08, D + .06, 0, -.02, D / 2 + .02);

  // Steps and metal/painted handrails.
  const n = Math.max(3, Math.round(rise / .18)), tread = .28, run = n * tread;
  const railC = lin(c.frameColor ?? '#1c1e20');
  const sideStepDirs = steps === 'both' ? [-1, 1] : steps === 'left' ? [-1] : steps === 'right' ? [1] : [];
  for (const dir of sideStepDirs) {
    const sd = D - .14;
    for (let k = 1; k <= n; k++) {
      const top = -rise * k / (n + .25), x = dir * (W / 2 + (k - .5) * tread), sh = top + rise + .35;
      conc.setColor((c.stepColor ? lin(c.stepColor).map(v => v * (k % 2 ? 1.06 : .94)) : lin(k % 2 ? '#8a8680' : '#807c76')).map(v => v / .58));
      conc.box(tread + .02, sh, sd, x, top - sh / 2, D / 2);
    }
    // Outer sloped black handrail + balusters descending along the steps.
    const zR = D - .08, dy = rise * n / (n + .25), ang = Math.atan2(-dy, run), len = Math.hypot(run, dy);
    for (const yOff of [.94, .72, .16]) {
      const hr = ctx.b('paintedMetal', mul(at(atX + dir * (W / 2 + run / 2), yOff - dy / 2, surf + zR), new THREE.Matrix4().makeRotationZ(dir * ang)));
      hr.setColor(railC);
      hr.box(len + .06, .032, .032);
    }
    const rl = ctx.b('paintedMetal', at(atX, 0, surf));
    rl.setColor(railC);
    for (let k = 1; k <= n; k++) {
      const top = -rise * k / (n + .25), x = dir * (W / 2 + (k - .5) * tread);
      rl.box(.02, .94, .02, x, top + .47, zR);
    }
    rl.box(.045, .98 + .3, .045, dir * (W / 2 + run), -dy + .34, zR);
  }
  if (steps === 'front') {
    const sw = Math.min(W - .4, 1.8);
    for (let k = 1; k <= n; k++) {
      const top = -rise * k / (n + .25), z = D + (k - .5) * tread, sh = top + rise + .35;
      conc.setColor((c.stepColor ? lin(c.stepColor).map(v => v * 1.02) : lin('#86827c')).map(v => v / .58));
      conc.box(sw, sh, tread + .02, 0, top - sh / 2, z);
    }
    const dy = rise * n / (n + .25), ang = Math.atan2(dy, run), len = Math.hypot(run, dy);
    for (const sx of [-1, 1]) {
      const xR = sx * (sw / 2 + .06);
      for (const yOff of [.94, .72]) {
        const hr = ctx.b('paintedMetal', mul(at(atX + xR, yOff - dy / 2, surf + D + run / 2), new THREE.Matrix4().makeRotationX(ang)));
        hr.setColor(railC);
        hr.box(.032, .032, len + .06);
      }
      const rl = ctx.b('paintedMetal', at(atX, 0, surf));
      rl.setColor(railC);
      for (let k = 1; k <= n; k++) rl.box(.02, .94, .02, xR, -rise * k / (n + .25) + .47, D + (k - .5) * tread);
      rl.box(.045, .98 + .3, .045, xR, -dy + .34, D + run);
    }
  }
  // Deck perimeter black metal railings (front + any unstepped sides).
  const deckRail = (x0, z0, x1, z1) => {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
    if (L < .25) return;
    const m = mul(at(atX + (x0 + x1) / 2, 0, surf + (z0 + z1) / 2), RY(-Math.atan2(dz, dx)));
    const b = ctx.b('paintedMetal', m);
    b.setColor(railC);
    for (const y of [.14, .72, .94]) b.box(L, .032, .032, 0, y, 0);
    const nb = Math.max(1, Math.round(L / .16));
    for (let k = 0; k < nb; k++) b.box(.018, .8, .018, -L / 2 + (k + .5) * L / nb, .54, 0);
  };
  if (steps === 'front') {
    const sw = Math.min(W - .4, 1.8);
    deckRail(-W / 2 + .04, D - .07, -sw / 2 - .06, D - .07);
    deckRail(sw / 2 + .06, D - .07, W / 2 - .04, D - .07);
  } else deckRail(-W / 2 + .04, D - .07, W / 2 - .04, D - .07);
  if (!sideStepDirs.includes(-1)) deckRail(-W / 2 + .05, .08, -W / 2 + .05, D - .07);
  if (!sideStepDirs.includes(1)) deckRail(W / 2 - .05, .08, W / 2 - .05, D - .07);
  if (c.sign) {
    // Pale signboard mounted on the outer porch railing (east/022 S first entrance).
    const sb = ctx.b('painted', at(atX + W * .12, .56, surf + D - .02));
    sb.setColor(lin('#d8d4c8'));
    sb.box(1.12, .54, .03);
    const sf = ctx.b('paintedMetal', at(atX, 0, surf));
    sf.setColor(railC);
    sf.box(1.18, .04, .045, W * .12, .85, D - .02); sf.box(1.18, .04, .045, W * .12, .27, D - .02);
  }

  // Barrel-vault arched polycarbonate canopy on steel or painted posts and arch ribs.
  const eaveY = Math.min(spec.wallH - .82, 2.26), rx = W / 2 + .14, ry = Math.min(.92, W * .29);
  const z0 = -.03, z1 = D + .18;
  const frameKey = c.frameColor ? 'paintedMetal' : 'darkMetal';
  const frameC = c.frameColor ? lin(c.frameColor) : [.75, .75, .78];
  const st = ctx.b(frameKey, at(atX, 0, surf));
  st.setColor(frameC);
  for (const sx of [-1, 1]) {
    const px = sx * (W / 2 - .05);
    st.box(.055, eaveY + .04, .055, px, eaveY / 2, D - .07);
    st.box(.05, .75, .05, px, eaveY - .35, .05);
    st.box(.05, .055, z1 - z0, px, eaveY, (z0 + z1) / 2);
  }
  st.box(rx * 2, .055, .055, 0, eaveY, z1 - .04);
  const segs = 14, pts = [];
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI * i / segs;
    pts.push([-Math.cos(a) * rx, eaveY + Math.sin(a) * ry]);
  }
  const polyC = lin(c.color), polyIn = polyC.map(v => v * .72), polyFront = polyC.map(v => v * .94);
  const cp = ctx.b('canopyPoly', at(atX, 0, surf));
  let arcLen = 0;
  for (let i = 0; i < segs; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], dl = Math.hypot(x1 - x0, y1 - y0);
    cp.setColor(polyC);
    cp.quad([[x0, y0, z0], [x0, y0, z1], [x1, y1, z1], [x1, y1, z0]], [[arcLen, z0], [arcLen, z1], [arcLen + dl, z1], [arcLen + dl, z0]]);
    // Shaded warm underside offset slightly inward.
    const nx = -(y1 - y0) / (dl || 1) * .025, ny = (x1 - x0) / (dl || 1) * .025;
    cp.setColor(polyIn);
    cp.quad([[x1 - nx, y1 - ny, z0], [x1 - nx, y1 - ny, z1], [x0 - nx, y0 - ny, z1], [x0 - nx, y0 - ny, z0]], [[arcLen + dl, z0], [arcLen + dl, z1], [arcLen, z1], [arcLen, z0]], .88);
    arcLen += dl;
    // Arch ribs at front, middle and back of the vault.
    for (const zr of [z0 + .05, (z0 + z1) / 2, z1 - .02]) {
      const m = mul(at(atX + (x0 + x1) / 2, (y0 + y1) / 2, surf + zr), new THREE.Matrix4().makeRotationZ(Math.atan2(y1 - y0, x1 - x0)));
      const rb = ctx.b(frameKey, m);
      rb.setColor(c.frameColor ? frameC.map(v => v * .9) : [.65, .65, .68]);
      rb.box(dl + .02, .042, .042);
    }
  }
  // Arched front spandrel / lunette + slim vertical mullions.
  cp.setColor(polyFront);
  const zf = z1 - .04;
  for (let i = 0; i < segs; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    cp.triangle([[0, eaveY, zf], [x1, y1, zf], [x0, y0, zf]], [[.5, 0], [x1 / (2 * rx) + .5, (y1 - eaveY) / ry], [x0 / (2 * rx) + .5, (y0 - eaveY) / ry]]);
    cp.triangle([[0, eaveY, zf - .015], [x0, y0, zf - .015], [x1, y1, zf - .015]], [[.5, 0], [x0 / (2 * rx) + .5, (y0 - eaveY) / ry], [x1 / (2 * rx) + .5, (y1 - eaveY) / ry]], .75);
  }
  const vm = ctx.b(frameKey, at(atX, 0, surf));
  vm.setColor(c.frameColor ? frameC.map(v => v * .92) : [.7, .7, .72]);
  for (const fx of [-.48, 0, .48]) {
    const x = fx * rx, h = ry * Math.sqrt(Math.max(0, 1 - fx * fx));
    vm.box(.03, h, .04, x, eaveY + h / 2, zf);
  }
}

// --------------------------------------------------------- outbuildings ----

// Sheds, garages, barns and banyas from passport outbuildings: vertical-board walls in the
// observed colour, single-slope or gable roof of grey slate / corrugated sheet.
export function buildKitOutbuilding(B, ground, r) {
  const random = randomGenerator(r.seed || 7);
  const pre = context(B, r.x, r.z, 0, r.angle);
  const gs = groundStats(pre, ground, r.w, r.d);
  // outbuilding.material (round 4): low metal / siding / log garages in the observed wall
  // colour with doors in doorColor; without it, weathered boards and the colour is the doors.
  const om = r.material ?? null;
  const base = om === 'metal' || om === 'siding' ? gs.max + .1 : gs.max;
  const ctx = context(B, r.x, r.z, base, r.angle);
  const { w, d } = r, H = r.heightM ?? (r.kind === 'barn' ? 3 : r.kind === 'garage' ? (om === 'metal' || om === 'siding' ? 2.25 : 2.5) : 2.2);
  const wallHex = om ? r.color : r.kind === 'garage' && !isRawWood(r.color) ? '#7a6a55' : r.color;
  const tint = woodTint(wallHex), mat = om === 'metal' ? 'paintedMetal' : om === 'siding' ? 'siding' : om === 'log' ? 'logs' : woodMat(wallHex);
  const metalGarage = om === 'metal' && r.kind === 'garage' && r.roof !== 'gable';
  const yDrop = metalGarage ? Math.min(0, gs.min - base - .08) : 0;
  // Wooden sheds and log barns stand on dark sills and stones where the ground drops (west/031 S,
  // west/033 N: grass and shadow under the boards, no pale concrete band); metal/siding garages keep it.
  const sillMat = om === 'metal' || om === 'siding' ? 'concrete' : 'logs';
  const pl = ctx.b(sillMat);
  pl.setColor(om === 'metal' || om === 'siding' ? [1, 1, 1] : [.18, .15, .12]);
  if (!metalGarage) pl.box(w + .04, .04 - (gs.min - base) + .2, d + .04, 0, (gs.min - base - .2 + .04) / 2, 0, { faces: ['px', 'nx', 'pz', 'nz', 'py'] });
  const wallSpanH = H - yDrop;
  const core = ctx.b(mat);
  core.setColor(om === 'metal' || om === 'siding' ? lin(wallHex) : tint.map(v => v * .42));
  core.box(w, wallSpanH, d, 0, yDrop + wallSpanH / 2, 0, { faces: ['px', 'nx', 'pz', 'nz'] });
  const ub = om === 'log' && r.upperBoardsM ? Math.min(r.upperBoardsM, H - .4) : 0;
  if (om === 'metal') {
    // Ribbed sheet: thin vertical ribs proud of the painted core.
    for (const [, f] of Object.entries(wallFrames(w, d))) {
      const b = ctx.b('paintedMetal', f.m);
      b.setColor(lin(wallHex).map(v => v * 1.06));
      for (let x = -f.L / 2 + .12; x < f.L / 2 - .05; x += .24) b.box(.035, wallSpanH - .02, .02, x, yDrop + wallSpanH / 2, .012, { faces: ['pz', 'px', 'nx'] });
    }
  } else if (om === 'log') {
    // Horizontal round/hewn log courses up to H - ub (west/033 N street-line log shed, etc.).
    const logH = H - ub, pitch = .19, rz = .105, ry = pitch * .58;
    const nCourses = Math.max(2, Math.round(logH / pitch));
    const logTintBase = lin(wallHex);
    for (const [, f] of Object.entries(wallFrames(w, d))) {
      const b = ctx.b('logs', f.m);
      const offset = f.A ? pitch / 2 : 0;
      const end = f.L / 2 + rz * .8;
      for (let k = 0; k < nCourses; k++) {
        const y = offset + k * pitch;
        if (y > logH + .04) break;
        b.setColor(jitter(random() < .15 ? logTintBase.map(v => v * .84) : logTintBase, random, .09));
        b.log(-end, end, y, 0, ry, rz, { segments: 7, arc: [-Math.PI / 2 - .2, Math.PI / 2 + .2], caps: [false, false], uo: random() * 3, vo: random() * 6 });
      }
    }
  } else if (!om || om === 'boards') {
    // Vertical boards with small gaps and uneven tops.
    for (const [, f] of Object.entries(wallFrames(w, d))) {
      const b = ctx.b(mat, f.m);
      for (let x = -f.L / 2; x < f.L / 2 - .02; x += .17) {
        const bw = Math.min(.155, f.L / 2 - x);
        b.setColor(jitter(tint, random, .09));
        b.box(bw, H, .025, x + bw / 2, H / 2, .014, { uo: random() * 4 });
      }
    }
  }
  // upperBoardsM: a band of weathered vertical boards over the top of the log walls (east/044 S barn);
  // upperColor on a log outbuilding also sheathes its gable / lean-to spandrel walls in vertical boards (west/033 N).
  const upHex = r.upperColor ?? '#5a4232';
  const upTint = (ub || (om === 'log' && r.upperColor)) ? woodTint(upHex) : null;
  if (ub) {
    for (const [, f] of Object.entries(wallFrames(w, d))) {
      const b = ctx.b(woodMat(upHex), f.m);
      for (let x = -f.L / 2; x < f.L / 2 - .02; x += .19) {
        const bw = Math.min(.175, f.L / 2 - x);
        b.setColor(jitter(upTint, random, .1));
        b.box(bw, ub, .03, x + bw / 2, H - ub / 2, .03, { uo: random() * 4 });
      }
    }
  }
  const frames = wallFrames(w, d);
  const doorHex = r.doorColor ?? (om ? '#6d5a44' : r.kind === 'garage' ? r.color : '#5b4a3a');
  const doorC = lin(doorHex).map(v => v * .9);
  if (r.blankFront) {
    // No door on the street side (east/034 S log barn).
  } else if (r.kind === 'garage' || r.kind === 'barn') {
    const gw = Math.min(w - .5, r.doorWidthM ?? (om ? 2.6 : 2.8)), gh = Math.min(H - (om ? .2 : .3), r.doorTrim ? 1.9 : 9);
    const g = ctx.b('painted', frames.front.m);
    g.setColor(doorC);
    for (const s of [-1, 1]) g.box(gw / 2 - .02, gh, .05, s * gw / 4, gh / 2, .05);
    if (r.doorTrim) {
      // Painted frame around each leaf, a middle rail, and clipped corner triangles (east/026 S).
      const t = ctx.b('painted', frames.front.m, 'detail'), tw = .09, lw = gw / 2 - .02;
      t.setColor(lin(r.doorTrim));
      t.box(gw + .1, tw, .03, 0, gh - tw / 2, .085); t.box(gw + .1, tw, .03, 0, tw / 2, .085);
      for (const x of [-gw / 2, 0, gw / 2]) t.box(tw, gh, .03, x, gh / 2, .085);
      for (const s of [-1, 1]) {
        const cx = s * gw / 4;
        t.box(lw, .05, .03, cx, gh / 2, .085);
        for (const [sx, sy] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          const c = .17;
          t.box(c, c, .025, cx + sx * (lw / 2 - tw - c / 2 + .02), sy > 0 ? gh - tw - c / 2 + .02 : tw + c / 2 - .02, .08);
        }
      }
    }
    if (om) {
      // Steel door frame, a seam and two stiffening bars on each leaf, hasp in the middle.
      const fr = ctx.b('painted', frames.front.m, 'detail');
      fr.setColor(doorC.map(v => v * .72));
      fr.box(gw + .12, .07, .06, 0, gh + .035, .06); fr.box(.07, gh, .06, -gw / 2 - .03, gh / 2, .06); fr.box(.07, gh, .06, gw / 2 + .03, gh / 2, .06);
      fr.box(.03, gh, .065, 0, gh / 2, .06);
      for (const s of [-1, 1]) for (const y of [gh * .3, gh * .72]) fr.box(gw / 2 - .16, .045, .06, s * gw / 4, y, .07);
      const hk = ctx.b('darkMetal', frames.front.m, 'detail');
      hk.setColor([1.2, 1.2, 1.2]);
      hk.box(.18, .06, .03, 0, gh * .5, .1);
    }
  } else {
    const g = ctx.b(mat, frames.front.m);
    g.setColor(doorC);
    g.box(.85, 1.85, .05, (random() - .5) * Math.max(0, w - 1.4), .93, .05);
  }
  const roofMat = r.rustyRoof ? 'roof-rusty-corrugated' : om === 'metal' ? 'roof-corrugated' : random() < .5 ? 'roof-slate' : 'roof-corrugated', rc = random() < .5 ? '#a9aaa6' : '#b9b8b2', roofC = lin(r.roofColor ?? rc);
  const spec = { w, d, wallH: H, roof: { shape: r.roof === 'gable' ? 'gable' : 'shed', ridge: w >= d ? 'parallel' : 'perpendicular', pitchDeg: r.pitchDeg ?? (r.roof === 'gable' ? 26 : metalGarage ? 4.5 : 12), material: roofMat.slice(5), color: '#000000', overhang: .3 } };
  const rg = roofGeometry(spec);
  // roofFlip: the ref shows the lean-to's high side at the other end (roof turned 180 degrees).
  const map = q => { const m = ridgeToHouse(spec.roof.ridge, q); return r.roofFlip ? [-m[0], m[1], -m[2]] : m; };
  for (const s of rg.slopes) {
    let pts = s.pts.map(map);
    const eave = map(s.eave), down = map(s.down), o = map(s.eaveA);
    let n = newell(pts);
    if (n[1] < 0) { pts = pts.reverse(); n = scl(n, -1); }
    const top = pts.map(q => add(q, scl(n, .045)));
    const b = ctx.b(roofMat);
    b.setColor(roofC);
    fan(b, top, top.map(q => [dot(sub(q, o), eave), -dot(sub(q, o), down)]), n);
    // Visible corrugated/slate sheet edge thickness along the roof perimeter.
    if (!metalGarage) {
      const centre = pts.reduce((a, q) => add(a, scl(q, 1 / pts.length)), [0, 0, 0]);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length], mid = scl(add(a, c), .5);
        fan(b, [a, c, top[(i + 1) % pts.length], top[i]], [[0, 0], [1, 0], [1, .05], [0, .05]], sub(mid, centre), .85);
      }
    }
    if (metalGarage) {
      // Neat fascia edges along a low metal garage roof (east/013 N beige garage).
      const fa = ctx.b('paintedMetal');
      fa.setColor(lin(r.roofColor ?? wallHex).map(v => v * .92));
      const centre = pts.reduce((a, q) => add(a, scl(q, 1 / pts.length)), [0, 0, 0]);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length], mid = scl(add(a, c), .5);
        fan(fa, [add(a, [0, -.09, 0]), add(c, [0, -.09, 0]), top[(i + 1) % pts.length], top[i]], [[0, 0], [1, 0], [1, .1], [0, .1]], sub(mid, centre));
      }
    }
    const so = ctx.b(metalGarage ? 'paintedMetal' : 'logs');
    so.setColor(metalGarage ? lin(r.roofColor ?? wallHex).map(v => v * .8) : [.12, .1, .085]);
    fan(so, pts, pts.map(q => [q[0], q[2]]), scl(n, -1));
    if (!season.summer && n[1] > .55) {
      // The first snow as on the houses (roofSnow.js), 5.5 cm, no random draw.
      const P = ribPeriod(roofMat);
      emitRoofSnow(ctx.b('snow'), top.map(q => add(q, scl(n, snowDepth(.5)))), n, q => [dot(sub(q, o), eave) / P, -dot(sub(q, o), down)], { slip: slipOf(roofMat, n[1]) });
    }
  }
  for (const gw of rg.gableWalls) {
    const N = gw.axis === 'x' ? map([gw.outward, 0, 0]) : map([0, 0, gw.outward]);
    const toW = (c, y, off = .02) => (gw.axis === 'x' ? map([gw.at + gw.outward * off, y, c]) : map([c, y, gw.at + gw.outward * off]));
    if (upTint) {
      const bm = woodMat(upHex);
      const back = ctx.b(bm);
      back.setColor(upTint.map(v => v * .38));
      fan(back, gw.poly.map(([c, y]) => toW(c, y, .016)), gw.poly.map(([c, y]) => [c, y]), N);
      const b = ctx.b(bm);
      for (const { poly, index } of boardPolygons(gw.poly, { pattern: 'vertical', board: .15 })) {
        b.setColor(jitter(upTint, random, .09));
        const off = index % 2 ? .034 : .026;
        fan(b, poly.map(([c, y]) => toW(c, y, off)), poly.map(([c, y]) => [c + index * .31, y]), N);
      }
    } else {
      const b = ctx.b(mat);
      b.setColor(om === 'metal' || om === 'siding' ? lin(wallHex) : tint);
      fan(b, gw.poly.map(([c, y]) => toW(c, y)), gw.poly.map(([c, y]) => [c, y]), N);
    }
  }
  return { base, height: rg.ridgeY };
}
