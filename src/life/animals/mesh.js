// InstancedMeshes of the life animals with the dog's quadruped rig (dog/rigNode.js) and per-instance
// coats: cows (model.js, coat paint markers with patches) and village dogs (the procedural dog of
// dog/model.js, its coat remapped from dark to light by luminance into the instance's two colours).
// Instances and the shadow twin as in ../instanced.js; hidden with no instance.
import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, clamp, cross, dot, float, floor, fwidth, length, max, mix, mx_noise_float, normalize, normalView, normalWorld, positionGeometry, positionView, positionWorld, sign, smoothstep, step, texture, uniform, vec2, vec3 } from 'three/tsl';
import { fillStrength, fillSunDirection } from '../../village/snowFill.js';
import { COAT_SCALE, COAT_TILE, coatTileSteps, coverageMips, drawHairLocks, HAIR_LOCKS, HAIR_TONE_SCALE, halveMean, meanMips } from '../../cardTextures.js';
import { randomGenerator } from '../../geo.js';
import { PART, packGeometry } from '../dog/model.js';
import { season } from '../../season.js';
import { VERTEX_OFFSETS, VERTEX_STRIDE } from '../dog/model.js';
import { quadrupedPositionNode } from '../dog/rigNode.js';
import { createLifeInstances } from '../instanced.js';
import { matteMaterial } from '../matte.js';
import { calm, FILL_CHROMA, keepOwnHue, PAINT_CHROMA } from '../paint.js';
import { createAnimalInstanceArray, writeAnimalInstance, ANIMAL_INSTANCE_OFFSETS, ANIMAL_INSTANCE_STRIDE } from './instances.js';

const SNOW_FILL = [.62, .66, .74];
const LUMA = [.2126, .7152, .0722];

// Colour by paint index from a short list (mix chain, the index is an instance attribute).
function pick(list, index) {
  let c = vec3(...list[0]);
  list.slice(1).forEach((v, k) => { c = mix(c, vec3(...v), step(k + .5, index)); });
  return c;
}

// The cow's coat from the rest position (attribute restPosition, the same vertex data): patches
// from two octaves of noise with an edge one pixel wide at any distance (fwidth), ragged by the
// finer octave, each animal its own pattern (seed); a white belly and blaze for coats that have
// one; a short winter coat: a fine nap, rougher along the spine and the neck. paint: lifePaint
// (x coat index, z the animal's pattern seed).
export function cowCoat(coats, paint) {
  const rest = attribute('restPosition', 'vec3'), seed = paint.z;
  const a = pick(coats.map(c => c[0]), paint.x), b = pick(coats.map(c => c[1]), paint.x);
  const patches = pickScalar(coats.map(c => c[2]), paint.x), belly = pickScalar(coats.map(c => c[3]), paint.x);
  const off = vec3(seed.mul(37.1), seed.mul(11.7), seed.mul(23.3));
  const fine = mx_noise_float(rest.mul(6.5).add(off.yzx)).mul(.3);
  const v = mx_noise_float(rest.mul(vec3(1.7, 2.1, 1.5)).add(off)).add(fine).sub(float(.5).sub(patches).mul(1.1));
  const sharp = x => clamp(x.div(max(fwidth(x), 1e-4)).mul(.5).add(.5), 0, 1);
  const patch = sharp(v).mul(step(.01, patches));
  // White belly (under ~.74 m, ragged) and a blaze down the face.
  const under = sharp(float(.74).add(fine.mul(.2)).sub(rest.y));
  const blaze = sharp(float(.035).add(fine.mul(.05)).sub(abs(rest.x))).mul(step(rest.z, -.98)).mul(step(.85, rest.y));
  const white = max(under, blaze).mul(belly);
  // The body's form in the coat (the fill from snow and sky is unshadowed and proportional to the
  // colour, so in shade back, flank and belly drew one value, a cut-out): lighter towards the back
  // (COW_FORM over the rest height), darker on faces looking down (the belly, the underside).
  const n = attribute('normal', 'vec3');
  const form = mix(float(COW_FORM.low), float(COW_FORM.high), smoothstep(COW_FORM.from, COW_FORM.to, rest.y)).mul(float(1).sub(max(n.y.negate(), 0).mul(COW_FORM.under)));
  const napAmp = cowNap(season.summer);
  if (!napAmp) return mix(a, b, max(patch, white)).mul(form);
  const nap = mx_noise_float(rest.mul(vec3(40, 14, 40)).add(off)).mul(mix(float(napAmp[0]), float(napAmp[1]), smoothstep(1.15, 1.3, rest.y)));
  return mix(a, b, max(patch, white)).mul(nap.add(1)).mul(form);
}
// Form shade of the cow's coat: factor low..high from rest height from..to (m), less by under on
// faces looking straight down.
export const COW_FORM = Object.freeze({ low: .7, high: 1.08, from: .75, to: 1.25, under: .3 });
// Pure: amplitude of the cow's winter nap [flank, along the spine and neck]; none in summer (a short,
// smooth coat).
export const cowNap = summer => (summer ? null : [.04, .09]);
const pickScalar = (list, index) => { let c = float(list[0]); list.slice(1).forEach((v, k) => { c = mix(c, float(v), step(k + .5, index)); }); return c; };

// Horse coat hair (createAnimalMesh hair: HORSE_HAIR). Winter hair 3..5 cm long along a flow (down
// the neck, back and down over the flank, a whorl in front of each hip, down the legs and the
// face): fine streaks across the flow and tufts lighter and darker by `tuft`; both fade to the mean
// colour once they are under about two pixels (the pixel's size in the model, fwidth of the rest
// position), so the coat never flickers. Hair cards (the Blender horse's mane, forelock, tail and
// outline fringe: red -(2 + v), v 0 at the root .. 1 at the tip; green lock + across, 0..HAIR_LOCKS)
// show one of the drawn locks (cardTextures.js drawHairLocks, horseHairTexture): its tone, and its
// coverage as opacity (alpha test .5 with alpha to coverage; the shadow pass cuts the same picture).
export const HORSE_HAIR = Object.freeze({
  tuft: .1, tuftSize: .1, threshold: .5,
  whorl: Object.freeze([.2, 1.02, .28]), whorlRadius: .13,
  // The drawn coat tile (horseCoatTexture): the gain on its contrast in winter and summer (the
  // short summer coat: a quarter), the height of its hair for the normal (m of bump per unit of
  // the height channel). Over 1: the tile's .45..1.4 is what is left after the light and AgX.
  coat: Object.freeze({ winter: 1.3, summer: .325, bump: .003 }),
  // The drawn hair, its bump and the tufts fade to the mean between these view distances (m): from
  // 5 m a winter coat is plush skin, no tile.
  fade: Object.freeze([3.2, 4.8]),
  // The slow changes of a bay over the body (skin only, not the points): the neck darker (not
  // redder), the belly line and the inside of the legs paler (gain at most 1.08), greyer and a
  // little yellower (`yellow`: factor per channel); a soft sheen along the back at grazing view,
  // and against the light (`rim`, by the day's strength) a thin warm edge along back, croup and crest.
  bay: Object.freeze({ dark: Object.freeze([.8, .8, .82]), pale: .08, grey: .35, yellow: Object.freeze([1.03, 1, .9]), sheen: .25, rim: .9 }),
  // Tufts: their amplitude falls to `tuftFar` of `tuft` by `tuftFarM` (m) and they fade by their
  // size on the screen only (tuftSize x tuftPix pixels' worth), so they live on to about 25 m.
  tuftFar: .5, tuftFarM: 25, tuftPix: Object.freeze([.35, .75]),
  // Cards: the coverage gain of mane, forelock and tail (from m, gain, to m) and the fringe's fade (m).
  close: Object.freeze([5, 1.9, 14]), fringe: Object.freeze([6, 9]),
  // A soft shade round the eye (rest position, |x|): from `r[1]` m in to `r[0]` m down to `tone`.
  eye: Object.freeze({ at: Object.freeze([.118, 1.67, -1.186]), r: Object.freeze([.02, .085]), tone: .62 }),
});
// The horse's form in its coat (as COW_FORM for the cows; the fill from snow and sky is unshadowed
// and proportional to the colour, so without it the body drew one flat value): by the rest height
// over the trunk (belly `low` .. back `high`), the neck lighter along the crest and darker at the
// throat, soft hollows behind the elbow, in front of the stifle, and big soft lights on shoulder
// and thigh. Positions in the rest pose (m; the horse faces -z, x is the side), radius, factor.
export const HORSE_FORM = Object.freeze({
  low: .44, high: 1.5, from: .6, to: 1.42,
  crest: Object.freeze([.78, 1.22]), throat: .72,
  hollows: Object.freeze([[.24, .78, -.36, .2, .72], [.24, .82, .38, .2, .76]].map(Object.freeze)),
  lights: Object.freeze([[.3, 1.1, -.46, .34, 1.16], [.3, 1.02, .52, .36, 1.16]].map(Object.freeze)),
});
// Pure (tests): the form factor at a rest point on the trunk, as the shader does it.
export function horseFormAt(x, y, z, f = HORSE_FORM) {
  const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  let k = f.low + (f.high - f.low) * ss(f.from, f.to, y);
  k += (1 - k) * ss(f.from, f.from - .14, y);
  for (const [hx, hy, hz, r, g] of [...f.hollows, ...f.lights]) k *= 1 + (g - 1) * ss(r, 0, Math.hypot(Math.abs(x) - hx, y - hy, z - hz));
  return k;
}
const isPart = (part, id) => step(id - .5, part).sub(step(id + .5, part));
// The horse's head and face by part AND place: the part number blends over a triangle, from trunk (0)
// to a leg (5..12) it passes the head's (1) and the jaw's (2), and a term by part alone drew thin light
// lines round shoulder and barrel. The horse faces -z, the head lies ahead of -.85 m.
const horseFace = (part, rest) => isPart(part, PART.jaw).mul(step(rest.z, -.85));
// Coordinates of the coat tile in one plane: a, b the rest position in it, fa, fb the flow in it;
// the tile's v (its hair, root -> tip) along the flow, u across it.
function planeUv(a, b, fa, fb) {
  const d = normalize(vec2(fa, fb).add(vec2(0, 1e-3)));
  return vec2(a.mul(d.y).sub(b.mul(d.x)).div(COAT_TILE[0]), a.mul(d.x).add(b.mul(d.y)).div(COAT_TILE[1]));
}
// viewer: the view camera's world position (a uniform the mesh sets each frame). The distance terms
// cut the cards' coverage, and the shadow pass cuts the same picture (maskShadowNode): positionView
// there is relative to the shadow camera, so they take the viewer's distance in both passes.
export function horseHair(base, vc, hair = HORSE_HAIR, map = horseHairTexture(), coatMap = horseCoatTexture(), mask = vc.z, viewer = cameraPosition) {
  const rest = attribute('restPosition', 'vec3'), n0 = attribute('normal', 'vec3');
  const part = floor(attribute('part', 'float').add(.5));
  const card = step(vc.x, -1.5), v = clamp(vc.x.negate().sub(2), 0, 1);
  const neck = isPart(part, PART.head).mul(step(rest.z, -.4)), face = horseFace(part, rest), tail = isPart(part, PART.tail);
  const leg = step(PART.legFLu - .5, part).mul(step(part, PART.legHRl + .5));
  // Flow: the body back and down; a whorl in front of the hip; the neck down to the withers; the
  // face down to the muzzle; the legs and tail down.
  const w = vec3(sign(rest.x).mul(hair.whorl[0]), hair.whorl[1], hair.whorl[2]);
  const toW = rest.sub(w), swirl = normalize(cross(n0, toW).add(vec3(0, -.01, .02)));
  const body = normalize(mix(vec3(0, -.48, .88), swirl, float(1).sub(smoothstep(hair.whorlRadius * .3, hair.whorlRadius, length(toW)))));
  let flow = mix(body, normalize(vec3(0, -1.05, .66)), neck);
  flow = mix(flow, normalize(vec3(0, -.77, -.64)), face);
  flow = mix(flow, vec3(0, -1, 0), max(leg, tail));
  const pix = length(fwidth(rest));
  // Tufts of 8..15 cm lighter and darker (mx_noise_float swings about +-.35: scaled to +-1), faded
  // to the mean once under a few pixels.
  const tuft = mx_noise_float(rest.div(hair.tuftSize).add(vec3(3.1, 7.7, 1.3)));
  const dist = length(positionWorld.sub(viewer));
  const near = float(1).sub(smoothstep(hair.fade[0], hair.fade[1], dist));
  const fadeT = float(1).sub(smoothstep(hair.tuftSize * hair.tuftPix[0], hair.tuftSize * hair.tuftPix[1], pix))
    .mul(mix(float(1), float(hair.tuftFar), smoothstep(hair.fade[0], hair.tuftFarM, dist)));
  // The drawn coat (horseCoatTexture) in three planes along the flow (no coordinates on the skin:
  // the weights of the planes by the rest normal, sharpened), the origin at the whorl, so the tile
  // turns round it; its mips keep the mean, so the hair fades by itself with distance.
  const o = rest.sub(vec3(clamp(rest.x.div(.15), -1, 1).mul(hair.whorl[0]), hair.whorl[1], hair.whorl[2]));
  // (The boundary between two planes jittered by the tuft noise, so it is no straight line.)
  const nj = abs(n0).add(vec3(tuft.mul(.5), tuft.mul(-.5), 0)).max(vec3(0));
  const nw = nj.pow(vec3(8)), wsum = nw.x.add(nw.y).add(nw.z).max(1e-4);
  const tx = texture(coatMap, planeUv(o.z, o.y, flow.z, flow.y));
  const ty = texture(coatMap, planeUv(o.x, o.z, flow.x, flow.z));
  const tz = texture(coatMap, planeUv(o.x, o.y, flow.x, flow.y));
  const tile = tx.mul(nw.x).add(ty.mul(nw.y)).add(tz.mul(nw.z)).div(wsum);
  const amount = season.summer ? hair.coat.summer : hair.coat.winter;
  const drawn = max(mix(float(1), tile.r.mul(tile.b).mul(COAT_SCALE * COAT_SCALE), near.mul(amount)), .2);
  const coat = float(1).add(clamp(tuft.mul(3), -1, 1).mul(hair.tuft).mul(fadeT)).mul(drawn);
  // Height of the hair for the normal (skin only): the screen derivative of the tile's height.
  const height = tile.g.mul(float(1).sub(card)).mul(near).mul(amount / hair.coat.winter);
  // The bay's slow changes (skin away from the points; horse faces -z, rest metres).
  const skin = float(1).sub(card).mul(float(1).sub(mask));
  // No part switches in the colour: the glb blends the neck and trunk parts over the shoulder,
  // so a term by part drew a hard line from the withers to the chest. The neck by rest position.
  const neckW = horseNeck(rest).mul(float(1).sub(face));
  const dark = neckW.mul(.7).mul(skin);
  // The inside of the legs (by rest height, not by part: the leg parts reach into the chest).
  const inner = float(1).sub(smoothstep(.6, .72, rest.y)).mul(smoothstep(.2, .7, sign(rest.x).negate().mul(n0.x)));
  // The pale belly line by the rest height only (over 25 cm), no normals: the mid level's coarse
  // normals drew it as a hard line across the barrel.
  const pale = clamp(float(1).sub(smoothstep(.62, .88, rest.y)).mul(smoothstep(-.62, -.4, rest.z)).mul(float(1).sub(smoothstep(.5, .72, rest.z))).add(inner), 0, 1).mul(skin);
  const grey = vec3(dot(base, vec3(...LUMA))).mul(vec3(...hair.bay.yellow));
  let bay = mix(base, base.mul(vec3(...hair.bay.dark)), dark);
  bay = mix(bay, grey, pale.mul(hair.bay.grey)).mul(pale.mul(hair.bay.pale).add(1));
  // The form (HORSE_FORM), by rest position only, on trunk, neck and upper legs alike: the height
  // from belly to back (back to its full light below the points' edge, so the legs keep theirs),
  // hollows and lights; along the neck the crest lighter and the throat darker by the height over
  // the neck's own axis. The head keeps its tone.
  const F = HORSE_FORM, ax = abs(rest.x);
  let trunkForm = mix(float(F.low), float(F.high), smoothstep(F.from, F.to, rest.y));
  trunkForm = mix(trunkForm, float(1), float(1).sub(smoothstep(F.from - .14, F.from, rest.y)));
  for (const [hx, hy, hz, r, g] of [...F.hollows, ...F.lights])
    trunkForm = trunkForm.mul(float(g - 1).mul(float(1).sub(smoothstep(0, r, length(vec3(ax.sub(hx), rest.y.sub(hy), rest.z.sub(hz)))))).add(1));
  const axisY = horseNeckAxis(rest);
  const neckForm = mix(float(F.crest[0]), float(F.crest[1]), smoothstep(axisY.sub(.12), axisY.add(.14), rest.y))
    .mul(mix(float(1), float(F.throat), float(1).sub(smoothstep(axisY.sub(.2), axisY.sub(.05), rest.y))));
  const form = mix(trunkForm, neckForm, neckW).mul(float(1).sub(face)).add(face);
  // Cards too (by their root's rest position): a fringe lighter than the skin it hangs on drew a line.
  bay = bay.mul(form);
  const E = hair.eye, eyeFar = length(vec3(abs(rest.x), rest.y, rest.z).sub(vec3(...E.at)));
  bay = bay.mul(mix(float(1), mix(float(E.tone), float(1), smoothstep(E.r[0], E.r[1], eyeFar)), face.mul(float(1).sub(card))));
  const facing = abs(dot(normalView, normalize(positionView.negate())));
  // Against the light (the sun ahead of the view) a thin warm edge along back, croup and crest; in
  // the colour, so the house's shadow (direct light) takes it away again.
  const against = smoothstep(.1, .7, dot(normalize(positionWorld.sub(cameraPosition)), fillSunDirection)).mul(fillStrength);
  // Sheen and edge only on the real top line (back, croup, crest: by rest height over the trunk
  // and along the neck's axis): on every crease the mid level's skin turns edge-on with an upward
  // normal (over the elbow, the stifle, the barrel) they drew thin light lines.
  const topLine = max(smoothstep(1.12, 1.3, rest.y), neckW.mul(smoothstep(axisY, axisY.add(.1), rest.y)));
  const top = smoothstep(.15, .75, n0.y).mul(topLine);
  bay = bay.mul(float(1).sub(facing).pow(3).mul(top).mul(against.mul(hair.bay.rim).add(hair.bay.sheen)).mul(skin).add(1));
  // Cards: the drawn lock (u: lock + across over HAIR_LOCKS; t: root at the top of the picture).
  const lock = texture(map, vec2(clamp(vc.y, .002, HAIR_LOCKS - .002).div(HAIR_LOCKS), float(1).sub(v)));
  const shade = mix(coat, lock.r.mul(HAIR_TONE_SCALE), card);
  // With distance the mane's and tail's locks close to one dark sheet (only the lower edge stays
  // ragged: the tips' coverage is low); the outline fringe (cards on trunk and legs) thins out
  // from `fringe[0]` and is gone at `fringe[1]` m.
  const fringe = card.mul(max(isPart(part, PART.body), leg));
  const close = mix(float(1), float(hair.close[1]), smoothstep(hair.close[0], hair.close[2], dist));
  const cardA = lock.a.mul(mix(close, float(1).sub(smoothstep(hair.fringe[0], hair.fringe[1], dist)), fringe));
  const opacity = mix(float(1), clamp(cardA, 0, 1), card);
  return { color: bay.mul(shade), opacity, keep: opacity.greaterThan(hair.threshold), normal: bumpNormal(height, hair.coat.bump) };
}

// The horse's points. Legs: dark by the rest height (the same on the near, mid and far models; the
// vertex mask drew a hard black edge at the mid level's knee ring), the edge `top` m (front: above
// the knee, hind: at the hock) ragged by the coat tile's locks and the tufts over `width` (m).
// Elsewhere (mane, muzzle, the procedural mane) the vertex mask b with its edge broken into locks.
export const HORSE_POINTS = Object.freeze({
  front: .53, hind: .5, width: .2, jag: .08, crest: Object.freeze([.16, .36]),
  // The muzzle: dark along the line from the poll (rest y, z) to the lips, between these lengths (m).
  poll: Object.freeze([1.8, -1.05]), down: Object.freeze([-.774, -.633]), muzzle: Object.freeze([.46, .66]),
});
// The neck by rest position (no part: the glb blends neck and trunk over the shoulder) and its
// axis height (from the withers' front, z -.55 y 1.02, up and forward to the poll).
const horseNeck = rest => float(1).sub(smoothstep(-.78, -.5, rest.z)).mul(smoothstep(.72, .92, rest.y));
const horseNeckAxis = rest => mix(float(1.02), float(1.42), clamp(rest.z.negate().sub(.55).div(.6), 0, 1));
export function horsePoints(vc, coatMap = horseCoatTexture(), P = HORSE_POINTS) {
  const rest = attribute('restPosition', 'vec3');
  const part = floor(attribute('part', 'float').add(.5));
  const leg = step(PART.legFLu - .5, part).mul(step(part, PART.legHRl + .5));
  const lockTone = texture(coatMap, vec2(rest.x.add(rest.z).div(COAT_TILE[0]), rest.y.negate().div(COAT_TILE[1]))).b.mul(COAT_SCALE);
  const jag = mx_noise_float(rest.mul(vec3(30, 9, 30))).mul(.5).add(lockTone.sub(1).mul(1.5));
  const edge = smoothstep(.38, .62, vc.z.add(jag.mul(.45)));
  const top = mix(float(P.front), float(P.hind), step(0, rest.z));
  const legDark = float(1).sub(smoothstep(top.sub(P.width / 2), top.add(P.width / 2), rest.y.add(jag.mul(P.jag))));
  // The crest: dark hair along the neck's top line on both sides (the mid level's mane cards hang
  // on one side only; from the other the neck drew bald), 7..12 cm down, its lower edge ragged.
  const n0 = attribute('normal', 'vec3');
  const face = horseFace(part, rest);
  const crest = horseNeck(rest).mul(float(1).sub(face)).mul(smoothstep(P.crest[0], P.crest[1], n0.y.add(jag.mul(.12))))
    .mul(smoothstep(horseNeckAxis(rest).sub(.02), horseNeckAxis(rest).add(.06), rest.y));
  const along = dot(vec2(rest.y, rest.z).sub(vec2(...P.poll)), vec2(...P.down));
  const muzzle = smoothstep(P.muzzle[0], P.muzzle[1], along.add(jag.mul(.02))).mul(face).mul(.85);
  // legs: the share of the legs' colour; mane: of the mane's (crest, muzzle, the tail's skin, the cards).
  const card = step(vc.x, -1.5);
  return {
    legs: mix(mix(edge, legDark, leg), vc.z, card),
    mane: mix(max(max(crest, muzzle), isPart(part, PART.tail).mul(edge)), vc.z, card),
  };
}

// Bump from a height node by its screen derivatives (Mikkelsen, as three's BumpMapNode, which needs
// a texture with uv): the view normal tilted against the slope of the height.
function bumpNormal(height, scale) {
  const dx = height.dFdx().mul(scale), dy = height.dFdy().mul(scale);
  const sx = positionView.dFdx(), sy = positionView.dFdy(), n = normalView;
  const r1 = cross(sy, n), r2 = cross(n, sx), det = dot(sx, r1);
  const grad = sign(det).mul(r1.mul(dx).add(r2.mul(dy)));
  return normalize(abs(det).mul(n).sub(grad));
}

// The winter coat tile (cardTextures.js coatTileSteps) as a repeating data texture with mean mips.
// Allocated at its full size with the neutral coat (factor 1, no height), so the material compiles
// once; drawHorseCoat() fills it in place after the first frame, a row of locks at a time.
const coatTex = new Map();
export const COAT_TEXELS = Object.freeze({ high: [1024, 512], low: [512, 256] });
// The qualities whose coat texture exists (the phone allocates only 'low').
export const coatTextureQualities = () => [...coatTex.keys()];
export function horseCoatTexture(quality = 'high') {
  if (coatTex.has(quality)) return coatTex.get(quality);
  const [W, H] = COAT_TEXELS[quality] ?? COAT_TEXELS.high;
  const neutral = Math.round(255 / COAT_SCALE), data = new Uint8Array(W * H * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = neutral; data[i + 2] = neutral; data[i + 3] = 255; }
  const mips = meanMips(data, W, H);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.mipmaps = mips; tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  tex.userData.drawn = false;
  coatTex.set(quality, tex);
  return tex;
}
// Draws the coat into the texture of that quality: steps of 8 locks while 4 ms last (the caller
// spreads them over frames), then the mips and one upload. Resolves to the milliseconds spent.
export function drawHorseCoat(quality = 'high', { schedule = f => setTimeout(f, 0), now = () => performance.now() } = {}) {
  const tex = horseCoatTexture(quality);
  if (tex.userData.drawing) return tex.userData.drawing;
  const { width: W, height: H } = tex.image, mips = tex.mipmaps;
  const steps = coatTileSteps(W, H, randomGenerator(5077));
  let spent = 0, level = 0;
  return tex.userData.drawing = new Promise(resolve => {
    const step = () => {
      const t0 = now();
      if (level === 0) {
        let r = steps.next();
        while (!r.done && now() - t0 < 4) r = steps.next();
        if (r.done) { tex.image.data.set(r.value.data); level = 1; }
      } else {
        // The mips, from level 1 down, while 4 ms last; then one upload.
        while (level < mips.length && (level === 1 || now() - t0 < 4)) {
          const src = mips[level - 1];
          halveMean(src.data, src.width, src.height, mips[level].data);
          level++;
        }
      }
      spent += now() - t0;
      if (level < mips.length) { schedule(step); return; }
      tex.userData.drawn = true;
      tex.needsUpdate = true;
      resolve(spent);
    };
    schedule(step);
  });
}

// The drawn hair locks as a data texture with a mip chain that keeps the covered share at the
// alpha threshold (as the tree cards, forest.js). Without a DOM (tests): one opaque mid-grey texel.
let hairTex = null;
export function horseHairTexture(threshold = HORSE_HAIR.threshold) {
  if (hairTex) return hairTex;
  let data, W = 1, H = 1, mips = null;
  if (typeof document !== 'undefined') {
    W = 256 * HAIR_LOCKS; H = 512;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    drawHairLocks(g, W, H, randomGenerator(4021));
    const img = g.getImageData(0, 0, W, H).data, row = W * 4;
    data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) data.set(img.subarray((H - 1 - y) * row, (H - y) * row), y * row);
    mips = coverageMips(data, W, H, threshold);
  } else data = new Uint8Array([160, 160, 160, 255]);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  if (mips) { tex.mipmaps = mips; tex.generateMipmaps = false; tex.minFilter = THREE.LinearMipmapLinearFilter; }
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return hairTex = tex;
}

function vertexGeometry(data, lift, radius) {
  const geometry = new THREE.BufferGeometry();
  const vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE);
  for (const [attr, [offset, size]] of Object.entries(VERTEX_OFFSETS))
    geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
  // The rest position again under its own name (after the positionNode, positionGeometry is the posed one).
  geometry.setAttribute('restPosition', new THREE.InterleavedBufferAttribute(vertexBuffer, 3, VERTEX_OFFSETS.position[0]));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, lift, 0), radius);
  return geometry;
}

// data: packed quadruped geometry (dog/model.js layout), the far model; levels: nearer models
// [{ data, distance }] (instanced.js); rig: its quadrupedRig; coats: [[base, patch]] for 'markers'
// (paint markers, blue the mask), [[base, second, patches, belly]] for 'cow' (cowCoat) or
// [[dark, light]] for 'luma' (remap of real colours between luma[0] and luma[1]); horns: fold the
// horn vertices (pivot2 off the head pivot) into the skull where the instance's lifePaint.y is 0;
// shade: [light, dark] body colour factor by the animal ('markers'); radius: bounding radius of one
// animal; lift: centre height above its feet.
export function createAnimalMesh({ name, data, levels = [], rig, coats, coatMode = 'markers', luma = [0, 1], horns = false, shade = null, hair = null, capacity = 4, radius = 1.5, lift = .6, albedo = 1, snowFill = 0, gloss = 1, clock, coatQuality = 'high' } = {}) {
  const array = createAnimalInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, ANIMAL_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = vertexGeometry(data, lift, radius);
  for (const [attr, offset] of Object.entries(ANIMAL_INSTANCE_OFFSETS))
    geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));

  const vc = attribute('color', 'vec3'), paintV = attribute('lifePaint', 'vec4'), paint = paintV.x;
  let baseColor, pointsMask = vc.z;
  if (coatMode === 'cow') baseColor = mix(vc, cowCoat(coats, paintV).mul(vc.y), step(vc.x, -.5));
  else if (coatMode === 'markers') {
    let a = pick(coats.map(c => c[0]), paint);
    const b = pick(coats.map(c => c[1]), paint);
    // shade: [light, dark] factor of the body colour by the animal (lifePaint.w, its look seed).
    if (shade) a = a.mul(mix(float(shade[0]), float(shade[1]), paintV.w));
    // Hair cards carry lock + across in green, not a shade (the drawn lock gives the tone).
    const shadeY = hair ? mix(vc.y, float(1), step(vc.x, -1.5)) : vc.y;
    // Horses: the points (mask) end in ragged locks over 10..15 cm (horseHair `points`).
    const points = hair ? horsePoints(vc, horseCoatTexture(coatQuality)) : null;
    pointsMask = hair ? max(points.legs, points.mane) : vc.z;
    const coat = hair ? mix(mix(a, b, points.legs), pick(coats.map(c => c[2] ?? c[1]), paint), points.mane) : mix(a, b, vc.z);
    baseColor = mix(vc, coat.mul(shadeY), step(vc.x, -.5));
  } else {
    const a = pick(coats.map(c => c[0]), paint), b = pick(coats.map(c => c[1]), paint);
    baseColor = mix(a, b, smoothstep(luma[0], luma[1], dot(vc, vec3(...LUMA))));
  }
  let opacity = null, keep = null, coatNormal = null;
  // The view camera's world position for the hair's distance terms (both passes; update sets it).
  const viewer = hair ? uniform(new THREE.Vector3()) : null;
  if (hair) ({ color: baseColor, opacity, keep, normal: coatNormal } = horseHair(baseColor, vc, hair, undefined, horseCoatTexture(coatQuality), pointsMask, viewer));
  baseColor = calm(baseColor);
  const material = matteMaterial({ gloss, roughness: .95, metalness: 0 });
  const lit = albedo === 1 ? baseColor : baseColor.mul(albedo);
  material.colorNode = lit;
  if (coatNormal) material.normalNode = coatNormal;
  // Hair cards (two-sided in the model): the drawn lock's coverage, alpha test with alpha to
  // coverage where there is multisampling; the shadow pass cuts the same picture (maskShadowNode).
  if (opacity) {
    material.opacityNode = opacity;
    material.alphaTest = hair.threshold;
    material.alphaToCoverage = true;
    material.maskShadowNode = keep;
  }
  if (!season.summer && snowFill > 0) {
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    material.emissiveNode = calm(baseColor, FILL_CHROMA / PAINT_CHROMA).mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce);
  }
  // Horses: real colours (hooves, eye, muzzle skin) keep their own hue even when grey.
  keepOwnHue(material, baseColor, hair ? step(-.25, vc.x) : null);
  // Hornless animals: the horn vertices (their base in pivot2, off the head's pivot) fold to the base.
  const displace = horns ? () => {
    const pivot = attribute('pivot', 'vec3'), pivot2 = attribute('pivot2', 'vec3'), part = attribute('part', 'float');
    const isHorn = step(.001, length(pivot2.sub(pivot))).mul(step(PART.head - .5, part)).mul(step(part, PART.head + .5));
    return pivot2.sub(positionGeometry).mul(isHorn).mul(float(1).sub(paintV.y));
  } : undefined;
  material.positionNode = quadrupedPositionNode(rig, clock, { displace });
  material.name = `${name} (rig)`;

  const life = createLifeInstances({
    geometry, material, capacity, name, radius, lift, array, instanceBuffer, write: writeAnimalInstance,
    levels: levels.map(l => ({ geometry: vertexGeometry(l.data, lift, radius), distance: l.distance })), stride: ANIMAL_INSTANCE_STRIDE, offsets: ANIMAL_INSTANCE_OFFSETS,
  });
  return {
    ...life,
    viewer,
    // eye {x, y, z}: the view camera (createLife); y kept when missing.
    update(states, casters, eye = null) {
      if (viewer && eye) viewer.value.set(eye.x, eye.y ?? viewer.value.y, eye.z);
      life.update(states, casters, eye);
    },
    triangles: data.triangles,
    // Swap the vertex data of level k (nearest first), keeping its instances (village dogs: the
    // player's Blender model once loaded).
    setLevelData(k, levelData) {
      const mesh = life.levels?.[k];
      if (!mesh || mesh === life.mesh) return false;
      const geo = vertexGeometry(levelData, lift, radius);
      for (const [key, attr] of Object.entries(mesh.geometry.attributes)) if (key in ANIMAL_INSTANCE_OFFSETS) geo.setAttribute(key, attr);
      const old = mesh.geometry;
      mesh.geometry = geo;
      old.dispose();
      return true;
    },
  };
}

// Pure: a village dog's own look on the player's model: one ear folded forward and down about its
// pivot (part PART.earL), so nobody takes a village dog for the player. data: packed dog layout.
export function foldEar(data, part = PART.earL, angle = -1.75) {
  const c = Math.cos(angle), s = Math.sin(angle), P = new Float32Array(data.position), N = new Float32Array(data.normal);
  for (let i = 0; i < data.vertices; i++) {
    if (data.part[i] !== part) continue;
    const px = data.pivot[i * 3 + 1], pz = data.pivot[i * 3 + 2];
    const y = P[i * 3 + 1] - px, z = P[i * 3 + 2] - pz;
    P[i * 3 + 1] = px + y * c - z * s; P[i * 3 + 2] = pz + y * s + z * c;
    const ny = N[i * 3 + 1], nz = N[i * 3 + 2];
    N[i * 3 + 1] = ny * c - nz * s; N[i * 3 + 2] = ny * s + nz * c;
  }
  return packGeometry({ position: P, normal: N, color: data.color, part: data.part, pivot: data.pivot, pivot2: data.pivot2 });
}
