// The prints (snow/prints.js ring) as one instanced draw of flat quads on the walk surface, a
// multiplying decal (snow/decal.js). In the loose first snow beside the roads a foot breaks through
// and leaves a hole, no toes: a ragged outline (every hole its own, from the print's seed), steep
// walls, a short drag mark at heel and toe, a few crumbs thrown forward, a low rim broken and
// missing for half its length (PRINT_HOLE sizes). On packed snow (roads, paths) the flat prints of
// today, true to size, soft and faint (PRINT_FLAT). Old prints (seed + OLD_SEED) are half filled:
// softer and shallower.
// Light, from the hole's depth alone (no relief normals): the floor sees less sky (darker in any
// light, by depth over width); in the sun the hole's own wall shades the floor and the wall towards
// the sun (the sun's horizontal ray to the rim is tested against the depth there), that share
// losing the direct sun and turning blue; the far wall faces the sun and is at most a little lighter.
// The direct sun's part is masked by the sun's shadow map (the CSM node, decal.js sunShadow), so in
// a house's shade only the sky part darkens the hole.
// Distance: a hole is never drawn narrower than MIN_PIXELS; past that its quad grows and its
// contrast falls by the same factor; edges are at least a pixel soft (fwidth), so nothing shimmers.
// Fades out at 55..75 m.
import * as THREE from 'three/webgpu';
import {
  attribute, positionGeometry, vec2, vec3, float, sin, cos, abs, max, min, mix, smoothstep, step, fract, atan, sqrt,
  varying, uniform, positionWorld, cameraPosition, length, fwidth, dot, clamp,
} from 'three/tsl';
import { PRINT, PRINT_HOLE, PRINT_FLAT, PRINT_QUAD, TYRE_QUAD, PRINT_STRIDE, DEEP, MIN_PIXELS, OLD_SEED } from './prints.js';
import { decalMaterial, sunShadowed } from './decal.js';
import { fillSunDirection, fillStrength } from '../village/snowFill.js';

const fall = (a, b, x) => float(1).sub(smoothstep(a, b, x));
const sel = (kind, k) => step(abs(kind.sub(k)), float(.5));
const pick = (kind, table) => {
  const v = i => vec2(...table[i]);
  return mix(mix(mix(mix(v(0), v(1), sel(kind, 1)), v(2), sel(kind, 2)), v(3), sel(kind, 3)), v(4), sel(kind, 4));
};
// Share of the light on flat sunlit snow that is direct sun, per channel: the warm sun carries most
// of the red, the sky most of the blue (snow in the sun L 87, in a house's shade L 61 and blue,
// hue 262, on the screen: linear ratios shade / sun .34, .53, .78).
const SUN_SHARE = [.7, .58, .36];
// How much the floor of a hole as deep as it is wide loses of the sky (shade: holes 14 to 22 L darker; .42 gave 9 to 20).
const SKY_LOSS = .56;
// The far wall facing the sun: at most this much more light (about 5 L on the screen).
const WALL_LIFT = .2;

export function createPrintMesh(ring, { name = 'live prints', fade = [55, 75] } = {}) {
  const array = ring.array;
  const buffer = new THREE.InstancedInterleavedBuffer(array, PRINT_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, -.5, .5, 0, -.5, .5, 0, .5, -.5, 0, .5], 3));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  geometry.setAttribute('prA', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('prB', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  const A = attribute('prA', 'vec4'), B = attribute('prB', 'vec4');
  const kind = B.x, born = B.y, depth = B.z, seedRaw = B.w, yaw = A.w;
  // Metres one pixel covers per metre of distance (set before each draw from the camera).
  const pixelAngle = uniform(.0015);
  const deep = smoothstep(DEEP[0], DEEP[1], depth);
  const hole = mix(pick(kind, PRINT_FLAT), pick(kind, PRINT_HOLE), deep); // half sizes (across, along)
  const isTyre = sel(kind, PRINT.tyre);
  const quad = hole.mul(mix(vec2(...PRINT_QUAD), vec2(...TYRE_QUAD), isTyre));
  const centre = vec3(A.x, A.y, A.z);
  const pixel = centre.distance(cameraPosition).mul(pixelAngle);
  const grow = max(float(1), pixel.mul(MIN_PIXELS).div(hole.x.mul(2)));
  // forward (sin yaw, cos yaw), right (cos yaw, -sin yaw); quad x across, z along.
  const lu = positionGeometry.x.mul(quad.x).mul(grow), lw = positionGeometry.z.mul(quad.y).mul(grow);
  const fx = sin(yaw), fz = cos(yaw);
  const wx = fz.mul(lu).add(fx.mul(lw)), wz = fx.negate().mul(lu).add(fz.mul(lw));
  const material = decalMaterial(name);
  material.polygonOffsetFactor = -4; material.polygonOffsetUnits = -8;
  material.positionNode = vec3(A.x.add(wx), A.y.add(.012), A.z.add(wz));
  const q = varying(vec2(lu, lw)), vGrow = varying(grow), vHole = varying(hole), vPixel = varying(pixel);
  const vk = varying(kind), vd = varying(depth), vs = varying(seedRaw), vb = varying(born), vy = varying(yaw), vDeep = varying(deep);

  const old = step(OLD_SEED - .5, vs), seed = fract(vs);
  const tyre = sel(vk, PRINT.tyre);
  // Shape space: metres of the print at its true size (a grown print is drawn as its own shape).
  const qs = q.div(vGrow), u = qs.div(vHole);
  const th = atan(u.x, u.y);
  // Ragged outline, every hole its own; flat prints and tyres calmer.
  const rag = mix(float(.3), float(1), vDeep).mul(float(1).sub(tyre));
  const n = sin(th.mul(2).add(seed.mul(40))).mul(.07).add(sin(th.mul(3).add(seed.mul(91))).mul(.06))
    .add(sin(th.mul(5).add(seed.mul(57))).mul(.04)).add(sin(th.mul(9).add(seed.mul(23))).mul(.025)).mul(rag);
  // A tyre segment is a long groove with soft ends (the next one overlaps).
  const rEll = length(u).div(n.add(1));
  const rTyre = max(abs(u.x), abs(u.y).mul(.8));
  const r = mix(rEll, rTyre, tyre);
  // Edges at least about a pixel soft (in shape units), wider on old half-filled prints.
  const aa = max(fwidth(r).mul(1.2), mix(float(.14), float(.26), old).add(float(.12).mul(float(1).sub(vDeep))));
  const wallIn = mix(float(.4), float(.62), vDeep).sub(old.mul(.2));
  const holeP = fall(wallIn.sub(aa.mul(.5)), float(1).add(aa.mul(.5)), r);
  // A bowl, not a stamp: deepest a little behind the middle (the foot pressed down and forward),
  // rising towards the walls, the floor lumpy.
  const bowl = float(1).sub(length(u.sub(vec2(0, -.15))).pow(2).mul(.45));
  const lump = sin(u.x.mul(6.1).add(seed.mul(13))).mul(sin(u.y.mul(4.3).add(seed.mul(7)))).mul(.12).mul(vDeep).add(1).mul(mix(float(1), bowl, vDeep));
  // Drag marks: a narrower groove beyond the toe (forward, +along) and shorter beyond the heel.
  const dragLen = mix(float(1.18), float(1.5), step(0, u.y)).add(seed.mul(.2));
  const rd = length(vec2(u.x.div(mix(float(.36), float(.5), fract(seed.mul(7.3)))), u.y.div(dragLen)));
  const drag = fall(.55, 1, rd).mul(.35).mul(vDeep).mul(float(1).sub(tyre));
  const frac = max(holeP.mul(lump), drag);
  const depthM = frac.mul(vd); // metres below the snow beside

  // Sun in the print's frame (across = right, along = forward), towards the sun.
  const S = fillSunDirection, cy = cos(vy), sy = sin(vy);
  const sAcross = S.x.mul(cy).sub(S.z.mul(sy)), sAlong = S.x.mul(sy).add(S.z.mul(cy));
  const horiz = max(length(vec2(sAcross, sAlong)), 1e-3);
  const s2 = vec2(sAcross, sAlong).div(horiz), tanE = max(S.y.div(horiz), .05);
  // Distance (m) from this point to the rim towards the sun (the ellipse of the outline here).
  const e = vHole.mul(n.add(1)), uu = qs.div(e), vv = s2.div(e);
  const qa = dot(vv, vv), qb = dot(uu, vv), qc = dot(uu, uu).sub(1);
  const toRim = qb.negate().add(sqrt(max(qb.mul(qb).sub(qa.mul(qc)), 0))).div(max(qa, 1e-6));
  const selfShade = smoothstep(-.003, .003, depthM.sub(toRim.mul(tanE))).mul(step(.02, frac)).mul(vDeep);
  // The far wall (opposite the sun) faces it.
  const radial = u.add(vec2(1e-4, 0)).div(max(length(u.add(vec2(1e-4, 0))), 1e-6));
  const wall = holeP.mul(float(1).sub(holeP)).mul(4).mul(max(dot(radial, s2).negate(), 0)).mul(vDeep);
  // Broken rim of pushed-up snow just outside the hole: lit on the sun's side, a touch blue beyond.
  const rimOn = smoothstep(-.15, .15, sin(th.mul(2).add(seed.mul(30))).add(sin(th.mul(5).add(seed.mul(11))).mul(.5)));
  const rimB = smoothstep(1, 1.12, rEll).mul(fall(1.15, 1.45, rEll)).mul(rimOn).mul(vDeep).mul(float(1).sub(tyre)).mul(float(1).sub(old.mul(.6)));
  const rimFace = dot(radial, s2);
  // Crumbs thrown forward (deep holes, up close): three lumps of about 1 to 2 cm, each with its
  // own little shadow away from the sun.
  const detail = fall(.004, .012, vPixel).mul(vDeep).mul(float(1).sub(tyre)).mul(float(1).sub(old));
  let crumbLit = float(0), crumbShade = float(0);
  for (let i = 0; i < 3; i++) {
    const h1 = fract(seed.mul(17.3 + i * 5.1)), h2 = fract(seed.mul(29.7 + i * 3.3));
    const c = vec2(h1.sub(.5).mul(1.3).mul(vHole.x), float(1.25).add(h2.mul(.8)).mul(vHole.y));
    const rad = float(.006).add(h2.mul(.006));
    const dq = qs.sub(c);
    crumbLit = max(crumbLit, fall(.5, 1, length(dq).div(rad)));
    crumbShade = max(crumbShade, fall(.4, 1, length(dq.add(s2.mul(rad.mul(1.3)))).div(rad.mul(1.1))));
  }
  crumbShade = crumbShade.mul(float(1).sub(crumbLit)).mul(detail);
  crumbLit = crumbLit.mul(detail);

  // Light. Sky: the floor of a hole as deep as it is wide loses SKY_LOSS of the sky.
  const occ = float(1).sub(clamp(depthM.div(vHole.x.mul(1.3)), 0, 1).mul(SKY_LOSS));
  const day = min(fillStrength.mul(2), float(1));
  const sunW = vec3(...SUN_SHARE).mul(day.mul(sunShadowed()));
  const direct = float(1).sub(max(selfShade, crumbShade.mul(.8)))
    .mul(wall.mul(WALL_LIFT).add(1))
    .mul(rimB.mul(max(rimFace, 0)).mul(.06).add(1)).mul(crumbLit.mul(.05).add(1));
  const sky = occ.mul(float(1).sub(rimB.mul(max(rimFace.negate(), 0)).mul(.08)));
  // The share that lost the direct sun is lit by the sky alone: blue.
  const light = sunW.mul(direct).add(vec3(1).sub(sunW).mul(sky));
  // Packed prints and the trodden floor a touch greyer (sand, grime).
  const grey = mix(float(1), float(.94), frac.mul(float(1).sub(vDeep)));
  const factor = light.mul(grey);
  material.colorNode = factor;
  // Age: the oldest tenth of the ring fades out before it is overwritten.
  const oldest = uniform(0), span = uniform(1);
  const age = smoothstep(oldest, oldest.add(span.mul(.1).max(.2)), vb);
  const far = fall(fade[0], fade[1], positionWorld.xz.distance(cameraPosition.xz));
  // A grown print: its contrast falls instead of its width.
  material.opacityNode = age.mul(far).mul(smoothstep(.002, .008, vd)).div(vGrow);
  const mesh = new THREE.InstancedMesh(geometry, material, ring.capacity);
  mesh.name = name;
  mesh.count = ring.count; mesh.visible = ring.count > 0;
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = -1.1; // after the roads and the trodden strokes, before the contact shadows
  mesh.onBeforeRender = (renderer, scene, camera) => {
    const h = renderer.domElement?.height || 800, p = camera.projectionMatrix.elements[5];
    if (p > 0) pixelAngle.value = 2 / (p * h);
  };
  let seen = -1;
  return {
    mesh,
    // After the feeder ran this frame: upload only when the ring changed.
    sync() {
      if (ring.version === seen) return;
      seen = ring.version;
      mesh.count = ring.count; mesh.visible = ring.count > 0;
      // Nothing fades until the ring is full.
      const full = !ring.fixed && ring.count >= ring.capacity;
      oldest.value = full ? ring.oldest : -1e5; span.value = full ? Math.max(1e-3, ring.newest - ring.oldest) : 1;
      buffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); mesh.dispose(); },
  };
}
