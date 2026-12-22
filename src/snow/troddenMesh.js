// The trodden snow of the street (snow/trodden.js strokes) as one merged mesh of thin strips on the
// drawn ground, one draw, winter only. The shader draws each kind's relief from the strip's own
// coordinates (s along it in metres, v across it -1..1): a footpath pressed a few centimetres in,
// greyer in the middle, boot prints along its edges; tyre tracks with a coarse tread; cloven hoof
// pocks of a cow trail; the paw dots of a dog. The relief bends the normal, so the low sun lights
// the far wall of a print and leaves the near one blue in the sky's light.
import * as THREE from 'three/webgpu';
import {
  attribute, uv, vec2, vec3, float, mix, smoothstep, abs, fract, floor, sin, max, min, step, normalize, positionWorld, cameraPosition,
  fwidth, pow, sign, mx_noise_float,
} from 'three/tsl';
import { decalMaterial, relight, sunShadowed } from './decal.js';
import { fillStrength } from '../village/snowFill.js';
import { KINDS } from './trodden.js';

// Resampled polyline every `step` m: [{ p, t }] with unit tangent t.
function resample(points, step) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const n = Math.max(1, Math.ceil(len / step)), t = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push({ p: [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], t });
  }
  return out;
}

// Geometry of all strokes; height(x, z): the drawn surface there.
export function troddenGeometry(strokes, height, { lift = .02 } = {}) {
  const pos = [], uvs = [], info = [], tan = [], idx = [];
  for (const st of strokes) {
    const step = st.kind === KINDS.cow ? 2 : 1;
    const pts = resample(st.points, step);
    if (pts.length < 2) continue;
    const along = [0];
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i].p[0] - pts[i - 1].p[0], pts[i].p[1] - pts[i - 1].p[1]));
    const total = along[along.length - 1];
    const base = pos.length / 3;
    pts.forEach(({ p, t }, i) => {
      const s = along[i];
      const nx = -t[1], nz = t[0];
      // Two vertices across: the profile is drawn by the shader from v, the strip is flat.
      for (const v of [-1, 1]) {
        const x = p[0] + nx * v * st.width / 2, z = p[1] + nz * v * st.width / 2;
        pos.push(x, height(x, z) + lift, z); uvs.push(s, v); info.push(st.kind, st.seed, st.width, total); tan.push(t[0], t[1]);
      }
      if (i) { const a = base + (i - 1) * 2, b = a + 2; idx.push(a, a + 1, b, a + 1, b + 1, b); } // wound to face up
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('stroke', new THREE.Float32BufferAttribute(info, 4));
  g.setAttribute('along', new THREE.Float32BufferAttribute(tan, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// 1 at x <= a, 0 at x >= b (a < b): a falling smoothstep with ascending edges (GLSL needs e0 < e1).
const fall = (a, b, x) => float(1).sub(smoothstep(a, b, x));
// Cheap hash of a cell and a seed -> 0..1.
const hash = (k, seed) => fract(sin(k.mul(12.9898).add(seed.mul(78.233))).mul(43758.5453));

// Relief (m, negative = pressed in) and compaction (0..1) of a stroke at (s, p): p in metres across.
function relief(kind, seed, W, s, p, detail) {
  const ap = abs(p), ps = sign(p).add(.5).sign();
  // Footpath: pressed in over its core, its two sides wandering on their own (half widths .16 to
  // .38 m for a .85 m strip: the path .35 to .7 m wide, sides not parallel). The rim is at most
  // 2 cm high with a 12 cm slope, broken at .1 to .5 m and missing for about half its length
  // (there the path eases out over 35 cm and shows no wall). Boot prints alternate along it.
  const core0 = W.mul(.5 * .55);
  const core = core0.mul(mix(float(.7), float(1.15), smoothstep(-.35, .35, mx_noise_float(vec2(s.mul(.9), seed.mul(17).add(ps.mul(3.7)))))));
  const rimOn = smoothstep(-.05, .1, mx_noise_float(vec2(s.mul(3.1), seed.mul(13).add(ps.mul(5.3)))).add(mx_noise_float(vec2(s.mul(8.3), seed.mul(5).add(ps))).mul(.5)));
  const pathDip = mix(fall(core.sub(.2), core.add(.15), ap), fall(core.sub(.06), core.add(.06), ap), rimOn);
  const k = floor(s.div(.36)), side = step(.5, fract(k.mul(.5))).mul(2).sub(1);
  const pc = side.mul(core0.mul(.6).add(hash(k, seed).sub(.5).mul(.08)));
  const ds = fract(s.div(.36)).sub(.5).mul(.36), dp = p.sub(pc);
  // A boot: a flat pressed sole (.28 x .1 m) narrower at the waist and a separate heel, short walls.
  const waist = mix(float(.048), float(.056), smoothstep(-.06, .04, ds));
  const sole = fall(.82, 1, pow(pow(abs(dp).div(waist), 2.5).add(pow(abs(ds.sub(.035)).div(.105), 2.5)), .4));
  const heel = fall(.78, 1, pow(pow(abs(dp).div(.045), 2.5).add(pow(abs(ds.add(.1)).div(.042), 2.5)), .4));
  const boot = max(sole, heel.mul(1.15)).mul(step(hash(k.add(17), seed), .75)).mul(detail);
  const pathH = pathDip.mul(-.02).sub(boot.mul(.025));
  const pathC = max(pathDip, boot.mul(.8));
  // Tyre: two stripes .2 m wide 1.5 m apart, a coarse chevron tread.
  const tq = abs(ap.sub(.75));
  // Its walls 10 cm wide, missing where the rim breaks (a gentle 25 cm ease there).
  const stripe = mix(fall(.0, .25, tq), fall(.05, .15, tq), rimOn);
  const tread = step(.5, fract(s.add(tq.mul(.6)).mul(14))).mul(.006).mul(detail);
  const tyreH = stripe.mul(float(-.02).sub(tread));
  // Cow: a trampled middle and cloven hoof pocks (10 cm) in cells along the trail.
  const kc = floor(s.div(.32)), cs = fract(s.div(.32)).sub(.5).mul(.32), cp = p.sub(hash(kc, seed).sub(.5).mul(.3));
  const hoof = fall(.035, .055, vec2(cs, cp).length()).mul(smoothstep(.004, .012, abs(cp))).mul(detail);
  const cowC = fall(.1, .25, ap).mul(.5);
  const cowH = hoof.mul(-.05).sub(cowC.mul(.02));
  // Dog: paw prints (6 cm) every .28 m, alternating a little either side of a wandering line.
  const kd = floor(s.div(.28)), dsd = fract(s.div(.28)).sub(.5).mul(.28), dpd = p.sub(step(.5, fract(kd.mul(.5))).sub(.5).mul(.1));
  const paw = fall(.022, .035, vec2(dsd, dpd).length()).mul(step(hash(kd, seed), .85)).mul(detail);
  const dogH = paw.mul(-.03);
  const isPath = step(kind, float(KINDS.path + .5)), isTyre = step(abs(kind.sub(KINDS.tyre)), float(.5));
  const isCow = step(abs(kind.sub(KINDS.cow)), float(.5)), isDog = step(float(KINDS.dog - .5), kind);
  const h = pathH.mul(isPath).add(tyreH.mul(isTyre)).add(cowH.mul(isCow)).add(dogH.mul(isDog));
  const c = pathC.mul(isPath).add(stripe.mul(isTyre)).add(max(cowC, hoof).mul(isCow)).add(paw.mul(isDog));
  return { h, c };
}

export function troddenMaterial() {
  const m = decalMaterial('trodden snow');
  const info = attribute('stroke', 'vec4'), kind = info.x, seed = info.y, total = info.w;
  const along = attribute('along', 'vec2');
  const s = uv().x;
  // The outline wanders: width +-15 % along the stroke, the ends fade over up to .6 m.
  const wob = sin(s.mul(1.7).add(seed.mul(20))).mul(.5).add(sin(s.mul(4.3).add(seed.mul(7))).mul(.5));
  const W = info.z.mul(wob.mul(.15).add(.85)), p = uv().y.mul(info.z).mul(.5);
  const endLen = total.div(3).min(.6).max(.05);
  const ends = smoothstep(0, endLen, s).mul(smoothstep(0, endLen, total.sub(s)));
  // Prints and tread (centimetres) fade out with the pixel footprint, along and across (at a grazing
  // angle long before 6..14 m), so nothing turns into dots.
  const dist = positionWorld.distance(cameraPosition);
  const fp = max(fwidth(s), fwidth(uv().y).mul(info.z).mul(.5));
  const detail = fall(6, 14, dist).mul(fall(.005, .014, fp));
  const r0 = relief(kind, seed, W, s, p, detail), rs = relief(kind, seed, W, s.add(.012), p, detail), rp = relief(kind, seed, W, s, p.add(.012), detail);
  // The relief's light (slopes of a few centimetres) only within about 18 m; further off the
  // pressed snow's grey alone, so the thin walls do not alias.
  const near = min(fall(6, 18, dist), fall(.012, .03, fp));
  const dhs = rs.h.sub(r0.h).div(.012).mul(near), dhp = rp.h.sub(r0.h).div(.012).mul(near);
  const T = vec3(along.x, 0, along.y), B = vec3(along.y.negate(), 0, along.x);
  const nWorld = normalize(vec3(0, 1, 0).sub(T.mul(dhs)).sub(B.mul(dhp)));
  // Pressed snow is greyer and a touch brown in the middle of a path (sand, grime); tyre tracks a
  // little polished and grey.
  const isTyre = step(abs(kind.sub(KINDS.tyre)), float(.5));
  // Far off the pressed share is the stroke's smooth mean across (no thin edges to alias). A
  // footpath reads at first glance from the street: its trodden middle 8 to 12 L darker than the
  // snow beside it in the sun, 5 to 8 in the shade (one factor, the L scale does the rest); the
  // snow between a pair of tyre tracks a little trodden too.
  const isPath = step(kind, float(KINDS.path + .5));
  const cFar = fall(.2, .9, abs(uv().y)).mul(mix(mix(float(.55), float(.6), isTyre), float(.9), isPath));
  const between = isTyre.mul(fall(.35, .6, abs(abs(uv().y).mul(info.z).mul(.5)))).mul(.45);
  // The tone curve flattens the sunlit snow's highlights: the same L step needs a deeper factor in
  // the sun (shadow map, decal.js) than in the shade.
  const sunny = sunShadowed().mul(min(fillStrength.mul(2), float(1)));
  // Measured in the sun at .5 / .68: path 2.6 L, tyre 5.4 L; asked: drives 8 to 11, footpaths 6 to
  // 9. The tone curve's shoulder roughly halves the step, so the sunlit factors go about twice as deep.
  const pathTint = mix(vec3(.68, .675, .68), vec3(.3, .295, .3), sunny), tyreTint = mix(vec3(.76, .76, .78), vec3(.46, .46, .48), sunny);
  const tint = mix(mix(vec3(.8, .79, .79), tyreTint, isTyre), pathTint, isPath);
  const grey = mix(vec3(1), tint, max(mix(cFar, r0.c, near), between).mul(.95));
  m.colorNode = relight(nWorld, grey);
  // Faded out across the strip's last fifth, so its edge is never a line.
  m.opacityNode = fall(W.div(info.z).sub(.2), W.div(info.z), abs(uv().y)).mul(ends);
  return m;
}

export function createTroddenMesh(strokes, height) {
  const mesh = new THREE.Mesh(troddenGeometry(strokes, height), troddenMaterial());
  mesh.name = 'trodden snow (paths, gate tracks, trails)';
  mesh.receiveShadow = true;
  mesh.renderOrder = -1.2;
  return mesh;
}

// Gates of the main-street plots on each main way (a gate goes to its nearest way).
export function gatesOnWays(plots, ways, streetGates) {
  const best = new Map();
  ways.forEach((points, w) => {
    for (const g of streetGates(plots, points)) {
      const key = `${g.plot}:${g.x.toFixed(2)}:${g.z.toFixed(2)}`, old = best.get(key);
      if (!old || g.dist < old.dist) best.set(key, { ...g, way: w });
    }
  });
  return [...best.values()];
}
