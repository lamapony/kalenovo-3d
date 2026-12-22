// Procedural "bukhanka" (UAZ-452-like van: one rounded box, short low snout under an upright
// two-pane windshield, round roof edges, a row of small side windows, two rear doors). Pure, no
// three.js. Same frame and vertex scheme as model.js; the body is PART.paint (the instance's paint,
// types.js), the vertex colour of those is a shade.
import { createBuilder, hexToLinear, PART } from './model.js';

// Rounded UAZ-452 proportions (m).
export const BUKHANKA_DIMS = Object.freeze({ length: 4.46, width: 1.97, height: 2.06, wheelbase: 2.3, track: 1.44, wheelRadius: .39, wheelWidth: .24, clearance: .3 });

const COLORS = Object.freeze({ dark: '#202120', tyre: '#1b1b1a', hub: '#3b4232', hubDark: '#272b22', glass: '#26343c', lamp: '#e6e0cc', rear: '#8a1d1d', grille: '#1c1d1c', arch: '#121212' });

export function buildBukhankaGeometry(dims = BUKHANKA_DIMS) {
  const K = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, hexToLinear(v)]));
  const paint = [1, 1, 1], shade = [.9, .9, .9];
  const b = createBuilder();
  const hl = dims.length / 2, hw = dims.width / 2, zf = dims.wheelbase / 2, r = dims.wheelRadius, H = dims.height;
  const y0 = .42, bumper = .1;
  const zb = hl - bumper; // body ends; bumpers stick out to the full length
  // The loaf: snout, windshield, rounded front roof edge, long box, rounded rear.
  const body = [
    { z: zb, hw: hw - .14, y0: y0 + .06, y1: 1.1, ct: .16, cb: .06 },
    { z: zb - .05, hw: hw - .06, y0: y0 + .02, y1: 1.2, ct: .22, cb: .06 },
    { z: zb - .14, hw: hw - .03, y0, y1: 1.86, ct: .34, cb: .06 },
    { z: zb - .3, hw, y0, y1: H - .02, ct: .34, cb: .06 },
    { z: zb - .55, hw, y0, y1: H, ct: .32, cb: .06 },
    { z: -zb + .2, hw, y0, y1: H, ct: .32, cb: .06 },
    { z: -zb + .05, hw: hw - .03, y0, y1: H - .04, ct: .3, cb: .06 },
    { z: -zb, hw: hw - .06, y0: y0 + .02, y1: H - .1, ct: .26, cb: .06 },
  ];
  b.loft(body, (seg, e) => {
    if (e === 0) return null;
    if (seg === 1 && e === 4) return [PART.glass, K.glass]; // windshield
    return [PART.paint, seg === 0 && e === 4 ? shade : paint];
  }, () => [PART.paint, shade]);
  // Windshield centre post; windows on both flanks (cab door, then four small ones); rear door windows.
  b.set(PART.paint);
  b.box([-.03, 1.2, zb - .13], [.03, 1.86, zb - .05], paint, 'py pz px nx');
  b.set(PART.glass);
  const windows = [[zb - .95, zb - .32], [.45, 1.0], [-.32, .23], [-1.09, -.54], [-1.86, -1.31]];
  for (const [za, zz] of windows) for (const s of [-1, 1]) {
    const x = s * (hw + .004);
    b.box([s > 0 ? x - .002 : x, 1.32, za], [s > 0 ? x : x + .002, 1.74, zz], K.glass, s > 0 ? 'px' : 'nx');
  }
  for (const s of [-1, 1]) b.box([s > 0 ? .1 : -.62, 1.36, -zb - .006], [s > 0 ? .62 : -.1, 1.76, -zb - .004], K.glass, 'nz');
  b.set(PART.body);
  // Chassis and axles.
  b.box([-.45, dims.clearance, -zb + .3], [.45, y0 + .02, zb - .3], K.dark, 'px nx ny pz nz');
  for (const z of [-zf, zf]) b.box([-dims.track / 2 + .1, r - .07, z - .07], [dims.track / 2 - .1, r + .07, z + .07], K.dark, 'py ny pz nz');
  // Wheel arches: dark openings on the flanks over each wheel.
  for (const z of [-zf, zf]) for (const s of [-1, 1]) {
    const x = s * (hw + .004);
    b.box([s > 0 ? x - .002 : x, y0, z - r - .1], [s > 0 ? x : x + .002, r * 2 + .08, z + r + .1], K.arch, s > 0 ? 'px' : 'nx');
  }
  // Snout: grille slots, round-ish headlights at the corners, indicators; bumpers; rear door seam.
  b.box([-.3, .6, zb - .005], [.3, .98, zb + .004], K.grille, 'pz');
  b.set(PART.head);
  for (const s of [-1, 1]) b.box([s * .6 - .1, .72, zb - .02], [s * .6 + .1, .92, zb + .006], K.lamp, 'pz');
  b.set(PART.body);
  b.box([-hw + .06, .34, zb - .02], [hw - .06, .48, hl], K.dark, 'px nx py ny pz nz');
  b.box([-hw + .06, .34, -hl], [hw - .06, .48, -zb + .02], K.dark, 'px nx py ny pz nz');
  b.box([-.012, .5, -zb - .008], [.012, 1.82, -zb - .004], K.dark, 'nz');
  b.set(PART.lamp);
  for (const s of [-1, 1]) b.box([s * (hw - .16) - .07, .62, -zb - .01], [s * (hw - .16) + .07, .84, -zb - .004], K.rear, 'nz');
  // Road wheels (part per wheel, pivot at the hub).
  const wx = dims.track / 2;
  [[PART.wheelFL, 1, zf], [PART.wheelFR, -1, zf], [PART.wheelRL, 1, -zf], [PART.wheelRR, -1, -zf]].forEach(([id, side, z]) => {
    const c = [side * wx, r, z];
    b.set(id, c).wheel(c, r, dims.wheelWidth, 'x', side, { segments: 12, colours: { tyre: K.tyre, hub: K.hub, hubDark: K.hubDark } });
  });
  return b.build();
}
