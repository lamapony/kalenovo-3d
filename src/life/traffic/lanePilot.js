// Lane pilot: one vehicle driving a seeded random route over the lane graph (graph/laneGraph.js),
// right-hand traffic. Pure, no three.js. The route is a queue of polyline pieces: a stretch of
// one lane (edge, dir), a junction connector, or a U-turn bulb where the road ends (dead end or
// portal at the tile border), so the vehicle never leaves the graph and never jumps. The front
// axle runs on the pieces; the rear axle trails one wheelbase behind on the same pieces, so the
// body (centre between the axles, heading rear -> front) turns smoothly through every joint.
// Speed: cruise by surface, capped by curvature and by the piece (connectors, U-turns) with a
// braking curve over the road ahead; stops in front of obstacles in its corridor and never moves
// into them. Fixed internal step: advance(dt) and fastForward(t) give the same states.
import { sampleLane, nextEdges, connector, connectorTrim } from '../graph/laneGraph.js';
import { randomGenerator } from '../../geo.js';

const KMH = 1 / 3.6;
export const PILOT = Object.freeze({
  step: 1 / 60,
  cruise: Object.freeze({ asphalt: 25 * KMH, dirt: 15 * KMH }),
  turn: 9 * KMH, // connectors that turn, U-turns
  through: 15 * KMH, // connectors that go almost straight on
  minCurve: 8 * KMH, // curvature caps never go below this
  latAccel: 1, accel: 1.2, jerk: 3, brake: 2, hardBrake: 6,
  wheelbase: 2.38, overhang: .86, halfWidth: .9,
  // Obstacles: looked for at least `look` metres past the front bumper (further when faster),
  // inside `lateral` metres of clearance beside the body; the bumper stops `gap` metres short of
  // them, never closer than `minGap`, and waits `hold` seconds after they leave the corridor.
  obstacle: Object.freeze({ look: 8, lateral: 1.5, gap: 2, minGap: .3, brake: 3, hold: .8 }),
  uturnRadius: 4.5,
  turnAngle: .35, // connectors turning more than this (rad) count as turns
  ahead: 45, // route kept queued past the front axle (m)
});

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
// Integer hash (seeds 1, 2, 3 ... must not start the LCG of geo.js on nearly equal states).
export function mixSeed(seed, salt = 0) {
  let h = ((seed >>> 0) ^ salt) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return h >>> 0 || 1;
}
const headingOf = (dx, dz) => Math.atan2(dx, dz);

// ---------------------------------------------------------------- pieces ----

// Polyline piece with arc length, vertex headings (central differences) and signed curvature.
export function makePiece(pts, props = {}) {
  const clean = pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-6);
  if (clean.length < 2) clean.push(clean[0].slice());
  const n = clean.length, cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]));
  const seg = i => headingOf(clean[i + 1][0] - clean[i][0], clean[i + 1][1] - clean[i][1]);
  const heads = clean.map((_, i) => {
    if (i === 0) return props.h0 ?? seg(0);
    if (i === n - 1) return props.h1 ?? seg(n - 2);
    return seg(i - 1) + wrap(seg(i) - seg(i - 1)) / 2;
  });
  const curv = clean.map((_, i) => (i === 0 || i === n - 1 ? 0
    : wrap(seg(i) - seg(i - 1)) / Math.max(.05, (cum[i + 1] - cum[i - 1]) / 2)));
  curv[0] = curv[Math.min(1, n - 1)]; curv[n - 1] = curv[Math.max(0, n - 2)];
  return { ...props, pts: clean, cum, heads, curv, length: cum[n - 1] };
}

// Point of a piece at arc length u (clamped): {x, z, heading, curvature}.
export function samplePiece(piece, u) {
  const { pts, cum, heads, curv } = piece, n = pts.length - 1;
  const c = Math.max(0, Math.min(piece.length, u));
  let lo = 0, hi = n;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= c) lo = mid; else hi = mid; }
  const t = (c - cum[lo]) / ((cum[hi] - cum[lo]) || 1), a = pts[lo], b = pts[hi];
  return {
    x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t,
    heading: wrap(heads[lo] + wrap(heads[hi] - heads[lo]) * t),
    curvature: curv[lo] + (curv[hi] - curv[lo]) * t,
  };
}

// Lane points of (edge, dir) between axis chainages s0 < s1 (sampleLane's parametrisation).
export function laneSlice(edge, dir, s0, s1) {
  const lane = edge.lanes[dir], f0 = s0 / edge.ds, f1 = s1 / edge.ds;
  const a = sampleLane(edge, dir, s0), b = sampleLane(edge, dir, s1), pts = [[a.x, a.z]];
  for (let i = Math.floor(f0) + 1; i < f1 - 1e-6; i++) if (i > f0 + 1e-6) pts.push(lane[i]);
  pts.push([b.x, b.z]);
  return makePiece(pts, { kind: 'lane', edge: edge.id, dir, s0, s1, cls: edge.cls, h0: a.heading, h1: b.heading });
}

// U-turn bulb from pose a to pose b (b heading opposite, b offset to the left of a): a short arc
// right, a wide arc left, a short arc right (radius R). Its forward reach is uturnReach(w, R).
export function uturnAngle(w, R) { return Math.acos(Math.max(-1, Math.min(1, (w + 2 * R) / (4 * R)))); }
export const uturnReach = (w, R) => 2 * R * Math.sin(uturnAngle(w, R)) + R;

export function uturnPiece(a, b, R = PILOT.uturnRadius) {
  const fx = Math.sin(a.heading), fz = Math.cos(a.heading), lx = fz, lz = -fx; // forward, left
  const w = Math.max(.5, (b.x - a.x) * lx + (b.z - a.z) * lz);
  const alpha = uturnAngle(w, R);
  const raw = [];
  let px = 0, pl = 0, h = 0; // forward, left, heading (left positive) in a's frame
  const arc = (turn, radius) => {
    const n = Math.max(2, Math.ceil(Math.abs(turn) * radius / .5)), sgn = Math.sign(turn);
    const cx = px - Math.sin(h) * radius * sgn, cl = pl + Math.cos(h) * radius * sgn;
    for (let k = 1; k <= n; k++) {
      const hk = h + turn * k / n;
      raw.push([cx + Math.sin(hk) * radius * sgn, cl - Math.cos(hk) * radius * sgn]);
    }
    px = raw[raw.length - 1][0]; pl = raw[raw.length - 1][1]; h += turn;
  };
  raw.push([0, 0]);
  arc(-alpha, R); arc(Math.PI + 2 * alpha, R); arc(-alpha, R);
  // Into world space; the small miss at the end (lanes not exactly parallel) fades in along the bulb.
  const end = [a.x + fx * px + lx * pl, a.z + fz * px + lz * pl], miss = [b.x - end[0], b.z - end[1]];
  const pts = raw.map(([f, l], i) => {
    const t = i / (raw.length - 1), s = t * t * (3 - 2 * t);
    return [a.x + fx * f + lx * l + miss[0] * s, a.z + fz * f + lz * l + miss[1] * s];
  });
  return makePiece(pts, { kind: 'uturn', h0: a.heading, h1: b.heading });
}

// ----------------------------------------------------------------- pilot ----

const piecesLength = pieces => pieces.reduce((s, p) => s + p.length, 0);

// graph: buildLaneGraph result. start: {edge, dir, s} (s along the lane from its entry node).
// seed: route choices. config: PILOT overrides.
export function createLanePilot(graph, { seed = 1, start, config = {} } = {}) {
  const C = { ...PILOT, ...config, obstacle: { ...PILOT.obstacle, ...config.obstacle } };
  let random, pieces, cur, u, steps, acc;
  const state = { x: 0, z: 0, heading: 0, speed: 0, accel: 0, odometer: 0, steer: 0, curvature: 0, braking: false, blocked: false, hold: 0, cls: 'asphalt' };

  function cruise(cls) { return C.cruise[cls] ?? C.cruise.dirt; }
  function curveCap(k) { return Math.max(C.minCurve, Math.sqrt(C.latAccel / Math.max(Math.abs(k), 1e-4))); }

  // Lane piece of (edge, dir) from s0 with its way out chosen now (so the lane knows where it ends).
  function lanePiece(edgeId, dir, s0) {
    const edge = graph.edges[edgeId];
    const options = nextEdges(graph, edgeId, dir);
    const forward = options.filter(o => !(o.edge === edgeId && o.dir !== dir));
    let exit, s1;
    if (forward.length) {
      const pick = forward[Math.floor(random() * forward.length)];
      const trim = connectorTrim(edge);
      exit = { kind: 'connector', edge: pick.edge, dir: pick.dir, turn: pick.turn };
      s1 = edge.length - trim;
    } else {
      // Dead end or portal: turn round on this edge, the bulb ending one metre short of the node.
      const w = 2 * edge.laneOffset;
      exit = { kind: 'uturn', edge: edgeId, dir: dir === 'fwd' ? 'bwd' : 'fwd' };
      s1 = edge.length - uturnReach(w, C.uturnRadius) - 1;
    }
    s1 = Math.max(s0, Math.min(edge.length, s1));
    const piece = laneSlice(edge, dir, s0, s1);
    piece.exit = exit; piece.cap = cruise(edge.cls);
    return piece;
  }

  function appendNext() {
    const last = pieces[pieces.length - 1];
    if (last.kind !== 'lane') {
      pieces.push(lanePiece(last.next.edge, last.next.dir, last.next.s));
      return;
    }
    const exit = last.exit, edge = graph.edges[last.edge];
    if (exit.kind === 'connector') {
      const c = connector(graph, last.edge, last.dir, exit.edge, exit.dir);
      const e1 = graph.edges[exit.edge];
      const a = sampleLane(edge, last.dir, c.fromS), b = sampleLane(e1, exit.dir, c.toS);
      const piece = makePiece(c.pts, { kind: 'connector', h0: a.heading, h1: b.heading, turn: exit.turn });
      piece.cap = Math.min(cruise(edge.cls), cruise(e1.cls), Math.abs(exit.turn) > C.turnAngle ? C.turn : C.through);
      piece.next = { edge: exit.edge, dir: exit.dir, s: c.toS };
      pieces.push(piece);
    } else {
      const a = sampleLane(edge, last.dir, last.s1), s = edge.length - last.s1;
      const b = sampleLane(edge, exit.dir, s);
      const piece = uturnPiece(a, b, C.uturnRadius);
      piece.cap = Math.min(cruise(edge.cls), C.turn);
      piece.next = { edge: exit.edge, dir: exit.dir, s };
      pieces.push(piece);
    }
  }

  function fill() {
    let k = 0;
    while (piecesLength(pieces.slice(cur)) - u < C.ahead && k++ < 64) appendNext();
    // Drop pieces well behind the rear axle.
    while (cur > 0 && piecesLength(pieces.slice(1, cur)) + u > C.wheelbase + C.overhang + 2) { pieces.shift(); cur--; }
  }

  // Point d metres from the front axle along the route (d < 0 behind; before the first piece the
  // route is extended straight back).
  function pointAt(d) {
    let i = cur, v = u + d;
    while (v < 0 && i > 0) { i--; v += pieces[i].length; }
    while (v > pieces[i].length && i < pieces.length - 1) { v -= pieces[i].length; i++; }
    const p = samplePiece(pieces[i], v);
    if (v < 0) { p.x += Math.sin(p.heading) * v; p.z += Math.cos(p.heading) * v; }
    return { ...p, piece: pieces[i] };
  }

  // Speed allowed now by the road ahead (curvature at every vertex, piece caps from where each
  // piece starts) with a comfortable braking curve.
  function roadCap() {
    const reach = Math.max(25, state.speed * state.speed / (2 * C.brake) + 8);
    const front = pointAt(0);
    let cap = Math.min(pieces[cur].cap, curveCap(front.curvature)), base = -u;
    for (let i = cur; i < pieces.length && base < reach; i++) {
      const piece = pieces[i];
      if (i > cur) cap = Math.min(cap, Math.sqrt(piece.cap * piece.cap + 2 * C.brake * base));
      for (let j = 0; j < piece.cum.length; j++) {
        const d = base + piece.cum[j];
        if (d <= 0 || d > reach) continue;
        const local = Math.min(piece.cap, curveCap(piece.curv[j]));
        cap = Math.min(cap, Math.sqrt(local * local + 2 * C.brake * d));
      }
      base += piece.length;
    }
    // The body spans the wheelbase: keep the cap of the piece under the rear axle too.
    return Math.min(cap, pointAt(-C.wheelbase).piece.cap ?? cap);
  }

  // Free distance from the front bumper to the nearest obstacle in the corridor ahead (Infinity if
  // none). obstacles: [{x, z, r}]
  function obstacleGap(obstacles) {
    if (!obstacles?.length) return Infinity;
    const O = C.obstacle, bumper = C.overhang, fx = Math.sin(state.heading), fz = Math.cos(state.heading);
    const reach = bumper + Math.max(O.look, O.gap + state.speed * state.speed / (2 * O.brake) + 1);
    let best = Infinity;
    for (const o of obstacles) {
      const r = o.r ?? 0, corridor = C.halfWidth + O.lateral + r;
      // Touching the body (any side): no move at all.
      const dx = o.x - state.x, dz = o.z - state.z;
      const along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      const halfL = C.wheelbase / 2 + C.overhang;
      if (Math.abs(along) <= halfL + r + O.minGap && side <= C.halfWidth + r + O.minGap) {
        if (along > -halfL * .5) { best = Math.min(best, 0); continue; }
      }
      let inside = false, prev = Infinity;
      for (let d = bumper - .5; d <= reach; d += .25) {
        const p = pointAt(d), dist = Math.hypot(o.x - p.x, o.z - p.z);
        if (dist <= corridor) inside = true;
        if (inside && dist > prev) break;
        prev = dist;
        if (inside) {
          // Beside or behind the bumper: not in the way (the body check above covers contact).
          const ahead = d + (o.x - p.x) * Math.sin(p.heading) + (o.z - p.z) * Math.cos(p.heading);
          if (ahead >= bumper - .25) best = Math.min(best, Math.max(0, ahead - bumper - r));
        }
      }
    }
    return best;
  }

  function pose() {
    const front = pointAt(0), rear = pointAt(-C.wheelbase);
    state.x = (front.x + rear.x) / 2; state.z = (front.z + rear.z) / 2;
    state.heading = headingOf(front.x - rear.x, front.z - rear.z);
    state.curvature = front.curvature;
    // Front wheels point along the route at the front axle.
    state.steer = Math.max(-.6, Math.min(.6, wrap(front.heading - state.heading)));
    state.cls = front.piece.cls ?? state.cls;
  }

  function substep(h, obstacles) {
    fill();
    const gap = obstacleGap(obstacles), O = C.obstacle;
    let target = roadCap(), brake = C.brake * 1.5;
    state.blocked = gap < Infinity;
    if (state.blocked) {
      state.hold = O.hold;
      const room = gap - O.gap;
      const vObs = room > 0 ? Math.sqrt(2 * O.brake * room) : 0;
      if (vObs < target) {
        target = vObs;
        brake = room > .01 ? Math.min(C.hardBrake, Math.max(C.brake, state.speed * state.speed / (2 * room))) : C.hardBrake;
      }
    } else if (state.hold > 0) {
      state.hold = Math.max(0, state.hold - h);
      if (state.speed < .05) target = 0;
    }
    // Speeding up is jerk limited (smooth pull away); braking follows the braking curves at once.
    let a;
    if (target >= state.speed) a = Math.min(C.accel, Math.max(0, state.accel) + C.jerk * h, (target - state.speed) / h);
    else a = -Math.min(brake, (state.speed - target) / h);
    state.accel = a;
    state.speed = Math.max(0, state.speed + a * h);
    let move = state.speed * h;
    if (gap < Infinity) move = Math.min(move, Math.max(0, gap - O.minGap));
    if (gap <= O.minGap) state.speed = 0;
    state.braking = a < -.3 || (state.speed < .05 && target < .05);
    u += move; state.odometer += move;
    while (u > pieces[cur].length && cur < pieces.length - 1) { u -= pieces[cur].length; cur++; }
    pose();
    steps++;
  }

  function place({ edge, dir, s }) {
    random = random ?? randomGenerator(mixSeed(seed));
    const e = graph.edges[edge];
    // Keep clear of the far end so the first lane piece has room before its connector or U-turn.
    s = Math.max(0, Math.min(s, e.length - uturnReach(2 * e.laneOffset, C.uturnRadius) - 2));
    const back = Math.min(s, C.wheelbase + 8);
    pieces = [lanePiece(edge, dir, s - back)];
    cur = 0; u = back;
    Object.assign(state, { speed: 0, accel: 0, hold: 0, blocked: false, braking: false, cls: e.cls });
    fill(); pose();
  }

  const pilot = {
    state,
    get time() { return steps * C.step; },
    get piece() { return pieces[cur]; },
    get pieceU() { return u; },
    // Route pieces from the current one on (inspection, tests).
    get route() { return pieces.slice(cur); },
    // Real time step: runs whole internal steps, keeps the remainder.
    advance(dt, obstacles = []) {
      if (!(dt > 0)) return state;
      acc += dt;
      while (acc >= C.step - 1e-9) { substep(C.step, obstacles); acc -= C.step; }
      return state;
    },
    // Runs until the simulated time reaches t seconds (absolute, from creation or respawn).
    fastForward(t, obstacles = []) {
      const target = Math.round(t / C.step);
      while (steps < target) substep(C.step, obstacles);
      return state;
    },
    // Explicit teleport to a lane point (the only jump the pilot ever makes); time restarts at 0.
    respawn(at) { place(at); steps = 0; acc = 0; return state; },
    // Point along the route d metres from the front axle (tests, debugging).
    pointAt,
    config: C,
  };
  steps = 0; acc = 0;
  place(start ?? { edge: 0, dir: 'fwd', s: Math.min(10, graph.edges[0].length / 2) });
  return pilot;
}

// Start on `edge`, `dir`, `s` metres in (all optional); with only a seed: deterministic pick among
// the given candidates [{edge, dir, s}] (or anywhere on the graph).
export function seededStart(graph, seed, candidates = null) {
  const random = randomGenerator(mixSeed(seed, 0x9e3779b9));
  if (candidates?.length) return candidates[Math.floor(random() * candidates.length)];
  const edge = graph.edges[Math.floor(random() * graph.edges.length)];
  return { edge: edge.id, dir: random() < .5 ? 'fwd' : 'bwd', s: edge.length * (.2 + .6 * random()) };
}

// Lane points of the named street `near`..`far` metres from a viewpoint (x, z looking along unit
// (fx, fz)) and within `angle` radians of its line of sight (in view); the seed picks the travel
// direction (away from or towards the viewer, both when only one exists) and the point.
// -> {edge, dir, s, away} or null.
export function startAhead(graph, { x, z, fx, fz }, seed, { name, near = 40, far = 90, angle = .75 } = {}) {
  const random = randomGenerator(mixSeed(seed, 0x5bd1e995));
  const found = { away: [], towards: [] };
  for (const edge of graph.edges) {
    if (name && edge.name !== name) continue;
    for (const dir of ['fwd', 'bwd']) for (let s = 0; s <= edge.length; s += 2) {
      const p = sampleLane(edge, dir, s), dx = p.x - x, dz = p.z - z;
      const along = dx * fx + dz * fz, d = Math.hypot(dx, dz);
      if (d < near || d > far || Math.atan2(Math.abs(dx * fz - dz * fx), along) > angle) continue;
      const away = Math.sin(p.heading) * fx + Math.cos(p.heading) * fz > 0;
      found[away ? 'away' : 'towards'].push({ edge: edge.id, dir, s, away });
    }
  }
  const pickAway = random() < .5;
  const list = found[pickAway ? 'away' : 'towards'].length ? found[pickAway ? 'away' : 'towards'] : found[pickAway ? 'towards' : 'away'];
  return list.length ? list[Math.floor(random() * list.length)] : null;
}
