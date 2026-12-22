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

// Observed mouth of a road that ends on улица Толстихина (doc.junctionMouth: { replaces: [lat, lon],
// points: [[lat, lon], ...], asphaltM, widthM }). The OSM end vertex `replaces` of the joining way (any road
// way but the main street) gives way to `points`, in order towards the junction; the way is tagged
// with `asphaltEndM` (and `asphaltWidthM`, the flared mouth) so the paths draw its last metres as asphalt.
// mouth.corner ([lat, lon] curb line of the rounded corner beside the mouth, from the main street curb
// outwards, plot on its right) is passed on as `asphaltCorner` ([lon, lat]). Pure; other features untouched.
export function alignWayEnd(features, meta, mouth, { name = 'улица Толстихина', tolerance = 1 } = {}) {
  if (!mouth?.replaces || !Array.isArray(mouth.points) || !mouth.points.length) return features;
  const target = toLocal(mouth.replaces[1], mouth.replaces[0], meta);
  const near = c => { const p = toLocal(c[0], c[1], meta); return Math.hypot(p[0] - target[0], p[1] - target[1]) < tolerance; };
  const observed = mouth.points.map(([lat, lon]) => [lon, lat]);
  return features.map(f => {
    if (f.properties?.name === name || f.properties?.layer !== 'road' || f.geometry?.type !== 'LineString') return f;
    const c = f.geometry.coordinates;
    if (c.length < 2) return f;
    // The mouth always ends the coordinate list, so `asphaltEndM` counts from the last vertex.
    const coords = near(c[c.length - 1]) ? [...c.slice(0, -1), ...observed]
      : near(c[0]) ? [...c.slice(1).reverse(), ...observed] : null;
    if (!coords) return f;
    const corner = Array.isArray(mouth.corner) && mouth.corner.length > 1 ? { asphaltCorner: mouth.corner.map(([lat, lon]) => [lon, lat]) } : {};
    return { ...f, properties: { ...f.properties, asphaltEndM: mouth.asphaltM ?? 0, asphaltWidthM: mouth.widthM ?? 0, ...corner }, geometry: { ...f.geometry, coordinates: coords } };
  });
}

// Last `len` metres of a local polyline (from the end), in the original order.
export function polylineTail(points, len) {
  const out = [points[points.length - 1]];
  let left = len;
  for (let i = points.length - 1; i > 0 && left > 0; i--) {
    const a = points[i - 1], b = points[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d >= left) { const t = left / d; out.push([b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t]); left = 0; }
    else { out.push(a); left -= d; }
  }
  return out.reverse();
}

// Points every `step` metres along a local polyline (both ends kept).
export function resample(points, step = 1) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

// Each point of a polyline moved sideways by off(i, n) metres (positive: to the right of the
// direction of travel, seen from above with x east and z south).
export function offsetPolyline(points, off) {
  const n = points.length;
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const o = typeof off === 'function' ? off(i, n) : off;
    return [p[0] - (b[1] - a[1]) / len * o, p[1] + (b[0] - a[0]) / len * o];
  });
}

// Asphalt that fills a rounded corner up to its curb (junctionMouth.corner, plot on the right): a
// ribbon centreline `inset` metres from the curb towards the road and its width.
export function cornerFill(curb, { inset = 2.9, width = 6.4 } = {}) {
  return { pts: offsetPolyline(resample(curb, 1), -inset), width };
}

// Chainage range [s0, s1] of the two ends on a polyline, or null if either is off it.
export function chainageRange(points, ends, maxOffset = 10) {
  if (!ends || ends.length < 2) return null;
  const a = project(ends[0], points), b = project(ends[1], points);
  return a.d > maxOffset || b.d > maxOffset ? null : [Math.min(a.s, b.s), Math.max(a.s, b.s)];
}

// Observed stretches without railing (doc.railGaps: [{ from: [lat, lon], to: [lat, lon] }], points
// on the south verge) as wide gate-like breaks { x, z, w } for sidewalkRuns.
export function railGapBreaks(gaps, meta) {
  return (gaps || []).map(({ from, to }) => {
    const a = toLocal(from[1], from[0], meta), b = toLocal(to[1], to[0], meta);
    return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, w: Math.max(0, Math.hypot(b[0] - a[0], b[1] - a[1]) - 2.4) };
  });
}

// Gates of the passport plots (kit layout plots) as { x, z, w, noRailBreak } (world): breaks in
// the railing runs, and keep-clear spots for the power line.
export function plotGates(plots) {
  return plots.flatMap(p => p.fences.flatMap(f => f.gates.map(g => {
    const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]) || 1;
    return { x: f.a[0] + (f.b[0] - f.a[0]) * g.t / len, z: f.a[1] + (f.b[1] - f.a[1]) * g.t / len, w: g.type === 'wicket' ? 1.2 : g.width + 1.5, noRailBreak: g.railBreak === false };
  })));
}
// Curb and railing runs of улица Толстихина exactly as drawn (buildings.js): lines the street's
// local polylines, plots the passport plots, doc the passport file (sidewalkEnds, railGaps,
// railPatternAnchor, northRail, junctionMouth.corner). Null without sidewalkEnds.
export function mainSidewalkRuns(lines, plots, doc, meta, roadHalf) {
  const ll = p => toLocal(p[1], p[0], meta);
  const ends = doc.sidewalkEnds?.map(ll);
  if (!ends) return null;
  const breaks = [...plotGates(plots).filter(g => !g.noRailBreak), ...railGapBreaks(doc.railGaps, meta)];
  const anchor = doc.railPatternAnchor && ll(doc.railPatternAnchor);
  const north = doc.northRail && [doc.northRail.from, doc.northRail.to].map(ll);
  const corner = doc.junctionMouth?.corner?.map(ll);
  return sidewalkRuns(lines, ends, { roadHalf, gates: breaks, anchor, north, corner });
}

// Curb and railing runs along the south edge of the street between the two observed ends (east
// part: a concrete curb, a walkway and black metal railing sections on the south side, broken at
// every gate and drive and now and then). lines: local polylines; ends: two [x, z] points;
// gates: [{ x, z, w }] gate centres (world). anchor: [x, z] where the random section pattern
// starts; the run before it (an end extended later from a ref, east/004 S) has no random breaks,
// so the sections further along stay where they were. north: two [x, z] points of the one north
// verge run. corner: local curb line of the rounded corner at the east end (junctionMouth.corner,
// from the main street curb outwards, plot on the right): its curb, and a railing that leaves the
// curb where the corner starts and stands railBackM behind it at the far end, with the walkway
// between (Street View east/002 S). Returns { curbs, railings }: [{ side, pts }], north last.
export function sidewalkRuns(lines, ends, { roadHalf = 5, gates = [], seed = 5, step = 1, anchor = null, north = null, corner = null, railBackM = 1.4 } = {}) {
  const curbs = [], railings = [];
  if (!ends || ends.length < 2) return { curbs, railings };
  let state = seed >>> 0 || 1;
  const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (const line of lines) {
    const a = project(ends[0], line), b = project(ends[1], line);
    if (a.d > 10 || b.d > 10) continue;
    const s0 = Math.min(a.s, b.s), s1 = Math.max(a.s, b.s);
    const an = anchor ? project(anchor, line) : null;
    const sAnchor = an && an.d <= 10 && an.s - s0 < s1 - an.s ? an.s : -Infinity;
    // Sample the polyline every `step` metres between s0 and s1: point, tangent, north normal.
    const samples = [];
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1], q = line[i], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!len) continue;
      const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len;
      let nx = -tz, nz = tx; if (nz > 0) { nx = -nx; nz = -nz; }
      for (let s = Math.ceil(Math.max(acc, s0) / step) * step; s <= Math.min(acc + len, s1); s += step)
        samples.push({ s, x: p[0] + tx * (s - acc), z: p[1] + tz * (s - acc), nx, nz });
      acc += len;
    }
    // South side only: the south-facing frames show the curb, walkway and railing in front of
    // the south houses; the north edge has only the one observed run below.
    for (const side of [-1]) {
      const off = side * (roadHalf + .3);
      const gateAt = gates.map(g => ({ ...project([g.x, g.z], line), g }))
        .filter(o => o.d < roadHalf + 25 && sideOf(o.g, line, o.s) === side);
      const pts = samples.map(q => [q.x + q.nx * off, q.z + q.nz * off]);
      curbs.push({ side, pts });
      let run = [], left = Infinity, gap = 0, started = false;
      for (let k = 0; k < samples.length; k++) {
        const q = samples[k];
        if (!started && q.s >= sAnchor) { started = true; left = 6 + random() * 18; }
        const blocked = gap > 0 || gateAt.some(o => Math.abs(o.s - q.s) < o.g.w / 2 + 1.2);
        if (gap > 0) gap -= step;
        if (blocked) { if (run.length > 2) railings.push({ side, pts: run }); run = []; continue; }
        run.push(pts[k]); left -= step;
        if (left <= 0) { if (run.length > 2) railings.push({ side, pts: run }); run = []; left = 6 + random() * 18; gap = 2 + random() * 6; }
      }
      if (run.length > 2) railings.push({ side, pts: run });
    }
  }
  if (corner?.length > 1) {
    const pts = resample(corner, step);
    curbs.push({ side: -1, pts, corner: true });
    railings.push({ side: -1, pts: offsetPolyline(pts, (i, n) => railBackM * i / Math.max(1, n - 1)), corner: true });
  }
  // One observed railing run on the north verge (doc.northRail, east/001 N), just behind the
  // kerb pieces, no curb; broken only at gates on that side.
  if (north?.length === 2) for (const line of lines) {
    const a = project(north[0], line), b = project(north[1], line);
    if (a.d > 10 || b.d > 10) continue;
    const s0 = Math.min(a.s, b.s), s1 = Math.max(a.s, b.s), off = roadHalf + 1;
    const gateAt = gates.map(g => ({ ...project([g.x, g.z], line), g })).filter(o => o.d < roadHalf + 25 && sideOf(o.g, line, o.s) === 1);
    let run = [], acc = 0;
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1], q = line[i], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!len) continue;
      const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len;
      let nx = -tz, nz = tx; if (nz > 0) { nx = -nx; nz = -nz; }
      for (let s = Math.ceil(Math.max(acc, s0) / step) * step; s <= Math.min(acc + len, s1); s += step) {
        if (gateAt.some(o => Math.abs(o.s - s) < o.g.w / 2 + 1.2)) { if (run.length > 2) railings.push({ side: 1, pts: run }); run = []; continue; }
        run.push([p[0] + tx * (s - acc) + nx * off, p[1] + tz * (s - acc) + nz * off]);
      }
      acc += len;
    }
    if (run.length > 2) railings.push({ side: 1, pts: run });
  }
  return { curbs, railings };
}

// Which side (1 north, -1 south) of the polyline a point lies on, at chainage s.
function sideOf(p, line, s) {
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + len >= s || i === line.length - 1) {
      const tx = (b[0] - a[0]) / (len || 1), tz = (b[1] - a[1]) / (len || 1);
      let nx = -tz, nz = tx; if (nz > 0) { nx = -nx; nz = -nz; }
      return (p.x - a[0]) * nx + (p.z - a[1]) * nz >= 0 ? 1 : -1;
    }
    acc += len;
  }
  return 1;
}
