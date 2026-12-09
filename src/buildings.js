import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, smoothstep } from 'three/tsl';
import { collectFootprints, wayLines, planVillage, fitRectangle, inRect, fenceColliders } from './village/plan.js';
import { TiledBuilders } from './village/builder.js';
import { createVillageMaterials } from './village/materials.js';
import { buildHouse, buildOutbuilding } from './village/house.js';
import { createFences } from './fences.js';
import { buildPoles, buildStreetPoles, buildSidewalks } from './village/poles.js';
import { sidewalkRuns, railGapBreaks } from './village/street.js';
import { toLocal } from './geo.js';
import { powerLineLayout, polePins } from './village/powerLines.js';
import { MAIN_STREET_WIDTH } from './village/plan.js';
import { LineSegments2 } from 'three/addons/lines/webgpu/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { createSmoke } from './village/smoke.js';
import { loadPassports, streetLines, nearestOnLines } from './village/passports.js';
import { mainStreetLift } from './paths.js';
import { layoutMainStreet } from './village/kit/layout.js';
import { buildKitHouse, buildKitOutbuilding } from './village/kit/house.js';
import { buildKitFences } from './village/kit/fences.js';
import { createKitMaterials } from './village/kit/materials.js';
import { buildYards, buildPavedDrives } from './village/kit/yardBuild.js';
import { pavedDrives } from './village/kit/groundMask.js';
import { season } from './season.js';
import { buildCars } from './village/kit/cars.js';
import { buildVerge } from './village/kit/verge.js';
import { clearFences, FIELD_FENCE_COLOR } from './village/kit/landCover.js';
import { buildStacks } from './village/kit/yardBuild.js';
import { mergeParts, shadowMergeKey, SHADOW_LAYER } from './village/shadowMerge.js';
import { loadLane, layoutLane } from './village/lane.js';
import { buildLane } from './village/laneBuild.js';
import passportDoc from '../data/main-street-houses.json';
import laneDoc from '../data/shkolnaya-tayozhnaya-lane.json';

export { fitRectangle };
// Kept for controls.js / forest.js: point-in-rotated-rectangle test with margin.
export function inBuilding(x, z, rect, margin = 0) { return inRect(x, z, rect, margin); }

// LOD tiles for 'detail'/'far' meshes. 'near' meshes (shown at every distance) merge over 2x2
// of them: about a third fewer draw calls per frame (the renderer is CPU bound on draws); 3x3
// and larger tiles lose more to the extra off-screen triangles than they save.
const TILE = 220, DETAIL_DISTANCE = 220, NEAR_TILE = 440;

// View of a builder's triangles inside shared buffers: its own index range, and the bounding
// sphere of its own vertices exactly as builder.build() computes it.
function rangeGeometry(attributes, index, range, builder) {
  const own = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(builder.raw().attributes.position, 3));
  own.computeBoundingSphere();
  const g = new THREE.BufferGeometry();
  for (const [n, a] of Object.entries(attributes)) g.setAttribute(n, a);
  g.setIndex(index); g.setDrawRange(range.start, range.count);
  g.boundingSphere = own.boundingSphere;
  return g;
}

// Sphere around spheres: centred in their common bounding box (cheaper than a pass over every
// vertex, and nearly as tight for the members of one tile).
function enclosingSphere(spheres) {
  const box = new THREE.Box3(), v = new THREE.Vector3();
  for (const s of spheres) { box.expandByPoint(v.copy(s.center).subScalar(s.radius)); box.expandByPoint(v.copy(s.center).addScalar(s.radius)); }
  const sphere = new THREE.Sphere(box.getCenter(new THREE.Vector3()), 0);
  for (const s of spheres) sphere.radius = Math.max(sphere.radius, sphere.center.distanceTo(s.center) + s.radius);
  return sphere;
}

// Point-blocked test against many rotated rects through a 24 m grid (fields reach far).
function rectIndex(rects, margin) {
  const cell = 24, grid = new Map();
  for (const r of rects) {
    const rad = Math.hypot(r.w, r.d) / 2 + margin;
    for (let i = Math.floor((r.x - rad) / cell); i <= Math.floor((r.x + rad) / cell); i++)
      for (let j = Math.floor((r.z - rad) / cell); j <= Math.floor((r.z + rad) / cell); j++) {
        const k = `${i},${j}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(r);
      }
  }
  return (x, z) => (grid.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`) || []).some(r => inRect(x, z, r, margin));
}
export const FAMILY_HOUSE_ID = 'tolstikhina-45';

// Village: улица Толстихина from house passports (data/main-street-houses.json, built with the
// kit in src/village/kit/), everything else procedural from OSM + GBA footprints, which are
// split into plots along the street; each generic plot gets a log or plank house, outbuildings
// and a fence with gates. Generic content never enters a passport plot.
// Returns rects (houses, annexes, outbuildings) for collisions, plots for vegetation, fence
// colliders, and the family house (label anchor).
// Main-street layout from the passports (pure): computed before the terrain so the ground
// mask (yards, drives, beds) can follow it.
// gba: GlobalBuildingAtlas features; footprints inside a passport plot become its barns.
export function mainStreetLayout(osm, meta, gba = []) {
  const passports = loadPassports(passportDoc);
  const lines = streetLines(osm, meta, passportDoc.street);
  return { passports, lines, main: layoutMainStreet(passports, meta, lines, { footprints: collectFootprints(osm, gba, meta) }) };
}

export function laneLayout(meta) {
  return layoutLane(loadLane(laneDoc), meta);
}

// Generic village plan (pure), clear of the main-street passport plots and observed lane area;
// computed before the terrain too, so the land-cover mask can lay garden strips behind its plots.
export function villagePlan(osm, gba, meta, street, seed = 83, lane = laneLayout(meta)) {
  const { passports, main } = street;
  const skipGba = new Set(passports.map(p => p.footprintIndex).filter(i => i !== null));
  return planVillage({
    footprints: collectFootprints(osm, gba, meta), lines: wayLines(osm, meta), halfSize: meta.halfSizeM, seed,
    reserved: [...main.reserved, ...(lane?.reserved ?? [])], skipGba,
    reservedFences: [...main.colliders, ...(lane?.colliders ?? [])],
  });
}

export function createBuildings(osm, gba, meta, ground, options = {}) {
  const t0 = performance.now();
  const lines = wayLines(osm, meta);
  const street = options.street ?? mainStreetLayout(osm, meta);
  const lane = options.lane ?? laneLayout(meta);
  const { main, lines: mainLines } = street;
  const plan = options.plan ?? villagePlan(osm, gba, meta, street, options.seed ?? 83, lane);
  const { mats, lights } = createVillageMaterials();
  const kit = createKitMaterials();
  Object.assign(mats, kit.mats);
  const B = new TiledBuilders(TILE, NEAR_TILE);

  const chimneys = [];
  const place = (target, r) => { target.base = r.base; target.height = r.height; if (r.smoke && r.chimneyTop) chimneys.push(r.chimneyTop); };
  // Generic houses whose look a street view shows (passport doc genericLooks, by GBA footprint).
  const looks = new Map((passportDoc.genericLooks || []).map(g => [g.gbaIndex, g]));
  for (const plot of plan.plots) {
    if (plot.house.gba !== undefined && looks.has(plot.house.gba)) plot.house.look = looks.get(plot.house.gba);
    place(plot.house, buildHouse(B, ground, plot.house));
    for (const ob of plot.outbuildings) place(ob, buildOutbuilding(B, ground, ob));
  }
  for (const ob of plan.standalone) place(ob, buildOutbuilding(B, ground, ob));
  const fences = createFences(plan.plots, ground, B, { tileSize: TILE });
  const poleBuild = options.poles === false ? { count: 0, wires: [] } : buildPoles(B, lines, plan, ground);

  // Main street from passports.
  const mainRects = [...main.rects];
  let family = null;
  for (const plot of main.plots) {
    if (!plot.house) continue;
    const r = buildKitHouse(B, ground, plot);
    place(plot.house, r);
    mainRects.push(...r.extraRects);
    if (plot.id === FAMILY_HOUSE_ID) family = { rect: plot.house, top: r.top, label: 'Толстихина, 45' };
  }
  for (const ob of main.outbuildings) place(ob, buildKitOutbuilding(B, ground, ob));
  const yards = buildYards(B, ground, main.plots);
  // Paved drives as crisp slabs with kerbs (summer; in winter they lie under trodden snow).
  if (season.summer) buildPavedDrives(B, ground, pavedDrives(main.plots, mainLines));
  if (!options.noYardSmoke) chimneys.push(...yards.chimneys);
  const kitFences = buildKitFences(B, ground, main.plots);
  const cars = buildCars(B, ground, main.plots);
  // Verge items lie on the main street ribbon where it overlaps the verge (it floats up to 18 cm).
  const mainWays = lines.filter(l => l.name === 'улица Толстихина').map(l => l.points);
  const vergeItems = buildVerge(B, (x, z) => ground(x, z) + mainStreetLift(nearestOnLines(x, z, mainWays).distance), main.plots);
  // Power line of the main street: poles in the verge in front of the fences, both sides.
  let sidewalkPieces = 0;
  if (options.poles !== false) {
    const gates = main.plots.flatMap(p => p.fences.flatMap(f => f.gates.map(g => {
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]) || 1;
      return { x: f.a[0] + (f.b[0] - f.a[0]) * g.t / len, z: f.a[1] + (f.b[1] - f.a[1]) * g.t / len, w: g.type === 'wicket' ? 1.2 : g.width + 1.5, noRailBreak: g.railBreak === false };
    })));
    const layout = powerLineLayout(mainLines, {
      fences: main.colliders, rects: [...main.rects, ...plan.rects, ...mainRects], roadHalf: MAIN_STREET_WIDTH / 2,
      houses: main.plots.filter(p => p.house).map(p => p.house), gates,
      pins: polePins(passportDoc.poleRefs, meta),
    });
    const street = buildStreetPoles(B, layout, ground);
    // East part: curb and railing sections on the south side (observed east002-east042).
    const ends = passportDoc.sidewalkEnds?.map(([lat, lon]) => toLocal(lon, lat, meta));
    const breaks = [...gates.filter(g => !g.noRailBreak), ...railGapBreaks(passportDoc.railGaps, meta)];
    const anchor = passportDoc.railPatternAnchor && toLocal(passportDoc.railPatternAnchor[1], passportDoc.railPatternAnchor[0], meta);
    const north = passportDoc.northRail && [passportDoc.northRail.from, passportDoc.northRail.to].map(([lat, lon]) => toLocal(lon, lat, meta));
    // Rounded south-west corner of the junction (east/002 S): curb and railing round it.
    const corner = passportDoc.junctionMouth?.corner?.map(([lat, lon]) => toLocal(lon, lat, meta));
    sidewalkPieces = buildSidewalks(B, sidewalkRuns(mainLines, ends, { roadHalf: MAIN_STREET_WIDTH / 2, gates: breaks, anchor, north, corner }), ground);
    poleBuild.count += street.count; poleBuild.wires = poleBuild.wires.concat(street.wires);
  }

  // Школьная–Таёжная lane (data/shkolnaya-tayozhnaya-lane.json): observed objects only.
  const laneBuild = buildLane(B, ground, lane);
  poleBuild.count += laneBuild.poles;
  poleBuild.wires = poleBuild.wires.concat(laneBuild.wires);

  // Land cover around the street (landCover.js): pole fences on the strip boundaries, hay
  // stacks, field trees; kept clear of every house, outbuilding and yard item.
  let fieldTrees = [], fieldFences = 0, stacks = 0;
  if (options.land) {
    const blocked = rectIndex([...plan.rects, ...mainRects, ...lane.rects, ...lane.reserved], 1.5);
    const segs = clearFences(options.land.fences, blocked);
    const fieldPlots = segs.map((s, i) => ({ seed: 0x7f4a7c15 ^ i, frame: { x: s.a[0], z: s.a[1] }, fences: [{ ...s, type: 'poles', color: FIELD_FENCE_COLOR, height: 1.25, role: 'field', gates: [] }] }));
    fieldFences = buildKitFences(B, ground, fieldPlots).pieces;
    stacks = buildStacks(B, ground, options.land.stacks.filter(t => !blocked(t.x, t.z)));
    fieldTrees = options.land.trees.filter(t => !blocked(t.x, t.z));
  }

  const group = new THREE.Group();
  const tiles = new Map(), nearTiles = new Map();
  // Shadow casters per parent group (near tile, or a tile's detail/far level) and shadow key.
  const casters = new Map(), farGroups = new Map();
  const sizes = { position: 3, normal: 3, uv: 2, color: 3 };
  const addCaster = (parent, mesh, builder) => {
    const key = mesh.castShadow && shadowMergeKey(mesh.material);
    if (!key) { mesh.geometry = builder.build(); return; }
    let byKey = casters.get(parent); if (!byKey) casters.set(parent, byKey = new Map());
    let list = byKey.get(key); if (!list) byKey.set(key, list = []);
    list.push({ mesh, builder });
  };
  let triangles = 0, drawCalls = 0;
  for (const builder of B.entries()) {
    if (builder.empty) continue;
    const material = mats[builder.materialKey];
    if (!material) throw new Error(`Unknown village material ${builder.materialKey}`);
    const mesh = new THREE.Mesh(undefined, material); // geometry set by addCaster or the merge below
    mesh.castShadow = !['glass', 'kitGlass', 'cover', 'foliage', 'woodpile', 'greenhouseCover'].includes(builder.materialKey);
    mesh.receiveShadow = true;
    mesh.name = `${builder.materialKey} ${builder.tile} ${builder.lod}`;
    triangles += builder.idx.n / 3; drawCalls++;
    if (builder.lod === 'near') {
      let near = nearTiles.get(builder.tile);
      if (!near) { near = new THREE.Group(); near.name = `village near ${builder.tile}`; group.add(near); nearTiles.set(builder.tile, near); }
      near.add(mesh); addCaster(near, mesh, builder); continue;
    }
    let tile = tiles.get(builder.tile);
    if (!tile) {
      const [tx, tz] = builder.tile.split(',').map(Number);
      const centre = new THREE.Vector3((tx + .5) * TILE, 0, (tz + .5) * TILE);
      // 'detail' meshes (carvings, log corner overhangs) only near; 'far' stand-ins only beyond.
      const root = new THREE.Group(), lod = new THREE.LOD(), detail = new THREE.Group(), far = new THREE.Group();
      lod.position.copy(centre); detail.position.copy(centre).negate(); far.position.copy(centre).negate();
      lod.addLevel(detail, 0); lod.addLevel(far, DETAIL_DISTANCE);
      root.add(lod); root.name = `village tile ${builder.tile}`; group.add(root);
      tiles.set(builder.tile, tile = { root, lod, detail, far });
    }
    const level = builder.lod === 'detail' ? tile.detail : tile.far;
    level.add(mesh);
    if (builder.lod === 'far') {
      const [tx, tz] = builder.tile.split(',').map(Number), key = `${Math.floor(tx / 2)},${Math.floor(tz / 2)}|${builder.materialKey}`;
      let list = farGroups.get(key); if (!list) farGroups.set(key, list = []);
      list.push({ mesh, builder, lod: tile.lod, level });
    } else addCaster(level, mesh, builder);
  }
  // Far stand-ins of one material over 2x2 LOD tiles share buffers: while all those tiles show
  // their far level, one mesh over the whole range replaces the per-tile meshes (same
  // triangles, one draw instead of up to four in every pass); otherwise the tiles draw their
  // own ranges as before. Visibility is switched in update(), after the LODs.
  const farSupers = [];
  for (const list of farGroups.values()) {
    if (list.length < 2) { for (const f of list) addCaster(f.level, f.mesh, f.builder); continue; }
    const merged = mergeParts(list.map(f => f.builder.raw()), sizes);
    const attributes = Object.fromEntries(Object.entries(sizes).map(([n, k]) => [n, new THREE.BufferAttribute(merged.attributes[n], k)]));
    const index = new THREE.BufferAttribute(merged.index, 1);
    list.forEach((f, i) => { f.mesh.geometry = rangeGeometry(attributes, index, merged.ranges[i], f.builder); });
    const geometry = new THREE.BufferGeometry();
    for (const [n, a] of Object.entries(attributes)) geometry.setAttribute(n, a);
    geometry.setIndex(index);
    geometry.boundingSphere = enclosingSphere(list.map(f => f.mesh.geometry.boundingSphere));
    const whole = new THREE.Mesh(geometry, list[0].mesh.material);
    whole.castShadow = list[0].mesh.castShadow; whole.receiveShadow = true; whole.visible = false;
    whole.name = `${list[0].builder.materialKey} far x${list.length}`;
    group.add(whole);
    farSupers.push({ whole, parts: list });
  }
  // Casters of one parent and shadow key share one set of vertex and index buffers: each mesh
  // keeps its material and draws its own index range (same triangles, same bounding spheres),
  // and one extra mesh over the whole range casts their shadows in a single draw (a shadow pass
  // renders all of them with the same shadow material, so the depth is the same). That mesh is
  // on SHADOW_LAYER, which only the shadow cameras see.
  const proxyMats = new Map();
  for (const [parent, byKey] of casters) {
    for (const list of byKey.values()) {
      if (list.length < 2) { list[0].mesh.geometry = list[0].builder.build(); continue; }
      const merged = mergeParts(list.map(c => c.builder.raw()), sizes);
      const attributes = Object.fromEntries(Object.entries(sizes).map(([n, k]) => [n, new THREE.BufferAttribute(merged.attributes[n], k)]));
      const index = new THREE.BufferAttribute(merged.index, 1);
      list.forEach(({ mesh, builder }, i) => { mesh.geometry = rangeGeometry(attributes, index, merged.ranges[i], builder); mesh.castShadow = false; });
      const shadowGeometry = new THREE.BufferGeometry();
      shadowGeometry.setAttribute('position', attributes.position); shadowGeometry.setIndex(index);
      shadowGeometry.boundingSphere = enclosingSphere(list.map(c => c.mesh.geometry.boundingSphere));
      const side = list[0].mesh.material.side;
      if (!proxyMats.has(side)) proxyMats.set(side, new THREE.MeshBasicNodeMaterial({ side }));
      const caster = new THREE.Mesh(shadowGeometry, proxyMats.get(side));
      caster.castShadow = true; caster.receiveShadow = false;
      caster.layers.set(SHADOW_LAYER);
      caster.name = `village shadow casters x${list.length}`;
      parent.add(caster);
    }
  }
  group.add(fences.group);
  if (poleBuild.wires.length) {
    // Screen-space wide lines: a steady 1.6 px dark wire at any distance (1 px lines vanish
    // against the bright overcast sky; real wires read as a canopy in every street photo).
    const g = new LineSegmentsGeometry().setPositions(poleBuild.wires);
    const wireMat = new THREE.Line2NodeMaterial({ color: '#25272a', linewidth: 1.6, worldUnits: false });
    // Fade with distance (per segment, MSAA alpha to coverage: stays in the opaque pass), so
    // distant spans do not sum into black bundles.
    wireMat.alphaToCoverage = true;
    wireMat.opacityNode = smoothstep(380, 70, attribute('instanceStart', 'vec3').sub(cameraPosition).length());
    const wires = new LineSegments2(g, wireMat);
    wires.name = 'power line wires';
    group.add(wires);
  }
  const poles = poleBuild.count;
  const smoke = createSmoke(chimneys);
  group.add(smoke.object);
  const mainHouses = main.plots.filter(p => p.house).length;
  group.name = `Village: ${plan.plots.length} generic + ${mainHouses} passport houses`;
  const stats = {
    houses: plan.plots.length, passportHouses: mainHouses, passportPlots: main.plots.length,
    laneHouses: laneBuild.houses, laneOutbuildings: laneBuild.outbuildings,
    rects: plan.rects.length + mainRects.length + lane.rects.length,
    pickets: fences.pickets, kitFencePieces: kitFences.pieces + laneBuild.fencePieces, fieldFences, stacks, cars, vergeItems: vergeItems + laneBuild.verge, poles, sidewalkPieces, chimneys: chimneys.length, triangles, drawCalls, ms: Math.round(performance.now() - t0),
  };
  console.info('Kalenovo village', stats);
  return {
    group,
    rects: [...plan.rects, ...mainRects, ...lane.rects],
    plots: [...plan.plots, ...main.plots, ...lane.plots],
    fenceColliders: [...fenceColliders(plan.plots), ...main.colliders, ...lane.colliders],
    family,
    gardenBirches: [...yards.birches, ...lane.trees],
    fieldTrees,
    stats,
    smoke,
    setLights(on) { lights.value = on ? 1 : 0; kit.lights.value = on ? 1 : 0; },
    // Call after the tile LODs are updated for the frame.
    update() {
      for (const { whole, parts } of farSupers) {
        const all = parts.every(f => f.lod.getCurrentLevel() === 1);
        whole.visible = all;
        for (const f of parts) f.mesh.visible = !all;
      }
    },
  };
}
