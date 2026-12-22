// Procedural Niva (VAZ-2121-like 3-door: short, square-ish body with a low hood, raked windshield,
// long door window, rear quarter window, upright tailgate, round headlights). Pure, no three.js.
// Same frame and vertex scheme as model.js; the body panels are PART.paint (the instance's paint,
// types.js), the vertex colour of those is a shade.
import { createBuilder, hexToLinear, PART } from './model.js';

// Rounded VAZ-2121 proportions (m).
export const NIVA_DIMS = Object.freeze({ length: 3.74, width: 1.68, height: 1.64, wheelbase: 2.2, track: 1.43, wheelRadius: .34, wheelWidth: .2, clearance: .22 });

const COLORS = Object.freeze({ dark: '#202120', tyre: '#1b1b1a', hub: '#8d8f8c', hubDark: '#5b5d5a', glass: '#27353d', lamp: '#e6e0cc', rear: '#8a1d1d', grille: '#1c1d1c', arch: '#121212' });

export function buildNivaGeometry(dims = NIVA_DIMS) {
  const K = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, hexToLinear(v)]));
  const paint = [1, 1, 1], shade = [.88, .88, .88];
  const b = createBuilder();
  const hl = dims.length / 2, hw = dims.width / 2, zf = dims.wheelbase / 2, r = dims.wheelRadius;
  const belt = .95, roof = dims.height, y0 = .38;
  // Lower body: nose, low hood rising to the cowl, flat flanks, tail.
  const lower = [
    { z: hl - .06, hw: hw - .05, y0: y0 + .04, y1: .8, ct: .06, cb: .05 },
    { z: hl - .14, hw, y0, y1: .88, ct: .08, cb: .05 },
    { z: .76, hw, y0, y1: belt, ct: .06, cb: .05 },
    { z: -hl + .14, hw, y0, y1: belt, ct: .06, cb: .05 },
    { z: -hl + .04, hw: hw - .04, y0: y0 + .03, y1: belt - .03, ct: .06, cb: .05 },
  ];
  b.loft(lower, (seg, e) => (e === 0 ? null : [PART.paint, e === 4 && seg === 0 ? shade : paint]), () => [PART.paint, shade]);
  // Greenhouse: windshield, A pillar, door window, B pillar, quarter window, C pillar, rear window.
  const gw = hw - .07;
  const cabin = [
    { z: .74, hw: gw, y0: belt, y1: belt + .02, ct: .01 },
    { z: .08, hw: gw - .02, y0: belt, y1: roof - .02, ct: .1 },
    { z: -.02, hw: gw - .02, y0: belt, y1: roof, ct: .1 },
    { z: -.5, hw: gw - .02, y0: belt, y1: roof, ct: .1 },
    { z: -.62, hw: gw - .02, y0: belt, y1: roof, ct: .1 },
    { z: -1.5, hw: gw - .02, y0: belt, y1: roof - .01, ct: .1 },
    { z: -1.68, hw: gw - .03, y0: belt, y1: roof - .04, ct: .09 },
  ];
  const sideGlass = new Set([1, 3]);
  b.loft(cabin, (seg, e) => {
    if (e === 0 || e === 1 || e === 7) return null;
    if (seg === 0) return e === 4 ? [PART.glass, K.glass] : [PART.paint, paint];
    if ((e === 2 || e === 6) && sideGlass.has(seg)) return [PART.glass, K.glass];
    return [PART.paint, paint];
  }, end => (end ? [PART.glass, K.glass] : null));
  b.set(PART.body);
  // Chassis under the body and axles, so the body never floats above the wheels.
  b.box([-.42, dims.clearance, -hl + .3], [.42, y0 + .02, hl - .3], K.dark, 'px nx ny pz nz');
  for (const z of [-zf, zf]) b.box([-dims.track / 2 + .1, r - .06, z - .06], [dims.track / 2 - .1, r + .06, z + .06], K.dark, 'py ny pz nz');
  // Wheel arches: dark openings on the flanks over each wheel.
  for (const z of [-zf, zf]) for (const s of [-1, 1]) {
    const x = s * (hw + .004);
    b.box([s > 0 ? x - .002 : x, y0, z - r - .1], [s > 0 ? x : x + .002, r * 2 + .06, z + r + .1], K.arch, s > 0 ? 'px' : 'nx');
  }
  // Front: grille between round-ish headlights, bumpers, mirrors; rear: tail lamps.
  b.box([-.36, .56, hl - .07], [.36, .74, hl - .055], K.grille, 'pz');
  b.set(PART.head);
  for (const s of [-1, 1]) b.box([s * .6 - .09, .58, hl - .07], [s * .6 + .09, .76, hl - .05], K.lamp, 'pz');
  b.set(PART.body);
  b.box([-hw + .02, .3, hl - .08], [hw - .02, .42, hl], K.dark, 'px nx py ny pz nz');
  b.box([-hw + .02, .3, -hl], [hw - .02, .42, -hl + .08], K.dark, 'px nx py ny pz nz');
  for (const s of [-1, 1]) b.box([s > 0 ? gw : -gw - .1, 1.0, .58], [s > 0 ? gw + .1 : -gw, 1.08, .64], K.dark, 'px nx py pz nz');
  b.set(PART.lamp);
  for (const s of [-1, 1]) b.box([s * .66 - .1, .62, -hl + .035], [s * .66 + .1, .78, -hl + .05], K.rear, 'nz');
  // Road wheels (part per wheel, pivot at the hub).
  const wx = dims.track / 2;
  [[PART.wheelFL, 1, zf], [PART.wheelFR, -1, zf], [PART.wheelRL, 1, -zf], [PART.wheelRR, -1, -zf]].forEach(([id, side, z]) => {
    const c = [side * wx, r, z];
    b.set(id, c).wheel(c, r, dims.wheelWidth, 'x', side, { colours: { tyre: K.tyre, hub: K.hub, hubDark: K.hubDark } });
  });
  return b.build();
}
