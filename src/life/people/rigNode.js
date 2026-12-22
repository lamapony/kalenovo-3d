// TSL position node for life people: walk and run cycle from the per-instance gait (phase, amount,
// run of instances.js), idle breathing and look-around, the long coat and the headwear chosen by the
// instance flags (other variants collapse to a point), children's larger head, the tipsy sway.
// Joints are constants of model.js (JOINTS, mirrored by x). Plain attribute nodes, WebGPU and WebGL2.
import { Fn, abs, attribute, cos, float, max, mix, normalGeometry, normalLocal, positionGeometry, sin, smoothstep, step, time, vec3 } from 'three/tsl';
import { PART, JOINTS, CLOTHES } from './model.js';

const TAU = Math.PI * 2;
const rotX = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c))); };
const rotZ = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z); };
const rotY = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))); };
const is = (v, id) => step(id - .5, v).sub(step(id + .5, v));

export function personPositionNode(clock = time) {
  return Fn(() => {
    const part = attribute('part', 'float');
    const xf = attribute('pplXform', 'vec4'), gait = attribute('pplGait', 'vec4'), coat = attribute('pplCoat', 'vec4');
    const legs = attribute('pplLegs', 'vec4'), hat = attribute('pplHat', 'vec4'), body = attribute('pplBody', 'vec4');
    const react = attribute('pplReact', 'vec4'), attend = react.z, wave = react.y;
    const phase = gait.x, amount = gait.y, run = gait.z, variant = coat.w, seed = body.y, talk = body.w;
    const idle = float(1).sub(amount);
    const neck = vec3(...JOINTS.neck), hip = vec3(...JOINTS.hip);

    // Parts of the other variants collapse into the neck (zero-area triangles).
    const hidden = is(part, PART.scarf).mul(float(1).sub(is(variant, 1))).add(is(part, PART.cap).mul(float(1).sub(is(variant, 2))))
      .add(is(part, PART.hat).mul(float(1).sub(is(variant, 3)))).add(is(part, PART.skirt).mul(float(1).sub(legs.w)));
    const p0 = mix(positionGeometry, neck, hidden).toVar();
    const left = step(0, p0.x), side = left.mul(2).sub(1);

    // Head and headwear: scale (children) and a slow look around while standing, nods while talking.
    const headGroup = is(part, PART.head).add(step(PART.scarf - .5, part).mul(step(part, PART.hat + .5)));
    // Watching the player dog (reactions.js): the head turns to it instead of looking around.
    const look = sin(clock.mul(.23).add(seed.mul(20))).mul(.45).mul(idle).mul(float(1).sub(attend))
      .add(sin(clock.mul(1.1).add(seed.mul(7))).mul(.12).mul(talk)).add(react.x).mul(headGroup);
    const nod = sin(clock.mul(2.6).add(seed.mul(3))).mul(.06).mul(talk).mul(headGroup);
    const headScale = mix(float(1), body.z, headGroup);
    const p1 = rotX(rotY(p0.sub(neck), look), nod).mul(headScale).add(neck);
    const n1 = rotX(rotY(normalGeometry, look), nod);

    // Gait: legs swing about the hip joints, knees bend in the swing, arms swing opposite.
    const a = phase.mul(TAU), sw = sin(a), cw = cos(a);
    // Under the long coat: short steps and slimmer thighs, so the legs stay inside the skirt.
    const skirt = legs.w;
    const legAmp = mix(float(.42), float(.78), run).mul(amount).mul(mix(float(1), float(.4), skirt)), kneeAmp = mix(float(.6), float(1.35), run).mul(amount);
    const armAmp = mix(float(.3), float(.75), run).mul(amount);
    const isArm = is(part, PART.armL).add(is(part, PART.armR));
    const isLeg = step(PART.thighL - .5, part).mul(step(part, PART.shinR + .5)), isShin = is(part, PART.shinL).add(is(part, PART.shinR));
    const thigh = sw.mul(legAmp).mul(side).negate().mul(isLeg);
    const knee = max(cw.mul(side), 0).mul(kneeAmp).add(amount.mul(.05)).mul(isShin);
    const gesture = sin(clock.mul(2.1).add(seed.mul(11))).mul(.18).mul(talk).mul(left);
    // Wave: one arm (the same side as the talking gesture) up above the head, swinging side to side.
    const waveArm = wave.mul(left);
    const arm = sw.mul(armAmp).mul(side).sub(run.mul(.55)).sub(gesture).mul(float(1).sub(waveArm)).sub(waveArm.mul(2.75)).mul(isArm);
    const out = side.mul(.07).add(run.mul(side).mul(.05)).add(waveArm.mul(sin(clock.mul(9).add(seed.mul(5))).mul(.35).add(.25))).mul(isArm);
    const shoulder = vec3(side.mul(JOINTS.shoulder[0]), JOINTS.shoulder[1], 0);
    const kneeJ = vec3(side.mul(JOINTS.knee[0]), JOINTS.knee[1], 0), hipJ = vec3(side.mul(JOINTS.hipJoint[0]), JOINTS.hipJoint[1], 0);
    const p2 = rotX(rotZ(p1.sub(shoulder), out), arm).add(shoulder).toVar();
    const slim = mix(float(1), float(.7), skirt.mul(is(part, PART.thighL).add(is(part, PART.thighR))));
    p2.x.assign(p2.x.sub(hipJ.x).mul(slim).add(hipJ.x)); p2.z.assign(p2.z.mul(slim));
    const p3 = rotX(rotX(p2.sub(kneeJ), knee).add(kneeJ).sub(hipJ), thigh).add(hipJ);
    const n3 = rotX(rotX(rotX(rotZ(n1, out), arm), knee), thigh);

    // Coat below the hips follows the thighs (padded jacket and long coat hems): each side swings
    // with its leg, the middle with both (opposite in a walk, so it stays).
    const isTorso = is(part, PART.torso).add(is(part, PART.skirt));
    const belowHip = max(float(JOINTS.hip[1]).sub(positionGeometry.y), 0).mul(isTorso);
    const wl = smoothstep(-.06, .12, positionGeometry.x), legL = sw.mul(legAmp).negate(), legR = sw.mul(legAmp);
    const follow = mix(legR, legL, wl).mul(.85);
    const p3c = p3.toVar();
    p3c.z.assign(p3c.z.sub(belowHip.mul(sin(follow))));
    p3c.y.assign(p3c.y.add(belowHip.mul(cos(follow).sub(1)).negate().mul(.5)));

    // Upper body: running leans the whole upper body about the hips (as before); a stoop (the
    // grandmother) and the walking lean bend the back instead: no turn at the hip, growing to the
    // full angle at the shoulder line (rest height), so the coat below the waist hangs plumb; the
    // arms hang from the moved shoulders, the head turns back by two thirds of the angle (looks
    // ahead, not at the snow).
    const upper = float(1).sub(isLeg);
    const runLean = run.mul(.2).mul(upper);
    const bend = body.x.add(amount.mul(.04));
    const isHead = headGroup, isArmP = isArm;
    const fTorso = smoothstep(CLOTHES.waist, CLOTHES.shoulderLine, positionGeometry.y).mul(is(part, PART.torso));
    const fBack = bend.mul(fTorso);
    const shoulderC = vec3(0, CLOTHES.shoulderLine, 0).sub(hip), neckC = neck.sub(hip);
    const shoulderMove = rotX(shoulderC, bend).sub(shoulderC), neckMove = rotX(neckC, bend).sub(neckC);
    const q = p3c.sub(hip).toVar();
    const bent = rotX(q, fBack);
    const headQ = rotX(q.sub(neckC), bend.div(3)).add(neckC).add(neckMove);
    const armQ = q.add(shoulderMove);
    const q2 = mix(mix(bent, headQ, isHead), armQ, isArmP);
    const bob = abs(cw).mul(mix(float(.02), float(.05), run)).mul(amount).mul(upper);
    const breath = sin(clock.mul(1.7).add(seed.mul(9))).mul(.012).mul(idle).mul(is(part, PART.torso)).add(1);
    const p4 = rotX(q2, runLean).add(hip).toVar();
    p4.x.assign(p4.x.mul(breath)); p4.z.assign(p4.z.mul(breath));
    p4.y.addAssign(bob);
    const nBend = fBack.add(isHead.mul(bend.div(3)));

    // Whole body: tipsy sway about the feet, scale, yaw, place.
    const sway = sin(clock.mul(1.3).add(seed.mul(10))).add(sin(clock.mul(2.9).add(seed)).mul(.4)).mul(hat.w);
    const p5 = rotY(rotZ(p4, sway).mul(gait.w), xf.w).add(xf.xyz);
    normalLocal.assign(rotY(rotZ(rotX(rotX(n3, nBend), runLean), sway), xf.w));
    return p5;
  })();
}
