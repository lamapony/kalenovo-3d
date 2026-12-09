// Geometry builder for the unnamed Школьная–Таёжная lane (uses shared TiledBuilders & kit).
import * as THREE from 'three/webgpu';
import { randomGenerator } from '../geo.js';
import { lin, jitter } from './materials.js';
import { context, groundStats, T, RY, mul } from './house.js';
import { buildKitHouse, buildKitOutbuilding, woodTint } from './kit/house.js';
import { buildKitFences } from './kit/fences.js';
import { buildVerge } from './kit/verge.js';
import { roofGeometry, PLATE_LIFT } from './kit/spec.js';
import { catenary } from './powerLines.js';
import { season } from '../season.js';

const UP = new THREE.Vector3(0, 1, 0);

// Cylinder connecting two world/local Vector3 points, stamped into a MeshBuilder.
function beamBetween(b, p0, p1, r0, r1, segments = 6) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  if (len < 1e-3) return;
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
  const m = new THREE.Matrix4().compose(p0, q, new THREE.Vector3(1, 1, 1));
  b.setMatrix(m);
  b.cylinder(r0, r1, 0, len, 0, 0, segments);
}

// A5 two-tone west cladding: red-brown boards over the west portion of the street wall (and west end)
// with two recessed windows so A5 reads as red-brown on the west and green on the east.
function buildWestCladding(B, plot, res) {
  const wc = plot.westCladding;
  if (!wc) return;
  const spec = res.spec, { frame } = plot;
  const ctx = context(B, frame.x, frame.z, res.base, frame.angle);
  const w = spec.w, d = spec.d, H = spec.wallH;
  const spanW = w * wc.spanRatio;
  const x0 = -w / 2 - .012, x1 = -w / 2 + spanW;
  const cx = (x0 + x1) / 2, zFace = d / 2 + .04;
  const tint = woodTint(wc.color);
  const b = ctx.b('logs');
  b.setColor(tint);
  b.box(x1 - x0, H, .024, cx, H / 2, zFace, { faces: ['pz', 'nx', 'px'] });
  // Match the west end wall in the same red-brown colour.
  b.box(.024, H, d + .06, -w / 2 - .042, H / 2, 0, { faces: ['nx', 'pz', 'nz'] });
  // Simple recessed dark-framed windows on the red-brown west section.
  const nw = wc.windows ?? 0;
  if (nw > 0) {
    const ww = .95, wh = 1.2, sill = .85;
    const fc = lin(wc.frameColor ?? '#b8b0a2');
    for (let i = 0; i < nw; i++) {
      const wx = x0 + .45 + (spanW - .9) * (i + .5) / nw;
      const g = ctx.b('kitGlass', T(wx, sill, zFace + .018));
      g.setColor([0, .4, 0]);
      g.quad([[-ww / 2, 0, 0], [ww / 2, 0, 0], [ww / 2, wh, 0], [-ww / 2, wh, 0]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      const fr = ctx.b('painted', T(wx, sill, zFace + .028));
      fr.setColor(fc);
      fr.box(ww + .16, .08, .03, 0, wh + .04, 0);
      fr.box(ww + .16, .08, .03, 0, -.04, 0);
      fr.box(.08, wh + .08, .03, -ww / 2 - .04, wh / 2, 0);
      fr.box(.08, wh + .08, .03, ww / 2 + .04, wh / 2, 0);
      fr.box(.04, wh, .025, 0, wh / 2, 0);
      fr.box(ww, .04, .025, 0, wh * .65, 0);
    }
  }
}

// Secondary metal flue / vent pipe (A5 second small vent, C3 tall bright metal flue pipe).
function buildExtraFlue(B, plot, res) {
  const fl = plot.extraFlue;
  if (!fl) return;
  const spec = res.spec, { frame } = plot;
  const ctx = context(B, frame.x, frame.z, res.base, frame.angle);
  const rg = roofGeometry(spec);
  const across = spec.roof.ridge === 'perpendicular' ? fl.x : fl.z;
  const t = Math.tan(spec.roof.pitchDeg * Math.PI / 180);
  const ys = Math.max(rg.eaveY ?? rg.y0, rg.ridgeY - Math.abs(across) * t) + .04;
  const top = Math.max(ys + .75, rg.ridgeY + (fl.heightAboveRidge ?? .55));
  const r = fl.radius ?? .075;
  const tone = [1.9, 1.92, 1.98];
  const p = ctx.b('darkMetal');
  p.setColor(tone);
  p.cylinder(r, r, ys - .15, top, fl.x, fl.z, 8);
  p.setColor(tone.map(v => v * .82));
  p.cylinder(r * 1.9, r * 1.9, ys - .04, ys + .08, fl.x, fl.z, 8);
  const hat = ctx.b('darkMetal', T(fl.x, top + .12, fl.z));
  hat.setColor(tone);
  const R = r * 2.4, hh = .09;
  for (let i = 0; i < 8; i++) {
    const a0 = i / 8 * Math.PI * 2, a1 = (i + 1) / 8 * Math.PI * 2;
    const A = [Math.cos(a0) * R, 0, Math.sin(a0) * R], Bv = [Math.cos(a1) * R, 0, Math.sin(a1) * R];
    hat.triangle([[0, hh, 0], Bv, A], [[.5, 1], [1, 0], [0, 0]]);
    hat.triangle([[0, -.005, 0], A, Bv], [[.5, 1], [0, 0], [1, 0]], .6);
  }
  const legs = ctx.b('darkMetal', T(fl.x, top, fl.z), 'detail');
  legs.setColor(tone);
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * Math.PI * 2;
    legs.box(.015, .14, .015, Math.cos(a) * r, .06, Math.sin(a) * r);
  }
}

// Brick chimney at an observed house-local position (A5 east-side brick chimney).
function buildExtraBrickChimney(B, plot, res) {
  const ch = plot.extraBrickChimney;
  if (!ch) return;
  const spec = res.spec, { frame } = plot;
  const ctx = context(B, frame.x, frame.z, res.base, frame.angle);
  const rg = roofGeometry(spec);
  const y0 = spec.wallH - .2, top = rg.ridgeY + .55;
  const b = ctx.b('brick');
  b.setColor(lin('#8e4e3b'));
  b.box(.52, top - y0, .52, ch.x, (top + y0) / 2, ch.z);
  b.box(.62, .09, .62, ch.x, top - .1, ch.z);
  const cap = ctx.b('darkMetal', null, 'detail');
  cap.setColor([1.6, 1.6, 1.6]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cap.box(.03, .2, .03, ch.x + sx * .21, top + .1, ch.z + sz * .21);
  const hood = ctx.b('darkMetal');
  hood.setColor([1.8, 1.8, 1.8]);
  hood.box(.66, .03, .66, ch.x, top + .22, ch.z);
}

// One-storey brick annex on the west side of A10, with shed roof falling away from the main house.
function buildBrickAnnex(B, ground, plot, res) {
  const a = plot.brickAnnex;
  if (!a) return;
  const spec = res.spec, { frame } = plot;
  const side = a.side === 'right' ? 1 : -1;
  const aw = a.widthM, ad = a.depthM, H = a.heightM ?? 2.85;
  const x0 = side > 0 ? spec.w / 2 : -spec.w / 2 - aw, cx = x0 + aw / 2;
  const cz = -spec.d / 2 + ad / 2 + .2;
  const ctx = context(B, frame.x, frame.z, res.base, frame.angle);
  const [ax, az] = frame.world(cx, cz);
  const pre = context(B, ax, az, 0, frame.angle);
  const gs = groundStats(pre, ground, aw, ad);
  const gsMin = gs.min - res.base;
  const pl = ctx.b('concrete');
  pl.setColor(lin('#88857f').map(v => v / .58));
  pl.box(aw + .08, .04 - gsMin + .3, ad + .08, cx, (gsMin - .3 + .04) / 2, cz, { faces: ['px', 'nx', 'pz', 'nz', 'py'] });
  const wall = ctx.b('brick');
  const bc = lin(a.color);
  wall.setColor(bc);
  wall.box(aw, H, ad, cx, H / 2, cz, { faces: ['px', 'nx', 'pz', 'nz'] });
  // Shed roof falling outward along `side`.
  const yHi = H + .65, yLo = H + .06, ov = .35;
  const xIn = side > 0 ? x0 : x0 + aw, xOut = side > 0 ? x0 + aw + ov : x0 - ov;
  const z0 = cz - ad / 2 - ov, z1 = cz + ad / 2 + ov;
  const rb = ctx.b('roof-corrugated');
  rb.setColor(lin(a.roofColor ?? '#8c9091'));
  const qTop = side > 0
    ? [[xIn, yHi + .04, z1], [xOut, yLo + .04, z1], [xOut, yLo + .04, z0], [xIn, yHi + .04, z0]]
    : [[xOut, yLo + .04, z1], [xIn, yHi + .04, z1], [xIn, yHi + .04, z0], [xOut, yLo + .04, z0]];
  rb.quad(qTop, [[0, 0], [aw + ov, 0], [aw + ov, ad + 2 * ov], [0, ad + 2 * ov]]);
  const so = ctx.b('logs');
  so.setColor([.12, .1, .085]);
  so.quad([...qTop].reverse().map(p => [p[0], p[1] - .04, p[2]]), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // Brick end triangles closing front and back under the shed slope.
  const xEdgeOut = side > 0 ? x0 + aw : x0;
  for (const sz of [-1, 1]) {
    const zf = cz + sz * ad / 2;
    const tri = sz > 0
      ? (side > 0 ? [[xIn, H, zf], [xEdgeOut, H, zf], [xIn, yHi, zf]] : [[xEdgeOut, H, zf], [xIn, H, zf], [xIn, yHi, zf]])
      : (side > 0 ? [[xEdgeOut, H, zf], [xIn, H, zf], [xIn, yHi, zf]] : [[xIn, H, zf], [xEdgeOut, H, zf], [xIn, yHi, zf]]);
    wall.triangle(tri, [[0, 0], [aw, 0], [0, yHi - H]]);
  }
  if (!season.summer) {
    const sn = ctx.b('snow');
    sn.setColor([1, 1, 1]);
    sn.quad(qTop.map(p => [p[0], p[1] + .09, p[2]]), [[0, 0], [aw, 0], [aw, ad], [0, ad]]);
  }
}

// Long upper-floor balcony with brick piers and steel railing across the street-facing gable of A10.
function buildBalcony(B, plot, res) {
  const bl = plot.balcony;
  if (!bl) return;
  const spec = res.spec, { frame } = plot;
  const ctx = context(B, frame.x, frame.z, res.base, frame.angle);
  const bw = bl.widthM, bd = bl.depthM, fy = bl.floorY, rh = bl.railH ?? 1.05, H = spec.wallH;
  const z0 = spec.d / 2, z1 = z0 + bd;
  // Concrete/brick balcony floor deck and upper spandrel beam under the gable.
  const slab = ctx.b('concrete');
  slab.setColor(lin('#9b958d').map(v => v / .58));
  slab.box(bw + .12, .18, bd + .08, 0, fy - .09, z0 + bd / 2);
  // Brick outer piers + central pier framing the two upper balcony bays (fwd-05).
  const br = ctx.b('brick');
  br.setColor(lin(bl.color ?? spec.wall.color));
  for (const px of [-bw / 2 + .18, .15, bw / 2 - .18]) {
    br.box(.36, H + .06, .38, px, H / 2, z1 - .19);
  }
  // Brick beam bridging across the top of the balcony piers right beneath the dark board gable.
  br.box(bw, .32, .38, 0, H - .16 + PLATE_LIFT * .5, z1 - .19);
  // Metal railing across the two bays (front + side returns).
  const rl = ctx.b('paintedMetal');
  rl.setColor(lin(bl.railColor ?? '#44484b'));
  const bays = [[-bw / 2 + .36, .15 - .18], [.15 + .18, bw / 2 - .36]];
  for (const [xa, xb] of bays) {
    const L = xb - xa, mx = (xa + xb) / 2;
    rl.box(L, .04, .04, mx, fy + rh, z1 - .06);
    rl.box(L, .035, .035, mx, fy + .14, z1 - .06);
    const nb = Math.max(2, Math.round(L / .16));
    for (let k = 0; k < nb; k++) {
      rl.box(.018, rh - .14, .018, xa + (k + .5) * L / nb, fy + .14 + (rh - .14) / 2, z1 - .06);
    }
  }
  // Short side railings closing both balcony ends.
  for (const sx of [-1, 1]) {
    const px = sx * (bw / 2 - .06);
    rl.box(.04, .04, bd - .12, px, fy + rh, z0 + bd / 2);
    rl.box(.04, .035, bd - .12, px, fy + .14, z0 + bd / 2);
    for (let z = z0 + .16; z < z1 - .22; z += .18) rl.box(.018, rh - .14, .018, px, fy + .14 + (rh - .14) / 2, z);
  }
}

// Weathered vertical split-pole / rough-slab palisade (частокол / горбыль) along the lane (D3, C5)
// and leaning broken palisade with diagonal props (C6).
function buildPalisade(B, ground, run) {
  const dx = run.b[0] - run.a[0], dz = run.b[1] - run.a[1], len = Math.hypot(dx, dz);
  if (len < .3) return 0;
  const random = randomGenerator(run.seed ^ 0x41c64e6d);
  const ux = dx / len, uz = dz / len;
  const X = new THREE.Vector3(ux, 0, uz), Z = new THREE.Vector3().crossVectors(X, UP);
  const mx = (run.a[0] + run.b[0]) / 2, mz = (run.a[1] + run.b[1]) / 2;
  const plotSide = Math.sign((run.inside[0] - mx) * Z.x + (run.inside[1] - mz) * Z.z) || 1;
  const P = t => [run.a[0] + ux * t, run.a[1] + uz * t];
  const M = (t, yOff = 0, tilt = 0) => {
    const [x, z] = P(t);
    const m = new THREE.Matrix4().makeBasis(X, UP, Z).setPosition(x, ground(x, z) + yOff, z);
    if (tilt) m.multiply(new THREE.Matrix4().makeRotationX(-plotSide * tilt));
    return m;
  };
  const leaning = run.type === 'leaning-palisade';
  const maxTilt = leaning ? (run.leanDeg ?? 12) * Math.PI / 180 : 0;
  const tiltAt = t => (leaning ? maxTilt * Math.sin(Math.PI * Math.min(1, Math.max(0, t / len))) : 0);
  const color = woodTint(run.color);
  const postTint = color.map(v => v * .82);
  const h = run.height;
  let pieces = 0;

  // Support posts + two horizontal backing rails every ~2.6 m on the yard side.
  const nPosts = Math.max(1, Math.ceil(len / 2.6));
  for (let i = 0; i <= nPosts; i++) {
    const t = len * i / nPosts, [x, z] = P(t);
    const b = B.get('logs', x, z);
    b.setMatrix(M(t, 0, tiltAt(t)));
    b.setColor(jitter(postTint, random, .08));
    b.cylinder(.065, .058, -.25, h * .96, 0, plotSide * .075, 6);
    pieces++;
  }
  for (let i = 0; i < nPosts; i++) {
    const a = len * i / nPosts, c = len * (i + 1) / nPosts, mid = (a + c) / 2, [x, z] = P(mid);
    const b = B.get('logs', x, z);
    const segLen = c - a;
    for (const ry of [.42, h - .38]) {
      b.setMatrix(M(mid, 0, tiltAt(mid)));
      b.setColor(jitter(postTint, random, .08));
      b.box(segLen + .05, .07, .045, 0, ry, plotSide * .045);
    }
  }

  // Tall pale corner end post at the lane mouth (D1 / D3 north end, drive-start.png right edge).
  if (run.endPostStart) {
    const [x, z] = P(0), b = B.get('logs', x, z);
    b.setMatrix(M(0));
    b.setColor(woodTint('#aea593'));
    b.box(.17, h + .45, .17, 0, (h + .15) / 2, 0);
    pieces++;
  }

  // Individual weathered vertical poles / rough slabs.
  const pitch = .135, n = Math.max(2, Math.round(len / pitch));
  for (let k = 0; k < n; k++) {
    const t = (k + .5) * len / n;
    if (leaning && random() < .05) continue; // broken gaps on C6
    const [x, z] = P(t);
    const broken = leaning && random() < .15;
    const hh = h * (broken ? .74 + random() * .18 : leaning ? .95 + random() * .08 : .97 + random() * .06);
    const pw = .105 + random() * .026, pd = .042 + random() * .014;
    const yawJit = (random() - .5) * .1, leanJit = (random() - .5) * (leaning ? .08 : .02);
    const m = M(t, .02, tiltAt(t) + leanJit).multiply(new THREE.Matrix4().makeRotationY(yawJit));
    const b = B.get('logs', x, z);
    b.setMatrix(m);
    b.setColor(jitter(color, random, .12));
    b.box(pw, hh, pd, 0, hh / 2, 0, { uo: random() * 4, vo: random() * 3 });
    pieces++;
  }

  // Diagonal timber props bracing the leaning broken section C6 from the lane verge (drive-fwd-10.png).
  if (leaning && run.props?.length) {
    for (const pt of run.props) {
      const [fx, fz] = P(pt), tilt = tiltAt(pt), hitH = h * .76;
      const outX = -plotSide * Z.x, outZ = -plotSide * Z.z;
      const topOff = Math.sin(tilt) * hitH + .04;
      const pTop = new THREE.Vector3(fx + outX * topOff, ground(fx, fz) + Math.cos(tilt) * hitH, fz + outZ * topOff);
      const footDist = .95 + random() * .2;
      const bx = fx + outX * footDist, bz = fz + outZ * footDist;
      const pFoot = new THREE.Vector3(bx, ground(bx, bz) - .12, bz);
      const b = B.get('logs', fx, fz);
      b.setColor(jitter(woodTint('#6d655a'), random, .1));
      beamBetween(b, pFoot, pTop, .078, .062, 6);
      pieces++;
    }
  }
  return pieces;
}

// Yield sign (Уступите дорогу): red-bordered white inverted equilateral triangle on slender steel post.
function buildYieldSign(B, ground, fx) {
  const x = fx.x, z = fx.z, y0 = ground(x, z), H = fx.heightM ?? 2.15;
  const yaw = (fx.yawDeg ?? 0) * Math.PI / 180;
  const M = mul(T(x, y0, z), RY(yaw));
  const post = B.get('darkMetal', x, z);
  post.setMatrix(M).setColor([1.35, 1.35, 1.4]);
  post.cylinder(.032, .032, -.15, H, 0, 0, 8);

  // Inverted equilateral triangle centred near the top of the post, facing +z in local frame.
  const S = .74, hTri = S * Math.sqrt(3) / 2, cy = H - .14;
  const outer = [[-S / 2, cy + hTri / 3], [S / 2, cy + hTri / 3], [0, cy - hTri * 2 / 3]];
  const scaleTri = (pts, k) => pts.map(([px, py]) => [px * k, cy + (py - cy) * k]);
  const inner = scaleTri(outer, .72);
  const zBack = .028, zFront = .038, zWhite = .043;
  const sign = B.get('paintedMetal', x, z);
  sign.setMatrix(M);
  // Metallic grey back face (visible in fwd-07 looking back from the junction).
  sign.setColor(lin('#878b8e'));
  sign.triangle([[outer[0][0], outer[0][1], zBack], [outer[1][0], outer[1][1], zBack], [outer[2][0], outer[2][1], zBack]], [[0, 1], [1, 1], [.5, 0]]);
  // Red front border face (visible in back-01 / back-02 looking north into the mouth).
  sign.setColor(lin('#c62824'));
  sign.triangle([[outer[1][0], outer[1][1], zFront], [outer[0][0], outer[0][1], zFront], [outer[2][0], outer[2][1], zFront]], [[1, 1], [0, 1], [.5, 0]]);
  // Thin perimeter edge quads.
  for (let i = 0; i < 3; i++) {
    const a = outer[i], b = outer[(i + 1) % 3];
    sign.quad([[a[0], a[1], zFront], [b[0], b[1], zFront], [b[0], b[1], zBack], [a[0], a[1], zBack]], [[0, 0], [1, 0], [1, .02], [0, .02]], .8);
  }
  // White inner triangle standing 5 mm proud of the red face.
  sign.setColor(lin('#f2f1ec'));
  sign.triangle([[inner[1][0], inner[1][1], zWhite], [inner[0][0], inner[0][1], zWhite], [inner[2][0], inner[2][1], zWhite]], [[1, 1], [0, 1], [.5, 0]]);
}

// C2 low concrete slab with a square central opening on the west verge at the mouth (drive-back-01.png).
function buildConcretePit(B, ground, fx) {
  const pre = context(B, fx.x, fx.z, 0, 0);
  const gs = groundStats(pre, ground, fx.w, fx.d);
  const yTop = gs.max + (fx.h ?? .22), yBot = gs.min - .18, totalH = yTop - yBot;
  const ctx = context(B, fx.x, fx.z, 0, 0);
  const c = ctx.b('concrete');
  c.setColor([.66, .64, .60]);
  const hw = fx.w / 2, hd = fx.d / 2, ihw = (fx.holeW ?? 1.0) / 2, ihd = (fx.holeD ?? 1.1) / 2;
  const sideW = hw - ihw, endD = hd - ihd;
  // Four concrete perimeter beams framing the square opening.
  c.box(fx.w, totalH, endD, 0, yBot + totalH / 2, hd - endD / 2);
  c.box(fx.w, totalH, endD, 0, yBot + totalH / 2, -hd + endD / 2);
  c.box(sideW, totalH, fx.holeD, -hw + sideW / 2, yBot + totalH / 2, 0);
  c.box(sideW, totalH, fx.holeD, hw - sideW / 2, yBot + totalH / 2, 0);
  // Dark recessed pit interior above the road verge ribbon (which lifts up to +0.18 m)
  // so neither terrain nor road bank pokes through the square opening.
  const pit = ctx.b('dark');
  pit.setColor([1, 1, 1]);
  const pitTop = gs.max + .20;
  pit.box(fx.holeW + .02, pitTop - yBot, fx.holeD + .02, 0, (pitTop + yBot) / 2, 0, { faces: ['py'] });
}

// Observed lane power poles (A6 A-frame, D1 mouth pole, D4 double-stub braced pole, south poles)
// and catenary overhead wires.
function buildLanePoles(B, ground, poles, wireSpans) {
  const wood = lin('#625344'), stubCol = [.78, .77, .74], white = lin('#e9edf0');
  const bandCol = [.65, .65, .68];
  const random = randomGenerator(6421);
  const topsById = new Map();

  for (const p of poles) {
    const x = p.x, z = p.z, y0 = ground(x, z), H = p.heightM ?? 8.0;
    const armYaw = (p.armYawDeg ?? 0) * Math.PI / 180;
    const bWood = B.get('logs', x, z);
    const bConc = B.get('concrete', x, z);
    const bMetal = B.get('darkMetal', x, z);
    const bIns = B.get('painted', x, z, 'detail');

    if (p.kind === 'aframe') {
      // Two-leg wooden A-frame pole on concrete stubs with horizontal crossbar (A6, fwd-06 & start).
      const span = (p.baseSpanM ?? 2.1) / 2;
      const alongZ = p.spanAxis !== 'ew';
      const dx = alongZ ? 0 : span, dz = alongZ ? span : 0;
      const topDx = alongZ ? 0 : .2, topDz = alongZ ? .2 : 0;
      for (const s of [-1, 1]) {
        const sx = x + s * dx, sz = z + s * dz, sy = ground(sx, sz);
        bConc.setMatrix(T(sx, sy, sz)).setColor(stubCol);
        bConc.box(.22, 2.2, .22, 0, .85, 0);
        const legBot = new THREE.Vector3(sx, sy + .5, sz);
        const legTop = new THREE.Vector3(x + s * topDx, y0 + H, z + s * topDz);
        bWood.setColor(wood);
        beamBetween(bWood, legBot, legTop, .13, .095, 7);
      }
      // Horizontal wooden crossbar tying the two A-frame legs (~3.6 m high, clearly seen in fwd-06).
      const crossY = y0 + 3.6, f = 3.6 / H;
      const cA = new THREE.Vector3(x - (dx + (topDx - dx) * f), crossY, z - (dz + (topDz - dz) * f));
      const cB = new THREE.Vector3(x + (dx + (topDx - dx) * f), crossY, z + (dz + (topDz - dz) * f));
      bWood.setColor(wood);
      beamBetween(bWood, cA, cB, .075, .075, 6);
    } else {
      // Concrete stub (пасынок) + main wooden pole bolted to it.
      const stubH = p.kind === 'braced-stub' ? 2.45 : 2.2;
      bConc.setMatrix(T(x, y0, z)).setColor(stubCol);
      bConc.box(.22, stubH + .4, .22, 0, (stubH - .4) / 2, 0);
      const px = x + .16, pz = z;
      bWood.setMatrix(T(px, y0, pz)).setColor(wood);
      bWood.cylinder(.13, .095, .45, H, 0, 0, 7);
      bMetal.setMatrix(T(x + .08, y0, z)).setColor(bandCol);
      for (const by of [.9, stubH - .25]) bMetal.box(.42, .05, .26, 0, by, 0);

      if (p.kind === 'braced-stub') {
        // D4 (back-02 close, fwd-08 left): second white concrete stub north of the main pole
        // with a heavy diagonal wooden brace timber and horizontal tie log.
        const bz = z + (p.braceDirS ?? -1.4), by0 = ground(x, bz);
        bConc.setMatrix(T(x, by0, bz)).setColor(stubCol);
        bConc.box(.22, 2.2, .22, 0, .85, 0);
        bMetal.setMatrix(T(x + .08, by0, bz)).setColor(bandCol);
        for (const by of [.95, 1.75]) bMetal.box(.42, .05, .26, 0, by, 0);
        const braceFoot = new THREE.Vector3(x + .14, by0 + .85, bz);
        const braceTop = new THREE.Vector3(px, y0 + 6.3, z);
        bWood.setColor(wood);
        beamBetween(bWood, braceFoot, braceTop, .115, .095, 7);
        // Horizontal wooden tie beam across the two timbers (~3.5 m up, visible in back-02 & fwd-08).
        const tieY = y0 + 3.5;
        const frac = (3.5 - .6) / (6.3 - .6);
        const tA = new THREE.Vector3(px, tieY, bz + (z - bz) * frac - .18);
        const tB = new THREE.Vector3(px, tieY, z + .18);
        beamBetween(bWood, tA, tB, .08, .08, 6);
      } else if (p.kind === 'strut') {
        // South east-side braced pole (fwd-09 / fwd-10): diagonal timber strut anchored in verge.
        const sz = z + (p.strutDirS ?? 2.4), sy0 = ground(x, sz);
        bWood.setColor(wood);
        beamBetween(bWood, new THREE.Vector3(x + .12, sy0 - .15, sz), new THREE.Vector3(px, y0 + 5.7, z), .105, .085, 6);
      }
    }

    // Top crossarm and three ceramic insulators.
    const armM = mul(T(x + (p.kind === 'aframe' ? 0 : .12), y0 + H - .45, z), RY(armYaw));
    bWood.setMatrix(armM).setColor(wood);
    bWood.box(1.5, .1, .1);
    bIns.setMatrix(armM).setColor(white);
    const pts = [];
    for (const k of [-.6, 0, .6]) {
      bIns.cylinder(.035, .03, .05, .2, k, 0, 6);
      pts.push(new THREE.Vector3(k, .22, 0).applyMatrix4(armM));
    }
    topsById.set(p.id, pts);
  }

  const wires = [];
  for (const [a, b] of wireSpans) {
    const ta = topsById.get(a.id), tb = topsById.get(b.id);
    if (!ta || !tb) continue;
    for (let k = 0; k < Math.min(ta.length, tb.length); k++) {
      const p0 = ta[k], p1 = tb[k], span = p0.distanceTo(p1);
      const seg = catenary([p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], .3 + span * .01 + random() * .15, 6);
      for (let i = 0; i < seg.length; i++) wires.push(seg[i]);
    }
  }
  return { count: poles.length, wires };
}

export function buildLane(B, ground, lane) {
  let palisadePieces = 0;
  for (const plot of lane.houses) {
    const res = buildKitHouse(B, ground, plot);
    plot.house.base = res.base;
    plot.house.height = res.height;
    buildWestCladding(B, plot, res);
    buildExtraFlue(B, plot, res);
    buildExtraBrickChimney(B, plot, res);
    buildBrickAnnex(B, ground, plot, res);
    buildBalcony(B, plot, res);
  }
  for (const ob of lane.outbuildings) {
    const res = buildKitOutbuilding(B, ground, ob);
    ob.base = res.base;
    ob.height = res.height;
  }
  const fences = buildKitFences(B, ground, lane.kitFencePlots);
  for (const run of lane.palisades) palisadePieces += buildPalisade(B, ground, run);
  const verge = lane.verge.length ? buildVerge(B, ground, [{ verge: lane.verge }]) : 0;
  for (const fx of lane.fixtures) {
    if (fx.kind === 'yield-sign') buildYieldSign(B, ground, fx);
    else if (fx.kind === 'concrete-pit') buildConcretePit(B, ground, fx);
  }
  const poleBuild = buildLanePoles(B, ground, lane.poles, lane.wireSpans);
  return {
    houses: lane.houses.length,
    outbuildings: lane.outbuildings.length,
    fencePieces: fences.pieces + palisadePieces,
    verge,
    poles: poleBuild.count,
    wires: poleBuild.wires,
  };
}
