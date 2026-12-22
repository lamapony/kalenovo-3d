// TSL position node for life quadrupeds: GPU mirror of src/life/rig.js (legAngles, bodyMotion)
// driven by the per-instance vec4s of instances.js and the vertex attributes part/pivot/pivot2
// of model.js. Plain attribute nodes only, so it runs on WebGPU and the WebGL2 backend.
import { Fn, attribute, cos, float, floor, max, mix, mod, normalGeometry, normalLocal, positionGeometry, sin, step, time, vec3, vec4, clamp } from 'three/tsl';
import { GAIT_OFFSETS } from '../rig.js';
import { PART } from './model.js';

const TAU = Math.PI * 2;
const rotX = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c))); };
const rotZ = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z); };
const rotY = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))); };
const is = (part, id) => step(id - .5, part).sub(step(id + .5, part));
const v4 = a => vec4(...a);
// Leg angles of the jump tuck (rad, rig.js convention) and the squash scale at squash 1.
export const TUCK = Object.freeze({ frontUpper: .95, frontLower: -1.7, hindUpper: .55, hindLower: 1.35 });
export const SQUASH = Object.freeze({ y: .2, xz: .06 });

// displace(pose): optional rest-pose offset node added before the joints (the coat shells of
// dog/mesh.js), so every rig motion carries it exactly like the body under it.
export function quadrupedPositionNode(rig, clock = time, { displace } = {}) {
  const amp = key => ['walk', 'trot', 'gallop'].map(g => rig.amps[g][key]);
  return Fn(() => {
    // The part id, and a joint blend (the horse's Blender model, animals/horseGlb.js): the fraction of
    // the part value, 0.4 x (1 - weight), turns the vertex by weight x its own joint angles, so the
    // skin bends over a band at the joint. Whole part values (dog, cow, procedural horse): weight 1.
    const rawPart = attribute('part', 'float'), part = floor(rawPart.add(.5)), bend = float(1).sub(rawPart.sub(part).mul(2.5));
    const pivot = attribute('pivot', 'vec3'), pivot2 = attribute('pivot2', 'vec3');
    const xf = attribute('lifeXform', 'vec4'), tilt = attribute('lifeTilt', 'vec4');
    const gait = attribute('lifeGait', 'vec4'), act = attribute('lifeAct', 'vec4'), pose = attribute('lifePose', 'vec4');
    const tuck = pose.x, squash = pose.y;
    const phase = gait.x, amount = gait.y, trot = gait.z, gallop = gait.w, seed = tilt.w;
    const blend = ([w, t, g]) => mix(mix(float(w), float(t), trot), float(g), gallop);

    // Legs: part 5..12, leg index 0..3 (FL FR HL HR), segment 0 upper / 1 lower.
    const legPart = clamp(part.sub(PART.legFLu), 0, 7), leg = floor(legPart.div(2)), lower = mod(legPart, 2);
    const isLeg = step(PART.legFLu - .5, part).mul(step(part, PART.legHRl + .5));
    const front = float(1).sub(step(1.5, leg));
    const legMask = vec4(float(1).sub(step(.5, leg)), step(.5, leg).sub(step(1.5, leg)), step(1.5, leg).sub(step(2.5, leg)), step(2.5, leg));
    const offsets = mix(mix(v4(GAIT_OFFSETS.walk), v4(GAIT_OFFSETS.trot), trot), v4(GAIT_OFFSETS.gallop), gallop);
    const a = phase.add(offsets.dot(legMask)).mul(TAU);
    const swing = max(cos(a), 0).mul(amount);
    const gaitUpper = blend(amp('upper')).mul(sin(a)).mul(amount).add(float(1).sub(front).mul(rig.stand.hindUpper));
    const gaitLower = mix(float(rig.stand.hindLower).add(blend(amp('lowerHind')).mul(swing)), blend(amp('lowerFront')).mul(swing).negate(), front);
    // Jump (dog/jump.js): legs tucked, forelegs folded up, hind legs drawn in under the belly.
    const upperAngle = mix(gaitUpper, mix(float(TUCK.hindUpper), float(TUCK.frontUpper), front), tuck);
    const lowerAngle = mix(gaitLower, mix(float(TUCK.hindLower), float(TUCK.frontLower), front), tuck);

    // Head, jaw, ears, tail.
    const a0 = phase.mul(TAU), idle = float(1).sub(amount);
    const headPitch = act.x.mul(.38).sub(act.z.mul(.7)).sub(sin(a0.mul(2)).mul(.035).mul(amount)).sub(gallop.mul(.12))
      .add(sin(clock.mul(.35).add(seed.mul(7))).mul(.04).mul(idle));
    const twitch = step(.985, sin(clock.mul(.9).add(seed.mul(13)))).mul(.25);
    const earBack = gallop.mul(.5).add(amount.mul(.06)).sub(act.x.mul(.12)).add(twitch);
    const wag = act.w;
    const tailSway = sin(clock.mul(mix(float(2.2), float(7), wag)).add(seed.mul(5))).mul(mix(float(.05), float(.2), wag)).mul(float(1).sub(gallop.mul(.6)));
    const tailLift = gallop.mul(.3).add(sin(a0.mul(2)).mul(.04).mul(amount));

    const isHead = is(part, PART.head), isJaw = is(part, PART.jaw), isEarL = is(part, PART.earL), isEarR = is(part, PART.earR);
    const isEar = isEarL.add(isEarR), isTail = is(part, PART.tail), headChild = isJaw.add(isEar);
    const ownX = isLeg.mul(mix(upperAngle, lowerAngle, lower)).add(isHead.mul(headPitch)).add(isJaw.mul(act.y.mul(-.5)))
      .add(isEar.mul(earBack)).add(isTail.mul(tailLift)).mul(bend);
    const ownZ = isTail.mul(tailSway).add(isEarR.sub(isEarL).mul(gallop.mul(-.1).add(.04))).mul(bend);
    const parentX = isLeg.mul(lower).mul(upperAngle).add(headChild.mul(headPitch));

    // Joint chain: own rotation about pivot, then the parent's about pivot2.
    const p0 = positionGeometry.toVar();
    if (displace) p0.addAssign(displace(pose));
    // Breathing and the bark pulse widen the chest (a negative jaw, the horse's head lift, does not).
    const chest = is(part, PART.body).mul(step(p0.z, 0)).mul(sin(clock.mul(2.3).add(seed)).mul(.02).mul(idle.mul(.7).add(.3)).add(max(act.y, 0).mul(.05)));
    p0.x.assign(p0.x.mul(chest.add(1)));
    const n0 = normalGeometry.toVar();
    const local = rotX(rotZ(p0.sub(pivot), ownZ), ownX).add(pivot);
    const p1 = rotX(local.sub(pivot2), parentX).add(pivot2).toVar();
    const n1 = rotX(rotX(rotZ(n0, ownZ), ownX), parentX);

    // Whole body: spine flex, bob and gait pitch about the trunk, then ground tilt, yaw, place.
    const half = rig.length / 2, zz = p1.z.div(half);
    const bob = mix(cos(a0.mul(2)).negate(), sin(a0), gallop).mul(blend(amp('bob'))).mul(amount);
    const gaitPitch = blend(amp('pitch')).mul(amount).mul(mix(sin(a0.mul(2)).mul(.3), cos(a0), gallop));
    const flex = blend(amp('flex')).mul(amount).mul(gallop).mul(sin(a0.add(.6)));
    p1.y.addAssign(flex.mul(max(float(1).sub(zz.mul(zz)), 0)).add(bob));
    const centre = vec3(0, rig.bodyY, 0);
    const p2 = rotX(p1.sub(centre), gaitPitch).add(centre).toVar();
    // Crouch and landing squash: shorter about the paws (y = 0), a little wider.
    p2.y.assign(p2.y.mul(float(1).sub(squash.mul(SQUASH.y))));
    p2.x.assign(p2.x.mul(squash.mul(SQUASH.xz).add(1)));
    const p3 = rotY(rotZ(rotX(p2, tilt.x), tilt.y), xf.w).mul(tilt.z).add(xf.xyz);
    normalLocal.assign(rotY(rotZ(rotX(rotX(n1, gaitPitch), tilt.x), tilt.y), xf.w));
    return p3;
  })();
}
