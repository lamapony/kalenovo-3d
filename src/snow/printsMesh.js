// The live prints (snow/prints.js ring) as one instanced draw of flat quads on the walk surface, a
// multiplying decal (snow/decal.js). Each print's relief is drawn from its quad's own coordinates:
// a dog's paw (pad and four toes, about 6 cm), a boot (11 x 29 cm, heel and tread bars), a cow's
// cloven hoof (two halves, 10 cm), a horse's round hoof (12 cm, frog), a tyre segment (19 cm, coarse
// chevron tread, ends fading into the next). Deep prints have a rim of pushed-up snow. Normals from
// the relief, so the low sun lights the far wall and leaves the near one blue. The oldest prints of
// the ring fade before they are replaced; prints fade out past 10..22 m (under a pixel there).
import * as THREE from 'three/webgpu';
import {
  attribute, positionGeometry, vec2, vec3, float, sin, cos, abs, max, min, mix, smoothstep, step, fract,
  normalize, varying, uniform, positionWorld, cameraPosition, length, pow, fwidth,
} from 'three/tsl';
import { PRINT, PRINT_SIZE, PRINT_STRIDE } from './prints.js';
import { decalMaterial, relight } from './decal.js';

const fall = (a, b, x) => float(1).sub(smoothstep(a, b, x));
const sel = (kind, k) => step(abs(kind.sub(k)), float(.5));
const disc = (q, c, rx, rz, soft) => fall(1 - soft, 1, length(q.sub(vec2(...c)).div(vec2(rx, rz))));

// Relief (m, negative pressed in) of a print at local q = (across, along) m, forward = +along.
function relief(kind, depth, seed, q, detail) {
  const qa = vec2(abs(q.x), q.y);
  // Paw: pad and four toes.
  const pad = disc(q, [0, -.012], .021, .018, .35);
  const toes = max(disc(qa, [.011, .02], .0095, .011, .4), disc(qa, [.026, .006], .009, .01, .4));
  const paw = max(pad, toes);
  // Boot: a sole narrower at the waist, the heel a separate block, tread bars.
  const waist = mix(float(.048), float(.056), smoothstep(-.06, .04, q.y));
  const sole = fall(.85, 1, pow(pow(abs(q.x).div(waist), 2.5).add(pow(abs(q.y.sub(.035)).div(.105), 2.5)), .4));
  const heel = fall(.8, 1, pow(pow(abs(q.x).div(.045), 2.5).add(pow(abs(q.y.add(.1)).div(.042), 2.5)), .4));
  const bars = step(.45, fract(q.y.div(.016))).mul(.25).sub(.125).mul(detail).add(.875);
  const boot = max(sole.mul(bars), heel);
  // Cloven hoof: two halves, pointed at the front.
  const half = q => fall(.8, 1, length(vec2(q.x.div(mix(float(.02), float(.012), smoothstep(-.01, .05, q.y))), q.y.div(.048))));
  const cloven = max(half(qa.sub(vec2(.022, 0))), float(0));
  // Round hoof: the wall's U, flat inside, the frog a shallower wedge at the back.
  const r = length(q.div(vec2(.058, .062)));
  const frog = fall(.6, 1, abs(q.x).div(max(q.y.add(.06).mul(.35), .002))).mul(step(q.y, .01)).mul(.5);
  const hoof = fall(.85, 1, r).sub(frog).max(0);
  // Tyre segment: 19 cm wide, chevron blocks, ends fading over the overlap.
  const tread = step(.42, fract(q.y.add(abs(q.x).mul(.7)).mul(11))).mul(.35).sub(.175).mul(detail).add(.825);
  const tyre = fall(.085, .1, abs(q.x)).mul(tread).mul(fall(.2, .3, abs(q.y)));
  const press = paw.mul(sel(kind, PRINT.paw)).add(boot.mul(sel(kind, PRINT.boot))).add(cloven.mul(sel(kind, PRINT.cloven)))
    .add(hoof.mul(sel(kind, PRINT.hoof))).add(tyre.mul(sel(kind, PRINT.tyre)));
  // Rim of pushed-up snow round deep prints (none for tyres and on packed roads).
  const size = mix(mix(float(.045), float(.17), sel(kind, PRINT.boot)), float(.07), sel(kind, PRINT.cloven).add(sel(kind, PRINT.hoof)));
  const rimR = length(q.div(vec2(size.mul(.75), size)));
  const rim = smoothstep(.75, 1, rimR).mul(fall(1, 1.35, rimR)).mul(float(1).sub(sel(kind, PRINT.tyre))).mul(smoothstep(.02, .045, depth));
  const wob = sin(seed.mul(91.7).add(q.y.mul(30))).mul(.1).add(1);
  return { h: press.mul(depth).mul(wob).negate().add(rim.mul(depth).mul(.25)), c: max(press, rim.mul(.6)) };
}

export function createPrintMesh(ring) {
  const array = ring.array;
  const buffer = new THREE.InstancedInterleavedBuffer(array, PRINT_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, -.5, .5, 0, -.5, .5, 0, .5, -.5, 0, .5], 3));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  geometry.setAttribute('prA', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('prB', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  const A = attribute('prA', 'vec4'), B = attribute('prB', 'vec4');
  const kind = B.x, born = B.y, depth = B.z, seed = B.w, yaw = A.w;
  // Size per kind (along, across).
  const sizeOf = i => vec2(...PRINT_SIZE[i]);
  const size = mix(mix(mix(mix(sizeOf(0), sizeOf(1), sel(kind, 1)), sizeOf(2), sel(kind, 2)), sizeOf(3), sel(kind, 3)), sizeOf(4), sel(kind, 4));
  // forward (sin yaw, cos yaw), right (cos yaw, -sin yaw); quad x across, z along.
  const lu = positionGeometry.x.mul(size.y), lw = positionGeometry.z.mul(size.x);
  const fx = sin(yaw), fz = cos(yaw);
  const wx = fz.mul(lu).add(fx.mul(lw)), wz = fx.negate().mul(lu).add(fz.mul(lw));
  const material = decalMaterial('live prints');
  material.polygonOffsetFactor = -4; material.polygonOffsetUnits = -8;
  material.positionNode = vec3(A.x.add(wx), A.y.add(.012), A.z.add(wz));
  const q = varying(vec2(lu, lw));
  const vk = varying(kind), vd = varying(depth), vs = varying(seed), vb = varying(born), vy = varying(yaw);
  const e = .004;
  // Tread and sole bars (1..2 cm) only up close: they would alias into moire further off.
  // Both also fade with the pixel footprint (along and across), so no print turns into dots.
  const fp = max(fwidth(q.x), fwidth(q.y));
  const detail = fall(5, 10, positionWorld.distance(cameraPosition)).mul(fall(.004, .01, fp));
  const r0 = relief(vk, vd, vs, q, detail), ru = relief(vk, vd, vs, q.add(vec2(e, 0)), detail), rw = relief(vk, vd, vs, q.add(vec2(0, e)), detail);
  const near = min(fall(6, 18, positionWorld.distance(cameraPosition)), fall(.008, .02, fp));
  const du = ru.h.sub(r0.h).div(e).mul(near), dw = rw.h.sub(r0.h).div(e).mul(near);
  // Local slopes to world: across = right, along = forward.
  const sf = sin(vy), cf = cos(vy);
  const nWorld = normalize(vec3(du.mul(cf).add(dw.mul(sf)).negate(), 1, du.mul(sf.negate()).add(dw.mul(cf)).negate()));
  const grey = mix(vec3(1), vec3(.88, .88, .9), r0.c.mul(min(vd.mul(25), 1)));
  material.colorNode = relight(nWorld, grey);
  // Age: the oldest tenth of the ring fades out before it is overwritten.
  const oldest = uniform(0), span = uniform(1);
  const age = smoothstep(oldest, oldest.add(span.mul(.1).max(.2)), vb);
  const far = fall(10, 22, positionWorld.xz.distance(cameraPosition.xz));
  material.opacityNode = r0.c.mul(age).mul(far).mul(smoothstep(.002, .01, vd));
  const mesh = new THREE.InstancedMesh(geometry, material, ring.capacity);
  mesh.name = 'live prints';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = -1.1; // after the roads and the trodden strokes, before the contact shadows
  let seen = -1;
  return {
    mesh,
    // After the feeder ran this frame: upload only when the ring changed.
    sync() {
      if (ring.version === seen) return;
      seen = ring.version;
      mesh.count = ring.count; mesh.visible = ring.count > 0;
      // Nothing fades until the ring is full.
      const full = ring.count >= ring.capacity;
      oldest.value = full ? ring.oldest : -1e5; span.value = full ? Math.max(1e-3, ring.newest - ring.oldest) : 1;
      buffer.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); mesh.dispose(); },
  };
}
