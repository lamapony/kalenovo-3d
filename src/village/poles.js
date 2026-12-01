// Wooden utility poles with crossarms and sagging wires along village streets (generic rural detail).
import * as THREE from 'three/webgpu';
import { randomGenerator } from '../geo.js';
import { inRect } from './plan.js';
import { lin } from './materials.js';
import { catenary } from './powerLines.js';

export function buildPoles(B, lines, plan, ground, { spacing = 42 } = {}) {
  const random = randomGenerator(7311), poles = [];
  const plots = plan.plots, rects = plan.rects;
  const free = (x, z) => !rects.some(r => Math.abs(r.x - x) < 16 && Math.abs(r.z - z) < 16 && inRect(x, z, r, 1)) &&
    !plots.some(p => Math.abs(p.rect.x - x) < 40 && Math.abs(p.rect.z - z) < 40 && inRect(x, z, p.rect, .4));
  const nearHouses = (x, z) => plots.some(p => Math.abs(p.house.x - x) < 70 && Math.abs(p.house.z - z) < 70);
  for (const line of lines) {
    if (line.kind !== 'road' || line.foot || line.name === 'улица Толстихина') continue;
    const side = random() < .5 ? -1 : 1, off = line.width / 2 + 2.6;
    let run = [], carry = random() * spacing;
    const flush = () => { if (run.length > 1) poles.push(run); run = []; };
    for (let i = 1; i < line.points.length; i++) {
      const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      let d = carry;
      for (; d < len; d += spacing) {
        let placed = null;
        for (const shift of [0, 3, -3, 6, -6]) {
          const t = Math.min(len, Math.max(0, d + shift));
          const x = ax + (bx - ax) * t / len + nx * off * side, z = az + (bz - az) * t / len + nz * off * side;
          if (free(x, z)) { placed = [x, z]; break; }
        }
        if (placed && nearHouses(...placed)) run.push({ x: placed[0], z: placed[1], y: ground(...placed), yaw: Math.atan2(-(bz - az), bx - ax) });
        else flush();
      }
      carry = d - len;
    }
    flush();
  }
  const wood = lin('#6f5f4f'), arm = new THREE.Matrix4(), tmp = new THREE.Matrix4();
  const H = 7.6;
  let count = 0;
  const wires = [];
  for (const run of poles) {
    const tops = [];
    for (const p of run) {
      const lean = (random() - .5) * .05;
      const m = new THREE.Matrix4().makeRotationY(p.yaw).premultiply(new THREE.Matrix4().makeTranslation(p.x, p.y - .6, p.z));
      m.multiply(new THREE.Matrix4().makeRotationZ(lean));
      const b = B.get('logs', p.x, p.z);
      b.setColor(wood).setMatrix(m);
      b.cylinder(.13, .1, 0, H, 0, 0, 7);
      // Crossarm across the street direction (local z) with insulators.
      arm.multiplyMatrices(m, tmp.makeTranslation(0, H - .45, 0));
      b.setMatrix(arm); b.box(.1, .1, 1.5);
      const ins = B.get('painted', p.x, p.z, 'detail');
      ins.setColor(lin('#e9edf0')).setMatrix(arm);
      for (const k of [-.6, 0, .6]) ins.cylinder(.035, .03, .05, .2, 0, k, 6);
      const top = [];
      for (const k of [-.6, 0, .6]) top.push(new THREE.Vector3(0, H - .45 + .2, k).applyMatrix4(m));
      tops.push(top);
      count++;
    }
    // Wires: sagging catenary-like polylines between consecutive poles, as line segments
    // (always one pixel wide and continuous, unlike thin tubes that break up into dashes).
    for (let i = 1; i < tops.length; i++) for (let k = 0; k < 3; k++) {
      const a = tops[i - 1][k], c = tops[i][k], segs = 6, sag = .45 + random() * .25 + a.distanceTo(c) * .006;
      let prev = a;
      for (let s = 1; s <= segs; s++) {
        const t = s / segs, p = a.clone().lerp(c, t); p.y -= sag * 4 * t * (1 - t);
        wires.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        prev = p;
      }
    }
  }
  return { count, wires };
}

// Power line of улица Толстихина from powerLineLayout (src/village/powerLines.js): taller
// north line with a three-insulator crossarm and a lower wire, a lower south line, wires along
// each side and service drops to the houses. Returns the pole count and wire segments.
export function buildStreetPoles(B, layout, ground, { spacing = 32 } = {}) {
  const random = randomGenerator(9127), wood = lin('#5f5245'), white = lin('#e9edf0');
  const tops = layout.poles.map(p => {
    const north = p.side > 0, H = north ? 8.8 : 7.8, arms = north ? [-.75, 0, .75] : [-.45, .45];
    const y = ground(p.x, p.z), lean = (random() - .5) * .07, lean2 = (random() - .5) * .05;
    const m = new THREE.Matrix4().makeTranslation(p.x, y - .7, p.z)
      .multiply(new THREE.Matrix4().makeRotationY(p.yaw))
      .multiply(new THREE.Matrix4().makeRotationZ(lean)).multiply(new THREE.Matrix4().makeRotationX(lean2));
    const b = B.get('logs', p.x, p.z);
    b.setColor(wood).setMatrix(m);
    b.cylinder(.14, .1, 0, H, 0, 0, 7);
    const arm = m.clone().multiply(new THREE.Matrix4().makeTranslation(0, H - .45, 0));
    b.setMatrix(arm); b.box(.1, .1, arms.length > 2 ? 1.8 : 1.1);
    const ins = B.get('painted', p.x, p.z, 'detail');
    ins.setColor(white).setMatrix(arm);
    for (const k of arms) ins.cylinder(.04, .03, .05, .22, 0, k, 6);
    // Road sign on the pole (passport poleRefs sign): the pedestrian crossing sign of east/008 S,
    // a blue square plate with a fluorescent yellow-green border and a white triangle, facing the
    // street, a little to the side of the pole at about 3 m.
    if (p.sign === 'crossing') {
      let nx = -Math.sin(p.yaw), nz = -Math.cos(p.yaw); // local +z of the pole frame (across the street)
      if ((nz < 0) !== (p.side < 0)) { nx = -nx; nz = -nz; } // face the street
      const sm = new THREE.Matrix4().makeTranslation(p.x, y + 3, p.z).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(nx, nz)));
      const sg = B.get('painted', p.x, p.z);
      sg.setMatrix(sm);
      sg.setColor(lin('#5a5852')); for (const yy of [-.25, .25]) sg.box(.34, .04, .04, -.17, yy, .12);
      sg.setColor(lin('#d4e23c')); sg.box(.76, .76, .03, -.62, 0, .2);
      sg.setColor(lin('#2b58a8')); sg.box(.6, .6, .03, -.62, 0, .215);
      const tri = B.get('painted', p.x, p.z, 'detail');
      tri.setMatrix(sm); tri.setColor(lin('#f2f2ee'));
      tri.triangle([[-.86, -.2, .235], [-.38, -.2, .235], [-.62, .22, .235]], [[0, 0], [1, 0], [.5, 1]]);
    }
    // Lower wire on a hook, a metre and a half under the crossarm (street lighting / neutral).
    const low = new THREE.Vector3(0, H - 1.9, north ? .2 : -.2).applyMatrix4(m);
    const pts = arms.map(k => new THREE.Vector3(0, H - .45 + .24, k).applyMatrix4(m));
    pts.push(low);
    return pts;
  });
  const wires = [];
  const push = arr => { for (let i = 0; i < arr.length; i++) wires.push(arr[i]); };
  for (let i = 1; i < layout.poles.length; i++) {
    const a = layout.poles[i - 1], c = layout.poles[i];
    if (a.run !== c.run || Math.hypot(a.x - c.x, a.z - c.z) > spacing * 1.9) continue;
    tops[i].forEach((q, k) => {
      const p = tops[i - 1][k], span = p.distanceTo(q);
      push(catenary([p.x, p.y, p.z], [q.x, q.y, q.z], .35 + span * .012 + random() * .2, 6));
    });
  }
  for (const d of layout.drops) {
    const p = tops[d.pole][tops[d.pole].length - 1], y = ground(d.to[0], d.to[1]) + 3.1;
    const span = Math.hypot(p.x - d.to[0], p.z - d.to[1]);
    push(catenary([p.x, p.y, p.z], [d.to[0], y, d.to[1]], .25 + span * .015, 4));
  }
  return { count: layout.poles.length, wires };
}

// Concrete curb strips and black metal railing sections (sidewalkRuns in street.js).
const BAR_FACES = ['pz', 'nz'];
export function buildSidewalks(B, { curbs, railings }, ground) {
  const concrete = lin('#ece8de'), metal = lin('#232527');
  const seg = (b, a, c, y0, w, h, yOff = 0) => {
    const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
    if (!len) return;
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    b.setMatrix(new THREE.Matrix4().makeTranslation(mx, y0, mz).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(-dz, dx))));
    b.box(len + .02, h, w, 0, yOff + h / 2, 0);
  };
  let pieces = 0;
  for (const run of curbs) for (let i = 1; i < run.pts.length; i++) {
    const a = run.pts[i - 1], c = run.pts[i], y = ground((a[0] + c[0]) / 2, (a[1] + c[1]) / 2) + .04;
    const b = B.get('concrete', a[0], a[1]);
    b.setColor(concrete); seg(b, a, c, y, .24, .2); pieces++;
  }
  for (const run of railings) {
    for (let i = 1; i < run.pts.length; i++) {
      const a = run.pts[i - 1], c = run.pts[i], y = ground((a[0] + c[0]) / 2, (a[1] + c[1]) / 2) + .2;
      const b = B.get('darkMetal', a[0], a[1], 'detail');
      b.setColor(metal);
      seg(b, a, c, y, .03, .03, .08); seg(b, a, c, y, .035, .04, .86);
      // Vertical bars every ~0.17 m.
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz) || 1;
      b.setMatrix(new THREE.Matrix4().makeTranslation(a[0], y, a[1]).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(-dz, dx))));
      // Bars: only the two faces seen from the street and the yard (4 triangles each).
      for (let t = .1; t < len; t += .2) b.box(.02, .78, .02, t, .1 + .39, 0, { faces: BAR_FACES });
      pieces++;
    }
    // Posts at both ends and every ~2.5 m.
    const b = B.get('darkMetal', run.pts[0][0], run.pts[0][1]);
    b.setColor(metal);
    for (let i = 0; i < run.pts.length; i += 3) {
      const p = run.pts[i], y = ground(p[0], p[1]) + .2;
      b.setMatrix(new THREE.Matrix4().makeTranslation(p[0], y, p[1]));
      b.box(.06, .98, .06, 0, .45, 0);
    }
  }
  return pieces;
}
