// ?lifeDebug=lanes: the lane graph draped on the terrain as one unlit mesh (one draw call): lane
// ribbons, direction chevrons every 15 m, junction connectors, node discs and posts. Forward lanes
// (traffic a -> b) are orange, backward lanes blue; each drives right of its own direction (right-hand
// traffic). Lanes stop where the connectors of a node take over (green), so a gap at a junction would
// show. Nodes: junction yellow, portal magenta, dead end red, same-road joint grey. Ribbons, discs and
// posts widen (and lift) with camera distance so the network stays visible from the bird view; chevrons
// keep their size. Not lit, not fogged, no shadows.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, max, positionGeometry, vec3 } from 'three/tsl';
import { sampleLane, nextEdges, connector, connectorTrim } from './laneGraph.js';

const COLORS = { fwd: 0xff6a1a, bwd: 0x1aa8ff, connector: 0x8cff3a, junction: 0xffd60a, portal: 0xe040fb, deadEnd: 0xff2020, joint: 0xc8c8c8 };
const LIFT = .25, LANE_WIDTH = .45, CONNECTOR_WIDTH = .3, CHEVRON_EVERY = 15, POST_HEIGHT = 5;
// Beyond GROW_FROM metres sizes scale with distance (about 3 px for a lane ribbon at 64 deg FOV, 900 px).
const GROW_FROM = 100, FAR_LIFT = .003;

export function createLaneDebug({ graph, ground }) {
  const pos = [], col = [], grow = [];
  const color = new THREE.Color();
  // A vertex at anchor + g (g grows with distance; [0, 0, 0] keeps its size).
  const vertex = (p, hex, g = [0, 0, 0]) => {
    color.setHex(hex);
    pos.push(p[0] + g[0], p[1] + g[1], p[2] + g[2]); col.push(color.r, color.g, color.b); grow.push(...g);
  };
  const at = (x, z, lift = LIFT) => [x, ground(x, z) + lift, z];

  // Flat ribbon along [x, z] points.
  function ribbon(pts, width, hex) {
    const n = pts.length, h = width / 2, rows = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      rows.push({ c: at(pts[i][0], pts[i][1]), g: [-(b[1] - a[1]) / len * h, 0, (b[0] - a[0]) / len * h] });
    }
    const left = r => [r.c, [-r.g[0], 0, -r.g[2]]], right = r => [r.c, r.g];
    for (let i = 1; i < n; i++) {
      for (const [p, g] of [left(rows[i - 1]), right(rows[i - 1]), right(rows[i]), left(rows[i - 1]), right(rows[i]), left(rows[i])]) vertex(p, hex, g);
    }
  }

  // Chevron pointing along heading h (direction (sin h, cos h)).
  function chevron(x, z, h, hex) {
    const fx = Math.sin(h), fz = Math.cos(h), rx = -fz, rz = fx;
    const p = (f, r) => at(x + fx * f + rx * r, z + fz * f + rz * r, LIFT + .03);
    const tip = p(.9, 0), notch = p(-.2, 0);
    for (const q of [p(-.7, -.75), notch, tip, notch, p(-.7, .75), tip]) vertex(q, hex);
  }

  const portalAt = (e, dir, end) => graph.nodes[(dir === 'fwd') === end ? e.b : e.a].portal;
  for (const e of graph.edges) {
    for (const dir of ['fwd', 'bwd']) {
      // Lane part between the connectors of both nodes (to the very end at a portal).
      const s0 = portalAt(e, dir, false) ? 0 : connectorTrim(e), s1 = e.length - (portalAt(e, dir, true) ? 0 : connectorTrim(e));
      const pts = [], n = Math.max(1, Math.ceil((s1 - s0) / e.ds));
      for (let k = 0; k <= n; k++) { const q = sampleLane(e, dir, s0 + (s1 - s0) * k / n); pts.push([q.x, q.z]); }
      ribbon(pts, LANE_WIDTH, COLORS[dir]);
      for (let s = s0 + CHEVRON_EVERY / 2; s < s1; s += CHEVRON_EVERY) {
        const q = sampleLane(e, dir, s);
        chevron(q.x, q.z, q.heading, COLORS[dir]);
      }
      // Every way on from the end of this lane through its node (U-turn at a dead end).
      for (const next of nextEdges(graph, e.id, dir)) ribbon(connector(graph, e.id, dir, next.edge, next.dir).pts, CONNECTOR_WIDTH, COLORS.connector);
    }
  }

  for (const node of graph.nodes) {
    const hex = node.portal ? COLORS.portal : node.deadEnd ? COLORS.deadEnd : node.edges.length >= 3 ? COLORS.junction : COLORS.joint;
    const c = at(node.x, node.z, LIFT + .04), r = 1.2;
    for (let k = 0; k < 8; k++) {
      const a0 = k / 8 * Math.PI * 2, a1 = (k + 1) / 8 * Math.PI * 2;
      vertex(c, hex);
      vertex(c, hex, [Math.cos(a0) * r, 0, Math.sin(a0) * r]);
      vertex(c, hex, [Math.cos(a1) * r, 0, Math.sin(a1) * r]);
    }
    // Two crossed vertical quads as a post.
    const g = ground(node.x, node.z);
    for (const [dx, dz] of [[.25, 0], [0, .25]]) {
      const lo = [node.x, g, node.z], hi = [node.x, g + POST_HEIGHT, node.z];
      for (const [p, s] of [[lo, -1], [lo, 1], [hi, 1], [lo, -1], [hi, 1], [hi, -1]]) vertex(p, hex, [dx * s, 0, dz * s]);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setAttribute('grow', new THREE.Float32BufferAttribute(grow, 3));
  const material = new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.fog = false;
  // The group never moves, so geometry positions are world positions.
  const distance = positionGeometry.distance(cameraPosition);
  const scale = max(float(1), distance.div(GROW_FROM)).sub(1);
  material.positionNode = positionGeometry.add(attribute('grow', 'vec3').mul(scale)).add(vec3(0, max(float(0), distance.sub(GROW_FROM)).mul(FAR_LIFT), 0));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'lane graph ribbons';
  const group = new THREE.Group();
  group.name = 'lane graph debug';
  group.add(mesh);
  for (const o of [group, mesh]) o.matrixAutoUpdate = false;
  group.updateMatrixWorld(true);
  return group;
}
