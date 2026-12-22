// The first snow on a roof sheet (pure geometry; emission through a TiledBuilders builder).
// A thin cover (3 to 8 cm) over each roof slope: an inner polygon and a ring along its edges,
// as many triangles as the old slab's top and sides. The vertex colour carries the data the
// roof-snow material (village/materials.js) turns into an uneven soft edge:
//   r: 0 on the slope's edge, 1 a band in (EDGE_BAND, wider on slippery roofs),
//   g: the edge kind (ridge 0, rake or hip .5, eave 1) + 2 x the sheet (SHEET: plain 0, metal
//      tile 1, ribbed metal 2), so the material knows which metal sheds and how its snow lies,
//   b: slip 0..1 x SLIP_SCALE (smooth metal and steep slopes: more roof shows, some snow slid
//      down); b = 1 (the builder's default colour: chimney caps, canopies) is not a roof cover.
// The material cuts the cover a few to 25 cm short of the eaves and rakes and thinner along the
// ridge, by world-fixed noise, with the ribs of the sheet showing near the edges.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Width of the edge ring (m) on a plain roof; slippery roofs add up to EDGE_SLIP.
export const EDGE_BAND = .35, EDGE_SLIP = .4;
export const EDGE_KIND = { ridge: 0, rake: .5, eave: 1 };
export const SLIP_SCALE = .9;
// Thickness of the cover: 3 to 8 cm from the one random draw the old slab took.
export const snowDepth = u => .03 + u * .05;

export const bandOf = slip => EDGE_BAND + EDGE_SLIP * slip;

// Roof materials whose sheets are smooth enough for the first snow to slide.
const SLIPPERY = new Set(['metal', 'corrugated', 'rusty-corrugated', 'profiled', 'metal-tile', 'seam', 'paintedMetal']);
// Slip 0..1 of a slope: smooth metal sheets, steep slopes (normal y = cos of the pitch). Over
// 0.8 (a steep metal or a mansard's lower slope) the cover also breaks into patches.
export function slipOf(material, ny) {
  const steep = Math.max(0, Math.min(1, (.8 - ny) / .3));
  return Math.min(1, (SLIPPERY.has(String(material).replace(/^roof-/, '')) ? .55 : 0) + steep * .45);
}

// Sheets the first snow slides off when steep (sheetOf): metal tile keeps thin lines along its
// courses, ribbed metal short streaks along the ribs. Plain (0) is every other roof. Only the
// kit houses (kit/house.js emitSlope) pass a sheet; outbuildings and generic roofs stay plain.
export const SHEET = { plain: 0, tile: 1, ribbed: 2 };
export function sheetOf(material) {
  const key = String(material).replace(/^roof-/, '');
  return key === 'metal-tile' ? SHEET.tile : SLIPPERY.has(key) ? SHEET.ribbed : SHEET.plain;
}
// How much of a metal slope's cover slid off, 0..1, from its slip: 0 up to about 37 degrees,
// a widening bare edge to about 50, all but thin remains past it (from SHED_ALL, about 48
// degrees, the material narrows the cover along the courses or ribs, coverKeep, and at shed 1,
// about 50 degrees, only the lines, streaks and the strip at the foot stay). Plain sheets never shed.
export const SHED = [.56, .78], SHED_ALL = .95;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const shedOfSlip = slip => smooth(SHED[0], SHED[1], slip);
// Share of each course (metal tile) or rib (ribbed sheet) the cover still holds: 1 up to SHED_ALL,
// falling smoothly to 0 at shed 1 (village/materials.js roofSnowEdge mirrors it).
export const coverKeep = shed => 1 - smooth(SHED_ALL, 1, shed);
export const shedOf = (material, ny) => (sheetOf(material) ? shedOfSlip(slipOf(material, ny)) : 0);
// Course height (m) of the metal tile (kit/materials.js roofMaterial 'metal-tile'), along v.
export const TILE_ROW = .35;

// Rib or wave pitch (m) of a roof sheet across the slope (kit/materials.js roofMaterial), so
// the cover's ribs line up with the sheet's; plain sheets a nominal 0.2 m.
const RIB = { slate: .1413, corrugated: .076, 'rusty-corrugated': .076, profiled: .275, 'metal-tile': .35, seam: .5, 'soft-tile': .25 };
export const ribPeriod = key => RIB[String(key).replace(/^roof-/, '')] ?? .2;

// Kind of each edge (pts[i] -> pts[i + 1]) of a sloped polygon: a level edge at its top is a
// ridge (or a mansard knee seen from below), a level edge at its foot an eave, the rest rakes/hips.
export function edgeKinds(pts) {
  const ys = pts.map(p => p[1]), lo = Math.min(...ys), hi = Math.max(...ys), tol = Math.max(.02, (hi - lo) * .05);
  return pts.map((a, i) => {
    const c = pts[(i + 1) % pts.length];
    if (Math.abs(a[1] - c[1]) > tol) return EDGE_KIND.rake;
    const y = (a[1] + c[1]) / 2;
    return hi - y < tol ? EDGE_KIND.ridge : y - lo < tol ? EDGE_KIND.eave : EDGE_KIND.rake;
  });
}

// Convex planar polygon pts (normal n) inset by `band` along every edge; the band shrinks on
// small slopes (at most 40 % of the nearest edge's distance from the centre). Returns the inner
// polygon and the band used.
export function insetPolygon(pts, n, band) {
  const m = pts.length, centre = pts.reduce((s, p) => add(s, p, 1 / m), [0, 0, 0]);
  const edges = pts.map((a, i) => {
    const c = pts[(i + 1) % m], e = unit(sub(c, a));
    let inward = unit(cross(n, e));
    if (dot(inward, sub(centre, a)) < 0) inward = inward.map(v => -v);
    return { a, e, inward, d: dot(inward, sub(centre, a)) };
  });
  const b = Math.min(band, .4 * Math.min(...edges.map(x => x.d)));
  const inner = pts.map((p, j) => {
    const E0 = edges[(j - 1 + m) % m], E1 = edges[j];
    // Intersection of the two offset lines in the plane: p + s * e0 + b * in0 = p + t * e1 + b * in1.
    const a0 = add(E0.a, E0.inward, b), a1 = add(E1.a, E1.inward, b);
    const w = sub(a1, a0), c = cross(E0.e, E1.e), cc = dot(c, c);
    if (cc < 1e-10) return add(p, unit(sub(centre, p)), b);
    const s = dot(cross(w, E1.e), c) / cc;
    const q = add(a0, E0.e, s);
    // A very sharp corner: keep the inner point on the way to the centre.
    return dot(sub(q, centre), sub(q, centre)) < dot(sub(p, centre), sub(p, centre)) ? q : add(p, sub(centre, p), .5);
  });
  return { inner, band: b };
}

// Emits the cover of one slope: pts the slope's top polygon already lifted to the snow surface,
// n its unit normal (up), uvOf(point) -> [u along the eave, v up the slope] in metres, kinds per
// edge (edgeKinds), slip 0..1, sheet (SHEET; uv.y must then be the roof sheet's own v, metres up
// the slope, so the tile lines sit on its courses). Builder b: its colour is set per vertex. Returns the triangle count.
export function emitRoofSnow(b, pts, n, uvOf, { kinds = edgeKinds(pts), slip = 0, sheet = SHEET.plain } = {}) {
  const { inner } = insetPolygon(pts, n, bandOf(slip));
  const vtx = (p, r, g) => { b.setColor([r, g + 2 * sheet, slip * SLIP_SCALE]); const uv = uvOf(p); return b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1]); };
  // Wound counter-clockwise seen from above the slope.
  const ccw = dot(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), n) > 0;
  const tri = (a, c, d) => (ccw ? b.tri(a, c, d) : b.tri(a, d, c));
  let count = 0;
  const centre = inner.map(p => vtx(p, 1, 1));
  for (let i = 1; i + 1 < centre.length; i++) { tri(centre[0], centre[i], centre[i + 1]); count++; }
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length, g = kinds[i];
    const a = vtx(pts[i], 0, g), c = vtx(pts[j], 0, g), ci = vtx(inner[j], 1, g), ai = vtx(inner[i], 1, g);
    tri(a, c, ci); tri(a, ci, ai); count += 2;
  }
  return count;
}

// Bare roof round a chimney or flue: an uneven ring of points (radius r0 plus up to 40 % by a
// hash of the place) round (x, z). Pure; the caller lifts them onto the roof.
export function meltRing(x, z, r0, n = 10) {
  const h = k => { const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return s - Math.floor(s); };
  return Array.from({ length: n }, (_, i) => {
    const a = (i + h(99) * .5) / n * Math.PI * 2, r = r0 * (1 + .4 * h(i));
    return [x + Math.cos(a) * r, z + Math.sin(a) * r];
  });
}
