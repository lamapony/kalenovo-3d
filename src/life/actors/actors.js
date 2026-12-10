// People and animals of the life layer: seeded agents on one fixed step. Pure, no three.js.
// There are no pavements in the village, so walkers keep to the verge strip beyond each road edge
// (KINDS verge: 1.5..4 m for people) along the lane graph's road axes, wander from edge to edge at
// junctions (sometimes taking the far side, so crossing the road), turn round at dead ends and the
// tile border, and now and then cross mid-edge. Every move goes through the player's collision step
// (playerMove.js stepMovement with the house rects and fence segments), so nobody walks into a
// house or through a fence; a walker that gets stuck turns round.
// - People: adults, children (run bursts, a little zigzag), grandmothers (slow, many stops) and a
//   comic tipsy walker (wobbly path and sway). They stop and stand, and two that meet chat a while
//   face to face (never on the road).
// - Cows: herds of 3 to 5, a leader walking slowly along verges and sometimes in the road (a cow may
//   stand in the road; cars wait and honk) and followers keeping a loose cluster; they graze (head
//   down) in between.
// - Village dogs: trot and walk the verges, sniff, lie down.
// Cars: before stepping onto a road an actor waits while a moving car is near or arriving soon;
// nobody ever steps into a car footprint (dynamic blocker), and the cars get every actor as a point
// obstacle (obstacles: {x, z, r, slow, honk}). An actor a car has been waiting for steps off the road
// (a cow only after several seconds of honking). Spawn and despawn happen only outside visible(x, z):
// new actors appear 90..220 m from the player, leave beyond 270 m. The first frame shows some
// people, the first herd and a dog in the start view.
// Reactions to the player dog (reactions.js): hear(x, z) queues a bark for the next step (people turn
// to it, some wave or step aside; cows trot to the far verge; village dogs bark back, an entry in
// `events`, and trot over); a walking person the player comes close to stops and watches it.
import { stepMovement, createFenceIndex } from '../../playerMove.js';
import { randomGenerator } from '../../geo.js';
import { inFootprint } from '../vehicles/pose.js';
import { mixSeed } from '../traffic/lanePilot.js';
import { nearestOnGraph } from '../graph/laneGraph.js';
import { viewCone } from '../traffic/traffic.js';
import { createPointHash, createRectIndex, createRoadIndex } from './space.js';
import { KINDS, PEOPLE_ORDER, PAINTS, HEADWEAR, COW_PAINTS, DOG_PAINTS } from './kinds.js';
import { REACT, personHears, attending, lookYaw, waveEnvelope, stepAwayTarget, sideOf, fleeSide, dogHears, barkPose } from './reactions.js';

export const ACTORS = Object.freeze({
  step: 1 / 30, cycle: 8, // fixed step (s); spawn / despawn check every `cycle` steps
  near: 90, far: 220, despawn: 270, spacing: 12, // respawn ring around the player, spacing to others
  candidateStep: 6, endGap: 9, portalGap: 6, deadGap: 4, look: 2,
  stuck: 1.2, wait: 25, chatRange: 2.4, chatCool: 60,
  // Standing in front of a car that waits for it this long (s), an actor leaves the road.
  yieldAfter: Object.freeze({ cow: [6, 12], dog: [2, 4], person: [1, 2] }),
});

const DOG_STATES = { trot: [6, 15], walk: [5, 12], sniff: [2, 6], lie: [15, 40] };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (v, target, tau, dt) => v + (target - v) * (1 - Math.exp(-dt / tau));

// Axis point of an edge at chainage s with the unit tangent a -> b.
function axisAt(e, s, out) {
  const n = e.pts.length - 1, f = clamp(s / e.ds, 0, n), i = Math.min(n - 1, Math.floor(f)), t = f - i;
  const p = e.pts[i], q = e.pts[i + 1], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
  out.x = p[0] + dx * t; out.z = p[1] + dz * t; out.tx = dx / l; out.tz = dz / l;
  return out;
}
// Verge point: side +1 left of a -> b, off metres from the axis.
export function vergeAt(e, s, side, off, out = {}) {
  axisAt(e, s, out);
  out.x += out.tz * side * off; out.z -= out.tx * side * off;
  return out;
}

// graph: lane graph; rects: house rects; fences: fence segments [{a, b}]; ground(x, z): the drawn
// surface; counts: actorCounts(); view: {x, z, fx, fz} start view; visible(x, z) before the first
// camera (default viewCone(view)); cars: initial vehicles to keep clear of at spawn; limit: half size of the walkable square.
export function createActors({ graph, rects = [], fences = [], ground = () => 0, seed = 1, counts = { people: 0, dogs: 0, herds: [] }, view = null, visible = null, cars: initialCars = [], limit = 1e4, config = ACTORS } = {}) {
  const C = { ...ACTORS, ...config };
  const H = C.step;
  const edges = graph?.edges ?? [], nodes = graph?.nodes ?? [];
  const houses = createRectIndex(rects), fenceIndex = createFenceIndex(fences), roads = createRoadIndex(graph);
  const hash = createPointHash(8);
  const random = randomGenerator(mixSeed(seed, 0x5eed7a));
  const startVisible = visible ?? (view ? viewCone(view) : () => false);
  const blockedPoint = (x, z, m) => houses.blocked(x, z, m);
  const tmp = {}, tmp2 = {}, near = [];
  let steps = 0, acc = 0, cars = initialCars, player = null;

  const CAR_MARGIN = .15;
  function carBlocked(x, z, r) {
    const m = r + CAR_MARGIN;
    for (const v of cars) if (inFootprint(x, z, v.pilot.state, m, v.type.footprint)) return true;
    return false;
  }
  // A moving car near (x, z) or arriving soon.
  function carDanger(x, z, nearM, eta) {
    for (const v of cars) {
      const s = v.pilot.state, sp = Math.abs(s.speed);
      if (sp < .4) continue;
      const dx = x - s.x, dz = z - s.z, d = Math.hypot(dx, dz);
      if (d < nearM) return true;
      const fx = Math.sin(s.heading) * Math.sign(s.speed), fz = Math.cos(s.heading) * Math.sign(s.speed);
      const along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      if (along > 0 && side < 8 && along / sp < eta) return true;
    }
    return false;
  }
  const spawnCarBlocked = (x, z, K) => carBlocked(x, z, K.r) || (roads.depth(x, z) > -.3 && carDanger(x, z, K.carNear, K.carEta));

  // Spawn candidates: verge points 2.5 m beyond the road edge, outside houses and on the road side
  // of every fence.
  const candidates = [];
  for (const e of edges) {
    const hw = e.width / 2;
    for (let s = 8; s <= e.length - 8; s += C.candidateStep) for (const side of [1, -1]) {
      const a = axisAt(e, s, {}), p = vergeAt(e, s, side, hw + 2.5, {});
      if (Math.abs(p.x) > limit - 2 || Math.abs(p.z) > limit - 2) continue;
      if (houses.blocked(p.x, p.z, .8) || fenceIndex.blockedMove(a.x, a.z, p.x, p.z, .55)) continue;
      let clear = true;
      for (let k = 1; k < 4 && clear; k++) clear = !houses.blocked(lerp(a.x, p.x, k / 4), lerp(a.z, p.z, k / 4), .3);
      if (clear) candidates.push({ x: p.x, z: p.z, edge: e.id, s, side });
    }
  }

  const actors = [];
  let serial = 0;
  const pick = (r, list) => list[Math.floor(r() * list.length) % list.length];
  const range = (r, [a, b]) => a + (b - a) * r();

  function initRoute(a, c, K) {
    a.verge = range(a.rnd, K.verge);
    a.route = { edge: c.edge, s: c.s, dir: a.rnd() < .5 ? 1 : -1, side: c.side, off: 0 };
    a.route.off = edges[c.edge].width / 2 + a.verge;
    const p = vergeAt(edges[c.edge], c.s, c.side, a.route.off, tmp);
    // Keep the candidate point when the verge point is not reachable from it or sits on a car.
    const carHit = spawnCarBlocked(p.x, p.z, K);
    const ok = !houses.blocked(p.x, p.z, K.r + .1) && !fenceIndex.blockedMove(c.x, c.z, p.x, p.z, K.r) && !carHit;
    if (carHit) { a.verge = 2.5; a.route.off = edges[c.edge].width / 2 + a.verge; }
    place(a, ok ? p.x : c.x, ok ? p.z : c.z, routeHeading(a));
    a.link = null;
  }
  function routeHeading(a) {
    const R = a.route, t = axisAt(edges[R.edge], R.s, tmp2);
    return Math.atan2(t.tx * R.dir, t.tz * R.dir);
  }
  function place(a, x, z, heading) {
    Object.assign(a, { x, z, heading, px: x, pz: z, ph: heading, speed: 0, stuck: 0, jumped: true });
    a.y = a.py = ground(x, z);
  }

  function makeActor(kind, extra = {}) {
    const id = serial++, K = KINDS[kind], rnd = randomGenerator(mixSeed(seed, 0xac70 + id * 7919));
    const a = {
      id, kind, K, rnd, r: K.r, x: 0, z: 0, y: 0, px: 0, pz: 0, py: 0, heading: 0, ph: 0, speed: 0, cruise: range(rnd, K.speed),
      scale: range(rnd, K.scale), state: 'walk', timer: range(rnd, [3, 12]), nextStop: K.stop ? range(rnd, K.stop[0]) : 0,
      nextCross: K.recross * (.5 + rnd()), route: null, link: null, verge: 2, lat: 0, stuck: 0, waited: 0, chatCool: range(rnd, [5, 30]),
      partner: null, phase: rnd(), amount: 0, run: 0, trot: 0, sniff: 0, lie: 0, wag: .15, jaw: 0, pitch: 0, roll: 0, t: rnd() * 100, jumped: true,
      obstacle: { x: 0, z: 0, r: K.obstacleR, slow: true, honk: kind === 'cow' || kind === 'dog', kind },
      blocking: 0, blockMark: false, clearing: null,
      react: null, headYaw: 0, attend: 0, wave: 0, flee: null, answer: null, bark: 0,
      ...extra,
    };
    a.look = looks(a);
    a.obstacle.actor = a;
    actors.push(a);
    return a;
  }

  function looks(a) {
    const r = a.rnd;
    if (a.kind === 'cow') return { paint: Math.floor(r() * COW_PAINTS) % COW_PAINTS, seed: r() };
    if (a.kind === 'dog') return { paint: Math.floor(r() * DOG_PAINTS.length) % DOG_PAINTS.length, seed: r() };
    const child = a.kind === 'child', granny = a.kind === 'granny';
    const coat = pick(r, child ? PAINTS.childCoat : PAINTS.coat), legs = pick(r, PAINTS.legs);
    let variant, hat;
    if (granny) { variant = HEADWEAR.scarf; hat = pick(r, PAINTS.scarf); }
    else if (a.kind === 'tipsy') { variant = HEADWEAR.cap; hat = pick(r, PAINTS.cap); }
    else if (child) { variant = HEADWEAR.hat; hat = pick(r, PAINTS.hat); }
    else {
      const u = r();
      variant = u < .4 ? HEADWEAR.hat : u < .75 ? HEADWEAR.cap : u < .9 ? HEADWEAR.scarf : HEADWEAR.none;
      hat = variant === HEADWEAR.scarf ? pick(r, PAINTS.scarf) : variant === HEADWEAR.cap ? pick(r, PAINTS.cap) : pick(r, PAINTS.hat);
    }
    return { coat, legs, hat, variant, skirt: granny ? 1 : 0, lean: granny ? .2 : a.kind === 'tipsy' ? .05 : 0, head: child ? 1.22 : 1, seed: r() };
  }

  // ------------------------------------------------------------ placement ----
  function freeCandidate(filter, K) {
    const ok = candidates.filter(c => filter(c) && (!K || !spawnCarBlocked(c.x, c.z, K))
      && actors.every(b => b.route === null || (b.x - c.x) ** 2 + (b.z - c.z) ** 2 > C.spacing ** 2));
    return ok.length ? ok[Math.floor(random() * ok.length) % ok.length] : null;
  }
  const inCone = (c, d0, d1, cos = .82) => {
    if (!view) return false;
    const dx = c.x - view.x, dz = c.z - view.z, d = Math.hypot(dx, dz);
    return d >= d0 && d <= d1 && (dx * view.fx + dz * view.fz) / d > cos;
  };
  const ring = (c, d0, d1) => { const d = view ? Math.hypot(c.x - view.x, c.z - view.z) : 100; return d >= d0 && d <= d1; };

  function spawnHerd(leader, members) {
    const L = leader, fx = Math.sin(L.heading), fz = Math.cos(L.heading);
    const okSpot = (f, x, z) => !houses.blocked(x, z, f.r + .1) && !fenceIndex.blockedMove(L.x, L.z, x, z, f.r)
      && !spawnCarBlocked(x, z, f.K) && Math.abs(x) < limit && Math.abs(z) < limit;
    for (const f of members) {
      f.offset = { back: range(f.rnd, [2.5, 7]), side: range(f.rnd, [-3, 3]) };
      let x = L.x - fx * f.offset.back + fz * f.offset.side, z = L.z - fz * f.offset.back - fx * f.offset.side;
      if (!okSpot(f, x, z)) {
        const mx = L.x - fx * f.offset.back - fz * f.offset.side, mz = L.z - fz * f.offset.back + fx * f.offset.side;
        if (okSpot(f, mx, mz)) { f.offset.side = -f.offset.side; x = mx; z = mz; }
        else { x = L.x; z = L.z; }
      }
      place(f, x, z, L.heading);
      f.route = L.route; f.state = 'walk';
    }
  }

  if (candidates.length) {
    const nShow = Math.ceil(counts.people * .45);
    for (let i = 0; i < counts.people; i++) {
      const a = makeActor(PEOPLE_ORDER[i % PEOPLE_ORDER.length]);
      const c = (i < nShow && freeCandidate(c => inCone(c, 12, 110), a.K)) || freeCandidate(c => ring(c, 25, 200), a.K) || freeCandidate(() => true, a.K);
      if (c) initRoute(a, c, a.K);
    }
    counts.herds.forEach((size, h) => {
      const leader = makeActor('cow', { herd: h, leader: true });
      const c = (h === 0 && freeCandidate(c => inCone(c, 35, 120), leader.K)) || freeCandidate(c => ring(c, 60, 220) && !startVisible(c.x, c.z), leader.K) || freeCandidate(() => true, leader.K);
      if (c) initRoute(leader, c, leader.K);
      leader.members = [];
      for (let k = 1; k < size; k++) leader.members.push(makeActor('cow', { herd: h, leader: false, lead: leader }));
      if (leader.route) spawnHerd(leader, leader.members);
    });
    for (let i = 0; i < counts.dogs; i++) {
      const a = makeActor('dog');
      const c = (i === 0 && freeCandidate(c => inCone(c, 15, 90), a.K)) || freeCandidate(c => ring(c, 30, 200), a.K) || freeCandidate(() => true, a.K);
      if (c) initRoute(a, c, a.K);
    }
  }
  // Actors without a place (no candidates) are dropped.
  for (let i = actors.length - 1; i >= 0; i--) if (!actors[i].route) actors.splice(i, 1);

  // --------------------------------------------------------------- driving ----
  // Dynamic blocker of the current mover: car footprints (grown by its radius + 0.15 m) and the
  // player. A point is blocked when it lies deeper inside them than where the move started, so an
  // actor a car came close to can still step away but never closer.
  let moverR = .3, moverDepth = 0;
  function dynamicDepth(x, z) {
    let depth = 0;
    for (const v of cars) {
      const s = v.pilot.state, f = v.type.footprint, m = moverR + CAR_MARGIN;
      if (!inFootprint(x, z, s, m, f)) continue;
      const dx = x - s.x, dz = z - s.z, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      depth = Math.max(depth, Math.min(f.halfLength + m - Math.abs(dx * fx + dz * fz), f.halfWidth + m - Math.abs(dx * fz - dz * fx)));
    }
    if (player) depth = Math.max(depth, moverR + player.r - Math.hypot(x - player.x, z - player.z));
    return depth;
  }
  const dynamicBlocked = (x, z) => dynamicDepth(x, z) > moverDepth + 1e-6;

  function endGap(e, nodeId) {
    const n = nodes[nodeId];
    return Math.min(n.portal ? C.portalGap : n.deadEnd ? C.deadGap : C.endGap, e.length * .4);
  }
  function routeTarget(a, out) {
    if (a.link) { out.x = a.link.x; out.z = a.link.z; return out; }
    const R = a.route, e = edges[R.edge];
    return vergeAt(e, clamp(R.s + R.dir * C.look, 0, e.length), R.side, R.off + a.lat * R.side, out);
  }
  function crossLink(a, ahead) {
    const R = a.route, e = edges[R.edge], s = clamp(R.s + R.dir * ahead, 2, e.length - 2), side = -R.side;
    const off = e.width / 2 + a.verge, p = vergeAt(e, s, side, off, tmp);
    a.link = { x: p.x, z: p.z, route: { edge: e.id, s, dir: R.dir, side, off } };
  }
  // At the end of an edge: on to another edge of the node, or turn round at a road end.
  function nextEdge(a) {
    const R = a.route, e = edges[R.edge], nodeId = R.dir > 0 ? e.b : e.a, node = nodes[nodeId];
    const options = node.edges.filter(id => id !== e.id);
    if (node.portal || node.deadEnd || !options.length) {
      R.dir = -R.dir;
      if (a.rnd() < a.K.cross) crossLink(a, 4);
      return;
    }
    const id = options[Math.floor(a.rnd() * options.length) % options.length], e2 = edges[id], dir = e2.a === nodeId ? 1 : -1;
    const g = endGap(e2, nodeId), s = dir > 0 ? g : e2.length - g, off = e2.width / 2 + a.verge;
    const pA = vergeAt(e2, s, 1, off, tmp), dA = Math.hypot(pA.x - a.x, pA.z - a.z), ax = pA.x, az = pA.z;
    const pB = vergeAt(e2, s, -1, off, tmp), dB = Math.hypot(pB.x - a.x, pB.z - a.z);
    let side = dA < dB ? 1 : -1;
    if (a.rnd() < a.K.cross) side = -side;
    a.link = side === 1 ? { x: ax, z: az } : { x: pB.x, z: pB.z };
    a.link.route = { edge: id, s, dir, side, off };
  }
  function atEnd(a) {
    const R = a.route, e = edges[R.edge];
    return R.dir > 0 ? R.s >= e.length - endGap(e, e.b) : R.s <= endGap(e, e.a);
  }

  // Must wait before stepping onto a road toward (tx, tz)?
  function mustWait(a, tx, tz) {
    if (roads.depth(a.x, a.z) > -.2) return false;
    const dx = tx - a.x, dz = tz - a.z, l = Math.hypot(dx, dz);
    if (l < 1e-3) return false;
    if (roads.depth(a.x + dx / l * 1.6, a.z + dz / l * 1.6) < -.3) return false;
    return carDanger(a.x, a.z, a.K.carNear, a.K.carEta);
  }

  // Turn toward the target and move at speed with the collision step. -> distance moved.
  function locomote(a, tx, tz, speed) {
    // Separation from nearby actors and the player.
    let sx = 0, sz = 0;
    hash.query(a.x, a.z, 2.2, near);
    for (const b of near) {
      if (b === a) continue;
      const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz), min = a.r + b.r + .5;
      if (d > 1e-4 && d < min) { sx += dx / d * (min - d) / min; sz += dz / d * (min - d) / min; }
    }
    const dx = tx - a.x, dz = tz - a.z, l = Math.hypot(dx, dz) || 1;
    const want = Math.atan2(dx / l + sx * 1.5, dz / l + sz * 1.5);
    const turn = a.K.turn * H, diff = wrap(want - a.heading);
    a.heading = wrap(a.heading + clamp(diff, -turn, turn));
    if (speed <= 0) return 0;
    const d = speed * H * Math.max(.15, Math.cos(Math.min(Math.abs(diff), Math.PI / 2)));
    moverR = a.r; moverDepth = dynamicDepth(a.x, a.z);
    const next = stepMovement(a, Math.sin(a.heading) * d, Math.cos(a.heading) * d, { limit, radius: a.r, houseMargin: a.r, blockedPoint, fenceIndex, dynamicBlocked });
    const moved = Math.hypot(next.x - a.x, next.z - a.z);
    a.x = next.x; a.z = next.z;
    a.stuck = moved < d * .3 ? a.stuck + H : Math.max(0, a.stuck - H);
    return moved;
  }

  // Route follower: walk to the route target, keep chainage, handle ends, crossings and getting stuck.
  // -> distance moved.
  function follow(a, speed) {
    const R = a.route;
    if (!a.link && atEnd(a)) nextEdge(a);
    if (!a.link && (a.nextCross -= H) < 0) {
      a.nextCross = a.K.recross * (.5 + a.rnd());
      const e = edges[R.edge];
      if (R.s > 12 && R.s < e.length - 12) crossLink(a, 7);
    }
    const t = routeTarget(a, tmp);
    if (mustWait(a, t.x, t.z)) {
      a.waited += H;
      locomote(a, t.x, t.z, 0);
      if (a.waited > C.wait) { a.waited = 0; a.link = null; R.dir = -R.dir; }
      a.waiting = true;
      return 0;
    }
    a.waited = 0; a.waiting = false;
    const ox = a.x, oz = a.z, moved = locomote(a, t.x, t.z, speed);
    if (a.link) {
      if (Math.hypot(a.link.x - a.x, a.link.z - a.z) < 1) { Object.assign(R, a.link.route); a.link = null; }
    } else {
      const ax = axisAt(edges[R.edge], R.s, tmp2);
      R.s = clamp(R.s + (a.x - ox) * ax.tx + (a.z - oz) * ax.tz, 0, edges[R.edge].length);
    }
    if (a.stuck > C.stuck) {
      a.stuck = 0;
      if (a.link) { a.link = null; R.dir = -R.dir; }
      else if (a.verge > 1.6 && a.kind !== 'cow') { a.verge = Math.max(1.2, a.verge - 1.2); R.off = edges[R.edge].width / 2 + a.verge; }
      else R.dir = -R.dir;
    }
    return moved;
  }

  // Off the road, to the near side, when a car has waited for us long enough. -> true while clearing
  function clearRoad(a) {
    if (!a.clearing && a.blocking > (a.yieldAfter ??= range(a.rnd, C.yieldAfter[a.kind] ?? C.yieldAfter.person))) {
      const n = nearestOnGraph(graph, a.x, a.z, 30);
      if (n) {
        const e = edges[n.edge], ax = axisAt(e, n.s, tmp), side = Math.sign((a.x - ax.x) * ax.tz - (a.z - ax.z) * ax.tx) || 1;
        const p = vergeAt(e, n.s, side, e.width / 2 + 2.5, tmp);
        a.clearing = { x: p.x, z: p.z, time: 12, edge: n.edge, s: n.s, side };
        a.stuck = 0;
        a.yieldAfter = null;
        a.state = 'walk'; a.partner = null;
        const L = a.lead ?? (a.leader ? a : null);
        if (L) { L.verge = range(L.rnd, [1.5, 3.5]); L.route.off = edges[L.route.edge].width / 2 + L.verge; }
      }
    }
    if (!a.clearing) return false;
    const c = a.clearing, speed = a.kind === 'cow' ? .8 : a.kind === 'dog' ? 1.6 : Math.max(a.cruise, 1);
    const moved = locomote(a, c.x, c.z, speed);
    a.speed = moved / H;
    // The near verge is cut off (the waiting car itself, a fence): step off to the far side instead.
    if (a.stuck > C.stuck && !c.flipped) {
      const e = edges[c.edge], p = vergeAt(e, c.s, -c.side, e.width / 2 + 2.5, tmp);
      Object.assign(c, { x: p.x, z: p.z, time: 12, flipped: true });
      a.stuck = 0;
    }
    if ((c.time -= H) <= 0 || Math.hypot(c.x - a.x, c.z - a.z) < .8 || roads.depth(a.x, a.z) < -1.5) {
      a.clearing = null;
      if (a.route && !a.link) {
        // Back on the route along this side.
        const n = nearestOnGraph(graph, a.x, a.z, 30);
        if (n && n.edge === a.route.edge) a.route.side = Math.sign((a.x - axisAt(edges[n.edge], n.s, tmp).x) * tmp.tz - (a.z - tmp.z) * tmp.tx) || a.route.side;
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- people ----
  function person(a) {
    const K = a.K;
    a.t += H; a.chatCool -= H;
    const offRoad = roads.depth(a.x, a.z) < -.6;
    // The player close by: a walking or standing person stops and watches it until it has gone.
    const pd = player ? Math.hypot(player.x - a.x, player.z - a.z) : Infinity;
    a.attendCool = Math.max(0, (a.attendCool ?? 0) - H);
    if (!a.clearing && (!a.react || a.react.mode === 'attend')) {
      const was = a.react?.mode === 'attend';
      const now = attending(was, pd) && (was ? a.react.t < REACT.person.attendMax : a.attendCool <= 0 && (a.state === 'walk' || a.state === 'stand'));
      if (now && !was) { a.react = { mode: 'attend', t: 0, time: Infinity, wave: false, step: null, tx: player.x, tz: player.z }; a.state = 'react'; a.running = false; }
      else if (!now && was) { endReact(a); a.attendCool = REACT.person.attendCool; }
    }
    if (clearRoad(a)) {
      // stepping off the road for a car
      if (a.react) { a.react = null; a.state = 'walk'; }
    } else if (a.react) {
      reactStep(a);
    } else if (a.state === 'chat') {
      const b = a.partner;
      if (b) locomote(a, b.x, b.z, 0);
      if ((a.timer -= H) <= 0 || !b || b.partner !== a) { a.state = 'walk'; a.partner = null; a.chatCool = C.chatCool; a.nextStop = range(a.rnd, K.stop[0]); }
    } else if (a.state === 'stand') {
      locomote(a, a.x + Math.sin(a.heading), a.z + Math.cos(a.heading), 0);
      if ((a.timer -= H) <= 0) { a.state = 'walk'; a.nextStop = range(a.rnd, K.stop[0]); }
    } else {
      // Walk; children run in bursts.
      let speed = a.cruise;
      if (K.run) {
        if ((a.timer -= H) <= 0) { a.running = !a.running && a.rnd() < .5; a.timer = a.running ? range(a.rnd, [3, 6]) : range(a.rnd, [6, 14]); a.runSpeed = range(a.rnd, K.run); }
        if (a.running) speed = a.runSpeed;
      }
      a.lat = K.zigzag ? K.zigzag * Math.sin(a.t * 2.3) : K.wobble ? K.wobble * (Math.sin(a.t * .9) * .7 + Math.sin(a.t * 2.1 + 1) * .3) : 0;
      if (K.wobble) speed *= .8 + .3 * Math.sin(a.t * 1.7) ** 2;
      if ((a.nextStop -= H) <= 0 && offRoad && !a.link) { a.state = 'stand'; a.timer = range(a.rnd, K.stop[1]); a.running = false; speed = 0; }
      // Meet someone: chat a while, both off the road.
      if (a.state === 'walk' && K.chat && a.chatCool <= 0 && offRoad && !a.link) {
        hash.query(a.x, a.z, C.chatRange, near);
        for (const b of near) {
          if (b === a || !b.K.chat || b.state !== 'walk' || b.chatCool > 0 || b.link || roads.depth(b.x, b.z) > -.6) continue;
          const T = range(a.rnd, [10, 25]);
          a.state = b.state = 'chat'; a.timer = b.timer = T; a.partner = b; b.partner = a; speed = 0;
          break;
        }
      }
      if (a.state === 'walk') {
        const moved = follow(a, speed);
        a.speed = moved / H;
      }
    }
    if (a.state !== 'walk' && a.state !== 'react' && !a.clearing) a.speed = 0;
    // Head toward what it watches, the waving arm.
    a.headYaw = damp(a.headYaw, a.react ? lookYaw(a.heading, a.x, a.z, a.react.tx, a.react.tz) : 0, .15, H);
    a.attend = damp(a.attend, a.react ? 1 : 0, .2, H);
    a.wave = a.react?.wave ? waveEnvelope(a.react.t, a.react.time) : 0;
    const stride = (.95 + .45 * Math.min(a.speed, 3.2)) * a.scale;
    a.phase = (a.phase + a.speed * H / stride) % 1;
    a.amount = damp(a.amount, Math.min(1, a.speed / .7), .15, H);
    a.run = damp(a.run, a.speed > 2 ? 1 : 0, .25, H);
    a.y = ground(a.x, a.z);
  }

  // A reaction: watch the player (the bark spot until it is known), step aside first when planned.
  function reactStep(a) {
    const R = a.react;
    R.t += H;
    if (player) { R.tx = player.x; R.tz = player.z; }
    a.speed = 0;
    if (R.step && R.t < R.time - .6 && Math.hypot(R.step.x - a.x, R.step.z - a.z) > .3) {
      a.speed = locomote(a, R.step.x, R.step.z, Math.max(.9, a.cruise)) / H;
      if (a.stuck > .6) { R.step = null; a.stuck = 0; }
    } else locomote(a, R.tx, R.tz, 0);
    if (R.t >= R.time) endReact(a);
  }
  function endReact(a) {
    a.react = null; a.state = 'walk'; a.partner = null;
    a.nextStop = a.K.stop ? range(a.rnd, a.K.stop[0]) : 0;
  }

  // ------------------------------------------------------------- bark heard ----
  const heard = [], heardNear = [], events = [], eventPool = [];
  function hearBark(b) {
    hash.query(b.x, b.z, Math.max(REACT.person.hear, REACT.cow.hear, REACT.dog.hear), heardNear);
    for (const a of heardNear) {
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (a.kind === 'cow') { if (d <= REACT.cow.hear) startFlee(a, b); }
      else if (a.kind === 'dog') {
        if (a.answer || a.clearing) continue;
        const plan = dogHears(d, a.rnd);
        if (plan) { a.answer = { ...plan, t: 0, barked: false, barkAt: 0 }; a.state = 'answer'; a.trotSpeed ??= range(a.rnd, a.K.trot); }
      } else {
        if (a.clearing || a.react?.mode === 'look') continue;
        const plan = personHears(d, a.rnd);
        if (!plan) continue;
        let step = null;
        if (plan.step && a.route && !a.link) {
          const t = axisAt(edges[a.route.edge], a.route.s, tmp2);
          step = stepAwayTarget(a.x, a.z, t.tx, t.tz, b.x, b.z, plan.step, {});
        }
        a.react = { mode: 'look', t: 0, time: plan.time, wave: plan.wave, step, tx: b.x, tz: b.z };
        a.state = 'react'; a.partner = null; a.running = false; a.chatCool = Math.max(a.chatCool, 10);
      }
    }
  }
  // Cow: trot to the far verge of the nearest road from the dog (or straight away without a road).
  function startFlee(a, b) {
    const R = REACT.cow, n = nearestOnGraph(graph, a.x, a.z, 30);
    if (n) {
      const e = edges[n.edge], ax = axisAt(e, n.s, tmp);
      const side = fleeSide(sideOf(a.x, a.z, ax.x, ax.z, ax.tx, ax.tz), sideOf(b.x, b.z, ax.x, ax.z, ax.tx, ax.tz));
      const along = (a.x - b.x) * ax.tx + (a.z - b.z) * ax.tz >= 0 ? 1 : -1;
      const p = vergeAt(e, clamp(n.s + along * R.ahead, 0, e.length), side, e.width / 2 + R.verge, tmp);
      a.flee = { x: p.x, z: p.z, time: R.time, edge: n.edge, side };
    } else {
      const dx = a.x - b.x, dz = a.z - b.z, l = Math.hypot(dx, dz) || 1;
      a.flee = { x: a.x + dx / l * R.away, z: a.z + dz / l * R.away, time: R.time, edge: -1, side: 0 };
    }
    a.state = 'flee'; a.stuck = 0;
  }
  function fleeStep(a) {
    const F = a.flee, moved = locomote(a, F.x, F.z, REACT.cow.speed);
    F.time -= H;
    if (F.time <= 0 || Math.hypot(F.x - a.x, F.z - a.z) < 1 || a.stuck > 2) {
      a.flee = null; a.stuck = 0; a.state = 'graze'; a.timer = range(a.rnd, REACT.cow.rest);
      // The herd keeps to the verge it fled to.
      if (a.leader && a.route && !a.link && F.edge === a.route.edge && F.side) {
        a.route.side = F.side; a.verge = REACT.cow.verge; a.route.off = edges[a.route.edge].width / 2 + a.verge;
      }
    }
    return moved / H;
  }
  // Village dog: bark back after a short delay, then trot toward the player and stop short of it.
  function answerStep(a) {
    const A = a.answer, D = REACT.dog;
    A.t += H;
    if (!A.barked && A.t >= A.delay) {
      A.barked = true; A.barkAt = A.t;
      const e = eventPool[events.length] ??= { type: 'bark', x: 0, z: 0, actor: null };
      e.x = a.x; e.z = a.z; e.actor = a;
      events.push(e);
    }
    barkPose(A.barked ? A.t - A.barkAt : -1, D.bark, a);
    let speed = 0;
    const end = A.delay + D.bark + A.approach;
    if (player) {
      const d = Math.hypot(player.x - a.x, player.z - a.z);
      if (A.barked && A.t - A.barkAt > .3 && d > D.stop) speed = locomote(a, player.x, player.z, a.trotSpeed) / H;
      else locomote(a, player.x, player.z, 0);
    }
    if (A.t >= end) { a.answer = null; a.bark = a.jaw = 0; a.state = 'sniff'; a.timer = range(a.rnd, DOG_STATES.sniff); }
    return speed;
  }

  // ------------------------------------------------------------------ cows ----
  function cow(a) {
    a.t += H;
    const K = a.K;
    let speed = 0;
    if (clearRoad(a)) { speed = a.speed; a.flee = null; }
    else if (a.flee) speed = fleeStep(a);
    else if (a.leader) {
      if ((a.timer -= H) <= 0) {
        a.state = a.state === 'graze' ? 'walk' : 'graze';
        a.timer = a.state === 'graze' ? range(a.rnd, [12, 35]) : range(a.rnd, [15, 40]);
        // Leaving the road more often than not.
        if (a.state === 'walk' && roads.depth(a.x, a.z) > 0 && a.rnd() < .7) { a.verge = range(a.rnd, [1, 3.5]); a.route.off = edges[a.route.edge].width / 2 + a.verge; }
        else if (a.state === 'walk' && a.rnd() < .3) { a.verge = range(a.rnd, K.verge); a.route.off = edges[a.route.edge].width / 2 + a.verge; }
      }
      if (a.state === 'walk') speed = follow(a, a.cruise) / H;
      else locomote(a, a.x + Math.sin(a.heading), a.z + Math.cos(a.heading), 0);
    } else {
      const L = a.lead, fx = Math.sin(L.heading), fz = Math.cos(L.heading);
      const tx = L.x - fx * a.offset.back + fz * a.offset.side, tz = L.z - fz * a.offset.back - fx * a.offset.side;
      const d = Math.hypot(tx - a.x, tz - a.z);
      if (d > 2 && !mustWait(a, tx, tz)) {
        a.state = 'walk';
        speed = locomote(a, tx, tz, clamp(.3 + .3 * (d - 2), .3, 1.1)) / H;
        if (a.stuck > 3) { a.stuck = 0; a.offset.side = -a.offset.side; }
      } else {
        if (a.state === 'walk') { a.state = L.state === 'graze' || a.rnd() < .5 ? 'graze' : 'stand'; a.timer = range(a.rnd, [4, 15]); }
        if ((a.timer -= H) <= 0) { a.state = a.state === 'graze' ? 'stand' : 'graze'; a.timer = range(a.rnd, [4, 15]); }
        locomote(a, a.x + Math.sin(a.heading), a.z + Math.cos(a.heading), 0);
      }
    }
    a.speed = speed;
    a.phase = (a.phase + speed * H / 1.5) % 1;
    a.amount = damp(a.amount, Math.min(1, speed / .35), .3, H);
    a.sniff = damp(a.sniff, a.state === 'graze' ? 1.6 : 0, .8, H);
    a.jaw = a.state === 'graze' ? .25 * Math.max(0, Math.sin(a.t * 5.5)) : 0;
    a.wag = .45 + .35 * Math.sin(a.t * .37 + a.look.seed * 9);
    a.trot = damp(a.trot, speed > 1 ? 1 : 0, .3, H);
    quadPose(a, .75, .25);
  }

  // ---------------------------------------------------------------- dogs ----
  function dog(a) {
    a.t += H;
    const K = a.K;
    let speed = 0;
    if (!a.answer && (a.timer -= H) <= 0) {
      const offRoad = roads.depth(a.x, a.z) < -1, u = a.rnd();
      a.state = a.state === 'lie' ? 'walk' : u < .35 ? 'trot' : u < .65 ? 'walk' : u < .85 || !offRoad ? 'sniff' : 'lie';
      a.timer = range(a.rnd, DOG_STATES[a.state]);
      a.trotSpeed = range(a.rnd, K.trot);
      if (a.rnd() < .3) { a.verge = range(a.rnd, K.verge); a.route.off = edges[a.route.edge].width / 2 + a.verge; }
    }
    if (clearRoad(a)) { speed = a.speed; if (a.answer) { a.answer = null; a.bark = a.jaw = 0; a.state = 'walk'; } }
    else if (a.answer) speed = answerStep(a);
    else if (a.state === 'trot' || a.state === 'walk') speed = follow(a, a.state === 'trot' ? a.trotSpeed : a.cruise) / H;
    else locomote(a, a.x + Math.sin(a.heading), a.z + Math.cos(a.heading), 0);
    a.speed = speed;
    const stride = speed < 1.5 ? .45 + .2 * speed : .75 + .2 * (speed - 1.5);
    a.phase = (a.phase + speed * H / (stride * a.scale)) % 1;
    a.amount = damp(a.amount, Math.min(1, speed / .9), .18, H);
    a.trot = damp(a.trot, clamp((speed - 1.6) / 1, 0, 1), .2, H);
    a.sniff = damp(a.sniff, a.state === 'sniff' ? 1 : 0, .35, H);
    a.lie = damp(a.lie, a.state === 'lie' ? 1 : 0, .5, H);
    a.wag = damp(a.wag, a.state === 'trot' ? .35 : .15, .3, H);
    quadPose(a, .2 * a.scale, .08 * a.scale);
  }

  function quadPose(a, halfLength, halfWidth) {
    const fx = Math.sin(a.heading), fz = Math.cos(a.heading), rx = fz, rz = -fx;
    const hF = ground(a.x + fx * halfLength, a.z + fz * halfLength), hB = ground(a.x - fx * halfLength, a.z - fz * halfLength);
    const hL = ground(a.x - rx * halfWidth, a.z - rz * halfWidth), hR = ground(a.x + rx * halfWidth, a.z + rz * halfWidth);
    a.y = (hF + hB + hL + hR) / 4;
    a.pitch = damp(a.pitch, clamp(Math.atan2(hF - hB, 2 * halfLength), -.4, .4), .15, H);
    a.roll = damp(a.roll, clamp(Math.atan2(hL - hR, 2 * halfWidth), -.25, .25), .15, H);
  }

  // ---------------------------------------------------------- spawn cycle ----
  function cycle(ctx) {
    if (!ctx.player) return;
    const isVisible = ctx.visible ?? startVisible, { x: px, z: pz } = ctx.player;
    const far = a => (a.x - px) ** 2 + (a.z - pz) ** 2 > C.despawn ** 2 && !isVisible(a.x, a.z);
    const ringOk = c => { const d2 = (c.x - px) ** 2 + (c.z - pz) ** 2; return d2 >= C.near ** 2 && d2 <= C.far ** 2 && !isVisible(c.x, c.z); };
    for (const a of actors) {
      if (a.kind === 'cow' && !a.leader) continue;
      const group = a.members ? [a, ...a.members] : [a];
      if (!group.every(far)) continue;
      const c = freeCandidate(ringOk, a.K);
      if (!c) continue;
      a.rnd = randomGenerator(mixSeed(seed, 0xbeef + a.id * 131 + steps));
      initRoute(a, c, a.K);
      a.state = 'walk'; a.timer = range(a.rnd, [3, 10]); a.partner = null;
      if (a.members) spawnHerd(a, a.members);
    }
  }

  function stepOnce(ctx) {
    cars = ctx.cars ?? [];
    player = ctx.player && ctx.player.r ? ctx.player : null;
    if (heard.length) { for (const b of heard) hearBark(b); heard.length = 0; }
    for (const a of actors) { a.px = a.x; a.pz = a.z; a.ph = a.heading; a.py = a.y; a.jumped = false; a.blockMark = false; }
    for (const v of cars) {
      const s = v.pilot.state, b = s.blockedBy?.actor;
      if (b && Math.abs(s.speed) < .05) b.blockMark = true;
    }
    for (const a of actors) a.blocking = a.blockMark ? a.blocking + H : 0;
    for (const a of actors) {
      if (a.kind === 'cow') cow(a); else if (a.kind === 'dog') dog(a); else person(a);
    }
    steps++;
    if (steps % C.cycle === 0) cycle(ctx);
    obstacles.length = 0;
    for (const a of actors) { a.obstacle.x = a.x; a.obstacle.z = a.z; obstacles.push(a.obstacle); }
    hash.clear();
    for (const a of actors) hash.insert(a);
  }

  const obstacles = [];
  for (const a of actors) { a.obstacle.x = a.x; a.obstacle.z = a.z; obstacles.push(a.obstacle); hash.insert(a); }

  return {
    actors,
    obstacles,
    candidates,
    roads,
    get time() { return steps * H; },
    // Interpolation weight of the drawn pose between the last two steps.
    get alpha() { return clamp(acc / H, 0, 1); },
    // ctx: {cars: traffic.vehicles ({pilot: {state}, type: {footprint}}), player: {x, z, r}, visible(x, z)}.
    // Village dogs that barked back during the last update: [{type: 'bark', x, z, actor}] (reused).
    events,
    // A bark of the player dog at (x, z): the actors react on the next step.
    hear(x, z) { if (heard.length < 4) heard.push({ x, z }); },
    update(dt, ctx = {}) {
      events.length = 0;
      acc += Math.max(0, dt);
      while (acc >= H - 1e-9) { stepOnce(ctx); acc -= H; }
    },
    step(ctx = {}) { events.length = 0; stepOnce(ctx); },
    // Inside an actor's circle grown by margin (blockers for the player).
    blocked(x, z, margin = 0) { return hash.blocked(x, z, margin); },
    count(kind) { return actors.filter(a => kind === 'people' ? a.kind !== 'cow' && a.kind !== 'dog' : a.kind === kind).length; },
  };
}

// Drawn pose of an actor between its last two steps (alpha 0..1). -> {x, y, z, heading}
export function lerpPose(a, alpha, out = {}) {
  const t = a.jumped ? 1 : alpha;
  out.x = lerp(a.px, a.x, t); out.z = lerp(a.pz, a.z, t); out.y = lerp(a.py, a.y, t);
  out.heading = a.ph + wrap(a.heading - a.ph) * t;
  return out;
}
