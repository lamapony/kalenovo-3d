// Geometry for the generic yard content of the main-street plots (layout in yard.js):
// vegetable beds with crop rows, polycarbonate/film greenhouses, firewood stacks, outhouses,
// small apple-like garden trees and bird-cherry shrubs. Banyas and sheds use the generic
// village outbuildings. Everything is merged into the shared TiledBuilders.
import * as THREE from 'three/webgpu';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { randomGenerator } from '../../geo.js';
import { lin, jitter } from '../materials.js';
import { context, groundStats, T, mul } from '../house.js';
import { buildOutbuilding } from '../house.js';
import { buildKitOutbuilding } from './house.js';
import { season } from '../../season.js';
import { bareTree, emitTube, emitCard, emitSnowLine, emitFootSnow, tubeSides, gardenOutline, ovalDistance, CROWN } from './bareTree.js';

// Lumpy crown blobs, built once (low poly, smooth normals).
let blobs = null;
function crownBlobs() {
  if (blobs) return blobs;
  blobs = [0, 1, 2].map(k => {
    const random = randomGenerator(77 + k * 13);
    let g = new THREE.IcosahedronGeometry(1, 1);
    g.deleteAttribute('uv'); g.deleteAttribute('normal');
    g = mergeVertices(g);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const s = .8 + random() * .4;
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * .85, p.getZ(i) * s);
    }
    g.computeVertexNormals();
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.count * 2), 2));
    return g;
  });
  return blobs;
}

function placeCtx(B, ground, r, lift = .02) {
  const pre = context(B, r.x, r.z, 0, r.angle);
  const gs = groundStats(pre, ground, r.w, r.d);
  return { ctx: context(B, r.x, r.z, gs.min + lift, r.angle), gs };
}

function beds(B, ground, r, random) {
  const { ctx } = placeCtx(B, ground, r, -.02);
  const it = r.local, pitch = it.pitch ?? .7, alongZ = it.rows !== 'x';
  const L = alongZ ? r.d : r.w, W = alongZ ? r.w : r.d;
  const n = Math.max(2, Math.floor(W / pitch));
  // Soil, crops and garden foliage share the procedural 'concrete' material (tint x noise):
  // no extra material, so no extra draw calls per tile and shadow cascade.
  // Detail level only: beyond ~220 m the tilled-soil ground mask carries the beds.
  const soil = ctx.b('concrete', null, 'detail'), crop = soil;
  soil.setColor(lin('#3a2a1e').map(v => v / .58));
  const kinds = [[.55, .3], [.35, .22], [.5, .45]]; // potato, onion/greens, cabbage-like
  for (let i = 0; i < n; i++) {
    const o = -W / 2 + (i + .5) * W / n;
    const box = (b, w, h, len, c, y = h / 2) => (alongZ ? b.box(w, h, len, o, y, c) : b.box(len, h, w, c, y, o));
    box(soil, pitch * .62, .16, L, 0);
    if (season.summer && (i % 7) !== 6) {
      const [cw, ch] = kinds[Math.floor((i / 3)) % kinds.length];
      const seg = .7 + random() * .3, m = Math.max(1, Math.floor((L - .4) / seg));
      for (let k = 0; k < m; k++) {
        if (random() < .08) continue;
        crop.setColor(jitter(lin(['#40702c', '#4f7a30', '#355f2a'][Math.floor(i / 3) % 3]).map(v => v / .57), random, .15));
        const c = -L / 2 + .2 + (k + .5) * (L - .4) / m, hh = ch * (.7 + random() * .6);
        box(crop, cw * (.8 + random() * .4), hh, seg * .92, c, .16 + hh / 2);
        soil.setColor(lin('#3a2a1e').map(v => v / .58));
      }
    }
  }
}

function greenhouse(B, ground, r) {
  const { ctx } = placeCtx(B, ground, r, 0);
  const film = !!r.local.film, len = r.d, half = r.w / 2, h = film ? 1.9 : 2.2;
  const M = new THREE.Matrix4().makeRotationY(Math.PI / 2); // tunnel axis along local z
  // Film / polycarbonate: one shared translucent material (no shadows, no depth write) up close;
  // beyond the detail distance an opaque milky stand-in (no transparent pass, fewer draws).
  for (const [key, lod, tint] of [['greenhouseCover', 'detail', film ? lin('#eef0ea') : lin('#dce8e4')], ['concrete', 'far', (film ? lin('#e4e6e2') : lin('#cfd9d6')).map(v => v / .57)]]) {
    const cover = ctx.b(key, M, lod);
    cover.setColor(tint);
    cover.log(-len / 2, len / 2, 0, 0, h, half, { segments: 12, arc: [0, Math.PI], caps: [false, false] });
    // End walls: half-discs as triangle fans.
    for (const x of [-len / 2, len / 2]) {
      const c = cover.vertex(x, 0, 0, Math.sign(x), 0, 0, .5, 0), ring = [];
      for (let i = 0; i <= 10; i++) { const a = Math.PI * i / 10; ring.push(cover.vertex(x, Math.sin(a) * h, Math.cos(a) * half, Math.sign(x), 0, 0, .5 + Math.cos(a) * .5, Math.sin(a))); }
      for (let i = 0; i < 10; i++) cover.tri(c, ring[i], ring[i + 1]);
    }
  }
  const ribs = ctx.b(film ? 'logs' : 'darkMetal', M);
  ribs.setColor(film ? lin('#6d5b48') : [2.2, 2.2, 2.2]);
  const n = Math.max(2, Math.round(len / (film ? 1.2 : 1)));
  for (let i = 0; i <= n; i++) {
    const x = -len / 2 + len * i / n;
    ribs.log(x - .025, x + .025, 0, 0, h + .015, half + .015, { segments: 10, arc: [0, Math.PI], caps: [false, false] });
  }
  ribs.log(-len / 2, len / 2, h - .02, 0, .03, .03, { segments: 4, caps: [false, false] });
  // Door frame on one end.
  ribs.box(.04, 1.8, .04, len / 2 + .01, .9, -.4); ribs.box(.04, 1.8, .04, len / 2 + .01, .9, .4);
}

function woodpile(B, ground, r, random) {
  const { ctx } = placeCtx(B, ground, r, 0);
  const h = r.local.h ?? 1.5;
  // Firewood stack on the rough-wood material (pale cut ends), no extra material.
  const b = ctx.b('logs');
  b.setColor(jitter(lin('#a07a52'), random, .08));
  b.box(r.w, h, r.d, 0, h / 2, 0, { faces: ['px', 'nx', 'pz', 'nz'], uo: random(), vo: random() });
  // Board roof on top, slightly sloped.
  const roof = ctx.b('logs', mul(T(0, h + .06, 0), new THREE.Matrix4().makeRotationX(.08)));
  roof.setColor(lin('#5f5649').map(v => v * 1.3));
  roof.box(r.w + .25, .04, r.d + .3);
  if (!season.summer) { const sn = ctx.b('snow', T(0, h + .14, 0)); sn.setColor([1, 1, 1]); sn.box(r.w + .2, .1, r.d + .25); }
}

function tree(B, ground, r, random, shrub, crowns = null, bare = null, roots = null) {
  // lift: a crown raised (or sunk, < 0) this far with no trunk of its own (the top or the low
  // skirt of an old street tree).
  const lift = shrub ? 0 : r.local.lift ?? 0;
  const s = r.local.scale ?? 1, bush = !!r.local.bush, y0 = ground(r.x, r.z) - .05 + lift, rot = random() * Math.PI * 2;
  if (!season.summer) {
    // The first tree of a clump is its root; the others lean out of it.
    let foot = null;
    if (roots && r.local.clump && !shrub && !lift) { const key = r.local.clump; if (roots.has(key)) foot = roots.get(key); else roots.set(key, [r.x, r.z]); }
    bareGarden(B, ground, r, random, { shrub, bush, s, y0, rot, lift, foot }, bare);
    return;
  }
  if (lift) {
    if (season.summer && crowns) crowns.push({ x: r.x, y: y0, z: r.z, scale: s, angle: rot, garden: true, shrub: false });
    return;
  }
  const M = new THREE.Matrix4().makeRotationY(rot).setPosition(r.x, y0, r.z);
  const bark = B.get('logs', r.x, r.z);
  bark.setMatrix(M); bark.setColor(lin(shrub ? '#4e4036' : '#5a4a3e'));
  const trunkH = shrub ? (bush ? .18 : .3) : 1.1 * s, lean = bush ? 0 : (random() - .5) * .3;
  if (!shrub) bark.cylinder(.09 * s, .06 * s, 0, trunkH, 0, 0, 6, { cap: false });
  // Main limbs (visible in winter, hidden in the crown in summer).
  const limbs = shrub ? 5 : 4, limbScale = bush ? .6 : 1;
  for (let i = 0; i < limbs; i++) {
    const a = i / limbs * Math.PI * 2 + random(), len = (shrub ? 1.1 : 1.5) * s * limbScale, up = shrub ? 1.2 : .9;
    const dir = new THREE.Vector3(Math.cos(a) * .7 + lean, up, Math.sin(a) * .7).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    bark.setMatrix(new THREE.Matrix4().multiplyMatrices(M, new THREE.Matrix4().compose(new THREE.Vector3(0, trunkH * .9, 0), q, new THREE.Vector3(1, 1, 1))));
    bark.cylinder(.045 * s * limbScale, .015 * s * limbScale, 0, len, 0, 0, 4, { cap: false });
  }
  if (!season.summer) return;
  // Summer crown: leaf cards in forest.js (its leaf material), placed over these limbs.
  if (crowns) { crowns.push({ x: r.x + lean * Math.cos(rot), y: y0, z: r.z - lean * Math.sin(rot), scale: s, angle: random() * Math.PI * 2, garden: true, shrub, bush }); return; }
  const f = B.get('concrete', r.x, r.z, 'near');
  const green = shrub ? lin('#3d5a2a') : lin(random() < .5 ? '#4a6a2c' : '#3f6230');
  const n = shrub ? 4 : 6, B0 = crownBlobs();
  for (let i = 0; i < n; i++) {
    const a = random() * Math.PI * 2, rr = (shrub ? .45 : .7) * s * random();
    const size = (shrub ? .6 : .85) * s * (.75 + random() * .5);
    const y = shrub ? .55 * s + random() * .4 * s : trunkH + .8 * s + random() * .9 * s;
    f.setMatrix(M); f.setColor(jitter(green.map(v => v / .57), random, .12));
    f.geometry(B0[i % 3], new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * rr + lean, y, Math.sin(a) * rr), new THREE.Quaternion(), new THREE.Vector3(size, size * .85, size)));
  }
}

// Winter: the bare tree (bareTree.js) in the place and outline of its summer crown. The same
// random draws as the summer path, so the crown record is the summer one. Trunk and limbs
// (generation 0) go into the yard's concrete builder (they cast shadows, take the snow cap on
// their upper side and the shade fill); finer branches and twig cards go to forest.js (bare).
// An old street tree (layout.js `old`) is one big tree over the whole dome, its other parts none.
// Bark: the log texture (as the summer trunks), its grain along the wood (texture v along the
// branch, u round it), grey-brown.
const BARK = lin('#4a423c');
// Finer wood and twigs: the bark's tone once forest.js's shade (about 1.2) is on.
export const BARE_WOOD = lin('#463d37'), BARE_TWIG = lin('#4b403a');
// Twig card colours: each card its own (else the crown is one brown mass). Depth: .4 of the twig
// tone in the heart and at the foot of the crown, 1 at the rim, by the card's place in the oval;
// own tone .75..1.25 and about one card in twelve a pale grey old twig, both from a hash of the
// tree's seed and the card's index (no random stream moves); a greyer hue than the wood. In the
// lower third of shrubs and clumps a third of the cards go, so single stems, snow and daylight
// show through. Returns null for a card left out.
export const CARD_TWIG = lin('#4a4541'), OLD_TWIG = lin('#8d8985');
export function cardHash(seed, i, k) {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca77) ^ Math.imul(k + 1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
export function cardColor(c, i, seed, o, thin) {
  const m = [c.p[0] + c.d[0] * c.h * .5, c.p[1] + c.d[1] * c.h * .5, c.p[2] + c.d[2] * c.h * .5];
  const up = (m[1] - (o.cy - o.rv)) / (2 * o.rv);
  if (thin && up < 1 / 3 && cardHash(seed, i, 2) < .34) return null;
  if (cardHash(seed, i, 1) < 1 / 12) return OLD_TWIG;
  const rim = Math.min(Math.sqrt(ovalDistance(o, m)), Math.min(1, Math.max(0, up * 2.2)));
  const k = (.4 + .6 * Math.min(1, Math.max(0, rim)) ** 1.5) * (.75 + .5 * cardHash(seed, i, 0));
  return [CARD_TWIG[0] * k, CARD_TWIG[1] * k, CARD_TWIG[2] * k];
}
function bareGarden(B, ground, r, random, { shrub, bush, s, y0, rot, lift, foot }, bare) {
  if (lift || r.local.oldPart || !bare) return;
  const lean = bush ? 0 : (random() - .5) * .3;
  for (let i = 0, n = shrub ? 5 : 4; i < n; i++) random();
  const rec = { x: r.x + lean * Math.cos(rot), y: y0, z: r.z - lean * Math.sin(rot), scale: s, angle: random() * Math.PI * 2, shrub, bush };
  const S = r.local.old;
  const outline = S ? { cx: r.x, cy: y0 + 1.15 * S, cz: r.z, rh: S, rv: .8 * S } : gardenOutline(rec, CROWN);
  const quality = bare.quality ?? 'high';
  const t = bareTree({ seed: r.local.seed ?? 1, kind: S ? 'old' : shrub ? 'shrub' : 'tree', x: r.x, z: r.z, ground: y0 + .05, outline, quality, foot });
  const wood = B.get('logs', r.x, r.z);
  wood.setMatrix(new THREE.Matrix4()); wood.setColor(BARK);
  const fine = { pos: [], nor: [], col: [], uv: [] };
  t.branches.forEach((b, i) => {
    // Shrub stems and thin limbs (under 3 cm) cast no shadow: they join the fine geometry.
    // First snow: a thin broken line on the limbs and the thicker side branches.
    if ((b.gen === 0 && i > 0) || (b.gen === 1 && b.r[0] >= .012)) emitSnowLine(b, BARE_WOOD, fine, undefined, (r.local.seed ?? 1) + i * 7);
    // Trunk and thick limbs (4.5 cm and more) cast shadows from the yard geometry.
    if (b.gen === 0 && !shrub && (i === 0 || b.r[0] >= .045)) {
      const o = { pos: [], nor: [], col: [], uv: [] };
      // Limbs: three sides (crooked and bark-textured they read round enough; four cost a third more in every shadow cascade).
      emitTube(b, i === 0 ? tubeSides(0, quality, true) : 3, [1, 1, 1], o, null);
      for (let k = 0, t = 0; k < o.pos.length; k += 9, t += 6) {
        const v = [0, 1, 2].map(j => wood.vertex(o.pos[k + j * 3], o.pos[k + j * 3 + 1], o.pos[k + j * 3 + 2], o.nor[k + j * 3], o.nor[k + j * 3 + 1], o.nor[k + j * 3 + 2], o.uv[t + j * 2 + 1] * .6, o.uv[t + j * 2] * .5));
        wood.tri(v[0], v[1], v[2]);
      }
    } else emitTube(b, shrub || b.gen === 0 ? 3 : tubeSides(b.gen, quality), b.gen >= 2 ? BARE_TWIG : BARE_WOOD, fine);
  });
  const centre = [outline.cx, outline.cy, outline.cz];
  const seed = r.local.seed ?? 1, thin = shrub || bush || !!r.local.clump;
  t.cards.forEach((c, i) => {
    const col = cardColor(c, i, seed, outline, thin);
    // Apple trees take the knotty apple twig, shrubs and clumps (bird cherry, lilac) the rods.
    if (col) emitCard(c, centre, col, fine, .125, 1, thin ? .5 : 0, thin ? 1 : .5);
  });
  for (const f of t.snow) emitFootSnow(f, fine);
  // Far: the summer crown's place and transform (forest.js impostor).
  const far = S ? { ...rec, x: r.x, z: r.z, scale: S * .55, shrub: false, bush: false } : rec;
  bare.push({ x: r.x, z: r.z, fine, far });
}

// Build all yard items of the main-street plots. Returns smoke sources (banyas) and, in summer,
// the garden tree and shrub crowns for the forest (it owns the leaf-card geometry).
export function buildYards(B, ground, plots, { quality = 'high' } = {}) {
  const birches = [], chimneys = [], bare = [];
  bare.quality = quality;
  for (const plot of plots) {
    const roots = new Map();
    for (const r of plot.yard || []) {
    const random = randomGenerator((r.local.seed ?? r.x * 13 + r.z * 7) >>> 0 || 3);
    switch (r.kind) {
      case 'beds': beds(B, ground, r, random); break;
      case 'greenhouse': greenhouse(B, ground, r); break;
      case 'woodpile': woodpile(B, ground, r, random); break;
      case 'appleTree': tree(B, ground, r, random, false, birches, bare, roots); break;
      case 'shrub': tree(B, ground, r, random, true, birches, bare, roots); break;
      // Passport birch: a full-size white-trunk birch from forest.js (east/013 N), any season.
      case 'birch': birches.push({ x: r.x, z: r.z, scale: r.local.scale }); break;
      case 'spruce': birches.push({ x: r.x, z: r.z, scale: r.local.scale, angle: random() * Math.PI * 2, spruce: true, lift: r.local.lift, crownWidth: r.local.crownWidth }); break; // forest.js builds it, any season
      case 'outhouse': buildKitOutbuilding(B, ground, { ...r, kind: 'outhouse', roof: 'shed', color: random() < .3 ? '#5d7a8a' : '#6e6252', w: 1.2, d: 1.3 }); break;
      case 'barn':
        // Long board barn: gable (generic barn) or single slope falling to the back (generic shed).
        buildOutbuilding(B, ground, { x: r.x, z: r.z, w: r.w, d: r.d, angle: r.angle, kind: r.local.roof === 'shed' ? 'shed' : 'barn', seed: r.local.seed || 13, metal: r.local.metal, shade: r.local.shade });
        break;
      case 'banya': case 'shed': {
        const res = buildOutbuilding(B, ground, { x: r.x, z: r.z, w: r.w, d: r.d, angle: r.angle, kind: r.kind, seed: r.local.seed || 11 });
        if (res.chimneyTop && res.smoke) chimneys.push(res.chimneyTop);
        break;
      }
      default: break;
    }
    }
  }
  return { birches, chimneys, bare };
}

// Hay stacks (зарод) on the mown strips behind the street (landCover.js): an elongated
// rounded mound of straw on the concrete-noise material, a little sagging; in winter a snow cap.
let stackGeo = null;
function stackGeometry() {
  if (stackGeo) return stackGeo;
  let g = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g);
  const p = g.attributes.position, random = randomGenerator(311);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), k = .92 + random() * .14;
    // Flatter crown, steeper flanks (a stacked mound rather than a dome).
    p.setXYZ(i, p.getX(i) * k, Math.pow(Math.max(0, y), .8) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.count * 2), 2));
  return (stackGeo = g);
}
export function buildStacks(B, ground, stacks) {
  const geo = stackGeometry(), random = randomGenerator(902);
  for (const s of stacks) {
    const r = { x: s.x, z: s.z, w: s.len, d: s.w, angle: s.angle };
    const { ctx } = placeCtx(B, ground, r, -.15);
    const b = ctx.b('concrete');
    b.setColor(jitter(lin(season.summer ? '#a88f55' : '#8a7a58').map(v => v / .58), random, .08));
    b.geometry(geo, mul(T(0, 0, 0), new THREE.Matrix4().makeScale(s.len / 2, s.h, s.w / 2)));
    if (!season.summer) {
      const sn = ctx.b('snow');
      sn.setColor([1, 1, 1]);
      sn.geometry(geo, mul(T(0, s.h * .55, 0), new THREE.Matrix4().makeScale(s.len / 2 * .8, s.h * .5, s.w / 2 * .75)));
    }
  }
  return stacks.length;
}

// Paved drive slabs (groundMask pavedDrives): a draped grid of pavers 3 cm above the ground,
// uv in metres along (u) and across (v) the drive so the brick bond follows it, and low grey
// kerbstones along both sides of the outer part and across its road end (Street View east/015).
export function buildPavedDrives(B, ground, drives) {
  const I = new THREE.Matrix4();
  for (const dr of drives) {
    const c = Math.cos(dr.angle), s = Math.sin(dr.angle);
    // Local (u along the drive towards the road, v across) -> world xz.
    const W = (u, v) => [dr.x + u * c - v * s, dr.z + u * s + v * c];
    const P = (u, v, lift) => { const [x, z] = W(u, v); return [x, ground(x, z) + lift, z]; };
    const hl = dr.length / 2, hw = dr.width / 2;
    const nu = Math.max(2, Math.ceil(dr.length / .5)), nv = Math.max(2, Math.ceil(dr.width / .5));
    const slab = B.get('paving', dr.x, dr.z).setMatrix(I).setColor([1, 1, 1]);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u0 = -hl + dr.length * i / nu, u1 = -hl + dr.length * (i + 1) / nu;
      const v0 = -hw + dr.width * j / nv, v1 = -hw + dr.width * (j + 1) / nv;
      // Counter-clockwise from above: +u then +v is clockwise in xz (y up), so go u0v1 -> u1v1 -> u1v0 -> u0v0.
      slab.quad([P(u0, v1, .03), P(u1, v1, .03), P(u1, v0, .03), P(u0, v0, .03)], [[u0, v1], [u1, v1], [u1, v0], [u0, v0]]);
    }
    // Flush concrete kerbstones: low edging along the outer sides and a flat kerb beam across the road end.
    const kerb = B.get('concrete', dr.x, dr.z).setColor([.62, .6, .56]);
    const stone = (u, v, rot, width = .12, topLift = .045) => {
      const [x, z] = W(u, v);
      kerb.setMatrix(mul(T(x, ground(x, z) - .06, z), new THREE.Matrix4().makeRotationY(-(dr.angle + rot))));
      const h = .06 + topLift;
      kerb.box(.98, h, width, 0, h / 2, 0);
    };
    const uGate = -hl + dr.inner;
    for (const side of [-1, 1]) for (let u = uGate + .5; u < hl - .05; u += 1) stone(u, side * (hw + .06), 0, .1, .035);
    if (dr.kerbEnd) for (let v = -hw - .12 + .5; v < hw + .12; v += 1) stone(hl + .08, Math.min(v, hw + .12 - .5), Math.PI / 2, .18, .05);
  }
}
