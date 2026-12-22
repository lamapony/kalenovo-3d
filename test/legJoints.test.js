import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHorseGeometry, horseRig, horseGait } from '../src/life/animals/horse.js';
import { buildCowGeometry, cowRig } from '../src/life/animals/model.js';
import { PART } from '../src/life/dog/model.js';
import { legAngles } from '../src/life/rig.js';

// Knees and hocks are one skin: posed like the GPU rig (dog/rigNode.js: own rotation about pivot,
// then the parent's about pivot2), the legs' triangles leave no open edge at the joint. The only
// open ends allowed are the top of the upper leg (inside the trunk) and the bottom of the lower
// leg inside the closed hoof.

const LEGS = [[PART.legFLu, PART.legFLl], [PART.legFRu, PART.legFRl], [PART.legHLu, PART.legHLl], [PART.legHRu, PART.legHRl]];
const rotX = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; };

function posed(g, i, angles) {
  const part = g.part[i], li = LEGS.findIndex(l => l.includes(part));
  const p = [0, 1, 2].map(k => g.position[i * 3 + k]);
  if (li < 0) return p;
  const lower = LEGS[li][1] === part, { upper, lower: low } = angles[li];
  const pv = [0, 1, 2].map(k => g.pivot[i * 3 + k]), pv2 = [0, 1, 2].map(k => g.pivot2[i * 3 + k]);
  let q = rotX(p.map((v, k) => v - pv[k]), lower ? low : upper).map((v, k) => v + pv[k]);
  if (lower) q = rotX(q.map((v, k) => v - pv2[k]), upper).map((v, k) => v + pv2[k]);
  return q;
}

// Every pose of the rig's range: stand, walk, trot, gallop over a whole cycle (look back moves the
// head only, so it is the stand pose for the legs).
function poses(rig, speeds) {
  const out = [legAngles(rig, { phase: 0, amount: 0, trot: 0, gallop: 0 })];
  for (const g of speeds) for (let ph = 0; ph < 1; ph += 1 / 40) out.push(legAngles(rig, { phase: ph, ...g }));
  return out;
}

function openJoints(g, angles, hoofTop) {
  const bad = [];
  LEGS.forEach(([up, low], li) => {
    const tris = [];
    for (let t = 0; t < g.triangles; t++) {
      const v = [t * 3, t * 3 + 1, t * 3 + 2];
      if (v.every(i => g.part[i] === up || g.part[i] === low)) tris.push(v);
    }
    const P = new Map(), key = i => { if (!P.has(i)) P.set(i, posed(g, i, angles).map(c => Math.round(c * 1e5)).join(',')); return P.get(i); };
    const edges = new Map();
    for (const v of tris) for (let k = 0; k < 3; k++) {
      const a = key(v[k]), b = key(v[(k + 1) % 3]), e = a < b ? `${a}|${b}` : `${b}|${a}`;
      const r = edges.get(e) ?? { n: 0, i: [v[k], v[(k + 1) % 3]] };
      r.n++; edges.set(e, r);
    }
    for (const { n, i } of edges.values()) {
      if (n !== 1) continue;
      for (const j of i) {
        const y = g.position[j * 3 + 1], topY = g.pivot[j * 3 + 1];
        const atTop = g.part[j] === up && y > topY - .25;
        const inHoof = g.part[j] === low && y <= hoofTop + 1e-6;
        if (!atTop && !inHoof) bad.push({ leg: li, part: g.part[j], y: +y.toFixed(3) });
      }
    }
  });
  return bad;
}

const HORSE_SPEEDS = [1, 2.5, 4].map(s => horseGait(s));
const COW_SPEEDS = [{ amount: 1, trot: 0, gallop: 0 }, { amount: 1, trot: 1, gallop: 0 }];

test('horse knees and hocks: one skin over the joint in every pose of stand, walk, trot and gallop (no open ring shows the snow)', () => {
  const g = buildHorseGeometry();
  for (const angles of poses(horseRig(), HORSE_SPEEDS)) {
    const bad = openJoints(g, angles, .085);
    assert.equal(bad.length, 0, `open leg edges ${JSON.stringify(bad.slice(0, 4))} at ${JSON.stringify(angles)}`);
  }
});

test('cow knees and hocks: one skin over the joint in every pose', () => {
  const g = buildCowGeometry();
  for (const angles of poses(cowRig(), COW_SPEEDS)) {
    const bad = openJoints(g, angles, .1);
    assert.equal(bad.length, 0, `open leg edges ${JSON.stringify(bad.slice(0, 4))}`);
  }
});

test('a bent joint does not collapse: no leg triangle near a knee or hock turns inside out, and the hock keeps its point at the back', () => {
  for (const [g, rig, speeds] of [[buildHorseGeometry(), horseRig(), HORSE_SPEEDS], [buildCowGeometry(), cowRig(), COW_SPEEDS]]) {
    for (const angles of poses(rig, speeds)) {
      LEGS.forEach(([up, low], li) => {
        for (let t = 0; t < g.triangles; t++) {
          const v = [t * 3, t * 3 + 1, t * 3 + 2];
          if (!v.every(i => g.part[i] === up || g.part[i] === low) || !v.some(i => g.part[i] === up) || !v.some(i => g.part[i] === low)) continue;
          // A skin triangle across the joint: its posed normal still faces the way the rest normal
          // does turned by the upper leg and half the joint bend (a fold would turn it round).
          const p = v.map(i => posed(g, i, angles)), r = v.map(i => [0, 1, 2].map(k => g.position[i * 3 + k]));
          const n = cross(sub(p[1], p[0]), sub(p[2], p[0])), n0 = rotX(cross(sub(r[1], r[0]), sub(r[2], r[0])), angles[li].upper + angles[li].lower / 2);
          assert.ok(dot(n, n0) > 0, `leg ${li} triangle ${t} turned inside out at ${JSON.stringify(angles[li])}`);
        }
      });
    }
  }
  // Hock point: at the gallop's full hock bend the back of the hock stays behind the gaskin line.
  const g = buildHorseGeometry();
  let back = -Infinity;
  for (let i = 0; i < g.vertices; i++) if (g.part[i] === PART.legHRl && Math.abs(g.position[i * 3 + 1] - g.pivot[i * 3 + 1]) < .03) back = Math.max(back, g.position[i * 3 + 2] - g.pivot[i * 3 + 2]);
  assert.ok(back > .07, `hock point ${back.toFixed(3)} m behind the joint`);
});

const sub = (a, b) => a.map((v, k) => v - b[k]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

test('the dark lower leg fades into the coat over 15..20 cm above the knee and the hock', () => {
  const g = buildHorseGeometry();
  for (const [up, low] of LEGS) {
    let joint = null;
    for (let i = 0; i < g.vertices; i++) if (g.part[i] === low) { joint = g.pivot[i * 3 + 1]; break; }
    // Mask (blue of a coat marker) of this leg's coat vertices: the mean height of the dark joint
    // ring (mask .85..1 at the joint) and of the first clear ring above it (mask 0, within 30 cm).
    const dark = [], clear = [];
    for (let i = 0; i < g.vertices; i++) {
      if ((g.part[i] !== up && g.part[i] !== low) || g.color[i * 3] > -.5) continue;
      const d = g.position[i * 3 + 1] - joint, m = g.color[i * 3 + 2];
      if (m > .85 && Math.abs(d) < .05) dark.push(d);
      if (m < .05 && d > 0 && d < .3) clear.push(d);
    }
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    const darkTop = mean(dark), fadeTop = mean(clear);
    assert.ok(Math.abs(darkTop) <= .01, `dark starts ${darkTop} m above the joint`);
    assert.ok(clear.every(d => d > .14), 'nothing clear right above the joint');
    assert.ok(fadeTop - darkTop >= .15 && fadeTop - darkTop <= .2, `fade over ${(fadeTop - darkTop).toFixed(3)} m`);
  }
});

test('hooves move with their lower legs (every hoof vertex is on a lower leg part, under its knee or hock)', () => {
  for (const [g, hoof] of [[buildHorseGeometry(), '#4a423c'], [buildCowGeometry(), '#2a2622']]) {
    const lin = c => { const v = parseInt(c.slice(1), 16), f = x => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }; return [f(v >> 16), f((v >> 8) & 255), f(v & 255)]; };
    const want = lin(hoof);
    let n = 0;
    for (let i = 0; i < g.vertices; i++) {
      if (want.some((c, k) => Math.abs(g.color[i * 3 + k] - c) > 1e-4)) continue;
      n++;
      assert.ok([PART.legFLl, PART.legFRl, PART.legHLl, PART.legHRl].includes(g.part[i]), `hoof vertex ${i} on part ${g.part[i]}`);
      assert.ok(Math.abs(g.pivot[i * 3] - g.position[i * 3]) < .1 && Math.abs(g.pivot[i * 3 + 2] - g.position[i * 3 + 2]) < .15, 'hoof under its own joint');
    }
    assert.ok(n >= 4 * 12, `${n} hoof vertices`);
  }
});
