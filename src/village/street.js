// Observed centreline of улица Толстихина (pure, no three.js). The OSM way sits up to 4 m off
// the road the street imagery was captured on, so in perpendicular views the camera stood on
// the verge. `centreline` ([lat, lon] points, derived from the capture positions only, see
// DATA-SOURCES.md) replaces the OSM vertices between its first and last point; OSM is kept
// beyond both ends. Returns a new feature list; other features are passed through untouched.
import { toLocal } from '../geo.js';

const toLonLat = ([x, z], meta) => [meta.centerLon + x / meta.metersPerDegLon, meta.centerLat - z / meta.metersPerDegLat];

// Chainage and distance of point p on polyline pts (local metres).
function project(p, pts) {
  let best = { d: Infinity, s: 0 }, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (!len) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (len * len)));
    const d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    if (d < best.d) best = { d, s: acc + t * len };
    acc += len;
  }
  return best;
}

export function alignStreet(features, meta, centreline, { name = 'улица Толстихина', maxOffset = 8 } = {}) {
  if (!Array.isArray(centreline) || centreline.length < 2) return features;
  const observed = centreline.map(([lat, lon]) => toLocal(lon, lat, meta));
  return features.map(f => {
    if (f.properties?.name !== name || f.geometry?.type !== 'LineString') return f;
    const pts = f.geometry.coordinates.map(([lon, lat]) => toLocal(lon, lat, meta));
    const mine = observed.map(p => ({ p, ...project(p, pts) })).filter(o => o.d < maxOffset);
    if (mine.length < 2) return f;
    mine.sort((a, b) => a.s - b.s);
    const s0 = mine[0].s, s1 = mine[mine.length - 1].s;
    const before = [], after = [];
    let acc = 0;
    pts.forEach((p, i) => {
      if (i) acc += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      if (acc < s0 - 1) before.push(p); else if (acc > s1 + 1) after.push(p);
    });
    const coords = [...before, ...mine.map(o => o.p), ...after].map(p => toLonLat(p, meta));
    return { ...f, geometry: { ...f.geometry, coordinates: coords } };
  });
}
