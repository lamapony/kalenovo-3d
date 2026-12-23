import * as THREE from 'three/webgpu';
import { fetchData, fetchDogModelBuffer, settleDogModelTask } from './prefetch.js';
import { loadProgress } from './loadProgress.js';
import { warmUp } from './warmUp.js';
import { createTerrain } from './terrain.js';
import { createPaths, vergeGround } from './paths.js';
import { createBuildings, mainStreetLayout, laneLayout, villagePlan } from './buildings.js';
import { vergeTops, lyingPieces, pieceMask } from './village/kit/vergeSnow.js';
import { drapeGeometry } from './village/kit/vergeSnowMesh.js';
import { groundShapes, maskBounds, plotShapes, rasterizeMask, walkwayStrips } from './village/kit/groundMask.js';
import { bakeSwardTile, SWARD_SHARE } from './swardTile.js';
import { createSwardGrass, swardPlaces } from './swardGrass.js';
import { createStreetTrodden } from './snow/street.js';
import { landCover, LAND_RES } from './village/kit/landCover.js';
import { createForest } from './forest.js';
import { readForestMap, coverTexture } from './forestMap.js';
import { createCanopyGrid } from './canopy.js';
import { createAtmosphere } from './atmosphere.js';
import { setSnowFill } from './village/snowFill.js';
import { setDecalShadow } from './snow/decal.js';
import { setGlassSky } from './village/glass.js';
import { createWalkControls } from './controls.js';
import { createPost } from './post.js';
import { createStats } from './debug.js';
import { createLife } from './life/index.js';
import { createParkedVehicles } from './village/parked.js';
import { lifeLook } from './life/dog/params.js';
import { releaseOnUnload } from './life/lifecycle.js';
import { createSoundEngine } from './audio/engine.js';
import { createGameSounds, moveSpeed } from './audio/sounds.js';
import { dogModelPreload, dogPlays, parseParams } from './params.js';
import { helpGate } from './help.js';
import { RELOAD_LABEL, announce, setIconButton, showStatus } from './ui.js';
import { birdView, refCamera, streetView } from './views.js';
import { loadTerrainTextures } from './terrainMaterial.js';
import { keyLightDirection, prepareEnvironment } from './atmosphere.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { setSeason } from './season.js';
import { alignStreet, alignWayEnd, sidewalkRuns } from './village/street.js';
import { MAIN_STREET_WIDTH } from './village/plan.js';
import { toLocal, randomGenerator } from './geo.js';
import passportDoc from '../data/main-street-houses.json';

const canvas = document.querySelector('#scene');
const status = document.querySelector('#status');
const enter = document.querySelector('#enter');
const lightsButton = document.querySelector('#lights');
const params = parseParams(window.location.search, {
  coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false, screenMin: Math.min(window.screen.width, window.screen.height),
});
const season = setSeason(params.season);
let renderer, life, disposeLife = () => life?.dispose();
// One AudioContext for the game (src/audio/engine.js): none at all with ?sound=0 or lifeFreeze
// (screenshots); its unlock listeners are armed only after the first frame.
// Ambience, steps and the bark on it (src/audio/sounds.js) load only once it runs.
const sound = params.sound !== 0 && params.lifeFreeze == null ? createSoundEngine() : null;
const sounds = createGameSounds(sound);
if (sound) window.addEventListener('pagehide', event => { if (!event.persisted) { sounds.dispose(); sound.dispose(); } });
if (params.nohud) document.body.classList.add('nohud');

// Static subtree: world matrices are computed once, then the per-render scene update skips it
// (an explicit forced update still reaches it).
function freezeMatrices(root) {
  root.updateMatrixWorld(true);
  root.traverse(o => { o.matrixAutoUpdate = false; });
  const update = root.updateMatrixWorld;
  root.updateMatrixWorld = function updateFrozen(force) { if (force || this.matrixWorldNeedsUpdate) update.call(this, force); };
}

// Label over the family house (passport tolstikhina-45, "Толстихина, 45"), built by the kit.
function createFamilyMarker(family) {
  const anchor = family ? new THREE.Vector3(...family.top) : null;
  return { anchor, label: family?.label ?? '' };
}

async function createRenderer() {
  if (!params.forceWebGL && !navigator.gpu) console.info('WebGPU not available, using the WebGL2 backend.');
  renderer = new THREE.WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance', forceWebGL: params.forceWebGL });
  await renderer.init();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, params.quality === 'high' ? 1.75 : 1.25));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; // set per look once the atmosphere exists
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
  return backend;
}

async function start() {
  const base = import.meta.env.BASE_URL;
  const [backend, meta, dem, nearHeights, farHeights, osm, gba, forestMap, textures, environment] = await Promise.all([
    createRenderer(),
    fetchData('meta.json'), fetchData('dem-info.json'),
    fetchData('heightmap-513.u16', 'binary'), fetchData('heightmap-far-7500m-257.f32', 'binary'),
    fetchData('osm.geojson'), fetchData('buildings-gba.geojson'),
    // The real forest map (ESA WorldCover 2021, Copernicus Sentinel-2), src/forestMap.js.
    fetchData('forest-map.bin', 'binary').then(readForestMap, error => { console.warn('forest-map.bin not loaded, no forest stands:', error?.message ?? error); return null; }),
    // Ground maps prefetched by entry.js; their bytes fill the bar's textures task (prefetch.js).
    loadTerrainTextures(),
    // CC0 HDRI (public/env/CREDITS.md, 512x256: lighting only), float data so the sun can be clamped out.
    new HDRLoader().setDataType(THREE.FloatType).loadAsync(`${base}env/stierberg_sunrise_512.hdr`, event => loadProgress.bytes('hdri', event.loaded, event.total))
      .then(texture => { loadProgress.done('hdri'); return prepareEnvironment(texture); }),
  ]);
  // улица Толстихина follows the road the street imagery was captured on (src/village/street.js).
  osm.features = alignStreet(osm.features, meta, passportDoc.centreline);
  // The road from the south meets it where the east/001 capture stood (asphalt mouth).
  osm.features = alignWayEnd(osm.features, meta, passportDoc.junctionMouth);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(params.fov ?? 64, 1, .2, 16000);
  const street = mainStreetLayout(osm.features, meta, gba.features);
  const lane = laneLayout(meta);
  const shapes = groundShapes(street.main.plots, street.lines, { pavingMesh: season.summer, vergePatches: season.summer });
  // Walkway behind the curb of the rounded corner at the junction (east/002 S).
  const corner = passportDoc.junctionMouth?.corner?.map(([lat, lon]) => toLocal(lon, lat, meta));
  if (season.summer && corner?.length > 1) shapes.push(...walkwayStrips(corner));
  const groundMask = rasterizeMask(shapes, maskBounds(shapes));
  // Fields, hay strips and tracks around the street (second mask, coarser).
  const plan = villagePlan(osm.features, gba.features, meta, street, 83, lane);
  const land = landCover(street.main.plots, street.lines, { plan, halfSize: meta.halfSizeM, extraShapes: lane.groundTracks });
  // Winter: the grazed sward under the first snow (src/swardTile.js) lies outside the plots; the
  // plots and the lee of their fences go into the land mask's track channel under the tracks.
  const sward = season.summer ? null : bakeSwardTile({ size: params.quality === 'low' ? 256 : 512 });
  // The mask spans every plot too, so none beyond the land cover gets the sward.
  const plotMask = sward ? plotShapes(street.main.plots, plan.plots) : [];
  const landBounds = maskBounds([...land.shapes, ...plotMask]);
  const landMask = rasterizeMask([...plotMask, ...land.shapes], landBounds, LAND_RES);
  const canopy = createCanopyGrid(meta); // filled by createForest before the first frame
  const terrain = createTerrain(meta, dem, nearHeights, farHeights, { textures, lightDirection: keyLightDirection(params.tod), groundMask, landMask, canopy, farCanopy: forestMap ? coverTexture(forestMap.far) : null, sward }); scene.add(terrain.mesh);
  const ground = terrain.getGroundHeight;
  const walkway = passportDoc.sidewalkEnds?.map(([lat, lon]) => toLocal(lon, lat, meta));
  const paths = createPaths(osm.features, meta, ground, { textures, walkway, groundMask, plots: street.main.plots }); scene.add(paths.group);
  // Winter: the snow remembers the village's daily ways (paths to the gates, tyre tracks turning
  // into them, animal trails): one merged mesh on the drawn ground (src/snow/).
  // Old prints keep off the verge slabs and boards; live prints in the trodden middle are flat.
  const trodden = season.summer ? null : createStreetTrodden(street, walkway, { drawn: terrain.drawnGroundHeight, verge: vergeGround(street.lines, ground), quality: params.quality,
    skip: pieceMask(lyingPieces(street.main.plots, vergeGround(street.lines, ground), randomGenerator)) });
  if (trodden) scene.add(trodden);
  const houses = createBuildings(osm.features, gba.features, meta, ground, { street, plan, land, lane, quality: params.quality }); scene.add(houses.group);
  // Slabs, kerb beams and boards in the verge: in winter under the same snow as the ground beside
  // them (merged into the near terrain mesh); their tops (snow or bare) join the walk surface.
  const verge = vergeTops(street.main.plots, vergeGround(street.lines, ground), randomGenerator, { winter: !season.summer, drawn: terrain.drawnGroundHeight });
  if (!season.summer && verge.length) terrain.addToNear(drapeGeometry(verge));
  const forest = createForest(osm.features, meta, ground, paths.exclusions, houses.rects, { plots: houses.plots, trees: houses.gardenBirches, bare: houses.gardenBare, fieldTrees: houses.fieldTrees, groundMask, canopy, forestMap, wideGround: terrain.wideGroundHeight, quality: params.quality });
  scene.add(forest);
  // Grazed tufts on the brown spots of the sward within 20 m of the camera (winter, src/swardGrass.js).
  const swardGrass = sward ? createSwardGrass({ tile: sward, quality: params.quality, height: terrain.drawnGroundHeight,
    ...swardPlaces({ tile: sward, shares: SWARD_SHARE, landMask, groundMask,
      roads: paths.exclusions.map(e => ({ ...e, radius: Math.max(.5, e.radius - 2.7) })),
      onTrodden: trodden?.userData.onTrodden ?? null,
      skip: pieceMask(lyingPieces(street.main.plots, vergeGround(street.lines, ground), randomGenerator), .25), rects: houses.rects }) }) : null;
  if (swardGrass) scene.add(swardGrass.mesh);
  const family = createFamilyMarker(houses.family);
  const atmosphere = createAtmosphere(scene, camera, { quality: params.quality, tod: params.tod, environment, ground, toneMapping: params.toneMapping });
  renderer.toneMapping = { agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, aces: THREE.ACESFilmicToneMapping }[atmosphere.toneMapping];
  setSnowFill({ elevation: atmosphere.sun.elevation, look: atmosphere.look, sunDirection: atmosphere.lightDirection, exposure: atmosphere.acesExposure });
  setDecalShadow(atmosphere.csm);
  setGlassSky({ skyGradient: atmosphere.skyGradient, look: atmosphere.look, elevation: atmosphere.sun.elevation, exposure: atmosphere.acesExposure, sunDirection: atmosphere.lightDirection });
  // The player dog stands on the drawn roads and the curbs (the same curb lines as
  // buildings.js), not on the bare terrain under them; so do the life vehicles (also with the walker).
  const surface = params.life === 1 && (params.player === 'dog' || params.lifeDensity > 0)
    ? paths.walkSurface({ curbs: sidewalkRuns(street.lines, walkway, { roadHalf: MAIN_STREET_WIDTH / 2, corner }).curbs, tops: verge }).height : null;
  // The player dog's glb: the download entry.js started (one fetch), converted in the life chunk;
  // ?dogModel=procedural keeps the procedural dog.
  // The hidden idle dog (?player=dog with a ?view= preset) loads it off the loading bar.
  const dogOnBar = dogModelPreload(params);
  const loadDogModel = params.dogModel === 'procedural' ? () => null
    : dog => Promise.all([fetchDogModelBuffer(dogOnBar ? {} : { progress: null }), import('./life/dog/glb.js')]).then(([buffer, glb]) => glb.glbToDogGeometry(buffer, dog));
  life = createLife({ scene, camera, meta, ground, surface, trodden: trodden?.userData.onTrodden ?? null, osm, houses, street, params, atmosphere, renderer, sound, loadDogModel });
  scene.add(life.group);
  if (life.prints) scene.add(life.prints);
  // The two parked vehicles of the passports: the old boxes until parked.glb has loaded.
  const parked = createParkedVehicles({
    placements: houses.plots.flatMap(p => p.cars ?? []), ground, quality: params.quality === 'low' ? 'low' : 'high',
    ...lifeLook(atmosphere.look, atmosphere.sun.elevation), winter: !season.summer,
  });
  scene.add(parked.group);
  // Disposes on a real unload only; a back/forward cached page keeps its live layer. The parked
  // vehicles go with it (and on device loss or a setup error).
  disposeLife = releaseOnUnload(life, window, [parked]);
  // ?lifeDebug=lanes: debug view of the lane graph createLife built, its own chunk loaded only with the switch.
  if (params.lifeDebug === 'lanes' && life.graph) {
    const { createLaneDebug } = await import('./life/graph/debug.js');
    scene.add(createLaneDebug({ graph: life.graph, ground }));
  }
  renderer.toneMappingExposure = atmosphere.exposure;
  // ?cam= wins over ?view=; both are inspection cameras for screenshots.
  const preset = params.view === 'street' ? streetView(osm.features, meta, { rects: houses.rects, fences: houses.fenceColliders })
    : params.view === 'bird' && terrain.farElevations ? birdView(terrain.farElevations, dem.far) : null;
  const inspect = params.camera?.lat !== undefined ? refCamera(osm.features, meta, params.camera) : params.camera;
  // The dog (default, or ?player=dog): third person, also at a ?cam= point; named ?view= presets
  // and ?player=walker keep the walker (params.js dogPlays, the same rule as the help and the chips).
  const controls = life.createControls && dogPlays(params)
    ? life.createControls(camera, canvas, { inspect, rects: houses.rects, fences: houses.fenceColliders })
    : createWalkControls(camera, canvas, meta, ground, houses.rects, { inspect: inspect ?? preset, fences: houses.fenceColliders, dynamicBlockers: (x, z) => life.blockers(x, z), onLand: e => sounds?.thump(e.fall) });
  const post = createPost(renderer, scene, camera, { quality: params.quality, tod: params.tod });
  const stats = createStats(renderer, { backend, quality: params.quality, effects: post.enabled, debug: params.debug && !params.nohud, tod: params.tod, scene, life });

  // three's renderer also updates LODs from each shadow camera, so cascades would
  // pick levels by their own distance (missing or extra shadow casters). Update
  // every LOD once per frame from the view camera instead.
  const lods = [];
  scene.traverse(o => { if (o.isLOD) { o.autoUpdate = false; lods.push(o); } });
  scene.updateMatrixWorld();
  // Terrain, roads, village and forest never move after the build (only LOD levels switch),
  // and three runs scene.updateMatrixWorld() on every render of the frame (beauty, AO
  // pre-pass, each shadow cascade): freeze their ~9000 matrices and skip those subtrees.
  // The scene root never moves either; with it auto-updating it would force every child.
  scene.matrixAutoUpdate = false;
  for (const root of [terrain.mesh, paths.group, houses.group, forest]) freezeMatrices(root);
  houses.smoke.tint.value.setRGB(...atmosphere.look.smoke);

  // Summer daylight: windows dark, no chimney smoke.
  let lightsOn = !season.summer;
  houses.setLights(lightsOn); lightsButton.setAttribute('aria-pressed', String(lightsOn));
  houses.smoke.object.visible = !season.summer;
  function toggleLights() {
    lightsOn = !lightsOn; houses.setLights(lightsOn);
    lightsButton.setAttribute('aria-pressed', String(lightsOn));
  }
  lightsButton.addEventListener('click', toggleLights);
  const helpOpen = helpGate();
  document.addEventListener('keydown', event => { if (event.code === 'KeyL' && !event.repeat && !helpOpen()) toggleLights(); });
  // M mutes or unmutes every sound (persisted); the dog's bark (B or the phone button) barks aloud.
  document.addEventListener('keydown', event => {
    if (event.code !== 'KeyM' || event.repeat || helpOpen() || !sound) return;
    announce(document.querySelector('#announce'), sound.toggleMute() ? 'Звук выключен' : 'Звук включён');
  });
  controls.player?.on('bark', () => sounds?.bark());
  // Space (or the phone's jump button): a soft thump in the snow on the landing.
  controls.player?.on('land', e => sounds?.thump(e.fall));
  // Village dogs barking back (life/index.js): the bark, lower and quieter with distance.
  life.on('villageBark', e => sounds?.villageBark(e.distance));
  // Steps follow the active player's ground speed: the dog's body, else the walker's camera.
  const mover = controls.player?.state ?? camera.position, moved = { x: 0, z: 0 };
  // ?debug=1 only: live objects for automated checks (place the dog, read the actors and cars).
  // setTimeScale(k): slow motion for frame captures (k = 1 normal).
  let timeScale = 1;
  if (params.debug) Object.defineProperty(window, '__kalenovoLife', { value: Object.freeze({ life, controls, camera, setTimeScale: k => { timeScale = Math.max(0, Math.min(1, +k || 0)); } }), configurable: false });
  document.querySelector('#reset').addEventListener('click', controls.reset);
  enter.addEventListener('click', () => controls.lock());
  const resize = () => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight; camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize); resize();
  // Chain three's own handler: it sets the device-lost flag that stops rendering.
  const defaultDeviceLost = renderer.onDeviceLost.bind(renderer);
  renderer.onDeviceLost = info => {
    defaultDeviceLost(info);
    renderer.setAnimationLoop(null);
    disposeLife();
    showStatus(status, { message: 'Графика приостановлена. Обновите страницу, чтобы вернуться к прогулке.', reload: true });
  };
  const label = document.querySelector('#marker'), projected = new THREE.Vector3();
  if (family.anchor) label.textContent = family.label;
  let previous = performance.now();
  function frame(now) {
    const dt = Math.min((now - previous) / 1000, .05) * timeScale; previous = now;
    moved.x = mover.x; moved.z = mover.z;
    controls.update(dt); atmosphere.update(dt);
    sounds?.update(moveSpeed(moved, mover, dt));
    camera.updateMatrixWorld();
    forest.update(camera);
    swardGrass?.update(camera);
    for (const lod of lods) lod.update(camera);
    houses.update();
    life.update(dt, camera, controls);
    parked.update(camera.position);
    post.render();
    stats.frame(now);
    const distance = family.anchor ? camera.position.distanceTo(family.anchor) : Infinity;
    if (family.anchor) projected.copy(family.anchor).project(camera);
    const show = distance < 65 && projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < .85 && Math.abs(projected.y) < .75;
    label.hidden = !show;
    if (show) label.style.transform = `translate(${(projected.x * .5 + .5) * canvas.clientWidth}px,${(-projected.y * .5 + .5) * canvas.clientHeight}px) translate(-50%,-100%)`;
  }
  // When the dog plays, the first frame shows the final player dog: its glb, or the procedural
  // dog if that failed (life.ready never rejects, at most 10 s); only then the bar's dog task is
  // complete. The hidden idle dog (?view= preset) is not waited for.
  await settleDogModelTask(loadProgress, { onBar: dogOnBar, ready: life.ready });
  // Compile every pipeline before the first visible frame to avoid a hitch.
  loadProgress.stage('compile');
  await renderer.compileAsync(scene, camera).catch(() => {});
  // Warm-up: one full frame (shadow cascades, AO pre-pass, post) while the bar still shows the
  // compile step. compileAsync does not cover every pipeline (WebGL2 linked them on the first
  // frame after the button was live: a 1.4-4.6 s freeze) nor the first texture uploads.
  await warmUp(frame);
  loadProgress.stage('done');
  previous = performance.now(); // the loop's first dt starts now, not at the warm-up frame
  renderer.setAnimationLoop(frame);
  sound?.start();
  // The Blender vehicles load after the first frame is on screen (the procedural ones drive till then).
  requestAnimationFrame(() => life?.loadVehicles?.());
  requestAnimationFrame(() => parked.load(`${import.meta.env.BASE_URL}models/parked.glb`).catch(error => console.info(`Kalenovo: parked vehicles stay boxes (${error.message})`)));
  status.hidden = true; enter.disabled = false;
  announce(document.querySelector('#announce'), 'Пейзаж готов. Начать прогулку');
  console.info(`Kalenovo: ${backend}, ${params.quality} quality (${post.enabled.join(', ')}), ${params.tod}; sun ${atmosphere.sun.elevation.toFixed(1)}° high, azimuth ${atmosphere.sun.azimuth.toFixed(0)}°; ${houses.rects.length} deduplicated houses, ${paths.exclusions.length} path segments.`);
}

start().catch(error => {
  console.error(error); disposeLife(); renderer?.dispose();
  showStatus(status, { message: 'Не удалось открыть пейзаж. Нужен браузер с WebGPU или WebGL2 и файлы public/data; обновите страницу.', detail: 'WebGPU · WebGL2' });
  enter.disabled = false; setIconButton(enter, 'reload', RELOAD_LABEL);
  enter.addEventListener('click', () => window.location.reload(), { once: true });
});
