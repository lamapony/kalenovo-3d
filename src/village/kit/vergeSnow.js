// Slabs, kerb beams and boards lying in the street verge (passport.verge, verge.js) under the first
// snow, and their tops for the walk surface. Pure, no three.js.
// - slabPose: where verge.js puts a lying piece (base height, tilt along it, roll across it); the
//   one place both the drawn box and the snow read it from.
// - vergeDrape: a snow cover over one piece as a heightfield of rings round its outline, drawn as
//   part of the near terrain mesh (terrain.js `addToNear`, its world-projected material), so its snow
//   has the texture, relief, tone and glints of the snow beside it. On the top it lies 2.5..4.5 cm
//   deep; over most of the outline it drifts down over the edge into the ground (a soft uneven rim
//   that runs under the terrain); on about a fifth of the outline (bare spots by a noise along it)
//   it stops short, so the dark side of the concrete shows a few centimetres there.
// - vergeTops: triangles of what is drawn on top (the drape in winter, the bare top face in summer)
//   for the walk surface (life/surface.js `createWalkSurface({ tops })`).

const LYING = new Set(['slab', 'board']);

// Pose of a lying piece (slab or board): rnd is the piece's own random stream (verge.js), of which
// it takes one value (the roll), as verge.js always did.
export function slabPose(v, ground, rnd) {
  const c = Math.cos(v.angle), s = Math.sin(v.angle);
  const world = (lx, lz) => [v.x + lx * c - lz * s, v.z + lx * s + lz * c];
  const [ax, az] = world(-v.l / 2, 0), [bx, bz] = world(v.l / 2, 0);
  const ha = ground(ax, az), hb = ground(bx, bz), tilt = Math.atan2(hb - ha, v.l);
  let min = Infinity, max = -Infinity;
  // groundStats (village/house.js): a grid no coarser than 1.5 m over the piece.
  const nu = Math.max(2, Math.ceil(v.l / 1.5)), nv = Math.max(2, Math.ceil(v.w / 1.5));
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const h = ground(...world((i / nu - .5) * v.l, (j / nv - .5) * v.w));
    if (h < min) min = h; if (h > max) max = h;
  }
  const board = v.kind === 'board';
  const base = (ha + hb) / 2 + Math.max(0, (max - min) * .25);
  const roll = (rnd() - .5) * .08;
  const y0 = -v.h * (board ? .2 : .35);
  return { x: v.x, z: v.z, angle: v.angle, base, tilt, roll, y0, top: y0 + v.h, board, l: v.l, w: v.w, h: v.h };
}

// Piece-local point (lx along it, ly up, lz across) -> world [x, y, z], as the drawn box: the
// context matrix T(x, base, z) RY(-angle) times RZ(tilt) RX(roll).
export function poseToWorld(p, lx, ly, lz) {
  const cr = Math.cos(p.roll), sr = Math.sin(p.roll), ct = Math.cos(p.tilt), st = Math.sin(p.tilt);
  const y1 = ly * cr - lz * sr, z1 = ly * sr + lz * cr;
  const x2 = lx * ct - y1 * st, y2 = lx * st + y1 * ct;
  const ca = Math.cos(p.angle), sa = Math.sin(p.angle);
  return [p.x + x2 * ca - z1 * sa, p.base + y2, p.z + x2 * sa + z1 * ca];
}

const smooth = t => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
// Smooth noise along the outline (arc length in metres), 0..1, seeded per piece.
function outlineNoise(seed) {
  const r = i => ((Math.imul(seed ^ (i * 0x9e3779b1), 2654435761) >>> 0) / 4294967296) * Math.PI * 2;
  const p1 = r(1), p2 = r(2), p3 = r(3);
  return s => .5 + .28 * Math.sin(s * 2.6 + p1) + .18 * Math.sin(s * 4.1 + p2) + .06 * Math.sin(s * 1.3 + p3);
}

// Outline of the piece: points along the rectangle (half sizes A along, B across) every ~step
// metres, corners as one point with a diagonal outward step. -> [{ u, v, nu, nv, s }] (s arc length).
function outline(A, B, step) {
  const pts = [];
  let s = 0;
  const side = (u0, v0, u1, v1, nu, nv) => {
    const len = Math.hypot(u1 - u0, v1 - v0), n = Math.max(1, Math.round(len / step));
    for (let i = 0; i < n; i++) { const t = i / n; pts.push({ u: u0 + (u1 - u0) * t, v: v0 + (v1 - v0) * t, nu, nv, s: s + len * t }); }
    s += len;
  };
  // A corner is one point whose outside spokes run out diagonally (a rounded corner).
  const corner = (u, v, a0) => { const a = a0 + Math.PI / 4; pts.push({ u, v, nu: Math.cos(a) * Math.SQRT2, nv: Math.sin(a) * Math.SQRT2, s }); };
  // Counter-clockwise in (u, v): +v side from +A to -A, then -u side, -v side, +u side.
  corner(A, B, 0); side(A, B, -A, B, 0, 1);
  corner(-A, B, Math.PI / 2); side(-A, B, -A, -B, -1, 0);
  corner(-A, -B, Math.PI); side(-A, -B, A, -B, 0, -1);
  corner(A, -B, Math.PI * 1.5); side(A, -B, A, B, 1, 0);
  // Each side starts at its corner: keep the corner's diagonal spoke only.
  const same = (a, b) => Math.abs(a.u - b.u) + Math.abs(a.v - b.v) < 1e-9;
  return pts.filter((p, i) => !(i > 0 && same(pts[i - 1], p)));
}

// buried: a piece lower than this is buried, no bare spots, its drift wider (no straight edge).
export const DRAPE = Object.freeze({ depth: [.025, .045], bare: .2, bareDrop: .03, rimSink: .015, step: 1, buried: .08 });

// Snow drape over one lying piece: { positions (x, y, z), indices, bounds }. ground: the height the
// piece lies on (verge.js); drawn: the height of the drawn terrain mesh (terrain.js
// drawnGroundHeight), which the drift meets and runs under.
export function vergeDrape(p, ground, seed, drawn = ground) {
  const A = p.l / 2, B = p.w / 2, pts = outline(A, B, DRAPE.step), n = pts.length;
  const noise = outlineNoise(seed), depthNoise = outlineNoise(seed ^ 0x5bd1e995);
  // Inset of the inner ring: a bare edge drops right at the edge (no strip of the top shows).
  const inner = -Math.min(.012, B * .5);
  // Rings: inner (on the top, inset), the edge, then two outside the edge to the rim, at a share of
  // the drift width m of that point.
  const OUT = [.5, 1];
  const positions = [], indices = [];
  const topAt = (u, v) => poseToWorld(p, Math.max(-A, Math.min(A, u)), p.top, Math.max(-B, Math.min(B, v)));
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const push = (x, y, z) => {
    positions.push(x, y, z);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    return positions.length / 3 - 1;
  };
  // Centre: the middle of the top under the mean depth.
  const centre = topAt(0, 0), dMean = (DRAPE.depth[0] + DRAPE.depth[1]) / 2;
  const ci = push(centre[0], centre[1] + dMean, centre[2]);
  const rings = [], buried = p.h < DRAPE.buried;
  for (const q of pts) {
    const drift = noise(q.s), bare = !buried && drift < DRAPE.bare, d = DRAPE.depth[0] + (DRAPE.depth[1] - DRAPE.depth[0]) * smooth(depthNoise(q.s));
    const ring = [];
    // Inner ring: on the top, inset from the edge.
    const iu = Math.max(-(A + inner), Math.min(A + inner, q.u + q.nu * inner)), iv = Math.max(-(B + inner), Math.min(B + inner, q.v + q.nv * inner));
    const ti = topAt(iu, iv);
    ring.push(push(ti[0], ti[1] + d, ti[2]));
    // Edge: drifted over (the snow rounds the edge) or bare (the side shows a few centimetres).
    const te = topAt(q.u, q.v);
    const edge = bare ? te[1] - DRAPE.bareDrop : te[1] + d * .75;
    ring.push(push(te[0], edge, te[2]));
    // Outside: the drift falls to the ground over m metres, wider where it drifts and where the
    // piece stands higher, and runs under the terrain at the rim.
    const rise = Math.max(0, te[1] - drawn(te[0], te[2]));
    const m = bare ? .25 + 2 * rise : (buried ? .6 + .5 * drift : .35 + .4 * drift) + 2.5 * rise;
    for (const t of OUT) {
      const [wx, , wz] = poseToWorld(p, q.u + q.nu * t * m, p.top, q.v + q.nv * t * m);
      const g = drawn(wx, wz);
      // A smooth drift: level at the edge, meeting the ground tangentially (no crisp contour).
      const y = t === 1 ? g - DRAPE.rimSink : g + (Math.max(edge, g) - g) * (1 - smooth(t));
      ring.push(push(wx, y, wz));
    }
    rings.push(ring);
  }
  // Fan over the top, then quads ring to ring (counter-clockwise seen from above: +y up).
  for (let k = 0; k < n; k++) {
    const a = rings[k], b = rings[(k + 1) % n];
    indices.push(ci, b[0], a[0]);
    for (let j = 0; j < a.length - 1; j++) indices.push(a[j], b[j], b[j + 1], a[j], b[j + 1], a[j + 1]);
  }
  return { positions, indices, bounds: { x0, z0, x1, z1 } };
}

// Bare top face of a piece as two triangles (summer walk surface).
export function topFace(p) {
  const A = p.l / 2, B = p.w / 2, c = [[-A, -B], [A, -B], [A, B], [-A, B]].map(([u, v]) => poseToWorld(p, u, p.top, v));
  const positions = c.flat();
  const xs = c.map(q => q[0]), zs = c.map(q => q[2]);
  return { positions, indices: [0, 2, 1, 0, 3, 2], bounds: { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) } };
}

// Lying pieces of the main-street plots with their poses (the random streams as verge.js uses them).
export function lyingPieces(plots, ground, randomGenerator) {
  const out = [];
  for (const plot of plots) for (const v of plot.verge || []) {
    if (!LYING.has(v.kind)) continue;
    out.push({ v, pose: slabPose(v, ground, randomGenerator(v.seed)) });
  }
  return out;
}

// What is drawn on top of each lying piece: the snow drape in winter, the bare top in summer.
export function vergeTops(plots, ground, randomGenerator, { winter, drawn = ground }) {
  return lyingPieces(plots, ground, randomGenerator).map(({ v, pose }) => (winter ? vergeDrape(pose, ground, v.seed, drawn) : topFace(pose)));
}

// Is (x, z) on a lying piece (lyingPieces poses), within margin metres of its outline? (Old trails
// take no print there: snow/prints.js oldTrailPrints skip.)
export function pieceMask(pieces, margin = .05) {
  const list = pieces.map(({ pose: p }) => ({ x: p.x, z: p.z, ca: Math.cos(p.angle), sa: Math.sin(p.angle), A: p.l / 2 + margin, B: p.w / 2 + margin, R: Math.hypot(p.l, p.w) / 2 + margin }));
  return (x, z) => list.some(q => {
    const dx = x - q.x, dz = z - q.z;
    if (dx * dx + dz * dz > q.R * q.R) return false;
    return Math.abs(dx * q.ca + dz * q.sa) < q.A && Math.abs(-dx * q.sa + dz * q.ca) < q.B;
  });
}
