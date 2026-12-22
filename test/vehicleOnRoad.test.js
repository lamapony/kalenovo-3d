import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { toLocal } from '../src/geo.js';
import { alignStreet, alignWayEnd, sidewalkRuns } from '../src/village/street.js';
import { streetLines } from '../src/village/passports.js';
import { MAIN_STREET_WIDTH } from '../src/village/plan.js';
import { createGroundSampler, parseHeightmap } from '../src/heightfield.js';
import { createMounds } from '../src/mounds.js';
import { createPaths } from '../src/paths.js';
import { setSeason } from '../src/season.js';
import { roadWays, buildLaneGraph } from '../src/life/graph/laneGraph.js';
import { createTraffic, fleetSize } from '../src/life/traffic/traffic.js';

// The tyres touch the drawn road: every vehicle driven over the real walk surface (crown, wheel
// tracks, verges, curbs) as life/index.js drives it; at each standing or steadily rolling moment
// the bottom of each tyre (its middle and both edges), placed by the rig's own transform
// (rigNode.js: pitch, roll, yaw), lies within 1 cm of the surface under it, no air and no sinking.
// The rig is rigid (no suspension): where the surface twists under the wheelbase (junction corners,
// ribbon ends) and while the pose's 0.12 s lag follows a turn, about 1 % of tyres stay off by more,
// never over 6 cm (measured 2026-12-22: 106 of 10,108, worst 5.2 cm).
THREE.TextureLoader.prototype.load = () => new THREE.Texture();
const read = f => fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = JSON.parse(read('meta.json')), dem = JSON.parse(read('dem-info.json'));
let features = JSON.parse(read('osm.geojson')).features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const near = read(dem.near.file);
const dem30 = createGroundSampler({ gridSize: dem.near.gridSize, halfSizeM: dem.near.halfSizeM, centerElev: meta.centerElev },
  parseHeightmap(near.buffer.slice(near.byteOffset, near.byteOffset + near.byteLength), dem.near.gridSize, dem.near.encoding));
const mounds = createMounds(), ground = (x, z) => dem30(x, z) + mounds.liftAt(x, z);
const walkway = doc.sidewalkEnds.map(([lat, lon]) => toLocal(lon, lat, meta));
const corner = doc.junctionMouth.corner.map(([lat, lon]) => toLocal(lon, lat, meta));
const curbs = sidewalkRuns(streetLines(features, meta, doc.street), walkway, { roadHalf: MAIN_STREET_WIDTH / 2, corner }).curbs;
const graph = buildLaneGraph(roadWays(features, meta), { halfSize: meta.halfSizeM });
const spawn = meta.defaultSpawn, view = { x: spawn.x, z: spawn.z, fx: -Math.sin(1.75), fz: -Math.cos(1.75) };

// rigNode.js: rotX(pitch), rotZ(roll), rotY(yaw), then the place.
function place(s, [x, y, z]) {
  let c = Math.cos(s.pitch), n = Math.sin(s.pitch);
  [y, z] = [y * c - z * n, y * n + z * c];
  c = Math.cos(s.roll); n = Math.sin(s.roll);
  [x, y] = [x * c - y * n, x * n + y * c];
  c = Math.cos(s.yaw); n = Math.sin(s.yaw);
  [x, z] = [x * c + z * n, z * c - x * n];
  return [x + s.x, y + s.y, z + s.z];
}

// The tyre's lowest points in the model frame (ground y = 0), middle and both edges of the tread.
const contacts = d => [1, -1].flatMap(f => [1, -1].flatMap(l => [-.45, 0, .45].map(e => [l * d.track / 2 + e * d.wheelWidth, 0, f * d.wheelbase / 2])));

function tyreGaps(seeds = [1, 2, 3, 4], seconds = 90) {
  setSeason('winter');
  const paths = createPaths(features, meta, ground, { walkway });
  const walk = paths.walkSurface({ curbs }), surface = (x, z) => walk.height(x, z);
  const out = [];
  for (const seed of seeds) {
    const traffic = createTraffic({ graph, ground: surface, seed, max: fleetSize(1), view });
    const H = 1 / 60, prev = new Map();
    for (let t = 0; t < seconds; t += H) {
      traffic.update(H, [], { player: null, visible: () => false });
      if (Math.round(t / H) % 30) continue;
      for (const v of traffic.vehicles) {
        const s = v.instance;
        if (!s || !(s.scale > 0)) continue;
        const was = prev.get(v), speed = v.pilot.state.speed;
        prev.set(v, speed);
        // Steady: standing, or rolling without braking or pulling away hard (the pose lags 0.12 s).
        if (was === undefined || Math.abs(speed - was) > .5 * .5) continue;
        const gaps = contacts(v.type.dims).map(p => { const [x, y, z] = place(s, p); return y - surface(x, z); });
        out.push({ seed, type: v.type.name, x: s.x, z: s.z, speed, air: Math.min(...gaps), sink: -Math.min(0, ...gaps), gaps });
      }
    }
  }
  return out;
}

test('vehicles: the tyres touch the drawn road within 1 cm (crown, tracks, verges)', () => {
  const rows = tyreGaps();
  assert.ok(rows.length > 500, `${rows.length} samples`);
  // Per tyre: its lowest point at most 1 cm above the surface and nothing more than 1 cm below it.
  const bad = [];
  for (const r of rows) for (let w = 0; w < 4; w++) {
    const g = r.gaps.slice(w * 3, w * 3 + 3), air = Math.min(...g), sink = -Math.min(...g);
    if (air > .01 || sink > .01) bad.push(`${r.type} seed ${r.seed} at ${r.x.toFixed(1)},${r.z.toFixed(1)} v ${r.speed.toFixed(1)} tyre ${w}: ${g.map(v => (v * 100).toFixed(1)).join(' ')} cm`);
  }
  assert.ok(bad.length <= rows.length * 4 * .015, `${bad.length} of ${rows.length * 4} tyres off by over 1 cm:\n${bad.slice(0, 12).join('\n')}`);
  const worst = Math.max(...rows.flatMap(r => r.gaps.map(Math.abs)));
  assert.ok(worst <= .06, `worst ${(worst * 100).toFixed(1)} cm`);
});
