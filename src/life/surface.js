// Walk surface for the player dog: the terrain plus the drawn road and waterway ribbons and the
// concrete curbs, so the dog stands on what is drawn instead of the bare terrain under it.
// Ribbon heights come from the same vertex grid and triangles as the drawn meshes (ribbon.js,
// paths.js), interpolated inside the triangle that holds the point; where a layer fades out
// (its translucent outer edge, a free end) the surface eases back to the terrain, so there is no
// step at a ribbon outline. Overlapping ribbons: the highest wins. Pure, no three.js.
import { ribbonVertices, smooth01 } from '../ribbon.js';
import { CURB, curbPieces, pieceTop } from '../village/curb.js';

export { CURB };

const ss = (a, b, x) => smooth01((x - a) / (b - a));
// Noise-free opacity across each drawn layer (paths.js materials) at cross-section offset o.
export const RIBBON_OPACITY = Object.freeze({
  bank: (o, hw, bank) => 1 - ss(hw + bank * .45, hw + bank - .05, Math.abs(o)), // winter snow bank
  verge: (o, hw, bank) => 1 - ss(hw + bank * .75, hw + bank, Math.abs(o)), // summer verge
  ice: (o, hw, bank) => 1 - ss(hw + bank * .4, hw + bank, Math.abs(o)), // waterways
  lane: (o, hw) => 1 - ss(hw - .8, hw, Math.abs(o)), // asphalt mouth (track layer only)
  corner: (o, hw, bank) => (1 - ss(hw - .8, hw, Math.max(o, 0))) * ss(-(hw + bank), 1.5 - hw - bank, o), // one-sided corner fill
});

// specs: [{ points, width, bank, options (ribbonVertices), layer (RIBBON_OPACITY key) }];
// curbs: [{ pts }] curb lines (village/street.js sidewalkRuns); tops: [{ positions, indices,
// bounds }] triangles drawn on top of the ground (village/kit/vergeSnow.js: slabs, kerb beams and
// boards, under their snow in winter), their height interpolated in the triangle that holds the
// point. Returns height(x, z) (the surface), lift(x, z) (height above the terrain) and
// sample(x, z) for inspection.
export function createWalkSurface(specs, ground, { curbs = [], tops = [], cell = 4 } = {}) {
  const grid = new Map();
  const add = (x0, z0, x1, z1, item) => {
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++)
      for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
        const key = gx * 65536 + gz;
        let list = grid.get(key);
        if (!list) grid.set(key, list = []);
        list.push(item);
      }
  };
  let slabs = 0, pieces = 0;
  for (const spec of specs) {
    const v = ribbonVertices(spec.points, spec.width, spec.bank, ground, spec.options);
    if (!v) continue;
    const ribbon = { ...v, opacity: RIBBON_OPACITY[spec.layer] };
    if (!ribbon.opacity) throw new Error(`Unknown ribbon layer ${spec.layer}`);
    const c1 = v.columns + 1;
    for (let i = 1; i < v.rows; i++) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let k = (i - 1) * c1; k < (i + 1) * c1; k++) {
        const x = v.pos[k * 3], z = v.pos[k * 3 + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      add(x0, z0, x1, z1, { ribbon, row: i, x0, z0, x1, z1 });
      slabs++;
    }
  }
  // Curb pieces (village/curb.js, drawn by village/poles.js buildSidewalks): the top runs from the
  // ground height at one end of a piece to the other, as drawn.
  for (const run of curbs) for (const p of curbPieces(run.pts, ground)) {
    const r = (p.len + CURB.overlap) / 2 + CURB.width;
    add(p.mx - r, p.mz - r, p.mx + r, p.mz + r, { curb: true, piece: p, mx: p.mx, mz: p.mz, ux: p.ux, uz: p.uz, half: (p.len + CURB.overlap) / 2 });
    pieces++;
  }
  for (const t of tops) {
    const { x0, z0, x1, z1 } = t.bounds;
    add(x0, z0, x1, z1, { top: t });
  }

  // Height at (x, z) inside triangle p, q, r of a ribbon (vertex offsets o*, fades f*), eased by
  // the layer opacity; -Infinity outside it.
  function triangle(rb, x, z, g, p, q, r, op, oq, or, fp, fq, fr) {
    const pos = rb.pos, ax = pos[p * 3], az = pos[p * 3 + 2], bx = pos[q * 3], bz = pos[q * 3 + 2], cx = pos[r * 3], cz = pos[r * 3 + 2];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-12) return -Infinity;
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) return -Infinity;
    const y = l1 * pos[p * 3 + 1] + l2 * pos[q * 3 + 1] + l3 * pos[r * 3 + 1];
    const o = l1 * op + l2 * oq + l3 * or, fade = l1 * fp + l2 * fq + l3 * fr;
    // Where the layer is see-through the dog sinks into it towards the terrain below, in step with
    // its opacity (1 on the track and the lip, 0 at the outline).
    return g + rb.opacity(o, rb.hw, rb.bank) * fade * (y - g);
  }
  // Height of a top mesh at (x, z) (highest triangle holding it), or -Infinity outside it.
  function topHeight(t, x, z) {
    const { x0, z0, x1, z1 } = t.bounds;
    if (x < x0 || x > x1 || z < z0 || z > z1) return -Infinity;
    const P = t.positions, I = t.indices;
    let best = -Infinity;
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
      const ax = P[a], az = P[a + 2], bx = P[b], bz = P[b + 2], cx = P[c], cz = P[c + 2];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      const y = l1 * P[a + 1] + l2 * P[b + 1] + l3 * P[c + 1];
      if (y > best) best = y;
    }
    return best;
  }
  // Height of one ribbon slab (rows row-1..row) at (x, z), or -Infinity outside it.
  function slabHeight(s, x, z, g) {
    if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) return -Infinity;
    const rb = s.ribbon, { offsets, fades, columns } = rb, c1 = columns + 1, i = s.row, f0 = fades[i - 1], f1 = fades[i];
    let best = -Infinity;
    for (let j = 0; j < columns; j++) {
      // Quad (i-1, j)..(i, j+1) split along (i-1, j)-(i, j+1), as the drawn index buffer.
      const a = (i - 1) * c1 + j, b = a + c1, o0 = offsets[j], o1 = offsets[j + 1];
      best = Math.max(best, triangle(rb, x, z, g, a, a + 1, b + 1, o0, o1, o1, f0, f0, f1), triangle(rb, x, z, g, a, b + 1, b, o0, o1, o0, f0, f1, f1));
    }
    return best;
  }
  // Highest drawn top at (x, z); the parts of the last call stay in `last` (no allocation, the
  // dog, cars, actors and contact shadows call this many times a frame).
  const last = { ground: 0, ribbon: -Infinity, curb: -Infinity, top: -Infinity };
  function height(x, z) {
    const g = ground(x, z);
    let y = g, ribbon = -Infinity, curb = -Infinity, top = -Infinity;
    const list = grid.get(Math.floor(x / cell) * 65536 + Math.floor(z / cell));
    if (list) for (const s of list) {
      if (s.top) {
        const h = topHeight(s.top, x, z);
        if (h > top) top = h;
      } else if (s.curb) {
        const px = x - s.mx, pz = z - s.mz, along = px * s.ux + pz * s.uz;
        if (Math.abs(along) <= s.half && Math.abs(-px * s.uz + pz * s.ux) <= CURB.width / 2) {
          const top = pieceTop(s.piece, along);
          if (top > curb) curb = top;
        }
      } else {
        const h = slabHeight(s, x, z, g);
        if (h > ribbon) ribbon = h;
      }
    }
    if (ribbon > y) y = ribbon;
    if (curb > y) y = curb;
    if (top > y) y = top;
    last.ground = g; last.ribbon = ribbon; last.curb = curb; last.top = top;
    return y;
  }
  // True where a curb or a verge slab, kerb beam or board top is the drawn top at (x, z) (live prints
  // leave none there, even where it lies flush with the ground or inside a road). Carried on the
  // height function, so callers that take only a height function keep working.
  height.onPiece = (x, z) => {
    const y = height(x, z);
    return (last.curb > -Infinity && last.curb >= y - .005) || (last.top > -Infinity && last.top >= y - .005);
  };
  const sample = (x, z) => { const y = height(x, z); return { y, ground: last.ground, ribbon: last.ribbon, curb: last.curb, top: last.top }; };
  return { height, lift: (x, z) => height(x, z) - ground(x, z), sample, stats: () => ({ slabs, pieces, tops: tops.length, cells: grid.size }) };
}
