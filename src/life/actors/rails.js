// Street railings for the herd animals (cows, horses). Pure, no three.js.
// The railings of улица Толстихина (village/street.js sidewalkRuns railings: [{ pts }]) stand just
// behind the curb, so the verge lane of the animals often lies behind one. A collider alone makes a
// herd push into a railing for ever, so every herd target goes through guide(): an animal on the
// road side keeps to the road side (a target behind a railing moves in front of it), and one
// behind a railing walks round its nearer end first. clearSpot() finds a verge spot off the road
// that is not behind a railing (the next gap), for an animal a car waits for.
import { createFenceIndex } from '../../playerMove.js';

// Lateral margin in front of a railing (m, beyond the radius), and how far past a railing end the
// detour goes (m, beyond the radius).
export const RAILS = Object.freeze({ front: .45, round: 1.2, side: .3 });

// runs: railing polylines [{ pts: [[x, z], ...] }]; roads: space.js createRoadIndex (which side of
// each run faces the road).
export function createRails(runs = [], roads = null) {
  const segments = [], list = [];
  for (const run of runs) {
    const pts = run.pts ?? [], segs = [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az);
      if (!l) continue;
      segs.push({ ax, az, bx, bz, l, tx: (bx - ax) / l, tz: (bz - az) / l, nx: 0, nz: 0 });
      segments.push({ a: pts[i - 1], b: pts[i] });
    }
    if (!segs.length) continue;
    // Road side: the normal that leads deeper into the road, voted over the run.
    let vote = 0;
    for (const s of segs) {
      const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
      vote += (roads?.depth(mx - s.tz * 1.5, mz + s.tx * 1.5) ?? 0) - (roads?.depth(mx + s.tz * 1.5, mz - s.tx * 1.5) ?? 0);
    }
    const sign = vote >= 0 ? 1 : -1;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const s of segs) {
      s.nx = -s.tz * sign; s.nz = s.tx * sign;
      x0 = Math.min(x0, s.ax, s.bx); x1 = Math.max(x1, s.ax, s.bx); z0 = Math.min(z0, s.az, s.bz); z1 = Math.max(z1, s.az, s.bz);
    }
    const f = segs[0], l = segs[segs.length - 1];
    // Ends with the outward tangent and the road normal there.
    const ends = [{ x: f.ax, z: f.az, tx: -f.tx, tz: -f.tz, nx: f.nx, nz: f.nz }, { x: l.bx, z: l.bz, tx: l.tx, tz: l.tz, nx: l.nx, nz: l.nz }];
    list.push({ segs, ends, x0, x1, z0, z1 });
  }
  const index = createFenceIndex(segments);
  const P = {}, Q = {};

  // Nearest point of a run: { px, pz, nx, nz, side (> 0 road side), end (-1 before the first point,
  // 1 past the last, 0 alongside) }.
  function project(run, x, z, out) {
    let best = Infinity;
    const n = run.segs.length;
    for (let i = 0; i < n; i++) {
      const s = run.segs[i], raw = ((x - s.ax) * s.tx + (z - s.az) * s.tz) / s.l, t = Math.max(0, Math.min(1, raw));
      const px = s.ax + (s.bx - s.ax) * t, pz = s.az + (s.bz - s.az) * t, d = (x - px) ** 2 + (z - pz) ** 2;
      if (d < best - 1e-9) {
        best = d;
        out.px = px; out.pz = pz; out.nx = s.nx; out.nz = s.nz;
        out.side = (x - px) * s.nx + (z - pz) * s.nz;
        out.end = i === 0 && raw < 0 ? -1 : i === n - 1 && raw > 1 ? 1 : 0;
      }
    }
    return out;
  }
  // Distance from segment (ax, az) -> (bx, bz) to a run, if under `within` (else Infinity).
  function runDistance(run, ax, az, bx, bz, within) {
    if (Math.min(ax, bx) > run.x1 + within || Math.max(ax, bx) < run.x0 - within || Math.min(az, bz) > run.z1 + within || Math.max(az, bz) < run.z0 - within) return Infinity;
    let best = Infinity;
    for (const s of run.segs) best = Math.min(best, segSegDist(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz));
    return best;
  }
  // The straight walk (x, z) -> (tx, tz) of radius r comes closer to the run than r + 0.05 m and
  // closer than it already is (so a walk away from a railing it touches is open).
  function hits(run, x, z, tx, tz, r) {
    const path = runDistance(run, x, z, tx, tz, r + .1);
    return path < r + .05 && path < runDistance(run, x, z, x, z, 1e9) - .02;
  }
  const hitsAny = (x, z, tx, tz, r) => { for (const R of list) if (hits(R, x, z, tx, tz, r)) return true; return false; };

  return {
    runs: list,
    segments,
    // Segment ab passes through or within radius of a railing (playerMove.js fence rule).
    blockedMove(ax, az, bx, bz, radius) { return list.length > 0 && index.blockedMove(ax, az, bx, bz, radius); },
    // An animal of radius r at (x, z) overlapping a railing: the spot r + 0.1 m off it on the side
    // it is on (the road side when on the line). -> out {x, z}, or null when clear.
    pushOut(x, z, r, out = {}) {
      for (const R of list) {
        if (runDistance(R, x, z, x, z, r) >= r + .05) continue;
        const p = project(R, x, z, P), s = p.side < -1e-3 ? -1 : 1;
        if (p.end !== 0) {
          const d = Math.hypot(x - p.px, z - p.pz) || 1;
          out.x = p.px + (x - p.px) / d * (r + .1); out.z = p.pz + (z - p.pz) / d * (r + .1);
        } else { out.x = p.px + p.nx * s * (r + .1); out.z = p.pz + p.nz * s * (r + .1); }
        return out;
      }
      return null;
    },
    // Railing-aware target for a herd animal at (x, z), radius r, heading for (tx, tz). -> out {x, z,
    // mode: 'direct' (the target itself), 'front' (in front of the railing it stands behind),
    // 'round' (a spot past a railing end on the way)}
    guide(x, z, r, tx, tz, out = {}) {
      out.x = tx; out.z = tz; out.mode = 'direct';
      // The railing in the way: the one nearest to the animal among those the walk comes close to.
      let run = null, bd = Infinity;
      for (const R of list) {
        if (!hits(R, x, z, tx, tz, r)) continue;
        const d = runDistance(R, x, z, x, z, 1e9);
        if (d < bd) { bd = d; run = R; }
      }
      if (!run) return out;
      const pa = project(run, x, z, P), pt = project(run, tx, tz, Q);
      // On the road side (or past an end) and the target behind the railing: in front of it instead.
      if (!(pa.end === 0 && pa.side < 0) && pt.end === 0) {
        const gx = pt.px + pt.nx * (r + RAILS.front), gz = pt.pz + pt.nz * (r + RAILS.front);
        if (!hitsAny(x, z, gx, gz, r)) { out.x = gx; out.z = gz; out.mode = 'front'; return out; }
      }
      // Round an end: alongside the railing, to a spot past the end on the animal's own side; past
      // the end already, to a spot beside the end on the side of the goal (the road side, unless the
      // target lies beyond the railing's end on the yard side), from where the goal is open.
      let E = null;
      if (pa.end !== 0) E = run.ends[pa.end < 0 ? 0 : 1];
      else {
        let bc = Infinity;
        for (const e of run.ends) {
          const wx = e.x + e.tx * (r + RAILS.round), wz = e.z + e.tz * (r + RAILS.round);
          const c = Math.hypot(wx - x, wz - z) + Math.hypot(tx - wx, tz - wz);
          if (c < bc) { bc = c; E = e; }
        }
      }
      const goal = pt.end !== 0 && pt.side < 0 ? -1 : 1;
      const lat = (pa.end === 0 ? Math.sign(pa.side || 1) : goal) * (r + RAILS.side);
      out.x = E.x + E.tx * (r + RAILS.round) + E.nx * lat;
      out.z = E.z + E.tz * (r + RAILS.round) + E.nz * lat;
      out.mode = 'round';
      return out;
    },
  };
}

// Distance between segments ab and cd (0 when they cross).
const cr = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
function segSegDist(ax, az, bx, bz, cx, cz, dx, dz) {
  const d1 = cr(ax, az, bx, bz, cx, cz), d2 = cr(ax, az, bx, bz, dx, dz), d3 = cr(cx, cz, dx, dz, ax, az), d4 = cr(cx, cz, dx, dz, bx, bz);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.sqrt(Math.min(pointSeg(ax, az, cx, cz, dx, dz), pointSeg(bx, bz, cx, cz, dx, dz), pointSeg(cx, cz, ax, az, bx, bz), pointSeg(dx, dz, ax, az, bx, bz)));
}
function pointSeg(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
  return (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
}
