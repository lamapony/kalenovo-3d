import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HORN, replyPlan } from '../src/life/sound/horn.js';
import { createLanePilot, emergencyDecel, PILOT } from '../src/life/traffic/lanePilot.js';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { roadWays, buildLaneGraph, MAIN_STREET } from '../src/life/graph/laneGraph.js';
import { meta } from './actorsWorld.js';

test('reply honk: a stopped or slow car within 20 m beeps once, then a cooldown; never right after its own honk', () => {
  const h = { last: -Infinity, reply: -Infinity };
  assert.equal(replyPlan(h, 10, 25, 0), null, 'too far');
  assert.equal(replyPlan(h, 10, 10, 5), null, 'driving');
  assert.deepEqual(replyPlan(h, 10, 10, -.5), [[10, HORN.reply.beep]]);
  h.reply = 10;
  assert.equal(replyPlan(h, 10 + HORN.reply.every - .1, 10, 0), null);
  assert.ok(replyPlan(h, 10 + HORN.reply.every, 10, 0));
  const g = { last: 50, reply: -Infinity };
  assert.equal(replyPlan(g, 50 + HORN.reply.quiet - .1, 5, 0), null);
  assert.ok(replyPlan(g, 50 + HORN.reply.quiet, 5, 0));
});

// Real main street, one pilot (as trafficPilot.test.js).
const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
let features = alignStreet(read('osm.geojson').features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const roads = buildLaneGraph(roadWays(features, meta), { halfSize: meta.halfSizeM });
const main = roads.edges.find(e => e.name === MAIN_STREET && e.length > 1500);

test('emergency deceleration: at least hardBrake, what stops at the minimum gap, capped', () => {
  assert.equal(emergencyDecel(0, 3), 0);
  assert.equal(emergencyDecel(7, 100), PILOT.hardBrake);
  assert.ok(Math.abs(emergencyDecel(7, 3.5) - 7) < 1e-12);
  assert.equal(emergencyDecel(7, 1), PILOT.emergencyBrake);
  assert.equal(emergencyDecel(7, 0), PILOT.emergencyBrake);
});

test('a dog jumping into the corridor in front of a car: emergency brake, stops short, never closer than the minimum gap, brake lamps on', () => {
  for (const ahead of [3.5, 5]) {
    const pilot = createLanePilot(roads, { seed: 5, start: { edge: main.id, dir: 'fwd', s: 300 } });
    pilot.fastForward(12);
    const v0 = pilot.state.speed;
    assert.ok(v0 > 24 / 3.6);
    const p = pilot.pointAt(PILOT.overhang + ahead), dog = { x: p.x, z: p.z, r: .3 };
    const gapOf = () => {
      const s = pilot.state, along = (dog.x - s.x) * Math.sin(s.heading) + (dog.z - s.z) * Math.cos(s.heading);
      return along - PILOT.wheelbase / 2 - PILOT.overhang - dog.r;
    };
    let minGap = Infinity, maxDecel = 0, emergency = false, prev = pilot.state.speed, lamps = true;
    for (let i = 0; i < 4 / PILOT.step; i++) {
      pilot.advance(PILOT.step, [dog]);
      minGap = Math.min(minGap, gapOf());
      maxDecel = Math.max(maxDecel, (prev - pilot.state.speed) / PILOT.step);
      emergency ||= pilot.state.emergency;
      if (pilot.state.speed > .05) lamps &&= pilot.state.braking;
      prev = pilot.state.speed;
    }
    assert.equal(pilot.state.speed, 0);
    assert.ok(emergency, `emergency at ${ahead} m`);
    assert.ok(lamps, 'brake lamps while stopping');
    assert.ok(minGap >= PILOT.obstacle.minGap - 1e-6, `gap ${minGap}`);
    assert.ok(maxDecel > PILOT.hardBrake && maxDecel <= PILOT.emergencyBrake + 1e-6, `decel ${maxDecel}`);
  }
});

