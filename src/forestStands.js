// The real forest's stands (src/forestPlace.js places them from the map): trees every 5 to 6 m,
// so the crowns close as in the air photos. More than 100,000 trees, so distance decides what is
// drawn, per tree, with a screen dither between the levels (LEVELS):
//   full tree (Scots pine, birch, larch) -> reduced tree -> impostor -> the terrain's canopy
//   surface (terrainMaterial.js), which stands at crown height from SURFACE on.
// Chunks of STAND.chunk m are planted and built when the camera comes near (a few per frame,
// nearest first; everything the first frame needs before it), then shown or hidden by distance.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, color, dot, float, fract, floor, mix, mx_noise_float, normalWorld, normalViewGeometry, positionGeometry,
  screenCoordinate, smoothstep, step, texture, uv, vec2, vec3, varying, vertexColor, max, clamp, abs, cameraViewMatrix, vec4,
} from 'three/tsl';
import { randomGenerator } from './geo.js';
import { KIND, LEVELS, STAND, plantChunk, chunkDistance, chunkLevels, chunkStale } from './forestPlace.js';
import { SNOW_COLOR } from './village/materials.js';
import { addSnowFill } from './village/snowFill.js';

const UP = new THREE.Vector3(0, 1, 0);
const LEVEL_NAMES = ['full', 'reduced', 'impostor'];
// A chunk's number key (no string per lookup): chunk indices stay within +-2^15.
const chunkKey = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
const dist = { near: 0, far: 0 }, wantOut = { full: false, reduced: false, impostor: false };
const chunkNear = (cx, cz, x, y, z, y0, y1) => chunkDistance(cx, cz, x, y, z, y0, y1, dist).near;
// Nominal heights of the built models; instances scale to their own height.
export const MODEL_H = { pine: 18, birch: 13, larch: 16 };

// ---------------------------------------------------------------- geometry ----

// Cards and tubes collect into flat arrays: position, normal, uv, colour (r = how far out in the
// crown 0..1, g = kind tint 0 pine 1 leafless, b = 1 on wood).
function sink() { return { pos: [], nor: [], uv: [], col: [] }; }
function toGeometry(s) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(s.col, 3));
  g.computeBoundingSphere();
  return g;
}
// A tube from a to b (radius r0 -> r1), `sides` sides; uv on the solid wood strip of the card
// textures (u < 1/16), so wood and cards share one material and one draw.
function tube(s, a, b, r0, r1, sides, rgb) {
  const d = new THREE.Vector3().subVectors(b, a).normalize();
  const t = Math.abs(d.y) < .9 ? new THREE.Vector3(0, 1, 0).cross(d).normalize() : new THREE.Vector3(1, 0, 0).cross(d).normalize();
  const w = new THREE.Vector3().crossVectors(d, t);
  const ring = (c, r, k) => { const a2 = k / sides * Math.PI * 2, n = t.clone().multiplyScalar(Math.cos(a2)).addScaledVector(w, Math.sin(a2)); return [c.clone().addScaledVector(n, r), n]; };
  for (let k = 0; k < sides; k++) {
    const [p0, n0] = ring(a, r0, k), [p1, n1] = ring(a, r0, k + 1), [p2, n2] = ring(b, r1, k + 1), [p3, n3] = ring(b, r1, k);
    for (const [p, n, v] of [[p0, n0, 0], [p1, n1, 0], [p2, n2, 1], [p0, n0, 0], [p2, n2, 1], [p3, n3, 1]]) {
      s.pos.push(p.x, p.y, p.z); s.nor.push(n.x, n.y, n.z); s.uv.push(.03, v); s.col.push(rgb[0], rgb[1], rgb[2]);
    }
  }
}
// A card from base point o along direction d (length len), width wid, rolled by roll about d.
// Normals bend out of the crown (from axisAt(y)) and up: the crown lights as a volume, both faces
// alike. out: 0..1 how far out in the crown (inner cards darker).
function card(s, o, d, len, wid, roll, out, tint, axisAt) {
  const side0 = Math.abs(d.y) < .95 ? new THREE.Vector3(0, 1, 0).cross(d).normalize() : new THREE.Vector3(1, 0, 0);
  const side = side0.applyAxisAngle(d, roll);
  const quad = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
    const p = o.clone().addScaledVector(d, u * len).addScaledVector(side, (v - .5) * wid);
    const c = axisAt(p.y), n = new THREE.Vector3(p.x - c.x, 0, p.z - c.z);
    const l = n.length() || 1;
    n.multiplyScalar(1 / l).add(new THREE.Vector3(0, .75, 0)).normalize();
    return { p, n, u: .125 + .875 * u, v };
  });
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const q = quad[i];
    s.pos.push(q.p.x, q.p.y, q.p.z); s.nor.push(q.n.x, q.n.y, q.n.z); s.uv.push(q.u, q.v); s.col.push(out, tint, 0);
  }
}
const dir = (a, up) => new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize();

// Scots pine, MODEL_H tall: a slightly bent trunk bare to crownBase (about half the height in a
// stand, lower at the edge), whorls of boughs with gaps (sky shows through the crown), each bough
// a visible limb with small needle clusters on its outer part; old trees (flat) keep their reach
// to the top: a flat, broad crown. reduced: a few large cards on the same boughs.
export function pineModel(seed, { edge = false, flat = false, reduced = false } = {}) {
  const random = randomGenerator(seed), H = MODEL_H.pine, s = sink();
  const bend = (random() - .5) * .7, axisAt = y => new THREE.Vector3(Math.sin(y / H * 2.2) * bend, y, 0);
  const crownBase = H * (edge ? .28 + random() * .1 : .5 + random() * .1);
  // Trunk: dark below, orange above (material by height); thinner to the top.
  const segs = reduced ? 1 : 5, sides = reduced ? 4 : 6;
  for (let i = 0; i < segs; i++) {
    // Segments meet (a gap showed the tube's dark inside as a black ring); the top one stops short.
    const y0 = H * i / segs, y1 = H * (i + 1) / segs * (i === segs - 1 ? .97 : 1);
    tube(s, axisAt(y0), axisAt(y1), .3 * (1 - y0 / H * .75), .3 * (1 - y1 / H * .75), sides, [0, 0, 1]);
  }
  const whorls = reduced ? 7 : 8 + Math.floor(random() * 3);
  for (let i = 0; i < whorls; i++) {
    const t = (i + random() * .4) / whorls, y = crownBase + t * (H - crownBase - .8);
    const nb = 3 + Math.floor(random() * 3), spin = random() * Math.PI * 2;
    for (let k = 0; k < nb; k++) {
      if (!reduced && random() < .18) continue;
      const a = spin + k / nb * Math.PI * 2 + (random() - .5) * .8;
      const shape = flat ? .85 + .3 * Math.sin(Math.min(1, t * 1.25) * Math.PI * .5) - t * t * .35 : 1 - t * .65;
      const reach = (1.5 + random() * 1.5) * shape * (edge ? 1.2 : 1);
      const rise = flat ? .05 : .2 - t * .12;
      const c = axisAt(y), tip = c.clone().addScaledVector(dir(a, rise), reach);
      if (reduced) {
        // Two crossed big cards from the middle of the bough outwards.
        const o = c.clone().addScaledVector(dir(a, rise), reach * .15);
        for (const roll of [0, Math.PI / 2]) card(s, o, dir(a + (random() - .5) * .3, rise - .05), reach * 1.15, 1.9 + reach * .4, roll, .8, 0, axisAt);
        continue;
      }
      tube(s, c, tip, .08, .03, 3, [0, 0, 1]);
      // Needle masses on the outer part of the bough: clusters of cards fanned round it.
      // Each cluster a loose ball of cards (fanned up to +-50 deg round the bough, rolled every
      // way): from 15 m a crown reads as irregular dark masses on visible boughs, not flags.
      const nc = reach > 2 ? 3 : 2;
      for (let j = 0; j < nc; j++) {
        const f = .35 + .65 * (j + random() * .4) / nc, o = c.clone().lerp(tip, f);
        const size = 1.25 + random() * .5 + reach * .15;
        for (let q = 0; q < 5; q++) {
          const d = dir(a + (random() - .5) * 1.8, rise - .05 + (random() - .5) * .6);
          card(s, o.clone().addScaledVector(d, -size * .4), d, size, size * .7, (random() - .5) * 1.2 + (q % 2 ? Math.PI / 2 : 0), Math.min(1, f * reach / 2.4 + .2), 0, axisAt);
        }
      }
    }
  }
  // The leader: an upright tuft.
  const top = axisAt(H - .9);
  for (let q = 0; q < (reduced ? 1 : 3); q++) card(s, top, dir(q * 2.1, 3), 1.2, .7, q, 1, 0, axisAt);
  return toGeometry(s);
}

// Larch, leafless in winter: a narrow brown-grey cone of fine twigs (twig cards up and out from a
// thin trunk running to the top), as among the pines in the air photos.
export function larchModel(seed, { reduced = false, low = false } = {}) {
  const random = randomGenerator(seed), H = MODEL_H.larch, s = sink();
  const axisAt = y => new THREE.Vector3(0, y, 0), base = H * (.25 + random() * .1);
  tube(s, axisAt(0), axisAt(H * .98), .24, .03, reduced ? 4 : 6, [.36, .3, .26]);
  const whorls = reduced ? 4 : low ? 12 + Math.floor(random() * 3) : 8 + Math.floor(random() * 3);
  for (let i = 0; i < whorls; i++) {
    const t = (i + random() * .5) / whorls, y = base + t * (H - base - .6), nb = reduced ? 3 : 3 + Math.floor(random() * 2), spin = random() * 6.28;
    for (let k = 0; k < nb; k++) {
      const a = spin + k / nb * Math.PI * 2 + (random() - .5) * .6, reach = (1 - t * .85) * (1.6 + random() * .6) * (reduced ? 1.25 : 1);
      if (reduced || low) { card(s, axisAt(y), dir(a, .35 + random() * .3), reach * 1.1, reach * .9, Math.PI / 2 + (random() - .5) * .6, .3 + .7 * (1 - t * .3), 1, axisAt); continue; }
      // Two smaller cards along the bough (finer twigs), the outer one hanging a little.
      const d = dir(a, .3 + random() * .25), half = reach * .58;
      card(s, axisAt(y), d, half, half * .75, Math.PI / 2 + (random() - .5) * .6, .45 + .55 * (1 - t * .3), 1, axisAt);
      card(s, axisAt(y).addScaledVector(d, half * .85), dir(a + (random() - .5) * .4, .05 + random() * .2), half, half * .75, Math.PI / 2 + (random() - .5) * .6, .6 + .4 * (1 - t * .3), 1, axisAt);
    }
  }
  return toGeometry(s);
}

// Birch, leafless in winter: a white tapering trunk (some lean or fork), a few limbs rising
// steeply, and along their outer two thirds many small twig cards that hang a little (small cards
// draw the twig texture fine: about 1 cm per texel). An oval, see-through crown, open below.
// reduced: trunk plus a few larger cards.
export function birchModel(seed, { reduced = false, low = false } = {}) {
  const random = randomGenerator(seed), H = MODEL_H.birch, s = sink();
  const lean = new THREE.Vector3((random() - .5) * .9, 0, (random() - .5) * .9);
  const axisAt = y => new THREE.Vector3(lean.x * (y / H) ** 2, y, lean.z * (y / H) ** 2);
  const white = [.82, .8, .76], grey = [.5, .44, .4];
  // The crown is an egg from .35 to 1.0 of the height, widest at .55: card normals come from it,
  // so a crown is lit from one side as a whole.
  const egg = { y: H * .6, ry: H * .36, r: 2.9 };
  const eggNormal = p => { const c = axisAt(egg.y); return new THREE.Vector3((p.x - c.x) / egg.r ** 2, (p.y - c.y) / egg.ry ** 2 + .02, (p.z - c.z) / egg.r ** 2).normalize(); };
  // The trunk: white to .6, then thinner and grey-brown, running out into twigs at about .85.
  tube(s, axisAt(0), axisAt(H * .6), .17, .085, reduced ? 4 : 7, white);
  tube(s, axisAt(H * .6), axisAt(H * .86), .085, .02, reduced ? 3 : 5, grey);
  if (random() < .35 && !reduced) {
    const a = random() * 6.28, o = axisAt(H * .5), e = o.clone().addScaledVector(dir(a, 2.6), H * .36);
    tube(s, o, e, .06, .02, 4, white);
  }
  // 8..12 limbs leaving the trunk at 30..45 degrees from the vertical and reaching up, thinner
  // than a third of the trunk there; along each, cards of hanging twigs.
  const nb = reduced ? 5 : low ? 8 : 8 + Math.floor(random() * 3), spin = random() * 6.28;
  for (let i = 0; i < nb; i++) {
    const t = (i + random() * .6) / nb, y = H * (.36 + .44 * t), a = spin + i * 2.4 + (random() - .5) * .6;
    const up = 1 / Math.tan((30 + random() * 10) * Math.PI / 180), d = dir(a, up);
    const len = (1.7 + random() * .8) * (1 - t * .4);
    const start = axisAt(y), end = start.clone().addScaledVector(d, len);
    const rt = (.17 - .1 * y / H) / 3.2;
    if (!reduced) tube(s, start, end, rt, .012, 3, grey);
    const nc = reduced ? 1 : low ? 2 : 3;
    for (let k = 0; k < nc; k++) {
      const l = reduced ? 3 : 2.2 + random() * .2;
      // The crown ends at the tree's height: a card that would rise above it sits further in.
      const room = Math.max(0, (H * .99 - y - l * d.y) / (len * d.y));
      const f = Math.min(reduced ? .5 : .3 + .7 * k / Math.max(1, nc - 1), room), o = start.clone().lerp(end, f);
      birchCard(s, o, d, l, (k - (nc - 1) / 2) * .9 + (random() - .5) * .4, .5 + f * .5, eggNormal);
    }
  }
  // The top: twigs where the trunk runs out.
  const tops = reduced ? 1 : 3;
  for (let k = 0; k < tops; k++) birchCard(s, axisAt(H * .78), dir(spin + k * 2.1, 5), reduced ? 3 : 2.3, k * 1.05, 1, eggNormal);
  return toGeometry(s);
}
// Winter birch of a stand (birch grove, R/refs-trees/04): the trunk runs through to the top and gets
// thinner, dark and cracked in the lowest 1..2 m, white above. The crown takes the upper 45..60 % of
// the height, narrow and egg-shaped: 14..20 limbs (young: 9..11) leave the trunk at 25..45 degrees from
// the upright, thinner and shorter towards the top, and fork twice: one card along the limb from the
// trunk, two from the first fork along the children, so every limb ends inside a card (the cards'
// picture forks three or four times more, drawBirch). Cards are rolled at random about their limb, so
// the twigs grow on all sides. The lowest limbs are tubes too. young: a thin young tree.
// reduced: trunk plus a few larger cards.
export function winterBirchModel(seed, { reduced = false, low = false, young = false } = {}) {
  const random = randomGenerator(seed), H = MODEL_H.birch, s = sink();
  const lean = new THREE.Vector3((random() - .5) * .7, 0, (random() - .5) * .7);
  const axisAt = y => new THREE.Vector3(lean.x * (y / H) ** 2, y, lean.z * (y / H) ** 2);
  const white = [.82, .8, .76], grey = [.62, .58, .54];
  const base = H * (young ? .4 + random() * .1 : .42 + random() * .13), r0 = young ? .09 : .17;
  const egg = { y: (base + H) / 2, ry: (H - base) / 2, r: young ? 1.3 : 2.1 };
  const eggNormal = p => { const c = axisAt(egg.y); return new THREE.Vector3((p.x - c.x) / egg.r ** 2, (p.y - c.y) / egg.ry ** 2 + .02, (p.z - c.z) / egg.r ** 2).normalize(); };
  // The trunk to the top: the foot (the shader cracks it dark), white, then thin and greyer.
  const rAt = y => r0 * (1 - .9 * y / H);
  tube(s, axisAt(0), axisAt(H * .55), r0, rAt(H * .55), reduced ? 4 : young ? 5 : 6, white);
  tube(s, axisAt(H * .55), axisAt(H * .985), rAt(H * .55), .012, reduced ? 3 : 4, white);
  const nb = reduced ? 6 : young ? 9 + Math.floor(random() * 3) : low ? 12 : 14 + Math.floor(random() * 7);
  const spin = random() * 6.28;
  for (let i = 0; i < nb; i++) {
    const t = (i + .2 + random() * .6) / nb, y = base + (H * .93 - base) * t, a = spin + i * 2.4 + (random() - .5) * .7;
    const tilt = (25 + random() * 20) * Math.PI / 180, d = dir(a, 1 / Math.tan(tilt));
    // Shorter towards the top; the egg's half width there bounds the reach.
    const e = Math.sqrt(Math.max(.05, 1 - ((y - egg.y) / egg.ry) ** 2));
    const len = egg.r * (.65 + random() * .35) * (.55 + .45 * e) / Math.sin(tilt) * (1 - t * .35);
    const start = axisAt(y), fork = start.clone().addScaledVector(d, len * (.4 + random() * .15));
    if (!reduced && i < (young ? 2 : low ? 4 : 6)) tube(s, start, fork, rAt(y) * .4, .014, 3, grey);
    const out = .5 + .5 * t;
    if (reduced) { if (i % 2 === 0) birchCard(s, start, d, len * 1.25, random() * 3, out, eggNormal); continue; }
    birchCard(s, start, d, Math.min(len * (.8 + random() * .1), (H * .98 - y) / d.y), (random() - .5) * 2.2, out * .9, eggNormal);
    // Two children from the fork, 15..35 degrees apart, each a card to past the limb's end.
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    for (const sg of (young || low) && i % 2 ? [1] : [-1, 1]) {
      const cd = d.clone().applyAxisAngle(side, sg * (8 + random() * 10) * Math.PI / 180).applyAxisAngle(new THREE.Vector3(0, 1, 0), sg * (10 + random() * 15) * Math.PI / 180);
      const room = Math.max(.4, (H * .98 - fork.y) / Math.max(.2, cd.y));
      birchCard(s, fork, cd, Math.min(room, len * (.85 + random() * .2)), (random() - .5) * 2.2, out, eggNormal);
    }
  }
  // The top: the leader runs out inside two cards.
  for (let k = 0; k < (reduced ? 1 : 2); k++) birchCard(s, axisAt(H * .86), dir(spin + k * 2.6, 4), H * .1, k * 1.6, 1, eggNormal);
  return toGeometry(s);
}
// A birch twig card (drawBirch: the limb along v from the card's base, twigs hanging back down it):
// it stands in the vertical plane through its limb direction d, turned by roll about d, so the
// twigs hang down; u spans the card across (.125..1 of the texture, past the wood strip).
function birchCard(s, o, d, len, roll, out, normalAt) {
  const flat = new THREE.Vector3(d.x, 0, d.z);
  const across0 = flat.lengthSq() > 1e-4 ? new THREE.Vector3(0, 1, 0).cross(flat).normalize().cross(d).normalize() : new THREE.Vector3(1, 0, 0);
  const across = across0.applyAxisAngle(d, roll), wid = len * .875;
  // The texture's limb sits at u = .53: the card's base point lies on the limb.
  const quad = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
    const p = o.clone().addScaledVector(d, v * len).addScaledVector(across, (u - .47) * wid);
    return { p, n: normalAt(p), u: .125 + .875 * u, v };
  });
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const q = quad[i];
    s.pos.push(q.p.x, q.p.y, q.p.z); s.nor.push(q.n.x, q.n.y, q.n.z); s.uv.push(q.u, q.v); s.col.push(out, 1, 0);
  }
}

// Impostor: two crossed upright cards and a flat one at crown height (from above the crowns
// close). Unit size: x, z in -0.5..0.5, y 0..1, scaled per instance by the shader.
function impostorGeometry() {
  const pos = [], uvs = [], idx = [];
  for (const [ax, az] of [[1, 0], [0, 1]]) {
    const b = pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { pos.push((u - .5) * ax, v, (u - .5) * az); uvs.push(u, v); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const b = pos.length / 3;
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { pos.push(u - .5, .72, v - .5); uvs.push(u, v + 2); }
  idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

// --------------------------------------------------------------- materials ----

// Interleaved gradient noise of the screen pixel: the dither between levels.
// Offset per tree (golden ratio of its seed), so neighbouring trees in a band do not share one
// regular screen pattern.
const dither = () => fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(.06711056, .00583715)))).add(attribute('tree', 'vec4').w.mul(.618034)));
// Distance from the camera to the tree's crown (instance attribute tree = x, y, z, kind + seed).
const treeDistance = () => varying(cameraPosition.sub(attribute('tree', 'vec4').xyz.add(vec3(0, 9, 0))).length());
// Visible share of a level between the band it takes over from (lo) and the one it hands to (hi).
function levelMask(lo, hi) {
  const d = treeDistance(), n = dither();
  const sLo = lo ? smoothstep(lo[0], lo[1], d) : float(0), sHi = hi ? smoothstep(hi[0], hi[1], d) : float(0);
  return (lo ? step(n, sLo.sub(1e-4)) : float(1)).mul(step(sHi, n));
}

// Winter needle colour: dark, about L 25..40 in the sun and L 8..18 inside the crown (a real
// spruce in a sunny village photo: L 14, C 8, h 104); first snow dusts the upper side of the
// outer boughs only (at most ~15 % of a crown from the side, ~25 % from above).
export function standMaterials({ needleTex, twigTex, leafTex, summer }) {
  const variation = attribute('tree', 'vec4').w.fract().mul(.25).add(.88);
  const make = (alphaTest = .45) => new THREE.MeshStandardNodeMaterial({ roughness: .9, side: THREE.DoubleSide, alphaTest });
  const out = attribute('color', 'vec3').x, isWood = attribute('color', 'vec3').z;
  const inner = mix(float(.35), float(1), smoothstep(.1, .9, out));
  const snowNoise = mx_noise_float(positionGeometry.mul(1.3).add(attribute('tree', 'vec4').w.mul(31)));
  const snowK = (amount) => smoothstep(.74, .95, normalWorld.y.add(snowNoise.mul(.3))).mul(smoothstep(.55, .95, out)).mul(amount);

  const pines = {};
  for (const [level, lo, hi] of [['full', null, LEVELS.full], ['reduced', LEVELS.full, LEVELS.reduced]]) {
    const m = make();
    const t = texture(needleTex, uv());
    // Wood: dark grey-brown below, thin orange bark in the upper trunk (Scots pine).
    // Height above the tree's foot (merged meshes are in world space).
    const orange = smoothstep(7, 12, positionGeometry.y.sub(attribute('tree', 'vec4').y));
    // Furrowed plates below (vertical noise, deep dark cracks), smoother thin bark above.
    const furrow = mx_noise_float(positionGeometry.mul(vec3(7, .9, 7))).mul(mix(float(.45), float(.18), orange)).add(.9);
    const wood = mix(vec3(.075, .06, .05), vec3(.32, .16, .08), orange).mul(variation).mul(furrow);
    const needle = t.rgb.dot(vec3(.3, .59, .11)).mul(vec3(.11, .16, .085)).add(vec3(.01, .015, .01)).mul(inner).mul(variation);
    const needleSummer = needle.mul(vec3(1.25, 1.3, 1.05));
    const col = mix(summer ? needleSummer : mix(needle, color(SNOW_COLOR), snowK(.6)), wood, isWood);
    m.colorNode = col;
    // The card's own mip chain keeps its covered share at every level (forest.js cardTexture).
    m.opacityNode = mix(t.a, float(1), isWood).mul(levelMask(lo, hi));
    // Cards keep their bent normal on both faces; wood its own.
    m.normalNode = normalViewGeometry;
    m.name = `stand pine ${level}`;
    pines[level] = m;
  }
  const leafless = {};
  for (const [level, lo, hi] of [['full', null, LEVELS.full], ['reduced', LEVELS.full, LEVELS.reduced]]) {
    const m = make(.5);
    // Summer: the same crowns in leaf (the birch leaf cards' texture).
    const t = texture(summer ? leafTex : twigTex, uv()), isW = step(uv().x, float(.08));
    // Twig colour: birch a dark warm brown leaning against the blue sky light (it read lilac,
    // hue 275), larch brown-grey (vertex colour g: 1 leafless; the kind comes from the instance),
    // shade from the texture's R over its coverage.
    const kind = floor(attribute('tree', 'vec4').w);
    const twig = mix(vec3(.2, .158, .1), vec3(.19, .165, .14), step(1.5, kind)).mul(variation);
    const shade = clamp(t.r.div(max(t.a, .02)), 0, 1).mul(.35).add(.75);
    const twigInner = mix(float(.72), float(1), smoothstep(.2, .9, out));
    // Birch bark (the white trunk): dark horizontal marks, black and cracked near the foot.
    const foot = positionGeometry.y.sub(attribute('tree', 'vec4').y);
    const white = smoothstep(.6, .75, vertexColor().r);
    // Three times as many short marks, uneven (two scales of noise).
    const marks = smoothstep(.3, .44, mx_noise_float(positionGeometry.mul(vec3(3.4, 27, 3.4))).add(mx_noise_float(positionGeometry.mul(vec3(1.1, 6, 1.1))).mul(.25))).mul(.8);
    // The lowest 1..1.5 m dark grey and cracked, fading out above without a hard edge.
    const cracks = float(1).sub(smoothstep(.7, 1.7, foot.add(mx_noise_float(positionGeometry.mul(vec3(9, 1.5, 9))).mul(.35))));
    const bark = float(1).sub(marks.mul(white));
    // The foot: rough brown-grey plates with black cracks, not a flat black (the shade fill lifted a
    // flat black foot to the tone of the snow behind it, so the white trunk seemed to float).
    const plates = smoothstep(.1, .45, mx_noise_float(positionGeometry.mul(vec3(11, 2.2, 11))));
    const footBark = mix(vec3(.035, .035, .034), vec3(.17, .165, .16), plates);
    const woodCol = mix(vertexColor().mul(variation.mul(.3).add(.75)).mul(bark), footBark, cracks.mul(.92).mul(white));
    const snow = summer ? float(0) : mix(t.g.mul(smoothstep(.2, .7, normalWorld.y)).mul(.45), smoothstep(.75, .95, normalWorld.y).mul(.6), isW);
    const leaves = t.rgb.mul(vec3(1, 1.05, .9)).mul(inner);
    m.colorNode = summer ? mix(leaves, woodCol, isW) : mix(mix(twig.mul(shade).mul(twigInner), woodCol, isW), color(SNOW_COLOR), snow);
    // Coverage raised by the texels per pixel: far off the twigs stay a haze, no shimmer.
    // Winter: the cut sits high on the strokes' soft edge, so near by a twig is its core only.
    const texels = summer ? float(1.3) : float(1);
    m.opacityNode = mix(t.a.mul(texels), float(1), isW).mul(levelMask(lo, hi));
    m.normalNode = mix(normalViewGeometry.add(vec3(0, 0, .9)).normalize(), normalViewGeometry, isW);
    m.name = `stand leafless ${level}`;
    leafless[level] = addSnowFill(m);
  }
  // Impostor: one material for every kind (instance tree.w = kind + seed). Pine: a dark ragged
  // crown on the upper half over a bare trunk; birch: a purple-brown oval haze over a white trunk;
  // larch: a narrow brown-grey cone. Seen from above (uv.y 2..3): a ragged disc.
  const tw = attribute('tree', 'vec4').w, kind = floor(tw), seed = fract(tw).mul(97);
  const u = uv().x.sub(.5), v = uv().y, top = step(1.5, v), tv = v.sub(2.5);
  const n1 = mx_noise_float(vec2(u.mul(7), v.mul(9)).add(seed)), n2 = mx_noise_float(vec2(u.mul(21), v.mul(25)).add(seed.mul(1.7)));
  const isPine = step(kind, .5), isBirch = step(.5, kind).mul(step(kind, 1.5)), isLarch = step(1.5, kind);
  // Pine crown: an irregular oval in the upper 45 %, broken by sky (n2).
  const pineE = u.div(.42).pow(2).add(v.sub(.76).div(.24).pow(2));
  const pineCrown = step(pineE, float(1).add(n1.mul(.7))).mul(step(-.35, n2));
  const birchE = u.div(.42).pow(2).add(v.sub(.66).div(.32).pow(2));
  const birchCrown = step(birchE, float(1).add(n1.mul(.5))).mul(step(.1, mx_noise_float(vec2(u.mul(40), v.mul(34)).add(seed))));
  const larchW = float(1).sub(v).mul(.34).add(.02).mul(n1.mul(.3).add(1));
  const larchCrown = step(abs(u), larchW).mul(step(.25, v)).mul(step(.05, mx_noise_float(vec2(u.mul(36), v.mul(30)).add(seed))));
  const crown = pineCrown.mul(isPine).add(birchCrown.mul(isBirch)).add(larchCrown.mul(isLarch));
  const trunk = step(abs(u), float(.022)).mul(step(v, mix(float(.62), float(.8), isPine)));
  const tr = vec2(u, tv).length().mul(2);
  const disc = step(tr, float(.86).add(n1.mul(.22)).add(n2.mul(.12))).mul(mix(float(1), step(.15, n2), float(1).sub(isPine)));
  const shape = mix(max(crown, trunk), disc, top);
  const pineCol = vec3(.02, .028, .017).mul(n2.mul(.25).add(1)).mul(smoothstep(.55, 1, v).mul(.5).add(.6));
  const leaflessCol = mix(vec3(.075, .058, .042), vec3(.08, .066, .048), isLarch);
  const crownCol = mix(leaflessCol, pineCol, isPine);
  const trunkCol = mix(vec3(.6, .58, .55), vec3(.12, .08, .06), isPine.add(isLarch));
  const sideCol = mix(trunkCol, crownCol, crown);
  const topSnow = summer ? float(0) : smoothstep(.45, .8, n2.add(n1.mul(.4))).mul(.5);
  const topCol = mix(crownCol.mul(float(1).sub(smoothstep(.3, .9, tr).mul(.35))), color(SNOW_COLOR), topSnow);
  const impColour = summer
    ? mix(mix(trunkCol, mix(vec3(.08, .13, .05), pineCol.mul(1.3), isPine), crown), mix(vec3(.08, .13, .05), pineCol.mul(1.3), isPine), top)
    : mix(sideCol, topCol, top);
  // Two of them: near ones hand over to the canopy surface; village trees (extra) have no canopy
  // surface under them, so beyond LEVELS.impostor their impostors take over in large cells. Upright cards light like the canopy above them on both faces.
  const impostorMaterial = (lo, hi, name) => {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, side: THREE.DoubleSide, alphaTest: .5 });
    m.opacityNode = shape.mul(levelMask(lo, hi));
    m.colorNode = impColour;
    m.normalNode = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
    m.name = name;
    return m;
  };
  return { pines, leafless, impostor: impostorMaterial(LEVELS.reduced, LEVELS.impostor, 'stand impostor'), impostorFar: impostorMaterial(LEVELS.impostor, null, 'village tree impostor, far') };
}

// ------------------------------------------------------------------ stands ----

// A per-chunk instanced copy of a model: the model's attributes (shared, never disposed) plus
// the chunk's own instance attribute `tree` (x, y, z, kind + seed).
function instanced(base, material, list, make, shadow) {
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
  if (base.index) g.setIndex(base.index);
  const tree = new Float32Array(list.length * 4);
  const mesh = new THREE.InstancedMesh(g, material, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  list.forEach((t, i) => {
    tree.set([t.x, t.y, t.z, t.kind + Math.min(t.seed, .999)], i * 4);
    make(t, p, q, sc);
    mesh.setMatrixAt(i, m.compose(p, q, sc));
  });
  g.setAttribute('tree', new THREE.InstancedBufferAttribute(tree, 4));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = shadow; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false; mesh.frustumCulled = true;
  return mesh;
}

// extra: trees placed elsewhere (village, field edges, roadsides: { x, y, z, h, kind, angle, lean,
// seed }), drawn with the same levels; their impostors stay at any distance.
// Models of many trees merged into one mesh (world positions), with the per-vertex `tree`
// attribute the level dither reads (x, y, z, kind + seed of the tree the vertex belongs to).
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3(), _n = new THREE.Matrix3();
// Tree by tree: step(deadline) copies trees until performance.now() passes the deadline and returns
// true once the mesh is made (job.mesh), so one level build is split over frames.
export function mergeJob(entries, material, shadow) {
  let count = 0;
  for (const e of entries) count += e.geo.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uvs = new Float32Array(count * 2), col = new Float32Array(count * 3), tree = new Float32Array(count * 4);
  let o = 0, k = 0;
  const job = { mesh: null, step(deadline) {
    // Done: a later part of the same level may need more frames; keep this result, build nothing again.
    if (job.mesh) return true;
    while (k < entries.length) {
      const { geo, t, model } = entries[k++];
      poseTree(t, model, _p, _q, _s);
      _m.compose(_p, _q, _s); _n.getNormalMatrix(_m);
      const P = geo.attributes.position.array, N = geo.attributes.normal.array, n = geo.attributes.position.count, w = t.kind + Math.min(t.seed, .999);
      for (let i = 0; i < n; i++) {
        const a = (o + i) * 3, b = (o + i) * 4;
        _v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(_m); pos[a] = _v.x; pos[a + 1] = _v.y; pos[a + 2] = _v.z;
        _v.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]).applyMatrix3(_n).normalize(); nor[a] = _v.x; nor[a + 1] = _v.y; nor[a + 2] = _v.z;
        tree[b] = t.x; tree[b + 1] = t.y; tree[b + 2] = t.z; tree[b + 3] = w;
      }
      uvs.set(geo.attributes.uv.array, o * 2); col.set(geo.attributes.color.array, o * 3);
      o += n;
      if (performance.now() > deadline) break;
    }
    if (k < entries.length) return false;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('tree', new THREE.BufferAttribute(tree, 4));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    job.mesh = mesh;
    return true;
  } };
  return job;
}
// Pose of a tree model: at the tree's foot, its height, a little squash and lean by place.
function poseTree(t, model, p, q, s) {
  const h = t.h / MODEL_H[model], squash = .88 + t.lean * .24;
  p.set(t.x, t.y - .15, t.z);
  q.setFromEuler(new THREE.Euler((t.lean - .5) * .08, t.angle, (t.seed - .5) * .08));
  s.set(h * squash, h, h * squash);
}

// Winter birches of a stand by a hash of their place (no random stream moves): heights of
// neighbours differ by .75..1.1, every third is a thin young one (and .8 as tall). Summer: unchanged.
export function placeHash(x, z, k) {
  const h = Math.sin(Math.round(x * 10) * 12.9898 + Math.round(z * 10) * 78.233 + k * 37.719) * 43758.5453;
  return h - Math.floor(h);
}
export function birchShape(t) {
  if (t.young !== undefined) return t;
  t.young = placeHash(t.x, t.z, 1) < 1 / 3;
  t.h *= (.75 + .35 * placeHash(t.x, t.z, 2)) * (t.young ? .8 : 1);
  return t;
}
// Village trees (createStands extra) as the stands use them: copies marked extra, the winter
// birches shaped once (birchShape). The near chunks and the far impostors take the same objects.
export function villageTrees(extra, summer) {
  const out = extra.map(t => ({ ...t, extra: true, edge: false }));
  if (!summer) for (const t of out) if (t.kind === KIND.birch) birchShape(t);
  return out;
}
export function createStands({ map, keep, ground, needleTex, twigTex, leafTex, summer, quality = 'high', extra = [], farChunks = [], farBand = () => false }) {
  const mats = standMaterials({ needleTex, twigTex, leafTex, summer });
  // Models: six pines (two of them old flat-topped, two edge trees branched low), three birches,
  // two larches; reduced models one per kind and shape.
  const pinesFull = [0, 1, 2, 3, 4, 5].map(i => pineModel(7100 + i * 61, { flat: i >= 4, edge: false }));
  const pinesEdge = [0, 1].map(i => pineModel(7600 + i * 61, { edge: true }));
  const pinesReduced = [pineModel(7100, { reduced: true }), pineModel(7161, { reduced: true, flat: true }), pineModel(7600, { reduced: true, edge: true })];
  const low = quality === 'low';
  // Winter: the grove birch (winterBirchModel), every third a thin young one; summer keeps its crowns.
  const birchOf = summer ? birchModel : winterBirchModel;
  const birches = [0, 1, 2].map(i => birchOf(8100 + i * 37, { low })), birchReduced = birchOf(8100, { reduced: true });
  const birchYoung = summer ? null : [0, 1].map(i => winterBirchModel(8300 + i * 53, { low, young: true })), birchYoungReduced = summer ? null : winterBirchModel(8300, { reduced: true, young: true });
  const larches = [0, 1].map(i => larchModel(8600 + i * 41, { low })), larchReduced = larchModel(8600, { reduced: true });
  const impostor = impostorGeometry();
  // Summer: the leafless kinds keep their crowns, in leaf (standMaterials).
  const leaflessKind = t => (t.kind === KIND.birch ? 'birch' : 'larch');
  const group = new THREE.Group();
  group.name = 'forest stands';
  const chunks = new Map();
  const yRange = (list) => list.reduce((r, t) => [Math.min(r[0], t.y), Math.max(r[1], t.y)], [Infinity, -Infinity]);
  const impPose = (t, p, q, s) => {
    const w = t.kind === KIND.pine ? t.h * .5 : t.kind === KIND.birch ? t.h * .5 : t.h * .32;
    p.set(t.x, t.y - .15, t.z); q.setFromAxisAngle(UP, t.angle); s.set(w, t.h, w);
  };
  // A level build: the impostor at once (cheap), the merged levels tree by tree (mergeJob), so a
  // build runs over several frames when it does not fit the frame's budget.
  function levelJob(c, level) {
    const list = c.trees;
    if (level === 'impostor') {
      const mesh = instanced(impostor, mats.impostor, list, impPose, false);
      return { parts: [{ mesh, step: () => true }] };
    }
    // Full and reduced trees are merged per chunk into one mesh per material (needles, twigs):
    // two draws a level, whatever the mix of models.
    const reduced = level === 'reduced', needles = [], twigs = [];
    for (const t of list) {
      if (t.kind === KIND.pine) {
        const geo = reduced ? pinesReduced[t.edge ? 2 : t.seed < .3 ? 1 : 0]
          : t.edge ? pinesEdge[t.seed < .5 ? 0 : 1] : pinesFull[Math.floor(t.seed * 6) % 6];
        needles.push({ geo, t, model: 'pine' });
      } else {
        const kind = leaflessKind(t);
        const geo = kind === 'birch' && t.young ? (reduced ? birchYoungReduced : birchYoung[Math.floor(t.seed * 2) % 2])
          : reduced ? (kind === 'birch' ? birchReduced : larchReduced) : kind === 'birch' ? birches[Math.floor(t.seed * 3) % 3] : larches[Math.floor(t.seed * 2) % 2];
        twigs.push({ geo, t, model: kind });
      }
    }
    // The low quality casts shadows from the full trees only.
    const cast = !reduced || quality === 'high', parts = [];
    if (needles.length) parts.push(mergeJob(needles, reduced ? mats.pines.reduced : mats.pines.full, cast));
    if (twigs.length) parts.push(mergeJob(twigs, reduced ? mats.leafless.reduced : mats.leafless.full, cast));
    return { parts };
  }
  // Steps a level's job until the deadline; true (and the level attached) once it is built.
  function buildLevel(c, level, deadline) {
    const job = c.jobs[level] ?? (c.jobs[level] = levelJob(c, level));
    for (const part of job.parts) if (!part.step(deadline)) return false;
    const holder = new THREE.Group();
    for (const part of job.parts) holder.add(part.mesh);
    holder.matrixAutoUpdate = false;
    holder.updateMatrixWorld(true);
    c.group.add(holder);
    c.levels[level] = holder;
    c.jobs[level] = null;
    return true;
  }
  function chunk(cx, cz) {
    const key = chunkKey(cx, cz);
    let c = chunks.get(key);
    if (!c) {
      const trees = plantChunk(map, cx, cz, { keep, ground }).concat(extraByChunk.get(key) ?? []);
      if (!summer) for (const t of trees) if (t.kind === KIND.birch) birchShape(t);
      const [y0, y1] = trees.length ? yRange(trees) : [0, 0];
      c = { cx, cz, trees, y0, y1, levels: {}, jobs: {}, group: new THREE.Group() };
      c.group.matrixAutoUpdate = false;
      group.add(c.group);
      chunks.set(key, c);
    }
    return c;
  }
  // One copy per village tree, shaped once (winter birches), shared by its near chunk and the far
  // impostors: the same height on both sides of the handoff.
  const extraTrees = villageTrees(extra, summer);
  const extraByChunk = new Map();
  for (const t of extraTrees) {
    const key = chunkKey(Math.floor(t.x / STAND.chunk), Math.floor(t.z / STAND.chunk));
    if (!extraByChunk.has(key)) extraByChunk.set(key, []);
    extraByChunk.get(key).push(t);
  }
  // Village trees far off: one impostor mesh per FAR_CELL, always there (frustum culled), fading
  // in where the near chunks' impostors fade out.
  // Stand trees in the thinned band along the street (farChunks, farBand) have no canopy surface
  // under them either, so they join those far impostors.
  const FAR_CELL = 800, farCells = new Map(), farTrees = extraTrees.slice();
  for (const [cx, cz] of farChunks) for (const t of chunk(cx, cz).trees) if (!t.extra && farBand(t.x, t.z)) farTrees.push(t);
  for (const t of farTrees) {
    const key = `${Math.floor(t.x / FAR_CELL)},${Math.floor(t.z / FAR_CELL)}`;
    if (!farCells.has(key)) farCells.set(key, []);
    farCells.get(key).push(t);
  }
  for (const list of farCells.values()) {
    const mesh = instanced(impostor, mats.impostorFar, list, impPose, false);
    mesh.updateMatrixWorld(true);
    group.add(mesh);
  }
  // Chunks the camera could need: within the impostor reach of the camera's ground point.
  const R = LEVELS.impostor[1], n = Math.ceil(STAND.reach / STAND.chunk);
  const stats = { chunks: 0, trees: 0, built: 0 };
  // The chunks the camera needs, nearest first, kept between frames (no allocation per frame): made
  // again only when the camera has moved more than RECHECK m or a build is still waiting.
  const RECHECK = .5, need = [], pool = [], last = { x: NaN, y: NaN, z: NaN }, byNear = (a, b) => a.near - b.near;
  let pending = true;
  const hide = c => { c.group.visible = false; };
  function update(camera, { budgetMs = 4, all = false } = {}) {
    const { x, y, z } = camera.position, t0 = performance.now(), deadline = all ? Infinity : t0 + budgetMs;
    const moved = (x - last.x) ** 2 + (y - last.y) ** 2 + (z - last.z) ** 2 > RECHECK * RECHECK;
    if (!moved && !pending && !all) return;
    if (moved || all) {
      last.x = x; last.y = y; last.z = z;
      need.length = 0;
      const c0x = Math.floor((x - R) / STAND.chunk), c1x = Math.floor((x + R) / STAND.chunk);
      const c0z = Math.floor((z - R) / STAND.chunk), c1z = Math.floor((z + R) / STAND.chunk);
      for (let cz = Math.max(-n, c0z); cz <= Math.min(n - 1, c1z); cz++) for (let cx = Math.max(-n, c0x); cx <= Math.min(n - 1, c1x); cx++) {
        const known = chunks.get(chunkKey(cx, cz));
        const near = chunkNear(cx, cz, x, y, z, known ? known.y0 : y - 2000, known ? known.y1 : y + 2000);
        if (near >= R) continue;
        const r = pool[need.length] ?? (pool[need.length] = { cx: 0, cz: 0, near: 0 });
        r.cx = cx; r.cz = cz; r.near = near;
        need.push(r);
      }
      need.sort(byNear);
    }
    chunks.forEach(hide);
    pending = false;
    for (let i = 0; i < need.length; i++) {
      const { cx, cz } = need[i], known = chunks.get(chunkKey(cx, cz));
      if (!known && performance.now() > deadline) { pending = true; continue; }
      const c = known ?? chunk(cx, cz);
      if (!c.trees.length) continue;
      const want = chunkLevels(chunkDistance(cx, cz, x, y, z, c.y0, c.y1, dist), wantOut);
      c.group.visible = true;
      for (let l = 0; l < 3; l++) {
        const level = LEVEL_NAMES[l];
        if (want[level] && !c.levels[level]) {
          if (performance.now() > deadline || !buildLevel(c, level, deadline)) pending = true;
        }
        if (c.levels[level]) c.levels[level].visible = want[level];
      }
    }
    // Chunks left far behind are dropped, so memory does not grow with the walk.
    if (moved) chunks.forEach((c, key) => { if (!c.group.visible && chunkStale(c, x, y, z)) { disposeChunk(c); chunks.delete(key); } });
    stats.chunks = chunks.size;
  }
  // A chunk's own geometry: merged meshes own all their buffers; an instanced impostor shares the
  // model's attributes (kept) and owns only its `tree` attribute and instance matrices.
  function disposeChunk(c) {
    c.group.traverse(o => {
      if (!o.isMesh) return;
      if (o.isInstancedMesh) {
        for (const k of Object.keys(o.geometry.attributes)) if (k !== 'tree') o.geometry.deleteAttribute(k);
        o.geometry.setIndex(null);
        o.dispose();
      }
      o.geometry.dispose();
    });
    group.remove(c.group);
  }
  return { group, update, chunks, stats, mats };
}
