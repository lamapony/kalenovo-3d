import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, clamp, float, floor, uniform, mix, mx_cell_noise_float, mx_fractal_noise_float,
  mx_noise_float, normalWorldGeometry, positionWorld, smoothstep, texture, vec2, vec3, vec4,
  step, fract, cameraProjectionMatrix, screenSize, positionGeometry, varying, max, min, mx_worley_noise_float, dot, cos,
} from 'three/tsl';
import { SURFACE, LEVELS } from './forestPlace.js';
import { season } from './season.js';
import { prefetchedTexture } from './textures.js';
import { TERRAIN_SETS, terrainMapFiles, terrainTexturePath } from './textureFiles.js';
import { PLOT_IN, PLOT_BAND } from './village/kit/groundMask.js';
import { hexTiling } from './hexTile.js';
import { SWARD_TILE_M, SLOPE_SCALE, DEPTH_GAIN, COVER_EDGE, SWARD_HEX, SWARD_SHARP, SWARD_SHARE, coverBias } from './swardTile.js';

// CC0 PBR maps from Poly Haven (public/textures/terrain/CREDITS.md). Real
// size of one texture tile in metres, from each asset's published dimensions.
// `mean` is the linear average albedo of each diffuse map (measured offline);
// far away the maps fade to it, so no tile pattern survives into the distance.
const SETS = {
  snow: { ...TERRAIN_SETS.snow, tile: 2, mean: [.379, .379, .389] },
  grass: { ...TERRAIN_SETS.grass, tile: 2, mean: [.426, .304, .202] },
  rock: { ...TERRAIN_SETS.rock, tile: 3, mean: [.19, .165, .12] },
  // Village ground: trodden dirt and gravel (both seasons), patchy summer grass.
  trail: { ...TERRAIN_SETS.trail, tile: 2, mean: [.298, .222, .147] },
  sgrass: { ...TERRAIN_SETS.sgrass, tile: 2, mean: [.077, .044, .004] },
  // Summer street: wet mud with tyre tracks and clods (tracks run along the texture's v axis),
  // with a height map for the wet lows. Used by the road ribbon in src/paths.js.
  mud: { ...TERRAIN_SETS.mud, tile: 2.25, mean: [.0808, .0296, .0117] },
};

// Files from textureFiles.js, prefetched by entry.js (textures.js prefetchedTexture).
// onProgress(loaded, total): texture count.
export async function loadTerrainTextures({ anisotropy = 8, onProgress } = {}) {
  const sets = Object.values(SETS).filter(set => !set.summerOnly || season.summer);
  const count = sets.reduce((n, set) => n + terrainMapFiles(set).length, 0);
  let loaded = 0;
  const load = async (file, srgb) => {
    const tex = await prefetchedTexture(terrainTexturePath(file), srgb, anisotropy).ready;
    onProgress?.(++loaded, count);
    return tex;
  };
  const entries = await Promise.all(Object.entries(SETS).filter(([, set]) => !set.summerOnly || season.summer).map(async ([key, set]) => {
    const [diff, nor, height] = terrainMapFiles(set);
    const [map, normal, disp] = await Promise.all([load(diff, true), load(nor, false), height ? load(height, false) : null]);
    return [key, { map, normal, disp, tile: set.tile, mean: set.mean }];
  }));
  return Object.fromEntries(entries);
}

// First-snow ground: thin snow on flats that settles into the hollows of the
// dry grass, exposed earth on steeper and sun-facing slopes, rock on the
// steepest faces. Every map is world-projected on XZ and sampled at two
// scales (the second rotated, ~3.7x larger); a low-frequency noise and the
// view distance choose between them, so the 2-3 m tiles never repeat
// visibly. Snow carries wind-drift relief and tiny glints (see below).
// `far: true` builds the cheap variant for the horizon ring (beyond 1.8 km):
// maps replaced by their mean albedo, no drift relief, no glints.
// One mipmapped repeat texture per baked tile (the near ground and the mounds share it).
function swardTexture(tile) {
  if (tile.texture) return tile.texture;
  const t = new THREE.DataTexture(tile.data, tile.size, tile.size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  tile.texture = t;
  return t;
}
// Snow share per place (SWARD_SHARE) and the cover bias that gives it on the tile.
function swardShares(tile) {
  const b = s => float(coverBias(tile, s));
  return { shareVerge: float(SWARD_SHARE.verge), shareMeadow: float(SWARD_SHARE.meadow), shareShade: float(SWARD_SHARE.shade),
    biasVerge: b(SWARD_SHARE.verge), biasMeadow: b(SWARD_SHARE.meadow), biasShade: b(SWARD_SHARE.shade) };
}

export function createTerrainMaterial(textures, { lightDirection = new THREE.Vector3(0, 1, 0), far = false, groundMask = null, landMask = null, canopy = null, farCanopy = null, mound = false, sward = null } = {}) {
  const glintLight = uniform(lightDirection.clone().normalize());
  const material = new THREE.MeshStandardNodeMaterial({ roughness: .95, metalness: 0 });
  const p = positionWorld.xz;
  const n = normalWorldGeometry;
  // 1 - n.y: 0 on flat ground, ~0.1 at 27 degrees, ~0.3 at 45 degrees.
  const slope = float(1).sub(n.y);
  const distance = positionWorld.sub(cameraPosition).length();
  const detailFade = smoothstep(300, 70, distance); // fine noise would shimmer far away

  const large = mx_fractal_noise_float(vec3(p.mul(.0021), 0), 3, 2, .5);
  const mid = mx_noise_float(vec3(p.mul(.027), 1.7));
  const breakup = mx_noise_float(vec3(p.mul(.09), 5.3));
  const fine = mx_noise_float(vec3(p.mul(.31), 3.1)).mul(detailFade);
  // Grazed sward under the first snow (src/swardTile.js): one baked tile, hex-tiled, for the colour
  // and the light of the near ground in winter. R sward height, G slow snow-depth field, B A slope.
  // It replaces two noise calls (the thin patches' edge break, the ripples' wander).
  const swardOn = !!sward && !far && !season.summer;
  let swH = float(0), swD = float(.5), swS = vec2(0);
  if (swardOn) {
    const st = swardTexture(sward);
    const s4 = hexTiling(p.div(SWARD_TILE_M), { cell: SWARD_HEX, sharpness: SWARD_SHARP, sineFree: true }).sample(st);
    swH = s4.r; swD = s4.g; swS = s4.ba.sub(.5).mul(SLOPE_SCALE); // encoded .5 + slope / SLOPE_SCALE
  }

  // Two-scale sampling; far away only the large, rotated scale remains.
  const rot = vec2(p.x.mul(.8253).sub(p.y.mul(.5646)), p.x.mul(.5646).add(p.y.mul(.8253)));
  const scaleMix = clamp(smoothstep(-.4, .4, breakup).mul(.55).add(smoothstep(20, 120, distance)), 0, 1);
  const flatten = smoothstep(40, 320, distance).mul(.92);
  const sample = (set, key) => {
    if (far) return key === 'map' ? vec4(vec3(...set.mean), 1) : vec4(.5, .5, 1, 1);
    const a = texture(set[key], p.div(set.tile));
    const b = texture(set[key], rot.div(set.tile * 3.7).add(.37));
    const flat = key === 'map' ? vec4(vec3(...set.mean), 1) : vec4(.5, .5, 1, 1);
    return mix(mix(a, b, scaleMix), flat, flatten);
  };
  const tex = textures;
  // The snow photo carries dark curled creases (old prints in it) that read as hairs on the
  // untouched snow: its darker values are lifted to at most 3 % under the set's mean (about 1 L),
  // its lighter grain kept; where it creases, its normal map is calmed too (creaseCalm below).
  const snowRaw = sample(tex.snow, 'map').rgb;
  const snowLum = max(dot(snowRaw, vec3(.2126, .7152, .0722)), 1e-4), snowMean = SETS.snow.mean[1];
  const snowAlbedo = snowRaw.mul(max(snowLum, snowMean * .97).div(snowLum));
  const creaseCalm = float(1).sub(smoothstep(snowMean * .86, snowMean * .97, snowLum));
  const grassAlbedo = sample(tex.grass, 'map').rgb;
  const rockAlbedo = sample(tex.rock, 'map').rgb;
  const decode = t => t.rgb.mul(2).sub(1);
  const snowN = decode(sample(tex.snow, 'normal'));
  const grassN = decode(sample(tex.grass, 'normal'));
  const rockN = decode(sample(tex.rock, 'normal'));

  // Snow holds less on steep slopes and on slopes facing the low southern sun (+z is south).
  const southFacing = n.z.max(0).mul(slope.mul(8).min(1));
  // Pit mounds (src/mounds.js) are steeper than any DEM slope: first snow still lies on their
  // tops and gentler flanks, only the steepest faces stay dark.
  const snowLine = float(.085).add(large.mul(.045)).add(mid.mul(.02)).sub(southFacing.mul(.035))
    .add(mound ? smoothstep(.1, .4, attribute('mound', 'float')).mul(.13) : 0);
  const onSlope = smoothstep(snowLine.sub(.035), snowLine.add(.03), slope);
  // First snow is thin: grass patches show through even on flat ground, and
  // the snow settles between the tufts first (grass brightness as height).
  const grassHeight = grassAlbedo.g.mul(2.2).sub(.55).mul(detailFade);
  const patch = mid.mul(.55).add(large.mul(.25)).add(fine.mul(.3)).add(.5);
  // Edges of the thin patches broken by a 0.3..3 m noise near by (grass showing through); from
  // above (balloon, bird view) the patches keep less contrast, no blurred brown stains.
  // With the sward tile its slow field (.3..2 m patches) breaks them, else (summer, far) the noise.
  // Inside the sward its cover replaces this term (snowCover = mix(.., swardCover, vergeK)), so the
  // plots, yards and stands keep the old noise.
  const edgeBreak = (far ? float(0) : mx_noise_float(vec3(p.mul(1.3), 4.7)).mul(.6)).add(fine.mul(.4)).mul(.14).mul(detailFade);
  const thin = smoothstep(.66, .95, patch.add(grassHeight.mul(.22)).add(edgeBreak));
  const thinShow = season.summer ? float(.55) : mix(float(.55), float(.3), smoothstep(150, 700, distance));
  let snowCover = clamp(float(1).sub(onSlope).mul(float(1).sub(thin.mul(thinShow))), 0, 1);
  // Mound faces: a patchy dusting rather than bare brown rock.
  if (mound) snowCover = snowCover.max(smoothstep(.1, .4, attribute('mound', 'float')).mul(smoothstep(.2, .7, patch)).mul(.6));

  // Albedos normalised to plausible values (texture means measured offline):
  // snow ~0.82, frozen dry grass darker and less orange than the summer photo.
  const grass = grassAlbedo.mul(vec3(.6, .76, .86)).mul(mid.mul(.14).add(1));
  const earth = mix(grass, grassAlbedo.mul(vec3(.36, .36, .4)), smoothstep(.12, .25, slope));
  const rock = rockAlbedo.mul(1.15);
  const rockMix = smoothstep(.24, .4, slope.add(large.mul(.06)));
  const ground = mix(earth, rock, rockMix);
  // Snow takes a faint blue in hollows and on the far, large-scale dips.
  const snow = snowAlbedo.mul(2.15).mul(large.mul(.07).add(1)).mul(mix(vec3(.93, .96, 1.0), vec3(1), smoothstep(-.3, .3, mid)));
  // Village ground mask (src/village/kit/groundMask.js): R trodden dirt, G gravel/paving,
  // B tilled soil, sampled with a little positional wobble so edges are never straight.
  let maskR = float(0), maskG = float(0), maskB = float(0), maskA = float(0);
  if (groundMask && !far) {
    const mt = new THREE.DataTexture(groundMask.data, groundMask.width, groundMask.height, THREE.RGBAFormat);
    // Mipmapped: distant terrain then reads a small, cache-friendly level of the 20 MB mask.
    mt.magFilter = THREE.LinearFilter; mt.minFilter = THREE.LinearMipmapLinearFilter; mt.generateMipmaps = true; mt.needsUpdate = true;
    const wob = vec2(breakup, mid).mul(1.2); // reuse the ground noises: no extra noise cost
    const muv = p.add(wob).sub(vec2(groundMask.x0, groundMask.z0)).div(vec2(groundMask.sizeX, groundMask.sizeZ));
    const inside = step(0, muv.x).mul(step(muv.x, 1)).mul(step(0, muv.y)).mul(step(muv.y, 1));
    const m = texture(mt, muv).mul(inside);
    const edge = fine.mul(.35).add(breakup.mul(.15));
    maskR = smoothstep(.25, .75, m.r.add(edge)); maskG = smoothstep(.3, .7, m.g.add(edge.mul(.5))); maskB = smoothstep(.4, .6, m.b); maskA = smoothstep(.45, .55, m.a);
  }
  // Land cover around the street (src/village/kit/landCover.js): R mown hay (value = swath
  // brightness), G potato field, B dirt track, A rough unmown grass and weedy boundaries.
  let hayK = float(0), hayV = float(0), potK = float(0), trackK = float(0), roughK = float(0), plotK = float(0), fenceK = float(0);
  if (landMask && !far) {
    const lt = new THREE.DataTexture(landMask.data, landMask.width, landMask.height, THREE.RGBAFormat);
    lt.magFilter = THREE.LinearFilter; lt.minFilter = THREE.LinearMipmapLinearFilter; lt.generateMipmaps = true; lt.needsUpdate = true;
    const luv = p.add(vec2(mid, breakup).mul(.8)).sub(vec2(landMask.x0, landMask.z0)).div(vec2(landMask.sizeX, landMask.sizeZ));
    const lin_ = step(0, luv.x).mul(step(luv.x, 1)).mul(step(0, luv.y)).mul(step(luv.y, 1));
    const l = texture(lt, luv).mul(lin_);
    const e = breakup.mul(.12).add(fine.mul(.1));
    hayK = smoothstep(.2, .45, l.r.add(e)); hayV = smoothstep(.62, .95, l.r);
    // B under the tracks: PLOT_IN inside the plots, up to PLOT_BAND round them (winter only).
    // Track values from .3 up (where the track shows) stay exactly as they were; [PLOT_IN, .3] maps to [0, .3].
    const trackB = sward ? mix(l.b.sub(PLOT_IN).max(0).mul(.3 / (.3 - PLOT_IN)), l.b, step(.3, l.b)) : l.b;
    potK = smoothstep(.3, .6, l.g.add(e)); trackK = smoothstep(.3, .65, trackB.add(e.mul(1.5))); roughK = smoothstep(.25, .7, l.a.add(e));
    if (sward) {
      plotK = smoothstep(PLOT_IN * .55, PLOT_IN * .9, l.b);
      fenceK = smoothstep(.004, PLOT_BAND * .9, l.b).mul(float(1).sub(plotK));
    }
  }
  // Canopy cover (canopy.js): R = trees (stands and village trees), G = leafless share, B = the
  // stands' canopy surface. Beyond the near trees the ground under a stand takes the dark crown
  // colour; under the stands themselves the ground is needle litter and thin snow in deep shade.
  let canopyK = float(0), litterK = float(0), surfaceK = float(0), leaflessK = float(0), forestShade = float(0);
  const stand = far ? farCanopy : canopy;
  if (stand) {
    const ct = new THREE.DataTexture(stand.data, stand.width, stand.height, THREE.RGBAFormat);
    ct.magFilter = THREE.LinearFilter; ct.minFilter = THREE.LinearFilter; ct.needsUpdate = true;
    const toUV = q => q.sub(vec2(stand.x0, stand.z0)).div(vec2(stand.sizeX, stand.sizeZ));
    const surfaceOf = c => (far ? c.r : c.b);
    // The canopy surface (vertex stage): from SURFACE on, where the stands are, the ground rises to
    // crown height with a ragged top (the trees are drawn up to LEVELS.impostor and dither out
    // above it), so far woods and the hills are a closed dark mass with a ragged skyline.
    const pg = positionGeometry;
    const cv = texture(ct, toUV(pg.xz)).level(0);
    const rise = smoothstep(SURFACE[0], SURFACE[1], cameraPosition.sub(pg).length());
    const rag = mx_noise_float(vec3(pg.xz.mul(.045), 2.2)).mul(.16).add(mx_noise_float(vec3(pg.xz.mul(.21), 6.1)).mul(.12)).add(1);
    const lift = surfaceOf(cv).mul(rise).mul(mix(float(15.5), float(12.5), cv.g)).mul(rag);
    material.positionNode = pg.add(vec3(0, lift, 0));
    // The wall at a stand's edge (one vertex up, its neighbour on the field) takes the crown
    // colour over most of its height, not a ramp of snow.
    surfaceK = smoothstep(.02, .3, varying(surfaceOf(cv).mul(rise)));
    const c = texture(ct, toUV(p.add(far ? vec2(0) : vec2(mid, breakup).mul(3))));
    leaflessK = c.g;
    if (!far) {
      // Seen from afar the ground between the trunks is in the crowns' shade: darker over a stand.
      canopyK = c.r.mul(smoothstep(60, 280, distance)).mul(large.mul(.15).add(.85)).mul(mix(float(1), float(1.3), c.b)).min(1);
      litterK = smoothstep(.3, .8, c.b);
    }
    // Shadows of the forest edge on the fields beyond the real trees' shadows: the sun stands
    // still, so a few reads of the map towards it say whether a stand of ~15 m stands between.
    const sunXZ = vec2(glintLight.x, glintLight.z), sunLen = sunXZ.length().max(1e-3);
    const reach = min(float(15).mul(sunLen).div(glintLight.y.max(.05)), 170);
    const toSun = sunXZ.div(sunLen).mul(reach);
    let occ = float(0);
    for (const f of [.15, .35, .6, .85]) occ = max(occ, surfaceOf(texture(ct, toUV(p.add(toSun.mul(f))))));
    forestShade = occ.mul(float(1).sub(surfaceOf(c))).mul(smoothstep(LEVELS.reduced[0], LEVELS.reduced[1] + 30, distance))
      .mul(smoothstep(.02, .1, glintLight.y));
  }
  // The verge and the meadow (outside plots, roads, paths, drives, slabs, tracks and stands): snow
  // lies in the hollows of the grazed sward, the hummocks and their tufts look through. Cover from
  // the snow depth over the sward's height with a 5..10 mm edge; the share is set per place by a
  // bias (coverBias): beside the street, on the meadow, in the lee of the fences. With distance the
  // edge widens and from 15..40 m on the cover is that share moved by the slow field only.
  let vergeK = float(0), bareSward = vec3(0), swardThin = float(0);
  if (swardOn) {
    vergeK = float(1).sub(plotK).mul(float(1).sub(maskR.max(maskG).max(maskB).max(maskA))).mul(float(1).sub(trackK))
      .mul(float(1).sub(litterK)).mul(float(1).sub(surfaceK));
    const u = swardShares(sward);
    const share = mix(mix(u.shareMeadow, u.shareVerge, roughK), u.shareShade, fenceK);
    const bias = mix(mix(u.biasMeadow, u.biasVerge, roughK), u.biasShade, fenceK).add(mid.mul(.05));
    // From 8 m on the blades melt into a soft mottling of the families (less snow depth there).
    const edgeW = mix(float(COVER_EDGE), float(.3), smoothstep(3, 12, distance));
    const nearCover = smoothstep(edgeW.negate(), edgeW, swD.mul(DEPTH_GAIN).add(bias).sub(swH));
    const farCover = clamp(share.add(swD.sub(.5).mul(1.8)).add(breakup.mul(.1)).add(mid.mul(.04)), .35, 1);
    const swardCover = mix(nearCover, farCover, smoothstep(8, 25, distance)).mul(float(1).sub(onSlope));
    snowCover = mix(snowCover, swardCover, vergeK);
    // Frosted pale straw (hue 46..95, low chroma): at most 14 L under the snow beside it in any light
    // (luminance about .6 of the snow's); a little darker where the blades are low (the depth between
    // them), no dark foot.
    bareSward = vec3(.6, .545, .45).mul(mix(float(.92), float(1.04), smoothstep(.3, .9, swH))).mul(breakup.mul(.06).add(1));
    // Thin snow at the edge of the hollows: a little greyer, the sward shows through it.
    swardThin = vergeK.mul(float(1).sub(smoothstep(0, .3, swD.mul(DEPTH_GAIN).add(bias).sub(swH)))).mul(float(1).sub(smoothstep(10, 30, distance)));
  }
  // Winter only needs the dirt colour where wheels wear through the snow: no texture there.
  const trailMap = far || !season.summer ? vec3(...SETS.trail.mean).mul(fine.mul(.25).add(1)) : mix(texture(tex.trail.map, p.div(tex.trail.tile)).rgb, vec3(...SETS.trail.mean), flatten);
  // Blurred (mip bias): soft trodden-mud relief instead of a pebble relief (Street View east/015).
  const trailN = far || !season.summer ? vec3(0, 0, 1) : decode(texture(tex.trail.normal, p.div(tex.trail.tile)).bias(2.5));
  // Summer yard mud: smooth sandy-brown trodden earth (east/015 dvor and aprons), the trail map
  // read blurred and only for its brightness, so its grey stones do not show as a gravel plate.
  const mudGrain = far || !season.summer ? float(1)
    : mix(texture(tex.trail.map, p.div(tex.trail.tile)).bias(3).rgb.dot(vec3(.2126, .7152, .0722)).div(.233), float(1), flatten);
  // ?season=summer: no snow. Patchy steppe grass (the sparse-grass photo texture white-balanced
  // to the green of the street imagery), dry yellow patches, darker weedy clumps, bare spots;
  // sandy trodden dirt in yards and along fences, gravel at the gates, tilled soil in the beds.
  const summer = season.summer;
  let summerGround = null, summerN = null;
  if (summer) {
    // Far ring: flat dry-green pasture (no texture contrast, the haze does the rest).
    // Mostly the photo's brightness on its mean colour: under the strong blue white balance its
    // pale straw blades turned blue-grey, a grey veil over every lawn seen from eye height.
    const sgRaw = far ? vec3(.13, .15, .06) : sample(tex.sgrass, 'map').rgb.mul(vec3(1.7, 3.5, 11));
    const sg = far ? sgRaw : mix(sgRaw, vec3(.131, .154, .044).mul(sgRaw.dot(vec3(.2126, .7152, .0722)).div(.141)), .75);
    const sgN = far ? vec3(0, 0, 1) : decode(sample(tex.sgrass, 'normal'));
    const tone = mid.mul(.8).add(breakup.mul(.45)).add(large.mul(.6)).add(slope.mul(3));
    const dryK = smoothstep(-.1, .6, tone), lushK = smoothstep(.05, -.55, tone);
    let field = sg.mul(mix(vec3(1), vec3(1.4, 1.2, .85), dryK.mul(.8))).mul(mix(vec3(1), vec3(.78, .98, .8), lushK));
    const weeds = smoothstep(.3, .7, breakup.mul(.6).add(fine.mul(.6)));
    field = field.mul(mix(float(1), float(.72), weeds.mul(.6)));
    // Pasture: large grazed (yellower, shorter) and ungrazed (greener) zones, and dark tussocks.
    const graze = smoothstep(-.15, .45, mx_noise_float(vec3(p.mul(.0045), 7.7)).add(large.mul(.3)));
    field = field.mul(mix(vec3(1), vec3(1.16, 1.06, .78), graze.mul(.55)));
    // Tussocks are round clumps, one per 1.7 m cell at most, with a jittered centre and radius
    // (a whole-cell darkening read as a grid of dark squares on the pasture).
    const tc = floor(p.div(1.7)), tl = p.div(1.7).sub(tc);
    const th = mx_cell_noise_float(vec3(tc, 2.3)); // one hash per cell: selection, centre, radius
    const tCentre = vec2(fract(th.mul(13.7)), fract(th.mul(31.3))).mul(.4).add(.3);
    const tR = fract(th.mul(57.1)).mul(.17).add(.11).add(fine.mul(.05));
    const tussock = smoothstep(.8, .93, th).mul(smoothstep(tR, tR.mul(.35), tl.sub(tCentre).length()))
      .mul(smoothstep(160, 40, distance));
    field = field.mul(float(1).sub(tussock.mul(.28)));
    // Land cover: rough grass (darker, lush, weedy), mown hay swaths (straw over stubble, light
    // and dark swaths), potato rows (dark-green haulm over soil ridges, rows along the strip).
    // Rough / verge grass: lush green with a fine blade-scale speckle near the camera (reads as a
    // continuous sward under the sparse 3D tufts), darker weedy clumps.
    const blades = mx_noise_float(vec3(p.mul(5.5), 6.1)).mul(smoothstep(40, 8, distance));
    // August verges in Street View (east/005, west/027, east/019) are a saturated olive
    // yellow-green with almost no blue (measured ~89,106,30 lit, 40,52,25 in the dark clumps),
    // broken into bright and dark clumps about a metre across, not an even grey-green lawn.
    const clump = smoothstep(-.35, .45, mx_noise_float(vec3(p.mul(.85), 2.9)).add(blades.mul(.25))).mul(smoothstep(90, 15, distance));
    // Only the brightness of the grass photo: its pale straw blades turned blue-grey under the
    // strong blue white balance and laid a grey veil over the verge.
    const sgL = sg.dot(vec3(.2126, .7152, .0722)).div(.141);
    const roughBase = mix(vec3(.1, .135, .012).mul(mix(float(1), sgL, .6)), vec3(.075, .108, .008).mul(blades.mul(.35).add(1)), .5);
    const rough = roughBase.mul(mix(vec3(.7, .78, .85), vec3(1.2, 1.18, .8), clump)).mul(mix(float(1), float(.8), weeds));
    field = mix(field, rough, roughK);
    const hay = mix(field.mul(vec3(1.25, 1.12, .8)), vec3(.3, .27, .14), mix(float(.12), float(.34), hayV)).mul(mix(float(.93), float(1.05), hayV)).mul(fine.mul(.1).add(1));
    field = mix(field, hay, hayK);
    const rowPhase = p.x.mul(.89).add(p.y.mul(.45)).div(.75);
    const ridge = smoothstep(-.3, .5, mx_noise_float(vec3(p.mul(.6), 4.4)).mul(.4).add(fract(rowPhase).sub(.5).abs().mul(-4).add(1)));
    const potato = mix(vec3(.08, .06, .042), vec3(.05, .1, .028).mul(mid.mul(.2).add(1)), mix(float(.62), ridge, smoothstep(220, 50, distance)));
    field = mix(field, potato, potK);
    // Pit mounds: grey-brown sandy spoil (the photo), not the warm trodden dirt of the yards.
    const dirt = mound ? mix(trailMap, vec3(.2, .19, .16), .5).mul(fine.mul(.2).add(.92))
      : vec3(.3, .18, .075).mul(mix(float(1), mudGrain, .4)).mul(fine.mul(.12).add(1)).mul(breakup.mul(.08).add(1));
    let bare = clamp(smoothstep(.72, .9, patch.add(breakup.mul(.12))).mul(.6).add(smoothstep(.12, .24, slope)), 0, 1);
    // Pit mounds (src/mounds.js, 2013 photo): bare sandy earth on the heaps with patches of
    // sparse dry grass, fading out towards the rim so the seam with the terrain does not show.
    if (mound) {
      const heap = smoothstep(.12, .45, attribute('mound', 'float'));
      // Dry, sparse grass over the heaps; bare grey spoil on the steep faces and in patches.
      field = mix(field, vec3(field.dot(vec3(.3, .6, .1))).mul(vec3(1.2, 1.08, .78)), heap.mul(.8));
      bare = bare.max(heap.mul(smoothstep(.25, .75, breakup.mul(.8).add(fine.mul(.4)).add(slope.mul(4)))).mul(.8));
    }
    const trod = clamp(maskR.mul(fine.mul(.25).add(.85)).max(bare).max(trackK.mul(.92)), 0, 1);
    // Drives: packed sandy gravel-dirt, half the trodden mud colour (east/019: a tan sandy drive, not grey scree).
    const gravel = mix(trailMap.mul(vec3(1.1, 1.05, .95)), dirt, .55).mul(fine.mul(.12).add(1));
    const soilC = vec3(.08, .058, .042).mul(fine.mul(.2).add(1));
    // Paving tiles (0.4 m, dark joints) on paved drives: reddish-brown pavers with scattered
    // sand-beige ones, as on the drive of Толстихина 45 (Street View east/015).
    const tile = vec2(fract(p.x.div(.4)), fract(p.y.div(.4)));
    const joint = smoothstep(.0, .04, tile.x).mul(smoothstep(1, .96, tile.x)).mul(smoothstep(0, .04, tile.y)).mul(smoothstep(1, .96, tile.y));
    const tileCell = floor(p.div(.4));
    const tileTone = mx_cell_noise_float(vec3(tileCell, 5.5)).mul(.18).add(.9);
    const beigeTile = step(.62, mx_cell_noise_float(vec3(tileCell, 9.1)));
    const tileCol = mix(vec3(.27, .17, .12), vec3(.46, .36, .21), beigeTile).mul(tileTone);
    const paving = mix(vec3(.09, .07, .055), tileCol, joint).mul(fine.mul(.1).add(1));
    summerGround = mix(mix(mix(mix(mix(field, dirt, trod), gravel, maskG), soilC, maskB), paving, maskA), rock, rockMix);
    summerGround = mix(summerGround, vec3(.035, .06, .028).mul(mid.mul(.2).add(1)), canopyK.mul(.93));
    summerGround = mix(summerGround, vec3(.028, .05, .022).mul(mid.mul(.2).add(1)), litterK.mul(.6));
    summerN = mix(mix(sgN, trailN, trod.max(maskG)), rockN, rockMix);
  }
  // Winter: trampled grey snow in yards and paths, wheel-worn dirt showing at the gates.
  const trampled = snow.mul(float(1).sub(swardThin.mul(.16))).mul(mix(vec3(1), vec3(.8, .79, .8), maskR.max(trackK.mul(.7)).mul(.85)));
  const worn = mix(trampled, trailMap.mul(.75), maskG.max(maskA).mul(smoothstep(-.3, .5, mid.add(fine)).mul(.55)));
  // Winter canopy: dark needles with snow caught in the crowns (Yandex November balloon shots).
  // Under a stand: needle litter, the first snow thin and patchy (litterK).
  const winterBase = swardOn ? mix(ground, bareSward, vergeK.mul(float(1).sub(rockMix))) : ground;
  const winterGround = mix(mix(winterBase, worn, snowCover.mul(float(1).sub(litterK.mul(.6)))), vec3(.06, .05, .04).mul(mid.mul(.2).add(1)), litterK.mul(.5));
  let colour = summer ? summerGround : mix(winterGround, mix(vec3(.05, .065, .05), vec3(.026, .033, .024), litterK).mul(mid.mul(.25).add(1)), canopyK.mul(.7));
  if (stand) {
    // Canopy surface: crowns about 5.5 m across, dark needles (pine) and brown twigs (birch,
    // larch) by the map, gaps between the crowns in shade, the crown's sun side lighter, a few
    // flecks of the first snow on pine tops (about 9 % of the forest looks snowy from orbit).
    const pixel = distance.mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
    const crownDetail = float(1).sub(smoothstep(.7, 1.6, pixel));
    const cell = p.div(5.5);
    const f1 = mx_worley_noise_float(cell);
    const sunStepXZ = vec2(glintLight.x, glintLight.z), sunStep = sunStepXZ.div(sunStepXZ.length().max(1e-3)).mul(.18);
    const lit = smoothstep(-.06, .12, mx_worley_noise_float(cell.add(sunStep)).sub(f1));
    const crown = mix(float(.55), float(1).sub(smoothstep(.4, .95, f1)).mul(lit.mul(.6).add(.55)).add(.12), crownDetail);
    const needles = summer ? vec3(.024, .045, .019) : vec3(.011, .017, .009);
    const twigs = summer ? vec3(.045, .07, .026) : vec3(.052, .04, .027);
    let canopyCol = mix(needles, twigs, leaflessK).mul(crown.mul(.9).add(.35)).mul(mid.mul(.15).add(1));
    if (!summer) canopyCol = mix(canopyCol, vec3(.75, .78, .82), smoothstep(.82, .9, fine.add(breakup.mul(.5)).add(f1.oneMinus().mul(.5))).mul(float(1).sub(leaflessK)).mul(.35));
    // Seen from further off, the ground between the stand's trunks is in the crowns' shade: it
    // takes the canopy colour before the surface rises (gaps between impostors read dark, as from
    // the air), never under the near trees.
    colour = mix(colour, canopyCol.mul(.8), litterK.mul(smoothstep(110, 260, distance)).mul(.85));
    colour = mix(colour, canopyCol, surfaceK);
    colour = colour.mul(mix(vec3(1), vec3(.42, .47, .6), forestShade.mul(.9)));
  }
  material.colorNode = colour;

  // Normals: tangent-space blend, then into world space for the XZ
  // projection (tangent +x = +u, bitangent +z = +v for OpenGL-style maps).
  const groundN = mix(grassN, rockN, rockMix);
  // Snow is not one even roughness: calm smooth stretches between rougher ones (about 10 m).
  const calmZone = season.summer ? float(1) : mix(float(1), mix(float(.45), float(1), smoothstep(-.3, .35, breakup)), snowCover);
  const strength = mix(float(.35), float(1), detailFade).mul(calmZone);
  // Snow: its creases calmed to flat, and in their place soft wind ripples (about 12 cm apart,
  // wandering, along the drifts), a slope of at most 2 %: no spot more than about 2 L darker.
  const windQ = p.x.mul(.38).add(p.y.mul(.92));
  // The sward's slow field wanders them on the verge; elsewhere (plots, yards, stands) the old noise.
  const oldWander = mx_noise_float(vec3(p.mul(.8), 2.3)).mul(6);
  const ripplePhase = windQ.mul(52).add(swardOn ? mix(oldWander, swD.sub(.5).mul(12), vergeK) : oldWander);
  const ripple = vec3(cos(ripplePhase).mul(.02 * .38), cos(ripplePhase).mul(.02 * .92), 0).mul(float(1).sub(smoothstep(4, 25, distance)));
  const snowTn = mix(snowN.mul(vec3(.8, .8, 1)), vec3(0, 0, 1), creaseCalm).add(ripple);
  // On the verge the normal is the surface that is there: the sward's hummocks where it is bare,
  // the snow draped over them (a third of their slope) where it covers.
  const swardN = vec3(swS.x.negate(), swS.y.negate(), 1);
  const tn = summer ? summerN : swardOn
    ? mix(mix(groundN, swardN, vergeK), snowTn.add(vec3(swardN.xy.mul(vergeK.mul(.35)), 0)), snowCover)
    : mix(groundN, snowTn, snowCover);

  // Wind-packed drifts: a low (~0.3 m) procedural relief, stretched along the
  // wind, that the grazing winter sun picks out. Normal only, from finite
  // differences of the height noise.
  const drift = q => mx_noise_float(vec3(q.x.mul(.028), q.y.mul(.065), 9.1));
  const h0 = drift(p), e = 1.2;
  const slopeX = drift(p.add(vec2(e, 0))).sub(h0).div(e), slopeZ = drift(p.add(vec2(0, e))).sub(h0).div(e);
  const driftAmp = summer ? float(0) : snowCover.mul(smoothstep(700, 120, distance)).mul(.24);
  const base = far ? n : n.sub(vec3(slopeX, 0, slopeZ).mul(driftAmp)).normalize();

  const t = vec3(1, 0, 0), b = vec3(0, 0, 1);
  const tilted = vec3(tn.x.mul(strength), tn.y.mul(strength), tn.z);
  const detailed = t.mul(tilted.x).add(b.mul(tilted.y)).add(base.mul(tilted.z)).normalize();
  // Snow is soft: light scattered inside it fills its small pits. Where the small normal detail
  // turns a facet away from the sun (darker than the larger form under it) it is calmed towards
  // that form, so pits are pale blue, not ink; detail turned to the sun stays, and the larger
  // forms (drifts, the terrain) keep the low sun's rake.
  const turnAway = base.dot(glintLight).sub(detailed.dot(glintLight)).max(0);
  const soften = season.summer || far ? float(0) : smoothstep(0, .18, turnAway).mul(snowCover).mul(.5);
  const world = mix(detailed, base, soften).normalize();

  // Glints: small soft round dots (under a centimetre, in 2.5 cm cells fixed in the world) whose
  // facet turns to the half vector between the key light and the eye, so they flash in sunlight
  // (shadows still apply, they never darken the diffuse). Brightness varies per glint and drifts
  // slowly with the view direction (no popping while the camera moves); more of them looking
  // towards the sun (forward scatter). They were whole cells that flipped with every 4 degrees of
  // view: hard white squares like confetti close up.
  const view = cameraPosition.sub(positionWorld).normalize();
  const half = glintLight.add(view).normalize();
  // 4 cm cells; a dot is at least about 1.5 pixels across at any distance (a sub-pixel dot
  // vanished: almost no glints from 1.5 to 10 m), up to most of its cell.
  const gp = positionWorld.mul(25), cellId = floor(gp), inCell = fract(gp).sub(.5);
  const pixel = distance.mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
  const pick = mx_cell_noise_float(cellId), level = mx_cell_noise_float(cellId.add(vec3(17.3, 5.1, 9.7)));
  const sunward = smoothstep(-.2, .8, vec3(view.x.negate(), view.y, view.z.negate()).dot(glintLight));
  const dense = mix(float(.99), float(.972), sunward);
  const dotR = mix(float(.12), float(.2), level).max(pixel.mul(25 * .75)).min(.45);
  const spot = smoothstep(dotR, dotR.mul(.25), vec2(inCell.x, inCell.z).length());
  const twinkle = view.dot(vec3(5.1, 3.7, 4.3)).add(level.mul(40)).sin().mul(.5).add(.5);
  // The facet turns fully to the half vector inside the dot (a partial turn missed the highlight);
  // brightness varies through its roughness.
  const glint = summer ? float(0) : smoothstep(dense, dense.add(.002), pick).mul(spot)
    .mul(snowCover).mul(smoothstep(35, 5, distance)).mul(smoothstep(.02, .12, glintLight.y));
  const glintRough = mix(float(.24), float(.09), level.mul(twinkle.mul(.6).add(.4)));
  const shaded = far ? world : mix(world, half, glint).normalize();
  material.normalNode = cameraViewMatrix.mul(vec4(shaded, 0)).xyz.normalize();

  material.roughnessNode = summer ? float(.95) : far ? mix(float(.96), float(.78), snowCover) : mix(mix(float(.96), float(.78), snowCover), glintRough, glint);
  return material;
}
