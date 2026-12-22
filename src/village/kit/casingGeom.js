// Pure geometry of the наличник parts (no three.js): outlines extruded off the wall, mouldings
// swept along the window, fretwork strokes turned into outlines. Every part becomes a list of
// triangles [[x, y, z] x 3] in window-local metres, wound counter-clockwise seen from outside
// (so the builder's face normal points out). No back faces: parts lie on the wall or on a board.

const area2 = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
export const signedArea = pts => area2(pts) / 2;

// Ear clipping of a simple polygon (2D). Returns index triples, counter-clockwise.
export function earClip(pts) {
  const n = pts.length;
  if (n < 3) return [];
  let idx = [...Array(n).keys()];
  if (area2(pts) < 0) idx.reverse();
  const out = [];
  const cross = (a, b, c) => (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
  const inside = (p, a, b, c) => {
    const P = pts[p], A = pts[a], B = pts[b], C = pts[c];
    const d1 = (B[0] - A[0]) * (P[1] - A[1]) - (B[1] - A[1]) * (P[0] - A[0]);
    const d2 = (C[0] - B[0]) * (P[1] - B[1]) - (C[1] - B[1]) * (P[0] - B[0]);
    const d3 = (A[0] - C[0]) * (P[1] - C[1]) - (A[1] - C[1]) * (P[0] - C[0]);
    return d1 >= -1e-12 && d2 >= -1e-12 && d3 >= -1e-12;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cross(a, b, c) <= 1e-12) continue;
      let ear = true;
      for (const j of idx) {
        if (j === a || j === b || j === c) continue;
        if (pts[j][0] === pts[b][0] && pts[j][1] === pts[b][1]) continue;
        if (inside(j, a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push([a, b, c]); idx.splice(i, 1); clipped = true; break;
    }
    if (!clipped) { // degenerate rest (collinear points): drop the flattest vertex
      let best = 0, bv = Infinity;
      for (let i = 0; i < idx.length; i++) {
        const v = Math.abs(cross(idx[(i + idx.length - 1) % idx.length], idx[i], idx[(i + 1) % idx.length]));
        if (v < bv) { bv = v; best = i; }
      }
      idx.splice(best, 1);
    }
  }
  if (idx.length === 3 && cross(idx[0], idx[1], idx[2]) > 1e-12) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

// Outline (2D, any winding) standing d proud of z: front face and side walls.
export function shapeTris(pts, z, d, { sides = true } = {}) {
  const P = area2(pts) < 0 ? [...pts].reverse() : pts, out = [];
  for (const [a, b, c] of earClip(P)) out.push([[P[a][0], P[a][1], z + d], [P[b][0], P[b][1], z + d], [P[c][0], P[c][1], z + d]]);
  if (sides) for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6) continue;
    const a = [p[0], p[1], z], b = [q[0], q[1], z], c = [q[0], q[1], z + d], e = [p[0], p[1], z + d];
    out.push([a, b, c], [a, c, e]);
  }
  return out;
}

// Moulding swept across the window: prof = [[y, z, halfLength], ...] from the bottom front edge
// up to the top front edge (z out of the wall); closed at the wall (z = 0) at both ends.
// A half length that changes along the profile flares the moulding (a cove widening upward).
export function sweepTris(prof, z0 = 0) {
  const sec = [[prof[0][0], 0, prof[0][2]], ...prof, [prof.at(-1)[0], 0, prof.at(-1)[2]]];
  const out = [];
  for (let i = 0; i < sec.length - 1; i++) {
    const [y0, za, h0] = sec[i], [y1, zb, h1] = sec[i + 1];
    if (Math.abs(y1 - y0) < 1e-7 && Math.abs(zb - za) < 1e-7) continue;
    const a = [-h0, y0, z0 + za], b = [h0, y0, z0 + za], c = [h1, y1, z0 + zb], e = [-h1, y1, z0 + zb];
    out.push([a, b, c], [a, c, e]);
  }
  // End caps: the section polygon in (y, z) at x = +h (right) and x = -h (left).
  const yz = sec.map(s => [s[0], s[1]]);
  const flip = area2(yz) < 0;
  for (const [i, j, k] of earClip(flip ? [...yz].reverse() : yz)) {
    const m = flip ? (t => sec.length - 1 - t) : (t => t);
    const A = sec[m(i)], B = sec[m(j)], C = sec[m(k)];
    out.push([[A[2], A[0], z0 + A[1]], [B[2], B[0], z0 + B[1]], [C[2], C[0], z0 + C[1]]]);
    out.push([[-A[2], A[0], z0 + A[1]], [-C[2], C[0], z0 + C[1]], [-B[2], B[0], z0 + B[1]]]);
  }
  return out;
}

// Centre line -> outline of a stroke of width w (mitred joints, clamped), ends square.
export function strokeOutline(line, w) {
  const L = [], R = [], n = line.length, h = w / 2;
  for (let i = 0; i < n; i++) {
    const p = line[i], a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    let k = 1;
    if (i > 0 && i < n - 1) {
      const ux = p[0] - a[0], uy = p[1] - a[1], ul = Math.hypot(ux, uy) || 1, vx = b[0] - p[0], vy = b[1] - p[1], vl = Math.hypot(vx, vy) || 1;
      const cosHalf = Math.sqrt(Math.max(.05, (1 + (ux * vx + uy * vy) / (ul * vl)) / 2));
      k = Math.min(1.6, 1 / cosHalf);
    }
    L.push([p[0] - ty * h * k, p[1] + tx * h * k]); R.push([p[0] + ty * h * k, p[1] - tx * h * k]);
  }
  return [...L, ...R.reverse()];
}

// Spiral scroll centre line: centre (cx, cy), start radius r, turning `turns` revolutions
// inward from angle a0 (radians), dir +1 counter-clockwise, -1 clockwise, inner radius r * inner.
export function scrollLine(cx, cy, r, a0, turns, dir = 1, n = 9, inner = .38) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = a0 + dir * t * turns * Math.PI * 2, rr = r * (1 - (1 - inner) * t);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

// Quadratic Bézier points (n segments) from a through control c to b.
export function bez(a, c, b, n = 6) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return out;
}

// Box part (centre x, bottom y, width w, height h, depth d at z) as triangles: five faces, no back.
export function boxTris(p) {
  const x0 = p.x - p.w / 2, x1 = p.x + p.w / 2, y0 = p.y, y1 = p.y + p.h, z0 = p.z, z1 = p.z + p.d;
  return shapeTris([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1 - z0);
}

// Triangles of any part of nalichniki.js.
export function partTris(p) {
  if (p.kind === 'box') return boxTris(p);
  if (p.kind === 'poly' || p.kind === 'shape') return shapeTris(p.pts, p.z, p.d, p);
  if (p.kind === 'stroke') return shapeTris(strokeOutline(p.line, p.w), p.z, p.d, p);
  if (p.kind === 'sweep') return sweepTris(p.prof, p.z);
  return [];
}

// 2D extent of a part (front view): [x0, y0, x1, y1].
export function partBounds(p) {
  let pts;
  if (p.kind === 'box') pts = [[p.x - p.w / 2, p.y], [p.x + p.w / 2, p.y + p.h]];
  else if (p.kind === 'stroke') pts = strokeOutline(p.line, p.w);
  else if (p.kind === 'sweep') pts = p.prof.flatMap(([y, , h]) => [[-h, y], [h, y]]);
  else pts = p.pts;
  const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
