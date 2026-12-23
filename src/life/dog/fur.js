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
import { PART } from './model.js';

export const FUR_STRIDE = 16;
export const FUR_OFFSETS = Object.freeze({ furDir: 0, furComb: 4, furTone: 8, furCard: 12 });
// Radius (m, at 0.6 m) of the zone edge the locks break up: 2..4 cm locks reach this far.
export const EDGE_RADIUS = .045;
// Radius (m, at 0.6 m) of the colour blend at zone edges.
export const TONE_RADIUS = .035;
// Shells drawn over the base coat (the base mesh is shell 0): high quality, low (phones). Third round:
// shells again, close enough that no layer shows (high: 1.3 mm apart on the body, 3.2 mm on the
// tail), each a coverage (the share of hair still standing at that height), blended inner to outer in
// one draw (mesh.js). They are transparent, so the GTAO pre-pass skips them; no shadow casting.
// 18 x ~2000 = +36k triangles on high, 6 x ~2000 = +12k on low.
export const FUR_SHELLS = Object.freeze({ high: 18, low: 6 });
// Hair length scale by quality.
export const FUR_SCALE = Object.freeze({ high: 1, low: .85 });
// Hair lengths in metres for a dog 0.6 m tall; scaled with heightM.
export const FUR_LENGTH = Object.freeze({
  body: .023, back: .024, belly: .02, ruff: .04, rump: .012, face: .003, skull: .009, neck: .024,
  jaw: .004, ear: .003, upperLeg: .014, breeches: .04, lowerLeg: .005, tail: .06,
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
