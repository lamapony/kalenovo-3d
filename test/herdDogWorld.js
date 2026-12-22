// Shared world for the herd and dog tests (herdDog*.test.js): real street data, actors with the
// life traffic, and the player dog with the player's own collision (life/index.js blockers: cars and
// actors, plus the dog's intent as life/index.js hands it to the actors).
import { createActors, ACTORS } from '../src/life/actors/actors.js';
import { actorCounts } from '../src/life/actors/kinds.js';
import { REACT } from '../src/life/actors/reactions.js';
import { createTraffic, fleetSize } from '../src/life/traffic/traffic.js';
import { createDogPlayer, dogIntent } from '../src/life/dog/player.js';
import { inRect } from '../src/village/plan.js';
import { graph, rects, fences, railings, meta, view, spawn } from './actorsWorld.js';

export { REACT, dogIntent, view, spawn };
export const limit = meta.halfSizeM - 12, H = ACTORS.step;
// life/index.js: the dog's actor radius and the player's blocker margin.
export const DOG_R = .3, BLOCK_MARGIN = .3;
export const SEEDS = [1, 2, 3, 4];
const hearOf = kind => REACT[kind].hear;
export const inHouse = (x, z) => rects.some(h => Math.abs(h.x - x) < 40 && Math.abs(h.z - z) < 40 && inRect(x, z, h, .3));
// Actors alone (no cars).
export const make = seed => createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1), view, limit });
export const groupOf = (A, kind) => {
  const L = A.actors.find(a => a.kind === kind && a.leader && (kind === 'horse' || a.herd === 0));
  return [L, ...L.members];
};

// Actors and the life traffic (density 1), stepped together as life/index.js advance() does.
export function world(seed) {
  const traffic = createTraffic({ graph, seed, max: fleetSize(1), view });
  const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1), view, limit, cars: traffic.vehicles });
  const ctx = { cars: traffic.vehicles, player: null }, tctx = { player: null };
  return {
    traffic, A,
    blocked: (x, z) => traffic.blocked(x, z, BLOCK_MARGIN) || A.blocked(x, z, BLOCK_MARGIN),
    step(player) {
      tctx.player = player; ctx.player = player;
      traffic.update(H, [player, ...A.obstacles], tctx);
      A.update(H, ctx);
    },
  };
}

// The player dog with the player's own collision.
export function dogAt(blocked, p, heading = 0) {
  const dog = createDogPlayer({ meta, ground: () => 0, rects, fences, dynamicBlockers: blocked });
  dog.place(p.x, p.z, heading);
  return dog;
}

// Dog spots: 16 angles at 1.5, 3 and 5 m from every animal of the group, plus the middle; not in
// a house, on an actor or in a car.
export function spots(W, kind) {
  const g = groupOf(W.A, kind), out = [];
  g.forEach((a, i) => {
    for (const r of [1.5, 3, 5]) for (let k = 0; k < 16; k++) {
      const t = k * Math.PI / 8;
      out.push({ x: a.x + Math.sin(t) * r, z: a.z + Math.cos(t) * r, what: `${r} m at ${k * 22.5} deg from ${kind} ${i}` });
    }
  });
  out.push({ x: g.reduce((s, a) => s + a.x, 0) / g.length, z: g.reduce((s, a) => s + a.z, 0) / g.length, what: `middle of the ${kind}s` });
  return out.filter(p => !inHouse(p.x, p.z) && !W.blocked(p.x, p.z) && W.A.actors.every(b => Math.hypot(b.x - p.x, b.z - p.z) > b.r + BLOCK_MARGIN + .05));
}

// One bark at spot p (world W, fresh); running: the dog gallops at the nearest animal that heard it
// for 5 s. -> per heard animal {d0, min, at6, standNear (longest s a fleeing one stood within 3 m)},
// held (s).
export function barkRun(W, p, running) {
  const A = W.A, dog = dogAt(W.blocked, p), s = dog.state;
  const heard = A.actors.filter(a => (a.kind === 'cow' || a.kind === 'horse') && Math.hypot(a.x - s.x, a.z - s.z) <= hearOf(a.kind));
  const info = new Map(heard.map(a => [a, { d0: Math.hypot(a.x - s.x, a.z - s.z), min: Infinity, at6: 0, stand: 0, standNear: 0 }]));
  const player = { x: s.x, z: s.z, r: DOG_R, vx: 0, vz: 0 };
  dog.step(H, { bark: true });
  A.hear(s.x, s.z);
  let held = 0, maxHeld = 0;
  for (let i = 1; i <= 10 / H; i++) {
    let input = {};
    if (running && i * H <= 5 && heard.length) {
      let best = null, bd = Infinity;
      for (const a of heard) { const d = Math.hypot(a.x - s.x, a.z - s.z); if (d < bd) { bd = d; best = a; } }
      const l = bd || 1;
      input = { dir: { x: (best.x - s.x) / l, z: (best.z - s.z) / l }, run: true };
    }
    const ox = s.x, oz = s.z;
    dog.step(H, input);
    const moved = Math.hypot(s.x - ox, s.z - oz);
    player.x = s.x; player.z = s.z; dogIntent(s, player);
    W.step(player);
    // Held: pressing on with a cow or horse right there and (almost) not moving; a dog that only has
    // to slow down behind a trotting cow it chases is not held.
    const herdNear = A.actors.some(a => (a.kind === 'cow' || a.kind === 'horse') && Math.hypot(a.x - s.x, a.z - s.z) < a.r + 1);
    held = input.dir && s.speed > 1 && herdNear && moved < .2 * s.speed * H ? held + H : 0;
    maxHeld = Math.max(maxHeld, held);
    for (const [a, I] of info) {
      const d = Math.hypot(a.x - s.x, a.z - s.z);
      I.min = Math.min(I.min, d);
      if (Math.abs(i * H - 6) < H / 2) I.at6 = d;
      I.stand = a.flee && a.speed < .25 && d < 3 ? I.stand + H : 0;
      I.standNear = Math.max(I.standNear, I.stand);
    }
  }
  return { info, held: maxHeld, heard: heard.length };
}

// The bark sweep over every spot of seeds 1 to 4 (one kind, standing or running dog), checked
// against the herd rules; one test file per case so they run in parallel.
export function sweep(kind, running, { test, assert }) {
  const name = running
    ? `bark next to the ${kind}s with cars, then the dog runs at the nearest for 5 s: none stands within 3 m over 1 s, the dog is never held over 1 s`
    : `bark next to the ${kind}s with cars, the dog standing: none comes closer than min(start, 2 m) - 0.2 m, none stands within 3 m over 1 s, at least 6 m off after 6 s (at most 3 % boxed in)`;
  test(name, () => {
    let cases = 0;
    const boxed = [], bad = [];
    for (const seed of SEEDS) for (const p of spots(world(seed), kind)) {
      const { info, held } = barkRun(world(seed), p, running);
      if (running && held > 1) bad.push(`seed ${seed}, ${p.what}: the dog held ${held.toFixed(2)} s`);
      for (const [a, I] of info) {
        cases++;
        const where = `seed ${seed}, ${p.what}, ${a.kind} ${a.id} (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`;
        if (I.standNear > 1) bad.push(`${where}: stood ${I.standNear.toFixed(2)} s within 3 m${running ? ' of the running dog' : ''}`);
        if (running) continue;
        if (I.min < Math.min(I.d0, 2) - .2) bad.push(`${where}: came to ${I.min.toFixed(2)} m from ${I.d0.toFixed(2)} m`);
        if (I.at6 < 6) boxed.push(`${where}: ${I.at6.toFixed(1)} m after 6 s`);
      }
    }
    assert.deepEqual(bad, []);
    if (boxed.length) console.log(`${kind}: ${boxed.length} of ${cases} not 6 m off after 6 s:\n  ${boxed.join('\n  ')}`);
    assert.ok(cases > 450, `${cases} cases`);
    assert.ok(boxed.length <= cases * .03, `${boxed.length} of ${cases} not 6 m off after 6 s`);
  });
}
