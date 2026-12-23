// Shell fur of the player dog: per-vertex hair data for the coat shells drawn in mesh.js. Pure, no
// three.js. Rest pose of model.js / glb.js (facing -Z, +X right, ground y = 0, legs straight down).
// Per vertex two vec4 (one interleaved buffer, FUR_STRIDE):
//   furDir  xyz: shell direction, the vertex normal averaged over every vertex of the same part at
//                the same place (flat or split normals would tear the shells apart), w: hair length (m);
//   furComb xyz: the way the hair lies (unit, in the surface plane): towards the tail on the body and
//                the head, down on the ruff, the legs and the tail, up the ears; w: bend (0..1);
//   furTone rgb: the coat colour averaged over TONE_RADIUS on the same part (equal to the vertex
//                colour inside a zone, a blend at a zone edge: strands pick between the two, so a
//                painted edge becomes a hair-scale transition), w: 0.
// Lengths: a dense winter coat, long on the ruff, the back, the breeches and the tail; short on the
// face, ears and legs; none on the paws, the nose and the eyes (the darkest vertex colours).
import { PART, VERTEX_STRIDE, VERTEX_OFFSETS } from './model.js';
import { randomGenerator } from '../../geo.js';

export const FUR_STRIDE = 16;
export const FUR_OFFSETS = Object.freeze({ furDir: 0, furComb: 4, furTone: 8, furCard: 12 });
// Radius (m, at 0.6 m) of the zone edge the locks break up: 2..4 cm locks reach this far.
export const EDGE_RADIUS = .045;
// Radius (m, at 0.6 m) of the colour blend at zone edges.
export const TONE_RADIUS = .035;
// Shells drawn over the base coat (the base mesh is shell 0): high quality, low (phones). None since
// the polish round: at game distance shells either alias (5 mm strands) or show their layers edge-on
// as a stepped outline (2 cm locks); the player keeps the lock shading of the base mesh. The shell
// path stays in mesh.js (furShells). Budget if turned on: high draws them twice (scene and the GTAO
// pre-pass), 7 x ~2000 x 2 stays under +30k triangles, low 4 under +10k.
export const FUR_SHELLS = Object.freeze({ high: 0, low: 0 });
// Hair length scale by quality: four shells stay dense only over shorter hair.
export const FUR_SCALE = Object.freeze({ high: 1, low: .75 });
// Hair lengths in metres for a dog 0.6 m tall; scaled with heightM.
export const FUR_LENGTH = Object.freeze({
  body: .03, back: .034, belly: .018, ruff: .046, rump: .012, face: .004, skull: .012, neck: .024,
  jaw: .004, ear: .003, upperLeg: .012, breeches: .034, lowerLeg: .006, tail: .05,
});
// Vertex colours darker than this (linear luminance) are the nose and the eyes: no hair.
export const BARE_LUMA = .03;
// Paws: no hair below this height (m, at 0.6 m), full leg hair from PAW_TOP.
export const PAW = Object.freeze({ bottom: .045, top: .075 });

const LEGS = new Set([PART.legFLu, PART.legFLl, PART.legFRu, PART.legFRl, PART.legHLu, PART.legHLl, PART.legHRu, PART.legHRl]);
const LOWER = new Set([PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl]);
const HIND_UPPER = new Set([PART.legHLu, PART.legHRu]);

const smooth = (e0, e1, v) => { const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const luma = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;

// Hair length (m, at 0.6 m tall) at a rest-pose point p with smooth normal n.
export function hairLength(part, p, n, color, k = 1) {
  if (luma(color[0], color[1], color[2]) < BARE_LUMA) return 0;
  const L = FUR_LENGTH, y = p[1] / k, z = p[2] / k;
  if (part === PART.body) {
    // Ruff: the front of the trunk and the neck, longest on the throat and the crest.
    const ruff = smooth(-.12, -.3, z) * smooth(.38, .5, y);
    const top = smooth(.2, .8, n[1]), belly = smooth(-.3, -.8, n[1]);
    const coat = lerp(lerp(L.body, L.back, top), L.belly, belly);
    // Under the tail ring: short, or the back hair pokes through the light tail.
    const rump = smooth(.1, .2, z) * smooth(.1, .5, n[1]);
    return lerp(lerp(coat, L.ruff, ruff), L.rump, rump);
  }
  if (part === PART.head) {
    // Short on the muzzle and the face, longer over the skull and the back of the neck.
    const skull = smooth(-.52, -.42, z), neck = smooth(-.42, -.33, z);
    return lerp(lerp(L.face, L.skull, skull), L.neck, neck);
  }
  if (part === PART.jaw) return L.jaw;
  if (part === PART.earL || part === PART.earR) return L.ear;
  if (part === PART.tail) return L.tail;
  if (LEGS.has(part)) {
    if (LOWER.has(part)) return L.lowerLeg * smooth(PAW.bottom, PAW.top, y);
    // Breeches: the back of the hind thighs.
    if (HIND_UPPER.has(part)) return lerp(L.upperLeg, L.breeches, smooth(-.1, .5, n[2]) * smooth(.24, .36, y));
    return L.upperLeg;
  }
  return 0;
}

// The way the hair lies before projection into the surface plane, and how much it bends.
function lie(part, p, k) {
  const y = p[1] / k, z = p[2] / k;
  if (part === PART.body) {
    const ruff = smooth(-.12, -.3, z) * smooth(.38, .5, y);
    return [[0, lerp(-.45, -1, ruff), lerp(1, .35, ruff)], .55];
  }
  if (part === PART.head || part === PART.jaw) return [[0, -.25, 1], .35];
  if (part === PART.earL || part === PART.earR) return [[0, 1, .2], .2];
  if (part === PART.tail) return [[0, -1, .3], .5];
  return [[0, -1, .05], .35];
}

function tangent(dir, n) {
  const d = dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2];
  let t = [dir[0] - n[0] * d, dir[1] - n[1] * d, dir[2] - n[2] * d];
  let l = Math.hypot(...t);
  if (l < 1e-4) { t = Math.abs(n[1]) < .9 ? [-n[2], 0, n[0]] : [1, 0, 0]; l = Math.hypot(...t); }
  return t.map(v => v / l);
}

// geometry: packGeometry() result (position, normal, color, part per vertex); dog: validated params;
// scale: hair length scale (FUR_SCALE). Returns { array: Float32Array(vertices * FUR_STRIDE), maxLength }.
export function buildFurAttributes(geometry, dog = { heightM: .6 }, { scale = 1 } = {}) {
  const { position, normal, color, part, vertices } = geometry;
  const k = (dog.heightM ?? .6) / .6;
  // Smooth shell directions: sum the normals of every vertex of a part at one place.
  const key = i => `${part[i]}|${Math.round(position[i * 3] * 2e3)},${Math.round(position[i * 3 + 1] * 2e3)},${Math.round(position[i * 3 + 2] * 2e3)}`;
  const sums = new Map();
  for (let i = 0; i < vertices; i++) {
    const id = key(i), s = sums.get(id) ?? [0, 0, 0];
    for (let c = 0; c < 3; c++) s[c] += normal[i * 3 + c];
    sums.set(id, s);
  }
  // Unique places per part with their colour, for the zone-edge tone.
  const places = new Map();
  for (let i = 0; i < vertices; i++) {
    const id = key(i);
    if (!places.has(id)) places.set(id, { part: part[i], p: [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]], c: [0, 0, 0], n: 0 });
    const e = places.get(id);
    for (let c = 0; c < 3; c++) e.c[c] += color[i * 3 + c];
    e.n++;
  }
  const byPart = new Map();
  for (const e of places.values()) {
    e.c = e.c.map(v => v / e.n);
    if (!byPart.has(e.part)) byPart.set(e.part, []);
    byPart.get(e.part).push(e);
  }
  const r = TONE_RADIUS * k, tones = new Map(), edges = new Map(), re = EDGE_RADIUS * k;
  for (const [id, e] of places) {
    let dark = e.c, light = e.c;
    for (const o of byPart.get(e.part)) {
      const d2 = (o.p[0] - e.p[0]) ** 2 + (o.p[1] - e.p[1]) ** 2 + (o.p[2] - e.p[2]) ** 2;
      if (d2 > re * re || luma(...o.c) < BARE_LUMA) continue;
      if (luma(...o.c) < luma(...dark)) dark = o.c;
      if (luma(...o.c) > luma(...light)) light = o.c;
    }
    edges.set(id, [dark, light]);
  }
  for (const [id, e] of places) {
    const t = [0, 0, 0];
    let w = 0;
    for (const o of byPart.get(e.part)) {
      const d2 = (o.p[0] - e.p[0]) ** 2 + (o.p[1] - e.p[1]) ** 2 + (o.p[2] - e.p[2]) ** 2;
      if (d2 > r * r) continue;
      const wi = 1 - d2 / (r * r);
      for (let c = 0; c < 3; c++) t[c] += o.c[c] * wi;
      w += wi;
    }
    tones.set(id, t.map(v => v / w));
  }
  const smoothNormal = i => {
    const s = sums.get(key(i)), l = Math.hypot(...s);
    return l > 1e-6 ? s.map(v => v / l) : [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
  };
  // One length per place, the shortest of its vertices (a bare colour wins), so shells never tear.
  const lengths = new Map();
  for (let i = 0; i < vertices; i++) {
    const p = [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
    const l = hairLength(part[i], p, smoothNormal(i), [color[i * 3], color[i * 3 + 1], color[i * 3 + 2]], k) * k * scale;
    lengths.set(key(i), Math.min(lengths.get(key(i)) ?? Infinity, l));
  }
  const array = new Float32Array(vertices * FUR_STRIDE);
  let maxLength = 0;
  for (let i = 0; i < vertices; i++) {
    const n = smoothNormal(i), p = [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
    const len = lengths.get(key(i));
    const [dir, bend] = lie(part[i], p, k), comb = tangent(dir, n);
    const o = i * FUR_STRIDE;
    array[o] = n[0]; array[o + 1] = n[1]; array[o + 2] = n[2]; array[o + 3] = len;
    array[o + 4] = comb[0]; array[o + 5] = comb[1]; array[o + 6] = comb[2]; array[o + 7] = bend;
    // Bare places (nose, eyes, paws) keep their own colour.
    const tone = len > 0 ? tones.get(key(i)) : [color[i * 3], color[i * 3 + 1], color[i * 3 + 2]];
    array[o + 8] = tone[0]; array[o + 9] = tone[1]; array[o + 10] = tone[2];
    const [dark, light] = len > 0 ? edges.get(key(i)) : [tone, tone];
    array[o + 11] = luma(...dark); array[o + 15] = luma(...light);
    maxLength = Math.max(maxLength, len);
  }
  return { array, maxLength };
}

// Shell fractions 1/n .. 1 (the base coat is 0).
export function shellHeights(n) {
  return Array.from({ length: n }, (_, i) => (i + 1) / n);
}

// Rest-pose offset of a shell vertex at height h (0..1): along the smooth normal, bending along
// the comb with h squared (the hair lies down towards its tip). Mirrors the TSL in mesh.js.
export function shellOffset(fur, i, h) {
  const o = i * FUR_STRIDE, len = fur[o + 3], bend = fur[o + 7] * h * h;
  return [0, 1, 2].map(c => (fur[o + c] * h + fur[o + 4 + c] * bend) * len);
}

// Hair cards: the fuzz along the outline of the winter coat, the way games draw fur fins. Small
// alpha-tested quads whose root edge lies in the skin along a surface tangent at a random yaw and
// whose hairs stand out of the coat (lifted towards the normal, leaning along the comb). mesh.js
// shows a card only where the skin under its root turns away from the eye (|n.v| under .22 full,
// gone above .5, hair by hair), so the middle of the body and of the tail shows the skin's own coat
// and only the outline is fuzz. One-sided in geometry with the skin's smooth normal; the dog's
// material is double-sided when it has cards. They carry the part and the joints of the skin under
// their root, so every rig motion moves them with the body. Lengths by region (cardLength): tail
// 4.5..6.5 cm, breeches 4..5, ruff 3..4, belly line 2, back 1..1.5 (at 0.6 m tall).
export const CARD = Object.freeze({
  // Cards per dog by quality.
  count: Object.freeze({ high: 600, low: 500 }),
  // Card width (m, at 0.6 m tall, along the root edge), tail cards wider.
  width: .026, tailWidth: .032,
  // Card lengths (m, at 0.6 m tall): [min, max] by region.
  tail: Object.freeze([.045, .065]), breeches: Object.freeze([.04, .05]), ruff: Object.freeze([.03, .04]),
  belly: Object.freeze([.02, .022]), back: Object.freeze([.01, .015]), side: Object.freeze([.012, .016]),
  elbow: Object.freeze([.018, .022]), neck: Object.freeze([.012, .015]),
  // Lift of the hairs off the coat towards the normal (rad): body, tail.
  lift: Object.freeze([.75, 1.25]), tailLift: Object.freeze([.6, 1.2]),
  // Hair length (m, at 0.6 m) from which a place gets cards (none below the first, full from the second).
  from: Object.freeze([.012, .026]),
  // Relative card density on the tail, and on the trunk's flanks against its outline lines.
  tailDensity: 3.6, flank: .2,
  // Elbow: the back of the upper forelegs, hair length (m, at 0.6 m) for the cards.
  elbowHair: .028,
  // Root edge sunk into the coat (m, at 0.6 m), so no card floats.
  sink: .003,
});
// Picture columns side by side in the card picture (u 1/8..1, u < 1/16 is the stroke picture's
// solid strip): each a different set of hairs, so neighbouring cards differ.
export const CARD_LOCKS = 1;
export const CARD_U0 = 1 / 8;
// Hairs in one card picture column, and their width at the root (mm on a card CARD.width wide).
export const CARD_HAIRS = Object.freeze([45, 70]);
export const CARD_HAIR_MM = Object.freeze([.8, 1.4]);

const FRONT_UPPER = new Set([PART.legFLu, PART.legFRu]);
const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};

// Hair length (m, at 0.6 m) that decides where cards grow: the coat's hair length, plus the elbow
// tuft; 0 where no card grows.
export function cardHair(part, p, n, length, k = 1) {
  if (part === PART.tail) return length > 0 ? CARD.tail[0] : 0;
  if (FRONT_UPPER.has(part) && length > 0) return Math.max(length, CARD.elbowHair * smooth(.1, .6, n[2]) * smooth(.3, .4, p[1] / k));
  return length;
}

// Card length (m, at 0.6 m) at a rest-pose place by region; t (0..1) picks within the range.
export function cardLength(part, p, n, t, k = 1) {
  const at = r => lerp(r[0], r[1], t);
  if (part === PART.tail) return at(CARD.tail);
  if (part === PART.body) {
    const ruff = smooth(-.12, -.3, p[2] / k) * smooth(.38, .5, p[1] / k);
    const top = smooth(.45, .8, n[1]), belly = smooth(-.35, -.7, n[1]);
    return lerp(lerp(lerp(at(CARD.side), at(CARD.back), top), at(CARD.belly), belly), at(CARD.ruff), ruff);
  }
  if (HIND_UPPER.has(part)) return lerp(at(CARD.side), at(CARD.breeches), smooth(-.1, .5, n[2]) * smooth(.24, .36, p[1] / k));
  if (FRONT_UPPER.has(part)) return at(CARD.elbow);
  return at(CARD.neck);
}

// Card density weight (per m² of skin) of a hair length at a rest-pose place: on the trunk most on
// the lines that make the outline from the side (back, belly line, ruff), CARD.flank on the flanks.
export function cardDensity(part, hair, p = [0, 0, 0], n = [0, 1, 0], k = 1) {
  const base = smooth(CARD.from[0], CARD.from[1], hair);
  if (part === PART.tail) return base * CARD.tailDensity;
  if (part !== PART.body) return base;
  const ruff = smooth(-.12, -.3, p[2] / k) * smooth(.38, .5, p[1] / k);
  const line = Math.max(smooth(.45, .8, n[1]), smooth(-.35, -.7, n[1]), ruff);
  return base * (CARD.flank + (1 - CARD.flank) * line);
}

// The hair picture of a card (strokeLevels input): CARD_LOCKS columns side by side on u 1/8..1,
// roots at y = 0 (rows bottom-up). A column: CARD_HAIRS single hairs in 5..8 loose bunches, roots
// spread over the whole column (a dense base that joins the skin), each running to a point (four
// segments narrowing to .15 of the root width) at .5..1 of the height, slightly curved, drawn
// towards its bunch's tip. Root width CARD_HAIR_MM on a card CARD.width wide. R: tone 200..255;
// G: the hair's rank 0..1 (mesh.js lets hairs go in rank order as a card turns to face the eye).
// One group per hair, so smaller mip levels keep the longest and thickest.
export function hairCardStrokes(S, random) {
  const strokes = [], groups = [], col = (S * (1 - CARD_U0)) / CARD_LOCKS, x00 = S * CARD_U0;
  const perMm = col / (CARD.width * 1000), segs = 4;
  for (let l = 0; l < CARD_LOCKS; l++) {
    const left = x00 + col * l + 2, right = x00 + col * (l + 1) - 2;
    const bunches = Array.from({ length: 5 + Math.floor(random() * 4) }, () => ({
      x: left + 6 + random() * (right - left - 12), shift: (random() - .5) * col * .3, curve: (random() - .5) * col * .14,
    }));
    const n = CARD_HAIRS[0] + Math.floor(random() * (CARD_HAIRS[1] - CARD_HAIRS[0] + 1));
    for (let h = 0; h < n; h++) {
      const id = groups.length, b = bunches[Math.floor(random() * bunches.length)];
      const x0 = Math.max(left, Math.min(right, b.x + (random() - .5) * col * .55)), y0 = random() * S * .03;
      const reach = .5 + .5 * Math.sqrt(random()), len = S * reach - y0;
      const pull = .08 + .27 * random(), tipX = x0 + (b.x + b.shift - x0) * pull;
      const curve = b.curve * (.6 + .8 * random()), wr = perMm * (CARD_HAIR_MM[0] + (CARD_HAIR_MM[1] - CARD_HAIR_MM[0]) * random());
      const tone = 200 + random() * 55, rank = random();
      let x = x0, y = y0, size = 0;
      for (let s = 0; s < segs; s++) {
        const t = (s + 1) / segs;
        const nx = Math.max(left, Math.min(right, x0 + (tipX - x0) * t + curve * t * t)), ny = Math.min(S - 2, y0 + len * t);
        const w = wr * (1 - .85 * (s + .5) / segs);
        strokes.push({ x0: x, y0: y, x1: nx, y1: ny, w, r: tone, g: rank * 255, group: id });
        size += w * Math.hypot(nx - x, ny - y);
        x = nx; y = ny;
      }
      groups.push({ id, size, parent: -1 });
    }
  }
  return { strokes, groups };
}

// Hair cards on a dog geometry (packGeometry layout) with its fur attributes (buildFurAttributes):
// -> { interleaved (VERTEX_STRIDE floats a vertex), fur (FUR_STRIDE), vertices, cards }. Pure and
// seeded: the same geometry gives the same cards. Two triangles a card.
export function buildHairCards(geometry, fur, dog = { heightM: .6 }, { count = CARD.count.high, seed = 1, scale = 1 } = {}) {
  const { position, color, part, vertices } = geometry, interleaved = geometry.interleaved;
  const k = (dog.heightM ?? .6) / .6, random = randomGenerator(seed * 7919 + 13);
  const get = (arr, i, stride, off) => [arr[i * stride + off], arr[i * stride + off + 1], arr[i * stride + off + 2]];
  // Triangle weights: area x density of the card hair at its middle.
  const tris = vertices / 3, weights = new Float64Array(tris);
  let total = 0;
  for (let t = 0; t < tris; t++) {
    const a = get(position, t * 3, 3, 0), b = get(position, t * 3 + 1, 3, 0), c = get(position, t * 3 + 2, 3, 0);
    const area = Math.hypot(...v3.cross(v3.sub(b, a), v3.sub(c, a))) / 2;
    let h = 0, nn = [0, 0, 0], pp = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      const i = t * 3 + j;
      h += fur[i * FUR_STRIDE + 3] / 3; nn = v3.add(nn, get(fur, i, FUR_STRIDE, 0)); pp = v3.add(pp, get(position, i, 3, 0));
    }
    const p0 = part[t * 3], hair = cardHair(p0, v3.mul(pp, 1 / 3), v3.norm(nn), h / (k * scale), k);
    // A bare corner (nose, eye, paw) keeps the whole triangle bare.
    const bare = [0, 1, 2].some(j => fur[(t * 3 + j) * FUR_STRIDE + 3] <= 0);
    weights[t] = bare ? 0 : area * cardDensity(p0, hair, v3.mul(pp, 1 / 3), v3.norm(nn), k);
    total += weights[t];
  }
  const cdf = new Float64Array(tris);
  let acc = 0;
  for (let t = 0; t < tris; t++) { acc += weights[t]; cdf[t] = acc / (total || 1); }
  const pick = r => { let lo = 0, hi = tris - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < r) lo = m + 1; else hi = m; } return lo; };
  const n = total > 0 ? count : 0, perCard = 6;
  const out = new Float32Array(n * perCard * VERTEX_STRIDE), outFur = new Float32Array(n * perCard * FUR_STRIDE);
  const P = VERTEX_OFFSETS.position[0], N = VERTEX_OFFSETS.normal[0], C = VERTEX_OFFSETS.color[0];
  const PA = VERTEX_OFFSETS.part[0], PV = VERTEX_OFFSETS.pivot[0], PV2 = VERTEX_OFFSETS.pivot2[0];
  let v = 0;
  for (let c = 0; c < n; c++) {
    const t = pick(random());
    // Uniform point in the triangle.
    let r1 = random(), r2 = random();
    if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
    const w = [1 - r1 - r2, r1, r2], ids = [t * 3, t * 3 + 1, t * 3 + 2];
    const mix3 = (arr, stride, off) => [0, 1, 2].map(ch => w[0] * arr[ids[0] * stride + off + ch] + w[1] * arr[ids[1] * stride + off + ch] + w[2] * arr[ids[2] * stride + off + ch]);
    const p = mix3(position, 3, 0), nrm = v3.norm(mix3(fur, FUR_STRIDE, 0)), comb0 = mix3(fur, FUR_STRIDE, 4);
    const tone = mix3(fur, FUR_STRIDE, 8), col = mix3(color, 3, 0);
    const mix1 = off => w[0] * fur[ids[0] * FUR_STRIDE + off] + w[1] * fur[ids[1] * FUR_STRIDE + off] + w[2] * fur[ids[2] * FUR_STRIDE + off];
    const darkL = mix1(11), lightL = mix1(15);
    const hairLen = w[0] * fur[ids[0] * FUR_STRIDE + 3] + w[1] * fur[ids[1] * FUR_STRIDE + 3] + w[2] * fur[ids[2] * FUR_STRIDE + 3];
    // Joints of the corner nearest to the root.
    const near = ids[w.indexOf(Math.max(...w))], pa = part[near];
    const tail = pa === PART.tail;
    // Card axes: the root edge s along a surface tangent at a random yaw (the outline is fuzz from
    // any side), the hairs d stand out of the coat, leaning along the comb.
    const comb = Math.hypot(...comb0) > 1e-4 ? v3.norm(comb0) : v3.norm(v3.cross(nrm, [1, 0, 0]));
    const [l0, l1] = tail ? CARD.tailLift : CARD.lift, lift = l0 + (l1 - l0) * random();
    const d = v3.norm(v3.add(v3.mul(comb, Math.cos(lift)), v3.mul(nrm, Math.sin(lift))));
    const side = v3.norm(v3.cross(nrm, comb)), yaw = random() * Math.PI;
    const s = v3.norm(v3.add(v3.mul(comb, Math.cos(yaw)), v3.mul(side, Math.sin(yaw))));
    const length = cardLength(pa, v3.mul(p, 1 / k), nrm, random()) * k * scale ** .5;
    const width = (tail ? CARD.tailWidth : CARD.width) * k * scale ** .5 * (.85 + .3 * random());
    const root = v3.sub(p, v3.mul(nrm, CARD.sink * k));
    const tip = v3.add(root, v3.mul(d, length));
    const lock = Math.floor(random() * CARD_LOCKS), uw = (1 - CARD_U0) / CARD_LOCKS, flip = random() < .5;
    let u0 = CARD_U0 + uw * lock + uw * .01, u1 = CARD_U0 + uw * (lock + 1) - uw * .01;
    if (flip) [u0, u1] = [u1, u0];
    const half = v3.mul(s, width / 2), tipHalf = v3.mul(s, width * .5);
    const corners = [
      [v3.sub(root, half), u0, 0], [v3.add(root, half), u1, 0],
      [v3.add(tip, tipHalf), u1, 1], [v3.sub(tip, tipHalf), u0, 1],
    ];
    for (const q of [0, 1, 2, 0, 2, 3]) {
      const [pos, u, vv] = corners[q], o = v * VERTEX_STRIDE, f = v * FUR_STRIDE;
      out.set(pos, o + P); out.set(nrm, o + N); out.set(col, o + C);
      out[o + PA] = pa;
      for (let ch = 0; ch < 3; ch++) { out[o + PV + ch] = interleaved[near * VERTEX_STRIDE + PV + ch]; out[o + PV2 + ch] = interleaved[near * VERTEX_STRIDE + PV2 + ch]; }
      outFur.set(nrm, f); outFur[f + 3] = Math.max(hairLen, .004 * k);
      outFur.set(d, f + 4); outFur[f + 7] = 0;
      outFur.set(tone, f + 8); outFur[f + 11] = darkL;
      outFur[f + 12] = u; outFur[f + 13] = vv; outFur[f + 14] = 1; outFur[f + 15] = lightL;
      v++;
    }
  }
  return { interleaved: out, fur: outFur, vertices: v, cards: n };
}
