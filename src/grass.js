// Dry winter grass tufts poking through the snow along fences, roadsides and house plinths.
// Instanced per chunk, hidden beyond ~170 m, with a TSL wind sway (no onBeforeCompile).
import * as THREE from 'three/webgpu';
import { vec3, vec4, float, mix, sin, cos, time, positionLocal, positionGeometry, attribute, hash, instanceIndex, color, smoothstep, normalViewGeometry, cameraPosition, modelWorldMatrix, normalize, cross, max } from 'three/tsl';
import { SNOW_COLOR } from './village/materials.js';
import { randomGenerator } from './geo.js';
import { inRect, fencePoint } from './village/plan.js';
import { season } from './season.js';
import { sampleMask } from './village/kit/groundMask.js';
import { polylineTail, cornerFill } from './village/street.js';

const segDist = (x, z, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};

const CHUNK = 120, VISIBLE = 175;

// A tussock: many arched blades, upright in the middle and drooping at the rim, so a clump reads
// as a soft mound of grass instead of a star of spikes. sward: lower and wider, for the summer
// verge mat (reads as continuous grass).
// meadow: the hillside steppe grass of the 2013 photo, a loose clump of many fine, mostly upright
// blades plus a few taller seed stalks (straw-coloured tips via the meadow material).
function tuftGeometry(seed, sward = false, meadow = false) {
  const random = randomGenerator(seed), pos = [], nor = [], idx = [];
  const blades = meadow ? 34 + Math.floor(random() * 8) : sward ? 18 + Math.floor(random() * 5) : 20 + Math.floor(random() * 6);
  for (let b = 0; b < blades; b++) {
    const a = random() * Math.PI * 2, rim = Math.sqrt(random()), stalk = meadow && b < 5;
    const h = stalk ? .55 + random() * .3 : (meadow ? .22 + random() * .3 : sward ? .16 + random() * .16 : .26 + random() * .3) * (1 - rim * .4);
    const w = stalk ? .004 : meadow ? .006 + random() * .004 : sward ? .013 + random() * .008 : .015 + random() * .01;
    const lean = stalk ? .05 + random() * .1 : meadow ? .08 + rim * .45 + random() * .15 : .12 + rim * .75 + random() * .15, dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const r0 = rim * (meadow ? .22 : sward ? .36 : .1), base = pos.length / 3;
    // Sward blades are a few cm on screen: two segments are enough there.
    const levels = sward ? [[0, w], [.5, w * .75], [1, 0]] : [[0, w], [.35, w * .9], [.7, w * .6], [1, 0]];
    for (const [t, ww] of levels) {
      // Arch: the blade climbs, then bends over and droops toward its tip.
      const off = r0 + lean * h * t * (.4 + .6 * t), y = h * t * (1 - lean * .5 * t * t);
      if (ww > 0) {
        pos.push(dx * off + px * ww, y, dz * off + pz * ww, dx * off - px * ww, y, dz * off - pz * ww);
        nor.push(0, 1, 0, 0, 1, 0);
      } else { pos.push(dx * off, y, dz * off); nor.push(0, 1, 0); }
    }
    if (sward) idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
    else idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 5, base + 2, base + 5, base + 4, base + 4, base + 5, base + 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

// Winter dead grass (pure numbers, tested): a loose group of two or three clumps of many thin
// stalks of different height, grey-brown at the foot, straw-pale at the tip; some bent over or
// broken, a few with a loose seed head; each clump's foot sunk in a small drift of snow.
// Per vertex: position, colour (linear), edge (-1 / +1 the two sides of a stalk, 0 drift and
// tips): the shader widens a stalk sideways to the view to at least about a pixel, so stalks far
// off read as a soft tuft instead of shimmering sub-pixel lines.
const FOOT = [.07, .055, .04], STRAW = [.58, .48, .3], HEAD = [.46, .37, .23];
// Seed heads: the culm keeps this half-width (m) at its top, the strokes start on that edge.
// A stroke's base is HEAD_BASE of the culm's top width.
export const HEAD_STALK = .0016, HEAD_STROKES = 4, HEAD_BASE = .75;
export const DRY_SNOW = new THREE.Color(SNOW_COLOR);
export function dryTuftData(seed) {
  const random = randomGenerator(seed), pos = [], col = [], edge = [], idx = [];
  const vert = (p, c, e) => { pos.push(p[0], p[1], p[2]); col.push(c[0], c[1], c[2]); edge.push(e); return pos.length / 3 - 1; };
  const clumps = 2 + (random() < .4 ? 1 : 0);
  for (let k = 0; k < clumps; k++) {
    const ca = random() * Math.PI * 2, cr = k ? .12 + random() * .14 : 0, cx = Math.cos(ca) * cr, cz = Math.sin(ca) * cr;
    const big = k ? .55 + random() * .3 : 1;
    // Drift: a low ring of snow around the foot (no wind: its height is near 0).
    const dr = (.07 + random() * .05) * (big * .5 + .5), dh = .025 + random() * .02, c0 = vert([cx, dh, cz], [DRY_SNOW.r, DRY_SNOW.g, DRY_SNOW.b], 0);
    const ring = [];
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; ring.push(vert([cx + Math.cos(a) * dr * (.8 + random() * .4), -.02, cz + Math.sin(a) * dr * (.8 + random() * .4)], [DRY_SNOW.r, DRY_SNOW.g, DRY_SNOW.b], 0)); }
    for (let i = 0; i < 5; i++) idx.push(c0, ring[(i + 1) % 5], ring[i]);
    const stalks = Math.round((k ? 6 : 11) + random() * 4);
    for (let b = 0; b < stalks; b++) {
      const a = random() * Math.PI * 2, rr = Math.sqrt(random()) * dr * .55, dx = Math.cos(a), dz = Math.sin(a);
      const h = (.14 + random() * .4) * big, w = .003 + random() * .002, lean = .05 + random() * .3;
      // A few broken: the upper part folds down at the kink; a few bent in an arch; some with a head.
      const broken = random() < .14, kink = .55, head = !broken && random() < .2;
      const ox = cx + dx * rr, oz = cz + dz * rr, px = -dz, pz = dx;
      const pts = [];
      for (const t of [0, .55, 1]) {
        let off = lean * h * t * t, y = h * t;
        if (broken && t > .55) { const u = (t - kink) * h; off = lean * h * kink * kink + u * .9; y = h * kink - u * .35; }
        pts.push([ox + dx * off, y, oz + dz * off, t]);
      }
      const base = pos.length / 3, tip = pts[2];
      if (!head) {
        for (const [x, y, z, t] of pts.slice(0, 2)) {
          const c = FOOT.map((v, i) => v + (STRAW[i] - v) * Math.min(1, t * 1.3) ** 1.5);
          const ww = w * (1 - t * .5);
          vert([x + px * ww, y, z + pz * ww], c, 1); vert([x - px * ww, y, z - pz * ww], c, -1);
        }
        vert([tip[0], tip[1], tip[2]], STRAW, 0);
        idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
        continue;
      }
      // A seed stalk: a straight culm (one quad, foot to top) that stays HEAD_STALK wide at the
      // top, and on it a loose panicle: HEAD_STROKES thin strokes fanning out from the top, each
      // a sliver standing on the culm's top and tapering to a point, straw toned, the tips a little darker.
      // Same triangle count as before plus one; the head's one random draw is kept (its other
      // numbers are fractions of it, so no other stalk or tuft moves).
      const r = random(), hl = .04 + r * .04, foot = pts[0];
      const wt = Math.min(w, HEAD_STALK);
      vert([foot[0] + px * w, 0, foot[2] + pz * w], FOOT, 1); vert([foot[0] - px * w, 0, foot[2] - pz * w], FOOT, -1);
      vert([tip[0] + px * wt, tip[1], tip[2] + pz * wt], STRAW, 1); vert([tip[0] - px * wt, tip[1], tip[2] - pz * wt], STRAW, -1);
      idx.push(base, base + 1, base + 3, base, base + 3, base + 2);
      // Axis of the culm at the top (unit), and a sideways frame for the spread.
      let ax = tip[0] - foot[0], ay = tip[1], az = tip[2] - foot[2];
      const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
      for (let s = 0; s < HEAD_STROKES; s++) {
        const f = (r * (7.31 + s * 3.17) + s * .618) % 1;
        // The first stroke goes on along the culm; the others spread 18..40 degrees round it.
        const spread = s ? (18 + f * 22) * Math.PI / 180 : f * .1, az0 = (s / (HEAD_STROKES - 1) + f * .25) * Math.PI * 2;
        const sx = px * Math.cos(az0) + dx * Math.sin(az0), sz = pz * Math.cos(az0) + dz * Math.sin(az0);
        const len = hl * (s ? .6 + f * .35 : 1), cs = Math.cos(spread), sn = Math.sin(spread);
        const ex = ax * cs + sx * sn, ey = ay * cs - .15 * sn, ez = az * cs + sz * sn;
        const el = Math.hypot(ex, ey, ez);
        // Its own base on the culm's top, turned square to its spread (so strokes are not all
        // seen edge-on at once) and narrower than the culm there.
        const bx = s ? -sz : px, bz = s ? sx : pz, bw = wt * HEAD_BASE;
        const sb = pos.length / 3;
        vert([tip[0] + bx * bw, tip[1], tip[2] + bz * bw], STRAW, 1); vert([tip[0] - bx * bw, tip[1], tip[2] - bz * bw], STRAW, -1);
        vert([tip[0] + ex / el * len, tip[1] + ey / el * len, tip[2] + ez / el * len], HEAD, 0);
        idx.push(sb, sb + 1, sb + 2);
      }
    }
  }
  return { pos, col, edge, idx };
}
function dryTuftGeometry(seed) {
  const d = dryTuftData(seed), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(d.pos.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3));
  g.setAttribute('edge', new THREE.Float32BufferAttribute(d.edge, 1));
  g.setIndex(d.idx);
  return g;
}
// Winter tufts: kept where they stand by fences, posts and plinths; free ones on the open verge
// (roadside placement) only about one in five (by a hash of the place, no random draw), and lower.
export function keepFreeTuft(x, z) {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v) < .22;
}

// Summer steppe weeds (vertex-coloured): a tall grass clump with seed heads, and мордовник
// (blue globe thistle): stiff stems with spiny leaves and steel-blue globe heads.
function weedGeometry(seed, thistle) {
  const random = randomGenerator(seed), pos = [], nor = [], col = [], idx = [];
  const blade = (dx, dz, h, w, lean, c0, c1) => {
    const px = -dz, pz = dx, base = pos.length / 3;
    for (const [t, ww] of [[0, w], [.55, w * .7], [1, w * .25]]) {
      const off = lean * h * t * t, y = h * t;
      pos.push(dx * off + px * ww, y, dz * off + pz * ww, dx * off - px * ww, y, dz * off - pz * ww);
      nor.push(0, 1, 0, 0, 1, 0);
      const c = c0.map((v, k) => v + (c1[k] - v) * t); col.push(...c, ...c);
    }
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 5, base + 2, base + 5, base + 4);
  };
  // Leaf: a diamond (base, two shoulders, tip) leaning out and drooping, lit from above.
  const leaf = (x, y, z, a, len, wid, droop, c0, c1) => {
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, base = pos.length / 3;
    const sx = x + dx * len * .45, sz = z + dz * len * .45, sy = y + len * (.12 - droop * .1);
    const tip = [x + dx * len, y - droop * len * .45, z + dz * len];
    pos.push(x, y, z, sx + px * wid, sy, sz + pz * wid, sx - px * wid, sy, sz - pz * wid, ...tip);
    for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
    col.push(...c0, ...c1, ...c1, ...c1.map(v => v * 1.1));
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2);
  };
  if (thistle === 'rank') {
    // Fence-foot rank clump (nettle / wormwood / burdock mass in the street imagery): many
    // stems with broad drooping leaves that overlap into a dark leafy mound, few bare stalks.
    const stems = 7 + Math.floor(random() * 3);
    for (let k = 0; k < stems; k++) {
      const a = random() * Math.PI * 2, h = .4 + random() * .45, r = .05 + random() * .2;
      const bx = Math.cos(a) * r, bz = Math.sin(a) * r, tx = bx * 1.5, tz = bz * 1.5;
      const pairs = 5 + Math.floor(random() * 2);
      for (let l = 0; l < pairs; l++) {
        const t = .06 + .9 * l / pairs, s = 1.15 - t * .6, la = random() * Math.PI * 2;
        const x = bx + (tx - bx) * t, z = bz + (tz - bz) * t, y = h * t;
        const dark = [.045 + random() * .025, .08 + random() * .035, .02], lite = [.1 + random() * .05, .16 + random() * .06, .045];
        for (const da of [0, Math.PI + (random() - .5) * .8]) leaf(x, y, z, la + da, (.22 + random() * .14) * s, (.08 + random() * .05) * s, .35 + random() * .45, dark, lite);
      }
    }
    if (random() < .7) { const a = random() * Math.PI * 2; blade(Math.cos(a), Math.sin(a), .75 + random() * .3, .009, .2, [.12, .16, .06], [.42, .44, .24]); }
  } else if (!thistle) {
    // Rank weeds along fences and verges (the street imagery: dense leafy dark-green clumps,
    // wormwood/nettle height, not bare spikes): leafy stems plus a few seeding grass stalks.
    const stems = 4 + Math.floor(random() * 3);
    for (let k = 0; k < stems; k++) {
      const a = random() * Math.PI * 2, h = .4 + random() * .4, r = .04 + random() * .1;
      const bx = Math.cos(a) * r, bz = Math.sin(a) * r, tx = bx * 1.8, tz = bz * 1.8;
      blade(Math.cos(a), Math.sin(a), h, .007, .05, [.12, .17, .06], [.2, .27, .1]);
      const pairs = 4 + Math.floor(random() * 3);
      for (let l = 0; l < pairs; l++) {
        const t = .12 + .82 * l / pairs, s = 1 - t * .55, la = random() * Math.PI * 2;
        const x = bx + (tx - bx) * t, z = bz + (tz - bz) * t, y = h * t;
        const dark = [.07 + random() * .03, .12 + random() * .04, .035], lite = [.13 + random() * .05, .21 + random() * .06, .07];
        leaf(x, y, z, la, (.17 + random() * .1) * s, (.055 + random() * .03) * s, .3 + random() * .5, dark, lite);
        leaf(x, y, z, la + Math.PI + (random() - .5) * .6, (.17 + random() * .1) * s, (.055 + random() * .03) * s, .3 + random() * .5, dark, lite);
      }
    }
    const stalks = 3 + Math.floor(random() * 3);
    for (let b = 0; b < stalks; b++) {
      const a = random() * Math.PI * 2;
      blade(Math.cos(a), Math.sin(a), .6 + random() * .45, .01, .15 + random() * .25, [.16, .2, .07], random() < .5 ? [.6, .55, .32] : [.38, .44, .2]);
    }
  } else {
    // Мордовник as in the owner's 2013 photo: pale felted stems 0.6-1 m, a few grey-green spiny
    // leaves low down, one deep blue-violet globe head per branch (spiky, so a lumpy ball).
    const stems = 2 + Math.floor(random() * 3);
    for (let k = 0; k < stems; k++) {
      const a = (k + random() * .7) / stems * Math.PI * 2, h = .5 + random() * .5, lean = .1 + random() * .14;
      blade(Math.cos(a), Math.sin(a), h, .007, lean, [.26, .31, .24], [.42, .47, .4]);
      for (let l = 0; l < 3; l++) {
        const t = .08 + l * .12, la = a + l * 2.4 + random() * .5;
        leaf(Math.cos(a) * lean * h * t * t, h * t, Math.sin(a) * lean * h * t * t, la, .2 - l * .04, .045, .4, [.12, .17, .1], [.26, .33, .22]);
      }
      const r = .036 + random() * .012, g = new THREE.IcosahedronGeometry(r, 1), gp = g.attributes.position, base = pos.length / 3;
      const hx = Math.cos(a) * lean * h, hz = Math.sin(a) * lean * h, bump = new Map();
      for (let i = 0; i < gp.count; i++) {
        const x = gp.getX(i), y = gp.getY(i), z = gp.getZ(i), l = Math.hypot(x, y, z), key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
        if (!bump.has(key)) bump.set(key, .94 + random() * .12);
        const s = bump.get(key), lite = s > 1.03;
        pos.push(hx + x * s, h + r * .8 + y * s, hz + z * s); nor.push(x / l, y / l, z / l);
        col.push(...(lite ? [.16, .2, .6] : [.05, .07, .4]));
      }
      for (let i = 0; i < gp.count; i++) idx.push(base + i);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

// Yellow bedstraw clumps of the hillside meadow (the 2013 photo): thin stems with a loose golden
// panicle of tiny flowers on the upper third.
function flowerGeometry(seed) {
  const random = randomGenerator(seed), pos = [], nor = [], col = [], idx = [];
  const stems = 4 + Math.floor(random() * 4);
  for (let k = 0; k < stems; k++) {
    const a = random() * Math.PI * 2, h = .3 + random() * .3, lean = .1 + random() * .2, dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    let base = pos.length / 3;
    for (const [t, w] of [[0, .006], [1, .002]]) {
      const off = lean * h * t; pos.push(dx * off + px * w, h * t, dz * off + pz * w, dx * off - px * w, h * t, dz * off - pz * w);
      nor.push(0, 1, 0, 0, 1, 0); col.push(.2, .3, .1, .2, .3, .1);
    }
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2);
    const florets = 7 + Math.floor(random() * 6);
    for (let f = 0; f < florets; f++) {
      const t = .65 + random() * .35, cx = dx * lean * h * t + (random() - .5) * .07, cz = dz * lean * h * t + (random() - .5) * .07, cy = h * t;
      const fa = random() * Math.PI, ux = Math.cos(fa) * .022, uz = Math.sin(fa) * .022;
      base = pos.length / 3;
      pos.push(cx - ux, cy, cz - uz, cx, cy + .02, cz, cx + ux, cy, cz + uz, cx, cy - .016, cz);
      for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
      const c = random() < .3 ? [.85, .7, .12] : [.7, .52, .05];
      col.push(...c, ...c, ...c, ...c);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

function grassMaterial(weeds = false, sward = false, meadow = false) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 1 });
  const h = positionGeometry.y;
  const variation = hash(instanceIndex).mul(.35).add(.8);
  m.colorNode = weeds ? attribute('color', 'vec3').mul(variation) : meadow ? mix(mix(color('#33481c'), color('#7d9440'), smoothstep(0, .3, h)), color('#b0a468'), smoothstep(.4, .75, h)).mul(variation) : sward ? mix(color('#3b5414'), color('#8da336'), smoothstep(0, .22, h)).mul(variation) : (season.summer ? mix(color('#3d5415'), color('#8fa33a'), smoothstep(0, .3, h)) : mix(color('#4d4130'), color('#cdb67f'), smoothstep(0, .45, h))).mul(variation);
  // DoubleSide would flip the normal of back faces downward and leave half the blades black
  // (the 'dark spikes'); every face keeps the geometry normal (up), lit like the ground.
  m.normalNode = normalViewGeometry;
  const phase = attribute('phase', 'float');
  const gust = sin(time.mul(.55).add(phase.mul(.35))).mul(.5).add(.5);
  const sway = sin(time.mul(1.9).add(phase)).mul(.06).add(gust.mul(.09));
  const bend = h.mul(h).mul(weeds ? 1.2 : 4);
  m.positionNode = positionLocal.add(vec3(sway.mul(bend), float(0), cos(time.mul(1.3).add(phase.mul(1.7))).mul(.03).mul(bend)));
  m.name = 'dry grass (wind)';
  return m;
}

// Winter dead grass: vertex colours (foot, straw tips, seed heads, the drift), the same wind on
// the stalks; each stalk is widened sideways to the view to at least ~0.7 px at its distance.
function dryGrassMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 1 });
  const h = max(positionGeometry.y, 0);
  const variation = hash(instanceIndex).mul(.3).add(.85);
  m.colorNode = attribute('color', 'vec3').mul(mix(variation, float(1), float(1).sub(smoothstep(0, .02, h))));
  m.normalNode = normalViewGeometry;
  const phase = attribute('phase', 'float'), e = attribute('edge', 'float');
  const gust = sin(time.mul(.55).add(phase.mul(.35))).mul(.5).add(.5);
  const sway = sin(time.mul(1.9).add(phase)).mul(.06).add(gust.mul(.09));
  const bend = h.mul(h).mul(4);
  const p = positionLocal.add(vec3(sway.mul(bend), float(0), cos(time.mul(1.3).add(phase.mul(1.7))).mul(.03).mul(bend)));
  const world = modelWorldMatrix.mul(vec4(p, 1)).xyz, toCam = cameraPosition.sub(world);
  const side = normalize(cross(toCam, vec3(0, 1, 0)).add(vec3(1e-4, 0, 0)));
  const widen = max(toCam.length().mul(.00055).sub(.0012), 0).mul(e);
  m.positionNode = p.add(side.mul(widen));
  m.name = 'dead grass (wind)';
  return m;
}

export function createGrass({ plots, buildings, ground, lines = [], nearPath, meadow = [], groundMask = null }) {
  const random = randomGenerator(4401), items = [];
  // Trodden ground of the yard mask (dirt apron, drive, wicket path): no verge sward there.
  const trodden = (x, z) => { if (!groundMask) return false; const m = sampleMask(groundMask, x, z); return Math.max(m[0], m[1], m[3]) > .45; };
  // Buildings bucketed on a 14 m grid: a rect within 14 m on both axes sits in the 3x3 cells
  // around the point, so this is the same test as scanning every building, without the scan.
  const bgrid = new Map(), bkey = (i, j) => i * 65536 + j;
  for (const r of buildings) {
    const k = bkey(Math.floor(r.x / 14), Math.floor(r.z / 14));
    if (!bgrid.has(k)) bgrid.set(k, []); bgrid.get(k).push(r);
  }
  const blocked = (x, z) => {
    const i0 = Math.floor(x / 14), j0 = Math.floor(z / 14);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++)
      for (const r of bgrid.get(bkey(i, j)) || []) if (Math.abs(r.x - x) < 14 && Math.abs(r.z - z) < 14 && inRect(x, z, r, .15)) return true;
    return false;
  };
  const push = (x, z, s = 1, sward = false, free = false) => {
    const it = { x, z, y: ground(x, z), s: s * (.7 + random() * .6), a: random() * 6.28, sward };
    // Winter: free tufts on the open verge are rare and low (the draws above happen either way).
    if (free && !season.summer) { if (!keepFreeTuft(x, z)) return; it.s *= .6; }
    items.push(it);
  };
  // Summer: tall steppe grass and мордовник along fences, verges and field edges.
  const weeds = [];
  // Weeds stay off trodden yard ground and drives (one stood in the middle of the paved drive of
  // 45); the random draws happen either way so the rest of the layout does not reshuffle.
  const pushWeed = (x, z, thistleChance = .25) => {
    if (!season.summer || blocked(x, z)) return;
    const w = { x, z, y: ground(x, z), s: .8 + random() * .5, a: random() * 6.28, thistle: random() < thistleChance };
    if (!trodden(x, z) && !(nearPath && nearPath(x, z, -2.6))) weeds.push(w);
  };
  // Along fences, both sides, skipping gates.
  for (const plot of plots) for (const f of plot.fences) {
    const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1, nx = -dz / len, nz = dx / len;
    for (let d = f.t0; d < f.t1; d += .55 + random() * .6) {
      if (f.gates.some(g => Math.abs(g.t - d) < g.width / 2 + .3)) continue;
      if (random() < .35) continue;
      const [x, z] = fencePoint(f, d), side = random() < .5 ? -1 : 1, off = .12 + random() * .45;
      const px = x + nx * off * side, pz = z + nz * off * side;
      if (!blocked(px, pz)) push(px, pz);
      if (random() < .45) pushWeed(px + nx * .25 * side, pz + nz * .25 * side, .3);
    }
  }
  // Roadsides: on and just beyond the snow berms.
  for (const line of lines) {
    if (line.kind !== 'road') continue;
    for (let i = 1; i < line.points.length; i++) {
      const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let d = 0; d < len; d += .9 + random() * 1.2) {
        if (random() < .4) continue;
        const side = random() < .5 ? -1 : 1, off = line.width / 2 + .9 + random() * 2.6;
        const x = ax + (bx - ax) * d / len + nx * off * side, z = az + (bz - az) * d / len + nz * off * side;
        if (!blocked(x, z) && !trodden(x, z)) push(x, z, 1.1, false, true);
        if (random() < .5) pushWeed(x + nx * side * (1 + random() * 3), z + nz * side * (1 + random() * 3), .2);
      }
    }
  }
  // Summer main street: a continuous band of tall grass and weeds along the road side of the
  // street fences, and a dense sward of tufts over the verge (the street imagery shows grass
  // from the track to the boards, rank along the fences). Gates and drives stay clear.
  if (season.summer) {
    const gates = [];
    for (const plot of plots) for (const f of plot.fences) for (const g of f.gates) {
      const [x, z] = fencePoint(f, g.t); gates.push([x, z, g.width / 2 + 1.2]);
    }
    const atGate = (x, z) => gates.some(([gx, gz, r]) => Math.abs(gx - x) < r + 4 && Math.abs(gz - z) < r + 4 && Math.hypot(gx - x, gz - z) < r + 2.5);
    for (const plot of plots) {
      if (!plot.passport && !plot.filler) continue;
      const a = plot.frame ? -plot.frame.angle : 0, sx = Math.sin(a), sz = Math.cos(a);
      for (const f of plot.fences) {
        if (f.role === 'side' || f.role === 'back' || f.role === 'return') continue;
        const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
        // +1 = the normal side that faces the street (house frame +z), so the rank band below
        // grows on the road side of the boards.
        const roadSide = plot.frame && (-dz * sx + dx * sz) < 0 ? -1 : 1;
        for (let d = f.t0; d < f.t1; d += .5 + random() * .4) {
          if (f.gates.some(g => Math.abs(g.t - d) < g.width / 2 + .4)) continue;
          const [x, z] = fencePoint(f, d);
          for (const side of [-1, 1]) {
            const off = .15 + random() * .7, px = x - dz / len * off * side, pz = z + dx / len * off * side;
            if (random() < .3) pushWeed(px, pz, .06); else if (!blocked(px, pz)) push(px, pz, 1.05 + random() * .4);
          }
        }
        // Rank weed band at the fence foot on the street side (Street View west/031, west/027,
        // east/005: dense dark-green nettle/wormwood clumps knee to hip high against the boards,
        // thinning out into the verge within ~1.5 m, in patches with gaps; not a mown edge).
        // Density: passport fence.footWeeds where a ref was checked, else full along old plank
        // fences and a third along kept picket/profiled/concrete fronts (east/015, east/019).
        if (!plot.frame) continue;
        const phase = random() * 50, density = plot.passport?.fence?.footWeeds ?? (f.type === 'plank' ? 1 : .35);
        for (let d = f.t0; d < f.t1; d += .18 + random() * .16) {
          if (f.gates.some(g => Math.abs(g.t - d) < g.width / 2 + .5)) continue;
          const patch = .55 + .3 * Math.sin(d * .55 + phase) + .2 * Math.sin(d * 1.7 + phase * 1.3);
          if (random() > patch * density) continue;
          const [x, z] = fencePoint(f, d), off = .08 + random() ** 1.7 * 1.4;
          const px = x - dz / len * off * roadSide, pz = z + dx / len * off * roadSide;
          if (nearPath && nearPath(px, pz, .3)) continue;
          if (random() < .78) { const n = weeds.length; pushWeed(px, pz, 0); if (weeds.length > n) { weeds[n].rank = true; weeds[n].s *= .95 + (1 - off / 1.5) * .45; } }
          else if (!blocked(px, pz) && !trodden(px, pz)) push(px, pz, 1.4 + random() * .5);
        }
      }
    }
    for (const line of lines) {
      if (line.kind !== 'road' || line.name !== 'улица Толстихина') continue;
      for (let i = 1; i < line.points.length; i++) {
        const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az) || 1;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        for (let d = 0; d < len; d += .1 + random() * .08) {
          const side = random() < .5 ? -1 : 1, off = line.width / 2 + .3 + random() ** 1.2 * 4.5;
          const x = ax + (bx - ax) * d / len + nx * off * side, z = az + (bz - az) * d / len + nz * off * side;
          if (atGate(x, z) || blocked(x, z) || trodden(x, z)) continue;
          if (random() < .03) pushWeed(x, z, .06); else push(x, z, .65 + random() * .4, true);
        }
      }
    }
  }
  // Tall grass and мордовник patches in the field behind the main-street plots.
  for (const plot of plots) {
    if (!season.summer || !plot.passport || !plot.frame || plot.zBack === undefined) continue;
    for (let lx = plot.s0; lx < plot.s1; lx += 3 + random() * 5) {
      if (random() > .5) continue;
      const lz = plot.zBack - 1 - random() * 22, [cx, cz] = plot.frame.world(lx, lz);
      for (let k = 0; k < 4 + random() * 8; k++) pushWeed(cx + (random() - .5) * 3.5, cz + (random() - .5) * 3.5, .18);
    }
  }
  // Around plinths and outbuilding corners.
  for (const r of buildings) {
    const c = Math.cos(r.angle), s = Math.sin(r.angle), n = Math.ceil((r.w + r.d) / 2.2);
    for (let k = 0; k < n; k++) {
      if (random() < .45) continue;
      const t = random() * 2 - 1, edge = Math.floor(random() * 4), m = .25 + random() * .5;
      const u = edge < 2 ? t * r.w / 2 : (edge === 2 ? 1 : -1) * (r.w / 2 + m);
      const v = edge < 2 ? (edge === 0 ? 1 : -1) * (r.d / 2 + m) : t * r.d / 2;
      const x = r.x + u * c - v * s, z = r.z + u * s + v * c;
      if (!blocked(x, z) && !(nearPath && nearPath(x, z, -2.6))) push(x, z, .9);
    }
  }
  // Hillside meadow from the forest pass (already clear of paths, woods and buildings).
  for (const m of meadow) {
    const it = { x: m.x, z: m.z, y: m.y, s: m.s, a: random() * 6.28 };
    if (m.kind === 'tuft') { it.meadow = true; items.push(it); }
    else if (m.kind === 'flower') { it.weed = it.flower = true; weeds.push(it); }
    else { it.thistle = true; weeds.push(it); }
  }
  // Nothing grows on the flared asphalt mouth of a joining road (paths.js); dropped after all the
  // random draws so the rest of the layout stays where it was.
  const mouths = lines.filter(l => l.asphaltEndM > 0).map(l => ({ pts: polylineTail(l.points, l.asphaltEndM), r: Math.max(l.width, l.asphaltWidthM) / 2 + .3 }));
  // ... nor on the asphalt of the rounded corner beside it (up to the curb).
  for (const l of lines) if (l.asphaltEndM > 0 && l.asphaltCorner) { const fill = cornerFill(l.asphaltCorner); mouths.push({ pts: fill.pts, r: fill.width / 2 + .1 }); }
  const onMouth = it => mouths.some(({ pts, r }) => pts.some((p, i) => i > 0 && segDist(it.x, it.z, pts[i - 1], p) < r));
  const chunks = new Map();
  for (const it of weeds) it.weed = true;
  for (const it of [...items, ...weeds]) {
    if (mouths.length && onMouth(it)) continue;
    const key = `${Math.floor(it.x / CHUNK)},${Math.floor(it.z / CHUNK)}`;
    let l = chunks.get(key); if (!l) chunks.set(key, l = []); l.push(it);
  }
  const material = season.summer ? grassMaterial() : dryGrassMaterial(), variants = [11, 23, 37].map(v => season.summer ? tuftGeometry(v) : dryTuftGeometry(v));
  const swardMat = grassMaterial(false, true), swardVariants = [13, 29].map(v => tuftGeometry(v, true));
  const meadowMat = grassMaterial(false, false, true), meadowVariants = [17, 41].map(v => tuftGeometry(v, false, true));
  const weedMat = grassMaterial(true), tall = [weedGeometry(51, false)], thistles = [weedGeometry(71, true), weedGeometry(83, true)], flowers = [flowerGeometry(97)], ranks = [weedGeometry(61, 'rank'), weedGeometry(67, 'rank')];
  const group = new THREE.Group(), dummy = new THREE.Object3D();
  for (const [key, list] of chunks) {
    const [cx, cz] = key.split(',').map(Number), centre = new THREE.Vector3((cx + .5) * CHUNK, 0, (cz + .5) * CHUNK);
    const holder = new THREE.Group();
    const tufts = list.filter(it => !it.weed && !it.sward && !it.meadow), meadowList = list.filter(it => it.meadow), swardList = list.filter(it => it.sward), tallList = list.filter(it => it.weed && !it.thistle && !it.flower && !it.rank), rankList = list.filter(it => it.rank), thistleList = list.filter(it => it.thistle), flowerList = list.filter(it => it.flower);
    const sets = [[variants, tufts, material], [swardVariants, swardList, swardMat], [meadowVariants, meadowList, meadowMat], [tall, tallList, weedMat], [thistles, thistleList, weedMat], [flowers, flowerList, weedMat], [ranks, rankList, weedMat]];
    for (const [vars, items2, mat] of sets) vars.forEach((geo, vi) => {
      const sub = items2.filter((_, i) => i % vars.length === vi);
      if (!sub.length) return;
      const g = geo.clone(), phase = new Float32Array(sub.length);
      const mesh = new THREE.InstancedMesh(g, mat, sub.length);
      sub.forEach((it, i) => {
        dummy.position.set(it.x - centre.x, it.y - .04, it.z - centre.z); dummy.rotation.set(0, it.a, 0); dummy.scale.setScalar(it.s); dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix); phase[i] = it.x * .21 + it.z * .13 + (i % 7) * .4;
      });
      g.setAttribute('phase', new THREE.InstancedBufferAttribute(phase, 1));
      mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); mesh.receiveShadow = true;
      holder.add(mesh);
    });
    const lod = new THREE.LOD(); lod.position.copy(centre);
    lod.addLevel(holder, 0); lod.addLevel(new THREE.Object3D(), VISIBLE);
    group.add(lod);
  }
  group.name = `${items.length} grass tufts, ${weeds.length} tall weeds / мордовник`;
  return group;
}
