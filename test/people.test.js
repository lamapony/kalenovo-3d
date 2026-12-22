import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonGeometry, PART, SLOT, VERTEX_STRIDE, PERSON_HEIGHT, JOINTS, LEVELS, CLOTHES } from '../src/life/people/model.js';
import { createPeopleInstanceArray, writePeopleInstance, personInstance, PEOPLE_INSTANCE_STRIDE, PEOPLE_INSTANCE_OFFSETS } from '../src/life/people/instances.js';

test('person geometry: every level within its budget, every part, feet on the ground, finite', () => {
  for (const [level, { budget }] of Object.entries(LEVELS)) {
    const g = buildPersonGeometry({ level });
    assert.ok(g.triangles <= budget && g.triangles > budget / 4, `${level}: ${g.triangles} triangles`);
    assert.equal(g.interleaved.length, g.vertices * VERTEX_STRIDE);
    assert.deepEqual(new Set(g.part), new Set(Object.values(PART)));
    assert.ok(g.interleaved.every(Number.isFinite));
    let y0 = Infinity, y1 = -Infinity, head = -Infinity;
    for (let i = 0; i < g.vertices; i++) {
      const y = g.position[i * 3 + 1];
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      if (g.part[i] === PART.head) head = Math.max(head, y);
    }
    assert.ok(Math.abs(y0) < 1e-6);
    assert.ok(Math.abs(head - PERSON_HEIGHT) < .02 && y1 < 1.82, `${level}: head ${head}, top ${y1}`);
    const slots = part => new Set([...g.slot].filter((_, i) => g.part[i] === part));
    assert.ok(slots(PART.torso).has(SLOT.coat) && !slots(PART.torso).has(SLOT.legs));
    assert.ok(slots(PART.thighL).has(SLOT.legs));
    for (const p of [PART.scarf, PART.cap, PART.hat]) assert.deepEqual(slots(p), new Set([SLOT.hat]));
    assert.ok(slots(PART.head).has(SLOT.fixed) && !slots(PART.head).has(SLOT.coat));
    for (let i = 0; i < g.vertices; i++) {
      if ([PART.armL, PART.thighL, PART.shinL].includes(g.part[i])) assert.ok(g.position[i * 3] > 0);
      if ([PART.armR, PART.thighR, PART.shinR].includes(g.part[i])) assert.ok(g.position[i * 3] < 0);
    }
  }
  assert.ok(JOINTS.hipJoint[0] > 0 && JOINTS.knee[1] < JOINTS.hip[1]);
});

test('person proportions: measured off winter street photographs, shares of the full height with headwear, within 3 %', () => {
  for (const level of Object.keys(LEVELS)) {
    const g = buildPersonGeometry({ level });
    const of = part => { const r = { x: 0, y0: Infinity, y1: -Infinity }; for (let i = 0; i < g.vertices; i++) if (g.part[i] === part) { r.x = Math.max(r.x, Math.abs(g.position[i * 3])); r.y0 = Math.min(r.y0, g.position[i * 3 + 1]); r.y1 = Math.max(r.y1, g.position[i * 3 + 1]); } return r; };
    const full = of(PART.cap).y1, near = (v, want, tol = .03) => assert.ok(Math.abs(v - want) <= tol, `${level}: ${v.toFixed(3)} vs ${want}`);
    near(CLOTHES.shoulderLine / full, .83);
    near(of(PART.torso).y0 / full, .33);
    near(of(PART.skirt).y0 / full, .27);
    near(2 * Math.max(of(PART.armL).x, of(PART.armR).x) / full, .375, .025);
    near(2 * of(PART.cap).x / full, .14);
    near(CLOTHES.bootTop / full, .16);
  }
});

// Width over both sleeves at a height: the triangles of torso and arms cut by the plane y.
function sliceWidth(g, y) {
  let m = 0;
  for (let t = 0; t < g.vertices; t += 3) {
    if (![PART.torso, PART.armL, PART.armR].includes(g.part[t])) continue;
    for (const [a, b] of [[t, t + 1], [t + 1, t + 2], [t + 2, t]]) {
      const ya = g.position[a * 3 + 1], yb = g.position[b * 3 + 1];
      if ((ya - y) * (yb - y) > 0 || ya === yb) continue;
      const k = (y - ya) / (yb - ya);
      m = Math.max(m, Math.abs(g.position[a * 3] + (g.position[b * 3] - g.position[a * 3]) * k));
    }
  }
  return 2 * m;
}

test('person sleeves: slim at the shoulder, widest between elbow and forearm (a coat seen from behind, shares of the full height, within .03)', () => {
  // LOOK-FIXES 1a: shoulder .80 -> .24 to .27, upper arm .72 -> .29 to .31, elbow .61 -> .33 to
  // .36, cuff .47 -> .36 to .38. The far level (a few pixels tall) keeps its silhouette.
  for (const level of ['near', 'mid']) {
    const g = buildPersonGeometry({ level });
    let full = 0;
    for (let i = 0; i < g.vertices; i++) if (g.part[i] === PART.cap) full = Math.max(full, g.position[i * 3 + 1]);
    for (const [h, want] of [[.8, .255], [.72, .3], [.61, .345], [.47, .37]]) {
      const w = sliceWidth(g, h * full) / full;
      assert.ok(Math.abs(w - want) <= .03, `${level} at ${h}: ${w.toFixed(3)} vs ${want}`);
    }
  }
});

test('person boots: one solid with the leg in every phase (same part as the shin, trousers tucked inside), cloth over the knee', () => {
  for (const level of Object.keys(LEVELS)) {
    const g = buildPersonGeometry({ level });
    for (const [thigh, shin] of [[PART.thighL, PART.shinL], [PART.thighR, PART.shinR]]) {
      // Boot vertices (fixed colour on the shin) move with the shin: no joint between boot and leg.
      let boot = 0, inside = true, mixed = 0;
      for (let i = 0; i < g.vertices; i++) {
        if (g.part[i] !== shin) continue;
        if (g.slot[i] === SLOT.fixed) boot++;
        // Trousers under the boot top lie within the shaft's radius.
        const y = g.position[i * 3 + 1];
        if (g.slot[i] === SLOT.legs && y < CLOTHES.bootTop) {
          const dx = Math.abs(g.position[i * 3]) - .1, dz = g.position[i * 3 + 2];
          if (Math.hypot(dx / .076, dz / .08) > 1.001) inside = false;
        }
      }
      assert.ok(boot > 0 && inside, `${level}: boot ${boot}, inside ${inside}`);
      // One loft over the knee: triangles spanning thigh and shin (ringParts), so a bend stretches.
      for (let t = 0; t < g.vertices; t += 3) {
        const parts = new Set([g.part[t], g.part[t + 1], g.part[t + 2]]);
        if (parts.has(thigh) && parts.has(shin)) mixed++;
      }
      assert.ok(mixed >= 4, `${level}: ${mixed} knee triangles`);
    }
  }
});

test('people instances: seven vec4 in one buffer, defaults, range check, actor -> instance', () => {
  assert.equal(PEOPLE_INSTANCE_STRIDE, 28);
  assert.equal(Object.keys(PEOPLE_INSTANCE_OFFSETS).length, 7);
  const arr = createPeopleInstanceArray(2);
  writePeopleInstance(arr, 1, { x: 1, y: 2, z: 3, yaw: .5, phase: NaN, look: .4, wave: 1 });
  assert.deepEqual([...arr.slice(28, 36)], [1, 2, 3, .5, 0, 0, 0, 1]);
  assert.equal(arr[28 + PEOPLE_INSTANCE_OFFSETS.pplBody + 2], 1); // head scale default
  assert.deepEqual([...arr.slice(28 + PEOPLE_INSTANCE_OFFSETS.pplReact, 28 + PEOPLE_INSTANCE_OFFSETS.pplReact + 4)].map(v => +v.toFixed(5)), [.4, 1, 0, 0]);
  assert.throws(() => writePeopleInstance(arr, 2, {}), RangeError);
  const a = { kind: 'tipsy', state: 'chat', phase: .3, amount: .5, run: 0, scale: 1, look: { coat: [.1, .2, .3], legs: [0, 0, 0], hat: [.4, .4, .4], variant: 2, skirt: 0, lean: .05, seed: .7, head: 1 } };
  const s = personInstance(a, { x: 5, y: 1, z: 6, heading: 2 });
  assert.equal(s.variant, 2); assert.equal(s.talk, 1); assert.ok(s.sway > 0);
  writePeopleInstance(arr, 0, s);
  assert.equal(arr[PEOPLE_INSTANCE_OFFSETS.pplCoat + 1], Math.fround(.2));
});

test('life levels of detail: split by distance with 1 m of hysteresis, beyond the last distance the far level', async () => {
  const { splitLevels } = await import('../src/life/instanced.js');
  const was = new WeakMap(), out = [[], [], []], a = { x: 11.5, z: 0 }, b = { x: 20, z: 0 }, c = { x: 40, z: 0 };
  splitLevels([a, b, c], { x: 0, z: 0 }, [12, 35], was, out);
  assert.deepEqual(out.map(l => l.length), [1, 1, 1]);
  a.x = 12.6; // still near within the hysteresis
  splitLevels([a, b, c], { x: 0, z: 0 }, [12, 35], was, out);
  assert.equal(out[0][0], a);
  a.x = 13.2;
  splitLevels([a, b, c], { x: 0, z: 0 }, [12, 35], was, out);
  assert.deepEqual(out.map(l => l.length), [0, 2, 1]);
  a.x = 10.9; // back under 12 - 1
  splitLevels([a, b, c], { x: 0, z: 0 }, [12, 35], was, out);
  assert.equal(out[0][0], a);
});
