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

// Flat per-vertex arrays -> typed arrays plus the interleaved buffer (VERTEX_OFFSETS layout).
export function packGeometry({ position, normal, color, part, pivot, pivot2 }) {
  const vertices = position.length / 3, interleaved = new Float32Array(vertices * VERTEX_STRIDE);
  const src = { position, normal, color, part, pivot, pivot2 };
  for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    for (let i = 0; i < vertices; i++)
      for (let c = 0; c < size; c++) interleaved[i * VERTEX_STRIDE + offset + c] = src[name][i * size + c];
  return {
    position: new Float32Array(position), normal: new Float32Array(normal), color: new Float32Array(color),
    part: new Float32Array(part), pivot: new Float32Array(pivot), pivot2: new Float32Array(pivot2),
    interleaved, vertices, triangles: vertices / 3,
  };
}

export function createPartBuilder() {
  const pos = [], nor = [], col = [], part = [], pivot = [], pivot2 = [];
  let current = { part: 0, pivot: [0, 0, 0], pivot2: [0, 0, 0] };
  const api = {
    setPart(id, p, p2 = p) { current = { part: id, pivot: p, pivot2: p2 }; return api; },
    // Triangle facing away from `inside`; pa, pb, pc: optional per-vertex parts ({part, pivot,
    // pivot2}, default the current part).
    tri(a, b, c, ca, cb, cc, inside, pa = current, pb = current, pc = current) {
      let n = cross(sub(b, a), sub(c, a));
      const centre = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      if (dot(n, sub(centre, inside)) < 0) { [b, c] = [c, b]; [cb, cc] = [cc, cb]; [pb, pc] = [pc, pb]; n = n.map(v => -v); }
      n = norm(n);
      for (const [p, k, q] of [[a, ca, pa], [b, cb, pb], [c, cc, pc]]) {
        pos.push(...p); nor.push(...n); col.push(...k);
        part.push(q.part); pivot.push(...q.pivot); pivot2.push(...q.pivot2);
      }
    },
    quad(a, b, c, d, ca, cb, cc, cd, inside, pa, pb, pc, pd) { api.tri(a, b, c, ca, cb, cc, inside, pa, pb, pc); api.tri(a, c, d, ca, cc, cd, inside, pa, pc, pd); },
    vertexCount: () => pos.length / 3,
    // Lofted tube through sections { c, hw, hh, hhUp?, hhDown?, pear?, right?, up? };
    // color(t, up, side) per vertex, t along the tube 0..1, up/side in (-1..1).
    // capTip: optional [startApex, endApex] points for rounded 3D dome caps.
    // ringParts: optional part per section ({part, pivot, pivot2}; default the current part), so
    // the triangles between rings of two parts stretch like skin when the rig turns one of them.
    loft(sections, { sides = 8, color, caps = [true, true], capColor = [null, null], capTip = [null, null], halfPhase = false, ringParts = null }) {
      const rp = i => ringParts?.[i] ?? current;
      const n = sections.length, phase = halfPhase ? Math.PI / sides : 0;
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
          const p = s.c.map((v, q) => v + right[q] * hw * cx + up[q] * hh * sy);
          ring.push({ p, c: color(i / (n - 1), sy, cx) });
        }
        rings.push(ring);
      }
      for (let i = 0; i < n - 1; i++) {
        const inside = lerp3(sections[i].c, sections[i + 1].c, .5);
        for (let j = 0; j < sides; j++) {
          const a = rings[i][j], b = rings[i][(j + 1) % sides], c = rings[i + 1][(j + 1) % sides], d = rings[i + 1][j];
          api.quad(a.p, b.p, c.p, d.p, a.c, b.c, c.c, d.c, inside, rp(i), rp(i), rp(i + 1), rp(i + 1));
        }
      }
      [[0, 1], [n - 1, n - 2]].forEach(([i, other], e) => {
        if (!caps[e]) return;
        const centre = capTip[e] ?? sections[i].c, inside = lerp3(sections[i].c, sections[other].c, .5), ring = rings[i];
        const cc = capColor[e] ?? color(i / (n - 1), 0, 0);
        for (let j = 0; j < sides; j++) {
          const a = ring[j], b = ring[(j + 1) % sides];
          api.tri(centre, a.p, b.p, cc, capColor[e] ?? a.c, capColor[e] ?? b.c, inside, rp(i), rp(i), rp(i));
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
    build() { return packGeometry({ position: pos, normal: nor, color: col, part, pivot, pivot2 }); },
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

  // Coat by height in the section: generous mid-dark grey saddle over upper back & flanks,
  // grey-sand mid flanks, pale cream belly.
  const coat = up => up > .18 ? mixc(C.back, C.saddle, (up - .18) / .58)
    : up > -.32 ? mixc(C.flanks, C.back, (up + .32) / .5)
      : mixc(C.chest, C.flanks, (up + .88) / .56);
  const X = [1, 0, 0];
  const sec = (x, y, z, hw, hh, opts = {}) => ({
    c: P(x, y, z), hw: hw * kx, hh: hh * ky,
    hhUp: opts.hhUp !== undefined ? opts.hhUp * ky : undefined,
    hhDown: opts.hhDown !== undefined ? opts.hhDown * ky : undefined,
    pear: opts.pear ?? 0, right: opts.right ?? X, up: opts.up,
  });

  b.setPart(PART.body, P(0, .42, 0));
  // Trunk (10-sided): softly rounded rump, tucked loin/waist, deep ribcage keel, proud forechest.
  // Light cream-grey shoulder ruff wraps into the forechest ahead of the darker saddle; pale
  // britches lighten the lower rear rump.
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
      // Pale cream-grey britches on the lower rear rump.
      if (t < .25 && up < -.15) return mixc(base, C.legs, (1 - t / .25) * Math.min(1, (-up - .15) / .55) * .75);
      // Light ruff/chest cape over the forechest and shoulders (t > 0.62).
      const front = Math.max(0, (t - .62) / .38);
      if (front > 0) {
        const chestW = up < .2 ? front * .9 : front * .46 * (1 - up * .55);
        return mixc(base, C.chest, chestW);
      }
      return base;
    },
  });

  // Sturdy, plush winter neck & laika ruff rising smoothly into the occiput (no collar step
  // even at full downward sniff pitch).
  b.loft([
    sec(0, .458, -.195, .116, .112, { hhUp: .096, hhDown: .12, pear: .1 }),
    sec(0, .512, -.26, .105, .098, { hhUp: .076, hhDown: .112, pear: .16 }),
    sec(0, .562, -.302, .074, .064, { hhUp: .044, hhDown: .082, pear: .1 }),
    sec(0, .602, -.332, .048, .044),
  ], {
    sides: 8, caps: [false, false],
    color: (t, up) => {
      if (up < -.08) return C.chest;
      const ruff = mixc(C.chest, C.flanks, (up + .08) / .72);
      return up > .5 ? mixc(ruff, C.back, (up - .5) / .5 * (1 - t * .3)) : ruff;
    },
  });

  const neck = P(0, .592, -.318);
  b.setPart(PART.head, neck);
  // Wedge head (10-sided, half-phase for a clean flat-ish canine forehead & nasal bridge
  // without a sharp vertical knife crease), integrated plush cheeks, crisp stop, 3D dark nose.
  const headColor = (t, up, side) => {
    if (t < .5) {
      // Classic laika mask: grey-sand forehead cap over bright pale cream cheeks.
      if (up > .24) return mixc(C.forehead, C.back, (up - .24) / .76 * .38);
      if (up > -.12) return mixc(C.chest, C.forehead, (up + .12) / .36 * (1 - Math.abs(side) * .35));
      return C.chest;
    }
    // Muzzle: grey-sand bridge on top, pale cream sides/whisker pads.
    if (up > .32) return mixc(C.muzzle, C.forehead, (up - .32) / .68 * .85);
    return mixc(C.chest, C.muzzle, .35);
  };
  b.loft([
    sec(0, .622, -.322, .076, .064, { hhUp: .064, hhDown: .062, pear: .14 }),
    sec(0, .635, -.388, .092, .068, { hhUp: .068, hhDown: .068, pear: .24 }),
    sec(0, .632, -.436, .068, .056, { hhUp: .06, hhDown: .052, pear: .16 }),
    sec(0, .622, -.466, .048, .036, { hhUp: .037, hhDown: .035, pear: .12 }),
    sec(0, .615, -.546, .026, .023, { hhUp: .024, hhDown: .022, pear: .08 }),
  ], {
    sides: 10, halfPhase: true, caps: [true, true],
    capTip: [P(0, .61, -.275), P(0, .619, -.564)],
    capColor: [null, C.nose],
    color: headColor,
  });

  // Warm alert dark almond eyes seated flush at the brow/stop transition.
  for (const s of [-1, 1]) {
    const inside = P(0, .638, -.432);
    const eTop = P(s * .048, .675, -.441), eBot = P(s * .049, .654, -.444);
    const eIn = P(s * .036, .664, -.458), eOut = P(s * .062, .665, -.432);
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

  // Broad-based erect cupped triangular laika ears planted firmly on the wide skull dome.
  const earRim = mixc(C.earOutside, C.saddle, .58);
  for (const s of [-1, 1]) {
    const base = P(s * .048, .666, -.386);
    b.setPart(s < 0 ? PART.earL : PART.earR, base, neck);
    const inF = P(s * .02, .678, -.41), outF = P(s * .066, .652, -.402);
    const outB = P(s * .064, .654, -.368), inB = P(s * .022, .676, -.372);
    const mIn = P(s * .042, .736, -.402), mOut = P(s * .088, .722, -.39), mBack = P(s * .066, .73, -.37);
    const tip = P(s * .082, .778, -.394);
    const inside = P(s * .054, .708, -.388);
    // Cupped pale inner front face.
    b.quad(inF, outF, mOut, mIn, C.earInside, C.earInside, C.earInside, C.earInside, inside);
    b.tri(mIn, mOut, tip, C.earInside, C.earInside, earRim, inside);
    // Rounded grey-sand back and edges.
    b.quad(outF, outB, mBack, mOut, C.earOutside, C.earOutside, C.earOutside, earRim, inside);
    b.quad(inB, inF, mIn, mBack, C.earOutside, C.earOutside, C.earOutside, C.earOutside, inside);
    b.tri(mOut, mBack, tip, earRim, C.earOutside, earRim, inside);
    b.tri(mBack, mIn, tip, C.earOutside, C.earOutside, earRim, inside);
  }

  // Legs: rounded upper arms/thighs tucked smoothly into shoulder/rump, nested joint overlap
  // cuffs at elbow/knee/hock so gaits never tear, and sculpted 2-step forward paws on y = 0.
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
        at(-s * .018, top[1] + .052 * ky, .004, .042, .056),
        at(0, knee[1] - .015 * ky, 0, .027, .03),
      ], {
        sides: 6, caps: [false, false],
        color: (t, up, side) => t < .4 && side * s > -.2 ? mixc(C.legs, C.flanks, .45 * (1 - t / .4)) : C.legs,
      });
    } else {
      b.loft([
        at(-s * .018, top[1] + .048 * ky, .01, .043, .076),
        at(-s * .004, top[1] - upper * .46, .015, .037, .055),
        at(0, knee[1] - .015 * ky, 0, .026, .03),
      ], {
        sides: 6, caps: [false, false],
        color: (t, up, side) => t < .55 && side * s > -.35 ? mixc(C.legs, C.flanks, .75 * (1 - t / .55)) : C.legs,
      });
    }
    b.setPart(id + 1, knee, top);
    b.loft([
      at(0, knee[1] + .016 * ky, 0, .026, .029),
      at(0, .048 * ky, -.002, .023, .024),
      at(0, .022 * ky, -.016, .029, .032, { hhUp: .04, hhDown: .023 }),
      at(0, 0, -.022, .031, .034, { hhUp: .044, hhDown: .023 }),
    ], {
      sides: 5, caps: [false, true],
      color: () => C.legs,
    });
  }

  // Fluffy laika ring tail (8-sided) curled densely over the croup and softly to +X:
  // crisp dark-grey root & outer underside edge, lush wide creamy-white plume and tip.
  const root = P(0, .476, .298);
  b.setPart(PART.tail, root);
  b.loft([
    sec(0, .476, .298, .042, .044),
    sec(.008, .542, .334, .06, .066),
    sec(.02, .616, .302, .072, .08),
    sec(.036, .64, .234, .074, .08),
    sec(.048, .588, .195, .058, .062),
    sec(.052, .548, .215, .036, .038),
  ], {
    sides: 8, caps: [false, true], capTip: [null, P(.045, .534, .248)], capColor: [null, C.tailTip],
    color: (t, up) => {
      if (t > .78) return C.tailTip;
      // Distinct dark-grey guard hairs at root and outer/underside curve edge (matches photo).
      if (t < .26) return mixc(C.tailTop, C.tail, t / .26 * (up > .1 ? .15 : .55));
      if (up > .2 && t < .74) {
        const edge = Math.min(1, (up - .2) / .52) * (1 - Math.max(0, (t - .34) / .4));
        return mixc(C.tail, C.tailTop, edge * .95);
      }
      return mixc(C.tail, C.tailTip, Math.max(0, (t - .28) / .52) * .72);
    },
  });
  return b.build();
}
