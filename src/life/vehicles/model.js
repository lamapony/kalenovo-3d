// Procedural boxy 4x4 (UAZ-469-like: flat hood and flat wings, upright windshield, metal top with a
// glass band, spare wheel on the back door) for the life layer. Pure, no three.js. Frame: facing
// +Z, +X is the vehicle's left, ground y = 0, origin between the axles. Flat-shaded boxes, tyres
// with smooth side normals, vertex colours (linear). Every vertex carries `part` (PART) and `pivot`
// (its wheel centre; origin for the body), so the rig can spin and steer the wheels.

// paint: body panels in the instance's paint (vehicles/types.js palettes; the vertex colour is a shade);
// lamp: tail lamps (brake glow); head: headlights (lit at dusk and night on the moving vehicles).
export const PART = Object.freeze({ body: 0, wheelFL: 1, wheelFR: 2, wheelRL: 3, wheelRR: 4, lamp: 5, glass: 6, paint: 7, head: 8 });
// One interleaved vertex buffer: position 3, normal 3, color 3, part 1, pivot 3, surface 1 (the
// Blender models' surface class, glb.js SURFACE; 0 painted steel on the procedural fallbacks).
export const VERTEX_STRIDE = 14;
export const VERTEX_OFFSETS = Object.freeze({ position: [0, 3], normal: [3, 3], color: [6, 3], part: [9, 1], pivot: [10, 3], surface: [13, 1] });
// Measured UAZ-469 proportions (m), rounded.
export const VEHICLE_DIMS = Object.freeze({ length: 4.1, width: 1.8, height: 2.0, wheelbase: 2.38, track: 1.44, wheelRadius: .39, wheelWidth: .24, clearance: .3 });

export function hexToLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
    const s = c / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
}

// Muted army green, as the passport army truck (data/main-street-houses.json), canvas-toned top.
export const UAZ_COLORS = Object.freeze({
  body: '#3b4a2d', top: '#454a36', dark: '#232422', tyre: '#1b1b1a', hub: '#36432b', hubDark: '#262a20',
  glass: '#26343c', lamp: '#e6e0cc', rear: '#8a1d1d', grille: '#1f201e',
});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const area = (a, b, c) => Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;

export function createBuilder() {
  const pos = [], nor = [], col = [], part = [], pivot = [];
  let cur = { part: PART.body, pivot: [0, 0, 0] };
  const api = {
    set(id, p = [0, 0, 0]) { cur = { part: id, pivot: p }; return api; },
    // Triangle facing away from `inside`; normals: one per vertex, or flat when omitted.
    tri(a, b, c, colour, inside, normals = null) {
      let n = cross(sub(b, a), sub(c, a));
      const centre = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      let ns = normals;
      if (dot(n, sub(centre, inside)) < 0) { [b, c] = [c, b]; if (ns) ns = [ns[0], ns[2], ns[1]]; if (Array.isArray(colour[0])) colour = [colour[0], colour[2], colour[1]]; n = n.map(v => -v); }
      n = norm(n);
      const cs = Array.isArray(colour[0]) ? colour : [colour, colour, colour];
      [a, b, c].forEach((p, k) => {
        pos.push(...p); nor.push(...(ns ? ns[k] : n)); col.push(...cs[k]);
        part.push(cur.part); pivot.push(...cur.pivot);
      });
    },
    // Axis-aligned box from min to max corner; faces: subset of 'px nx py ny pz nz'.
    box([x0, y0, z0], [x1, y1, z1], colour, faces = 'px nx py ny pz nz') {
      const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
      const F = {
        px: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], nx: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        py: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], ny: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        pz: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], nz: [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
      };
      // Thin panels: push the inside point behind the face that is drawn.
      const inside = faces.length === 2 ? { px: [x0 - 1, c[1], c[2]], nx: [x1 + 1, c[1], c[2]], py: [c[0], y0 - 1, c[2]], ny: [c[0], y1 + 1, c[2]], pz: [c[0], c[1], z0 - 1], nz: [c[0], c[1], z1 + 1] }[faces] : c;
      for (const f of faces.split(' ')) { const q = F[f]; api.tri(q[0], q[1], q[2], colour, inside); api.tri(q[0], q[2], q[3], colour, inside); }
      return api;
    },
    // Wheel: tyre along `axis` ('x' or 'z') of radius r and width w centred at c; smooth tread,
    // outer face (sign +1/-1 along the axis) a hub of alternating shades in a tyre ring.
    wheel(c, r, w, axis, outer, { segments = 10, hub = .5, colours }) {
      const at = (rad, ang, off) => {
        const u = Math.cos(ang) * rad, v = Math.sin(ang) * rad;
        return axis === 'x' ? [c[0] + off, c[1] + v, c[2] + u] : [c[0] + u, c[1] + v, c[2] + off];
      };
      const radial = ang => (axis === 'x' ? [0, Math.sin(ang), Math.cos(ang)] : [Math.cos(ang), Math.sin(ang), 0]);
      const o = outer * w / 2;
      for (let i = 0; i < segments; i++) {
        const a0 = i / segments * 2 * Math.PI, a1 = (i + 1) / segments * 2 * Math.PI;
        const p00 = at(r, a0, -o), p01 = at(r, a0, o), p10 = at(r, a1, -o), p11 = at(r, a1, o);
        api.tri(p00, p10, p11, colours.tyre, c, [radial(a0), radial(a1), radial(a1)]);
        api.tri(p00, p11, p01, colours.tyre, c, [radial(a0), radial(a1), radial(a0)]);
        // Outer face: tyre ring, then the hub fan.
        const h0 = at(r * hub, a0, o * 1.02), h1 = at(r * hub, a1, o * 1.02), centre = at(0, 0, o * 1.06);
        const behind = at(0, 0, -o * 4);
        api.tri(p01, p11, h1, colours.tyre, behind); api.tri(p01, h1, h0, colours.tyre, behind);
        api.tri(centre, h0, h1, i % 2 ? colours.hubDark : colours.hub, behind);
      }
      return api;
    },
    // Loft through cross sections along z (front to back), each a chamfered rectangle {z, hw, y0, y1,
    // ct (top corner chamfer), cb (bottom corner chamfer)}. kind(seg, edge) -> [part, colour] or null
    // (skip) for the quad of edge 0..7 (bottom, bottom-left chamfer, left side, top-left chamfer, top,
    // top-right chamfer, right side, bottom-right chamfer; left is +X) between sections seg and seg + 1;
    // cap(end) the same for the front (0) and back (1) caps.
    loft(sections, kind, cap = () => null) {
      const ring = ({ hw, y0, y1, ct = 0, cb = 0, z }) => [[-hw + cb, y0], [hw - cb, y0], [hw, y0 + cb], [hw, y1 - ct], [hw - ct, y1], [-hw + ct, y1], [-hw, y1 - ct], [-hw, y0 + cb]].map(([x, y]) => [x, y, z]);
      const rings = sections.map(ring);
      const keep = cur;
      for (let k = 0; k + 1 < rings.length; k++) {
        const A = rings[k], B = rings[k + 1], a = sections[k], b = sections[k + 1];
        const inside = [0, (a.y0 + a.y1 + b.y0 + b.y1) / 4, (a.z + b.z) / 2];
        for (let e = 0; e < 8; e++) {
          const got = kind(k, e);
          if (!got) continue;
          api.set(got[0], keep.pivot);
          const p = A[e], q = A[(e + 1) % 8], r = B[(e + 1) % 8], t = B[e];
          if (area(p, q, r) > 1e-8) api.tri(p, q, r, got[1], inside);
          if (area(p, r, t) > 1e-8) api.tri(p, r, t, got[1], inside);
        }
      }
      [[0, 1], [rings.length - 1, -1]].forEach(([k, toward], end) => {
        const got = cap(end);
        if (!got) return;
        api.set(got[0], keep.pivot);
        const R = rings[k], s0 = sections[k], s1 = sections[k + toward];
        const inside = [0, (s0.y0 + s0.y1) / 2, s0.z + Math.sign(s1.z - s0.z) * .5];
        for (let e = 1; e < 7; e++) if (area(R[0], R[e], R[e + 1]) > 1e-8) api.tri(R[0], R[e], R[e + 1], got[1], inside);
      });
      cur = keep;
      return api;
    },
    build() {
      const vertices = pos.length / 3, interleaved = new Float32Array(vertices * VERTEX_STRIDE);
      const src = { position: pos, normal: nor, color: col, part, pivot, surface: new Array(vertices).fill(0) };
      for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
        for (let i = 0; i < vertices; i++) for (let k = 0; k < size; k++) interleaved[i * VERTEX_STRIDE + offset + k] = src[name][i * size + k];
      return { interleaved, vertices, triangles: vertices / 3, position: new Float32Array(pos), part: new Float32Array(part), pivot: new Float32Array(pivot) };
    },
  };
  return api;
}

// The 4x4 geometry: ~400 triangles. -> {interleaved, vertices, triangles, position, part, pivot}
export function buildUazGeometry(colors = UAZ_COLORS, dims = VEHICLE_DIMS) {
  const K = Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, hexToLinear(v)]));
  const b = createBuilder();
  const hl = dims.length / 2, hw = dims.width / 2, zf = dims.wheelbase / 2, r = dims.wheelRadius;
  const zBody = hl - .07; // body ends, bumpers stick out to the full length
  b.set(PART.body);
  // Chassis frame and axles (dark), so the body never floats above the wheels.
  b.box([-.45, dims.clearance, -zBody + .15], [.45, .52, zBody - .1], K.dark, 'px nx ny pz nz');
  for (const z of [-zf, zf]) b.box([-dims.track / 2 + .1, r - .07, z - .07], [dims.track / 2 - .1, r + .07, z + .07], K.dark, 'py ny pz nz');
  // Tub (doors, rear body) and hood between flat wings.
  b.box([-hw + .06, .52, -zBody], [hw - .06, 1.2, .98], K.body, 'px nx ny pz nz py');
  b.box([-.64, .56, .98], [.64, 1.1, zBody - .04], K.body, 'px nx py pz');
  for (const s of [-1, 1]) b.box([s > 0 ? .64 : -hw + .01, .84, .72], [s > 0 ? hw - .01 : -.64, .93, zBody - .02], K.body, 'px nx py ny pz nz');
  // Grille slots and round-ish headlights in the front panel, thin bumpers, tail lamps.
  b.box([-.34, .68, zBody - .04], [.34, 1.02, zBody - .015], K.grille, 'pz');
  b.set(PART.head);
  for (const s of [-1, 1]) b.box([s * .5 - .09, .82, zBody - .04], [s * .5 + .09, .98, zBody - .005], K.lamp, 'pz');
  b.set(PART.body);
  b.box([-hw, .46, zBody - .04], [hw, .57, hl], K.dark, 'px nx py ny pz nz');
  b.box([-hw, .46, -hl], [hw, .57, -zBody + .04], K.dark, 'px nx py ny pz nz');
  // Windshield frame and glass, the tall glass band of the cab, its pillars, a thin top.
  b.box([-hw + .07, 1.1, .94], [hw - .07, 1.78, 1.0], K.body, 'px nx py pz');
  b.set(PART.glass);
  b.box([-hw + .13, 1.16, .99], [hw - .13, 1.73, 1.006], K.glass, 'pz');
  b.box([-hw + .08, 1.2, -zBody + .02], [hw - .08, 1.78, .94], K.glass, 'px nx nz');
  b.set(PART.body);
  for (const z of [.02, -1.0, -zBody + .03]) b.box([-hw + .07, 1.2, z - .05], [hw - .07, 1.78, z + .05], K.body, 'px nx');
  b.box([-hw + .06, 1.78, -zBody - .01], [hw - .06, 1.99, .99], K.top, 'px nx py pz nz');
  // Spare wheel on the back door (does not spin).
  b.wheel([0, 1.02, -zBody - .13], .36, .22, 'z', -1, { colours: { tyre: K.tyre, hub: K.hub, hubDark: K.hubDark } });
  b.set(PART.lamp);
  for (const s of [-1, 1]) b.box([s * .72 - .07, .78, -zBody - .005], [s * .72 + .07, .92, -zBody + .02], K.rear, 'nz');
  // Road wheels (part per wheel, pivot at the hub).
  const wx = dims.track / 2;
  [[PART.wheelFL, 1, zf], [PART.wheelFR, -1, zf], [PART.wheelRL, 1, -zf], [PART.wheelRR, -1, -zf]].forEach(([id, side, z]) => {
    const c = [side * wx, r, z];
    b.set(id, c).wheel(c, r, dims.wheelWidth, 'x', side, { colours: { tyre: K.tyre, hub: K.hub, hubDark: K.hubDark } });
  });
  return b.build();
}
