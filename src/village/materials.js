// Node materials (three/webgpu + TSL) for village content. Works on WebGPU and its WebGL2 fallback.
import * as THREE from 'three/webgpu';
import {
  texture, uv, vec2, vec3, float, mix, smoothstep, normalWorld, positionWorld, vertexColor, normalMap,
  uniform, color, mx_noise_float, fract, clamp, cos, min, step, Fn,
} from 'three/tsl';
import { textureSet } from '../textures.js';
import { season } from '../season.js';
import { glassDay, lampGlow } from './glass.js';
import { EDGE_BAND, EDGE_SLIP, SLIP_SCALE } from './kit/roofSnow.js';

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
  roughness = 1, roughnessBias = 0, metalness = 0, normalScale = 1, useNormal = true, colorize = null, name } = {}) {
  // Albedo is divided by the texture's mean colour, so tints are the intended albedo.
  const mean = TEXTURE_MEAN[set];
  const m = new THREE.MeshStandardNodeMaterial();
  const t = textureSet(set);
  const uvS = (uvNode ?? uv()).mul(vec2(1 / scale[0], 1 / scale[1]));
  let albedo = texture(t.color, uvS).rgb;
  if (mean) albedo = albedo.mul(vec3(1 / mean[0], 1 / mean[1], 1 / mean[2]));
  if (colorize) albedo = colorize(albedo, uvS);
  if (tintNode) albedo = albedo.mul(tintNode);
  if (snow) albedo = snowCap(albedo, { threshold: snowThreshold });
  m.colorNode = albedo;
  if (useNormal) m.normalNode = normalMap(texture(t.normal, uvS), vec2(normalScale, normalScale));
  m.roughnessNode = clamp(texture(t.rough, uvS).r.mul(roughness).add(roughnessBias), .04, 1);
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
    painted: pbrMaterial({ set: 'painted', scale: [1.3, 1.3], tintNode: tint, snow: true, snowThreshold: .7, name: 'painted' }),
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
    snow: pbrMaterial({ set: 'snow', scale: [2.4, 2.4], uvNode: positionWorld.xz, tintNode: vec3(1.02, 1.03, 1.06), roughness: .9, normalScale: .8, name: 'roof snow' }),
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
// 1 a band in; g = edge kind (ridge 0, rake .5, eave 1); b = slip x SLIP_SCALE. uv.x counts the ribs of the
// sheet below (1 per rib). The cover stops short of the edge by an uneven, world-fixed width:
// 3..20 cm at eaves, less at rakes, a few cm at the ridge; slippery roofs show more roof and
// patches where the snow slid; the ribs show as teeth and as thin, darker snow near the edge.
// Other snow (chimney caps, canopies) has vertex colour 1 and stays whole.
function roofSnowEdge(m) {
  const vc = vertexColor(), kind = vc.g, slip = clamp(vc.b.div(SLIP_SCALE), 0, 1).mul(step(vc.b, .95));
  const band = float(EDGE_BAND).add(slip.mul(EDGE_SLIP)), dist = vc.r.mul(band);
  const pw = positionWorld;
  const n1 = mx_noise_float(pw.mul(3.3)).mul(.6).add(mx_noise_float(pw.mul(11)).mul(.4)).mul(.5).add(.5);
  const n2 = mx_noise_float(pw.mul(.9).add(5.3)).mul(.5).add(.5);
  const rib = cos(uv().x.mul(Math.PI * 2)).mul(.5).add(.5);
  const width = min(n1.mul(.17).add(.03).mul(kind.mul(.65).add(.35))
    .add(slip.mul(smoothstep(.35, .75, n2).mul(.3).add(.06)))
    .add(rib.mul(.05).mul(smoothstep(.2, .6, kind))), band.mul(.85));
  // Steep or smooth metal slopes (slip over .8): the cover breaks into patches that stuck.
  const patches = smoothstep(.8, 1, slip).mul(float(1).sub(smoothstep(.36, .44, mx_noise_float(pw.mul(1.4).add(2.7)).mul(.5).add(.5))));
  const cover = smoothstep(width.sub(.008), width.add(.008), dist).sub(patches);
  // Thin snow near the edge: greyer over the ribs; a faint rib pattern under the whole cover.
  const thin = float(1).sub(smoothstep(width, width.add(.18), dist));
  const col = m.colorNode.mul(float(1).sub(thin.mul(rib.mul(.1).add(.1))).sub(rib.mul(.025)));
  // Cut by a discard in the colour node, not alphaTest: alpha-tested materials took 16 more draws
  // in the start view (their own shadow passes). The roof under the cover casts the same shadow.
  m.colorNode = Fn(() => { cover.lessThan(.5).discard(); return col; })();
}

// Tint helpers: sRGB hex -> linear [r,g,b] for vertex colours.
const _c = new THREE.Color();
export function lin(hex, mul = 1) { _c.set(hex); return [_c.r * mul, _c.g * mul, _c.b * mul]; }
export function jitter(rgb, random, amount = .08) { const k = 1 + (random() - .5) * 2 * amount; return rgb.map(v => v * k); }
