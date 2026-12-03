// Turning round where a road ends (dead end, portal at the tile border) inside the road corridor.
// Pure, no three.js. Rear-axle kinematics: the body heading is the tangent of the rear axle path,
// the front axle is one wheelbase ahead along it. The turn is: a short forward S to the right edge,
// then moves at full lock (forward left, reverse right, forward left ...), each until the footprint
// would leave the corridor, until the car faces back (one move on the wide main street, three on a
// 7 m road, more on a 5 m track), then a forward S onto the opposite lane.
//
// Plan frame: origin at the rear axle where the turn starts (on the right lane), x forward along
// the road, y to the left, heading phi from +x towards +y (left positive, as the world heading of
// lanePilot.js). The road axis is the line y = lo; the footprint corners keep |y - lo| <= W.

// dims: {wheelbase, halfLength, halfWidth} (footprint centred between the axles).
// -> footprint corner offsets from the rear axle [forward, left].
export function footprintCorners({ wheelbase, halfLength, halfWidth }) {
  const f = wheelbase / 2 + halfLength, b = wheelbase / 2 - halfLength;
  return [[f, halfWidth], [f, -halfWidth], [b, halfWidth], [b, -halfWidth]];
}

// Corners of the footprint at rear axle pose (x, y, phi) in a frame where phi turns x towards y.
export function cornersAt(corners, x, y, phi) {
  const c = Math.cos(phi), s = Math.sin(phi);
  return corners.map(([f, l]) => [x + f * c - l * s, y + f * s + l * c]);
}

// Exact step along a circular arc: k dphi per metre travelled (either gear), d signed distance
// (negative: reversing along the heading).
function arcStep(x, y, phi, k, d) {
  const turn = k * Math.abs(d), chord = Math.abs(turn) > 1e-9 ? 2 * Math.sin(turn / 2) / k : Math.abs(d);
  const h = phi + turn / 2, sg = Math.sign(d);
  return [x + Math.cos(h) * chord * sg, y + Math.sin(h) * chord * sg, phi + turn];
}

// Moves at full lock from (x0, y0, 0) until phi = pi. -> {moves: [{gear, k, length}], end, ok}
// (k: dphi per metre travelled, always +1/radius: forward left and reverse right both turn left)
export function planMoves({ lo, W, dims, radius, x0 = 0, y0 = 0, step = .05, maxMoves = 11 }) {
  const corners = footprintCorners(dims), k = 1 / radius;
  const fits = (x, y, phi) => cornersAt(corners, x, y, phi).every(([, cy]) => Math.abs(cy - lo) <= W);
  let x = x0, y = y0, phi = 0;
  const moves = [];
  for (let m = 0; m < maxMoves && phi < Math.PI - 1e-9; m++) {
    const gear = m % 2 ? -1 : 1;
    let length = 0;
    for (;;) {
      const ds = Math.min(step, (Math.PI - phi) / k); // the last step lands exactly on pi
      if (ds <= 1e-12) break;
      const next = arcStep(x, y, phi, k, gear * ds);
      if (!fits(...next)) break;
      [x, y, phi] = next; length += ds;
    }
    if (length < 1e-9) break;
    moves.push({ gear, k, length });
  }
  return { moves, end: { x, y, phi }, ok: phi >= Math.PI - 1e-9 };
}

// Best turn for a lane offset and corridor: a forward S from the lane (y = 0) to y0 near the right
// edge, the moves, a forward S back onto the opposite lane (y = 2 lo); every footprint corner stays in
// the corridor. Picks the fewest moves, then the shortest. -> {y0, lead, moves, end, exit (length of
// the exit S along -x), reachX (largest x of any footprint corner), ok}
export function planTurn({ lo, W, dims, radius, step = .05, maxMoves = 11 }) {
  const corners = footprintCorners(dims);
  const fitsS = (a, b) => [a, ...bezierS(a, b, .1)].every(p => cornersAt(corners, p.z, p.x, p.heading).every(([, cy]) => Math.abs(cy - lo) <= W));
  // Plan-frame pose {x, y, phi} as the {x, z, heading} of bezierS (x <-> y swapped keeps the heading).
  const P = (x, y, phi) => ({ x: y, z: x, heading: phi });
  let best = null;
  const edge = Math.min(0, lo - W + dims.halfWidth);
  for (let y0 = edge; y0 <= 1e-9; y0 += .05) {
    const lead = [3, 4, 5, 6, 8, 10].find(L => Math.abs(y0) < 1e-9 || fitsS(P(0, 0, 0), P(L, y0, 0)));
    if (lead === undefined) continue;
    const p = planMoves({ lo, W, dims, radius, x0: lead, y0, step, maxMoves });
    if (!p.ok) continue;
    const dy = 2 * lo - p.end.y;
    const exit = [6, 8, 10, 12, 15, 18, 22].map(L => Math.max(L, 2.5 * Math.abs(dy))).find(L => fitsS(P(p.end.x, p.end.y, Math.PI), P(p.end.x - L, 2 * lo, Math.PI)));
    if (exit === undefined) continue;
    const total = p.moves.reduce((s, m) => s + m.length, 0) + lead + exit;
    if (!best || p.moves.length < best.moves.length || (p.moves.length === best.moves.length && total < best.total - 1e-9))
      best = { y0, lead, exit, ...p, total };
  }
  if (!best) return { ok: false };
  // Forward reach of the footprint over the moves (the S parts stay behind them).
  let x = best.lead, y = best.y0, phi = 0, reachX = -Infinity;
  const track = () => { for (const [cx] of cornersAt(corners, x, y, phi)) reachX = Math.max(reachX, cx); };
  track();
  for (const mv of best.moves) {
    const n = Math.ceil(mv.length / step);
    for (let j = 0; j < n; j++) { [x, y, phi] = arcStep(x, y, phi, mv.k, mv.gear * mv.length / n); track(); }
  }
  return { ...best, reachX };
}

// Cubic Bezier S from pose a to pose b ({x, z, heading} in the world): points and tangent headings,
// the first point excluded.
function bezierS(a, b, step) {
  const d = Math.hypot(b.x - a.x, b.z - a.z), k = d / 3;
  const c1 = [a.x + Math.sin(a.heading) * k, a.z + Math.cos(a.heading) * k], c2 = [b.x - Math.sin(b.heading) * k, b.z - Math.cos(b.heading) * k];
  const n = Math.max(4, Math.ceil(d / step)), out = [];
  for (let j = 1; j <= n; j++) {
    const t = j / n, w0 = (1 - t) ** 3, w1 = 3 * t * (1 - t) ** 2, w2 = 3 * t * t * (1 - t), w3 = t ** 3;
    const a0 = 3 * (1 - t) ** 2, a1 = 6 * t * (1 - t), a2 = 3 * t * t;
    const tx = a0 * (c1[0] - a.x) + a1 * (c2[0] - c1[0]) + a2 * (b.x - c2[0]);
    const tz = a0 * (c1[1] - a.z) + a1 * (c2[1] - c1[1]) + a2 * (b.z - c2[1]);
    out.push({ x: w0 * a.x + w1 * c1[0] + w2 * c2[0] + w3 * b.x, z: w0 * a.z + w1 * c1[1] + w2 * c2[1] + w3 * b.z, heading: j === n ? b.heading : Math.atan2(tx, tz) });
  }
  return out;
}

// Rear-axle samples of a planned turn from the world rear axle pose `start` {x, z, heading} onto
// `join` {x, z, heading} (rear axle on the opposite lane). -> {pts: [[x, z]], heads (unwrapped),
// gears, steers, cum, cusps (arc lengths where the gear flips), length, endPlan: {x, y} (plan frame)}
export function turnSamples(plan, start, join, { wheelbase, step = .1 }) {
  const fx = Math.sin(start.heading), fz = Math.cos(start.heading), lx = fz, lz = -fx;
  const toWorld = (x, y, phi) => ({ x: start.x + fx * x + lx * y, z: start.z + fz * x + lz * y, heading: start.heading + phi });
  const pts = [[start.x, start.z]], heads = [start.heading], gears = [1], steers = [0], cum = [0], cusps = [];
  let s = 0;
  const add = (p, gear) => {
    const prev = pts[pts.length - 1], h0 = heads[heads.length - 1];
    s += Math.hypot(p.x - prev[0], p.z - prev[1]);
    pts.push([p.x, p.z]); heads.push(h0 + Math.atan2(Math.sin(p.heading - h0), Math.cos(p.heading - h0)));
    gears.push(gear); steers.push(0); cum.push(s);
  };
  // Lead S to the right edge (forward), then the moves.
  for (const p of bezierS(start, toWorld(plan.lead, plan.y0, 0), step)) add(p, 1);
  let x = plan.lead, y = plan.y0, phi = 0;
  plan.moves.forEach((mv, i) => {
    if (i) cusps.push(s);
    const n = Math.max(1, Math.ceil(mv.length / step));
    for (let j = 0; j < n; j++) { [x, y, phi] = arcStep(x, y, phi, mv.k, mv.gear * mv.length / n); add(toWorld(x, y, phi), mv.gear); }
  });
  if (plan.moves[plan.moves.length - 1]?.gear < 0) cusps.push(s);
  const end = toWorld(x, y, phi);
  for (const p of bezierS(end, join, step)) add(p, 1);
  // Steering from the heading change per metre of the rear axle (signed by the gear).
  for (let i = 1; i < pts.length; i++) {
    const a = i - 1, b = Math.min(pts.length - 1, i + 1), ds = cum[b] - cum[a];
    const sameGear = gears[a] === gears[i] && gears[b] === gears[i];
    const k = ds > 1e-6 && sameGear ? (heads[b] - heads[a]) / ds : 0;
    steers[i] = sameGear ? Math.atan(wheelbase * k * gears[i]) : steers[i - 1];
  }
  steers[0] = steers[1] ?? 0;
  return { pts, heads, gears, steers, cum, cusps, length: s, endPlan: { x, y } };
}

// Rear-axle pose at arc length u of turn samples: {x, z, heading, gear, steer}.
export function sampleTurn(t, u) {
  const { pts, heads, cum } = t, n = pts.length - 1;
  const c = Math.max(0, Math.min(t.length, u));
  let lo = 0, hi = n;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= c) lo = mid; else hi = mid; }
  const f = (c - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  return {
    x: pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, z: pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f,
    heading: heads[lo] + (heads[hi] - heads[lo]) * f, gear: t.gears[hi], steer: t.steers[lo] + (t.steers[hi] - t.steers[lo]) * f,
  };
}
