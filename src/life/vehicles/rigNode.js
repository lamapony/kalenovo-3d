// TSL position node for life vehicles: wheels spin about their hub (part/pivot of model.js) by the
// travelled distance, front wheels steer, then the body takes the ground pitch and roll, yaw and
// place from the per-instance vec4s of instances.js. Plain attribute nodes, WebGPU and WebGL2.
import { Fn, attribute, cos, normalGeometry, normalLocal, positionGeometry, sin, step, vec3 } from 'three/tsl';
import { PART } from './model.js';

const rotX = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c))); };
const rotZ = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z); };
const rotY = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))); };

export function vehiclePositionNode() {
  return Fn(() => {
    const part = attribute('part', 'float'), pivot = attribute('pivot', 'vec3');
    const xf = attribute('carXform', 'vec4'), tilt = attribute('carTilt', 'vec4'), wheel = attribute('carWheel', 'vec4');
    const isWheel = step(PART.wheelFL - .5, part).mul(step(part, PART.wheelRR + .5));
    const isFront = step(PART.wheelFL - .5, part).mul(step(part, PART.wheelFR + .5));
    const spin = wheel.x.mul(isWheel), steer = wheel.y.mul(isFront);
    const p0 = positionGeometry, n0 = normalGeometry;
    const p1 = rotY(rotX(p0.sub(pivot), spin), steer).add(pivot);
    const n1 = rotY(rotX(n0, spin), steer);
    const p2 = rotY(rotZ(rotX(p1, tilt.x), tilt.y), xf.w).mul(tilt.z).add(xf.xyz);
    normalLocal.assign(rotY(rotZ(rotX(n1, tilt.x), tilt.y), xf.w));
    return p2;
  })();
}
