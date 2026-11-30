// Things lying in the street verge as seen in the refs (passport.verge, placed by
// layout.vergePlacements): weathered concrete slabs and kerb beams half sunk in the sward,
// pale stones, loose boards and a low gravel heap. Stamped into the shared TiledBuilders.
import * as THREE from 'three/webgpu';
import { context, groundStats } from '../house.js';
import { lin } from '../materials.js';
import { randomGenerator } from '../../geo.js';

// Tints on the procedural concrete (base ~.57 linear grey): pale weathered slabs (ref ~175,172,165
// sRGB), stones a little warmer, gravel heap warm grey-brown (east/015 ~150,140,120).
const CONCRETE = [.6, .58, .54], STONE = [.66, .62, .56], GRAVEL = [.4, .33, .24], BOARD = lin('#8d8576');

// Unit dome (radius 1, height 1) and rock, jittered per item.
function jittered(geo, rnd, amount, keepBase) {
  const p = geo.attributes.position;
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, offsets = new Map();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = key(x, y, z);
    if (!offsets.has(k)) offsets.set(k, 1 + (rnd() - .5) * 2 * amount);
    const f = offsets.get(k), base = keepBase && y < .02;
    p.setXYZ(i, x * (base ? 1 : f), y * f, z * (base ? 1 : f));
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildVerge(B, ground, plots) {
  let n = 0;
  for (const plot of plots) for (const v of plot.verge || []) {
    const pre = context(B, v.x, v.z, 0, v.angle), gs = groundStats(pre, ground, v.l, v.w);
    const rnd = randomGenerator(v.seed);
    if (v.kind === 'heap') {
      // Low gravel heap: its foot follows the lowest ground, flattened dome with a lumpy top.
      const ctx = context(B, v.x, v.z, gs.min - .04, v.angle);
      // Dumped-pile profile: rounded top, long straight flanks (angle of repose), not a dome.
      const geo = new THREE.SphereGeometry(1, 28, 9, 0, Math.PI * 2, 0, Math.PI / 2), pp = geo.attributes.position;
      for (let i = 0; i < pp.count; i++) { const r = Math.min(1, Math.hypot(pp.getX(i), pp.getZ(i))); pp.setY(i, (1 - r ** 1.5) ** 1.15); }
      jittered(geo, rnd, .07, true);
      const b = ctx.b('concrete');
      b.setColor(v.color ? lin(v.color, 1 / .57) : GRAVEL); // ref colour over the ~.57 concrete base
      b.geometry(geo, new THREE.Matrix4().makeScale(v.l / 2, v.h + (gs.max - gs.min), v.w / 2), { uvScale: 2 });
      geo.dispose();
    } else if (v.kind === 'stone') {
      const ctx = context(B, v.x, v.z, gs.min, v.angle);
      const geo = jittered(new THREE.IcosahedronGeometry(1, 1), rnd, .22, false);
      const b = ctx.b('concrete');
      b.setColor(STONE.map(c => c * (.9 + rnd() * .2)));
      b.geometry(geo, new THREE.Matrix4().makeScale(v.l / 2, v.h / 2, v.w / 2).premultiply(new THREE.Matrix4().makeTranslation(0, v.h * .2, 0)));
      geo.dispose();
    } else {
      // Slabs and boards lie on the ground, sunk by a third so no edge floats on the verge slope;
      // long pieces tilt with the ground along their length.
      const [ax, az] = pre.world(-v.l / 2, 0), [bx, bz] = pre.world(v.l / 2, 0);
      const ha = ground(ax, az), hb = ground(bx, bz), tilt = Math.atan2(hb - ha, v.l);
      const ctx = context(B, v.x, v.z, (ha + hb) / 2 + Math.max(0, (gs.max - gs.min) * .25), v.angle);
      const local = new THREE.Matrix4().makeRotationZ(tilt).multiply(new THREE.Matrix4().makeRotationX((rnd() - .5) * .08));
      const board = v.kind === 'board';
      const b = ctx.b(board ? 'planks' : 'concrete', local);
      b.setColor((board ? BOARD : CONCRETE).map(c => c * (.88 + rnd() * .2)));
      const y0 = -v.h * (board ? .2 : .35), col = b.color;
      if (board) b.box(v.l, v.h, v.w, 0, y0 + v.h / 2, 0, { shadeBottom: .7 });
      else {
        // Soil-stained lower half of the sides, clean weathered top.
        b.setColor(col.map(c => c * .62));
        b.box(v.l, v.h * .55, v.w, 0, y0 + v.h * .275, 0, { faces: ['px', 'nx', 'pz', 'nz'] });
        b.setColor(col);
        b.box(v.l, v.h * .45, v.w, 0, y0 + v.h * .775, 0, { faces: ['py', 'px', 'nx', 'pz', 'nz'] });
      }
    }
    n++;
  }
  return n;
}
