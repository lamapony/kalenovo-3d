// Spoil mounds of the old pit on the hillside below the spot of the owner's 2013 meadow photo
// (dima-photos/landscape-summer-2013): beyond the мордовник slope, behind a band of young pines
// in the dip, low heaps of bare sandy earth with sparse dry grass and a lone pine on the left one.
// The DEM (30 m) cannot hold them, so they are added on top of the ground sampler (everything
// placed on the ground follows them) and drawn as their own small meshes with the terrain material.
// Pure module: no three.js.

// Where the photo was taken (south hillocks), matched by eye to the view; camera looks north,
// 6 degrees west of north (compare tool --landcam '-560,820,6,-4,1.6').
export const PHOTO_2013 = { x: -560, z: 820, yawDeg: 6 };

// By eye from the photo (angle from the view direction, + = right; distance in metres; half axes;
// height in metres; rotation). Ground there drops ~12 m from the spot into a dip at 100-160 m.
export const PIT_MOUNDS = [
  { ang: -13, dist: 122, rx: 21, rz: 15, h: 7, rot: .3 },
  { ang: -21, dist: 138, rx: 14, rz: 10, h: 4.6, rot: -.4 },
  { ang: -5, dist: 168, rx: 17, rz: 10, h: 4.3, rot: .1 },
  { ang: 2, dist: 142, rx: 18, rz: 12, h: 3.8, rot: .8 },
  { ang: 7, dist: 104, rx: 10, rz: 7, h: 3, rot: -.2 },
  { ang: 13, dist: 118, rx: 20, rz: 12, h: 5.4, rot: 1.1 },
  { ang: 20, dist: 104, rx: 16, rz: 11, h: 5.9, rot: .5 },
  { ang: 28, dist: 92, rx: 14, rz: 10, h: 4.6, rot: -.7 },
];

// The visible surface sits SINK metres lower than the bump, so the mesh rim runs under the
// terrain and only the part that rises above it shows; the ground sampler adds the same lift.
export const SINK = .25;
// Mesh reach in units of the half axes (the profile is zero beyond 1, wobble included).
export const REACH = 1.25;

export function placeMounds(spot = PHOTO_2013, list = PIT_MOUNDS) {
  const yaw = spot.yawDeg * Math.PI / 180, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  return list.map((m, i) => {
    const a = m.ang * Math.PI / 180;
    // Positive angle turns right of the view direction (north-ish view: right = east = +x).
    const dx = fx * Math.cos(a) - fz * Math.sin(a), dz = fz * Math.cos(a) + fx * Math.sin(a);
    return { x: spot.x + dx * m.dist, z: spot.z + dz * m.dist, rx: m.rx, rz: m.rz, h: m.h, rot: m.rot, seed: i * 1.731 + .37 };
  });
}

// Normalised radius of (x, z) in mound m, with a ragged outline (spoil heaps are lumpy, not ellipses).
export function moundRadius(m, x, z) {
  const dx = x - m.x, dz = z - m.z, c = Math.cos(m.rot), s = Math.sin(m.rot);
  const u = (dx * c + dz * s) / m.rx, v = (-dx * s + dz * c) / m.rz;
  const t = Math.atan2(v, u);
  const wobble = 1 + .13 * Math.sin(2 * t + m.seed * 3) + .08 * Math.sin(3 * t + m.seed * 7) + .05 * Math.sin(5 * t + m.seed * 11);
  return Math.hypot(u, v) / wobble;
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// Bump height of one mound: steep flanks, a broad uneven top.
export function moundBump(m, x, z) {
  const r = moundRadius(m, x, z);
  if (r >= 1) return 0;
  // Lumpy top and flanks: dumped loads, slumps and gullies (the photo shows ragged heaps).
  const u = x - m.x, v = z - m.z;
  const lumps = .14 * Math.sin(u * .41 + m.seed) * Math.cos(v * .37 - m.seed * 2) + .09 * Math.sin((u + v) * .83 + m.seed * 5) + .06 * Math.cos((u - v) * 1.31 + m.seed);
  return m.h * smooth(1, .5, r) * (1 + lumps);
}

export function createMounds(mounds = placeMounds()) {
  const near = (x, z) => mounds.filter(m => Math.abs(x - m.x) < Math.max(m.rx, m.rz) * REACH && Math.abs(z - m.z) < Math.max(m.rx, m.rz) * REACH);
  // Highest bump (overlapping heaps do not stack).
  const bumpAt = (x, z) => { let b = 0; for (const m of near(x, z)) b = Math.max(b, moundBump(m, x, z)); return b; };
  return {
    mounds,
    bumpAt,
    // Lift added to the DEM ground: only where the mound surface shows above the terrain.
    liftAt: (x, z) => Math.max(0, bumpAt(x, z) - SINK),
    // 0 off the mounds, 1 on the highest part: drives bare earth in the material.
    coverAt: (x, z) => { let k = 0; for (const m of near(x, z)) k = Math.max(k, m.h > 0 ? moundBump(m, x, z) / m.h : 0); return k; },
  };
}

// Polar grid per mound: positions (x, y, z) and the cover value per vertex, triangle indices.
export function moundMeshData(m, ground, { rings = 14, segments = 36 } = {}) {
  const positions = [], cover = [], indices = [];
  const c = Math.cos(m.rot), s = Math.sin(m.rot);
  positions.push(m.x, ground(m.x, m.z) + moundBump(m, m.x, m.z) - SINK, m.z); cover.push(1);
  for (let i = 1; i <= rings; i++) {
    const rr = REACH * (i / rings) ** .8;
    for (let j = 0; j < segments; j++) {
      const t = j / segments * Math.PI * 2, u = Math.cos(t) * m.rx * rr, v = Math.sin(t) * m.rz * rr;
      const x = m.x + u * c - v * s, z = m.z + u * s + v * c, b = moundBump(m, x, z);
      positions.push(x, ground(x, z) + b - SINK, z); cover.push(b / m.h);
    }
  }
  for (let j = 0; j < segments; j++) indices.push(0, 1 + (j + 1) % segments, 1 + j);
  for (let i = 1; i < rings; i++) for (let j = 0; j < segments; j++) {
    const a = 1 + (i - 1) * segments + j, b = 1 + (i - 1) * segments + (j + 1) % segments, cc = a + segments, d = b + segments;
    indices.push(a, d, cc, a, b, d);
  }
  return { positions, cover, indices };
}
