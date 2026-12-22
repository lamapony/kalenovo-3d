import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { loadPassports, streetLines } from '../src/village/passports.js';
import { collectFootprints } from '../src/village/plan.js';
import { layoutMainStreet } from '../src/village/kit/layout.js';
import { createGroundSampler, createMeshGroundSampler, parseHeightmap } from '../src/heightfield.js';
import { createMounds } from '../src/mounds.js';
import { createPaths, vergeGround } from '../src/paths.js';
import { setSeason } from '../src/season.js';
import { randomGenerator } from '../src/geo.js';
import { TiledBuilders } from '../src/village/builder.js';
import { buildVerge } from '../src/village/kit/verge.js';
import { lyingPieces, poseToWorld, vergeTops, DRAPE } from '../src/village/kit/vergeSnow.js';
import { drapeGeometry } from '../src/village/kit/vergeSnowMesh.js';

// Real main street, ground and verge pieces prepared as in main.js; the drawn meshes are raycast in node.
THREE.TextureLoader.prototype.load = () => new THREE.Texture();
const read = f => fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = JSON.parse(read('meta.json')), dem = JSON.parse(read('dem-info.json'));
let features = JSON.parse(read('osm.geojson')).features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const gba = JSON.parse(read('buildings-gba.geojson')).features;
const near = read(dem.near.file);
const grid = { gridSize: dem.near.gridSize, halfSizeM: dem.near.halfSizeM, centerElev: meta.centerElev };
const heights = parseHeightmap(near.buffer.slice(near.byteOffset, near.byteOffset + near.byteLength), dem.near.gridSize, dem.near.encoding);
const dem30 = createGroundSampler(grid, heights), meshDem = createMeshGroundSampler(grid, heights);
const mounds = createMounds(), ground = (x, z) => dem30(x, z) + mounds.liftAt(x, z), drawn = (x, z) => meshDem(x, z) + mounds.liftAt(x, z);
const lines = streetLines(features, meta, doc.street);
const main = layoutMainStreet(loadPassports(doc), meta, lines, { footprints: collectFootprints(features, gba, meta) });
const vg = vergeGround(lines, ground);
const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);

function drawnTop(meshes, x, z) {
  ray.set(new THREE.Vector3(x, ground(x, z) + 5, z), down);
  const hits = ray.intersectObjects(meshes, false);
  return hits.length ? Math.max(...hits.map(h => h.point.y)) : null;
}

for (const season of ['winter', 'summer']) {
  test(`verge slabs, kerb beams and boards (${season}): on a piece the walk surface is the drawn top within 1 cm, beside it unchanged`, () => {
    setSeason(season);
    const winter = season === 'winter';
    const B = new TiledBuilders(220, 60);
    buildVerge(B, vg, main.plots);
    const boxes = [...B.entries()].filter(b => b.materialKey === 'concrete' || b.materialKey === 'planks').map(b => new THREE.Mesh(b.build()));
    const tops = vergeTops(main.plots, vg, randomGenerator, { winter, drawn });
    const meshes = winter ? [...boxes, new THREE.Mesh(drapeGeometry(tops))] : boxes;
    for (const m of meshes) m.updateMatrixWorld();
    const paths = createPaths(features, meta, ground, {});
    const plain = paths.walkSurface({}), surface = paths.walkSurface({ tops });
    const pieces = lyingPieces(main.plots, vg, randomGenerator);
    assert.ok(pieces.length > 25, `${pieces.length} lying pieces`);
    let worst = 0, n = 0, snowAbove = Infinity;
    for (const { v, pose } of pieces) {
      // A grid over the top face (inset 3 cm, where the snow lies flat in winter).
      for (const fu of [-.45, -.2, 0, .2, .45]) for (const fv of [-.3, 0, .3]) {
        const u = fu * v.l * (1 - .06 / v.l), w = fv * Math.max(0, v.w - .1);
        const [x, yTop, z] = poseToWorld(pose, u, pose.top, w);
        const piece = drawnTop(meshes, x, z);
        assert.ok(piece !== null, `${v.id} drawn at ${u}, ${w}`);
        // Where a road ribbon is drawn over a piece, the ribbon is the top (the plain surface is
        // checked against the drawn ribbons in walkSurface.real.test.js).
        const d = Math.max(piece, plain.height(x, z));
        worst = Math.max(worst, Math.abs(surface.height(x, z) - d));
        // Live prints classify the piece itself (life/index.js snowAt), not the lift over the ground.
        if (piece >= plain.height(x, z)) assert.ok(surface.height.onPiece(x, z), `${v.id} on its piece at ${u}, ${w}`);
        if (winter) snowAbove = Math.min(snowAbove, piece - yTop);
        n++;
      }
      // Beside it (2.5 m out across, clear of the drift): unchanged.
      for (const s of [-1, 1]) {
        const [x, , z] = poseToWorld(pose, 0, pose.top, s * (v.w / 2 + 2.5));
        if (pieces.some(q => q !== pieces.find(r => r.v === v) && Math.hypot(q.v.x - x, q.v.z - z) < q.v.l / 2 + 2)) continue;
        assert.equal(surface.height(x, z), plain.height(x, z), `${v.id} beside`);
        assert.equal(surface.height.onPiece(x, z), false, `${v.id} beside: not on a piece`);
      }
    }
    assert.ok(n > 300 && worst < .01, `walk surface vs drawn top: worst ${worst} over ${n} points`);
    // Winter: the snow lies on the top (2.5..4.5 cm), the concrete top never shows through.
    if (winter) assert.ok(snowAbove > DRAPE.depth[0] * .7, `snow over the top at least ${snowAbove}`);
    setSeason('winter');
  });
}

test('verge snow: a soft edge drifted over most of the outline, the dark side bare only on short stretches, rim under the drawn terrain', () => {
  setSeason('winter');
  let bare = 0, edges = 0, rimAbove = 0, lowBare = 0, low = 0;
  for (const { v } of lyingPieces(main.plots, vg, randomGenerator)) {
    if (v.h < DRAPE.buried) low++;
    const [t] = vergeTops([{ verge: [v] }], vg, randomGenerator, { winter: true, drawn });
    const P = t.positions;
    // Spokes: centre, then 4 rings per outline point (inner, edge, two outside).
    const spokes = (P.length / 3 - 1) / 4;
    for (let k = 0; k < spokes; k++) {
      const at = j => [P[(1 + k * 4 + j) * 3], P[(1 + k * 4 + j) * 3 + 1], P[(1 + k * 4 + j) * 3 + 2]];
      const inner = at(0), edge = at(1), rim = at(3);
      edges++;
      if (edge[1] < inner[1] - DRAPE.depth[0]) { bare++; if (v.h < DRAPE.buried) lowBare++; }
      if (rim[1] > drawn(rim[0], rim[2]) - .01) rimAbove++;
    }
  }
  assert.ok(edges > 250, `${edges} outline points`);
  assert.ok(bare / edges > .05 && bare / edges < .35, `bare share ${(bare / edges).toFixed(2)}`);
  assert.equal(rimAbove, 0, 'the rim runs under the ground');
  // A piece lower than 8 cm is buried: no bare spot shows its dark side (s-2144's 5 cm slab).
  assert.ok(low > 0, 'the street has low pieces');
  assert.equal(lowBare, 0, 'no bare spot on a piece lower than 8 cm');
});

test('the same pose for the drawn piece, its snow and the walk surface (one random stream, as before)', () => {
  // verge.js takes the roll as its first random value and the tint as its second: the pose helper
  // takes exactly one, so the tint and every later piece keep their values.
  const v = main.plots.flatMap(p => p.verge || []).find(q => q.kind === 'slab');
  const r1 = randomGenerator(v.seed), r2 = randomGenerator(v.seed);
  lyingPieces([{ verge: [v] }], vg, () => r1);
  r2();
  assert.equal(r1(), r2());
});
