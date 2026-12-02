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
    // Lofted tube through sections { c, hw, hh, hhUp?, hhDown?, pear?, right?, up? };
    // color(t, up, side) per vertex, t along the tube 0..1, up/side in (-1..1).
    // capTip: optional [startApex, endApex] points for rounded 3D dome caps.
    loft(sections, { sides = 8, color, caps = [true, true], capColor = [null, null], capTip = [null, null], flatTop = false }) {
      const n = sections.length, k = flatTop ? 1 / Math.cos(Math.PI / sides) : 1, phase = flatTop ? Math.PI / sides : 0;
      const rings = [];
      for (let i = 0; i < n; i++) {
        const s = sections[i], prev = sections[Math.max(0, i - 1)].c, next = sections[Math.min(n - 1, i + 1)].c;
        const t = norm(sub(next, prev));
        const right = s.right ? norm(s.right) : norm(cross(t, [0, 1, 0]));
        const up = s.up ? norm(s.up) : norm(cross(right, t));
        const hhUp = s.hhUp ?? s.hh, hhDown = s.hhDown ?? s.hh, pear = s.pear ?? 0;
        const ring = [];
        for (let j = 0; j < sides; j++) {
          const a = Math.PI / 2 + phase + j * 2 * Math.PI / sides, cx = Math.cos(a), sy = Math.sin(a);
          const hw = s.hw * (1 - pear * sy), hh = sy >= 0 ? hhUp : hhDown;
          const p = s.c.map((v, q) => v + right[q] * hw * cx * k + up[q] * hh * sy * k);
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
        const centre = capTip[e] ?? sections[i].c, inside = lerp3(sections[i].c, sections[other].c, .5), ring = rings[i];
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

  // Coat by height in the section: soft dark-grey saddle on top, grey-sand flanks, cream belly.
  const coat = up => up > .32 ? mixc(C.back, C.saddle, (up - .32) / .52)
    : up > -.28 ? mixc(C.flanks, C.back, (up + .28) / .6)
      : mixc(C.chest, C.flanks, (up + .88) / .6);
  const X = [1, 0, 0];
  const sec = (x, y, z, hw, hh, opts = {}) => ({
    c: P(x, y, z), hw: hw * kx, hh: hh * ky,
    hhUp: opts.hhUp !== undefined ? opts.hhUp * ky : undefined,
    hhDown: opts.hhDown !== undefined ? opts.hhDown * ky : undefined,
    pear: opts.pear ?? 0, right: opts.right ?? X, up: opts.up,
  });

  b.setPart(PART.body, P(0, .42, 0));
  // Trunk (10-sided): softly rounded rump, tucked loin/waist, deep ribcage keel, proud forechest.
  // Light cream-grey shoulder ruff wraps into the forechest ahead of the darker saddle.
  b.loft([
    sec(0, .448, .312, .08, .06, { hhUp: .058, hhDown: .062, pear: -.06 }),
    sec(0, .456, .2, .11, .08, { hhUp: .076, hhDown: .084, pear: -.1 }),
    sec(0, .458, .045, .1, .084, { hhUp: .078, hhDown: .088, pear: -.16 }),
    sec(0, .432, -.11, .128, .124, { hhUp: .114, hhDown: .136, pear: -.2 }),
    sec(0, .436, -.245, .12, .116, { hhUp: .11, hhDown: .122, pear: -.12 }),
  ], {
    sides: 10, caps: [true, true], capTip: [P(0, .445, .34), P(0, .415, -.32)],
    capColor: [null, C.chest],
    color: (t, up) => {
      const base = coat(up);
      // Light ruff/chest cape over the forechest and shoulders (t > 0.6).
      const front = Math.max(0, (t - .6) / .4);
      if (front > 0) {
        const chestW = up < .2 ? front * .92 : front * .5 * (1 - up * .5);
        return mixc(base, C.chest, chestW);
      }
      return base;
    },
  });

  // Sturdy, plush winter neck & laika ruff rising seamlessly from withers/forechest into skull.
  b.loft([
    sec(0, .458, -.195, .116, .112, { hhUp: .098, hhDown: .12, pear: .1 }),
    sec(0, .512, -.265, .108, .102, { hhUp: .086, hhDown: .115, pear: .18 }),
    sec(0, .568, -.305, .084, .078, { hhUp: .068, hhDown: .086, pear: .12 }),
    sec(0, .612, -.335, .054, .052),
  ], {
    sides: 8, caps: [false, false],
    color: (t, up) => {
      if (up < -.08) return C.chest;
      const ruff = mixc(C.chest, C.flanks, (up + .08) / .75);
      return up > .55 ? mixc(ruff, C.back, (up - .55) / .45 * (1 - t * .35)) : ruff;
    },
  });

  const neck = P(0, .585, -.315);
  b.setPart(PART.head, neck);
  // Wedge head (10-sided): domed skull with integrated plush cheeks overlapping the neck pivot
  // cleanly (no gap when sniffing or barking), crisp stop, tapered muzzle, 3D dark nose button.
  const headColor = (t, up, side) => {
    if (t < .5) {
      if (up > .42) return mixc(C.forehead, C.back, (up - .42) / .58 * .32);
      if (up > -.05) return mixc(C.chest, C.forehead, (up + .05) / .47 * (1 - Math.abs(side) * .28));
      return C.chest;
    }
    if (up > .42) return mixc(C.muzzle, C.forehead, (up - .42) / .58 * .72);
    return mixc(C.chest, C.muzzle, .4);
  };
  b.loft([
    sec(0, .628, -.332, .074, .064, { hhUp: .064, hhDown: .062, pear: .14 }),
    sec(0, .635, -.39, .09, .068, { hhUp: .068, hhDown: .068, pear: .24 }),
    sec(0, .632, -.436, .068, .056, { hhUp: .06, hhDown: .052, pear: .16 }),
    sec(0, .622, -.466, .047, .036, { hhUp: .037, hhDown: .035, pear: .12 }),
    sec(0, .615, -.546, .025, .023, { hhUp: .024, hhDown: .022, pear: .08 }),
  ], {
    sides: 10, caps: [true, true],
    capTip: [P(0, .618, -.29), P(0, .619, -.564)],
    capColor: [null, C.nose],
    color: headColor,
  });

  // Expressive dark almond eyes seated flush at the brow/stop transition.
  for (const s of [-1, 1]) {
    const inside = P(0, .638, -.432);
    const eTop = P(s * .047, .672, -.442), eBot = P(s * .049, .65, -.444);
    const eIn = P(s * .035, .66, -.459), eOut = P(s * .062, .663, -.432);
    b.tri(eIn, eTop, eOut, C.eyes, C.eyes, C.eyes, inside);
    b.tri(eIn, eOut, eBot, C.eyes, C.eyes, C.eyes, inside);
  }

  // Lower jaw tucked cleanly beneath the upper muzzle, hinging down during bark.
  const hinge = P(0, .594, -.445);
  b.setPart(PART.jaw, hinge, neck);
  b.loft([
    sec(0, .594, -.445, .034, .014, { hhUp: .014, hhDown: .015 }),
    sec(0, .595, -.53, .019, .011, { hhUp: .011, hhDown: .011 }),
  ], {
    sides: 6, caps: [false, true], capTip: [null, P(0, .598, -.546)],
    color: () => C.chest,
  });

  // Broad-based erect cupped triangular laika ears rooted deep into the skull dome.
  const earRim = mixc(C.earOutside, C.saddle, .45);
  for (const s of [-1, 1]) {
    const base = P(s * .052, .672, -.376);
    b.setPart(s < 0 ? PART.earL : PART.earR, base, neck);
    const inF = P(s * .022, .684, -.4), outF = P(s * .08, .665, -.39);
    const outB = P(s * .076, .668, -.358), inB = P(s * .024, .682, -.362);
    const mIn = P(s * .044, .742, -.394), mOut = P(s * .092, .728, -.382), mBack = P(s * .068, .735, -.362);
    const tip = P(s * .086, .79, -.385);
    const inside = P(s * .056, .712, -.378);
    // Cupped pale inner front face.
    b.quad(inF, outF, mOut, mIn, C.earInside, C.earInside, C.earInside, C.earInside, inside);
    b.tri(mIn, mOut, tip, C.earInside, C.earInside, earRim, inside);
    // Rounded grey-sand back and edges.
    b.quad(outF, outB, mBack, mOut, C.earOutside, C.earOutside, C.earOutside, earRim, inside);
    b.quad(inB, inF, mIn, mBack, C.earOutside, C.earOutside, C.earOutside, C.earOutside, inside);
    b.tri(mOut, mBack, tip, earRim, C.earOutside, earRim, inside);
    b.tri(mBack, mIn, tip, C.earOutside, C.earOutside, earRim, inside);
  }

  // Legs (6-sided rounded): tucked smoothly into shoulder/rump, nested joint overlap cuffs at
  // elbow/knee/hock so walk/trot/gallop never tear, and integrated compact forward paws on y = 0.
  const legs = [
    [PART.legFLu, -1, rig.shoulder, rig.frontUpper, rig.frontLower, true], [PART.legFRu, 1, rig.shoulder, rig.frontUpper, rig.frontLower, true],
    [PART.legHLu, -1, rig.hip, rig.hindUpper, rig.hindLower, false], [PART.legHRu, 1, rig.hip, rig.hindUpper, rig.hindLower, false],
  ];
  const fwd = [0, 0, -1];
  for (const [id, s, joint, upper, , front] of legs) {
    const top = [s * joint.x * kx / ky, joint.y, joint.z], knee = [top[0], joint.y - upper, top[2]];
    const at = (dx, y, dz, hw, hh, extra = {}) => ({
      c: [top[0] + dx * kx, y, top[2] + dz * kz], hw: hw * kx, hh: hh * kz,
      hhUp: extra.hhUp !== undefined ? extra.hhUp * kz : undefined,
      hhDown: extra.hhDown !== undefined ? extra.hhDown * kz : undefined,
      right: X, up: extra.up ?? fwd,
    });
    b.setPart(id, top);
    if (front) {
      b.loft([
        at(-s * .016, top[1] + .055 * ky, .004, .045, .062),
        at(-s * .004, top[1] - upper * .42, .002, .036, .044),
        at(0, knee[1] - .015 * ky, 0, .025, .029),
      ], {
        sides: 6, caps: [false, false],
        color: (t, up, side) => t < .4 && side * s > -.2 ? mixc(C.legs, C.flanks, .5 * (1 - t / .4)) : C.legs,
      });
    } else {
      b.loft([
        at(-s * .016, top[1] + .052 * ky, .01, .046, .08),
        at(-s * .004, top[1] - upper * .46, .016, .038, .056),
        at(0, knee[1] - .015 * ky, 0, .024, .029),
      ], {
        sides: 6, caps: [false, false],
        color: (t, up, side) => t < .55 && side * s > -.35 ? mixc(C.legs, C.flanks, .75 * (1 - t / .55)) : C.legs,
      });
    }
    b.setPart(id + 1, knee, top);
    b.loft([
      at(0, knee[1] + .016 * ky, 0, .024, .028),
      at(0, .036 * ky, -.002, .02, .022),
      at(0, 0, -.02, .027, .032, { hhUp: .042, hhDown: .022 }),
    ], {
      sides: 6, caps: [false, true],
      color: () => C.legs,
    });
  }

  // Fluffy laika ring tail (8-sided) curled tightly over the croup and softly to +X:
  // dark grey root & narrow outer underside accent, dense creamy-white bushy plume and tip.
  const root = P(0, .478, .305);
  b.setPart(PART.tail, root);
  b.loft([
    sec(0, .478, .305, .038, .04),
    sec(.008, .55, .348, .054, .06),
    sec(.02, .635, .315, .065, .074),
    sec(.036, .662, .238, .066, .076),
    sec(.052, .608, .182, .054, .058),
    sec(.058, .555, .195, .034, .036),
  ], {
    sides: 8, caps: [false, true], capTip: [null, P(.054, .538, .228)], capColor: [null, C.tailTip],
    color: (t, up) => {
      if (t > .72) return C.tailTip;
      // Dark grey guard hairs at root and narrow outer/underside ridge (up > 0.52).
      if (t < .2) return mixc(C.tailTop, C.tail, t / .2 * (up > .25 ? .2 : .7));
      if (up > .5 && t < .58) {
        const edge = Math.min(1, (up - .5) / .42) * (1 - Math.max(0, (t - .26) / .32));
        return mixc(C.tail, C.tailTop, edge * .8);
      }
      return mixc(C.tail, C.tailTip, Math.max(0, (t - .28) / .5) * .68);
    },
  });
  return b.build();
}
