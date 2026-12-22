// CPU mirror of the joint chain of dog/rigNode.js for horse geometry (legs, neck, head; no body
// motion): the part value's fraction is the joint blend (animals/horseGlb.js). Used by the horse
// model tests to pose every gait and the grazing pose.
import { PART } from '../src/life/dog/model.js';
import { legAngles } from '../src/life/rig.js';
import { horseRig, horseGait, HORSE_GRAZE } from '../src/life/animals/horse.js';

const rotX = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; };
const about = (p, o, a) => rotX([p[0] - o[0], p[1] - o[1], p[2] - o[2]], a).map((v, k) => v + o[k]);
const LEG_PARTS = [PART.legFLu, PART.legFLl, PART.legFRu, PART.legFRl, PART.legHLu, PART.legHLl, PART.legHRu, PART.legHRl];

// Poses: stand, walk, trot and canter in 20 phases each, grazing (standing and walking slowly).
export function horsePoses() {
  const rig = horseRig(), out = [{ legs: legAngles(rig, { phase: 0, amount: 0, trot: 0, gallop: 0 }), neck: 0, jaw: 0, name: 'stand' }];
  for (const speed of [1, 2.2, 4]) {
    const g = horseGait(speed);
    for (let ph = 0; ph < 1; ph += 1 / 20) out.push({ legs: legAngles(rig, { phase: ph, ...g }), neck: 0, jaw: 0, name: `v${speed} ${ph.toFixed(2)}` });
  }
  const graze = { neck: -HORSE_GRAZE.sniff * .7, jaw: HORSE_GRAZE.jaw * -.5 };
  out.push({ legs: out[0].legs, ...graze, name: 'graze' });
  const slow = horseGait(.3);
  for (let ph = 0; ph < 1; ph += 1 / 8) out.push({ legs: legAngles(rig, { phase: ph, ...slow }), ...graze, name: `graze walk ${ph}` });
  return out;
}

// Posed position of vertex i.
export function posedVertex(g, i, pose) {
  const raw = g.part[i], part = Math.floor(raw + .5), bend = 1 - (raw - part) * 2.5;
  const p = [g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]];
  const pv = [g.pivot[i * 3], g.pivot[i * 3 + 1], g.pivot[i * 3 + 2]], pv2 = [g.pivot2[i * 3], g.pivot2[i * 3 + 1], g.pivot2[i * 3 + 2]];
  const li = LEG_PARTS.indexOf(part);
  if (li >= 0) {
    const leg = pose.legs[li >> 1], lower = li & 1;
    let q = about(p, pv, (lower ? leg.lower : leg.upper) * bend);
    if (lower) q = about(q, pv2, leg.upper);
    return q;
  }
  if (part === PART.head) return about(p, pv, pose.neck * bend);
  if (part === PART.jaw || part === PART.earL || part === PART.earR) return about(about(p, pv, (part === PART.jaw ? pose.jaw : 0) * bend), pv2, pose.neck);
  return p;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

// Skin edges (coat triangles of the body, neck, head and legs; welded by rest position) with their two
// triangles. -> { tris: [[i, j, k]], edges: [[t0, t1]], open: number of edges with one triangle } (an edge
// of four, where decimation pinched the skin at the middle line, is neither).
export function skinTopology(g) {
  const skin = new Set([PART.body, PART.head, PART.jaw, ...LEG_PARTS]);
  const id = new Map(), key = i => `${Math.round(g.position[i * 3] * 1e4)},${Math.round(g.position[i * 3 + 1] * 1e4)},${Math.round(g.position[i * 3 + 2] * 1e4)}`;
  const tris = [], edgeMap = new Map();
  for (let t = 0; t < g.triangles; t++) {
    const v = [t * 3, t * 3 + 1, t * 3 + 2];
    // Coat vertices of the skin parts, not the hair cards (red -(2 + v)).
    if (!v.every(i => skin.has(Math.floor(g.part[i] + .5)) && g.color[i * 3] < -.5 && g.color[i * 3] > -1.5)) continue;
    const ids = v.map(i => { const k = key(i); if (!id.has(k)) id.set(k, id.size); return id.get(k); });
    const n = tris.length;
    tris.push(v);
    for (let k = 0; k < 3; k++) {
      const a = ids[k], b = ids[(k + 1) % 3], e = a < b ? `${a}|${b}` : `${b}|${a}`;
      (edgeMap.get(e) ?? edgeMap.set(e, []).get(e)).push(n);
    }
  }
  const edges = [];
  let open = 0;
  for (const list of edgeMap.values()) { if (list.length === 2) edges.push(list); else if (list.length === 1) open++; }
  return { tris, edges, open };
}

// Fold measure of one pose: the largest growth of the angle between two neighbouring skin
// triangles' normals (rad) and the number of edges whose angle grows by more than `limit`.
export function foldStats(g, topo, pose, limit = 1.2) {
  const normal = (tri, posed) => {
    const p = tri.map(i => (posed ? posedVertex(g, i, pose) : [g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]]));
    return unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
  };
  const rest = topo.tris.map(t => normal(t, false)), posed = topo.tris.map(t => normal(t, true));
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  let worst = 0, folds = 0;
  for (const [a, b] of topo.edges) {
    const grow = ang(posed[a], posed[b]) - ang(rest[a], rest[b]);
    worst = Math.max(worst, grow);
    if (grow > limit) folds++;
  }
  return { worst, folds };
}

// The X angle a vertex turns by in a pose (its own times the blend, plus its parent's).
function turn(g, i, pose) {
  const raw = g.part[i], part = Math.floor(raw + .5), bend = 1 - (raw - part) * 2.5, li = LEG_PARTS.indexOf(part);
  if (li >= 0) { const leg = pose.legs[li >> 1]; return li & 1 ? leg.lower * bend + leg.upper : leg.upper * bend; }
  if (part === PART.head) return pose.neck * bend;
  if (part === PART.jaw) return pose.jaw * bend + pose.neck;
  if (part === PART.earL || part === PART.earR) return pose.neck;
  return 0;
}

// Skin triangles turned inside out by a pose: the posed normal against the rest normal turned by
// the mean angle of its corners (a fold the skin cannot make). -> count.
export function flippedTriangles(g, topo, pose) {
  let bad = 0;
  for (const tri of topo.tris) {
    const rest = tri.map(i => [g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2]]), posed = tri.map(i => posedVertex(g, i, pose));
    const n0 = cross(sub(rest[1], rest[0]), sub(rest[2], rest[0])), n1 = cross(sub(posed[1], posed[0]), sub(posed[2], posed[0]));
    const a = (turn(g, tri[0], pose) + turn(g, tri[1], pose) + turn(g, tri[2], pose)) / 3, c = Math.cos(a), s = Math.sin(a);
    const e = [n0[0], n0[1] * c - n0[2] * s, n0[1] * s + n0[2] * c];
    if (e[0] * n1[0] + e[1] * n1[1] + e[2] * n1[2] <= 0) bad++;
  }
  return bad;
}
