// Lane pilot: one vehicle driving a seeded random route over the lane graph (graph/laneGraph.js),
// right-hand traffic. Pure, no three.js. The route is a queue of polyline pieces: a stretch of
// one lane (edge, dir), a junction connector, or a turn round where the road ends (dead end or
// portal at the tile border; turn.js: a multi-point turn with reversing that keeps the footprint
// inside the road), so the vehicle never leaves the graph and never jumps. On lanes and connectors
// the front axle runs on the pieces and the rear axle trails one wheelbase behind on the same
// pieces, so the body (centre between the axles, heading rear -> front) turns smoothly through every
// joint; on a turn piece the rear axle runs on its samples and the body follows their heading.
// state.speed is signed (negative while reversing); state.travel is the signed wheel travel.
// Speed: cruise by surface, capped by curvature and by the piece (connectors, U-turns) with a
// braking curve over the road ahead; stops in front of obstacles in its corridor and never moves
// into them. Fixed internal step: advance(dt) and fastForward(t) give the same states.
import { sampleLane, nextEdges, connector, connectorTrim } from '../graph/laneGraph.js';
import { randomGenerator } from '../../geo.js';
import { planTurn, turnSamples, sampleTurn } from './turn.js';

const KMH = 1 / 3.6;
export const PILOT = Object.freeze({
  step: 1 / 60,
  cruise: Object.freeze({ asphalt: 25 * KMH, dirt: 15 * KMH }),
  turnSpeed: 9 * KMH, // connectors that turn
  through: 15 * KMH, // connectors that go almost straight on
  minCurve: 8 * KMH, // curvature caps never go below this
  latAccel: 1, accel: 1.2, jerk: 3, brake: 2, hardBrake: 6,
  // Emergency stop for a point obstacle that appears too close to stop for at hardBrake before
  // obstacle.gap (a dog jumping in front): up to `emergencyBrake` m/s², aiming at obstacle.minGap.
  emergencyBrake: 8.5,
  wheelbase: 2.38, overhang: .86, halfWidth: .9,
  // Obstacles: looked for at least `look` metres past the front bumper (further when faster),
  // inside `lateral` metres of clearance beside the body; the bumper stops `gap` metres short of
  // them, never closer than `minGap`, and waits `hold` seconds after they leave the corridor.
  obstacle: Object.freeze({ look: 8, lateral: 1.5, gap: 2, minGap: .3, brake: 3, hold: .8 }),
  // Point obstacles flagged `slow` (people, animals) closer than `lateral` metres beside the body or
  // the road ahead: pass them at no more than `speed`, braking toward it over the road ahead.
  slow: Object.freeze({ lateral: 3, speed: 10 * KMH }),
  // Other vehicles: bumper gap `gap` plus `headway` seconds, never closer than minGap, `turningGap`
  // more behind one turning round; their footprint counts when within our half-width + lateral.
  follow: Object.freeze({ gap: 5, headway: 1.2, minGap: 1, turningGap: 7, lateral: .25 }),
  // Oncoming vehicle within `look` m: keep right by up to `max` m (inside road edge + turn.slack),
  // shifting at `rate` m/s; an oncoming footprint blocks only within our half-width + `lateral`.
  pass: Object.freeze({ look: 35, max: .6, rate: .6, lateral: .1 }),
  id: undefined, // own id in shared obstacle lists (skipped)
  // Footprint (blockers, gaps, turn planning), centred between the axles. Dead ends whose turn needs
  // more than turn.maxMoves moves are avoided when the junction offers another way.
  footprint: Object.freeze({ halfLength: 2.2, halfWidth: 1.0 }),
  // Turning round: rear axle radius at full lock (null: wheelbase / tan 40 deg), footprint slack beyond
  // the road edge, planning margin, speed, braking towards a gear change, pause there; endGap: the
  // footprint keeps this far from the end node (null: the free-end fade of the drawn road, paths.js).
  turn: Object.freeze({ radius: null, slack: .3, margin: .08, cap: 2, brake: 1.2, pause: .6, endGap: null, maxMoves: 7 }),
  steerRate: 1.6, // front wheels turn at most this fast (rad/s)
  turnAngle: .35, // connectors turning more than this (rad) count as turns
  ahead: 45, // route kept queued past the front axle (m)
});

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
// Integer hash (seeds 1, 2, 3 ... must not start the LCG of geo.js on nearly equal states).
// Emergency deceleration (m/s²) for speed v and `room` metres to the obstacle's minimum gap: what stops
// there, at least hardBrake, at most emergencyBrake (beyond that the never-closer clamp holds).
export function emergencyDecel(v, room, C = PILOT) {
  if (!(v > 0)) return 0;
  return room > .01 ? Math.max(C.hardBrake, Math.min(C.emergencyBrake, v * v / (2 * room))) : C.emergencyBrake;
}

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

// Oriented rectangles {x, z, h (heading), l, w (half length, half width)} overlap (separating axes).
export function rectsOverlap(A, B) {
  const ax = [[Math.sin(A.h), Math.cos(A.h)], [Math.cos(A.h), -Math.sin(A.h)]];
  const bx = [[Math.sin(B.h), Math.cos(B.h)], [Math.cos(B.h), -Math.sin(B.h)]];
  const dx = B.x - A.x, dz = B.z - A.z;
  for (const [nx, nz] of [...ax, ...bx]) {
    const ra = A.l * Math.abs(ax[0][0] * nx + ax[0][1] * nz) + A.w * Math.abs(ax[1][0] * nx + ax[1][1] * nz);
    const rb = B.l * Math.abs(bx[0][0] * nx + bx[0][1] * nz) + B.w * Math.abs(bx[1][0] * nx + bx[1][1] * nz);
    if (Math.abs(dx * nx + dz * nz) > ra + rb) return false;
  }
  return true;
}

// ----------------------------------------------------------------- pilot ----

const piecesLength = pieces => pieces.reduce((s, p) => s + p.length, 0);

// graph: buildLaneGraph result. start: {edge, dir, s} (s along the lane from its entry node).
// seed: route choices. config: PILOT overrides.
export function createLanePilot(graph, { seed = 1, start, config = {} } = {}) {
  const C = {
    ...PILOT, ...config, obstacle: { ...PILOT.obstacle, ...config.obstacle }, slow: { ...PILOT.slow, ...config.slow },
    footprint: { ...PILOT.footprint, ...config.footprint }, turn: { ...PILOT.turn, ...config.turn }, follow: { ...PILOT.follow, ...config.follow }, pass: { ...PILOT.pass, ...config.pass },
  };
  const turnRadius = C.turn.radius ?? C.wheelbase / Math.tan(40 * Math.PI / 180);
  let random, pieces, cur, u, steps, acc, pause = 0, shift = 0, shiftVel = 0, wantShift = false;
  const state = { x: 0, z: 0, heading: 0, speed: 0, accel: 0, odometer: 0, travel: 0, gear: 1, shift: 0, steer: 0, curvature: 0, braking: false, emergency: false, blocked: false, blockedBy: null, slowing: false, hold: 0, cls: 'asphalt' };
  const turnPlans = new Map();

  // Turn plan of an edge's end (same for both ends: it depends on the width only).
  function turnPlan(edge) {
    if (!turnPlans.has(edge.width)) {
      const dims = { wheelbase: C.wheelbase, ...C.footprint };
      let plan = { ok: false };
      // Always some plan: widen the corridor if a road were too narrow for the footprint.
      for (let extra = 0; !plan.ok && extra < 4; extra += .25)
        plan = planTurn({ lo: edge.laneOffset, W: edge.width / 2 + C.turn.slack - C.turn.margin + extra, dims, radius: turnRadius });
      turnPlans.set(edge.width, plan);
    }
    return turnPlans.get(edge.width);
  }
  // Front axle chainage where the turn starts: the footprint's forward reach ends endGap short of the node.
  const turnStart = edge => edge.length - (C.turn.endGap ?? Math.max(3, edge.width * .8)) - turnPlan(edge).reachX + C.wheelbase;

  function cruise(cls) { return C.cruise[cls] ?? C.cruise.dirt; }
  function curveCap(k) { return Math.max(C.minCurve, Math.sqrt(C.latAccel / Math.max(Math.abs(k), 1e-4))); }

  // Lane piece of (edge, dir) from s0 with its way out chosen now (so the lane knows where it ends).
  function lanePiece(edgeId, dir, s0) {
    const edge = graph.edges[edgeId];
    const options = nextEdges(graph, edgeId, dir);
    let forward = options.filter(o => !(o.edge === edgeId && o.dir !== dir));
    // Long vehicles keep off dead ends that would need a long shuffle to turn round.
    const easy = forward.filter(o => {
      const e = graph.edges[o.edge];
      return !graph.nodes[o.dir === 'fwd' ? e.b : e.a].deadEnd || turnPlan(e).moves.length <= C.turn.maxMoves;
    });
    if (easy.length) forward = easy;
    let exit, s1;
    if (forward.length) {
      const pick = forward[Math.floor(random() * forward.length)];
      const trim = connectorTrim(edge);
      exit = { kind: 'connector', edge: pick.edge, dir: pick.dir, turn: pick.turn };
      s1 = edge.length - trim;
    } else {
      // Dead end or portal: turn round on this edge.
      exit = { kind: 'turn', edge: edgeId, dir: dir === 'fwd' ? 'bwd' : 'fwd' };
      s1 = turnStart(edge);
    }
    s1 = Math.max(s0, Math.min(edge.length, s1));
    const piece = laneSlice(edge, dir, s0, s1);
    piece.exit = exit; piece.cap = cruise(edge.cls);
    return piece;
  }

  function appendNext() {
    const last = pieces[pieces.length - 1];
    if (last.kind !== 'lane') {
      const piece = lanePiece(last.next.edge, last.next.dir, last.next.s);
      piece.startU = last.next.startU ?? 0;
      pieces.push(piece);
      return;
    }
    const exit = last.exit, edge = graph.edges[last.edge];
    if (exit.kind === 'connector') {
      const c = connector(graph, last.edge, last.dir, exit.edge, exit.dir);
      const e1 = graph.edges[exit.edge];
      const a = sampleLane(edge, last.dir, c.fromS), b = sampleLane(e1, exit.dir, c.toS);
      const piece = makePiece(c.pts, { kind: 'connector', h0: a.heading, h1: b.heading, turn: exit.turn });
      piece.cap = Math.min(cruise(edge.cls), cruise(e1.cls), Math.abs(exit.turn) > C.turnAngle ? C.turnSpeed : C.through);
      piece.next = { edge: exit.edge, dir: exit.dir, s: c.toS };
      piece.node = last.dir === 'fwd' ? edge.b : edge.a; piece.fromCls = edge.cls; piece.toCls = e1.cls;
      pieces.push(piece);
    } else {
      // Rear axle where the front axle reaches the end of the lane piece, and the body heading then.
      const plan = turnPlan(edge), wb = C.wheelbase, i = pieces.length - 1;
      const front = pointOn(i, last.length), rear = pointOn(i, last.length - wb);
      const start = { x: rear.x, z: rear.z, heading: headingOf(front.x - rear.x, front.z - rear.z) };
      // Join the opposite lane with the rear axle a few metres back towards the road (forward S).
      const xJoin = plan.end.x - plan.exit;
      const s = Math.max(0, Math.min(edge.length - wb - 1, edge.length - (last.s1 - wb + xJoin)));
      const lead = laneSlice(edge, exit.dir, s, Math.min(edge.length, s + wb + 1));
      const p0 = samplePiece(lead, 0), p1 = samplePiece(lead, wb);
      const join = { x: p0.x, z: p0.z, heading: headingOf(p1.x - p0.x, p1.z - p0.z) };
      const piece = { kind: 'turn', ...turnSamples(plan, start, join, { wheelbase: wb }), cap: C.turn.cap, cls: edge.cls, edge: edge.id, fromDir: last.dir };
      piece.curv = piece.cum.map(() => 0);
      piece.next = { edge: exit.edge, dir: exit.dir, s, startU: wb };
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
  function pointAt(d) { return pointOn(cur, u + d); }
  // Point v metres into piece i (walking into the neighbouring pieces past its ends).
  function pointOn(i, v) {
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
      if (piece.kind === 'turn') break;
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

  // Obstacles ahead on the route. Two kinds: points {x, z, r, slow?} (the player, people, animals),
  // stopped for `obstacle.gap` metres short in a wide corridor (slow ones are also passed slowly);
  // and other vehicles' footprints {box: true, x, z, heading, halfLength, halfWidth, speed, id,
  // turning}, followed in a narrow corridor (oncoming lanes pass). -> {point, who, car, lead, slow}
  // free distances from the front bumper (Infinity: none), the nearest point obstacle in the way,
  // the leader's speed along this heading.
  const scan = [];
  function obstacleGaps(obstacles) {
    const res = { point: Infinity, who: null, car: Infinity, lead: 0, turning: false, slow: Infinity };
    wantShift = false;
    if (!obstacles?.length) return res;
    const O = C.obstacle, F = C.follow, bumper = C.overhang, fx = Math.sin(state.heading), fz = Math.cos(state.heading);
    const v = Math.max(0, state.speed);
    const reach = bumper + Math.max(O.look, O.gap + v * v / (2 * O.brake) + 1, F.gap + v * F.headway + v * v / (2 * C.brake) + 2);
    const halfL = C.wheelbase / 2 + C.overhang;
    let scanned = false;
    for (const o of obstacles) {
      if (o.id !== undefined && o.id === C.id) continue;
      const dx = o.x - state.x, dz = o.z - state.z, far = o.box ? o.halfLength + 1 : (o.r ?? 0);
      if (dx * dx + dz * dz > (reach + halfL + far + 2) ** 2) continue;
      const along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      const oncoming = o.box && Math.cos(o.heading - state.heading) < -.5;
      if (oncoming && along > 0 && along < C.pass.look && side < C.footprint.halfWidth + o.halfWidth + .8) wantShift = true;
      if (!o.box) {
        const r = o.r ?? 0;
        // Touching the body (any side): no move at all.
        if (Math.abs(along) <= halfL + r + O.minGap && side <= C.halfWidth + r + O.minGap && along > -halfL * .5) { res.point = 0; res.who = o; continue; }
      } else if (boxesTouch(o, .3) && along > 0) { res.car = 0; res.lead = 0; continue; }
      if (!scanned) {
        // Route points from just behind the bumper to the reach, once per step.
        scan.length = 0;
        for (let d = bumper - .5; d <= reach; d += .25) scan.push(pointAt(d));
        scanned = true;
      }
      if (!o.box) {
        const r = o.r ?? 0, corridor = C.halfWidth + O.lateral + r, slowLimit = o.slow ? C.halfWidth + C.slow.lateral + r : -1;
        let inside = false, prev = Infinity, slowSeen = false;
        for (let i = 0; i < scan.length; i++) {
          const p = scan[i], d = bumper - .5 + i * .25, dist = Math.hypot(o.x - p.x, o.z - p.z);
          if (!slowSeen && dist <= slowLimit) {
            // Beside the body or ahead: pass slowly (the first scan point near it is enough).
            slowSeen = true;
            const ahead = d + (o.x - p.x) * Math.sin(p.heading) + (o.z - p.z) * Math.cos(p.heading);
            if (ahead >= -C.wheelbase - bumper - r) res.slow = Math.min(res.slow, Math.max(0, ahead - bumper - r));
          }
          if (dist <= corridor) inside = true;
          if (inside && dist > prev) break;
          prev = dist;
          if (inside) {
            // Beside or behind the bumper: not in the way (the body check above covers contact).
            const ahead = d + (o.x - p.x) * Math.sin(p.heading) + (o.z - p.z) * Math.cos(p.heading);
            if (ahead >= bumper - .25 && Math.max(0, ahead - bumper - r) < res.point) { res.point = Math.max(0, ahead - bumper - r); res.who = o; }
          }
        }
      } else {
        // First route point whose distance to the footprint is under our half-width plus clearance.
        // Oncoming: passes when clear by C.pass.lateral, counting our shift to the right.
        const ofx = Math.sin(o.heading), ofz = Math.cos(o.heading);
        const limit = C.footprint.halfWidth + (oncoming ? Math.max(0, C.pass.lateral - shift) : F.lateral);
        for (let i = 0; i < scan.length; i++) {
          const p = scan[i], qx = p.x - o.x, qz = p.z - o.z;
          const a = Math.max(0, Math.abs(qx * ofx + qz * ofz) - o.halfLength), b = Math.max(0, Math.abs(qx * ofz - qz * ofx) - o.halfWidth);
          if (a * a + b * b > limit * limit) continue;
          const d = bumper - .5 + i * .25;
          if (d < bumper - .25) break; // beside us (contact is the check above)
          const gap = Math.max(0, d - bumper);
          if (gap < res.car) {
            res.car = gap;
            res.lead = Math.max(0, (o.speed ?? 0) * Math.cos(o.heading - p.heading));
            res.turning = !!o.turning;
          }
          break;
        }
      }
    }
    return res;
  }

  // Our footprint grown by margin overlaps the box (separating axes of two rectangles).
  function boxesTouch(o, margin) {
    const A = { x: state.x, z: state.z, h: state.heading, l: C.footprint.halfLength + margin, w: C.footprint.halfWidth + margin };
    const B = { x: o.x, z: o.z, h: o.heading, l: o.halfLength, w: o.halfWidth };
    return rectsOverlap(A, B);
  }

  function pose(snap = false, yaw = 0) {
    const front = pointAt(0), rear = pointAt(-C.wheelbase);
    state.heading = headingOf(front.x - rear.x, front.z - rear.z);
    // Keeping right for oncoming traffic: offset to the right of the route, yawed while shifting.
    state.x = (front.x + rear.x) / 2 - Math.cos(state.heading) * shift; state.z = (front.z + rear.z) / 2 + Math.sin(state.heading) * shift;
    state.heading = wrap(state.heading + yaw); state.shift = shift;
    state.curvature = front.curvature;
    // Front wheels point along the route at the front axle.
    steerTo(Math.max(-.6, Math.min(.6, wrap(front.heading - state.heading))), snap);
    state.cls = front.piece.cls ?? state.cls;
  }

  function steerTo(target, snap = false) {
    const m = C.steerRate * C.step;
    state.steer = snap ? target : state.steer + Math.max(-m, Math.min(m, target - state.steer));
  }

  // Body on a turn piece: rear axle on the samples, centre half a wheelbase ahead along the heading.
  function turnPose() {
    const p = sampleTurn(pieces[cur], u);
    state.heading = wrap(p.heading);
    state.x = p.x + Math.sin(p.heading) * C.wheelbase / 2; state.z = p.z + Math.cos(p.heading) * C.wheelbase / 2;
    state.curvature = 0;
    steerTo(p.steer);
    return p;
  }

  // Next gear change on the turn piece after u (Infinity: none, the piece ends forward).
  function nextCusp() {
    for (const c of pieces[cur].cusps) if (c > u + 1e-9) return c;
    return Infinity;
  }

  // Obstacles on the side the car is moving to (gear): free distance from that end of the
  // footprint (Infinity if none). Points within the footprint's width plus clearance; vehicle boxes
  // the footprint would touch when shifted up to 2 m that way.
  function turnGap(obstacles, gear) {
    const { halfLength, halfWidth } = C.footprint, O = C.obstacle;
    const fx = Math.sin(state.heading), fz = Math.cos(state.heading);
    let best = Infinity;
    for (const o of obstacles ?? []) {
      if (o.id !== undefined && o.id === C.id) continue;
      const r = o.r ?? 0, dx = o.x - state.x, dz = o.z - state.z;
      if (dx * dx + dz * dz > (halfLength + O.look + (o.halfLength ?? r) + 2) ** 2) continue;
      if (o.box) {
        if ((dx * fx + dz * fz) * gear <= 0) continue;
        for (let k = 0; k <= 4; k++) {
          const A = { x: state.x + fx * gear * k * .5, z: state.z + fz * gear * k * .5, h: state.heading, l: halfLength + .1, w: halfWidth + .1 };
          if (rectsOverlap(A, { x: o.x, z: o.z, h: o.heading, l: o.halfLength, w: o.halfWidth })) { best = Math.min(best, Math.max(0, (k - 1) * .5)); break; }
        }
        continue;
      }
      const along = (dx * fx + dz * fz) * gear, side = Math.abs(dx * fz - dz * fx);
      if (side > halfWidth + r + .5 || along < -halfLength * .5 || along > halfLength + r + O.look) continue;
      best = Math.min(best, Math.max(0, along - halfLength - r));
    }
    return best;
  }

  function turnSubstep(h, obstacles) {
    const piece = pieces[cur], T = C.turn, O = C.obstacle;
    const gear = sampleTurn(piece, u + 1e-6).gear, cusp = nextCusp(), toStop = Math.min(cusp, piece.length + 1e3) - u;
    let v = Math.abs(state.speed), target = Math.min(piece.cap, Math.sqrt(2 * T.brake * Math.max(0, toStop)) + .1);
    const gap = turnGap(obstacles, gear);
    state.blocked = gap < Infinity; state.blockedBy = null; state.slowing = false;
    if (state.blocked) target = Math.min(target, gap > O.minGap + .5 ? Math.sqrt(2 * O.brake * (gap - O.minGap - .5)) : 0);
    if (pause > 0) { pause = Math.max(0, pause - h); target = 0; }
    const a = target >= v ? Math.min(C.accel, (target - v) / h) : -Math.min(C.hardBrake, (v - target) / h);
    v = Math.max(0, v + a * h);
    let move = Math.min(v * h, toStop);
    if (gap < Infinity) move = Math.min(move, Math.max(0, gap - O.minGap));
    if (move >= toStop - 1e-9 && cusp < Infinity) { move = toStop; v = 0; pause = T.pause; }
    state.accel = a * gear; state.gear = gear; state.speed = v * gear;
    state.braking = a < -.3 || (v < .05 && target < .05);
    state.waiting = state.blocked && v < .05;
    u += move; state.odometer += move; state.travel += move * gear;
    if (u > piece.length) {
      u -= piece.length; cur++;
      u += pieces[cur].startU ?? 0;
      state.gear = 1;
      pose();
    } else turnPose();
  }

  // ctl: {stop} free distance from the front bumper to a stop line (junction yield; Infinity: none).
  function substep(h, obstacles, ctl) {
    fill();
    if (pieces[cur].kind === 'turn') { turnSubstep(h, obstacles); steps++; return; }
    const g = obstacleGaps(obstacles), O = C.obstacle, F = C.follow, v = state.speed;
    let target = roadCap(), brake = C.brake * 1.5, hard = Infinity;
    const limit = (room, decel) => {
      // Speed that still stops in `room` braking at `decel`; braking harder when already too fast.
      const vMax = room > 0 ? Math.sqrt(2 * decel * room) : 0;
      if (vMax < target) {
        target = vMax;
        brake = Math.max(brake, room > .01 ? Math.min(C.hardBrake, Math.max(C.brake, v * v / (2 * room))) : C.hardBrake);
      }
    };
    state.blocked = g.point < Infinity;
    state.blockedBy = g.who;
    if (g.slow < Infinity) {
      const S = C.slow.speed, vSlow = Math.sqrt(S * S + 2 * C.brake * Math.max(0, g.slow - 2));
      if (vSlow < target) target = vSlow;
    }
    state.slowing = g.slow < Infinity;
    state.emergency = false;
    if (state.blocked) {
      state.hold = O.hold;
      limit(g.point - O.gap, O.brake);
      hard = Math.min(hard, g.point - O.minGap);
      // Too close to stop at hardBrake before the gap: brake as hard as it takes for minGap.
      const room = g.point - O.gap;
      if (v > .5 && (room <= .01 || v * v / (2 * room) > C.hardBrake)) {
        brake = Math.max(brake, emergencyDecel(v, g.point - O.minGap, C));
        state.emergency = true;
      }
    } else if (state.hold > 0) {
      state.hold = Math.max(0, state.hold - h);
      if (v < .05) target = 0;
    }
    if (g.car < Infinity) {
      // Following: bumper gap F.gap plus F.headway seconds (more behind a car turning round, which
      // reverses), never closer than F.minGap.
      const gap = g.car - (g.turning ? F.turningGap : 0), room = gap - F.gap;
      const vFollow = room > 0 ? Math.min(g.lead + room / F.headway, Math.sqrt(g.lead * g.lead + 2 * C.brake * room)) : 0;
      if (vFollow < target) {
        target = vFollow;
        if (room < v * v / (2 * C.brake * 1.5)) brake = Math.max(brake, room > .01 ? Math.min(C.hardBrake, v * v / (2 * room)) : C.hardBrake);
      }
      hard = Math.min(hard, g.car - F.minGap);
    }
    const stop = ctl?.stop ?? Infinity;
    if (stop < Infinity) { limit(stop, C.brake); hard = Math.min(hard, stop); }
    // Speeding up is jerk limited (smooth pull away); braking follows the braking curves at once.
    let a;
    if (target >= v) a = Math.min(C.accel, Math.max(0, state.accel) + C.jerk * h, (target - v) / h);
    else a = -Math.min(brake, (v - target) / h);
    state.accel = a;
    state.speed = Math.max(0, v + a * h);
    let move = state.speed * h;
    if (hard < Infinity) move = Math.min(move, Math.max(0, hard));
    if (hard <= 0) state.speed = 0;
    state.braking = a < -.3 || (state.speed < .05 && target < .05);
    state.waiting = state.speed < .05 && target < .05;
    u += move; state.odometer += move; state.travel += move; state.gear = 1;
    while (u > pieces[cur].length && cur < pieces.length - 1) { u -= pieces[cur].length; cur++; u += pieces[cur].startU ?? 0; }
    // Shift right for oncoming traffic on lanes (back to the lane before a turn round or junction).
    const piece = pieces[cur], P = C.pass;
    let room = 0;
    if (piece.kind === 'lane' && piece.length - u > 25) {
      const e = graph.edges[piece.edge];
      room = Math.max(0, Math.min(P.max, e.width / 2 - e.laneOffset - C.footprint.halfWidth + C.turn.slack));
    }
    // Smooth lateral motion: the shift speed eases towards the goal (no heading snaps).
    const goal = wantShift ? room : 0, vMax = P.rate * Math.max(.2, Math.min(1, state.speed / 3));
    const want = Math.max(-vMax, Math.min(vMax, (goal - shift) * 1.5));
    shiftVel += Math.max(-.8 * h, Math.min(.8 * h, want - shiftVel));
    shift = Math.max(0, shift + shiftVel * h);
    if (shift === 0 && shiftVel < 0) shiftVel = 0;
    if (pieces[cur].kind === 'turn') turnPose(); else pose(false, state.speed > .3 ? -Math.max(-.15, Math.min(.15, Math.atan2(shiftVel, state.speed))) : 0);
    steps++;
  }

  function place({ edge, dir, s }) {
    random = random ?? randomGenerator(mixSeed(seed));
    const e = graph.edges[edge];
    // Keep clear of the far end so the first lane piece has room before its connector or turn.
    s = Math.max(0, Math.min(s, turnStart(e) - 2));
    const back = Math.min(s, C.wheelbase + 8);
    pieces = [lanePiece(edge, dir, s - back)];
    cur = 0; u = back; pause = 0; shift = 0; shiftVel = 0;
    Object.assign(state, { speed: 0, accel: 0, gear: 1, hold: 0, blocked: false, blockedBy: null, slowing: false, braking: false, cls: e.cls });
    fill(); pose(true);
  }

  const pilot = {
    state,
    get time() { return steps * C.step; },
    get piece() { return pieces[cur]; },
    get pieceU() { return u; },
    // Route pieces from the current one on (inspection, tests).
    get route() { return pieces.slice(cur); },
    // Real time step: runs whole internal steps, keeps the remainder.
    advance(dt, obstacles = [], ctl = null) {
      if (!(dt > 0)) return state;
      acc += dt;
      while (acc >= C.step - 1e-9) { substep(C.step, obstacles, ctl); acc -= C.step; }
      return state;
    },
    // One internal step (the fleet steps all its pilots together).
    tick(obstacles = [], ctl = null) { substep(C.step, obstacles, ctl); return state; },
    // Runs until the simulated time reaches t seconds (absolute, from creation or respawn).
    fastForward(t, obstacles = []) {
      const target = Math.round(t / C.step);
      while (steps < target) substep(C.step, obstacles);
      return state;
    },
    // The footprint as an obstacle box for other vehicles (one object, refreshed on each call).
    box() {
      return Object.assign(boxOut, { x: state.x, z: state.z, heading: state.heading, speed: Math.abs(state.speed), turning: pieces[cur].kind === 'turn' });
    },
    // Turn round at the end of the current lane piece: {edge, dir, dist (front bumper to where the
    // turn starts), clear (metres before that point the turn's footprint may use, exit S included)}.
    turnAhead() {
      const piece = pieces[cur];
      if (piece.kind !== 'lane' || piece.exit?.kind !== 'turn') return null;
      const plan = turnPlan(graph.edges[piece.edge]);
      const clear = Math.max(0, plan.exit - plan.end.x) + C.wheelbase + 2 * C.footprint.halfLength;
      return { edge: piece.edge, dir: piece.dir, dist: piece.length - u - C.overhang, clear };
    },
    // Next junction of the route whose connector is not yet behind the rear bumper:
    // {node, dist (front bumper to the connector start; <= 0: inside), turn, fromCls, toCls,
    // heading (on the way in), x, z (connector start)} or null (none within maxDist, or a turn first).
    junction(maxDist = 40) {
      const length = 2 * C.footprint.halfLength;
      let i = cur, base = -(u + C.overhang);
      while (i > 0 && base > -length) { i--; base -= pieces[i].length; }
      for (; i < pieces.length && base <= maxDist; base += pieces[i].length, i++) {
        const piece = pieces[i];
        if (piece.kind === 'turn' && i >= cur) return null;
        if (piece.kind !== 'connector' || base + piece.length < -length) continue;
        return { node: piece.node, dist: base, turn: piece.turn, fromCls: piece.fromCls, toCls: piece.toCls, heading: piece.heads[0], x: piece.pts[0][0], z: piece.pts[0][1] };
      }
      return null;
    },
    // Explicit teleport to a lane point (the only jump the pilot ever makes); time restarts at 0.
    respawn(at) { place(at); steps = 0; acc = 0; return state; },
    // Point along the route d metres from the front axle (tests, debugging).
    pointAt,
    config: C,
  };
  const boxOut = { box: true, id: C.id, halfLength: C.footprint.halfLength, halfWidth: C.footprint.halfWidth };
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
