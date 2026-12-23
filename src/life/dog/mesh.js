// One InstancedMesh for life dogs (instance 0 is the player): vertex colours, no textures,
// animation in a TSL positionNode. The world transform lives in the instance attributes, so
// the instance matrices stay identity and the bounding sphere is kept around the active
// instances by hand (shadow cascades and the view frustum cull it like any mesh).
// setModel swaps in other per-vertex data (the Blender glb) with the same layout and material;
// while pending the instances draw at scale 0, so nothing pops and the pipeline is compiled.
// Coat (furShells > 0): the player's winter coat as shell fur. A child InstancedMesh draws the
// same vertex buffer furShells times (one draw, no shadow casting), instance s = the player's
// instance with pose2 = shell height (s + 1) / furShells; the rig's positionNode pushes each
// shell out along the smooth normal by the hair length (dog/fur.js) and bends it along the comb
// before the joints, so walk, jump, tuck and squash move the hair with the body. The coat reads as
// locks (about 2 cm wide, 8 cm long along the comb), not strands (a 5 mm strand is a pixel at
// 3 m and only aliases): one tap of a small tiling 3D noise (lockNoise.js, made once at load) in
// rest-pose coordinates stretched along the comb, fixed to the body, so nothing swims. The lower
// shells are whole; higher up only the lock cores remain, which tapers the lock tips and breaks
// the outline. Short hair (face, ears, legs, rump) gets no shells, only a quiet lock shading on
// the base mesh, the undercoat.
import * as THREE from 'three/webgpu';
import { abs, attribute, uniform, pow, cameraPosition, positionWorld, min, faceDirection, cameraProjectionMatrix, clamp, cross, dFdx, dFdy, dot, float, fwidth, max, mix, normalGeometry, normalize, normalView, normalWorld, positionGeometry, positionView, screenSize, sign, smoothstep, step, texture, texture3D, vec3, vec4 } from 'three/tsl';
import { strokeLevels } from '../../cardTextures.js';
import { randomGenerator } from '../../geo.js';
import { season } from '../../season.js';
import { matteMaterial } from '../matte.js';
import { calm } from '../paint.js';
import { buildDogGeometry, VERTEX_STRIDE, VERTEX_OFFSETS } from './model.js';
import { quadrupedPositionNode } from './rigNode.js';
import { createInstanceArray, writeInstance, INSTANCE_OFFSETS, INSTANCE_STRIDE } from './instances.js';
import { buildFurAttributes, buildHairCards, hairCardStrokes, FUR_OFFSETS, FUR_STRIDE } from './fur.js';
import { buildLockNoise, LOCK_NOISE_SIZE } from './lockNoise.js';
import { fillSunDirection, fillStrength } from '../../village/snowFill.js';
import { sunShadowed } from '../../snow/decal.js';

// Coat look. tile: metres per noise tile (a lock is about 6 of its 32 voxels across, 2 cm); along:
// compression along the comb (locks 1 / along times longer than wide: about 3.5 cm); lock: locks per metre across
// (for the sub-pixel fade); cut: lock threshold at the root and the top shell (0..1 of the even
// noise spread: the top shell keeps about a third); shellHair: hair length (m) from which a place
// gets shells (shorter: shading only); root, tip: colour scale at the root (and the base mesh) and
// at the tip; grain: lock shading strength (+-); sheen: fuzz lobe of the shells.
// edge: strength of the lock-by-lock zone edges (0: the soft blend to the neighbourhood tone);
// edgeSoft: half width of a lock's dark/pale step (noise units); bump: lock relief (m) on the base
// mesh, so the low sun lights one side of each lock (0: none); sheenBase: sheen of the base coat
// (0: none, a standard material).
// Second round: tile, along and lock describe fine hair lines (about 2 mm across, 2.5 cm along the
// comb, +-grain 5 %) on hair of lineHair (m) and more (none on the face, ears, lower legs); tuft:
// the slow light and dark of tufts 6..10 cm across (tuftTile m a noise tile, tuftAlong along the
// comb, +-tuftAmp on hair of tuftHair (m): ruff, tail, back, thighs), its relief bump (m); edge:
// saddle into flank, the soft tone (TONE_RADIUS) broken by the hair lines with a ramp of edgeSoft.
export const COAT = Object.freeze({
  tile: .0107, along: .09, lock: 250, cut: [-.45, .66], shellHair: [.012, .016],
  root: 1, tip: 1.07, grain: .05, sheen: .3, sheenRoughness: .6, edge: .35, edgeSoft: .5, bump: .004, sheenBase: .22,
  lineHair: Object.freeze([.007, .010]), tuftTile: .45, tuftAlong: .7, tuftAmp: .07, tuftHair: Object.freeze([.024, .04]), tuftLock: 12,
});
// Offset of pose2 (the shell height) in an instance.
const SHELL_SLOT = INSTANCE_OFFSETS.lifePose + 2;

const SNOW_FILL = [.62, .66, .74];
// Head drawing (rest pose of the player's glb, at 0.6 m tall; linear colours): eyes (centre, radius,
// the way they look), iris and rim, the catchlight; the nose with a soft light on top; the mouth line
// on the top of the jaw; the inside of the ears paler with hair lines.
export const HEAD = Object.freeze({
  eye: Object.freeze({ x: .053, y: .724, z: -.47, r: .0095, look: Object.freeze([.55, .12, -.83]) }),
  iris: Object.freeze([.05, .022, .009]), rim: Object.freeze([.004, .003, .003]), rimAt: Object.freeze([.5, .72]),
  catchlight: .6, nose: Object.freeze([.011, .010, .011]), noseTop: Object.freeze([.045, .043, .045]),
  mouth: Object.freeze({ y: Object.freeze([.649, .658]), z: -.49, dark: .6 }), earInner: 1.12, earLines: .18,
  roughness: Object.freeze({ eye: .25, nose: .55 }),
});
// Shells (third round): alphaTest skips the nearly empty fragments; power: coverage (1 - h)^power;
// strand: strand width (m, at 0.6 m), strandTile/strandAlong its noise tile and comb compression;
// near: strand width in pixels from which the strands show (below: the plain share); ramp: least
// half width of a strand's soft edge (noise units); strandMix: how far near strands replace the share; lockTile,
// lockAlong, lockLift: locks of 12..18 mm lift or lower the tips by +-20 %; ref: slab thickness (m,
// at 0.6 m) whose coverage is the share; span: shell reach as a share of the hair length; hair: hair
// length (m, at 0.6 m) from which a place gets shells; root, tip: colour scale at the root and at
// the tip (dark saddle .. light flank); plush: lean of the shell normal to the eye.
export const SHELL = Object.freeze({
  alphaTest: .004, power: 1.6, strand: .004, strandTile: .02, strandAlong: .6, near: Object.freeze([1, 2]), ramp: .1, strandMix: .8,
  lockTile: .075, lockAlong: .5, lockLift: .2, ref: .004, span: 1, hair: Object.freeze([.003, .006]),
  root: .75, tip: Object.freeze([1.04, 1.1]), plush: .35,
  glow: 1.6, glowPower: 3, glowColor: Object.freeze([1, .78, .5]),
  // Distance (m): all shells to fade[0], thinning evenly to far shells at fade[1], none from fade[2]
  // (the last of them fading out over the metres before).
  fade: Object.freeze([6, 14, 16]), far: 8,
});
// Shells drawn at an eye distance d of furShells (pure; mesh.js update): all near, thinning to
// SHELL.far by fade[1], none from fade[2]; never more than furShells.
export function shellsAt(d, furShells) {
  if (d >= SHELL.fade[2]) return 0;
  const far = Math.min(SHELL.far, furShells), t = Math.max(0, Math.min(1, (d - SHELL.fade[0]) / (SHELL.fade[1] - SHELL.fade[0])));
  return Math.round(furShells + (far - furShells) * t);
}
// Hair cards: picture size (texels; 256 x 256 RGBA with its drawn mip chain, ~350 KB), colour
// scale of the darkest and lightest hair, tips lighter by tipLift (linear: 4..8 L on the coat);
// fin: |n.v| of the skin under a card's root where its hairs start to go and where the last goes;
// glow: sheen of the hairs against the sun (a lighting term: shadowed, none in the shade).
export const CARD_LOOK = Object.freeze({ size: 256, dark: .94, light: 1.04, tipLift: .32, fin: Object.freeze([.22, .5]), glow: .9 });

// Hair-card picture (R tone premultiplied, A coverage), every mip level drawn again from the
// strokes (strokeLevels: lines at least 1.3 texels wide, level 0's covered share kept), so the
// locks neither thin out nor turn to a solid sheet far away.
function hairCardTexture() {
  const S = CARD_LOOK.size, mips = strokeLevels(hairCardStrokes(S, randomGenerator(4242)), S);
  const t = new THREE.DataTexture(mips[0].data, S, S, THREE.RGBAFormat);
  t.mipmaps = mips; t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Rest-pose lock coordinates in noise tiles, compressed along the comb (the hair lies that way,
// so the features are long locks).
function lockCoords(comb, tile = COAT.tile, along = COAT.along) {
  const p = positionGeometry;
  return p.sub(comb.mul(dot(p, comb).mul(1 - along))).div(tile);
}

function lockNoiseTexture() {
  const n = LOCK_NOISE_SIZE;
  const t = new THREE.Data3DTexture(buildLockNoise(n), n, n, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

// snowFill: 0..1 strength of the winter snow-bounce fill (snowFillFactor of the sun height);
// albedo: direct-light scale of the coat (coatAlbedoScale of the scene look); gloss: matte.js;
// chroma: scale of the colours' chroma (coatLook of the scene look);
// coat: the player's coat shading (lock shading, soft zone edges) on the base mesh; furShells: coat
// shells over it (0: none; the player draws none since the polish round); furScale: hair length scale.
// Without coat and shells: the smooth coat, no fur data (village look).
// cards: hair cards along the outline (fur.js buildHairCards; 0: none), drawn in the same mesh and
// draw call as the body: card vertices are appended to the body's, alpha-tested by their picture.
export function createDogMesh(dog, rig, { capacity = 8, snowFill = 1, albedo = 1, gloss = 1, chroma = 1, coat: coatOn = false, furShells = 0, furScale = 1, cards = 0 } = {}) {
  const furry = coatOn || furShells > 0;
  let data = buildDogGeometry(dog, rig);
  const array = createInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const shellArray = furShells > 0 ? createInstanceArray(furShells) : null;
  const shellBuffer = shellArray && new THREE.InstancedInterleavedBuffer(shellArray, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const radius = Math.max(dog.lengthM, dog.heightM) * 1.4;
  // Vertex buffers (WebGPU allows 8 per pipeline): per vertex, fur per vertex, per instance.
  const makeBuffers = next => {
    if (!furry) return { vertex: new THREE.InterleavedBuffer(next.interleaved, VERTEX_STRIDE), fur: null, cards: 0 };
    const fur = buildFurAttributes(next, dog, { scale: furScale }).array;
    if (!cards) return { vertex: new THREE.InterleavedBuffer(next.interleaved, VERTEX_STRIDE), fur: new THREE.InterleavedBuffer(fur, FUR_STRIDE), cards: 0 };
    const hair = buildHairCards(next, fur, dog, { count: cards, scale: furScale });
    const vertex = new Float32Array(next.interleaved.length + hair.interleaved.length);
    vertex.set(next.interleaved); vertex.set(hair.interleaved, next.interleaved.length);
    const furAll = new Float32Array(fur.length + hair.fur.length);
    furAll.set(fur); furAll.set(hair.fur, fur.length);
    return { vertex: new THREE.InterleavedBuffer(vertex, VERTEX_STRIDE), fur: new THREE.InterleavedBuffer(furAll, FUR_STRIDE), cards: hair.vertices / 3 };
  };
  const makeGeometry = (buffers, instances) => {
    const g = new THREE.BufferGeometry();
    for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffers.vertex, size, offset));
    if (buffers.fur) for (const [name, offset] of Object.entries(FUR_OFFSETS))
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffers.fur, 4, offset));
    for (const [name, offset] of Object.entries(INSTANCE_OFFSETS))
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(instances, 4, offset));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return g;
  };
  const own = tone => (chroma === 1 ? tone : max(calm(tone, chroma), 0));
  const baseColor = own(attribute('color', 'vec3'));
  // Lower direct albedo in strong sun keeps the saddle mid-dark and the cream off white.
  const lit = albedo === 1 ? baseColor : baseColor.mul(albedo);
  // Soft cool snow-bounce fill for winter fur, mostly from below (fades with the daylight):
  // proportional to the coat so the zones keep their contrast and the saddle stays mid grey
  // in shade, never black.
  const fill = !season.summer && snowFill > 0
    ? coat => coat.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(float(1).sub(max(normalWorld.y, 0).mul(.35)))
    : null;
  // The coat is a physical material for its sheen (a lighter rim against the sun, shadowed with it).
  const matte = { roughness: .96, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35 };
  const material = furry && COAT.sheenBase > 0 ? new THREE.MeshPhysicalNodeMaterial({ ...matte, specularIntensity: gloss }) : matteMaterial({ gloss, ...matte });
  // Coat fade with distance and the shells drawn (update() sets both from the eye).
  const shellFade = uniform(1), shellCount = uniform(furShells);
  let shells = null, shellMaterial = null, noiseTex = null, cardTex = null, buffers = makeBuffers(data);
  // Coat nodes shared by the base mesh and the shells.
  let fur, comb, n4, tiny, grain, coat, coatLit, catchlight;
  if (furry) {
    fur = attribute('furDir', 'vec4'); comb = attribute('furComb', 'vec4').xyz;
    const haired = smoothstep(.0008, .003, fur.w);
    noiseTex = lockNoiseTexture();
    // r: lock cut, g: lock shading, b: zone-edge mix, a: tip height.
    n4 = texture3D(noiseTex, lockCoords(comb));
    // Locks smaller than about a pixel (far away): no lock shading and no shell cut, instead of
    // flickering (the noise texture has no mip levels).
    const pixel = positionView.z.negate().mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
    tiny = smoothstep(.25, .6, pixel.mul(COAT.lock));
    // Fine hair lines only where the hair is long enough (none on the face, ears, lower legs).
    const k = dog.heightM / .6, lined = smoothstep(COAT.lineHair[0] * k, COAT.lineHair[1] * k, fur.w);
    const lines = float(1).sub(tiny).mul(lined);
    // Tufts: one more tap of the same noise at 6..10 cm, on the long hair only.
    const tuftN = texture3D(noiseTex, lockCoords(comb, COAT.tuftTile, COAT.tuftAlong)).g;
    const tufted = smoothstep(COAT.tuftHair[0] * k, COAT.tuftHair[1] * k, fur.w).mul(float(1).sub(smoothstep(.5, 1.2, pixel.mul(COAT.tuftLock))));
    grain = n4.g.sub(.5).mul(float(COAT.grain * 2).mul(lines)).add(1).mul(tuftN.sub(.5).mul(float(COAT.tuftAmp * 2).mul(tufted)).add(1));
    // Saddle into flank: the soft neighbourhood tone (over about 6 cm), broken by the hair lines:
    // within the band each hair line is darker or paler (rank-equalised noise, so the share is right),
    // in the tone's own hue, with a soft ramp (no torn line); far away the plain tone.
    const tone = own(attribute('furTone', 'vec4').xyz);
    const lum = c => dot(c, vec3(.2126, .7152, .0722));
    const lumDark = attribute('furTone', 'vec4').w, lumLight = attribute('furCard', 'vec4').w;
    const toneLum = lum(attribute('furTone', 'vec4').xyz), span = lumLight.sub(lumDark);
    const share = clamp(lumLight.sub(toneLum).div(max(span, 1e-4)), 0, 1);
    const pick = smoothstep(float(1).sub(share).sub(COAT.edgeSoft), float(1).sub(share).add(COAT.edgeSoft), n4.b);
    const ragged = tone.mul(mix(lumLight, lumDark, pick).div(max(toneLum, 1e-4)));
    const edgeOn = smoothstep(.01, .04, span).mul(step(.002, lumDark));
    const soft = mix(baseColor, tone, lined);
    coat = mix(soft, ragged, edgeOn.mul(COAT.edge).mul(lines));
    coatLit = albedo === 1 ? coat : coat.mul(albedo);
    // Base mesh = undercoat with the lock shading (bare parts keep their colour).
    const under = mix(float(1), grain.mul(COAT.root), haired);
    let surface = mix(lit, coatLit, haired).mul(under), fillBase = mix(baseColor, coat, haired).mul(under);
    // Head drawing on the bare vertex colours (the glb's own eyes, nose, jaw and ears; rest pose).
    const partA = attribute('part', 'float'), isPart = id => float(1).sub(step(.5, abs(partA.sub(id))));
    const p = positionGeometry, E = HEAD.eye, rawL = lum(attribute('color', 'vec3'));
    const bare = float(1).sub(step(.02, rawL)).mul(isPart(1));
    const eyeMask = bare.mul(step(.705 * k, p.y)).mul(step(.03 * k, abs(p.x)));
    const noseMask = bare.mul(float(1).sub(step(-.55 * k, p.z)));
    const sx = sign(p.x), q = normalize(p.sub(vec3(sx.mul(E.x * k), E.y * k, E.z * k)));
    const look = normalize(vec3(sx.mul(E.look[0]), E.look[1], E.look[2]));
    const eyeCol = mix(vec3(...HEAD.iris), vec3(...HEAD.rim), float(1).sub(smoothstep(HEAD.rimAt[0], HEAD.rimAt[1], dot(q, look))));
    const catchSpot = smoothstep(.975, .992, dot(q, normalize(look.add(vec3(sx.mul(-.1), .5, 0))))).mul(eyeMask);
    const noseCol = mix(vec3(...HEAD.nose), vec3(...HEAD.noseTop), smoothstep(.25, .85, normalGeometry.y).mul(.7));
    const mouth = isPart(2).mul(smoothstep(HEAD.mouth.y[0] * k, HEAD.mouth.y[1] * k, p.y)).mul(float(1).sub(step(HEAD.mouth.z * k, p.z)));
    const earIn = isPart(3).add(isPart(4)).mul(step(.2, rawL));
    const head = float(1).sub(mouth.mul(1 - HEAD.mouth.dark)).mul(float(1).add(earIn.mul(n4.g.sub(.5).mul(HEAD.earLines * 2).add(HEAD.earInner - 1))));
    surface = mix(surface.mul(head), eyeCol.mul(albedo), eyeMask); surface = mix(surface, noseCol.mul(albedo), noseMask);
    fillBase = mix(mix(fillBase.mul(head), eyeCol, eyeMask), noseCol, noseMask);
    material.roughnessNode = mix(mix(float(matte.roughness), float(HEAD.roughness.eye), eyeMask), float(HEAD.roughness.nose), noseMask);
    catchlight = catchSpot.mul(HEAD.catchlight);
    if (cards) {
      // Hair cards: their lock picture's tone (R over A) scales the coat, tips a little lighter;
      // the alpha test cuts the hairs (the shadow pass cuts the same picture).
      cardTex = hairCardTexture();
      const card = attribute('furCard', 'vec4'), pic = texture(cardTex, card.xy);
      const on = card.z, shade = pic.r.div(max(pic.a, 1 / 255));
      const hairShade = mix(float(CARD_LOOK.dark), float(CARD_LOOK.light), shade).mul(card.y.mul(CARD_LOOK.tipLift).add(1));
      const scale = mix(float(1), hairShade, on);
      surface = surface.mul(scale); fillBase = fillBase.mul(scale);
      // Fins: a card shows where the skin under its root turns away from the eye. Its hairs go one
      // by one in their rank order (G of the picture), tips first, as the skin turns to face the
      // eye, so the middle of the body shows the skin's own coat and nothing pops.
      const ndv = abs(dot(normalize(normalView), normalize(positionView)));
      const fin = float(1).sub(smoothstep(CARD_LOOK.fin[0], CARD_LOOK.fin[1], ndv));
      const rank = pic.g.div(max(pic.a, 1 / 255));
      const keep = clamp(fin.mul(1.15).sub(rank.mul(.9)).sub(card.y.mul(.15)).mul(8).add(.5), 0, 1);
      // A card seen edge-on would draw as a hard line: its coverage thins out below ~20 degrees.
      const face = abs(normalize(cross(dFdx(positionView), dFdy(positionView))).z);
      const alpha = mix(float(1), pic.a.mul(keep).mul(smoothstep(.12, .4, face).mul(.5).add(.5)), on);
      material.colorNode = vec4(surface, alpha);
      material.alphaTest = .5; material.alphaToCoverage = true;
      // One-sided cards, seen from both sides; the shadow pass keeps the body's back faces.
      material.side = THREE.DoubleSide; material.shadowSide = THREE.BackSide;
      material.maskShadowNode = alpha.greaterThan(.5);
    } else material.colorNode = surface;
    material.emissiveNode = fill ? fill(fillBase).add(catchlight) : vec3(catchlight);
    // Lock relief (Mikkelsen's surface-gradient bump of the lock value): each lock has a lit and a
    // shaded side towards the sun; none on the cards and on bare parts, none once under a pixel.
    // A card's back face keeps the skin normal (double-sided material: normalView is turned there).
    const onCard = cards ? attribute('furCard', 'vec4').z : float(0);
    const nv = cards ? normalView.mul(mix(float(1), faceDirection, onCard)) : normalView;
    if (COAT.bump > 0) {
      const h = tuftN.mul(float(COAT.bump).mul(tufted).mul(float(1).sub(onCard)));
      const sx = dFdx(positionView), sy = dFdy(positionView), r1 = cross(sy, nv), r2 = cross(nv, sx);
      const det = dot(sx, r1), grad = dFdx(h).mul(r1).add(dFdy(h).mul(r2)).mul(sign(det));
      material.normalNode = normalize(abs(det).mul(nv).sub(grad).add(nv.mul(1e-12)));
    } else if (cards) material.normalNode = nv;
    // Sheen: a lighter rim against the sun (lit and shadowed by the sun, so none in the shade).
    if (material.isMeshPhysicalNodeMaterial && COAT.sheenBase > 0) {
      // Hair cards glow more against the sun, most at their tips (fur looks alive).
      const glow = cards ? mix(float(COAT.sheenBase), float(CARD_LOOK.glow), onCard.mul(attribute('furCard', 'vec4').y.mul(.6).add(.4))) : float(COAT.sheenBase);
      material.sheenNode = coatLit.mul(glow).mul(haired);
      material.sheenRoughnessNode = float(COAT.sheenRoughness);
    }
  }
  if (furShells > 0) {
    const furComb = attribute('furComb', 'vec4');
    // Shells: blended inner to outer in one draw (instance order), no depth write, so the outline
    // ends in a soft haze with or without MSAA and the GTAO pre-pass (opaque only) never sees them.
    shellMaterial = new THREE.MeshPhysicalNodeMaterial({
      roughness: 1, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35,
      transparent: true, depthWrite: false, alphaTest: SHELL.alphaTest,
    });
    const h = attribute('lifePose', 'vec4').z;
    const k = dog.heightM / .6;
    // Locks (12..18 mm) only move the tips a little up or down (+-lockLift).
    const lockN = texture3D(noiseTex, lockCoords(comb, SHELL.lockTile, SHELL.lockAlong)).g;
    const hl = h.mul(lockN.sub(.5).mul(SHELL.lockLift * 2).add(1));
    // Share of hair still standing at this height, never whole, never gone below the tips.
    const share = pow(clamp(float(1).sub(hl), 0, 1), SHELL.power);
    // Strands (3..5 mm): near, each strand is there or not with a ramp a pixel wide; as a strand
    // gets under about 1.5 px the coverage turns into the plain share (no dots, no flicker).
    const strandN = texture3D(noiseTex, lockCoords(comb, SHELL.strandTile, SHELL.strandAlong)).r;
    const pixel = positionView.z.negate().mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
    const near = smoothstep(SHELL.near[0], SHELL.near[1], float(SHELL.strand * k).div(pixel));
    const strand = clamp(strandN.sub(float(1).sub(share)).div(fwidth(strandN).max(SHELL.ramp)).add(.5), 0, 1);
    // Per layer: the coverage of a slab as thick as the shell spacing (the same haze for 18 or 6 shells).
    const layer = clamp(fur.w.mul(SHELL.span).div(shellCount).div(SHELL.ref * k), .02, 1);
    const shelled = smoothstep(SHELL.hair[0] * k, SHELL.hair[1] * k, fur.w);
    shellMaterial.opacityNode = mix(share, strand, near.mul(SHELL.strandMix)).mul(layer).mul(shelled).mul(shellFade);
    // Colour: roots darker, tips lighter; the dark saddle's tips a little darker than the flank's.
    const toneL = dot(coat, vec3(.2126, .7152, .0722));
    const tip = mix(float(SHELL.tip[0]), float(SHELL.tip[1]), smoothstep(.04, .3, toneL));
    const shade = mix(float(SHELL.root), tip, smoothstep(0, 1, h)).mul(grain);
    shellMaterial.colorNode = coatLit.mul(shade);
    // Against the light the tips let the sun through: a warm glow in the haze, strongest towards
    // the sun and at the outline, only where the sun reaches (its shadow map), none at night.
    const toEye = normalize(positionWorld.sub(cameraPosition));
    const back = pow(max(dot(toEye, fillSunDirection), 0), SHELL.glowPower);
    const rim = float(1).sub(abs(dot(normalize(normalView), normalize(positionView))));
    const day = min(fillStrength.mul(2), float(1)).mul(sunShadowed());
    const glow = vec3(...SHELL.glowColor).mul(coat).mul(back.mul(rim).mul(h).mul(day).mul(SHELL.glow));
    shellMaterial.emissiveNode = fill ? fill(coat.mul(shade)).add(glow) : glow;
    // Plush: the shells' normal leans half way to the eye, so the light goes over the coat softly.
    shellMaterial.normalNode = normalize(normalView.add(normalize(positionView).negate().mul(SHELL.plush)));
    // Fuzz: sheen at grazing angles lights the outline against the sun (shadowed with the sun).
    shellMaterial.sheenNode = coatLit.mul(COAT.sheen).mul(h);
    shellMaterial.sheenRoughnessNode = float(COAT.sheenRoughness);
    shellMaterial.positionNode = quadrupedPositionNode(rig, undefined, {
      // Mirrors fur.js shellOffset: (normal * h + comb * bend * h^2) * length * span.
      displace: pose => fur.xyz.mul(pose.z).add(comb.mul(furComb.w.mul(pose.z).mul(pose.z))).mul(fur.w.mul(SHELL.span)),
    });
    shellMaterial.name = 'life dog coat shells';
  } else if (!furry) {
    material.colorNode = lit;
    if (fill) material.emissiveNode = fill(baseColor);
  }
  material.positionNode = quadrupedPositionNode(rig);
  material.name = 'life dog (rig)';
  const mesh = new THREE.InstancedMesh(makeGeometry(buffers, instanceBuffer), material, capacity);
  mesh.name = 'life dogs';
  mesh.count = 0; mesh.visible = false;
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  if (shellMaterial) {
    shells = new THREE.InstancedMesh(makeGeometry(buffers, shellBuffer), shellMaterial, furShells);
    shells.name = 'life dog coat';
    shells.count = 0; shells.visible = false;
    shells.castShadow = false; shells.receiveShadow = true;
    shells.matrixAutoUpdate = false;
    shells.boundingSphere = mesh.boundingSphere;
    mesh.add(shells);
  }
  const box = new THREE.Box3(), point = new THREE.Vector3();
  let pending = false;
  return {
    mesh, shells,
    get triangles() { return data.triangles; },
    // Hair-card triangles drawn on top of the model's (both sides counted).
    get cardTriangles() { return buffers.cards; },
    get pending() { return pending; },
    // Hold every instance at scale 0 (still drawn) until the model is settled.
    setPending(value) { pending = !!value; },
    // Same vertex layout, same material: one new geometry, the old one is released.
    setModel(next) {
      buffers = makeBuffers(next);
      // The instance buffers live on in the new geometries: release only the old vertex data.
      for (const [target, instances] of [[mesh, instanceBuffer], [shells, shellBuffer]]) {
        if (!target) continue;
        const old = target.geometry;
        target.geometry = makeGeometry(buffers, instances);
        for (const name of Object.keys(INSTANCE_OFFSETS)) old.deleteAttribute(name);
        old.dispose();
      }
      data = next;
    },
    // states: flat objects (instances.js layout); hidden ones get scale 0.
    // eye: the camera position (optional): the coat thins out with its distance to the player.
    update(states, eye = null) {
      const n = Math.min(states.length, capacity);
      box.makeEmpty();
      for (let i = 0; i < n; i++) {
        const shown = (states[i].scale ?? 1) > 0;
        writeInstance(array, i, pending ? { ...states[i], scale: 0 } : states[i]);
        if (shown) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
      }
      mesh.count = n; mesh.visible = !box.isEmpty();
      if (mesh.visible) {
        box.getCenter(mesh.boundingSphere.center);
        mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
      }
      instanceBuffer.needsUpdate = true;
      if (shells) {
        // The player's coat: its instance once per shell, the shell height in pose2.
        const d = eye && n > 0 ? Math.hypot(states[0].x - eye.x, (states[0].y ?? 0) - eye.y, states[0].z - eye.z) : 0;
        const count = shellsAt(d, furShells);
        shellFade.value = 1 - Math.max(0, Math.min(1, (d - SHELL.fade[1]) / (SHELL.fade[2] - SHELL.fade[1])));
        shellCount.value = Math.max(count, 1);
        const shown = n > 0 && !pending && (states[0].scale ?? 1) > 0 && count > 0;
        for (let s = 0; s < count; s++) {
          shellArray.set(array.subarray(0, INSTANCE_STRIDE), s * INSTANCE_STRIDE);
          shellArray[s * INSTANCE_STRIDE + SHELL_SLOT] = (s + 1) / count;
        }
        shells.count = shown ? count : 0; shells.visible = shown;
        shellBuffer.needsUpdate = true;
      }
    },
    dispose() {
      mesh.geometry.dispose(); material.dispose();
      if (shells) { mesh.remove(shells); shells.geometry.dispose(); shellMaterial.dispose(); }
      noiseTex?.dispose(); cardTex?.dispose();
    },
  };
}
