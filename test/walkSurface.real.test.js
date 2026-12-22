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
import { createDogPlayer } from '../src/life/dog/player.js';
import { TiledBuilders } from '../src/village/builder.js';
import { buildSidewalks } from '../src/village/poles.js';
import { CURB } from '../src/village/curb.js';

// Real roads, ground and curbs prepared as in main.js; the drawn ribbons are raycast in node.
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

// улица Толстихина at east/015: centre, west tangent, north normal; the spawn junction.
const C = [233.3175, 287.4616], N = [.4484, -.8938], at = o => [C[0] + N[0] * o, C[1] + N[1] * o];
const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
// Highest drawn snow bank / verge / ice surface under (x, z) (the track layers share its mesh).
function drawn(paths, x, z) {
  const meshes = paths.group.children.filter(m => /snow bank|verge|ice/.test(m.material.name));
  ray.set(new THREE.Vector3(x, ground(x, z) + 20, z), down);
  const hits = ray.intersectObjects(meshes, false);
  return hits.length ? Math.max(...hits.map(h => h.point.y)) : null;
}

for (const season of ['winter', 'summer']) {
  test(`real roads (${season}): the walk surface is the drawn ribbon where it is opaque`, () => {
    setSeason(season);
    const paths = createPaths(features, meta, ground, { walkway });
    const surface = paths.walkSurface({ curbs });
    const bank = season === 'summer' ? 2 : 1.9;
    // Track (1 cm), and the verge lip (2 cm; its outer half starts to turn see-through).
    for (const [o, eps] of [[0, .002], [2, .002], [-3.7, .002], [4.6, .002], [5 + bank * .45, .002], [5 + bank / 2, .02]]) {
      const [x, z] = at(o), d = drawn(paths, x, z);
      assert.ok(d !== null && d > ground(x, z) + .09, `ribbon at ${o}`);
      assert.ok(Math.abs(surface.height(x, z) - d) <= eps, `${season} offset ${o}: ${surface.height(x, z)} vs drawn ${d}`);
    }
    // Spawn junction and far off the road.
    const sp = meta.defaultSpawn;
    assert.ok(Math.abs(surface.height(sp.x, sp.z) - drawn(paths, sp.x, sp.z)) <= .002);
    assert.equal(surface.height(C[0] + N[0] * 30, C[1] + N[1] * 30), ground(C[0] + N[0] * 30, C[1] + N[1] * 30));
    // Curb top on the south side.
    const [cx, cz] = at(-5.3);
    assert.ok(surface.sample(cx, cz).curb > drawn(paths, cx, cz), 'curb stands above the verge ribbon');
    assert.equal(surface.height(cx, cz), surface.sample(cx, cz).curb);
    setSeason('winter');
  });
}

test('real roads: a 2 cm grid across the main street changes smoothly except at the curb', () => {
  const paths = createPaths(features, meta, ground, { walkway });
  const surface = paths.walkSurface({ curbs });
  let worst = 0, prev = surface.height(...at(12));
  for (let o = 11.98; o > -12; o -= .02) {
    const h = surface.height(...at(o));
    if (Math.abs(o + 5.3) > .2) worst = Math.max(worst, Math.abs(h - prev));
    prev = h;
  }
  assert.ok(worst < .012, `largest 2 cm step ${worst}`);
  assert.ok(surface.stats().slabs > 1000 && surface.stats().pieces > 800);
});

for (const season of ['winter', 'summer']) {
  test(`real roads (${season}): the dog stands on the drawn road and lip, not under them`, () => {
    setSeason(season);
    const paths = createPaths(features, meta, ground, { walkway });
    const surface = paths.walkSurface({ curbs }).height;
    const dog = createDogPlayer({ meta, ground: surface }), L = .65 * .32, W = .55 * .15;
    const lip = 5 + (season === 'summer' ? 2 : 1.9) / 2;
    // Facing west along the road: track centre, 2 m, and the lip top (1 cm, 2 cm).
    for (const [o, eps] of [[0, .01], [2, .01], [-2.5, .01], [lip, .02], [-lip, .02]]) {
      const [x, z] = at(o), h = 1.107; // yaw facing west (-sin h, -cos h) = road tangent
      dog.place(x, z, h);
      for (let i = 0; i < 30; i++) dog.step(1 / 60, {});
      const fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      const paws = [[fx * L, fz * L], [-fx * L, -fz * L], [rx * W, rz * W], [-rx * W, -rz * W]].map(([dx, dz]) => drawn(paths, x + dx, z + dz));
      const mean = paws.reduce((a, b) => a + b) / 4;
      assert.ok(Math.abs(dog.state.y - mean) <= eps, `${season} offset ${o}: dog ${dog.state.y} vs drawn ${mean}`);
      assert.ok(dog.state.y > ground(x, z) + .09, 'above the bare terrain');
    }
    setSeason('winter');
  });
}

test('real curb: one continuous drawn line, neighbouring tops meet within 1 cm, the dog walks on the drawn top', () => {
  const B = new TiledBuilders(220, 60);
  const runs = sidewalkRuns(streetLines(features, meta, doc.street), walkway, { roadHalf: MAIN_STREET_WIDTH / 2, corner });
  buildSidewalks(B, runs, ground, { snow: false });
  const meshes = [...B.entries()].filter(b => b.materialKey === 'concrete').map(b => new THREE.Mesh(b.build()));
  for (const m of meshes) m.updateMatrixWorld();
  const surface = createPaths(features, meta, ground, { walkway }).walkSurface({ curbs: runs.curbs });
  const top = (x, z) => {
    ray.set(new THREE.Vector3(x, ground(x, z) + 5, z), down);
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit ? hit.point.y : null;
  };
  let joints = 0, worstJoint = 0, worstWalk = 0, worstOld = 0;
  for (const run of runs.curbs) for (let i = 1; i < run.pts.length - 1; i++) {
    const a = run.pts[i - 1], p = run.pts[i], c = run.pts[i + 1];
    // 2 mm before and after the shared point, on the curb's centreline.
    const before = [p[0] + (a[0] - p[0]) * .002, p[1] + (a[1] - p[1]) * .002], after = [p[0] + (c[0] - p[0]) * .002, p[1] + (c[1] - p[1]) * .002];
    const y0 = top(...before), y1 = top(...after);
    assert.ok(y0 !== null && y1 !== null, `curb drawn at ${p}`);
    worstJoint = Math.max(worstJoint, Math.abs(y0 - y1));
    // The old level boxes: ground at each middle.
    worstOld = Math.max(worstOld, Math.abs(ground((a[0] + p[0]) / 2, (a[1] + p[1]) / 2) - ground((p[0] + c[0]) / 2, (p[1] + c[1]) / 2)));
    // Walk surface against the drawn top a third of the way along the next piece.
    const m = [p[0] + (c[0] - p[0]) / 3, p[1] + (c[1] - p[1]) / 3];
    worstWalk = Math.max(worstWalk, Math.abs(surface.sample(...m).curb - top(...m)));
    joints++;
  }
  assert.ok(joints > 800, `${joints} joints`);
  assert.ok(worstJoint < .01, `largest step at a joint ${worstJoint}`);
  assert.ok(worstWalk < .01, `walk surface vs drawn top ${worstWalk}`);
  assert.ok(worstOld > .02, `the street has slopes the old level pieces showed as steps (${worstOld})`);
  assert.ok(Math.abs(top(...runs.curbs[0].pts[5]) - ground(...runs.curbs[0].pts[5]) - CURB.top) < .005);
});

// Review fix: height() is the allocation-free path; sample() reports the same top and its parts.
test('walk surface: height equals sample().y on the real street', () => {
  const s = createPaths(features, meta, ground, { walkway }).walkSurface({ curbs });
  let n = 0;
  for (let x = -40; x <= 260; x += 1.37) for (let z = 150; z <= 320; z += 1.13) {
    const h = s.height(x, z), p = s.sample(x, z);
    assert.equal(h, p.y);
    assert.equal(p.y, Math.max(p.ground, p.ribbon, p.curb));
    n++;
  }
  assert.ok(n > 10000);
});
