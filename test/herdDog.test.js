// Cows and horses and the player dog (actors.js, reactions.js REACT.herd): a bark never sends an
// animal at the dog, a fleeing one never stands pinned against it, and no animal holds the dog up.
// Real street data, seeds 1 to 4, the horse group and the first cow herd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActors, ACTORS } from '../src/life/actors/actors.js';
import { actorCounts } from '../src/life/actors/kinds.js';
import { REACT } from '../src/life/actors/reactions.js';
import { createTraffic, fleetSize } from '../src/life/traffic/traffic.js';
import { createDogPlayer } from '../src/life/dog/player.js';
import { inRect } from '../src/village/plan.js';
import { graph, rects, fences, railings, meta, view, spawn } from './actorsWorld.js';

const limit = meta.halfSizeM - 12, H = ACTORS.step;
// life/index.js: the dog's actor radius and the player's blocker margin.
const DOG_R = .3, BLOCK_MARGIN = .3;
const SEEDS = [1, 2, 3, 4];
const hearOf = kind => REACT[kind].hear;
const inHouse = (x, z) => rects.some(h => Math.abs(h.x - x) < 40 && Math.abs(h.z - z) < 40 && inRect(x, z, h, .3));
const make = seed => createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1), view, limit });
const groupOf = (A, kind) => {
  const L = A.actors.find(a => a.kind === kind && a.leader && (kind === 'horse' || a.herd === 0));
  return [L, ...L.members];
};

// Dog spots: 16 angles at 1.5, 3 and 5 m from an animal of the group (in turn), plus the middle.
function spots(A, kind) {
  const g = groupOf(A, kind), out = [];
  for (const r of [1.5, 3, 5]) for (let k = 0; k < 16; k++) {
    const a = g[k % g.length], t = k * Math.PI / 8;
    out.push({ x: a.x + Math.sin(t) * r, z: a.z + Math.cos(t) * r, what: `${r} m at ${k * 22.5} deg from ${kind} ${k % g.length}` });
  }
  out.push({ x: g.reduce((s, a) => s + a.x, 0) / g.length, z: g.reduce((s, a) => s + a.z, 0) / g.length, what: `middle of the ${kind}s` });
  // Not inside a house or on an actor.
  return out.filter(p => !inHouse(p.x, p.z) && A.actors.every(b => Math.hypot(b.x - p.x, b.z - p.z) > b.r + BLOCK_MARGIN + .05));
}

// The player dog with the player's own collision (life/index.js blockers: actors.blocked + margin).
function dogAt(A, p) {
  const dog = createDogPlayer({ meta, ground: () => 0, rects, fences, dynamicBlockers: (x, z) => A.blocked(x, z, BLOCK_MARGIN) });
  dog.place(p.x, p.z, 0);
  return dog;
}

// One bark at spot p; running: the dog gallops at the nearest animal that heard it for 5 s.
// -> per heard animal {d0, min, at6, standNear (longest s a fleeing one stood within 3 m)}, held (s).
function barkRun(seed, kind, p, running) {
  const A = make(seed), dog = dogAt(A, p), s = dog.state;
  const heard = A.actors.filter(a => (a.kind === 'cow' || a.kind === 'horse') && Math.hypot(a.x - s.x, a.z - s.z) <= hearOf(a.kind));
  const info = new Map(heard.map(a => [a, { d0: Math.hypot(a.x - s.x, a.z - s.z), min: Infinity, at6: 0, stand: 0, standNear: 0 }]));
  const player = { x: s.x, z: s.z, r: DOG_R };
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
    player.x = s.x; player.z = s.z;
    A.step({ player });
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

for (const kind of ['horse', 'cow']) {
  test(`bark next to the ${kind}s, the dog standing: none comes closer than min(start, 2 m) - 0.2 m, none stands within 3 m over 1 s, at least 6 m off after 6 s (at most 3 % boxed in)`, () => {
    let cases = 0;
    const boxed = [], bad = [];
    for (const seed of SEEDS) for (const p of spots(make(seed), kind)) {
      const { info } = barkRun(seed, kind, p, false);
      for (const [a, I] of info) {
        cases++;
        const where = `seed ${seed}, ${p.what}, ${a.kind} ${a.id} (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`;
        if (I.min < Math.min(I.d0, 2) - .2) bad.push(`${where}: came to ${I.min.toFixed(2)} m from ${I.d0.toFixed(2)} m`);
        if (I.standNear > 1) bad.push(`${where}: stood ${I.standNear.toFixed(2)} s within 3 m`);
        if (I.at6 < 6) boxed.push(`${where}: ${I.at6.toFixed(1)} m after 6 s`);
      }
    }
    assert.deepEqual(bad, []);
    if (boxed.length) console.log(`${kind}: ${boxed.length} of ${cases} not 6 m off after 6 s:\n  ${boxed.join('\n  ')}`);
    assert.ok(cases > 150, `${cases} cases`);
    assert.ok(boxed.length <= cases * .03, `${boxed.length} of ${cases} not 6 m off after 6 s`);
  });

  test(`bark next to the ${kind}s, then the dog runs at the nearest for 5 s: none stands within 3 m over 1 s, the dog is never held over 1 s`, () => {
    let cases = 0;
    const bad = [];
    for (const seed of SEEDS) for (const p of spots(make(seed), kind)) {
      const { info, held } = barkRun(seed, kind, p, true);
      if (held > 1) bad.push(`seed ${seed}, ${p.what}: the dog held ${held.toFixed(2)} s`);
      for (const [a, I] of info) {
        cases++;
        if (I.standNear > 1) bad.push(`seed ${seed}, ${p.what}, ${a.kind} ${a.id}: stood ${I.standNear.toFixed(2)} s within 3 m of the running dog`);
      }
    }
    assert.deepEqual(bad, []);
    assert.ok(cases > 150, `${cases} cases`);
  });
}

test('the film replayed (walk 3 s, bark, gallop 4.4 s with a jump), seeds 1 to 4, several start times, with cars: the dog is never held over 1 s, no fleeing horse stands within 3 m over 1 s', () => {
  for (const seed of SEEDS) for (const warm of [0, 3, 5, 7, 9]) {
    const traffic = createTraffic({ graph, seed, max: fleetSize(1), view });
    const A = createActors({ graph, rects, fences, rails: railings, seed, counts: actorCounts(1), view, limit, cars: traffic.vehicles });
    const dog = createDogPlayer({ meta, ground: () => 0, rects, fences, dynamicBlockers: (x, z) => traffic.blocked(x, z, BLOCK_MARGIN) || A.blocked(x, z, BLOCK_MARGIN) });
    const s = dog.state, player = { x: spawn.x, z: spawn.z, r: DOG_R };
    for (let i = 0; i < warm / H; i++) { traffic.update(H, [player, ...A.obstacles], { player }); A.update(H, { cars: traffic.vehicles, player }); }
    dog.place(spawn.x, spawn.z, 1.75);
    const dir = { x: view.fx, z: view.fz }, horses = A.actors.filter(a => a.kind === 'horse');
    let held = 0, maxHeld = 0, stand = 0, maxStand = 0;
    // film.mjs keys: W 1.2..4.2 s, B at 4.7 s, Shift+W 6.0..10.4 s, Space at 8.6 s.
    for (let i = 0; i < 12 / H; i++) {
      const t = i * H, walk = t >= 1.2 && t < 4.2, run = t >= 6 && t < 10.4;
      const bark = t <= 4.7 && t + H > 4.7, input = { dir: walk || run ? dir : null, run, bark, jump: t <= 8.6 && t + H > 8.6 };
      const ox = s.x, oz = s.z;
      dog.step(H, input);
      if (bark) A.hear(s.x, s.z);
      const moved = Math.hypot(s.x - ox, s.z - oz);
      player.x = s.x; player.z = s.z;
      traffic.update(H, [player, ...A.obstacles], { player });
      A.update(H, { cars: traffic.vehicles, player });
      const herdNear = A.actors.some(a => (a.kind === 'cow' || a.kind === 'horse') && Math.hypot(a.x - s.x, a.z - s.z) < a.r + 1);
      held = input.dir && s.speed > 1 && s.jump.phase === 'ground' && herdNear && moved < .5 * s.speed * H ? held + H : 0;
      maxHeld = Math.max(maxHeld, held);
      stand = horses.some(h => h.flee && h.speed < .25 && Math.hypot(h.x - s.x, h.z - s.z) < 3) ? stand + H : 0;
      maxStand = Math.max(maxStand, stand);
    }
    assert.ok(maxHeld <= 1, `seed ${seed}, start ${warm} s: the dog held ${maxHeld.toFixed(2)} s`);
    assert.ok(maxStand <= 1, `seed ${seed}, start ${warm} s: a fleeing horse stood ${maxStand.toFixed(2)} s within 3 m`);
  }
});

test('a calm horse or cow the dog presses against steps aside at a walk, without a bark', () => {
  let asides = 0;
  for (const seed of SEEDS) for (const kind of ['horse', 'cow']) {
    const A = make(seed), a = groupOf(A, kind)[0];
    // Wait until it stands or grazes, then press the dog into it.
    const player = { x: a.x + 30, z: a.z + 30, r: DOG_R };
    for (let i = 0; i < 60 / H && a.speed > .05; i++) A.step({ player });
    const t0 = Math.atan2(a.x - view.x, a.z - view.z);
    const p = { x: a.x - Math.sin(t0) * (a.r + 1.5), z: a.z - Math.cos(t0) * (a.r + 1.5) };
    if (inHouse(p.x, p.z)) continue;
    const dog = dogAt(A, p), s = dog.state;
    let held = 0, maxHeld = 0, top = 0, aside = false, contact = 0, maxContact = 0, walked = 0;
    // The dog walks straight on through where the animal stands.
    const l0 = Math.hypot(a.x - s.x, a.z - s.z), dir = { x: (a.x - s.x) / l0, z: (a.z - s.z) / l0 };
    for (let i = 0; i < 4 / H; i++) {
      const l = Math.hypot(a.x - s.x, a.z - s.z), ox = s.x, oz = s.z;
      dog.step(H, { dir, walk: true });
      player.x = s.x; player.z = s.z;
      A.step({ player });
      const moved = Math.hypot(s.x - ox, s.z - oz);
      held = l < a.r + 1 && moved < .5 * s.speed * H ? held + H : 0;
      maxHeld = Math.max(maxHeld, held);
      if (a.aside) { top = Math.max(top, a.speed); aside = true; walked += a.speed * H; }
      contact = l < a.r + BLOCK_MARGIN + REACT.herd.contact ? contact + H : 0;
      maxContact = Math.max(maxContact, contact);
      assert.ok(!a.flee, `seed ${seed} ${kind}: fled without a bark`);
    }
    assert.ok(maxHeld <= 1, `seed ${seed} ${kind}: the dog held ${maxHeld.toFixed(2)} s`);
    // Pressed on for longer than REACT.herd.push: it stepped aside, walking a metre or more.
    if (maxContact > REACT.herd.push + .1) {
      assert.ok(aside && walked > 1, `seed ${seed} ${kind}: did not step aside (${walked.toFixed(2)} m)`);
      asides++;
    }
    assert.ok(top <= REACT.herd.asideSpeed[kind] + .05, `seed ${seed} ${kind}: ${top.toFixed(2)} m/s is no walk`);
  }
  assert.ok(asides >= 3, `only ${asides} asides`);
});
