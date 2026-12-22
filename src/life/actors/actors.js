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
// - Horses: one loose group like a cow herd (leader on verges or in the road, followers around it),
//   walking a little faster, grazing, standing; they run off from a bark (reactions.js). Horses use
//   their own random stream and come after every other actor, so the others keep their places,
//   looks and routes for a lifeSeed; horses and the actors near them are solid to each other.
// - Cows and horses and the player dog (REACT.herd): a flight never runs at the dog (a wide arc
//   round it, or the animal's own way, joining the herd later), steers apart from it, keeps 2 m (or
//   its bark distance) from it, takes another way when stuck near it, runs on while it is within
//   6 m and looks back only from farther; pinned, it squeezes out along a fence. A calm one the dog
//   presses against for 0.3 s steps aside 2..3 m at a walk.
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
import { createRails } from './rails.js';
import { KINDS, PEOPLE_ORDER, PAINTS, HEADWEAR, COW_PAINTS, DOG_PAINTS, cowHorns, horseCoat, herdLook } from './kinds.js';
import { REACT, personHears, attending, lookYaw, waveEnvelope, stepAwayTarget, sideOf, fleeSide, dogHears, barkPose, horseRunSpeed } from './reactions.js';
import { horseRig, horseGait, horseStride, HORSE_GRAZE } from '../animals/horse.js';

export const ACTORS = Object.freeze({
  step: 1 / 30, cycle: 8, // fixed step (s); spawn / despawn check every `cycle` steps
  near: 90, far: 220, despawn: 270, spacing: 12, // respawn ring around the player, spacing to others
  candidateStep: 6, endGap: 9, portalGap: 6, deadGap: 4, look: 2,
  stuck: 1.2, wait: 25, chatRange: 2.4, chatCool: 60,
  // Standing in front of a car that waits for it this long (s), an actor leaves the road.
  yieldAfter: Object.freeze({ cow: [6, 12], horse: [6, 12], dog: [2, 4], person: [1, 2] }),
  // The horse group's start spot: in the start view [near, far] m ahead (the leader at most
  // [leader] m: 60 CSS px tall on the phone and the desktop) within the cone cos (.975:
  // inside the phone's narrow portrait frame, 16 degrees either side), at least [cows] m from every
  // cow and [others] m from every other actor; tried in order. horseOffsets: verge offsets from the
  // road edge (the start view looks across the south verge, the street bends away to the right).
  horseApart: Object.freeze([25, 18]),
  horsePasses: Object.freeze([[13, 26, .975, 18, 4, 16], [13, 26, .975, 14, 3, 16], [13, 26, .97, 12, 2, 17], [13, 28, .965, 10, 1.5, 19], [13, 30, .963, 10, 1.5, 22]]),
  horseOffsets: Object.freeze([.6, 1.6, 2.6, 3.6]),
});

const HORSE_RIG = horseRig();

const ANIMALS = new Set(['cow', 'dog', 'horse']);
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

// graph: lane graph; rects: house rects; fences: fence segments [{a, b}]; rails: the street railing
// runs [{pts}] (village/street.js sidewalkRuns railings; solid for cows and horses only, rails.js);
// ground(x, z): the drawn surface; counts: actorCounts(); view: {x, z, fx, fz} start view; visible(x, z) before the first
// camera (default viewCone(view)); cars: initial vehicles to keep clear of at spawn; limit: half size of the walkable square.
export function createActors({ graph, rects = [], fences = [], rails = [], ground = () => 0, seed = 1, counts = { people: 0, dogs: 0, herds: [] }, view = null, visible = null, cars: initialCars = [], limit = 1e4, config = ACTORS } = {}) {
  const C = { ...ACTORS, ...config };
  const H = C.step;
  const edges = graph?.edges ?? [], nodes = graph?.nodes ?? [];
  const houses = createRectIndex(rects), fenceIndex = createFenceIndex(fences), roads = createRoadIndex(graph);
  // Cows and horses also stop at the street railings and choose their targets on the side of a
  // railing they are on (rails.js guide); people and village dogs pass.
  const railing = createRails(rails, roads);
  const herdFences = railing.segments.length ? createFenceIndex([...fences, ...railing.segments]) : fenceIndex;
  const aimOut = { x: 0, z: 0, mode: 'direct' };
  // Target of an actor heading for (x, z): railing-aware for the herds. -> aimOut {x, z, mode}
  function aim(a, x, z) {
    if (a.K.herd) return railing.guide(a.x, a.z, a.r, x, z, aimOut);
    aimOut.x = x; aimOut.z = z; aimOut.mode = 'direct';
    return aimOut;
  }
  // Distance left to (x, z) along the aimed target g (round a railing end: via the end).
  const aimDist = (a, g, x, z) => Math.hypot(g.x - a.x, g.z - a.z) + (g.mode === 'round' ? Math.hypot(x - g.x, z - g.z) : 0);
  const hash = createPointHash(8);
  const random = randomGenerator(mixSeed(seed, 0x5eed7a));
  // Horses place and respawn from their own stream, so the other actors' draws never change.
  const horseRandom = randomGenerator(mixSeed(seed, 0x40f5e));
  const startVisible = visible ?? (view ? viewCone(view) : () => false);
  const blockedPoint = (x, z, m) => houses.blocked(x, z, m);
  const tmp = {}, tmp2 = {}, near = [];
  let steps = 0, acc = 0, cars = initialCars, player = null, lastPX = null, lastPZ = null, playerSpeed = 0;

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
      obstacle: { x: 0, z: 0, r: K.obstacleR, slow: true, honk: kind === 'cow' || kind === 'dog' || kind === 'horse', kind },
      blocking: 0, blockMark: false, clearing: null, wary: 0, keepR: 0, pinned: 0, aside: null, pushT: 0,
      react: null, headYaw: 0, attend: 0, wave: 0, flee: null, answer: null, bark: 0,
      ...extra,
    };
    a.look = herdLook(a, looks(a), actors);
    a.obstacle.actor = a;
    actors.push(a);
    return a;
  }

  function looks(a) {
    const r = a.rnd;
    if (a.kind === 'cow') { const paint = Math.floor(r() * COW_PAINTS) % COW_PAINTS, seed = r(); return { paint, seed, horns: cowHorns(seed) }; }
    if (a.kind === 'horse') { const paint = horseCoat(r()), seed = r(); return { paint, seed, shade: seed }; }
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
  function freeCandidate(filter, K, rng = random) {
    const ok = candidates.filter(c => filter(c) && (!K || !spawnCarBlocked(c.x, c.z, K))
      && actors.every(b => b.route === null || (b.x - c.x) ** 2 + (b.z - c.z) ** 2 > C.spacing ** 2));
    return ok.length ? ok[Math.floor(rng() * ok.length) % ok.length] : null;
  }
  const inCone = (c, d0, d1, cos = .82) => {
    if (!view) return false;
    const dx = c.x - view.x, dz = c.z - view.z, d = Math.hypot(dx, dz);
    return d >= d0 && d <= d1 && (dx * view.fx + dz * view.fz) / d > cos;
  };
  const ring = (c, d0, d1) => { const d = view ? Math.hypot(c.x - view.x, c.z - view.z) : 100; return d >= d0 && d <= d1; };

  // Horses also keep clear of every other placed actor (cows keep their old placement).
  const clearOfActors = (f, x, z) => actors.every(b => b === f || !b.route || (b.x - x) ** 2 + (b.z - z) ** 2 > (b.r + f.r + 2) ** 2);
  function spawnHerd(leader, members) {
    const L = leader, fx = Math.sin(L.heading), fz = Math.cos(L.heading), horse = L.kind === 'horse';
    const okSpot = (f, x, z) => !houses.blocked(x, z, f.r + .1) && !fenceIndex.blockedMove(L.x, L.z, x, z, f.r)
      && !spawnCarBlocked(x, z, f.K) && Math.abs(x) < limit && Math.abs(z) < limit && (!horse || (clearOfActors(f, x, z) && !railing.blockedMove(L.x, L.z, x, z, f.r + .1)));
    for (const f of members) {
      f.rejoin = null; f.hold = null;
      f.offset = horse ? { back: range(f.rnd, [3, 7.5]), side: range(f.rnd, [-2, 2]) } : { back: range(f.rnd, [2.5, 7]), side: range(f.rnd, [-3, 3]) };
      if (horse) {
        f.flee = null; f.rejoin = null; f.link = null;
        // A few tries around the leader before giving up on this follower's own spot.
        for (let k = 0; k < 6; k++) {
          const x = L.x - fx * f.offset.back + fz * f.offset.side, z = L.z - fz * f.offset.back - fx * f.offset.side;
          if (okSpot(f, x, z)) break;
          f.offset = { back: range(f.rnd, [2.5, 9]), side: range(f.rnd, [-2.5, 2.5]) };
        }
      }
      let x = L.x - fx * f.offset.back + fz * f.offset.side, z = L.z - fz * f.offset.back - fx * f.offset.side;
      if (!okSpot(f, x, z)) {
        const mx = L.x - fx * f.offset.back - fz * f.offset.side, mz = L.z - fz * f.offset.back + fx * f.offset.side;
        if (okSpot(f, mx, mz)) { f.offset.side = -f.offset.side; x = mx; z = mz; }
        else if (horse) ({ x, z } = horseFollowerSpot(f, L, okSpot));
        else { x = L.x; z = L.z; }
      }
      place(f, x, z, L.heading);
      f.route = L.route; f.state = 'walk';
    }
  }
  // A horse follower with no free spot at its offset: the nearest free ring spot around the leader
  // (3..12 m), else the free spawn candidate nearest to the leader; never on another actor.
  function horseFollowerSpot(f, L, okSpot) {
    for (const r of [3, 4.5, 6, 8, 10, 12]) for (let k = 0; k < 12; k++) {
      const t = L.heading + Math.PI + k * Math.PI / 6, x = L.x + Math.sin(t) * r, z = L.z + Math.cos(t) * r;
      if (okSpot(f, x, z)) return { x, z };
    }
    let best = null, bd = Infinity;
    for (const c of candidates) {
      const d = (c.x - L.x) ** 2 + (c.z - L.z) ** 2;
      if (d < bd && !houses.blocked(c.x, c.z, f.r + .1) && !spawnCarBlocked(c.x, c.z, f.K) && clearOfActors(f, c.x, c.z)) { best = c; bd = d; }
    }
    return best ?? { x: L.x + Math.sin(L.heading) * 3, z: L.z + Math.cos(L.heading) * 3 };
  }
  // Horse group: 13..30 m ahead in the start view, the leader nearest (beside the road, clear of
  // the cow herd, cars, houses, fences and other actors, the whole group inside the view), else out
  // of view on the respawn ring.
  function spawnHorses(n) {
    const leader = makeActor('horse', { herd: 0, leader: true, gallop: 0 }), K = leader.K;
    leader.members = [];
    for (let k = 1; k < n; k++) leader.members.push(makeActor('horse', { herd: 0, leader: false, lead: leader, gallop: 0 }));
    const group = [leader, ...leader.members];
    const cowsPlaced = actors.filter(b => b.kind === 'cow' && b.route);
    const apart = (c, m = C.horseApart[0]) => cowsPlaced.every(b => (b.x - c.x) ** 2 + (b.z - c.z) ** 2 > m * m);
    // Passes: [near, far, cos, metres from the cows, metres from other actors, leader's far].
    for (const [d0, d1, cos, cowM, clearM, lead] of view ? C.horsePasses : []) {
      const spots = [];
      for (const e of edges) {
        const hw = e.width / 2;
        for (let s = 4; s <= e.length - 4; s += 1.5) for (const side of [1, -1]) for (const off of C.horseOffsets.map(o => hw + o)) {
          const p = vergeAt(e, s, side, off, {});
          if (!inCone(p, d0, lead, cos) || !apart(p, cowM)) continue;
          const ax = axisAt(e, s, tmp2);
          if (houses.blocked(p.x, p.z, K.r + .4) || fenceIndex.blockedMove(ax.x, ax.z, p.x, p.z, K.r) || railing.blockedMove(ax.x, ax.z, p.x, p.z, K.r + .1) || spawnCarBlocked(p.x, p.z, K)) continue;
          if (!actors.every(b => !b.route || b.kind === 'horse' || (b.x - p.x) ** 2 + (b.z - p.z) ** 2 > clearM ** 2)) continue;
          spots.push({ x: p.x, z: p.z, edge: e.id, s, side, off });
        }
      }
      for (let tries = 0; tries < 40 && spots.length; tries++) {
        const i = Math.floor(horseRandom() * spots.length) % spots.length, c = spots[i];
        spots.splice(i, 1);
        for (const f of group) f.route = null;
        leader.route = { edge: c.edge, s: c.s, dir: leader.rnd() < .5 ? 1 : -1, side: c.side, off: c.off };
        leader.verge = c.off - edges[c.edge].width / 2;
        place(leader, c.x, c.z, routeHeading(leader));
        leader.link = null;
        spawnHerd(leader, leader.members);
        if (group.every(f => inCone(f, d0, d1, cos) && apart(f, Math.min(14, cowM - 2)))) return;
      }
      for (const f of group) f.route = null;
    }
    const c = freeCandidate(c => ring(c, 60, 220) && !startVisible(c.x, c.z) && apart(c, C.horseApart[0]), K, horseRandom) || freeCandidate(() => true, K, horseRandom);
    if (c) { initRoute(leader, c, K); spawnHerd(leader, leader.members); }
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
    if (counts.horses) spawnHorses(counts.horses);
  }
  // Actors without a place (no candidates) are dropped.
  for (let i = actors.length - 1; i >= 0; i--) if (!actors[i].route) actors.splice(i, 1);
  // Herd animals placed on a railing step off it to their side (after everyone is placed, so the
  // other actors keep their places).
  function offRails(group) {
    for (const a of group) {
      const p = railing.segments.length && railing.pushOut(a.x, a.z, a.r, tmp);
      if (p && !houses.blocked(p.x, p.z, a.r)) place(a, p.x, p.z, a.heading);
    }
  }
  offRails(actors.filter(a => a.K.herd));

  // --------------------------------------------------------------- driving ----
  // Dynamic blocker of the current mover: car footprints (grown by its radius + 0.15 m) and the
  // player. A point is blocked when it lies deeper inside them than where the move started, so an
  // actor a car came close to can still step away but never closer.
  // The player is a separate term: centre distance moverKeep (a cow or horse that heard a bark keeps
  // REACT.herd.keep m), never closer than where the move started.
  let moverR = .3, moverDepth = 0, mover = null, moverSolid = false, moverRun = false, moverKeep = .6, moverPlayer = 0;
  const playerDepth = (x, z) => (player ? moverKeep - Math.hypot(x - player.x, z - player.z) : 0);
  function dynamicDepth(x, z) {
    let depth = 0;
    // Horses and the actors near them (queried by locomote) are solid circles to each other; a running
    // horse also to the other horses (walking ones only keep apart by separation).
    for (const b of near) if (b !== mover && (moverSolid ? b.kind !== 'horse' || moverRun : b.kind === 'horse')) depth = Math.max(depth, moverR + b.r - Math.hypot(x - b.x, z - b.z));
    for (const v of cars) {
      const s = v.pilot.state, f = v.type.footprint, m = moverR + CAR_MARGIN;
      if (!inFootprint(x, z, s, m, f)) continue;
      const dx = x - s.x, dz = z - s.z, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      depth = Math.max(depth, Math.min(f.halfLength + m - Math.abs(dx * fx + dz * fz), f.halfWidth + m - Math.abs(dx * fz - dz * fx)));
    }
    return depth;
  }
  const dynamicBlocked = (x, z) => dynamicDepth(x, z) > moverDepth + 1e-6 || playerDepth(x, z) > moverPlayer + 1e-6;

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

  // ------------------------------------------------- herds and the dog ----
  // A cow or horse that heard a bark (for HD.wary s) or is fleeing keeps HD.keep m from the player.
  const HD = REACT.herd;
  const wary = a => a.K.herd && (a.wary > 0 || Boolean(a.flee));
  // keepR: HD.keep, or a little less than where it was at the bark when that was closer.
  function herdKeep(a) {
    if (!player) return 0;
    const solid = a.r + player.r;
    if (!wary(a)) return solid;
    // Pinned (a fence behind, the dog in front) while the dog moves or presses against it: only the
    // bodies are solid, so it slides along the fence past the dog; pinned 0.1 s longer, it brushes
    // past the dog (0.3 m closer).
    if (a.pinned > HD.stuck && (playerSpeed > .5 || Math.hypot(a.x - player.x, a.z - player.z) < solid + .35)) return a.pinned > HD.stuck + .1 ? solid - .3 : solid;
    return Math.max(a.keepR, solid);
  }
  // Closest approach of the segment (ax, az) -> (tx, tz) to (bx, bz).
  function segClosest(ax, az, tx, tz, bx, bz) {
    const dx = tx - ax, dz = tz - az, l = dx * dx + dz * dz, t = l > 0 ? clamp(((bx - ax) * dx + (bz - az) * dz) / l, 0, 1) : 0;
    return Math.hypot(ax + dx * t - bx, az + dz * t - bz);
  }
  // Free run of a herd animal from where it stands along the unit direction (dx, dz): metres until
  // a house, fence, railing or the tile border, at most maxLen.
  // The first 3 m also stop at another actor's body (people, dogs, other cows or horses).
  const runNear = [];
  function freeRun(a, dx, dz, maxLen) {
    let x = a.x, z = a.z;
    hash.query(a.x, a.z, 4, runNear);
    for (let s = .5; s <= maxLen + 1e-9; s += .5) {
      const nx = a.x + dx * s, nz = a.z + dz * s;
      if (Math.abs(nx) > limit - 1 || Math.abs(nz) > limit - 1 || houses.blocked(nx, nz, a.r) || herdFences.blockedMove(x, z, nx, nz, a.r)) return s - .5;
      if (s <= 3) for (const b of runNear) if (b !== a && Math.hypot(nx - b.x, nz - b.z) < a.r + b.r && Math.hypot(nx - b.x, nz - b.z) < Math.hypot(a.x - b.x, a.z - b.z)) return s - .5;
      x = nx; z = nz;
    }
    return maxLen;
  }
  // Flight target away from the dog at (bx, bz). The preferred one (px, pz: the group's way) when its
  // straight way keeps min(now, HD.clear) m from the dog, ends HD.end m from it and does not point
  // where the animal just got stuck (avoid: heading or null); else the first open direction, nearest
  // to straight away from the dog first, on the preferred target's side first, up to len m (at
  // least 4 m open); else the most open one that keeps clear. -> ESC {x, z, preferred}
  const ESC = { x: 0, z: 0, preferred: true, via: false, vx: 0, vz: 0, clear: true };
  function escapeTarget(a, bx, bz, px, pz, len, avoid = null, end = HD.end, open = false) {
    const d0 = Math.hypot(a.x - bx, a.z - bz), need = Math.min(d0, HD.clear) - .05;
    // Headings it got stuck on in the last 3 s (avoid: the newest, remembered on the animal).
    if (avoid !== null) { (a.avoids ??= []).push({ h: avoid, t: a.t }); if (a.avoids.length > 4) a.avoids.shift(); }
    const avoided = h => a.avoids?.some(e => a.t - e.t < 3 && Math.abs(wrap(h - e.h)) < .6) ?? false;
    ESC.via = false; ESC.clear = true;
    // The railing guide's point on the way there (round a railing end, or in front of it).
    const g = aim(a, px, pz), gx = g.x, gz = g.z, guided = g.mode !== 'direct';
    const pl = Math.hypot(px - a.x, pz - a.z) || 1;
    if (Math.hypot(px - bx, pz - bz) >= end && !avoided(Math.atan2(gx - a.x, gz - a.z)) && (!open || freeRun(a, (px - a.x) / pl, (pz - a.z) / pl, pl) >= pl - .25)) {
      ESC.x = px; ESC.z = pz; ESC.preferred = true;
      if (segClosest(a.x, a.z, gx, gz, bx, bz) >= need && (!guided || segClosest(gx, gz, px, pz, bx, bz) >= need)) return ESC;
      // The way passes the dog: round it in a wide arc, through a point HD.clear + 1..2.5 m out
      // from the dog across the way (the side the way passes on first), when both legs keep clear
      // and the first is open.
      const dx = px - a.x, dz = pz - a.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l;
      const cross = (bx - a.x) * uz - (bz - a.z) * ux, first = cross >= 0 ? -1 : 1;
      if (!guided) for (const r of [HD.clear + 1, HD.clear + 2.5]) for (const sd of [first, -first]) {
        const vx = bx + uz * sd * r, vz = bz - ux * sd * r;
        const vl = Math.hypot(vx - a.x, vz - a.z);
        if (vl < 1e-3 || avoided(Math.atan2(vx - a.x, vz - a.z)) || segClosest(a.x, a.z, vx, vz, bx, bz) < need || segClosest(vx, vz, px, pz, bx, bz) < Math.min(HD.clear, r) - .05) continue;
        if (freeRun(a, (vx - a.x) / vl, (vz - a.z) / vl, vl) < vl - .5) continue;
        ESC.via = true; ESC.vx = vx; ESC.vz = vz;
        return ESC;
      }
    }
    const away = d0 > 1e-3 ? Math.atan2(a.x - bx, a.z - bz) : a.heading + Math.PI;
    const side = wrap(Math.atan2(px - a.x, pz - a.z) - away) >= 0 ? 1 : -1;
    // best: longest open way that keeps clear; wide: (when none does) the open way passing the dog widest.
    let best = -1, bh = away, wide = -1, wh = away, wl = 1;
    for (let k = 0; k <= 12; k++) {
      const h = away + side * (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 8, dx = Math.sin(h), dz = Math.cos(h);
      if (avoided(h)) continue;
      const run = freeRun(a, dx, dz, len), l = Math.max(0, run - .5), x = a.x + dx * l, z = a.z + dz * l;
      const pass = segClosest(a.x, a.z, x, z, bx, bz);
      if (pass < need) { if (run >= 2 && pass > wide) { wide = pass; wh = h; wl = l; } continue; }
      if (run >= Math.min(4, len) && Math.hypot(x - bx, z - bz) >= Math.min(end, d0 + 3)) { best = l; bh = h; break; }
      if (l > best) { best = l; bh = h; }
    }
    if (best < 1 && wide >= 0) { best = wl; bh = wh; ESC.clear = false; }
    const l = Math.max(best, 1);
    ESC.x = a.x + Math.sin(bh) * l; ESC.z = a.z + Math.cos(bh) * l; ESC.preferred = false;
    return ESC;
  }
  // The flight path now passes the player closer than it is (or than HD.clear): another way.
  const pathNearPlayer = (a, x, z) => {
    if (!player) return false;
    const d = Math.hypot(a.x - player.x, a.z - player.z);
    return d < HD.clear + 2 && segClosest(a.x, a.z, x, z, player.x, player.z) < Math.min(d, HD.clear) - .05;
  };
  // Seconds a fleeing animal has hardly moved within HD.clear m of the dog (replans keep it).
  function pin(a, moved, speed) {
    a.pinned = playerNear(a, HD.clear) && moved < speed * H * .3 ? (a.pinned ?? 0) + H : Math.max(0, (a.pinned ?? 0) - H);
  }
  const playerNear = (a, m) => player !== null && Math.hypot(a.x - player.x, a.z - player.z) < m;
  // A calm cow or horse the player presses against (within r + HD.contact, its wanted way
  // player.vx/vz, else its motion, into the animal) for HD.push s steps aside 2..3 m at a walk,
  // across the dog's way. Standing beside it or walking past is no push. -> true while stepping.
  function stepAside(a) {
    let mx = 0, mz = 0, push = false;
    if (player !== null && Math.hypot(a.x - player.x, a.z - player.z) < a.r + HD.contact + .3) {
      const intent = Number.isFinite(player.vx) && Number.isFinite(player.vz);
      mx = intent ? player.vx * H : player.x - (lastPX ?? player.x); mz = intent ? player.vz * H : player.z - (lastPZ ?? player.z);
      const ax = a.x - player.x, az = a.z - player.z, m = Math.hypot(mx, mz);
      push = m > HD.pushSpeed * H && mx * ax + mz * az > .5 * m * Math.hypot(ax, az);
    }
    a.pushT = push ? (a.pushT ?? 0) + H : 0;
    if (!a.aside && a.pushT > HD.push && player) {
      const away = Math.atan2(a.x - player.x, a.z - player.z);
      // Across the dog's line of motion, on the animal's side of it.
      const pref = Math.hypot(mx, mz) > 1e-3 ? Math.atan2(mx, mz) + (mx * (a.z - player.z) - mz * (a.x - player.x) > 0 ? -1 : 1) * Math.PI / 2 : away;
      const dist = range(a.rnd, HD.aside), t = escapeTarget(a, player.x, player.z, a.x + Math.sin(pref) * dist, a.z + Math.cos(pref) * dist, dist, null, 0, true);
      a.aside = { x: t.x, z: t.z, time: 5 };
      a.pushT = 0; a.stuck = 0; a.state = 'walk'; a.partner = null;
    }
    if (!a.aside) return false;
    const S = a.aside, moved = locomote(a, S.x, S.z, HD.asideSpeed[a.kind] ?? 1, true, true);
    a.speed = moved / H;
    if ((S.time -= H) <= 0 || Math.hypot(S.x - a.x, S.z - a.z) < .4 || a.stuck > .5) { a.aside = null; a.stuck = 0; }
    return true;
  }

  // Turn toward the target and move at speed with the collision step (apart: steer away from
  // actors close by). -> distance moved.
  // Collision step options of actor a (sets the current mover for dynamicBlocked).
  const moveOpts = { limit, radius: .3, houseMargin: .3, blockedPoint, fenceIndex, dynamicBlocked };
  function moveOptions(a, keep = herdKeep(a)) {
    moverR = a.r; mover = a; moverSolid = a.kind === 'horse'; moverRun = moverSolid && a.flee?.phase === 'run'; moverDepth = dynamicDepth(a.x, a.z);
    moverKeep = keep; moverPlayer = Math.max(0, playerDepth(a.x, a.z));
    moveOpts.radius = moveOpts.houseMargin = a.r; moveOpts.fenceIndex = a.K.herd ? herdFences : fenceIndex;
    return moveOpts;
  }
  // A fleeing animal pinned near the dog (HD.stuck s): of 24 short moves the collision step allows,
  // the one that ends farthest from the dog; it runs on that way. Once started it squeezes on for
  // HD.squeeze s and keeps its way (within 60 deg) until clear of the dog, so boxed in a corner it
  // slides past the dog instead of turning back and forth. -> distance moved (0: none free)
  function squeeze(a, speed) {
    if (!player) return 0;
    if (!playerNear(a, HD.clear + 1)) { a.sqH = null; a.sqT = 0; }
    if (a.pinned <= HD.stuck && !(a.sqT > 0)) return 0;
    // Squeezing it may brush past the dog (0.3 m closer than the bodies, as herdKeep pinned).
    const step = Math.max(speed, 1.2) * H, opts = moveOptions(a, a.r + player.r - .3), keepWay = a.sqH ?? null;
    let best = -Infinity, bx = 0, bz = 0, bh = 0;
    for (let k = 0; k < 24; k++) {
      const h = k * Math.PI / 12, n = stepMovement(a, Math.sin(h) * step, Math.cos(h) * step, opts), m = Math.hypot(n.x - a.x, n.z - a.z);
      if (m < step * .4) continue;
      const score = Math.hypot(n.x - player.x, n.z - player.z) + m + (keepWay !== null && Math.cos(h - keepWay) > .5 ? 2 : 0);
      if (score > best) { best = score; bx = n.x; bz = n.z; bh = h; }
    }
    if (best === -Infinity) { a.sqT = 0; return 0; }
    a.sqH = bh; a.sqT = a.sqT > 0 ? a.sqT - H : HD.squeeze;
    const moved = Math.hypot(bx - a.x, bz - a.z);
    a.x = bx; a.z = bz;
    a.heading = wrap(a.heading + clamp(wrap(bh - a.heading), -a.K.turn * H * 2, a.K.turn * H * 2));
    const F = a.flee;
    F.x = a.x + Math.sin(bh) * 5; F.z = a.z + Math.cos(bh) * 5; F.via = false; F.edge = -1; F.check = .6;
    a.stuck = 0; a.pinned = Math.max(0, a.pinned - 2 * H);
    return moved;
  }
  // sidestep: move toward the target at once (a step aside while still turning), not only along the
  // heading.
  function locomote(a, tx, tz, speed, apart = true, sidestep = false) {
    // Separation from nearby actors and the player.
    let sx = 0, sz = 0;
    hash.query(a.x, a.z, 2.2, near);
    if (apart) for (const b of near) {
      if (b === a) continue;
      const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz), min = a.r + b.r + .5;
      if (d > 1e-4 && d < min) { sx += dx / d * (min - d) / min; sz += dz / d * (min - d) / min; }
    }
    // Cows and horses also steer apart from the player dog (wider once they heard a bark).
    const keep = herdKeep(a);
    if (apart && player && a.K.herd) {
      // A fleeing one already runs a way chosen clear of the dog: a lighter push.
      const dx = a.x - player.x, dz = a.z - player.z, d = Math.hypot(dx, dz), min = keep + (wary(a) ? 1.5 : .6), w = a.flee ? .7 : 2;
      if (d > 1e-4 && d < min) { sx += dx / d * (min - d) / min * w; sz += dz / d * (min - d) / min * w; }
    }
    const dx = tx - a.x, dz = tz - a.z, l = Math.hypot(dx, dz) || 1;
    const want = Math.atan2(dx / l + sx * 1.5, dz / l + sz * 1.5);
    // Fleeing cows and horses turn quicker; a sidestep quicker still.
    const turn = a.K.turn * H * (sidestep ? 2 : a.flee && a.K.herd ? 1.6 : 1), diff = wrap(want - a.heading);
    a.heading = wrap(a.heading + clamp(diff, -turn, turn));
    if (speed <= 0) return 0;
    const d = speed * H * Math.max(sidestep ? .6 : .15, Math.cos(Math.min(Math.abs(diff), Math.PI / 2))), mh = sidestep ? want : a.heading;
    const next = stepMovement(a, Math.sin(mh) * d, Math.cos(mh) * d, moveOptions(a, keep));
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
    const r = routeTarget(a, tmp), t = aim(a, r.x, r.z);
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
      if (aimDist(a, t, a.link.x, a.link.z) < 1) { Object.assign(R, a.link.route); a.link = null; }
    } else {
      const ax = axisAt(edges[R.edge], R.s, tmp2);
      R.s = clamp(R.s + (a.x - ox) * ax.tx + (a.z - oz) * ax.tz, 0, edges[R.edge].length);
    }
    if (a.stuck > C.stuck) {
      a.stuck = 0;
      if (a.link) { a.link = null; R.dir = -R.dir; }
      else if (a.verge > 1.6 && !a.K.herd) { a.verge = Math.max(1.2, a.verge - 1.2); R.off = edges[R.edge].width / 2 + a.verge; }
      // A follower walking round (rejoin) moves its own line toward the road instead of turning back.
      else if (a.rejoin && R.off > edges[R.edge].width / 2 - .5) R.off -= 1.2;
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
        // A herd animal: the nearest verge spot not behind a railing (on along it to the next gap).
        if (a.K.herd) herdClearing(a, e, n.s, [side, -side]);
        a.stuck = 0;
        a.yieldAfter = null;
        a.state = 'walk'; a.partner = null;
        const L = a.lead ?? (a.leader ? a : null);
        if (L) { L.verge = range(L.rnd, [1.5, 3.5]); L.route.off = edges[L.route.edge].width / 2 + L.verge; }
      }
    }
    if (!a.clearing) return false;
    const c = a.clearing, speed = a.kind === 'cow' ? .8 : a.kind === 'horse' ? 1.1 : a.kind === 'dog' ? 1.6 : Math.max(a.cruise, 1);
    const g = aim(a, c.x, c.z), moved = locomote(a, g.x, g.z, speed), left = aimDist(a, g, c.x, c.z);
    a.speed = moved / H;
    // The near verge is cut off (the waiting car itself, a fence): step off to the far side instead.
    if (a.stuck > C.stuck && !c.flipped) {
      const e = edges[c.edge], p = vergeAt(e, c.s, -c.side, e.width / 2 + 2.5, tmp);
      Object.assign(c, { x: p.x, z: p.z, time: 12, flipped: true, side: -c.side });
      if (a.K.herd) herdClearing(a, e, c.s, [c.side]);
      a.stuck = 0;
    }
    if ((c.time -= H) <= 0 || left < .8 || roads.depth(a.x, a.z) < -1.5) {
      a.clearing = null;
      if (a.route && !a.link) {
        // Back on the route along this side.
        const n = nearestOnGraph(graph, a.x, a.z, 30);
        if (n && n.edge === a.route.edge) a.route.side = Math.sign((a.x - axisAt(edges[n.edge], n.s, tmp).x) * tmp.tz - (a.z - tmp.z) * tmp.tx) || a.route.side;
      }
    }
    return true;
  }

  // Clearing spot of a herd animal: the verge spot 2.5 m off the road nearest to it, on the given
  // sides, within 30 m along the edge, that no railing stands in front of; time to walk there.
  function herdClearing(a, e, s, sides) {
    if (!railing.runs.length) return;
    const c = a.clearing, hw = e.width / 2, p = {}, q = {};
    let bd = Infinity;
    for (const side of sides) for (let ds = -30; ds <= 30; ds += 2) {
      const ss = clamp(s + ds, 0, e.length);
      axisAt(e, ss, q); vergeAt(e, ss, side, hw + 2.5, p);
      if (railing.blockedMove(q.x, q.z, p.x, p.z, a.r + .1) || houses.blocked(p.x, p.z, a.r + .1)) continue;
      const d = Math.hypot(p.x - a.x, p.z - a.z) + Math.abs(ds) * .2;
      if (d < bd) { bd = d; Object.assign(c, { x: p.x, z: p.z, s: ss, side }); }
    }
    if (bd < Infinity) c.time = Math.max(c.time, bd / .8 + 6);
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
    hash.query(b.x, b.z, Math.max(REACT.person.hear, REACT.cow.hear, REACT.dog.hear, REACT.horse.hear), heardNear);
    for (const a of heardNear) {
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (a.kind === 'cow') { if (d <= REACT.cow.hear) { beWary(a, d); startFlee(a, b); } }
      else if (a.kind === 'horse') { if (d <= REACT.horse.hear && !a.clearing) { beWary(a, d); startHorseFlee(a, b); } }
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
  // Cow: trot to the far verge of the nearest road from the dog (or straight away without a road);
  // when that way passes the dog, another way (escapeTarget). avoid: heading it just got stuck on.
  // Heard a bark d m away: wary for HD.wary s, keeping HD.keep m from the dog (or 0.15 m less than d).
  function beWary(a, d) {
    a.keepR = a.wary > 0 ? Math.min(a.keepR, Math.max(d - .15, a.r + .3)) : clamp(d - .15, a.r + .3, HD.keep);
    a.wary = HD.wary;
  }
  function startFlee(a, b, avoid = null) {
    endRejoin(a); a.hold = null; a.aside = null;
    const R = REACT.cow, n = nearestOnGraph(graph, a.x, a.z, 30);
    let x, z, edge = -1, side = 0;
    if (n) {
      const e = edges[n.edge], ax = axisAt(e, n.s, tmp);
      side = fleeSide(sideOf(a.x, a.z, ax.x, ax.z, ax.tx, ax.tz), sideOf(b.x, b.z, ax.x, ax.z, ax.tx, ax.tz));
      const along = (a.x - b.x) * ax.tx + (a.z - b.z) * ax.tz >= 0 ? 1 : -1;
      let p = vergeAt(e, clamp(n.s + along * R.ahead, 0, e.length), side, e.width / 2 + R.verge, tmp);
      // That verge spot behind a railing: on along the road to the next gap (up to 10 m further).
      for (let ds = R.ahead; ds <= R.ahead + 10 && railing.segments.length; ds += 1) {
        const s = clamp(n.s + along * ds, 0, e.length), q = vergeAt(e, s, side, e.width / 2 + R.verge, {}), c = axisAt(e, s, tmp2);
        if (!railing.blockedMove(c.x, c.z, q.x, q.z, a.r + .1)) { p = q; break; }
      }
      x = p.x; z = p.z; edge = n.edge;
    } else {
      const dx = a.x - b.x, dz = a.z - b.z, l = Math.hypot(dx, dz) || 1;
      x = a.x + dx / l * R.away; z = a.z + dz / l * R.away;
    }
    const t = escapeTarget(a, b.x, b.z, x, z, R.away + 2, avoid);
    a.flee = { x: t.x, z: t.z, time: R.time, edge: t.preferred ? edge : -1, side: t.preferred ? side : 0, check: t.clear ? .2 : .6, via: t.via, vx: t.vx, vz: t.vz };
    a.state = 'flee'; a.stuck = 0;
  }
  // The run goes on while the player is near (HD.lookFrom): at its end, stuck, or when the way
  // ahead now passes the dog.
  // Through the waypoint round the dog first (until within 1.5 m of it, or the straight way keeps
  // clear of the dog again). -> {x, z} to head for
  function fleeGoal(a, F) {
    if (F.via && (Math.hypot(F.vx - a.x, F.vz - a.z) < 1.5 || !pathNearPlayer(a, F.x, F.z) && player)) F.via = false;
    if (F.via) { aimOut.x = F.vx; aimOut.z = F.vz; aimOut.mode = 'direct'; return aimOut; }
    return aim(a, F.x, F.z);
  }
  const fleeLeft = (a, F, g) => (F.via ? Math.hypot(F.vx - a.x, F.vz - a.z) + Math.hypot(F.x - F.vx, F.z - F.vz) : aimDist(a, g, F.x, F.z));
  function fleeStep(a) {
    const F = a.flee, g = fleeGoal(a, F), left = fleeLeft(a, F, g), speed = playerNear(a, HD.lookFrom) ? REACT.cow.spooked : REACT.cow.speed;
    const squeezed = squeeze(a, speed);
    if (squeezed) return squeezed / H;
    const moved = locomote(a, g.x, g.z, speed, true, playerNear(a, HD.clear));
    pin(a, moved, speed);
    F.time -= H;
    const near = playerNear(a, HD.lookFrom);
    if (near && a.stuck > HD.stuck) { startFlee(a, player, Math.atan2(g.x - a.x, g.z - a.z)); return moved / H; }
    if ((F.check -= H) <= 0) { F.check = .2; if (pathNearPlayer(a, g.x, g.z)) { startFlee(a, player); return moved / H; } }
    if (F.time <= 0 || left < 1 || a.stuck > 2) {
      if (near) { startFlee(a, player, a.stuck > HD.stuck ? Math.atan2(g.x - a.x, g.z - a.z) : null); return moved / H; }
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
    a.wary = Math.max(0, (a.wary ?? 0) - H);
    if (clearRoad(a)) { speed = a.speed; a.flee = null; a.aside = null; }
    else if (a.flee) speed = fleeStep(a);
    else if (stepAside(a)) speed = a.speed;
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
      const ox = L.x - fx * a.offset.back + fz * a.offset.side, oz = L.z - fz * a.offset.back - fx * a.offset.side;
      const g = aim(a, ox, oz), tx = g.x, tz = g.z, d = aimDist(a, g, ox, oz);
      if (a.rejoin) rejoinStep(a, d, tx, tz, .8);
      if (a.rejoin) speed = a.speed;
      else if (d > 2 && !holding(a, L) && !mustWait(a, tx, tz)) {
        a.state = 'walk';
        speed = locomote(a, tx, tz, clamp(.3 + .3 * (d - 2), .3, 1.1)) / H;
        if (a.stuck > 3) followerStuck(a, L, d);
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

  // ---------------------------------------------------------------- horses ----
  // Run off from a bark: head up (alert), then to the far verge 15..25 m away from the dog, along the
  // road away from it (the whole group the same way, from its middle); a horse whose way would pass
  // the dog runs its own way (escapeTarget) and joins the group later. Stop and look back at the dog
  // only HD.lookFrom m or more from it, then graze. run: straight into the run (no alert pause);
  // avoid: heading it just got stuck on.
  function startHorseFlee(a, b, run = false, avoid = null) {
    endRejoin(a); a.hold = null; a.aside = null;
    const R = REACT.horse, n = nearestOnGraph(graph, a.x, a.z, 30), dist = range(a.rnd, R.dist);
    let x, z, edge = -1, side = 0;
    if (n) {
      const e = edges[n.edge], ax = axisAt(e, n.s, tmp);
      side = fleeSide(sideOf(a.x, a.z, ax.x, ax.z, ax.tx, ax.tz), sideOf(b.x, b.z, ax.x, ax.z, ax.tx, ax.tz));
      // The whole group runs the same way along the road: away from the dog as seen from its middle.
      const L = a.lead ?? a, group = L.members ?? [];
      let cx = L.x, cz = L.z;
      for (const m of group) { cx += m.x; cz += m.z; }
      cx /= group.length + 1; cz /= group.length + 1;
      const along = (cx - b.x) * ax.tx + (cz - b.z) * ax.tz >= 0 ? 1 : -1;
      const off = e.width / 2 + range(a.rnd, R.verge), lat = (a.x - ax.x) * ax.tz - (a.z - ax.z) * ax.tx;
      const ahead = Math.sqrt(Math.max(0, dist * dist - (side * off - lat) ** 2));
      const p = vergeAt(e, clamp(n.s + along * ahead, 1, e.length - 1), side, off, tmp);
      x = p.x; z = p.z; edge = n.edge;
    } else {
      const dx = a.x - b.x, dz = a.z - b.z, l = Math.hypot(dx, dz) || 1;
      x = a.x + dx / l * dist; z = a.z + dz / l * dist;
    }
    const t = escapeTarget(a, b.x, b.z, x, z, dist, avoid);
    if (!t.preferred) edge = -1;
    const F = a.flee ??= {};
    const v = F.phase === 'run' ? F.v : 0, close = Math.hypot(a.x - b.x, a.z - b.z) < HD.clear;
    Object.assign(F, { phase: v > 0 || run || close ? 'run' : 'alert', t: 0, alert: range(a.rnd, R.alert), x: t.x, z: t.z, top: range(a.rnd, R.speed), v, edge, side, look: range(a.rnd, R.look), bx: b.x, bz: b.z, check: t.clear ? .2 : .6, via: t.via, vx: t.vx, vz: t.vz });
    a.state = 'flee'; a.stuck = 0; a.partner = null;
  }
  function horseFleeStep(a) {
    const F = a.flee, R = REACT.horse;
    F.t += H;
    if (F.phase === 'alert') {
      locomote(a, F.via ? F.vx : F.x, F.via ? F.vz : F.z, 0);
      if (F.t >= F.alert || playerNear(a, HD.clear)) { F.phase = 'run'; F.t = 0; }
      return 0;
    }
    if (F.phase === 'run') {
      const g = fleeGoal(a, F), gx = g.x, gz = g.z, d = fleeLeft(a, F, g), want = horseRunSpeed(d, F.top);
      F.v = F.v < want ? Math.min(want, F.v + R.accel * H) : Math.max(want, F.v - R.decel * H);
      const v = Math.max(F.v, playerNear(a, HD.clear) ? 1.5 : 0), squeezed = squeeze(a, v);
      if (squeezed) return squeezed / H;
      const moved = locomote(a, gx, gz, v, true, playerNear(a, HD.clear)), near = playerNear(a, HD.lookFrom);
      pin(a, moved, v);
      F.check -= H;
      const check = F.check <= 0;
      if (check) F.check = .2;
      // Near the dog: stuck means another way, a way past the dog means another way, the end of
      // the run means run on; looking back only from a distance.
      if (near && a.stuck > HD.stuck) startHorseFlee(a, player, true, Math.atan2(gx - a.x, gz - a.z));
      else if (check && pathNearPlayer(a, gx, gz)) startHorseFlee(a, player, true);
      else if (d < .8 || F.t > R.time || a.stuck > .8) {
        if (near) startHorseFlee(a, player, true, a.stuck > HD.stuck ? Math.atan2(gx - a.x, gz - a.z) : null);
        else { F.phase = 'look'; F.t = 0; F.v = 0; a.stuck = 0; }
      }
      return moved / H;
    }
    // Look back at the dog (where it barked, or where it is now), straight at it, then graze; the dog
    // coming close again: run on.
    if (playerNear(a, HD.lookFrom - .5)) { startHorseFlee(a, player, true); return 0; }
    locomote(a, player ? player.x : F.bx, player ? player.z : F.bz, 0, false);
    if (F.t >= F.look) {
      a.flee = null; a.state = 'graze'; a.timer = range(a.rnd, R.rest);
      // The group keeps to the verge it ran to.
      if (a.leader && a.route && !a.link && F.edge === a.route.edge && F.side) {
        a.route.side = F.side; a.verge = R.verge[0]; a.route.off = edges[a.route.edge].width / 2 + a.verge;
      }
    }
    return 0;
  }
  // A follower fenced off from its spot by the leader walks along the road on its own route (its
  // current line beside the road, toward the leader) until the spot is in straight reach again.
  function startRejoin(a, L) {
    const n = nearestOnGraph(graph, a.x, a.z, 40);
    if (!n) return false;
    const e = edges[n.edge], ax = axisAt(e, n.s, tmp), lat = (a.x - ax.x) * ax.tz - (a.z - ax.z) * ax.tx;
    const dir = (L.x - a.x) * ax.tx + (L.z - a.z) * ax.tz >= 0 ? 1 : -1;
    a.route = { edge: n.edge, s: n.s, dir, side: Math.sign(lat) || 1, off: Math.max(e.width / 2 + .5, Math.abs(lat)) };
    a.link = null; a.rejoin = { t: 0, x: a.x, z: a.z, stall: 0 };
    return true;
  }
  // Round a fence: along the road on its own line until the leader's spot is in straight reach.
  // No headway for 6 s (fenced in): it gives up and grazes until the leader has moved 6 m.
  function rejoinStep(a, d, tx, tz, speed) {
    const J = a.rejoin;
    J.t += H;
    if (Math.hypot(a.x - J.x, a.z - J.z) > 1) { J.x = a.x; J.z = a.z; J.stall = 0; } else J.stall += H;
    if (J.stall > 6) { endRejoin(a); a.hold = { x: a.lead.x, z: a.lead.z, m: 6 }; }
    else if (d < 6 || J.t > 40 || (J.t > 2 && pathOpen(a, tx, tz))) endRejoin(a);
    else { a.state = 'walk'; a.speed = follow(a, speed) / H; }
  }
  // The straight walk to (tx, tz) is open: no house, fence or railing on it or closer than the
  // radius anywhere along it (sampled like stepMovement; the fence rule alone checks only the end point).
  function pathOpen(a, tx, tz) {
    const n = Math.ceil(Math.hypot(tx - a.x, tz - a.z) / .4), fi = a.K.herd ? herdFences : fenceIndex;
    let x = a.x, z = a.z;
    for (let k = 1; k <= n; k++) {
      const nx = lerp(a.x, tx, k / n), nz = lerp(a.z, tz, k / n);
      if (fi.blockedMove(x, z, nx, nz, a.r) || houses.blocked(nx, nz, a.r)) return false;
      x = nx; z = nz;
    }
    return true;
  }
  // A follower that cannot get to its spot: close to the herd it stays where it is (grazes) until
  // the leader has moved on; further off it walks round along the road (or tries the other side).
  function followerStuck(a, L, d) {
    a.stuck = 0;
    if (d < 8) a.hold = { x: L.x, z: L.z, m: 2 };
    else if (!startRejoin(a, L)) a.offset.side = -a.offset.side;
  }
  function holding(a, L) {
    if (a.hold && Math.hypot(L.x - a.hold.x, L.z - a.hold.z) > a.hold.m) a.hold = null;
    return a.hold !== null && a.hold !== undefined;
  }
  function endRejoin(a) {
    if (!a.rejoin) return;
    a.rejoin = null; a.link = null; a.route = a.lead.route; a.stuck = 0;
  }
  const gait = { amount: 0, trot: 0, gallop: 0 };
  function horse(a) {
    a.t += H;
    const K = a.K;
    let speed = 0;
    a.wary = Math.max(0, (a.wary ?? 0) - H);
    if (clearRoad(a)) { speed = a.speed; a.flee = null; a.aside = null; }
    else if (a.flee) speed = horseFleeStep(a);
    else if (stepAside(a)) speed = a.speed;
    else if (a.leader) {
      if ((a.timer -= H) <= 0) {
        const u = a.rnd();
        a.state = a.state !== 'walk' ? 'walk' : u < .7 ? 'graze' : 'stand';
        a.timer = a.state === 'graze' ? range(a.rnd, [12, 35]) : a.state === 'stand' ? range(a.rnd, [5, 12]) : range(a.rnd, [12, 30]);
        if (a.state === 'walk' && roads.depth(a.x, a.z) > 0 && a.rnd() < .6) { a.verge = range(a.rnd, [1, 3.5]); a.route.off = edges[a.route.edge].width / 2 + a.verge; }
        else if (a.state === 'walk' && a.rnd() < .35) { a.verge = range(a.rnd, K.verge); a.route.off = edges[a.route.edge].width / 2 + a.verge; }
      }
      if (a.state === 'walk') speed = follow(a, a.cruise) / H;
      else locomote(a, a.x + Math.sin(a.heading), a.z + Math.cos(a.heading), 0);
    } else {
      const L = a.lead, fx = Math.sin(L.heading), fz = Math.cos(L.heading);
      let tx = L.x - fx * a.offset.back + fz * a.offset.side, tz = L.z - fz * a.offset.back - fx * a.offset.side;
      // Keep to the leader's side away from the road (no walking back in front of a waiting car).
      const depth = roads.depth(tx, tz);
      if (depth > -1) {
        const mx = L.x - fx * a.offset.back - fz * a.offset.side, mz = L.z - fz * a.offset.back + fx * a.offset.side;
        if (roads.depth(mx, mz) < depth - .5) { a.offset.side = -a.offset.side; tx = mx; tz = mz; }
      }
      const g = aim(a, tx, tz), d = aimDist(a, g, tx, tz);
      tx = g.x; tz = g.z;
      if (a.rejoin) rejoinStep(a, d, tx, tz, 1.3);
      if (a.rejoin) speed = a.speed;
      else if (d > 2.5 && !holding(a, L) && !mustWait(a, tx, tz)) {
        a.state = 'walk';
        speed = locomote(a, tx, tz, clamp(.4 + .35 * (d - 2.5), .4, 1.5)) / H;
        if (a.stuck > 3) followerStuck(a, L, d);
      } else {
        if (a.state === 'walk' || a.state === 'flee') { a.state = L.state === 'graze' || a.rnd() < .6 ? 'graze' : 'stand'; a.timer = range(a.rnd, [5, 18]); }
        if ((a.timer -= H) <= 0) { a.state = a.state === 'graze' ? 'stand' : 'graze'; a.timer = range(a.rnd, [5, 18]); }
        locomote(a, a.x + Math.sin(a.heading), a.z + Math.cos(a.heading), 0);
      }
    }
    a.speed = speed;
    horseGait(speed, gait);
    a.amount = damp(a.amount, gait.amount, .25, H);
    a.trot = damp(a.trot, gait.trot, .3, H);
    a.gallop = damp(a.gallop ?? 0, gait.gallop, .35, H);
    a.phase = (a.phase + speed * H / (horseStride(HORSE_RIG, a.amount, a.trot, a.gallop) * a.scale)) % 1;
    const graze = !a.flee && a.state === 'graze';
    a.sniff = damp(a.sniff, graze ? HORSE_GRAZE.sniff : 0, .7, H);
    a.jaw = a.sniff / HORSE_GRAZE.sniff * HORSE_GRAZE.jaw + (graze ? .06 * Math.sin(a.t * 4.5) : 0);
    const alert = a.flee ? (a.flee.phase === 'run' ? .25 : 1) : a.state === 'stand' ? .15 : 0;
    a.bark = damp(a.bark, alert, .2, H);
    // Tail swish now and then.
    if ((a.swish = (a.swish ?? range(a.rnd, [2, 8])) - H) <= 0) a.swish = range(a.rnd, [3, 10]);
    a.wag = damp(a.wag, a.swish < 1 && !a.flee ? 1 : .2, .15, H);
    quadPose(a, .8, .3);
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
      if (a.K.herd && !a.leader) continue;
      const group = a.members ? [a, ...a.members] : [a];
      if (!group.every(far)) continue;
      const c = freeCandidate(ringOk, a.K, a.kind === 'horse' ? horseRandom : random);
      if (!c) continue;
      a.rnd = randomGenerator(mixSeed(seed, 0xbeef + a.id * 131 + steps));
      initRoute(a, c, a.K);
      a.state = 'walk'; a.timer = range(a.rnd, [3, 10]); a.partner = null;
      if (a.kind === 'horse') a.flee = null;
      for (const m of a.members ? [a, ...a.members] : [a]) { m.aside = null; m.wary = 0; m.pushT = 0; if (m.kind === 'cow') m.flee = null; }
      if (a.members) spawnHerd(a, a.members);
      if (a.K.herd) offRails(a.members ? [a, ...a.members] : [a]);
    }
  }

  function stepOnce(ctx) {
    cars = ctx.cars ?? [];
    player = ctx.player && ctx.player.r ? ctx.player : null;
    playerSpeed = player && lastPX !== null ? Math.hypot(player.x - lastPX, player.z - lastPZ) / H : 0;
    if (heard.length) { for (const b of heard) hearBark(b); heard.length = 0; }
    for (const a of actors) { a.px = a.x; a.pz = a.z; a.ph = a.heading; a.py = a.y; a.jumped = false; a.blockMark = false; }
    for (const v of cars) {
      const s = v.pilot.state, b = s.blockedBy?.actor;
      if (b && Math.abs(s.speed) < .05) {
        b.blockMark = true;
        // A car held up by one horse waits for the group: they all step off together.
        if (b.kind === 'horse') { const L = b.lead ?? b; L.blockMark = true; for (const m of L.members ?? []) m.blockMark = true; }
      }
    }
    for (const a of actors) a.blocking = a.blockMark ? a.blocking + H : 0;
    for (const a of actors) {
      if (a.kind === 'cow') cow(a); else if (a.kind === 'dog') dog(a); else if (a.kind === 'horse') horse(a); else person(a);
    }
    steps++;
    lastPX = player?.x ?? null; lastPZ = player?.z ?? null;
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
    count(kind) { return actors.filter(a => kind === 'people' ? !ANIMALS.has(a.kind) : a.kind === kind).length; },
  };
}

// Drawn pose of an actor between its last two steps (alpha 0..1). -> {x, y, z, heading}
export function lerpPose(a, alpha, out = {}) {
  const t = a.jumped ? 1 : alpha;
  out.x = lerp(a.px, a.x, t); out.z = lerp(a.pz, a.z, t); out.y = lerp(a.py, a.y, t);
  out.heading = a.ph + wrap(a.heading - a.ph) * t;
  return out;
}
