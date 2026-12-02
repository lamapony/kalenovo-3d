// Road and waterway ribbon shape, shared by the drawn ribbons (paths.js) and the dog's walk
// surface (life/surface.js), so both use the very same numbers. Pure, no three.js.
import { season } from './season.js';

// Cross-section height profile (metres above the sampled ground) for offset o.
export function ribbonProfile(o, hw, bank, water) {
  const a = Math.abs(o);
  if (water) return a > hw ? .1 * Math.sin(Math.PI * Math.min(1, (a - hw) / bank)) : -.02;
  // Just outside the track: a low grass lip, then the ribbon settles back onto the ground.
  if (a > hw && season.summer) return .08 * Math.sin(Math.PI * Math.min(1, (a - hw) / bank));
  if (a > hw) return .17 * Math.sin(Math.PI * Math.min(1, (a - hw) / bank)) * (1 - .25 * Math.min(1, (a - hw) / bank));
  return .02 * (1 - (a / hw) ** 2);
}

export function smooth01(t) { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); }

// Vertex grid of a continuous ribbon along a polyline, resampled every `step` metres to follow the
// terrain. Rows are samples along the line, columns the cross-section offsets: uniform, or
// dense = [bank columns per side, track columns] so the track has denser vertices than its banks.
// Row i, column j is vertex i * (columns + 1) + j; pos holds x, y, z per vertex; per row: dist
// (chainage), tx (tangent x) and fade (0..1, a free end dissolving over fadeStart / fadeEnd metres).
// Bends are mitred (widened) so the road keeps its width. null for fewer than two samples.
export function ribbonVertices(points, width, bank, ground, { water = false, lift = .1, columns = 14, step = 2.2, fadeStart = 0, fadeEnd = 0, dense = null } = {}) {
  const hw = width / 2, W2 = hw + bank;
  const offsets = [];
  if (dense) {
    const [nb, nr] = dense;
    for (let j = 0; j < nb; j++) offsets.push(-W2 + bank * j / nb);
    for (let j = 0; j < nr; j++) offsets.push(-hw + 2 * hw * j / nr);
    for (let j = 0; j <= nb; j++) offsets.push(hw + bank * j / nb);
    columns = offsets.length - 1;
  } else for (let j = 0; j <= columns; j++) offsets.push(-W2 + 2 * W2 * j / columns);
  const samples = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i], len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) samples.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
  }
  if (samples.length < 2) return null;
  let total = 0;
  for (let i = 1; i < samples.length; i++) total += Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1]);
  const fadeAt = d => Math.min(fadeStart > 0 ? smooth01(d / fadeStart) : 1, fadeEnd > 0 ? smooth01((total - d) / fadeEnd) : 1);
  const pos = [], dists = [], txs = [], fades = [];
  let dist = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i], prev = samples[Math.max(0, i - 1)], next = samples[Math.min(samples.length - 1, i + 1)];
    if (i > 0) dist += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    let tx = next[0] - prev[0], tz = next[1] - prev[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    let miter = 1;
    if (i > 0 && i < samples.length - 1) {
      const ax = p[0] - prev[0], az = p[1] - prev[1], al = Math.hypot(ax, az) || 1;
      miter = Math.min(1.6, 1 / Math.max(.2, Math.abs((ax / al) * tx + (az / al) * tz)));
    }
    const nx = -tz * miter, nz = tx * miter;
    for (let j = 0; j <= columns; j++) {
      const o = offsets[j];
      const x = p[0] + nx * o, z = p[1] + nz * o;
      pos.push(x, ground(x, z) + lift + ribbonProfile(o, hw, bank, water), z);
    }
    dists.push(dist); txs.push(tx); fades.push(fadeAt(dist));
  }
  return { hw, bank, columns, offsets, rows: samples.length, pos, dists, txs, fades };
}
