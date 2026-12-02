// Procedural low-poly laika (flat-shaded, vertex colours) for the life layer. Pure, no three.js.
// Frame: facing -Z, +X right, ground y = 0, legs modelled straight down (the stance angles
// come from the rig at draw time). Every vertex carries `part`, its own joint `pivot` and the
// parent joint `pivot2` (equal to pivot for parts without a parent).
import { hexToLinear } from './params.js';

export const PART = Object.freeze({
  body: 0, head: 1, jaw: 2, earL: 3, earR: 4,
  legFLu: 5, legFLl: 6, legFRu: 7, legFRl: 8, legHLu: 9, legHLl: 10, legHRu: 11, legHRl: 12,
  tail: 13,
});
export const PART_COUNT = 14;
// One interleaved vertex buffer: position 3, normal 3, color 3, part 1, pivot 3, pivot2 3.
export const VERTEX_STRIDE = 16;
export const VERTEX_OFFSETS = Object.freeze({ position: [0, 3], normal: [3, 3], color: [6, 3], part: [9, 1], pivot: [10, 3], pivot2: [13, 3] });
export const BUILD_WIDTH = { lean: .93, medium: 1, stocky: 1.12 };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

export function createPartBuilder() {
  const pos = [], nor = [], col = [], part = [], pivot = [], pivot2 = [];
  let current = { part: 0, pivot: [0, 0, 0], pivot2: [0, 0, 0] };
  const api = {
    setPart(id, p, p2 = p) { current = { part: id, pivot: p, pivot2: p2 }; return api; },
    // Triangle facing away from `inside`.
    tri(a, b, c, ca, cb, cc, inside) {
      let n = cross(sub(b, a), sub(c, a));
      const centre = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      if (dot(n, sub(centre, inside)) < 0) { [b, c] = [c, b]; [cb, cc] = [cc, cb]; n = n.map(v => -v); }
      n = norm(n);
      for (const [p, k] of [[a, ca], [b, cb], [c, cc]]) {
        pos.push(...p); nor.push(...n); col.push(...k);
        part.push(current.part); pivot.push(...current.pivot); pivot2.push(...current.pivot2);
      }
    },
    quad(a, b, c, d, ca, cb, cc, cd, inside) { api.tri(a, b, c, ca, cb, cc, inside); api.tri(a, c, d, ca, cc, cd, inside); },
    // Lofted tube through sections { c, hw, hh, right? }; color(t, up, side) per vertex, t along
    // the tube 0..1, up/side the ring position in the section frame (-1..1). Flat top.
    loft(sections, { sides = 8, color, caps = [true, true], capColor = [null, null] }) {
      const n = sections.length, k = 1 / Math.cos(Math.PI / sides), rings = [], frames = [];
      for (let i = 0; i < n; i++) {
        const s = sections[i], prev = sections[Math.max(0, i - 1)].c, next = sections[Math.min(n - 1, i + 1)].c;
        const t = norm(sub(next, prev));
        const right = s.right ? norm(s.right) : norm(cross(t, [0, 1, 0]));
        const up = norm(cross(right, t));
        frames.push({ t, right, up });
        const ring = [];
        for (let j = 0; j < sides; j++) {
          const a = Math.PI / 2 + Math.PI / sides + j * 2 * Math.PI / sides, cx = Math.cos(a), sy = Math.sin(a);
          const p = s.c.map((v, q) => v + right[q] * s.hw * cx * k + up[q] * s.hh * sy * k);
          ring.push({ p, c: color(i / (n - 1), sy, cx) });
        }
        rings.push(ring);
      }
      for (let i = 0; i < n - 1; i++) {
        const inside = lerp3(sections[i].c, sections[i + 1].c, .5);
        for (let j = 0; j < sides; j++) {
          const a = rings[i][j], b = rings[i][(j + 1) % sides], c = rings[i + 1][(j + 1) % sides], d = rings[i + 1][j];
          api.quad(a.p, b.p, c.p, d.p, a.c, b.c, c.c, d.c, inside);
        }
      }
      [[0, 1], [n - 1, n - 2]].forEach(([i, other], e) => {
        if (!caps[e]) return;
        const centre = sections[i].c, inside = lerp3(centre, sections[other].c, .5), ring = rings[i];
        const cc = capColor[e] ?? color(i / (n - 1), 0, 0);
        for (let j = 0; j < sides; j++) {
          const a = ring[j], b = ring[(j + 1) % sides];
          api.tri(centre, a.p, b.p, cc, capColor[e] ?? a.c, capColor[e] ?? b.c, inside);
        }
      });
      return api;
    },
    // Axis-aligned box centred at c; faces subset of 'px nx py ny pz nz'.
    box(c, [w, h, d], color, faces = 'px nx py ny pz nz') {
      const [x0, x1, y0, y1, z0, z1] = [c[0] - w / 2, c[0] + w / 2, c[1] - h / 2, c[1] + h / 2, c[2] - d / 2, c[2] + d / 2];
      const F = {
        px: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], nx: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        py: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], ny: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        pz: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], nz: [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
      };
      for (const f of faces.split(' ')) {
        const q = F[f], k = typeof color === 'function' ? q.map(color) : q.map(() => color);
        api.quad(...q, ...k, c);
      }
      return api;
    },
    build() {
      const vertices = pos.length / 3, interleaved = new Float32Array(vertices * VERTEX_STRIDE);
      for (let i = 0; i < vertices; i++) {
        const o = i * VERTEX_STRIDE, t3 = i * 3;
        interleaved.set(pos.slice(t3, t3 + 3), o); interleaved.set(nor.slice(t3, t3 + 3), o + 3);
        interleaved.set(col.slice(t3, t3 + 3), o + 6); interleaved[o + 9] = part[i];
        interleaved.set(pivot.slice(t3, t3 + 3), o + 10); interleaved.set(pivot2.slice(t3, t3 + 3), o + 13);
      }
      return {
        position: new Float32Array(pos), normal: new Float32Array(nor), color: new Float32Array(col),
        part: new Float32Array(part), pivot: new Float32Array(pivot), pivot2: new Float32Array(pivot2),
        interleaved, vertices, triangles: vertices / 3,
      };
    },
  };
  return api;
}

// Dog geometry from validated params (validateDog) and a quadrupedRig of the same size.
export function buildDogGeometry(dog, rig) {
  const ky = dog.heightM / .55, kz = dog.lengthM / .65, kx = ky * (BUILD_WIDTH[dog.build] ?? 1);
  const P = (x, y, z) => [x * kx, y * ky, z * kz];
  const C = Object.fromEntries(Object.entries(dog.colors).map(([k, v]) => [k, hexToLinear(v)]));
  const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t)));
  const b = createPartBuilder();

  // Coat by height in the section: dark saddle on top, grey-sand flanks, cream belly.
  const coat = up => up > .3 ? mixc(C.back, C.saddle, (up - .3) / .5) : up > -.3 ? mixc(C.flanks, C.back, (up + .3) / .6)
    : mixc(C.chest, C.flanks, (up + .85) / .55);
  const sec = (x, y, z, hw, hh, right) => ({ c: P(x, y, z), hw: hw * kx, hh: hh * ky, right });

  b.setPart(PART.body, P(0, .42, 0));
  // Trunk, rump to fore chest: deep ribs, tucked loin; the cream chest shows at the front end.
  b.loft([sec(0, .44, .335, .08, .078), sec(0, .445, .2, .098, .092), sec(0, .45, .03, .094, .09), sec(0, .43, -.13, .116, .124),
    sec(0, .445, -.28, .104, .114)], { color: (t, up) => t > .8 && up < .2 ? mixc(coat(up), C.chest, (t - .8) * 4) : coat(up),
    caps: [true, false] });
  // Neck rising to the head, light underneath.
  b.loft([sec(0, .5, -.25, .082, .1), sec(0, .57, -.32, .07, .08), sec(0, .63, -.37, .058, .064)],
    { color: (t, up) => up < -.2 ? C.chest : coat(up * .8 + .2), caps: [false, false] });
  // Chest ruff and cream bib.
  b.loft([sec(0, .56, -.315, .066, .045, [1, 0, 0]), sec(0, .45, -.335, .074, .055, [1, 0, 0]), sec(0, .36, -.305, .05, .04, [1, 0, 0])],
    { sides: 6, color: (t, up) => up > .6 ? mixc(C.chest, C.flanks, .5) : C.chest, caps: [false, false] });

  const neck = P(0, .6, -.36);
  b.setPart(PART.head, neck);
  // Wedge head: broad skull, stop at the eyes, tapering muzzle, dark nose cap.
  const head = (t, up) => t < .55 ? (up > .4 ? C.forehead : up > -.3 ? mixc(C.muzzle, C.forehead, (up + .3) / .7) : C.muzzle)
    : (up > .5 ? mixc(C.muzzle, C.forehead, .4) : C.muzzle);
  b.loft([sec(0, .655, -.36, .064, .064), sec(0, .665, -.425, .078, .072), sec(0, .656, -.482, .06, .054),
    sec(0, .64, -.555, .036, .033), sec(0, .636, -.6, .023, .022)], { color: head, caps: [false, true], capColor: [null, C.nose] });
  for (const s of [-1, 1]) {
    b.box(P(s * .05, .678, -.47), [.016 * kx, .015 * ky, .012 * kz], C.eyes, `${s > 0 ? 'px' : 'nx'} nz`);
    // Cheek fur.
    b.box(P(s * .07, .632, -.425), [.036 * kx, .064 * ky, .075 * kz], C.chest, `${s > 0 ? 'px' : 'nx'} py ny pz nz`);
  }
  const hinge = P(0, .614, -.49);
  b.setPart(PART.jaw, hinge, neck);
  b.loft([sec(0, .608, -.49, .032, .014), sec(0, .609, -.592, .02, .01)], { sides: 4, color: () => C.muzzle });

  // Erect triangular ears, inner side forward.
  for (const s of [-1, 1]) {
    const base = P(s * .044, .71, -.405);
    b.setPart(s < 0 ? PART.earL : PART.earR, base, neck);
    const w = .031 * kx, dz = .015 * kz, tip = P(s * .062, .822, -.398);
    const f0 = [base[0] - w, base[1], base[2] - dz], f1 = [base[0] + w, base[1], base[2] - dz];
    const b0 = [base[0] - w, base[1], base[2] + dz], b1 = [base[0] + w, base[1], base[2] + dz];
    const inside = [base[0], base[1] + .03 * ky, base[2]];
    b.tri(f0, f1, tip, C.earInside, C.earInside, C.earOutside, inside);
    b.tri(b0, b1, tip, C.earOutside, C.earOutside, C.earOutside, inside);
    b.tri(f0, b0, tip, C.earOutside, C.earOutside, C.earOutside, inside);
    b.tri(f1, b1, tip, C.earOutside, C.earOutside, C.earOutside, inside);
  }

  // Legs: upper and lower segment, straight down from the rig joints.
  const legs = [
    [PART.legFLu, -1, rig.shoulder, rig.frontUpper, rig.frontLower, true], [PART.legFRu, 1, rig.shoulder, rig.frontUpper, rig.frontLower, true],
    [PART.legHLu, -1, rig.hip, rig.hindUpper, rig.hindLower, false], [PART.legHRu, 1, rig.hip, rig.hindUpper, rig.hindLower, false],
  ];
  const down = [1, 0, 0];
  for (const [id, s, joint, upper, , front] of legs) {
    const top = [s * joint.x * kx / ky, joint.y, joint.z], knee = [top[0], joint.y - upper, joint.z];
    const at = (y, hw, hh, dz = 0) => ({ c: [top[0], y, top[2] + dz], hw: hw * kx, hh: hh * ky, right: down });
    const legCoat = (t, up, side) => t < .35 && side * s > -.3 ? mixc(C.legs, C.flanks, .7) : C.legs;
    b.setPart(id, top);
    if (front) b.loft([at(top[1] + .05 * ky, .036, .05), at(knee[1], .024, .03)], { sides: 4, color: legCoat, caps: [false, false] });
    else b.loft([at(top[1] + .05 * ky, .046, .085, .01), at(top[1] - upper * .45, .038, .055, .01), at(knee[1], .022, .03)],
      { sides: 4, color: (t, up, side) => t < .55 && side * s > -.4 ? mixc(C.flanks, C.back, .25) : C.legs, caps: [false, false] });
    b.setPart(id + 1, knee, top);
    b.loft([at(knee[1], .023, .028), at(.03 * ky, .019, .023)], { sides: 4, color: () => C.legs, caps: [false, false] });
    b.box([top[0], .02 * ky, top[2] - .014 * kz], [.044 * kx, .04 * ky, .066 * kz], C.legs, 'px nx py pz nz');
  }

  // Ring tail curled high over the croup: dark on the outside near the root, cream plume, white tip.
  const root = P(0, .49, .325);
  b.setPart(PART.tail, root);
  const X = [1, 0, 0];
  b.loft([sec(0, .49, .325, .032, .032, X), sec(.005, .59, .395, .046, .046, X), sec(.012, .7, .37, .058, .056, X),
    sec(.025, .745, .275, .062, .058, X), sec(.045, .705, .175, .052, .05, X), sec(.06, .64, .13, .03, .028, X)],
  { sides: 6, caps: [false, true], capColor: [null, C.tailTip],
    color: (t, up) => t > .78 ? C.tailTip : up > .1 && t < .66 ? mixc(C.tailTop, C.tail, Math.max(0, t - .3) * 2.5) : mixc(C.tail, C.tailTip, t * .5) });
  return b.build();
}
