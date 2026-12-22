// Node materials (three/webgpu + TSL) for village content. Works on WebGPU and its WebGL2 fallback.
import * as THREE from 'three/webgpu';
import {
  texture, uv, vec2, vec3, float, mix, smoothstep, normalWorld, positionWorld, vertexColor, normalMap,
  uniform, color, mx_noise_float, fract, clamp, cos, min, max, step, floor, fwidth, abs, Fn,
} from 'three/tsl';
import { textureSet } from '../textures.js';
import { season } from '../season.js';
import { glassDay, lampGlow } from './glass.js';
import { EDGE_BAND, EDGE_SLIP, SLIP_SCALE, SHED, SHED_ALL, TILE_ROW } from './kit/roofSnow.js';
import { casingWear } from './kit/paintWear.js';

export const SNOW_COLOR = '#eef2f6';

// Mean linear albedo of each colour map (measured offline), used to normalise tints.
export const TEXTURE_MEAN = {
  logs: [.148, .124, .098], planks: [.062, .059, .051], painted: [.449, .382, .306],
  metal: [.402, .449, .426], slate: [.174, .148, .127], brick: [.246, .158, .098],
};

// Snow settling on up-facing surfaces (sills, rails, picket tips) via world normal + noise.
export function snowCap(baseColor, { threshold = .62, strength = 1 } = {}) {
  if (season.summer) return baseColor;
  const n = mx_noise_float(positionWorld.mul(2.7)).mul(.18);
  const k = smoothstep(threshold, threshold + .22, normalWorld.y.add(n)).mul(strength);
  return mix(baseColor, color(SNOW_COLOR), k);
}

// Textured PBR material with metre-based UVs scaled per set. tintNode multiplies albedo.
export function pbrMaterial({ set, scale = [1, 1], tintNode = null, uvNode = null, snow = false, snowThreshold = .62,
  roughness = 1, roughnessBias = 0, metalness = 0, normalScale = 1, useNormal = true, colorize = null, wear = false, name } = {}) {
  // Albedo is divided by the texture's mean colour, so tints are the intended albedo.
  const mean = TEXTURE_MEAN[set];
  const m = new THREE.MeshStandardNodeMaterial();
  const t = textureSet(set);
  const uvS = (uvNode ?? uv()).mul(vec2(1 / scale[0], 1 / scale[1]));
  let albedo = texture(t.color, uvS).rgb;
  if (mean) albedo = albedo.mul(vec3(1 / mean[0], 1 / mean[1], 1 / mean[2]));
  if (colorize) albedo = colorize(albedo, uvS);
  if (tintNode) albedo = albedo.mul(tintNode);
  // Worn oil paint on the window casings and shutters (marked in their uv), nothing elsewhere.
  let roughWear = null;
  if (wear) { const w = casingWear(albedo, tintNode ?? vec3(1)); albedo = w.xyz; roughWear = w.w; }
  if (snow) albedo = snowCap(albedo, { threshold: snowThreshold });
  m.colorNode = albedo;
  if (useNormal) m.normalNode = normalMap(texture(t.normal, uvS), vec2(normalScale, normalScale));
  const rough = texture(t.rough, uvS).r.mul(roughness);
  m.roughnessNode = clamp((roughWear ? rough.mul(roughWear) : rough).add(roughnessBias), .04, 1);
  m.metalnessNode = float(metalness);
  m.name = name || set;
  return m;
}

export function createVillageMaterials() {
  const lights = uniform(1);
  const tint = vertexColor();
  const mats = {
    logs: pbrMaterial({ set: 'logs', scale: [.9, 1.9], tintNode: tint, roughness: 1, normalScale: 1.3, name: 'logs' }),
    planks: pbrMaterial({ set: 'planks', scale: [2.2, 2.2], tintNode: tint, snow: true, normalScale: 1.2, name: 'planks' }),
    painted: pbrMaterial({ set: 'painted', scale: [1.3, 1.3], tintNode: tint, snow: true, snowThreshold: .7, wear: true, name: 'painted' }),
    // Horizontal lap siding: smooth painted siding with a crisp shadow groove every 12 cm.
    siding: pbrMaterial({
      set: 'painted', scale: [2.2, 2.2], tintNode: tint, normalScale: .35, name: 'siding',
      colorize: (c) => {
        const v = fract(uv().y.div(.12));
        const groove = smoothstep(0, .09, v).mul(smoothstep(1, .88, v)).mul(.28).add(.72);
        return mix(vec3(1), c, .35).mul(groove);
      },
    }),
    metal: pbrMaterial({ set: 'metal', scale: [1.1, 1.1], tintNode: tint, metalness: .45, roughness: .85, roughnessBias: .05, name: 'metal roof' }),
    slate: pbrMaterial({ set: 'slate', scale: [1.5, 1.5], tintNode: tint, roughness: 1, normalScale: 1.4, name: 'slate roof' }),
    // World-planar texture: the roof cover's uv counts the ribs of the sheet under it (roofSnowEdge).
    // Roof snow: one soft skin. The ground snow maps at full strength turned it into a blue and
    // white speckle like terrazzo under the low sun (the normal map's 2 cm bumps lit and shaded,
    // the colour map's grains): its normal at a quarter, its colour a third of the contrast.
    snow: pbrMaterial({ set: 'snow', scale: [2.4, 2.4], uvNode: positionWorld.xz, tintNode: vec3(1.02, 1.03, 1.06), roughness: .9, normalScale: .2, colorize: c => mix(vec3(1), c, .35), name: 'roof snow' }),
    brick: pbrMaterial({ set: 'brick', scale: [1.1, 1.1], tintNode: tint, snow: true, snowThreshold: .8, name: 'brick' }),
  };
  if (!season.summer) roofSnowEdge(mats.snow);
  // Plinth concrete: procedural, no texture needed.
  const concrete = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  const cn = mx_noise_float(positionWorld.mul(1.9)).mul(.08).add(mx_noise_float(positionWorld.mul(9)).mul(.04));
  concrete.colorNode = snowCap(tint.mul(vec3(.58, .57, .54).add(cn)), { threshold: .75 });
  concrete.name = 'concrete';
  mats.concrete = concrete;

  const darkMetal = new THREE.MeshStandardNodeMaterial({ roughness: .55, metalness: .6 });
  darkMetal.colorNode = snowCap(tint.mul(vec3(.18, .18, .19)), { threshold: .8 });
  darkMetal.name = 'dark metal';
  mats.darkMetal = darkMetal;

  // Window glass: warm interior glow with curtains when lights are on.
  // Vertex colour: r = this window's lamp brightness (0 = dark room), g = curtain tone, b = unused.
  // By day: the shared glass (village/glass.js), sky reflection over a room with curtains.
  const glass = new THREE.MeshStandardNodeMaterial({ roughness: .9, metalness: 0 });
  const day = glassDay();
  glass.colorNode = day.colorNode;
  const wuv = uv();
  const sideCurtain = smoothstep(.2, .32, wuv.x).mul(smoothstep(.8, .68, wuv.x));
  const tulle = mx_noise_float(vec2(wuv.x.mul(40), wuv.y.mul(3))).mul(.12).add(.88);
  const room = mix(float(.35), float(1), sideCurtain).mul(tulle).mul(smoothstep(-.1, .7, wuv.y).mul(.3).add(.7));
  const warm = mix(color('#ffb35c'), color('#ffd9a0'), tint.g);
  glass.emissiveNode = lampGlow(warm.mul(room).mul(tint.r).mul(lights).mul(2.4), day.room, tint.r, { litShare: .72, lo: .55, lights }).add(day.reflection);
  glass.name = 'window glass';
  mats.glass = glass;

  // Interior darkness behind open doorways / gaps.
  const dark = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  dark.colorNode = vec3(.03, .03, .03);
  mats.dark = dark;

  return { mats, lights };
}

// The first snow on roofs (kit/roofSnow.js writes the vertex colour): r = 0 on the slope's edge,
// 1 a band in; g = edge kind (ridge 0, rake .5, eave 1) + 2 x sheet (plain 0, metal tile 1,
// ribbed metal 2); b = slip x SLIP_SCALE. uv.x counts the ribs of the sheet below (1 per rib),
// uv.y is metres up the slope (kit houses). The cover stops short of the edge by an uneven,
// world-fixed width: 3..20 cm at eaves, less at rakes, a few cm at the ridge; slippery roofs show
// more roof; the ribs of ribbed sheets show as teeth and as thin, darker snow near the edge, metal
// tile has a calm edge. Steep smooth metal sheds its snow (shed, kit/roofSnow.js shedOf): from
// about 37 degrees the bare edge widens, past about 50 only thin remains stay: broken lines on
// the steps of the tile courses, short streaks beside the ribs, a low uneven strip at the foot
// (eaves, also above a dormer) and a narrower one along the rakes (beside a dormer). Lines and
// streaks keep at least a pixel and fade out where their period gets under a few pixels.
// Other snow (chimney caps, canopies) has vertex colour 1 and stays whole.
export function roofSnowEdge(m) {
  const vc = vertexColor();
  const sheet = floor(vc.g.mul(.5).add(.1)), kind = vc.g.sub(sheet.mul(2));
  const metal = step(.5, sheet), tile = metal.mul(step(sheet, 1.5)), ribbed = step(1.5, sheet);
  const slip = clamp(vc.b.div(SLIP_SCALE), 0, 1).mul(step(vc.b, .95));
  const shed = smoothstep(SHED[0], SHED[1], slip).mul(metal);
  const band = float(EDGE_BAND).add(slip.mul(EDGE_SLIP)), dist = vc.r.mul(band);
  const pw = positionWorld, u = uv().x, v = uv().y;
  const n1 = mx_noise_float(pw.mul(3.3)).mul(.6).add(mx_noise_float(pw.mul(11)).mul(.4)).mul(.5).add(.5);
  const n2 = mx_noise_float(pw.mul(.9).add(5.3)).mul(.5).add(.5);
  // Rib teeth and rib shading on ribbed sheets only: the tile's wave did not line up and showed
  // a row of grey dots along the eave.
  const rib = cos(u.mul(Math.PI * 2)).mul(.5).add(.5).mul(float(1).sub(tile));
  const width = min(n1.mul(.17).add(.03).mul(kind.mul(.65).add(.35))
    .add(slip.mul(smoothstep(.35, .75, n2).mul(.3).add(.06)))
    .add(rib.mul(.05).mul(smoothstep(.2, .6, kind))).add(shed.mul(.5)), band.mul(.85));
  // Plain steep slopes (slip over .8, none on the street today): the cover breaks into patches.
  const patches = smoothstep(.8, 1, slip).mul(float(1).sub(metal))
    .mul(float(1).sub(smoothstep(.36, .44, mx_noise_float(pw.mul(1.4).add(2.7)).mul(.5).add(.5))));
  // What stays on shed metal. px: metres of slope per pixel.
  const px = max(fwidth(v), .001);
  // Past SHED_ALL the cover narrows along the sheet (each tile course down to its step, each rib's
  // pan to the streak's side) and is gone at shed 1, so no pitch drops it at once (coverKeep).
  // Where a course or rib is under a few pixels the same share thins by the edge noise instead.
  const keep = float(1).sub(smoothstep(SHED_ALL, 1, shed));
  const nearK = mix(float(1).sub(smoothstep(.2, .4, max(fwidth(u), 1e-4))), smoothstep(3, 7, float(TILE_ROW).div(px)), tile);
  const keepNear = step(mix(fract(u.sub(.28)), fract(v.div(TILE_ROW)), tile), keep).mul(step(1e-3, keep));
  const keepFar = step(n1, keep.mul(1.2).sub(.1));
  const cover = smoothstep(width.sub(.008), width.add(.008), dist).sub(patches)
    .mul(step(.5, mix(keepFar, keepNear, nearK)));

  // Metal tile: broken lines on the step of each course, just above its shadow line, 1 to 3.5 cm
  // thick by a noise along the row (pieces about 1..3 m), so they differ in length and strength.
  const rowsPx = float(TILE_ROW).div(px), row = floor(v.div(TILE_ROW)), up = fract(v.div(TILE_ROW)).mul(TILE_ROW).sub(.045);
  // Seen at a grazing angle the pieces shrink to specks along the row: fade them out there too.
  const segU = u.mul(TILE_ROW * .5), segPx = float(1).div(max(fwidth(segU), 1e-4));
  const lineThr = float(1).sub(shed.mul(smoothstep(3, 7, rowsPx)).mul(smoothstep(10, 24, segPx)).mul(.58));
  const segN = mx_noise_float(vec2(segU, row.mul(3.7).add(.37))).mul(.5).add(.5);
  // Uneven leftovers, not even dashes: each piece a lens thinning out at both ends, a little
  // thicker in the lows of the wave, and up close broken into crumbs (about 14 cm) by a noise
  // along the row (faded in only while a crumb is many pixels long: no specks from afar).
  const lens = smoothstep(lineThr, lineThr.add(.35), segN);
  const crumbN = mx_noise_float(vec2(u.mul(2.7), row.mul(5.1).add(1.3))).mul(.5).add(.5);
  const crumbs = mix(float(1), smoothstep(.25, .7, crumbN).mul(1.5), smoothstep(30, 80, segPx));
  const lows = cos(u.mul(Math.PI * 2)).mul(.25).add(1);
  const lineW = lens.mul(crumbs).mul(lows).mul(.035);
  const line = step(0, up).mul(step(up, max(lineW, px.mul(1.1)))).mul(step(.006, lineW)).mul(tile);
  // Ribbed sheets: short streaks in the pan beside a rib, about a fifth of the ribs, 0.2..0.8 m.
  const ribPx = max(fwidth(u), 1e-4), ribI = floor(u), fu = fract(u).sub(.28);
  const strN = mx_noise_float(vec2(ribI.mul(1.37).add(.5), v.mul(1.8))).mul(.5).add(.5);
  const strPx = float(1).div(max(fwidth(v.mul(1.8)), 1e-4));
  const strThr = float(1).sub(shed.mul(float(1).sub(smoothstep(.2, .4, ribPx))).mul(smoothstep(10, 24, strPx)).mul(.4));
  const strW = smoothstep(strThr, strThr.add(.12), strN).mul(.22);
  const streak = step(0, fu).mul(step(fu, max(strW, ribPx.mul(1.1)))).mul(step(.02, strW)).mul(ribbed);
  // A low uneven strip at the foot (eaves) and a narrower one along the rakes.
  // Long gentle swells with a fine ragged top, broken now and then; no humps.
  const footN = mx_noise_float(pw.mul(.75).add(9.1)).mul(.75).add(mx_noise_float(pw.mul(7.3)).mul(.25)).mul(.5).add(.5);
  const eave = smoothstep(.75, .95, kind), rake = smoothstep(.3, .45, kind).mul(float(1).sub(eave));
  const footW = smoothstep(.22, .9, footN).mul(.11).add(.02).mul(step(.3, footN)).mul(eave)
    .add(smoothstep(.45, .8, footN).mul(.06).mul(rake))
    .mul(smoothstep(.2, .6, shed));
  const gap = n1.mul(.03).add(.025);
  const foot = step(gap, dist).mul(step(dist, gap.add(max(footW, px)))).mul(step(.01, footW));
  const remains = max(max(line, streak), foot).mul(metal);

  // Thin snow near the edge: greyer (over the ribs of ribbed sheets); a faint rib pattern under
  // the whole cover; the remains on shed metal a little greyer still.
  const thin = float(1).sub(smoothstep(width, width.add(.18), dist));
  // A few thin places along the battens under the sheet (every 40 cm up the slope, here and
  // there by a noise, faded out where the period is under 8 pixels).
  const bat = abs(fract(v.div(.4)).sub(.5)).mul(.4), batPx = float(.4).div(px);
  const batten = float(1).sub(smoothstep(.006, .022, bat)).mul(smoothstep(.55, .75, n2)).mul(smoothstep(8, 16, batPx));
  const col = m.colorNode.mul(float(1).sub(thin.mul(rib.mul(.1).add(.1))).sub(rib.mul(.025)).sub(batten.mul(.07)))
    .mul(float(1).sub(remains.mul(float(1).sub(step(.5, cover))).mul(.08)));
  // Cut by a discard in the colour node, not alphaTest: alpha-tested materials took 16 more draws
  // in the start view (their own shadow passes). The roof under the cover casts the same shadow.
  m.colorNode = Fn(() => { max(cover, remains).lessThan(.5).discard(); return col; })();
  return { cover, remains }; // for tests: the discard's inputs (the Fn body is not walkable)
}

// Tint helpers: sRGB hex -> linear [r,g,b] for vertex colours.
const _c = new THREE.Color();
export function lin(hex, mul = 1) { _c.set(hex); return [_c.r * mul, _c.g * mul, _c.b * mul]; }
export function jitter(rgb, random, amount = .08) { const k = 1 + (random() - .5) * 2 * amount; return rgb.map(v => v * k); }
