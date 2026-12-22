// Kinds of life actors (generic types, no real people), their counts by density and their looks.
// Pure, no three.js. Colours are linear RGB (vehicles/model.js hexToLinear).
import { hexToLinear } from '../vehicles/model.js';

// r: collision radius (houses, fences; obstacle radius for the cars: obstacleR); speed (m/s);
// stop: [every min, max] s and [for min, max] s; verge: metres beyond the road edge the actor
// keeps to; cross: chance to take the far side at a junction; recross: mean seconds between road
// crossings mid-edge; carNear / carEta: a moving car this close (m) or arriving this soon (s)
// keeps it off the road; turn: rad/s.
export const KINDS = Object.freeze({
  adult: { r: .3, obstacleR: .35, speed: [1.15, 1.45], stop: [[25, 60], [2, 6]], verge: [1.5, 4], cross: .2, recross: 120, carNear: 15, carEta: 5, turn: 4, scale: [.96, 1.06], chat: true },
  child: { r: .25, obstacleR: .3, speed: [1.3, 1.6], run: [2.6, 3.2], stop: [[15, 40], [2, 5]], verge: [1.5, 4], cross: .25, recross: 90, carNear: 15, carEta: 5, turn: 6, scale: [.64, .72], zigzag: .45 },
  granny: { r: .3, obstacleR: .35, speed: [.72, .88], stop: [[10, 25], [3, 8]], verge: [1.5, 3], cross: .1, recross: 240, carNear: 20, carEta: 7, turn: 2.5, scale: [.9, .96], chat: true },
  tipsy: { r: .3, obstacleR: .4, speed: [.8, 1], stop: [[8, 20], [3, 7]], verge: [1.5, 3.5], cross: .3, recross: 100, carNear: 15, carEta: 5, turn: 2, scale: [.97, 1.04], wobble: .45, chat: true },
  cow: { r: .5, obstacleR: 1.1, speed: [.45, .6], verge: [-2.5, 3.5], cross: .3, recross: 70, carNear: 6, carEta: 2, turn: 1.2, scale: [.95, 1.05], herd: true },
  // Free-roaming horses: a loose group like the cow herd, a little faster, sometimes in the road.
  horse: { r: .55, obstacleR: 1.3, speed: [.9, 1.2], verge: [-2.5, 4], cross: .3, recross: 80, carNear: 7, carEta: 2.5, turn: 2.2, scale: [.96, 1.04], herd: true },
  dog: { r: .28, obstacleR: .4, speed: [1, 1.2], trot: [2.2, 2.9], verge: [.5, 5], cross: .3, recross: 60, carNear: 10, carEta: 3, turn: 5, scale: [.85, 1.12] },
});

// People by index, so every count has a mix (the first 14 are density 1).
export const PEOPLE_ORDER = Object.freeze([
  'adult', 'child', 'granny', 'adult', 'tipsy', 'child', 'adult', 'granny', 'adult', 'child', 'adult', 'granny', 'adult', 'child',
  'adult', 'tipsy', 'child', 'adult', 'granny', 'adult', 'child', 'adult', 'adult', 'granny',
]);

// Counts for lifeDensity 0..2 (1: 14 people, 4 cows in one herd, 3 dogs, 3 horses; 2: 24, 8 in two,
// 4, 5), halved on the WebGL2 backend and halved again on low quality. A herd has 3 to 5 cows; the
// horses are one group of at least 2, and none where the cows round to none.
export function actorCounts(density, { webgl = false, low = false } = {}) {
  const d = Math.max(0, Math.min(2, density ?? 1)), k = (webgl ? .5 : 1) * (low ? .5 : 1);
  const base = d <= 1 ? { people: 14 * d, cows: 4 * d, dogs: 3 * d } : { people: 14 + 10 * (d - 1), cows: 4 + 4 * (d - 1), dogs: 3 + (d - 1) };
  const people = Math.round(base.people * k), dogs = Math.round(base.dogs * k);
  let cows = Math.round(base.cows * k);
  if (cows > 0 && cows < 3) cows = 3;
  const herds = [];
  if (cows) {
    const n = Math.max(1, Math.round(cows / 4));
    for (let i = 0; i < n; i++) herds.push(Math.max(3, Math.min(5, Math.round(cows / n + (i < cows % n ? .5 : 0)))));
  }
  const horses = cows ? Math.max(2, Math.round((d <= 1 ? 3 * d : 3 + 2 * (d - 1)) * k)) : 0;
  return { people, dogs, herds, cows: herds.reduce((s, v) => s + v, 0), horses };
}

const lin = list => Object.freeze(list.map(hexToLinear));
// Muted winter clothes: padded jackets grey, navy, dark green, brown, faded red; children a little
// brighter; headscarves in muted colours; knit hats and fur caps.
export const PAINTS = Object.freeze({
  coat: lin(['#5b5b58', '#2d3447', '#37422f', '#5b4431', '#7a3b33', '#3f4651', '#2a2a29', '#6f6553']),
  childCoat: lin(['#8a3b39', '#3b5a87', '#66704a', '#7a5a8a', '#3a6a6a']),
  legs: lin(['#262628', '#2f3644', '#3a352f', '#30302c']),
  scarf: lin(['#7a4a53', '#5a6a7b', '#8a7a5b', '#6b3b3b', '#a09b8c', '#4f5a45']),
  hat: lin(['#3a3a3a', '#6b2b2b', '#2c3b51', '#5b5b5b', '#7a6a4a']),
  cap: lin(['#4b3b2d', '#2e2a26', '#3d3833']),
});
// Headwear variants (people mesh parts shown by the instance flag).
export const HEADWEAR = Object.freeze({ none: 0, scarf: 1, cap: 2, hat: 3 });
// Cow coats (cow mesh paints by index, animals/model.js COW_COATS): black and white, red and white,
// plain red, brown, black with a white belly and blaze, pale fawn.
export const COW_PAINTS = 6;
// Horns belong to the single cow, about half of them (from its look seed, no extra random draw).
export const cowHorns = seed => (Math.floor(seed * 997) % 2 === 0 ? 1 : 0);
// Horse coats (horse mesh paints by index, animals/horse.js HORSE_COATS): bay, chestnut, dark brown,
// light grey. The village's horses are mostly bay (the owner): from the look's first draw u, bay
// .55, chestnut .2, dark brown .21, grey .04; a group keeps at least two bay in three (herdLook), so
// about 70 % over many seeds.
export const HORSE_PAINTS = 4;
export const HORSE_BAY = 0;
export const horseCoat = u => (u < .55 ? 0 : u < .75 ? 1 : u < .96 ? 2 : 3);
// A look adjusted to the animals already in its herd or group (no random draw, so nobody's route
// or clothes shift): a cow takes the next coat no earlier cow of its herd has (no coat twice in a
// herd of up to six) and the second cow of a herd the other horn state from the first (so a herd
// has some with and some without); the second horse is bay if the first is not, the third bay if
// fewer than two of the first three would be. others: actors made so far.
export function herdLook(a, look, others) {
  if (a.kind === 'cow' && a.herd !== undefined) {
    const herd = others.filter(o => o.kind === 'cow' && o.herd === a.herd);
    const taken = new Set(herd.map(o => o.look.paint));
    let paint = look.paint;
    for (let k = 0; k < COW_PAINTS && taken.has(paint); k++) paint = (paint + 1) % COW_PAINTS;
    const horns = herd.length === 1 ? 1 - herd[0].look.horns : look.horns;
    return { ...look, paint, horns };
  }
  if (a.kind === 'horse') {
    const group = others.filter(o => o.kind === 'horse'), bay = group.filter(o => o.look.paint === HORSE_BAY).length;
    if ((group.length === 1 && bay === 0) || (group.length === 2 && bay < 2)) return { ...look, paint: HORSE_BAY };
  }
  return look;
}
// Village dog coats (luminance remap of the dog's coat): [dark, light] pairs.
export const DOG_PAINTS = Object.freeze([
  lin(['#1c1a18', '#a0805a']), // black and tan
  lin(['#5a3a22', '#c09060']), // ginger
  lin(['#3a3a3a', '#9a9a96']), // grey
  lin(['#2a2420', '#e0d6c4']), // black and white
]);
