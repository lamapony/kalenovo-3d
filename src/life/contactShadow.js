// Soft contact shadows under every life actor (people, cows, horses, village dogs, cars, the player
// dog): one InstancedMesh of ground-aligned quads, one draw. Each quad lies on the walk surface,
// tilted to its slope, dark blue-grey, darkest under the body and fading to nothing at its rim
// (rounded rectangle for cars, ellipse for the rest), faded out by about 80 m and while the
// dog is in the air. It does not replace the sun shadows: it adds the occlusion right under the
// feet and wheels that the shadow maps cannot resolve, so in the shade of a house the actors no
// longer look pasted on. Pure parts (sizes, packing) are tested; no per-frame allocations.
import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, pow, abs, smoothstep, varying, vec2, vec3, positionGeometry, cos, sin } from 'three/tsl';

// Half sizes (m) along the heading and across it, peak opacity and shape exponent (2 ellipse,
// 4 rounded rectangle) per kind.
export const CONTACT = Object.freeze({
  person: Object.freeze({ along: .42, across: .38, alpha: .7, shape: 2 }),
  cow: Object.freeze({ along: 1.35, across: .62, alpha: .7, shape: 2 }),
  horse: Object.freeze({ along: 1.45, across: .58, alpha: .7, shape: 2 }),
  dog: Object.freeze({ along: .55, across: .3, alpha: .7, shape: 2 }),
  player: Object.freeze({ along: .58, across: .34, alpha: .78, shape: 2 }),
  car: Object.freeze({ along: 1.04, across: 1.1, alpha: .7, shape: 4 }), // scaled by the type footprint
});
// Fade with distance from the camera (m) and with the dog's height above the ground (m).
export const CONTACT_FADE = Object.freeze({ near: 55, far: 80, lift: .8 });
// Instance layout: (x, y, z, heading), (along, across, slope x, slope z), (alpha, shape, -, -).
export const CONTACT_STRIDE = 12;
const LIFT = .02, SLOPE = .4, PROBE = .3;

const smooth = t => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

// Packs one shadow at index i into array; height(x, z): the walk surface; eye {x, z} the camera.
// kind: a CONTACT entry; scale multiplies its size; lift: height above the surface (dog jump).
// Returns false (nothing written) when it fades out.
export function writeContact(array, i, x, z, heading, kind, height, eye, { scale = 1, sx = 1, sz = 1, lift = 0 } = {}) {
  const d = Math.hypot(x - eye.x, z - eye.z);
  const alpha = kind.alpha * (1 - smooth((d - CONTACT_FADE.near) / (CONTACT_FADE.far - CONTACT_FADE.near))) * (1 - smooth(lift / CONTACT_FADE.lift));
  if (alpha < .01) return false;
  const y = height(x, z);
  const gx = Math.max(-SLOPE, Math.min(SLOPE, (height(x + PROBE, z) - height(x - PROBE, z)) / (2 * PROBE)));
  const gz = Math.max(-SLOPE, Math.min(SLOPE, (height(x, z + PROBE) - height(x, z - PROBE)) / (2 * PROBE)));
  const grow = 1 + lift * .5, o = i * CONTACT_STRIDE;
  array[o] = x; array[o + 1] = y; array[o + 2] = z; array[o + 3] = heading;
  array[o + 4] = kind.along * scale * sz * grow; array[o + 5] = kind.across * scale * sx * grow; array[o + 6] = gx; array[o + 7] = gz;
  array[o + 8] = alpha; array[o + 9] = kind.shape; array[o + 10] = 0; array[o + 11] = 0;
  return true;
}

export function createContactShadows(capacity) {
  const array = new Float32Array(capacity * CONTACT_STRIDE);
  const buffer = new THREE.InstancedInterleavedBuffer(array, CONTACT_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  geometry.setAttribute('csA', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('csB', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('csC', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
  const A = attribute('csA', 'vec4'), B = attribute('csB', 'vec4'), Cc = attribute('csC', 'vec4');
  const u = positionGeometry.x, v = positionGeometry.z, h = A.w;
  const ax = sin(h).mul(v.mul(B.x)).add(cos(h).mul(u.mul(B.y)));
  const az = cos(h).mul(v.mul(B.x)).sub(sin(h).mul(u.mul(B.y)));
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  material.positionNode = vec3(A.x.add(ax), A.y.add(ax.mul(B.z)).add(az.mul(B.w)).add(LIFT), A.z.add(az));
  const q = varying(vec2(u, v)), shape = varying(Cc.y), peak = varying(Cc.x);
  const r = pow(pow(abs(q.x), shape).add(pow(abs(q.y), shape)), float(1).div(shape));
  // Dense core, soft rim: darkest under the body (feet, wheels), nothing at the quad edge.
  const falloff = pow(float(1).sub(smoothstep(.05, 1, r)), 1.4).mul(mix(float(.7), float(1), smoothstep(.7, .25, r)));
  material.colorNode = vec3(.035, .045, .07);
  material.opacityNode = max(falloff.mul(peak), 0);
  material.fog = true;
  material.name = 'life contact shadows';
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = 'life contact shadows';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.frustumCulled = false; // spread over the whole live area; one cheap draw
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = -1; // after the road ribbons (-3..-1.35), before other transparent things
  let n = 0;
  return {
    mesh, array, capacity,
    begin() { n = 0; },
    add(x, z, heading, kind, height, eye, options) {
      if (n < capacity && writeContact(array, n, x, z, heading, kind, height, eye, options)) n++;
    },
    end() { mesh.count = n; mesh.visible = n > 0; if (n) buffer.needsUpdate = true; },
    get count() { return n; },
    dispose() { geometry.dispose(); material.dispose(); mesh.dispose(); },
  };
}
