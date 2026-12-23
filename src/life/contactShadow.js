// Soft contact shadows under every life actor (people, cows, horses, village dogs, cars, the player
// dog): one InstancedMesh of ground-aligned quads, one draw. Each quad lies on the walk surface,
// tilted to its slope, dark blue-grey, darkest under the body and fading to nothing at its rim
// (rounded rectangle for cars, ellipse for the rest), faded out by about 80 m and while the
// dog is in the air. It does not replace the sun shadows: it adds the occlusion right under the
// feet and wheels that the shadow maps cannot resolve, so in the shade of a house the actors no
// longer look pasted on. Cars (shape 4) get their own profile, carContactAlpha: a deep plateau over
// the footprint and darker spots where the four tyres touch. The quad corner is its own attribute
// (csCorner): positionGeometry read after positionNode gave world metres, so every shadow came out
// at r > 1, fully transparent. Pure parts (sizes, packing, the car profile) are tested; no
// per-frame allocations.
import * as THREE from 'three/webgpu';
import { attribute, float, max, min, mix, pow, abs, smoothstep, sqrt, step, varying, vec2, vec3, cos, sin } from 'three/tsl';

// Half sizes (m) along the heading and across it, peak opacity and shape exponent (2 ellipse,
// 4 rounded rectangle) per kind.
export const CONTACT = Object.freeze({
  person: Object.freeze({ along: .42, across: .38, alpha: .7, shape: 2 }),
  cow: Object.freeze({ along: 1.35, across: .62, alpha: .7, shape: 2 }),
  horse: Object.freeze({ along: 1.45, across: .58, alpha: .7, shape: 2 }),
  dog: Object.freeze({ along: .55, across: .3, alpha: .7, shape: 2 }),
  player: Object.freeze({ along: .58, across: .34, alpha: .9, shape: 2 }),
  car: Object.freeze({ along: 1.04, across: 1.1, alpha: 1, shape: 4 }), // scaled by the type footprint; carContactAlpha
});
// Fade with distance from the camera (m) and with the dog's height above the ground (m).
export const CONTACT_FADE = Object.freeze({ near: 55, far: 80, lift: .8 });
// Instance layout: (x, y, z, heading), (along, across, slope x, slope z), (alpha, shape, wheel z, wheel x).
export const CONTACT_STRIDE = 12;
const LIFT = .02, SLOPE = .4, PROBE = .3;

const smooth = t => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
const smoothstepJs = (a, b, x) => smooth((x - a) / (b - a));

// Car profile (shape 4), opacity before the distance fade: a plateau of CAR_SHADOW.body over the
// footprint, fading out over the outer part of the quad, plus CAR_SHADOW.tyre more within about half
// a metre of each tyre's contact. u, v: the quad corner coordinates (-1..1 across and along);
// along/across: half sizes (m); wheelZ/wheelX: half wheelbase and half track (m). Pure (the shader
// below is the same formula).
// Deeper since the AgX winter afternoon (src/tone.js): its curve lifts dark ground about to the
// square root of the linear ratio (body .62, linear .38 of the road, drew at .63), so the plateau
// leaves about .26 of the road in linear (drawn about .55) and the tyre spots about .07 (drawn
// under .4).
export const CAR_SHADOW = Object.freeze({ body: .74, tyre: .35, max: .95, edge: [.55, 1], spot: [.12, .55] });
export function carContactAlpha(u, v, { along, across, wheelZ, wheelX }) {
  const r = Math.sqrt(Math.sqrt(u ** 4 + v ** 4));
  const base = 1 - smoothstepJs(CAR_SHADOW.edge[0], CAR_SHADOW.edge[1], r);
  const d = Math.hypot(Math.abs(u) * across - wheelX, Math.abs(v) * along - wheelZ);
  const spot = 1 - smoothstepJs(CAR_SHADOW.spot[0], CAR_SHADOW.spot[1], d);
  return Math.min(CAR_SHADOW.max, base * CAR_SHADOW.body + spot * CAR_SHADOW.tyre * base);
}

// Packs one shadow at index i into array; height(x, z): the walk surface; eye {x, z} the camera.
// kind: a CONTACT entry; scale multiplies its size; lift: height above the surface (dog jump).
// Returns false (nothing written) when it fades out.
// wheelZ/wheelX: half wheelbase and half track of a car (m, carContactAlpha).
export function writeContact(array, i, x, z, heading, kind, height, eye, { scale = 1, sx = 1, sz = 1, lift = 0, wheelZ = 0, wheelX = 0 } = {}) {
  const d = Math.hypot(x - eye.x, z - eye.z);
  const alpha = kind.alpha * (1 - smooth((d - CONTACT_FADE.near) / (CONTACT_FADE.far - CONTACT_FADE.near))) * (1 - smooth(lift / CONTACT_FADE.lift));
  if (alpha < .01) return false;
  const y = height(x, z);
  const gx = Math.max(-SLOPE, Math.min(SLOPE, (height(x + PROBE, z) - height(x - PROBE, z)) / (2 * PROBE)));
  const gz = Math.max(-SLOPE, Math.min(SLOPE, (height(x, z + PROBE) - height(x, z - PROBE)) / (2 * PROBE)));
  const grow = 1 + lift * .5, o = i * CONTACT_STRIDE;
  array[o] = x; array[o + 1] = y; array[o + 2] = z; array[o + 3] = heading;
  array[o + 4] = kind.along * scale * sz * grow; array[o + 5] = kind.across * scale * sx * grow; array[o + 6] = gx; array[o + 7] = gz;
  array[o + 8] = alpha; array[o + 9] = kind.shape; array[o + 10] = wheelZ; array[o + 11] = wheelX;
  return true;
}

// Polygon offset (factor, units) pulling the quads over ribbons and curbs. Horses take a smaller one:
// at grazing view the large one put the blue-black quad in front of the lowest ~10 cm of the hooves.
export const CONTACT_OFFSET = Object.freeze({ all: Object.freeze([-4, -8]), horse: Object.freeze([-1, -2]) });
function contactGeometry(capacity) {
  const array = new Float32Array(capacity * CONTACT_STRIDE);
  const buffer = new THREE.InstancedInterleavedBuffer(array, CONTACT_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  geometry.setAttribute('csCorner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
  geometry.setAttribute('csA', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('csB', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('csC', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
  return { array, buffer, geometry };
}
// horses: capacity of a second mesh (CONTACT_OFFSET.horse) for the horse kind; 0: horses share the first.
export function createContactShadows(capacity, { horses = 0 } = {}) {
  const { array, buffer, geometry } = contactGeometry(capacity);
  const A = attribute('csA', 'vec4'), B = attribute('csB', 'vec4'), Cc = attribute('csC', 'vec4');
  const corner = attribute('csCorner', 'vec2'), u = corner.x, v = corner.y, h = A.w;
  const ax = sin(h).mul(v.mul(B.x)).add(cos(h).mul(u.mul(B.y)));
  const az = cos(h).mul(v.mul(B.x)).sub(sin(h).mul(u.mul(B.y)));
  const offsetMaterial = ([factor, units]) => new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: factor, polygonOffsetUnits: units });
  const material = offsetMaterial(CONTACT_OFFSET.all);
  material.positionNode = vec3(A.x.add(ax), A.y.add(ax.mul(B.z)).add(az.mul(B.w)).add(LIFT), A.z.add(az));
  const q = varying(vec2(u, v)), shape = varying(Cc.y), peak = varying(Cc.x);
  const size = varying(vec2(B.x, B.y)), wheel = varying(vec2(Cc.z, Cc.w));
  const r = pow(pow(abs(q.x), shape).add(pow(abs(q.y), shape)), float(1).div(shape));
  // Dense core, soft rim: darkest under the body (feet, wheels), nothing at the quad edge.
  const falloff = pow(float(1).sub(smoothstep(.05, 1, r)), 1.15).mul(mix(float(.75), float(1), float(1).sub(smoothstep(.25, .7, r))));
  // Cars: carContactAlpha.
  const r4 = sqrt(sqrt(q.x.mul(q.x).mul(q.x).mul(q.x).add(q.y.mul(q.y).mul(q.y).mul(q.y))));
  const base = float(1).sub(smoothstep(CAR_SHADOW.edge[0], CAR_SHADOW.edge[1], r4));
  const tyre = vec2(abs(q.x).mul(size.y).sub(wheel.y), abs(q.y).mul(size.x).sub(wheel.x)).length();
  const spot = float(1).sub(smoothstep(CAR_SHADOW.spot[0], CAR_SHADOW.spot[1], tyre));
  const car = min(base.mul(CAR_SHADOW.body).add(spot.mul(CAR_SHADOW.tyre).mul(base)), CAR_SHADOW.max);
  material.colorNode = vec3(.02, .028, .05);
  material.opacityNode = max(mix(falloff, car, step(3, shape)).mul(peak), 0);
  material.fog = true;
  material.name = 'life contact shadows';
  const layer = (geo, mat, cap) => {
    const mesh = new THREE.InstancedMesh(geo, mat, cap);
    mesh.name = 'life contact shadows';
    mesh.count = 0; mesh.visible = false;
    mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.frustumCulled = false; // spread over the whole live area; one cheap draw
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = -1; // after the road ribbons (-3..-1.35), before other transparent things
    return mesh;
  };
  const mesh = layer(geometry, material, capacity);
  // Horses: the same nodes, another polygon offset, their own instances (one draw more while any).
  let horse = null;
  if (horses > 0) {
    const g = contactGeometry(horses), m = offsetMaterial(CONTACT_OFFSET.horse);
    for (const key of ['positionNode', 'colorNode', 'opacityNode', 'fog', 'name']) m[key] = material[key];
    horse = { ...g, material: m, mesh: layer(g.geometry, m, horses), n: 0 };
  }
  let n = 0;
  return {
    mesh, horseMesh: horse?.mesh ?? null, array, capacity,
    begin() { n = 0; if (horse) horse.n = 0; },
    add(x, z, heading, kind, height, eye, options) {
      if (horse && kind === CONTACT.horse) {
        if (horse.n < horses && writeContact(horse.array, horse.n, x, z, heading, kind, height, eye, options)) horse.n++;
      } else if (n < capacity && writeContact(array, n, x, z, heading, kind, height, eye, options)) n++;
    },
    end() {
      mesh.count = n; mesh.visible = n > 0; if (n) buffer.needsUpdate = true;
      if (horse) { horse.mesh.count = horse.n; horse.mesh.visible = horse.n > 0; if (horse.n) horse.buffer.needsUpdate = true; }
    },
    get count() { return n + (horse?.n ?? 0); },
    dispose() {
      geometry.dispose(); material.dispose(); mesh.dispose();
      if (horse) { horse.geometry.dispose(); horse.material.dispose(); horse.mesh.dispose(); }
    },
  };
}
