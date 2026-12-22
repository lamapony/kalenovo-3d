import * as THREE from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  texture, uv, vec2, vec3, float, mix, smoothstep, positionGeometry, positionWorld, normalWorld, mx_noise_float,
  attribute, color, hash, instanceIndex, normalMap, normalView, normalViewGeometry, abs, step, max, cameraViewMatrix, vec4,
  fwidth, clamp, vertexColor,
} from 'three/tsl';
import { addSnowFill } from './village/snowFill.js';
import { polygons, toLocal, segmentDistanceSq, randomGenerator } from './geo.js';
import { inBuilding } from './buildings.js';
import { inRect, wayLines } from './village/plan.js';
import { textureSet } from './textures.js';
import { snowCap, SNOW_COLOR } from './village/materials.js';
import { createGrass } from './grass.js';
import { season } from './season.js';
import { REF_WOODS, REF_WOOD_BIRCH } from './refWoods.js';
import { fillCanopy } from './canopy.js';
import { PHOTO_2013, createMounds } from './mounds.js';

// Where the owner's 2013 meadow photo was taken, and the pit mounds seen in it (src/mounds.js).
const pit = createMounds();
// The photo looks over ~35 m of open мордовник slope before the first pines: keep that open.
const photoForeground = (x, z) => {
  const dx = x - PHOTO_2013.x, dz = z - PHOTO_2013.z, d = Math.hypot(dx, dz), yaw = PHOTO_2013.yawDeg * Math.PI / 180;
  return d < 38 && (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) > -d * .5;
};
const CHUNK = 200, NEAR_DISTANCE = 240, GROVE_NEAR = 260;
// Far impostors are batched per SUPER x SUPER chunks (800 m): a super-chunk LOD shows its
// per-chunk LODs up close and one impostor draw per tree kind once every chunk in it is
// past its near distance (chunk centres sit at most 1.5 * sqrt(2) * CHUNK from the
// super centre). Same impostors, a few hundred fewer draws on wide views.
const SUPER = 4, SUPER_REACH = 1.5 * Math.SQRT2 * CHUNK;

// ------------------------------------------------------------ geometry ----

// Welds vertices, displaces them randomly and recomputes smooth normals (lumpy clumps).
function jitterGeometry(g, random, amount) {
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  const w = mergeVertices(g), p = w.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + (random() - .5) * amount, p.getY(i) + (random() - .5) * amount, p.getZ(i) + (random() - .5) * amount);
  w.computeVertexNormals();
  return w;
}
function withColor(g, rgb) {
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set(rgb, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function stripTo(g, keep) {
  for (const name of Object.keys(g.attributes)) if (!keep.includes(name)) g.deleteAttribute(name);
  return g.index ? g.toNonIndexed() : g;
}
// Branch cylinder from point a to point b.
function limb(a, b, r0, r1, segments = 5) {
  const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, segments, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

// Cluster of needle cards around a branch end at c, branch heading a (radians): n quads of
// ~size m, rotated about the branch axis (mostly flat), with uv for the needle texture and
// normals bent away from the cluster centre. top: the leader, cards stand more upright.
function needleCluster(random, c, a, size, n, top = false, lift = 0, tuft = false) {
  const pos = [], nor = [], uvs = [], idx = [];
  const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
  const centre = new THREE.Vector3(...c), q = new THREE.Quaternion(), v = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    // tuft: cards rolled all round the twig and fanned wider, so a cluster reads as a round
    // brush of needles (young Scots pine shoots), not a flat plate.
    const roll = top ? (i / n) * Math.PI + random() * .3 : tuft ? (i / n) * Math.PI + random() * .5 : (random() - .5) * 1.4 + (i % 3 === 2 ? Math.PI / 2 : 0);
    const yaw = (random() - .5) * (tuft ? 2 : 1.3), droop = -.12 - random() * (tuft ? .5 : .25) + lift;
    const len = size * (.8 + random() * .45), wid = size * (.55 + random() * .3);
    const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).applyAxisAngle(side, droop);
    const o = centre.clone().addScaledVector(d, (random() - .4) * size * .5).add(new THREE.Vector3(0, (random() - .5) * size * .25, 0));
    q.setFromAxisAngle(d, roll);
    const w = side.clone().applyQuaternion(q);
    const base = pos.length / 3;
    for (const [u, vv] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      v.copy(o).addScaledVector(d, (u - .35) * len).addScaledVector(w, (vv - .5) * wid);
      if (top) v.y += (u - .3) * len * .6;
      nrm.subVectors(v, centre).multiplyScalar(1 / size).add(new THREE.Vector3(0, .9, 0)).normalize();
      pos.push(v.x, v.y, v.z); nor.push(nrm.x, nrm.y, nrm.z); uvs.push(u, vv);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g.toNonIndexed();
}

// Needle tuft texture (drawn once on a canvas): a twig along u with paired needle strokes
// fanning forward, denser and longer in the middle, side shoots; alpha = needles.
let needleTex = null;
function needleTexture() {
  if (needleTex) return needleTex;
  const S = 256, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), random = randomGenerator(911);
  g.clearRect(0, 0, S, S);
  g.lineCap = 'round';
  const twig = (x0, y0, x1, y1, reach, count) => {
    g.strokeStyle = '#5a3f2a'; g.lineWidth = 3; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    for (let i = 0; i < count; i++) {
      const t = random(), px = x0 + dx * t, py = y0 + dy * t, env = Math.sin(Math.PI * Math.min(1, t * 1.15));
      for (const s of [-1, 1]) {
        const ang = s * (.5 + random() * .7), r = reach * (.45 + .55 * env) * (.7 + random() * .5);
        const ca = Math.cos(ang), sa = Math.sin(ang), ex = px + (ux * ca - uy * sa) * r, ey = py + (uy * ca + ux * sa) * r;
        const l = 70 + random() * 70;
        g.strokeStyle = `rgb(${l * .55 | 0},${l | 0},${l * .45 | 0})`; g.lineWidth = 1.6 + random() * 1.2;
        g.beginPath(); g.moveTo(px, py); g.lineTo(ex, ey); g.stroke();
      }
    }
  };
  twig(10, S / 2, S - 20, S / 2 + 6, 70, 260);
  for (const [t, s] of [[.35, -1], [.5, 1], [.65, -1], [.75, 1]]) {
    const x = 10 + (S - 30) * t, y = S / 2 + 6 * t;
    twig(x, y, x + 60, y + s * 70, 34, 70);
  }
  needleTex = new THREE.CanvasTexture(cv);
  needleTex.colorSpace = THREE.SRGBColorSpace;
  needleTex.anisotropy = 4;
  return needleTex;
}

// Young pine brush texture (drawn once): overlapping bursts of short needles radiating from
// shoot tips along a short twig, so a card reads as a fuzzy round tuft (the owner's 2013
// photo: young pines are soft olive-green brushes, not flat fern-like fronds).
let youngNeedleTex = null;
function youngNeedleTexture() {
  if (youngNeedleTex) return youngNeedleTex;
  const S = 256, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), random = randomGenerator(1733);
  g.clearRect(0, 0, S, S);
  g.lineCap = 'round';
  g.strokeStyle = '#4e3d2c'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(8, S / 2); g.lineTo(S * .62, S / 2 - 4); g.stroke();
  const bursts = [[.3, .5, 44], [.48, .42, 50], [.5, .6, 48], [.66, .5, 58], [.4, .52, 40], [.6, .36, 40], [.6, .66, 40]];
  for (const [bu, bv, R] of bursts) {
    const cx = bu * S, cy = bv * S;
    for (let i = 0; i < 150; i++) {
      // Needles fan forward (+u) more than back; random length gives a ragged edge.
      const a = (random() - .5) * Math.PI * 2 * (random() < .7 ? .55 : 1);
      const r = R * (.45 + random() * .6) * (Math.cos(a) > 0 ? 1 : .7);
      const l = 75 + random() * 85, yel = random() < .2 ? 1.12 : 1;
      g.strokeStyle = `rgb(${l * .8 * yel | 0},${l | 0},${l * .58 | 0})`; g.lineWidth = 1.4 + random() * 1.3;
      const sx = cx + (random() - .5) * 6, sy = cy + (random() - .5) * 6;
      g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r); g.stroke();
    }
  }
  youngNeedleTex = new THREE.CanvasTexture(cv);
  youngNeedleTex.colorSpace = THREE.SRGBColorSpace;
  youngNeedleTex.anisotropy = 4;
  return youngNeedleTex;
}

// Birch leaf texture (drawn once): thin twigs hanging down from the top edge (v = 1), curving
// a little, with small alternate ovate leaves in mixed greens; alpha = twigs + leaves. Cards
// with it hang from the branches, so the crown reads as drooping lacy curtains, not a ball.
let birchLeafTex = null;
function birchLeafTexture() {
  if (birchLeafTex) return birchLeafTex;
  const S = 256, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), random = randomGenerator(4242);
  g.clearRect(0, 0, S, S);
  g.lineCap = 'round';
  const leaf = (x, y, ang, len) => {
    const l = .75 + random() * .5, yellow = random() < .15 ? 1.25 : 1;
    g.fillStyle = `rgb(${60 * l * yellow | 0},${92 * l | 0},${38 * l | 0})`;
    g.save(); g.translate(x, y); g.rotate(ang);
    g.beginPath(); g.ellipse(0, len * .5, len * .32, len * .5, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  };
  for (let k = 0; k < 9; k++) {
    // Ragged edges: twigs start at different depths and hang to very different lengths.
    let x = 14 + k * 28 + (random() - .5) * 16, y = random() * 40, a = (random() - .5) * .5;
    const L = (S - y) * (.3 + random() * .7);
    g.strokeStyle = '#3b2f28'; g.lineWidth = 1.4;
    for (let d = 0; d < L; d += 6) {
      const nx = x + Math.sin(a) * 6, ny = y + Math.cos(a) * 6;
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      x = nx; y = ny; a += (random() - .5) * .18 - a * .05;
      if (d > 8) for (const s of [-1, 1]) if (random() < .7) leaf(x, y, s * (.5 + random() * .6) + a, (12 + random() * 8) * (1 - .45 * d / L));
      // Short side shoots with a leaf cluster.
      if (d > 20 && random() < .12) for (let j = 0; j < 3; j++) leaf(x + (random() - .5) * 10, y + random() * 8, (random() - .5) * 2.4, 10 + random() * 6);
    }
  }
  birchLeafTex = new THREE.CanvasTexture(cv);
  birchLeafTex.colorSpace = THREE.SRGBColorSpace;
  birchLeafTex.anisotropy = 4;
  return birchLeafTex;
}

// Bare twig texture (drawn once, winter garden trees, village/kit/bareTree.js): data, not colour.
// R = shade of the wood, G = snow, A = coverage. u < 1/16: solid wood (the branch tubes sample
// it at a fixed uv, so they never fade); u 1/8..1: a spray of fine twigs, a stem from the bottom
// centre (v = 0, where the card sits on its branch) up to the top with forking side shoots, a
// crumb of snow on the upper side of the flatter ones.
let twigTex = null;
function twigTexture() {
  if (twigTex) return twigTex;
  const S = 256, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), random = randomGenerator(5353);
  g.clearRect(0, 0, S, S);
  g.fillStyle = 'rgb(255,0,0)'; g.fillRect(0, 0, 16, S);
  g.lineCap = 'round';
  const snow = [];
  const twig = (x, y, a, l, w, depth) => {
    let px = x, py = y, aa = a;
    const steps = 4;
    for (let i = 0; i < steps; i++) {
      aa += (random() - .5) * .35;
      const nx = px + Math.cos(aa) * l / steps, ny = py + Math.sin(aa) * l / steps;
      const shade = 150 + random() * 105 | 0;
      g.strokeStyle = `rgb(${shade},0,0)`; g.lineWidth = Math.max(1.5, w * (1 - i * .12));
      g.beginPath(); g.moveTo(px, py); g.lineTo(nx, ny); g.stroke();
      if (Math.abs(Math.cos(aa)) > .55 && random() < .25) snow.push([(px + nx) / 2, (py + ny) / 2 - w * .7, w]);
      // Short spurs along the way.
      if (depth < 3 && random() < .3) {
        const sa = aa + (random() < .5 ? -1 : 1) * (.6 + random() * .5);
        g.lineWidth = Math.max(1, w * .5); g.beginPath(); g.moveTo(nx, ny); g.lineTo(nx + Math.cos(sa) * l * .18, ny + Math.sin(sa) * l * .18); g.stroke();
      }
      px = nx; py = ny;
    }
    if (depth >= 4 || l < 12) return;
    const n = random() < .35 ? 3 : 2;
    for (let k = 0; k < n; k++) twig(px, py, aa + (k - (n - 1) / 2) * (.45 + random() * .3), l * (.62 + random() * .12), w * .72, depth + 1);
  };
  // A spray: one stem from the bottom centre (v = 0, on the branch) to the top, side shoots
  // alternating up it at narrow angles, each forking once or twice. Cards are about half as wide
  // as long, so the drawing is twice as wide as it reads (angles look steeper on the card).
  const stem = (x0, y0, a, l, w) => {
    let px = x0, py = y0, aa = a;
    const steps = 9;
    for (let i = 0; i < steps; i++) {
      aa += (random() - .5) * .12;
      const nx = px + Math.cos(aa) * l / steps, ny = py + Math.sin(aa) * l / steps;
      const shade = 150 + random() * 105 | 0;
      g.strokeStyle = `rgb(${shade},0,0)`; g.lineWidth = Math.max(1, w * (1 - i / steps * .6));
      g.beginPath(); g.moveTo(px, py); g.lineTo(nx, ny); g.stroke();
      // Side shoots alternate left and right from the second step on, shorter towards the top.
      if (i >= 1 && i < steps - 1) {
        const side = i % 2 ? -1 : 1;
        twig(nx, ny, aa + side * (.75 + random() * .35), l * (.27 - i * .018) * (.8 + random() * .4), w * .75, 2);
      }
      px = nx; py = ny;
    }
    twig(px, py, aa, l * .16, w * .5, 3);
  };
  stem(144 + (random() - .5) * 8, S - 2, -Math.PI / 2 + (random() - .5) * .1, 236, 3);
  for (const [x, y, w] of snow) { g.fillStyle = 'rgb(255,255,0)'; g.fillRect(x - w * .6, y - .5, w * 1.2, Math.max(1, w * .6)); }
  twigTex = new THREE.CanvasTexture(cv);
  twigTex.colorSpace = THREE.NoColorSpace;
  twigTex.anisotropy = 4;
  return twigTex;
}

// One hanging leaf card: top edge centred at point t (on a branch), width w, drop h, facing
// yaw a (radians), tilted outward by tilt. Normals bend away from the trunk axis (and up), so
// the crown lights as a volume and both card faces match.
function hangingCard(pos, nor, uvs, t, a, w, h, tilt, axis) {
  const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
  const down = new THREE.Vector3(0, -1, 0).addScaledVector(out, tilt).normalize();
  const quad = [[0, 1], [1, 1], [1, 0], [0, 0]].map(([u, v]) => {
    const p = t.clone().addScaledVector(side, (u - .5) * w).addScaledVector(down, (1 - v) * h);
    const n = new THREE.Vector3(p.x - axis(p.y).x, 0, p.z - axis(p.y).z).normalize().multiplyScalar(.7).add(new THREE.Vector3(0, 1, 0)).normalize();
    return { p, n, u, v };
  });
  for (const i of [0, 1, 2, 0, 2, 3]) { const q = quad[i]; pos.push(q.p.x, q.p.y, q.p.z); nor.push(q.n.x, q.n.y, q.n.z); uvs.push(q.u, q.v); }
}

// A leaf card centred on t, facing out along yaw a (tilted up by tilt), rolled by phi about its
// own normal; normals point out from the crown and up, like hangingCard.
function rolledCard(pos, nor, uvs, t, a, w, h, tilt, phi) {
  const out = new THREE.Vector3(Math.cos(a), tilt, Math.sin(a)).normalize();
  const s0 = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), u0 = new THREE.Vector3().crossVectors(out, s0).normalize();
  const side = s0.clone().multiplyScalar(Math.cos(phi)).addScaledVector(u0, Math.sin(phi));
  const up = u0.clone().multiplyScalar(Math.cos(phi)).addScaledVector(s0, -Math.sin(phi));
  const n = new THREE.Vector3(out.x, 0, out.z).normalize().multiplyScalar(.7).add(new THREE.Vector3(0, 1, 0)).normalize();
  const quad = [[0, 1], [1, 1], [1, 0], [0, 0]].map(([u, v]) => ({ p: t.clone().addScaledVector(side, (u - .5) * w).addScaledVector(up, (v - .5) * h), u, v }));
  for (const i of [0, 1, 2, 0, 2, 3]) { const q = quad[i]; pos.push(q.p.x, q.p.y, q.p.z); nor.push(n.x, n.y, n.z); uvs.push(q.u, q.v); }
}

// Scots pine: tall bare trunk, crown of needle-card clusters in the top third. Young pines
// (the owner's 2013 photo of the hillocks south of the village): 5-8 m, bushy, branched almost
// to the ground, a broad cone of tufts.
function pineVariant(seed, young = false) {
  if (young) return youngPineVariant(seed);
  const random = randomGenerator(seed);
  const H = young ? 5.5 + random() * 2.5 : 13 + random() * 3;
  const TH = young ? H - .8 : H;
  const trunk = young ? new THREE.CylinderGeometry(.04, .17, TH, 6, 4) : new THREE.CylinderGeometry(.11, .3, H, 8, 6);
  trunk.translate(0, TH / 2, 0);
  const tp = trunk.attributes.position;
  const bend = (random() - .5) * .5;
  for (let i = 0; i < tp.count; i++) { const y = tp.getY(i) / H; tp.setX(i, tp.getX(i) + Math.sin(y * 2.4) * bend); }
  trunk.computeVertexNormals();
  const limbs = [], clumps = [];
  const crownBase = H * (young ? .08 + random() * .08 : .52 + random() * .1);
  const axis = y => Math.sin(y / H * 2.4) * bend;
  // Branch whorls (Scots pine): every ~0.8 m a whorl of 3-5 branches; each branch ends in a
  // cluster of alpha-tested needle cards (tufts on a twig, see needleTexture) fanned around the
  // branch, mostly near-horizontal so the crown reads as layered tufts from the side and as a
  // star of tufts from above. Card normals are bent outward from the cluster centre (soft,
  // volumetric lighting instead of flat cards).
  const whorls = young ? 9 + Math.floor(random() * 2) : 6 + Math.floor(random() * 3);
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1), y = crownBase + t * (H - crownBase - .6) + (random() - .5) * .3;
    const nb = t > .8 ? 3 : (young ? 4 : 3) + Math.floor(random() * 3), spin = random() * Math.PI * 2;
    for (let k = 0; k < nb; k++) {
      if (random() < (young ? .06 : .15) && t < .8) continue;
      const a = spin + k / nb * Math.PI * 2 + (random() - .5) * .6;
      const reach = young ? (1 - t * .8) * (.75 + random() * .6) : (1 - t * .65) * (1.1 + random() * 1.3);
      const ca = Math.cos(a), sa = Math.sin(a);
      // Young branches turn up toward their tips; old ones droop.
      const cx = axis(y) + ca * (reach * .6 + .2), cy = y + reach * (young ? .22 : -.12), cz = sa * (reach * .6 + .2);
      const size = (.95 + reach * .45 + (1 - t) * .3) * (young ? .8 : 1);
      clumps.push(needleCluster(random, [cx, cy, cz], a, size, 8 + Math.floor(random() * 3), false, young ? .55 : 0));
      // A second, smaller tuft cluster halfway along long branches fills the tier (always on
      // young pines: their crowns are dense, no see-through gaps between the whorls).
      if (reach > 1.1 || young) clumps.push(needleCluster(random, [axis(y) + ca * reach * .3, y + reach * (young ? .12 : -.05), sa * reach * .3], a + (random() - .5) * .8, size * .75, young ? 6 : 5, false, young ? .45 : 0));
      if (reach > .6) limbs.push(stripTo(limb(new THREE.Vector3(axis(y), y - .25, 0), new THREE.Vector3(axis(y) + ca * reach * .8, y - reach * .1, sa * reach * .8), .06, .025, 4), ['position', 'normal', 'uv']));
    }
  }
  clumps.push(needleCluster(random, [axis(H), H - (young ? .55 : .45), 0], random() * 6.28, young ? .75 : 1.1, 7, true));
  const bark = mergeGeometries([stripTo(trunk, ['position', 'normal', 'uv']), ...limbs]);
  const crown = mergeGeometries(clumps);
  // Far version: trunk + two cones, vertex-coloured, one draw.
  const ft = new THREE.CylinderGeometry(.12, .28, H * .7, 5); ft.translate(0, H * .35, 0);
  const c1 = new THREE.ConeGeometry(2.3, (H - crownBase) * .9, 7); c1.translate(0, crownBase + (H - crownBase) * .4, 0);
  const c2 = new THREE.ConeGeometry(1.4, (H - crownBase) * .6, 7); c2.translate(0, crownBase + (H - crownBase) * .85, 0);
  const far = mergeGeometries([
    withColor(stripTo(ft, ['position', 'normal']), [.42, .3, .22]),
    withColor(stripTo(c1, ['position', 'normal']), [.14, .22, .12]),
    withColor(stripTo(c2, ['position', 'normal']), [.16, .25, .13]),
  ]);
  return { bark, crown, far, H };
}

// Young Scots pine (the owner's 2013 photo of the hillocks south of the village): 5-8 m, a
// narrow ragged cone (width ~0.35 of the height) of small upturned needle brushes from near
// the ground to a thin leader; no shelves, the thin grey trunk only shows at the foot.
function youngPineVariant(seed) {
  const random = randomGenerator(seed);
  const H = 5.5 + random() * 2.5;
  const trunk = new THREE.CylinderGeometry(.035, .13, H - .5, 6, 4);
  trunk.translate(0, (H - .5) / 2, 0);
  const tp = trunk.attributes.position;
  const bend = (random() - .5) * .35;
  const axis = y => Math.sin(y / H * 2.4) * bend;
  for (let i = 0; i < tp.count; i++) tp.setX(i, tp.getX(i) + axis(tp.getY(i)));
  trunk.computeVertexNormals();
  const clumps = [], limbs = [];
  const crownBase = H * (.06 + random() * .08);
  // Whorls ~0.55 m apart; each branch ends in a brush of tuft cards and has a second brush
  // closer in, so the cone is filled to the trunk. Reach tapers to the top with ragged jitter
  // (some branches long, some short), which breaks the outline like the photo's pines.
  const whorls = Math.round((H - crownBase) / .55);
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1), y = crownBase + t * (H - crownBase - .5) + (random() - .5) * .2;
    const nb = t > .85 ? 3 : 4 + Math.floor(random() * 3), spin = random() * Math.PI * 2;
    for (let k = 0; k < nb; k++) {
      const a = spin + k / nb * Math.PI * 2 + (random() - .5) * .9;
      // Ragged outline: wide reach jitter, now and then a long leader-like branch.
      const reach = ((1 - t * .85) * (.4 + random() * .75) + .1) * (random() < .12 ? 1.4 : 1);
      const ca = Math.cos(a), sa = Math.sin(a);
      const size = (.66 + reach * .44) * (.85 + random() * .3), dy = (random() - .5) * .25;
      clumps.push(needleCluster(random, [axis(y) + ca * reach, y + reach * .35 + dy, sa * reach], a, size, 5 + Math.floor(random() * 2), false, .85, true));
      clumps.push(needleCluster(random, [axis(y) + ca * reach * .62, y + reach * .25 + dy, sa * reach * .62], a + (random() - .5) * .7, size * .85, 3, false, .75, true));
      clumps.push(needleCluster(random, [axis(y) + ca * reach * .25, y + reach * .1, sa * reach * .25], a + (random() - .5), size * .7, 2, false, .7, true));
      if (reach > .5) limbs.push(stripTo(limb(new THREE.Vector3(axis(y), y - .1, 0), new THREE.Vector3(axis(y) + ca * reach * .8, y + reach * .2, sa * reach * .8), .03, .015, 3), ['position', 'normal', 'uv']));
    }
  }
  clumps.push(needleCluster(random, [axis(H), H - .45, 0], random() * 6.28, .55, 6, true));
  const bark = mergeGeometries([stripTo(trunk, ['position', 'normal', 'uv']), ...limbs]);
  const crown = mergeGeometries(clumps);
  return { bark, crown, far: null, H };
}

// Siberian spruce in a front garden (Street View east/033): ~12 m, a narrow dense cone
// (base width ~0.4 of the height) of drooping needle tiers from ~1 m up to a thin spire; the
// trunk only shows at the foot. Mature pine needle cards, many whorls, no see-through gaps.
// width: crown reach factor (passport tree.crownWidth; the east/033 spruce is narrower than the cone).
function spruceVariant(seed, crownBase = .5, width = 1) {
  const random = randomGenerator(seed);
  const H = 12;
  const trunk = new THREE.CylinderGeometry(.04, .16, H - 1.5, 7, 4);
  trunk.translate(0, (H - 1.5) / 2, 0);
  const clumps = [], limbs = [];
  const whorls = Math.round((H - crownBase) / .4);
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1), y = crownBase + t * (H - crownBase - .6) + (random() - .5) * .15;
    const nb = t > .85 ? 4 : 6 + Math.floor(random() * 3), spin = random() * Math.PI * 2;
    for (let k = 0; k < nb; k++) {
      const a = spin + k / nb * Math.PI * 2 + (random() - .5) * .5;
      // Cone outline with ragged jitter; spruce branches sweep down and lift at the tip.
      const reach = ((1 - t) ** 1.1 * 3.4 * (.75 + random() * .45) + .3) * width;
      const ca = Math.cos(a), sa = Math.sin(a), size = .5 + reach * .17;
      // Three small tufts along the branch (tip, middle, inner) sagging to the tip: fine layered
      // tiers, not big fronds.
      for (const [f, n, lift] of [[.9, 6, -.25], [.62, 5, -.15], [.36, 4, -.05], [.14, 3, 0]])
        clumps.push(needleCluster(random, [ca * reach * f, y - reach * .2 * f, sa * reach * f], a + (random() - .5) * .5, size * (.7 + f * .35), n, false, lift));
      if (reach > .8) limbs.push(stripTo(limb(new THREE.Vector3(0, y, 0), new THREE.Vector3(ca * reach * .75, y - reach * .2, sa * reach * .75), .04, .015, 3), ['position', 'normal', 'uv']));
    }
  }
  clumps.push(needleCluster(random, [0, H - .5, 0], random() * 6.28, .7, 6, true));
  return { bark: mergeGeometries([stripTo(trunk, ['position', 'normal', 'uv']), ...limbs]), crown: mergeGeometries(clumps), H };
}

// Birch: white trunk, upward bare branches, twig haze.
function birchVariant(seed) {
  const random = randomGenerator(seed);
  const H = 9 + random() * 3;
  const lean = new THREE.Vector3((random() - .5) * .6, 0, (random() - .5) * .6);
  const parts = [], haze = [];
  // Summer leaf cards (own random stream, so the winter tree stays identical).
  const leafRandom = randomGenerator(seed * 7 + 3), lp = [], ln = [], lu = [];
  const trunk = new THREE.CylinderGeometry(.05, .17, H, 8, 5);
  trunk.translate(0, H / 2, 0);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) { const y = tp.getY(i) / H; tp.setX(i, tp.getX(i) + lean.x * y * y); tp.setZ(i, tp.getZ(i) + lean.z * y * y); }
  trunk.computeVertexNormals();
  parts.push(withColor(stripTo(trunk, ['position', 'normal', 'uv']), [1, 0, 0]));
  const trunkAt = y => new THREE.Vector3(lean.x * (y / H) ** 2, y, lean.z * (y / H) ** 2);
  const nb = 7 + Math.floor(random() * 3);
  for (let i = 0; i < nb; i++) {
    const y = H * (.35 + .55 * i / nb) + (random() - .5) * .5, a = random() * Math.PI * 2;
    const len = (2.2 + random() * 1.8) * (1 - i / nb * .45), up = .7 + random() * .5;
    const start = trunkAt(y), dir = new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize();
    const end = start.clone().addScaledVector(dir, len);
    parts.push(withColor(stripTo(limb(start, end, .05, .016), ['position', 'normal', 'uv']), [.8, 0, 0]));
    // Fine twig mass around the outer half of each branch: the purple-brown winter birch haze.
    const r = .6 + len * .22;
    const blob = jitterGeometry(new THREE.IcosahedronGeometry(r, 1), random, r * .35);
    blob.scale(1, 1.35, 1);
    const mid = start.clone().lerp(end, .78);
    blob.translate(mid.x, mid.y + r * .2, mid.z);
    haze.push(stripTo(blob, ['position', 'normal']));
    // Summer: leafy twig curtains hanging from the outer two thirds of the branch, longer
    // toward the tip; a few cards face across the branch so the crown has depth from any side.
    const nc = 5 + Math.floor(leafRandom() * 3);
    for (let k = 0; k < nc; k++) {
      const f = .3 + .78 * (k + leafRandom() * .6) / nc;
      const t = start.clone().lerp(end, f).add(new THREE.Vector3((leafRandom() - .5) * .4, (leafRandom() - .3) * .3, (leafRandom() - .5) * .4));
      const ya = a + (k % 2 ? Math.PI / 2 : 0) + (leafRandom() - .5) * .9;
      const w = 1.1 + leafRandom() * .7, h = (1.1 + f * 1.3) * (.8 + leafRandom() * .4);
      hangingCard(lp, ln, lu, t, ya, w, h, .15 + leafRandom() * .25, trunkAt);
    }
    for (let k = 0; k < 3; k++) {
      const s = start.clone().lerp(end, .45 + k * .2);
      const d2 = dir.clone().add(new THREE.Vector3((random() - .5) * 1.4, .2 + random() * .4, (random() - .5) * 1.4)).normalize();
      parts.push(withColor(stripTo(limb(s, s.clone().addScaledVector(d2, .8 + random() * .9), .016, .006, 3), ['position', 'normal', 'uv']), [0, 0, 0]));
    }
  }
  {
    const top = jitterGeometry(new THREE.IcosahedronGeometry(1.1, 1), random, .3); top.scale(1, 1.5, 1);
    const p = trunkAt(H * .93); top.translate(p.x, p.y, p.z);
    haze.push(stripTo(top, ['position', 'normal']));
    // Leader: a narrow spire of short cards, then a ring of cards around the upper trunk that
    // closes the gaps between the branches (the crown is a tall oval, open below).
    for (let k = 0; k < 4; k++) hangingCard(lp, ln, lu, trunkAt(H * (.97 - k * .04)), k * Math.PI / 4 + leafRandom() * .4, .7 + leafRandom() * .3, 1 + leafRandom() * .5, .05, trunkAt);
    for (let k = 0; k < 8; k++) {
      const y = H * (.55 + .35 * leafRandom()), a = k / 8 * Math.PI * 2 + leafRandom() * .5, r = .35 + leafRandom() * .5;
      const t = trunkAt(y).add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      hangingCard(lp, ln, lu, t, a + Math.PI / 2 + (leafRandom() - .5) * .6, 1.2 + leafRandom() * .5, 1.6 + leafRandom() * .8, .1, trunkAt);
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(ln, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(lu, 2));
  const ft = new THREE.CylinderGeometry(.06, .16, H * .8, 5); ft.translate(0, H * .4, 0);
  const fh = new THREE.IcosahedronGeometry(2.3, 0); fh.scale(1, 1.5, 1); fh.translate(lean.x * .5, H * .72, lean.z * .5);
  const far = mergeGeometries([
    withColor(stripTo(ft, ['position', 'normal']), [.8, .78, .74]),
    withColor(stripTo(fh, ['position', 'normal']), [.3, .25, .24]),
  ]);
  return { bark: mergeGeometries(parts), haze: mergeGeometries(haze), leaves, far, H };
}

// Summer crown of a main-street garden tree (apple-like), also used squashed for the
// bird-cherry shrubs; yardBuild.js draws trunk and limbs. The same alpha-tested leaf cards as
// the summer birch, laid over an oval dome (golden spiral): flank cards hang along the surface,
// top cards lie nearly flat, every third card crosses it for depth. Replaces the blob balls.
function gardenCrownVariant(seed) {
  const random = randomGenerator(seed), lp = [], ln = [], lu = [];
  const cy = 2.3, R = 1.45, Ry = 1.1, n = 56;
  // Apple / bird cherry crowns are dense and rounded (east/023, east/025): the twig cards are
  // rolled at random about the surface normal, so the twigs point every way instead of all
  // hanging down (that read as a weeping birch), and a second shell fills the inside.
  for (let k = 0; k < n; k++) {
    const yN = 1 - (k + .5) / n * 1.75, ring = Math.sqrt(Math.max(0, 1 - yN * yN)) + .15;
    const a = k * 2.39996 + random() * .6, d = (k % 4 === 3 ? .45 : .75) + random() * .3;
    const t = new THREE.Vector3(Math.cos(a) * ring * R * d, cy + (yN * Ry + .3) * d, Math.sin(a) * ring * R * d);
    const yaw = a + (k % 3 === 2 ? Math.PI / 2 : 0) + (random() - .5) * .7;
    const w = .95 * (.8 + random() * .4), h = .75 + random() * .3;
    rolledCard(lp, ln, lu, t, yaw, w, h, .4 + Math.max(0, yN) * .8, random() * Math.PI * 2);
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(ln, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(lu, 2));
  return leaves;
}

// Crossed-quad impostor for distant trees; normals point up so both planes light like the canopy.
// A third, horizontal card (uv.y in 2..3) at crown height gives the crown a round top: seen from
// a balloon the crossed cards alone read as thin asterisks over bare ground, while the aerial
// refs show closed dark canopy.
function impostorGeometry(width, height, topY, topSize) {
  const pos = [], uvs = [], idx = [];
  for (const [ax, az] of [[1, 0], [0, 1]]) {
    const b = pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      pos.push((u - .5) * width * ax, v * height, (u - .5) * width * az); uvs.push(u, v);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const b = pos.length / 3;
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { pos.push((u - .5) * topSize, topY * height, (v - .5) * topSize); uvs.push(u, v + 2); }
  idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

function impostorMaterials() {
  const seed = hash(instanceIndex).mul(17);
  const u = uv().x.sub(.5), v = uv().y;
  // Horizontal crown card: a ragged disc, darker towards its rim (crown sides in shade).
  // The card reuses the crown noises n, n2 (sampled over v = 2..3): no extra noise cost.
  const n = mx_noise_float(vec2(u.mul(7), v.mul(9)).add(seed));
  const n2 = mx_noise_float(vec2(u.mul(19), v.mul(23)).add(seed.mul(1.7)));
  const top = step(float(1.5), v), tv = v.sub(2.5), tn = n, tn2 = n2;
  const tr = vec2(u, tv).length().mul(2);
  const disc = step(tr, float(.82).add(tn.mul(.22)).add(tn2.mul(.1)));
  const rim = smoothstep(.2, .9, tr).mul(.35);
  const pine = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, alphaTest: .5, roughness: 1 });
  const crownE = u.div(.34).pow(2).add(v.sub(.75).div(.25).pow(2));
  const crown = float(1).sub(step(float(1).add(n.mul(.75)).add(n2.mul(.25)), crownE));
  const trunk = step(abs(u), float(.024)).mul(step(v, float(.8)));
  pine.opacityNode = mix(max(crown, trunk), disc, top);
  const needle = mix(color('#263d24'), color('#466338'), n2.mul(.5).add(.5));
  const snowy = smoothstep(.05, .45, n.mul(.6).add(n2.mul(.4)).add(v.sub(.72).mul(2.5)));
  const pineTop = mix(color('#263d24'), color('#466338'), tn2.mul(.5).add(.5)).mul(float(1).sub(rim));
  pine.colorNode = mix(mix(vec3(.42, .24, .14), season.summer ? needle : mix(needle, color(SNOW_COLOR), snowy.mul(.6)), crown),
    season.summer ? pineTop : mix(pineTop, color(SNOW_COLOR), smoothstep(-.2, .5, tn).mul(.55)), top);
  pine.name = 'pine impostor';
  // Young pine: a ragged broad cone of needles from almost the ground to the tip.
  const young = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, alphaTest: .5, roughness: 1 });
  const coneW = float(1).sub(v).mul(.3).add(.03).mul(float(1).add(n.mul(.35)).add(n2.mul(.25)));
  const cone = step(abs(u), coneW).mul(step(float(.05), v.add(n2.mul(.04))));
  young.opacityNode = mix(max(cone, step(abs(u), float(.03)).mul(step(v, float(.1)))), disc, top);
  const youngTop = pineTop.mul(vec3(.98, 1.02, .86));
  young.colorNode = mix(mix(vec3(.4, .26, .16), season.summer ? needle.mul(vec3(.98, 1.02, .86)) : mix(needle, color(SNOW_COLOR), snowy.mul(.6)), cone),
    season.summer ? youngTop : mix(youngTop, color(SNOW_COLOR), smoothstep(-.2, .5, tn).mul(.55)), top);
  young.name = 'young pine impostor';
  const birch = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, alphaTest: .5, roughness: 1 });
  // Trunk only under the crown (from a balloon a white stripe through the crown reads as a line).
  const bt = step(abs(u.sub(v.mul(.03))), float(.016)).mul(step(v, float(season.summer ? .5 : .82)));
  const hazeE = u.div(.4).pow(2).add(v.sub(.66).div(.32).pow(2));
  const twigNoise = step(float(.15), mx_noise_float(vec2(u.mul(38), v.mul(30)).add(seed)));
  const twigs = twigNoise.mul(step(hazeE, float(1).add(n.mul(.4))));
  if (season.summer) {
    // Summer crown: a leafy mass instead of the purple-brown winter twig haze.
    const leaves = step(hazeE, float(1).add(n.mul(.45))).mul(step(float(-.25), mx_noise_float(vec2(u.mul(16), v.mul(13)).add(seed))));
    birch.opacityNode = mix(max(bt, leaves), disc.mul(step(float(-.3), tn2)), top);
    const birchTop = mix(vec3(.1, .16, .05), vec3(.2, .28, .09), tn2.mul(.5).add(.5)).mul(float(1).sub(rim));
    birch.colorNode = mix(mix(mix(vec3(.1, .16, .05), vec3(.2, .28, .09), n2.mul(.5).add(.5)), vec3(.85, .84, .8), bt), birchTop, top);
  } else {
    // Leafless crown from above: a thin purple-brown twig haze.
    const twigTop = twigNoise.mul(disc);
    birch.opacityNode = mix(max(bt, twigs), twigTop, top);
    birch.colorNode = mix(vec3(.26, .19, .18), vec3(.85, .84, .8), bt.mul(float(1).sub(top)));
  }
  birch.name = 'birch impostor';
  // Bare garden trees far away (winter): the same twig net as the near crown, grey-brown.
  const bare = birch.clone();
  bare.opacityNode = mix(max(bt, twigs.mul(step(float(.1), n2))), twigNoise.mul(disc), top);
  bare.colorNode = vec3(.085, .07, .06);
  bare.name = 'bare garden impostor';
  // Crossed cards light like the canopy above them on both faces (DoubleSide would flip the
  // normal of back faces downward and leave one card of every tree black).
  const up = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
  pine.normalNode = up; birch.normalNode = up; young.normalNode = up; bare.normalNode = up;
  return { pine, birch, young, bare };
}

// ------------------------------------------------------------ materials ----

function materials() {
  const variation = hash(instanceIndex).mul(.25).add(.88);
  const barkSet = textureSet('bark');
  const pineBark = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  const buv = uv().mul(vec2(2, 7));
  const orange = smoothstep(4, 9, positionGeometry.y);
  pineBark.colorNode = texture(barkSet.color, buv).rgb.mul(mix(vec3(.85, .78, .72), vec3(1.35, .82, .52), orange)).mul(variation);
  pineBark.normalNode = normalMap(texture(barkSet.normal, buv));
  pineBark.name = 'pine bark';
  // Young pines: thin grey-brown bark, no orange mirror bark yet.
  const youngBark = pineBark.clone();
  const ybt = texture(barkSet.color, buv).rgb;
  youngBark.colorNode = mix(ybt, vec3(ybt.dot(vec3(.3, .59, .11))), .75).mul(vec3(.78, .74, .68)).mul(variation);
  youngBark.name = 'young pine bark';

  // Needle cards: alpha-tested tuft texture, tinted per height and instance; back faces keep
  // the outward bent normal (no flip), so both sides of a card light like the crown.
  const needles = new THREE.MeshStandardNodeMaterial({ roughness: .9, side: THREE.DoubleSide, alphaTest: .45 });
  const tex = texture(needleTexture(), uv());
  const nn = mx_noise_float(positionGeometry.mul(1.7)).mul(.5).add(.5);
  const tint = mix(vec3(.75, .85, .8), vec3(1.15, 1.1, .85), nn.mul(.6).add(smoothstep(4, 14, positionGeometry.y).mul(.4))).mul(variation);
  const needleCol = tex.rgb.mul(tint).mul(.85);
  const snowK = smoothstep(.35, .7, normalWorld.y.add(mx_noise_float(positionWorld.mul(.9)).mul(.35)));
  needles.colorNode = season.summer ? needleCol : mix(needleCol, color(SNOW_COLOR), snowK.mul(.85));
  needles.opacityNode = tex.a;
  needles.normalNode = normalViewGeometry;
  needles.roughnessNode = mix(float(.9), float(.8), snowK);
  needles.name = 'pine needles + snow';
  // Siberian spruce (east/033): darker, bluer green than the pines, a little snow in winter.
  const spruceNeedles = needles.clone();
  const spruceCol = needleCol.mul(vec3(.62, .7, .78));
  spruceNeedles.colorNode = season.summer ? spruceCol : mix(spruceCol, color(SNOW_COLOR), snowK.mul(.75));
  spruceNeedles.name = 'spruce needles + snow';
  // Young pines on the hillocks are a fresh mid green, a touch yellower than the old street
  // pines (owner photo 2013).
  const youngNeedles = needles.clone();
  const ytex = texture(youngNeedleTexture(), uv());
  const youngCol = ytex.rgb.mul(tint).mul(vec3(.86, .82, .76));
  youngNeedles.opacityNode = ytex.a;
  youngNeedles.colorNode = season.summer ? youngCol : mix(youngCol, color(SNOW_COLOR), snowK.mul(.4)); // upturned tufts: first snow only dusts them
  youngNeedles.name = 'young pine needles';

  // Birch bark: chalk-white with black lenticels and a dark cracked base; thin twigs dark.
  const birch = new THREE.MeshStandardNodeMaterial({ roughness: .85 });
  const p = positionGeometry;
  const marks = smoothstep(.42, .55, mx_noise_float(vec3(p.x.mul(5), p.y.mul(16), p.z.mul(5))));
  const base = smoothstep(1.6, .3, p.y.add(mx_noise_float(p.mul(3)).mul(.6)));
  const white = vec3(.88, .87, .83);
  const wood = mix(mix(white, vec3(.08, .07, .07), marks.mul(.85)), vec3(.12, .1, .09), base.mul(.85));
  birch.colorNode = mix(vec3(.2, .14, .13), wood, attribute('color', 'vec3').x);
  birch.name = 'birch bark';

  const haze = new THREE.MeshStandardNodeMaterial({ roughness: 1, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  haze.colorNode = season.summer ? mix(vec3(.05, .085, .025), vec3(.12, .17, .05), mx_noise_float(positionGeometry.mul(2.3)).mul(.5).add(.5)).mul(variation) : vec3(.2, .12, .1).mul(variation);
  // Fade toward the silhouette so the twig mass has no hard 'ball' outline.
  const facing = smoothstep(.15, .75, abs(normalView.z));
  const twig = mx_noise_float(positionGeometry.mul(6.5)).add(mx_noise_float(positionGeometry.mul(26)).mul(.7));
  haze.opacityNode = season.summer ? smoothstep(-.35, .2, twig).mul(.92).mul(smoothstep(.05, .45, abs(normalView.z))) : smoothstep(-.05, .55, twig).mul(.3).mul(facing);
  haze.name = 'birch twig haze';

  // Summer birch leaves: alpha-tested hanging twig cards (opaque pass, no sorting); the inside
  // of the crown (near the trunk axis) and its lower part are darker (self-shadowing).
  const leaves = season.summer ? new THREE.MeshStandardNodeMaterial({ roughness: .8, side: THREE.DoubleSide, alphaTest: .5 }) : null;
  if (leaves) {
    const ltex = texture(birchLeafTexture(), uv());
    const inner = smoothstep(.3, 2.2, vec2(p.x, p.z).length()).mul(.3).add(.7);
    const lower = smoothstep(3, 10, p.y).mul(.2).add(.8);
    const ln = mx_noise_float(p.mul(.9)).mul(.5).add(.5);
    leaves.colorNode = ltex.rgb.mul(mix(vec3(1, 1.05, .9), vec3(1.3, 1.25, .95), ln)).mul(inner).mul(lower).mul(variation);
    // Mip levels thin the alpha out at distance: boost it so the crown stays dense.
    leaves.opacityNode = ltex.a.mul(1.3);
    leaves.normalNode = normalViewGeometry;
    leaves.name = 'birch leaves';
  }

  // Bare garden trees (winter): branch tubes and twig cards in one alpha-tested draw per chunk.
  // Tubes sample the solid wood strip (u < 1/16); their upper side carries a thin line of snow.
  // Cards: the twig net; its coverage is raised by the texels per pixel, so a crown far off stays
  // a fine net (mip levels average the thin twigs away) instead of vanishing or shimmering.
  const bare = season.summer ? null : new THREE.MeshStandardNodeMaterial({ roughness: 1, side: THREE.DoubleSide, alphaTest: .5 });
  if (bare) {
    const ttex = texture(twigTexture(), uv());
    const isWood = step(uv().x, float(.08));
    const nn = mx_noise_float(positionWorld.mul(3.1)).mul(.25);
    const woodSnow = smoothstep(.62, .86, normalWorld.y.add(nn));
    const twigSnow = ttex.g.mul(smoothstep(-.3, .4, normalWorld.y)).mul(.85);
    // R over A: mip levels average the twigs with the clear texels round them, which darkened
    // the thin sprays to black specks; divided by the coverage the shade stays the twigs' own.
    const shade = clamp(ttex.r.div(max(ttex.a, .02)), 0, 1).mul(.55).add(.6);
    bare.colorNode = mix(vertexColor().mul(shade).mul(variation.mul(.4).add(.65)), color(SNOW_COLOR), mix(twigSnow, woodSnow.mul(.9), isWood));
    const texels = clamp(fwidth(uv().y).mul(256 / 2.2), 1.25, 5);
    bare.opacityNode = mix(ttex.a.mul(texels), float(1), isWood);
    // Cards keep their geometry normal (out of the crown and up) on both faces, like needles and
    // leaves; the wood is wound outwards, so its own normal is right on the faces one sees.
    // A twig is a thin round stick: from any side one sees its lit half when the sun is behind
    // and its dark side against the light, so the card normal leans towards the camera (+z in
    // view space) instead of flipping per face.
    bare.normalNode = mix(normalViewGeometry.add(vec3(0, 0, .9)).normalize(), normalViewGeometry, isWood);
    bare.name = 'bare garden tree';
    addSnowFill(bare);
  }

  const far = new THREE.MeshStandardNodeMaterial({ roughness: 1, flatShading: true });
  far.colorNode = snowCap(attribute('color', 'vec3').mul(variation), { threshold: .45 });
  far.name = 'tree far LOD';
  return { pineBark, youngBark, needles, spruceNeedles, youngNeedles, birch, haze, leaves, bare, far };
}

// --------------------------------------------------------------- forest ----

export function createForest(features, meta, ground, exclusions, buildings, options = {}) {
  const plots = options.plots || [];
  const woods = features.filter(f => f.properties.layer === 'wood').flatMap(f => polygons(f.geometry)).map(poly => poly.map(r => r.map(p => toLocal(...p, meta))));
  const random = randomGenerator(918), trees = [], half = meta.halfSizeM - 15;
  const cells = new Map(), cellSize = 80;
  for (const e of exclusions) {
    for (let x = Math.floor((Math.min(e.a[0], e.b[0]) - e.radius) / cellSize); x <= Math.floor((Math.max(e.a[0], e.b[0]) + e.radius) / cellSize); x++)
      for (let z = Math.floor((Math.min(e.a[1], e.b[1]) - e.radius) / cellSize); z <= Math.floor((Math.max(e.a[1], e.b[1]) + e.radius) / cellSize); z++) {
        const key = `${x},${z}`; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(e);
      }
  }
  const nearPath = (x, z, pad) => (cells.get(`${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`) || []).some(e => segmentDistanceSq(x, z, e.a, e.b) < (e.radius + pad) ** 2);
  // Spatial hash of buildings and plots so village exclusion stays cheap.
  const bcell = 40, bmap = new Map();
  const addB = (r, kind) => {
    const rad = Math.hypot(r.w, r.d) / 2 + 6;
    for (let x = Math.floor((r.x - rad) / bcell); x <= Math.floor((r.x + rad) / bcell); x++)
      for (let z = Math.floor((r.z - rad) / bcell); z <= Math.floor((r.z + rad) / bcell); z++) {
        const k = `${x},${z}`; if (!bmap.has(k)) bmap.set(k, []); bmap.get(k).push({ r, kind });
      }
  };
  buildings.forEach(r => addB(r, 'b'));
  plots.forEach(p => p.rect && addB(p.rect, 'p'));
  const villageAt = (x, z) => {
    let inPlot = false, nearB = Infinity;
    for (const { r, kind } of bmap.get(`${Math.floor(x / bcell)},${Math.floor(z / bcell)}`) || []) {
      if (kind === 'p') { if (inRect(x, z, r, 1.5)) inPlot = true; }
      else if (inBuilding(x, z, r, 5)) nearB = 0;
    }
    return { inPlot, blocked: nearB === 0 };
  };

  // Wood polygon rasterised once (scanline, 10 m cells): dense jittered-grid forest inside it.
  const mcell = 10, mn = Math.ceil(2 * meta.halfSizeM / mcell), mask = new Uint8Array(mn * mn);
  for (const poly of woods) for (let gz = 0; gz < mn; gz++) {
    const z = -meta.halfSizeM + (gz + .5) * mcell, xs = [];
    for (const ring of poly) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[j];
      if ((az > z) !== (bz > z)) xs.push(ax + (z - az) / (bz - az) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const g0 = Math.max(0, Math.ceil((xs[k] + meta.halfSizeM) / mcell - .5)), g1 = Math.min(mn - 1, Math.floor((xs[k + 1] + meta.halfSizeM) / mcell - .5));
      for (let gx = g0; gx <= g1; gx++) mask[gz * mn + gx] ^= 1;
    }
  }
  // Woods seen in the aerial refs but missing from OSM (src/refWoods.js): filled on top,
  // 2 = pine, 3 = deciduous (birch stand-in).
  const refKinds = ['pine', 'deciduous'];
  for (const wood of REF_WOODS) for (let gz = 0; gz < mn; gz++) {
    const z = -meta.halfSizeM + (gz + .5) * mcell, xs = [], ring = wood.ring;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[j];
      if ((az > z) !== (bz > z)) xs.push(ax + (z - az) / (bz - az) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const g0 = Math.max(0, Math.ceil((xs[k] + meta.halfSizeM) / mcell - .5)), g1 = Math.min(mn - 1, Math.floor((xs[k + 1] + meta.halfSizeM) / mcell - .5));
      for (let gx = g0; gx <= g1; gx++) mask[gz * mn + gx] = 2 + refKinds.indexOf(wood.kind);
    }
  }
  const woodBirch = [0, .1, REF_WOOD_BIRCH.pine, REF_WOOD_BIRCH.deciduous];
  const woodAt = (x, z) => {
    const gx = Math.floor((x + meta.halfSizeM) / mcell), gz = Math.floor((z + meta.halfSizeM) / mcell);
    return gx >= 0 && gz >= 0 && gx < mn && gz < mn ? mask[gz * mn + gx] : 0;
  };
  const inWood = (x, z) => woodAt(x, z) > 0;
  // Keep the street itself clear of wood-polygon forest (the first 45 m), otherwise plant it as
  // mapped: the street imagery shows a green corridor of yard and garden trees, not open steppe.
  const streetPts = new Map(), scell = 100;
  for (const line of wayLines(features, meta)) {
    if (line.name !== 'улица Толстихина') continue;
    for (let i = 1; i < line.points.length; i++) {
      const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az);
      for (let d = 0; d <= len; d += 15) {
        const x = ax + (bx - ax) * d / len, z = az + (bz - az) * d / len, k = `${Math.floor(x / scell)},${Math.floor(z / scell)}`;
        if (!streetPts.has(k)) streetPts.set(k, []); streetPts.get(k).push([x, z]);
      }
    }
  }
  const streetDist = (x, z) => {
    let best = Infinity; const gx = Math.floor(x / scell), gz = Math.floor(z / scell);
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) for (const [px, pz] of streetPts.get(`${gx + i},${gz + j}`) || []) best = Math.min(best, Math.hypot(px - x, pz - z));
    return best;
  };
  // Coarse 25 m grid of the nearest street point (distance and its z), for the far groves.
  const allStreet = [...streetPts.values()].flat(), ncell = 25, nn = Math.ceil(2 * meta.halfSizeM / ncell);
  let nearGrid = null;
  const streetNearest = (x, z) => {
    if (!nearGrid) {
      nearGrid = new Float32Array(nn * nn * 2);
      for (let gz = 0; gz < nn; gz++) for (let gx = 0; gx < nn; gx++) {
        const cx = -meta.halfSizeM + (gx + .5) * ncell, cz = -meta.halfSizeM + (gz + .5) * ncell;
        let bd = Infinity, bz = 0;
        for (const [px, pz] of allStreet) { const d = (px - cx) ** 2 + (pz - cz) ** 2; if (d < bd) { bd = d; bz = pz; } }
        nearGrid[(gz * nn + gx) * 2] = Math.sqrt(bd); nearGrid[(gz * nn + gx) * 2 + 1] = bz;
      }
    }
    const gx = Math.min(nn - 1, Math.max(0, Math.floor((x + meta.halfSizeM) / ncell))), gz = Math.min(nn - 1, Math.max(0, Math.floor((z + meta.halfSizeM) / ncell)));
    return { d: nearGrid[(gz * nn + gx) * 2], z: nearGrid[(gz * nn + gx) * 2 + 1] };
  };
  // Same as streetDist(x, z) <= 45: a point that close lies in the 3x3 cells around (x, z).
  const streetWithin45 = (x, z) => {
    const gx = Math.floor(x / scell), gz = Math.floor(z / scell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [px, pz] of streetPts.get(`${gx + i},${gz + j}`) || []) if (Math.hypot(px - x, pz - z) <= 45) return true;
    return false;
  };
  const keepNearStreet = (x, z) => !streetWithin45(x, z) || random() < .35;
  const clearingAt = (x, z) => Math.sin(x * .011 + Math.sin(z * .007) * 2) + Math.cos(z * .013 - x * .004);
  const spacing = 10.5;
  for (let z = -half; z < half; z += spacing) for (let x = -half; x < half; x += spacing) {
    const px = x + random() * spacing, pz = z + random() * spacing, wood = woodAt(px, pz);
    if (!wood) continue;
    // Ref woods are closed stands in the aerial shots: no procedural clearings there.
    const clearing = wood >= 2 ? 0 : clearingAt(px, pz);
    if (random() > .88 + clearing * .12 || (clearing < -1.2 && random() < .8)) continue;
    if (nearPath(px, pz, 2.2) || Math.hypot(px - meta.defaultSpawn.x, pz - meta.defaultSpawn.z) < 40) continue;
    const v = villageAt(px, pz);
    if (v.blocked || v.inPlot || !keepNearStreet(px, pz)) continue;
    trees.push({ x: px, y: ground(px, pz), z: pz, scale: .7 + random() * .55, angle: random() * Math.PI * 2, birch: random() < woodBirch[wood] });
  }
  // Sparser trees on the slopes above the village.
  for (let i = 0; i < 40000; i++) {
    const x = (random() * 2 - 1) * half, z = (random() * 2 - 1) * half;
    if (inWood(x, z)) continue;
    const y = ground(x, z), slope = Math.hypot(ground(x + 8, z) - ground(x - 8, z), ground(x, z + 8) - ground(x, z - 8)) / 16;
    if (!(y > 25 && slope > .06 && slope < .55 && random() < .3 + clearingAt(x, z) * .1)) continue;
    if (Math.hypot(x - meta.defaultSpawn.x, z - meta.defaultSpawn.z) < 40 || nearPath(x, z, 2.2)) continue;
    const v = villageAt(x, z);
    if (v.blocked || v.inPlot || !keepNearStreet(x, z)) continue;
    trees.push({ x, y, z, scale: .65 + random() * .6, angle: random() * Math.PI * 2, birch: random() < .38 });
  }
  // Young pine belts in the middle ground, 220-480 m off the street in patchy clumps (the owner's
  // 2013 photo: pasture, a dense band of young pines, then the village and the hazy hills).
  const belt = randomGenerator(2711);
  const clump = (x, z) => Math.sin(x * .0062 + Math.sin(z * .0047) * 1.7) + Math.cos(z * .0081 - x * .0023) + Math.sin((x + z) * .019) * .35;
  for (let z = -half; z < half; z += 8) for (let x = -half; x < half; x += 8) {
    const c = clump(x, z) + Math.sin(x * .0021 - z * .0017) * .9;
    if (c < 1.4 || belt() > .5 + (c - 1.4) * .6) continue;
    const px = x + belt() * 8, pz = z + belt() * 8, d = streetDist(px, pz);
    if (d < 200 + Math.sin(x * .004) * 60 || d > 480 || inWood(px, pz) || nearPath(px, pz, 3)) continue;
    const v = villageAt(px, pz);
    if (v.blocked || v.inPlot) continue;
    trees.push({ x: px, y: ground(px, pz), z: pz, scale: .45 + belt() * .4, angle: belt() * Math.PI * 2, birch: belt() < .06, belt: true });
  }
  // Young pine groves on the sandy hillocks south of the village, 480-1300 m off the street
  // (the owner's 2013 photo from those hills: dense young pines on the mounds in front, open
  // pasture, then the village line). Only where the ground rises above the valley floor.
  const grove = randomGenerator(3307);
  const groveClump = (x, z) => Math.sin(x * .009 + Math.sin(z * .006) * 2.1) + Math.cos(z * .011 + x * .003) * .8 + Math.sin((x - z) * .027) * .4;
  // Thicket noise (~40-60 m): within a grove the photo shows closed thickets of mixed ages with
  // open grass and bare mounds between them, not trees on an even grid.
  const thicket = (x, z) => Math.sin(x * .12 + Math.sin(z * .09) * 1.8) + Math.cos(z * .14 - x * .05 + Math.sin(x * .07) * 1.2);
  const gcell = 4.5;
  for (let z = -half; z < half; z += gcell) for (let x = -half; x < half; x += gcell) {
    const c = groveClump(x, z), th = thicket(x, z);
    // Below the photo spot the young pines close into one band in the dip in front of the pit.
    const pitArea = Math.hypot(x - PHOTO_2013.x, z - PHOTO_2013.z) < 240;
    const pr0 = th > .35 ? .55 + c * .2 + (th - .35) * .4 : th > -.2 ? .06 + c * .05 : .012;
    const pr = pitArea ? Math.min(1, pr0 * 1.6 + .08) : pr0;
    if (c < -.2 || grove() > pr) continue;
    const px = x + grove() * gcell, pz = z + grove() * gcell, near = streetNearest(px, pz);
    if (near.d < 480 + Math.sin(px * .006) * 40 || near.d > 1300 || pz - near.z < near.d * .5) continue;
    const y = ground(px, pz);
    if (y < 14 + Math.sin(px * .013 + pz * .007) * 4 || inWood(px, pz) || nearPath(px, pz, 3) || villageAt(px, pz).blocked) continue;
    // Pit mounds: bare heaps with only a pine here and there (the photo).
    const onMound = pit.coverAt(px, pz);
    if (photoForeground(px, pz) || (onMound > .15 && grove() > .08)) continue;
    // Around the pit the photo shows only young pines, 3-6 m: none of the older trees.
    const age = grove() * (Math.hypot(px - PHOTO_2013.x, pz - PHOTO_2013.z) < 240 ? .55 : 1);
    trees.push({ x: px, y, z: pz, scale: .4 + age ** 1.3 * 1.05, sy: .85 + grove() * .35, angle: grove() * Math.PI * 2, birch: false, grove: true });
    // Thicket cores: saplings and half-grown pines packed between the trees, so the crowns close
    // into one ragged mass like the photo (crowns are narrow, ~0.35 of the height).
    if (th > .6) for (let k = 0, n = Math.floor(.6 + grove() * (th > 1.1 ? 2.2 : 1.2)); k < n; k++) {
      const sx = px + (grove() - .5) * 6, sz = pz + (grove() - .5) * 6;
      if (nearPath(sx, sz, 3) || photoForeground(sx, sz) || pit.coverAt(sx, sz) > .15) continue;
      trees.push({ x: sx, y: ground(sx, sz), z: sz, scale: .3 + grove() * .55, sy: .8 + grove() * .4, angle: grove() * Math.PI * 2, birch: false, grove: true });
    }
  }
  // The lone pine on top of the left mound in the photo.
  { const m = pit.mounds[0]; trees.push({ x: m.x - 3, y: ground(m.x - 3, m.z + 2), z: m.z + 2, scale: 1.05, sy: 1.1, angle: 1.3, birch: false, grove: true }); }
  // Hillside meadow on the same hillocks (the owner's 2013 photo, taken there in August): rough
  // steppe grass in patches, мордовник (blue globe thistle) colonies in the open between the
  // pine clumps, and yellow bedstraw. Instanced by the grass pass (visible within ~175 m).
  const meadow = [];
  if (season.summer) {
    const mr = randomGenerator(5113), mcellM = 4;
    const patch = (x, z) => Math.sin(x * .05 + Math.sin(z * .037) * 1.6) + Math.cos(z * .043 - x * .019) + Math.sin((x + z) * .11) * .3;
    const colony = (x, z) => Math.sin(x * .021 - Math.cos(z * .017) * 1.3) + Math.cos(z * .026 + x * .011);
    for (let z = -half; z < half; z += mcellM) for (let x = -half; x < half; x += mcellM) {
      const p = patch(x, z);
      if (p < -.4) continue;
      const near = streetNearest(x, z);
      if (near.d < 470 || near.d > 1320 || z - near.z < near.d * .5) continue;
      const y = ground(x, z);
      if (y < 12 + Math.sin(x * .013 + z * .007) * 4 || inWood(x, z) || nearPath(x, z, 1.5) || villageAt(x, z).blocked) continue;
      const at = () => { const px = x + mr() * mcellM, pz = z + mr() * mcellM; return { x: px, z: pz, y: ground(px, pz) }; };
      // Mound flanks are bare: a sparse tuft or two on the heaps.
      const heap = pit.coverAt(x + 2, z + 2);
      if (heap > .15) { if (mr() < .5) meadow.push({ ...at(), kind: 'tuft', s: .7 + mr() * .3 }); continue; }
      for (let k = 0, n = p > .5 ? 6 : 4; k < n; k++) meadow.push({ ...at(), kind: 'tuft', s: .85 + mr() * .4 });
      if (mr() < .25 + p * .1) for (let k = 0, n = 1 + Math.floor(mr() * 2); k < n; k++) meadow.push({ ...at(), kind: 'flower', s: .8 + mr() * .5 });
      const c = colony(x, z);
      if (c > .5 && groveClump(x, z) < .6 && mr() < .4 + (c - .5) * .5) {
        const cx = x + mr() * mcellM, cz = z + mr() * mcellM;
        for (let k = 0, n = 3 + Math.floor(mr() * 6); k < n; k++) {
          const px = cx + (mr() - .5) * 3, pz = cz + (mr() - .5) * 3;
          meadow.push({ x: px, z: pz, y: ground(px, pz), kind: 'thistle', s: .85 + mr() * .4 });
        }
      }
    }
    // The photo itself was taken in a мордовник colony on the open slope above a pine clump
    // (camera matched in the compare tool at -560, 820, looking north): plant that colony.
    const fx = -Math.sin(6 * Math.PI / 180), fz = -Math.cos(6 * Math.PI / 180);
    for (let k = 0; k < 46; k++) {
      const ahead = 1.2 + mr() ** .8 * 11, side = (mr() - .5) * (4 + ahead * .9);
      const px = PHOTO_2013.x + fx * ahead - fz * side, pz = PHOTO_2013.z + fz * ahead + fx * side;
      meadow.push({ x: px, z: pz, y: ground(px, pz), kind: 'thistle', s: .9 + mr() * .35 });
      if (k % 3 === 0) meadow.push({ x: px + mr() - .5, z: pz + mr() - .5, y: ground(px, pz), kind: 'flower', s: .8 + mr() * .4 });
    }
  }
  // Village trees: birches (some pines) in gardens and front yards and along streets,
  // never on roads, houses or fence lines.
  const fcell = 4, fenceCells = new Map();
  for (const plot of plots) for (const f of plot.fences) {
    const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
    for (let d = f.t0; d <= f.t1; d += 1) {
      const x = f.a[0] + dx * d / len, z = f.a[1] + dz * d / len, k = `${Math.floor(x / fcell)},${Math.floor(z / fcell)}`;
      if (!fenceCells.has(k)) fenceCells.set(k, []); fenceCells.get(k).push([x, z]);
    }
  }
  const nearFence = (x, z, r) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const [fx, fz] of fenceCells.get(`${Math.floor(x / fcell) + i},${Math.floor(z / fcell) + j}`) || []) if ((fx - x) ** 2 + (fz - z) ** 2 < r * r) return true;
    return false;
  };
  const laneRects = plots.filter(p => p.lane && p.rect).map(p => p.rect);
  const inLane = (x, z) => laneRects.some(r => Math.abs(r.x - x) < 80 && Math.abs(r.z - z) < 80 && inRect(x, z, r, 1));
  const villageTree = (x, z, scale, pr, pineChance = .2) => {
    if (buildings.some(b => Math.abs(b.x - x) < 16 && Math.abs(b.z - z) < 16 && inBuilding(x, z, b, 2.6)) || nearPath(x, z, .5) || nearFence(x, z, 1.4) || inLane(x, z)) return;
    trees.push({ x, y: ground(x, z), z, scale, angle: pr() * 6.28, birch: pr() > pineChance });
  };
  for (const plot of plots) {
    if (plot.filler || plot.lane) continue;
    const pr = randomGenerator(plot.seed ^ 0x9e3779b9);
    const r = plot.rect, c = Math.cos(r.angle), s = Math.sin(r.angle);
    const at = (u, v) => [r.x + u * c - v * s, r.z + u * s + v * c];
    // Passport plots: garden trees come from yard.js and the passport, none here.
    if (!plot.passport && pr() < .72) for (let k = 0; k < 1 + Math.floor(pr() * 3); k++) {
      const [x, z] = at((pr() - .5) * (r.w - 3), -r.d / 2 + 2 + pr() * r.d * .35);
      villageTree(x, z, .55 + pr() * .5, pr);
    }
    // Main street: no tall trees at random behind the passport houses either; the trees seen over
    // the roofs in the street imagery are passport trees (layout.js).
    if (pr() < .55 && !plot.passport) {
      // Front yard, between the house and the street fence (passport plots keep what the photos show).
      const [x, z] = at((pr() < .5 ? -1 : 1) * (r.w / 2 - 1.5 - pr() * 2), r.d / 2 - 1.2 - pr() * 1.5);
      villageTree(x, z, .45 + pr() * .4, pr, .1);
    }
  }
  const streetRandom = randomGenerator(5150);
  for (const line of wayLines(features, meta)) {
    // улица Толстихина and the observed Школьная–Таёжная lane: no invented roadside trees there.
    if (line.kind !== 'road' || line.foot || line.name === 'улица Толстихина' || line.lane) continue;
    for (let i = 1; i < line.points.length; i++) {
      const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let d = streetRandom() * 12; d < len; d += 9 + streetRandom() * 18) {
        const side = streetRandom() < .5 ? -1 : 1, off = line.width / 2 + 3.9 + streetRandom() * 3;
        const x = ax + (bx - ax) * d / len + nx * off * side, z = az + (bz - az) * d / len + nz * off * side;
        const near = buildings.some(b => Math.abs(b.x - x) < 45 && Math.abs(b.z - z) < 45);
        if (near && Math.hypot(x - meta.defaultSpawn.x, z - meta.defaultSpawn.z) > 9) villageTree(x, z, .6 + streetRandom() * .45, streetRandom, .15);
      }
    }
  }
  for (const e of exclusions) {
    if (e.radius < 9 || random() > .35) continue; // waterways have the larger radius
    const t = random(), side = random() < .5 ? -1 : 1;
    const dx = e.b[0] - e.a[0], dz = e.b[1] - e.a[1], l = Math.hypot(dx, dz) || 1;
    const off = e.radius + 2 + random() * 10;
    const x = e.a[0] + dx * t - dz / l * off * side, z = e.a[1] + dz * t + dx / l * off * side;
    if (Math.abs(x) > half || Math.abs(z) > half || nearPath(x, z, 1) || villageAt(x, z).blocked) continue;
    trees.push({ x, y: ground(x, z), z, scale: .5 + random() * .45, angle: random() * 6.28, birch: true });
  }

  // Field edges behind the main-street plots (landCover.js): birch clumps where the strip
  // boundaries meet the back lane, low shrubs along the boundaries.
  for (const t of options.fieldTrees || []) {
    if (Math.abs(t.x) > half || Math.abs(t.z) > half || nearPath(t.x, t.z, 1.5) || villageAt(t.x, t.z).blocked) continue;
    trees.push({ x: t.x, y: ground(t.x, t.z), z: t.z, scale: t.scale, angle: random() * 6.28, birch: true });
  }
  // Garden birches chosen by the main-street yard layout.
  // Garden tree / shrub crowns (summer; trunks and limbs are in the yard geometry).
  for (const t of options.trees || []) {
    if (t.spruce) trees.push({ x: t.x, y: ground(t.x, t.z), z: t.z, scale: t.scale, angle: t.angle ?? random() * 6.28, spruce: true, lift: t.lift, crownWidth: t.crownWidth });
    else if (t.garden) trees.push({ x: t.x, y: t.y + .15, z: t.z, scale: t.scale, angle: t.angle, garden: true, shrub: t.shrub, birch: true });
    else trees.push({ x: t.x, y: ground(t.x, t.z), z: t.z, scale: t.scale, angle: random() * 6.28, birch: true });
  }
  if (options.canopy) fillCanopy(options.canopy, trees);
  const pines = [0, 1, 2, 3, 4].map(i => pineVariant(1000 + i * 77));
  const youngPines = [0, 1, 2, 3].map(i => pineVariant(3000 + i * 53, true));
  const birches = [0, 1, 2].map(i => birchVariant(2000 + i * 31));
  const mats = materials(), imp = impostorMaterials();
  // Crown width matches the near pine (whorls reach ~3.5 m from the trunk), so the
  // distant canopy closes into a forest mass instead of separate dots.
  const pineImpostor = impostorGeometry(8.5, 15, .74, 6.6), birchImpostor = impostorGeometry(6.4, 11.5, .7, 5.2);
  const youngImpostor = impostorGeometry(5.4, 7.2, .3, 3.2);
  // One crown geometry for all garden trees and shrubs (a shrub is a squashed, sunk instance):
  // one leaf draw per chunk and shadow cascade.
  const gardenCrown = trees.some(t => t.garden) ? gardenCrownVariant(4000) : null;
  const gardenImpostor = impostorGeometry(3.6, 4.4, .7, 3);
  const chunks = new Map(), beltChunks = new Map(), groveChunks = new Map(), gardenChunks = new Map();
  const spruces = [];
  trees.forEach((t, i) => {
    if (t.spruce) { spruces.push(t); return; }
    if (t.garden) {
      const key = `${Math.floor(t.x / CHUNK)},${Math.floor(t.z / CHUNK)}`;
      let list = gardenChunks.get(key); if (!list) gardenChunks.set(key, list = []);
      if (t.bush) { t.sy = 1.15; t.dy = -.18; t.scale *= .36; }
      else if (t.shrub) { t.sy = .55; t.dy = -.3; t.scale *= .72; }
      list.push(t); return;
    }
    if (t.grove) {
      const key = `${Math.floor(t.x / CHUNK)},${Math.floor(t.z / CHUNK)}`;
      let list = groveChunks.get(key); if (!list) groveChunks.set(key, list = []);
      t.variant = i % youngPines.length; list.push(t); return;
    }
    if (t.belt) {
      // Belt trees stand 200+ m off the street: impostors only, in large chunks (few draws).
      const key = `${Math.floor(t.x / 800)},${Math.floor(t.z / 800)}`;
      let list = beltChunks.get(key); if (!list) beltChunks.set(key, list = []);
      list.push(t); return;
    }
    const key = `${Math.floor(t.x / CHUNK)},${Math.floor(t.z / CHUNK)}`;
    let list = chunks.get(key); if (!list) chunks.set(key, list = []);
    t.variant = t.birch ? i % birches.length : i % pines.length;
    list.push(t);
  });
  const group = new THREE.Group(), dummy = new THREE.Object3D();
  const makeMesh = (geometry, material, list, centre, shadow = true) => {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((t, i) => {
      dummy.position.set(t.x - centre.x, t.y - .15 + (t.dy ?? 0), t.z - centre.z);
      const squash = .85 + ((t.angle * 7.31) % 1) * .3;
      dummy.scale.set(t.scale * squash, t.scale * (t.sy ?? 1), t.scale * squash); dummy.rotation.set(0, t.angle, 0); dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    return mesh;
  };
  // Chunk LODs grouped into super-chunks; farLevel(list, centre) builds the batched impostor level.
  const superLods = (chunkMap, nearDistance, build, farLevel) => {
    const supers = new Map();
    for (const [key, list] of chunkMap) {
      const [cx, cz] = key.split(',').map(Number);
      const sk = `${Math.floor(cx / SUPER)},${Math.floor(cz / SUPER)}`;
      let s = supers.get(sk); if (!s) supers.set(sk, s = []);
      s.push({ cx, cz, list });
    }
    for (const [sk, members] of supers) {
      const [sx, sz] = sk.split(',').map(Number);
      const superCentre = new THREE.Vector3((sx + .5) * SUPER * CHUNK, 0, (sz + .5) * SUPER * CHUNK);
      const close = new THREE.Group();
      close.position.copy(superCentre).negate();
      for (const { cx, cz, list } of members) {
        const centre = new THREE.Vector3((cx + .5) * CHUNK, 0, (cz + .5) * CHUNK);
        const { near, far } = build(list, centre);
        const lod = new THREE.LOD();
        lod.position.copy(centre);
        lod.addLevel(near, 0); lod.addLevel(far, nearDistance);
        close.add(lod);
      }
      const lod = new THREE.LOD();
      lod.position.copy(superCentre);
      lod.addLevel(close, 0);
      lod.addLevel(farLevel(members.flatMap(m => m.list), superCentre), nearDistance + SUPER_REACH);
      group.add(lod);
    }
  };
  const forestFar = (list, centre) => {
    const far = new THREE.Group();
    const farPines = list.filter(t => !t.birch), farBirches = list.filter(t => t.birch);
    if (farPines.length) far.add(makeMesh(pineImpostor, imp.pine, farPines, centre, false));
    if (farBirches.length) far.add(makeMesh(birchImpostor, imp.birch, farBirches, centre, false));
    return far;
  };
  superLods(chunks, NEAR_DISTANCE, (list, centre) => {
    const near = new THREE.Group();
    pines.forEach((v, vi) => {
      const sub = list.filter(t => !t.birch && t.variant === vi);
      if (!sub.length) return;
      near.add(makeMesh(v.bark, mats.pineBark, sub, centre), makeMesh(v.crown, mats.needles, sub, centre));
    });
    birches.forEach((v, vi) => {
      const sub = list.filter(t => t.birch && t.variant === vi);
      if (!sub.length) return;
      near.add(makeMesh(v.bark, mats.birch, sub, centre), season.summer ? makeMesh(v.leaves, mats.leaves, sub, centre, false) : makeMesh(v.haze, mats.haze, sub, centre, false));
    });
    return { near, far: forestFar(list, centre) };
  }, forestFar);
  // Groves: real young pines near the camera, one impostor draw per chunk beyond GROVE_NEAR.
  const groveFar = (list, centre) => makeMesh(youngImpostor, imp.young, list, centre, false);
  superLods(groveChunks, GROVE_NEAR, (list, centre) => {
    const near = new THREE.Group();
    youngPines.forEach((v, vi) => {
      // Saplings (small instances in the thickets) stand in their neighbours' shade: no shadow
      // casting for them, which halves the grove cost in the shadow cascades.
      for (const cast of [true, false]) {
        const sub = list.filter(t => t.variant === vi && (t.scale >= .6) === cast);
        if (sub.length) near.add(makeMesh(v.bark, mats.youngBark, sub, centre, cast), makeMesh(v.crown, mats.youngNeedles, sub, centre, cast));
      }
    });
    return { near, far: groveFar(list, centre) };
  }, groveFar);
  // Garden crowns: leaf cards near, one small impostor draw beyond NEAR_DISTANCE.
  const gardenFar = (list, centre) => makeMesh(gardenImpostor, imp.birch, list, centre, false);
  superLods(gardenChunks, NEAR_DISTANCE, (list, centre) => {
    const near = new THREE.Group();
    near.add(makeMesh(gardenCrown, mats.leaves, list, centre, false));
    return { near, far: gardenFar(list, centre) };
  }, gardenFar);
  // Winter garden trees (yardBuild.js bareGarden): fine branches and twig cards merged per chunk,
  // one draw, no shadow (trunk and limbs cast it from the yard geometry); the bare impostor far off.
  // Kept out of `trees`, so no other tree changes its variant, and the canopy grid is unchanged.
  // Cells of BARE_CELL m: the street's few hundred bare trees in a handful of draws.
  const BARE_CELL = 400, bareChunks = new Map();
  if (mats.bare) for (const t of options.bare || []) {
    const key = `${Math.floor(t.x / BARE_CELL)},${Math.floor(t.z / BARE_CELL)}`;
    let list = bareChunks.get(key); if (!list) bareChunks.set(key, list = []);
    list.push(t);
  }
  const bareFar = (list, centre) => makeMesh(gardenImpostor, imp.bare, list.map(t => {
    const f = { ...t.far, y: t.far.y + .15 };
    if (f.bush) { f.sy = 1.15; f.dy = -.18; f.scale *= .36; } else if (f.shrub) { f.sy = .55; f.dy = -.3; f.scale *= .72; }
    return f;
  }), centre, false);
  const bareNear = (list, centre) => {
    let n = 0;
    for (const t of list) n += t.fine.pos.length;
    const pos = new Float32Array(n), nor = new Float32Array(n), col = new Float32Array(n), uvs = new Float32Array(n / 3 * 2);
    let o = 0, ou = 0;
    for (const t of list) {
      const f = t.fine;
      for (let i = 0; i < f.pos.length; i += 3) { pos[o + i] = f.pos[i] - centre.x; pos[o + i + 1] = f.pos[i + 1]; pos[o + i + 2] = f.pos[i + 2] - centre.z; }
      nor.set(f.nor, o); col.set(f.col, o); uvs.set(f.uv, ou);
      o += f.pos.length; ou += f.uv.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.computeBoundingSphere();
    const near = new THREE.Mesh(g, mats.bare);
    near.castShadow = false; near.receiveShadow = true; near.name = 'bare garden trees';
    return near;
  };
  for (const [key, list] of bareChunks) {
    const [cx, cz] = key.split(',').map(Number);
    const centre = new THREE.Vector3((cx + .5) * BARE_CELL, 0, (cz + .5) * BARE_CELL);
    const lod = new THREE.LOD();
    lod.position.copy(centre);
    lod.addLevel(bareNear(list, centre), 0);
    lod.addLevel(bareFar(list, centre), NEAR_DISTANCE + BARE_CELL / 2);
    group.add(lod);
  }
  // Passport spruces (a handful): real geometry at any distance, one bark + one crown draw.
  if (spruces.length) {
    // One variant per crown base: a passport liftM (lower branches gone) raises the crown.
    const byBase = new Map(), o = new THREE.Vector3();
    for (const t of spruces) {
      // Tufts droop ~1 m (model units) below their branch: start the whorls that much higher
      // so the lowest needles end near liftM.
      const base = t.lift ? Math.round((t.lift / t.scale + 1) * 10) / 10 : .5;
      const key = `${base}|${t.crownWidth ?? 1}`;
      if (!byBase.has(key)) byBase.set(key, []);
      byBase.get(key).push(t);
    }
    for (const [key, list] of byBase) {
      const [base, width] = key.split('|').map(Number);
      const v = spruceVariant(5100, base, width);
      group.add(makeMesh(v.bark, mats.youngBark, list, o), makeMesh(v.crown, mats.spruceNeedles, list, o));
    }
  }
  for (const [key, list] of beltChunks) {
    const [cx, cz] = key.split(',').map(Number);
    const centre = new THREE.Vector3((cx + .5) * 800, 0, (cz + .5) * 800);
    const holder = new THREE.Group(); holder.position.copy(centre);
    const bp = list.filter(t => !t.birch), bb = list.filter(t => t.birch);
    if (bp.length) holder.add(makeMesh(pineImpostor, imp.pine, bp, centre, false));
    if (bb.length) holder.add(makeMesh(birchImpostor, imp.birch, bb, centre, false));
    group.add(holder);
  }
  if (options.grass !== false) group.add(createGrass({ plots, buildings, ground, lines: wayLines(features, meta), nearPath, meadow, groundMask: options.groundMask }));
  const pineCount = trees.filter(t => !t.birch).length;
  group.name = `${trees.length - pineCount} birches, ${pineCount} ${season.summer ? '' : 'snow-topped '}pines`;
  return group;
}
