// Cows and horses and the player dog (actors.js, reactions.js REACT.herd): the film replayed, a
// calm one steps aside when the dog pushes, never when it only stands beside it. The bark sweeps
// are herdDog{Stand,Run}{Horse,Cow}.test.js. Real street data, seeds 1 to 4 (herdDogWorld.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REACT, dogIntent, view, spawn, H, DOG_R, BLOCK_MARGIN, SEEDS, inHouse, make, groupOf, world, dogAt } from './herdDogWorld.js';

const actorsOnly = A => (x, z) => A.blocked(x, z, BLOCK_MARGIN);

test('the film replayed (walk 3 s, bark, gallop 4.4 s with a jump), seeds 1 to 4, several start times, with cars: the dog is never held over 1 s, no fleeing horse stands within 3 m over 1 s', () => {
  for (const seed of SEEDS) for (const warm of [0, 3, 5, 7, 9]) {
    const W = world(seed), A = W.A;
    const player = { x: spawn.x, z: spawn.z, r: DOG_R, vx: 0, vz: 0 };
    for (let i = 0; i < warm / H; i++) W.step(player);
    const dog = dogAt(W.blocked, spawn, 1.75), s = dog.state;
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
      player.x = s.x; player.z = s.z; dogIntent(s, player);
      W.step(player);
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
    const dog = dogAt(actorsOnly(A), p), s = dog.state;
    let held = 0, maxHeld = 0, top = 0, aside = false, contact = 0, maxContact = 0, walked = 0;
    // The dog walks straight on through where the animal stands.
    const l0 = Math.hypot(a.x - s.x, a.z - s.z), dir = { x: (a.x - s.x) / l0, z: (a.z - s.z) / l0 };
    for (let i = 0; i < 4 / H; i++) {
      const l = Math.hypot(a.x - s.x, a.z - s.z), ox = s.x, oz = s.z;
      dog.step(H, { dir, walk: true });
      player.x = s.x; player.z = s.z; dogIntent(s, player);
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

test('a dog standing still beside a calm horse or cow (or walking past it) does not make it step aside', () => {
  let cases = 0;
  for (const seed of SEEDS) for (const kind of ['horse', 'cow']) {
    const A = make(seed), a = groupOf(A, kind)[0];
    const player = { x: a.x + 30, z: a.z + 30, r: DOG_R };
    for (let i = 0; i < 60 / H && a.speed > .05; i++) A.step({ player });
    // Right beside it, inside the contact band, at four sides; the dog stands 5 s, then walks
    // away from the animal for 1 s.
    for (let k = 0; k < 4; k++) {
      const t = k * Math.PI / 2, d = a.r + DOG_R + .35;
      const p = { x: a.x + Math.sin(t) * d, z: a.z + Math.cos(t) * d };
      if (inHouse(p.x, p.z) || A.blocked(p.x, p.z, BLOCK_MARGIN)) continue;
      const B = make(seed), b = B.actors[A.actors.indexOf(a)];
      const q = { x: b.x + 30, z: b.z + 30, r: DOG_R };
      for (let i = 0; i < 60 / H && b.speed > .05; i++) B.step({ player: q });
      const dog = dogAt(actorsOnly(B), p), s = dog.state;
      q.x = s.x; q.z = s.z;
      for (let i = 0; i < 6 / H; i++) {
        // Away from where the animal is now (it may graze on along the verge).
        const l = Math.hypot(s.x - b.x, s.z - b.z) || 1, away = i * H > 5 ? { x: (s.x - b.x) / l, z: (s.z - b.z) / l } : null;
        dog.step(H, { dir: away, walk: true });
        q.x = s.x; q.z = s.z; dogIntent(s, q);
        B.step({ player: q });
        assert.ok(!b.aside, `seed ${seed} ${kind} side ${k}: stepped aside from a dog that did not push`);
      }
      cases++;
    }
  }
  assert.ok(cases >= 12, `${cases} cases`);
});
