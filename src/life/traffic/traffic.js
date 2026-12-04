// Vehicles of the life layer: a fleet of lane pilots on one fixed step, their pose on the drawn
// ground and flat instance states for vehicles/mesh.js. Pure, no three.js.
// - Following: every pilot sees the others' footprints as obstacle boxes (bumper gap 5 m plus 1.2 s,
//   lanePilot.js); the player (and later people, animals) are point obstacles.
// - Junctions: a car about to enter yields (stops at the connector start) to a conflicting car that
//   is inside or arrives soon and has priority: asphalt over dirt, then on equal class the car from
//   the right, and a left turn yields to oncoming traffic. A car that cannot stop any more, or is
//   inside, never yields. A car waiting longer than `force` seconds goes first (longest wait, then
//   lowest id), so nobody waits forever.
// - Spawn and despawn off screen: new cars appear on a lane point 150..300 m by road from the player,
//   at least 60 m away in a straight line, outside visible(x, z) and clear of other cars; cars leave
//   when farther than 350 m or about to turn round at a portal, while not visible. The first car
//   (showcase) starts 40..90 m ahead of the start view as before; the rest start off screen.
// freeze (seconds) runs the fleet to that time on the first update with that update's context, then
// holds it.
import { createLanePilot, startAhead, seededStart, mixSeed, PILOT } from './lanePilot.js';
import { MAIN_STREET, sampleLane, nearestOnGraph } from '../graph/laneGraph.js';
import { groundPose, smoothPose, inFootprint } from '../vehicles/pose.js';
import { VEHICLE_TYPES } from '../vehicles/types.js';
import { randomGenerator } from '../../geo.js';

const TAU = Math.PI * 2;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export const FLEET = Object.freeze({
  spawnEvery: 15, // steps between spawn / despawn checks (0.25 s)
  near: 150, far: 300, minPlayer: 60, despawn: 350, portal: 30, clearance: 25, candidateStep: 8,
  look: 30, eta: 6, force: 8, // junctions: look ahead (m), arrival window (s), forced go after waiting (s)
});

// Vehicles for a lifeDensity (0..2): 4 at 1, 6 at 2.
export function fleetSize(density) {
  const d = Math.max(0, Math.min(2, density ?? 1));
  return Math.min(6, Math.round(d <= 1 ? 4 * d : 4 + 2 * (d - 1)));
}

// Visibility cone of a view {x, z, fx, fz} (half angle, near distance under which all counts): a
// stand-in for the camera frustum before the first frame and in tests.
export function viewCone(view, { halfAngle = 1.05, near = 25 } = {}) {
  const c = Math.cos(halfAngle);
  return (x, z) => {
    const dx = x - view.x, dz = z - view.z, d = Math.hypot(dx, dz);
    return d < near || (dx * view.fx + dz * view.fz) / d > c;
  };
}

// Road distances from a point of the graph to every node (Dijkstra over the few nodes).
function nodeDistances(graph, at) {
  const dist = graph.nodes.map(() => Infinity), e0 = graph.edges[at.edge];
  dist[e0.a] = Math.min(dist[e0.a], at.s); dist[e0.b] = Math.min(dist[e0.b], e0.length - at.s);
  const done = new Set();
  for (;;) {
    let n = -1;
    for (let i = 0; i < dist.length; i++) if (!done.has(i) && dist[i] < Infinity && (n < 0 || dist[i] < dist[n])) n = i;
    if (n < 0) break;
    done.add(n);
    for (const id of graph.nodes[n].edges) {
      const e = graph.edges[id], m = e.a === n ? e.b : e.a;
      if (dist[n] + e.length < dist[m]) dist[m] = dist[n] + e.length;
    }
  }
  return dist;
}

// Road distance from the player point `at` {edge, s} (with its node distances) to axis point (edge, s).
function roadDistance(graph, at, nodes, edge, s) {
  const e = graph.edges[edge];
  const via = Math.min(nodes[e.a] + s, nodes[e.b] + e.length - s);
  return edge === at.edge ? Math.min(via, Math.abs(s - at.s)) : via;
}

// view: {x, z, fx, fz} start viewpoint and unit view direction; ground(x, z): the drawn surface.
// max: fleet size; visible(x, z): the start view's visibility (default: viewCone(view)).
// types: [{name, dims, footprint}] vehicle types, picked per car by seed (car 0: types[0]).
// starts: [{edge, dir, s}] explicit initial cars instead of the showcase car and off-screen spawns.
export function createTraffic({ graph, ground = () => 0, seed = 1, max = 1, view = null, freeze = null, street = MAIN_STREET, visible = null, types = null, starts = null, config = FLEET } = {}) {
  const F = { ...FLEET, ...config };
  const kinds = types ?? VEHICLE_TYPES;
  const random = randomGenerator(mixSeed(seed, 0x27d4eb2f));
  const vehicles = [];
  const startVisible = visible ?? (view ? viewCone(view) : () => false);
  let serial = 0, steps = 0, acc = 0, frozen = false;

  // Spawn candidates: lane points every few metres, clear of the nodes.
  const candidates = [];
  for (const e of graph.edges) for (const dir of ['fwd', 'bwd'])
    for (let s = 12; s <= e.length - 30; s += F.candidateStep) {
      const p = sampleLane(e, dir, s);
      candidates.push({ edge: e.id, dir, s, axisS: dir === 'fwd' ? s : e.length - s, x: p.x, z: p.z });
    }

  function typeFor(k) {
    if (k === 0 || kinds.length === 1) return kinds[0];
    return kinds[mixSeed(seed, 0x51ed27 + k) % kinds.length];
  }

  function addVehicle(start) {
    const k = serial++, type = typeFor(k), s = k === 0 ? seed : mixSeed(seed, 0x1000 + k);
    const pilot = createLanePilot(graph, {
      seed: s, start,
      config: { id: k, wheelbase: type.dims.wheelbase, footprint: type.footprint, halfWidth: type.dims.width / 2, overhang: (type.dims.length - type.dims.wheelbase) / 2 },
    });
    const v = { id: k, type, pilot, pose: null, instance: { paint: mixSeed(seed, 0xa11ce + k) % type.paints.length }, wait: 0, yielding: false };
    vehicles.push(v);
    refreshOne(v, 0, true);
    return v;
  }

  // A spawn point for the player at (px, pz), or null.
  function spawnPoint(px, pz, isVisible) {
    const near = nearestOnGraph(graph, px, pz);
    if (!near) return null;
    const at = { edge: near.edge, s: near.s }, nodes = nodeDistances(graph, at);
    const ok = candidates.filter(c => {
      if (Math.hypot(c.x - px, c.z - pz) < F.minPlayer) return false;
      const d = roadDistance(graph, at, nodes, c.edge, c.axisS);
      if (d < F.near || d > F.far || isVisible(c.x, c.z)) return false;
      return vehicles.every(v => Math.hypot(v.pilot.state.x - c.x, v.pilot.state.z - c.z) > F.clearance);
    });
    return ok.length ? ok[Math.floor(random() * ok.length)] : null;
  }

  // Initial fleet: the showcase car ahead of the start view, the rest off screen.
  if (starts) for (const at of starts) addVehicle(at);
  else if (max > 0) {
    const first = (view && startAhead(graph, view, seed, { name: street })) || seededStart(graph, seed);
    addVehicle(first);
    for (let i = 1; i < max && view; i++) {
      const p = spawnPoint(view.x, view.z, startVisible);
      if (p) addVehicle(p);
    }
  }

  function refreshOne(v, dt, snap) {
    const s = v.pilot.state, d = v.type.dims;
    v.pose = smoothPose(snap ? null : v.pose, groundPose(ground, s.x, s.z, s.heading, { wheelbase: d.wheelbase, track: d.track }), dt);
    Object.assign(v.instance, {
      x: s.x, y: v.pose.y, z: s.z, yaw: s.heading, pitch: v.pose.pitch, roll: v.pose.roll, scale: 1,
      brake: s.braking ? 1 : 0, spin: (s.travel / d.wheelRadius) % TAU, steer: s.steer,
    });
  }

  // Junction priority: does car a (junction ja) go before car b (jb)?
  function before(a, ja, b, jb) {
    if (ja.fromCls !== jb.fromCls) return ja.fromCls === 'asphalt';
    const rel = wrap(jb.heading - ja.heading), left = j => j.turn > PILOT.turnAngle;
    if (Math.abs(rel) > 2.36) { // oncoming: a left turn yields
      if (left(ja) !== left(jb)) return !left(ja);
    } else if (rel > .79) return false; // b comes from a's right
    else if (rel < -.79) return true; // b comes from a's left
    return a.id < b.id;
  }
  // Movements through one node that cross: same way in never (following handles it); oncoming only
  // when one turns left.
  function conflict(ja, jb) {
    const rel = wrap(jb.heading - ja.heading);
    if (Math.abs(rel) < .79) return false;
    if (Math.abs(rel) > 2.36) return ja.turn > PILOT.turnAngle || jb.turn > PILOT.turnAngle;
    return true;
  }

  const ctls = [];
  function junctionControls() {
    const info = vehicles.map(v => {
      const j = v.pilot.junction(F.look), sp = Math.max(0, v.pilot.state.speed);
      if (!j) return null;
      // Committed: inside, or too close to stop comfortably.
      j.committed = j.dist < sp * sp / (2 * v.pilot.config.brake * 1.5) + .2;
      j.eta = j.dist / Math.max(sp, 2);
      return j;
    });
    const turns = vehicles.map(v => v.pilot.turnAhead());
    vehicles.forEach((v, i) => {
      const ja = info[i];
      ctls[i] = ctls[i] ?? { stop: Infinity, junction: false };
      ctls[i].stop = Infinity; ctls[i].junction = false;
      // Road end: while another car turns round there (or gets there first), wait clear of its turn.
      const ta = turns[i];
      if (ta && vehicles.some((b, k) => k !== i && ((b.pilot.piece.kind === 'turn' && b.pilot.piece.edge === ta.edge && b.pilot.piece.fromDir === ta.dir)
        || (turns[k]?.edge === ta.edge && turns[k].dir === ta.dir && turns[k].dist < ta.dist)))) ctls[i].stop = Math.max(0, ta.dist - ta.clear - 3);
      if (!ja || ja.committed) return;
      const forced = v.wait > F.force;
      for (let k = 0; k < vehicles.length; k++) {
        const jb = info[k], b = vehicles[k];
        if (k === i || !jb || jb.node !== ja.node || !conflict(ja, jb)) continue;
        let yieldTo;
        if (jb.committed) yieldTo = true;
        else if (jb.eta > F.eta) yieldTo = false;
        else if (forced || b.wait > F.force) yieldTo = !(forced && (b.wait < v.wait || (b.wait === v.wait && v.id < b.id)));
        else yieldTo = !before(v, ja, b, jb);
        if (yieldTo) { ctls[i].stop = Math.min(ctls[i].stop, Math.max(0, ja.dist - 1)); ctls[i].junction = true; break; }
      }
    });
  }

  const obstacles = [];
  function stepOnce(ctx) {
    obstacles.length = 0;
    for (const o of ctx.obstacles ?? []) obstacles.push(o);
    for (const v of vehicles) obstacles.push(v.pilot.box());
    junctionControls();
    vehicles.forEach((v, i) => {
      v.pilot.tick(obstacles, ctls[i]);
      const s = v.pilot.state;
      v.yielding = ctls[i].junction;
      v.wait = Math.abs(s.speed) < .1 && (ctls[i].stop < Infinity || s.waiting) ? v.wait + PILOT.step : 0;
    });
    steps++;
    if (steps % F.spawnEvery === 0 && ctx.player) cycle(ctx);
  }

  // Despawn far or portal-bound cars out of view, spawn up to max.
  function cycle(ctx) {
    const isVisible = ctx.visible ?? startVisible, { x: px, z: pz } = ctx.player;
    const near = nearestOnGraph(graph, px, pz);
    if (!near) return;
    const at = { edge: near.edge, s: near.s }, nodes = nodeDistances(graph, at);
    for (let i = vehicles.length - 1; i >= 0; i--) {
      const v = vehicles[i], s = v.pilot.state;
      if (isVisible(s.x, s.z)) continue;
      const piece = v.pilot.piece;
      let gone;
      if (piece.kind === 'lane') {
        const e = graph.edges[piece.edge], axisS = piece.dir === 'fwd' ? piece.s0 + v.pilot.pieceU : e.length - piece.s0 - v.pilot.pieceU;
        gone = roadDistance(graph, at, nodes, e.id, Math.max(0, Math.min(e.length, axisS))) > F.despawn;
        const end = graph.nodes[piece.dir === 'fwd' ? e.b : e.a];
        if (piece.exit?.kind === 'turn' && end.portal && piece.length - v.pilot.pieceU < F.portal) gone = true;
      } else gone = Math.hypot(s.x - px, s.z - pz) > F.despawn;
      if (gone) { vehicles.splice(i, 1); ctls.splice(i, 1); }
    }
    if (vehicles.length < max) {
      const p = spawnPoint(px, pz, isVisible);
      if (p) addVehicle(p);
    }
  }

  // Instance states, all and per type (arrays reused frame to frame).
  const all = [], byType = Object.fromEntries(kinds.map(t => [t.name, []]));
  function refresh(dt, snap) {
    all.length = 0;
    for (const list of Object.values(byType)) list.length = 0;
    for (const v of vehicles) { refreshOne(v, dt, snap); all.push(v.instance); byType[v.type.name].push(v.instance); }
  }
  refresh(0, true);

  return {
    vehicles,
    get time() { return steps * PILOT.step; },
    get instances() { return all; },
    // Instance states of one type (vehicles/types.js name).
    instancesOf(name) { return byType[name] ?? []; },
    types: kinds,
    // obstacles: [{x, z, r}] (the player); ctx: {player: {x, z}, visible(x, z)} (spawn / despawn).
    update(dt, obstacles = [], ctx = {}) {
      const c = { ...ctx, obstacles };
      if (freeze !== null) {
        if (!frozen) { const target = Math.round(freeze / PILOT.step); while (steps < target) stepOnce(c); refresh(0, true); frozen = true; }
        return this.instances;
      }
      acc += Math.max(0, dt);
      while (acc >= PILOT.step - 1e-9) { stepOnce(c); acc -= PILOT.step; }
      refresh(dt, false);
      return this.instances;
    },
    // Inside a vehicle footprint grown by margin (the player's radius).
    blocked(x, z, margin = 0) { return vehicles.some(v => inFootprint(x, z, v.pilot.state, margin, v.type.footprint)); },
  };
}
