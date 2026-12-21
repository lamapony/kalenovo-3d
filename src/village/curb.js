// Concrete curb along the south edge of улица Толстихина (street.js sidewalkRuns): one piece per
// 1 m segment of a curb line, each piece sheared so its top runs from the ground height at its start
// to the ground height at its end. Neighbouring pieces share the height of their common point, so
// the curb is one continuous line on a slope (no steps). Shared by the drawn curb (poles.js
// buildSidewalks) and the dog's walk surface (life/surface.js), so paws stand on the drawn top.
// Pure, no three.js.

// width .24 m, top .24 m above the ground, bottom .06 m under it; pieces .02 m longer than their
// segment (the overlap closes the outer corner where the line bends).
export const CURB = Object.freeze({ width: .24, top: .24, bottom: -.06, overlap: .02 });

// Pieces of one curb line pts [[x, z], ...]: { a, c, len, mx, mz, ux, uz, y0, y1, slope }, y0/y1
// the curb top at a and c (ground + CURB.top), slope dy per metre along the piece.
export function curbPieces(pts, ground, top = CURB.top) {
  const out = [];
  let ya = pts.length ? ground(pts[0][0], pts[0][1]) + top : 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i], dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
    const yc = ground(c[0], c[1]) + top;
    if (len) out.push({ a, c, len, mx: (a[0] + c[0]) / 2, mz: (a[1] + c[1]) / 2, ux: dx / len, uz: dz / len, y0: ya, y1: yc, slope: (yc - ya) / len });
    ya = yc;
  }
  return out;
}

// Curb top of a piece at `along` metres from its middle (negative towards a).
export const pieceTop = (p, along) => (p.y0 + p.y1) / 2 + p.slope * along;

// Smooth, deterministic 0..1 noise along the curb from world x, z (the same value at a shared
// joint seen from either piece): thickness and width of the winter snow cap.
export function capNoise(x, z, k = 0) {
  const s = Math.sin(x * .91 + z * 1.37 + k * 2.1) * .5 + Math.sin(x * 2.3 - z * 1.9 + k * 4.7) * .3 + Math.sin(x * 5.1 + z * 4.3 + k) * .2;
  return s * .5 + .5;
}
