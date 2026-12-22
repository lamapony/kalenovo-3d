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
import { attribute, cameraProjectionMatrix, clamp, dot, float, fwidth, max, mix, normalWorld, positionGeometry, positionView, screenSize, smoothstep, texture3D, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { matteMaterial } from '../matte.js';
import { calm } from '../paint.js';
import { buildDogGeometry, VERTEX_STRIDE, VERTEX_OFFSETS } from './model.js';
import { quadrupedPositionNode } from './rigNode.js';
import { createInstanceArray, writeInstance, INSTANCE_OFFSETS, INSTANCE_STRIDE } from './instances.js';
import { buildFurAttributes, FUR_OFFSETS, FUR_STRIDE } from './fur.js';
import { buildLockNoise, LOCK_NOISE_SIZE } from './lockNoise.js';

// Coat look. tile: metres per noise tile (a lock is about 6 of its 32 voxels across, 2 cm); along:
// compression along the comb (locks 1 / along times longer than wide); lock: locks per metre across
// (for the sub-pixel fade); cut: lock threshold at the root and the top shell (0..1 of the even
// noise spread: the top shell keeps about a third); shellHair: hair length (m) from which a place
// gets shells (shorter: shading only); root, tip: colour scale at the root (and the base mesh) and
// at the tip; grain: lock shading strength (+-); sheen: fuzz lobe of the shells.
export const COAT = Object.freeze({
  tile: .11, along: .25, lock: 50, cut: [-.45, .66], shellHair: [.012, .016],
  root: 1, tip: 1.07, grain: .07, sheen: .3, sheenRoughness: .6,
});
// Offset of pose2 (the shell height) in an instance.
const SHELL_SLOT = INSTANCE_OFFSETS.lifePose + 2;

const SNOW_FILL = [.62, .66, .74];

// Rest-pose lock coordinates in noise tiles, compressed along the comb (the hair lies that way,
// so the features are long locks).
function lockCoords(comb) {
  const p = positionGeometry;
  return p.sub(comb.mul(dot(p, comb).mul(1 - COAT.along))).div(COAT.tile);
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
export function createDogMesh(dog, rig, { capacity = 8, snowFill = 1, albedo = 1, gloss = 1, chroma = 1, coat: coatOn = false, furShells = 0, furScale = 1 } = {}) {
  const furry = coatOn || furShells > 0;
  let data = buildDogGeometry(dog, rig);
  const array = createInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const shellArray = furShells > 0 ? createInstanceArray(furShells) : null;
  const shellBuffer = shellArray && new THREE.InstancedInterleavedBuffer(shellArray, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const radius = Math.max(dog.lengthM, dog.heightM) * 1.4;
  // Vertex buffers (WebGPU allows 8 per pipeline): per vertex, fur per vertex, per instance.
  const makeBuffers = next => ({
    vertex: new THREE.InterleavedBuffer(next.interleaved, VERTEX_STRIDE),
    fur: furry ? new THREE.InterleavedBuffer(buildFurAttributes(next, dog, { scale: furScale }).array, FUR_STRIDE) : null,
  });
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
  const material = matteMaterial({
    gloss, roughness: .96, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35,
  });
  let shells = null, shellMaterial = null, noiseTex = null, buffers = makeBuffers(data);
  // Coat nodes shared by the base mesh and the shells.
  let fur, comb, n4, tiny, grain, coat, coatLit;
  if (furry) {
    fur = attribute('furDir', 'vec4'); comb = attribute('furComb', 'vec4').xyz;
    const haired = smoothstep(.0008, .003, fur.w);
    noiseTex = lockNoiseTexture();
    // r: lock cut, g: lock shading, b: zone-edge mix, a: tip height.
    n4 = texture3D(noiseTex, lockCoords(comb));
    // Locks smaller than about a pixel (far away): no lock shading and no shell cut, instead of
    // flickering (the noise texture has no mip levels).
    const pixel = positionView.z.negate().mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
    tiny = smoothstep(.5, 1.2, pixel.mul(COAT.lock));
    grain = n4.g.sub(.5).mul(float(COAT.grain * 2).mul(float(1).sub(tiny))).add(1);
    // Zone edges: mostly the blended neighbourhood tone (a clean soft edge), with lock-sized
    // variation towards either side.
    const tone = own(attribute('furTone', 'vec4').xyz);
    coat = mix(baseColor, tone, mix(clamp(n4.b.mul(.8).add(.4), 0, 1), float(.8), tiny));
    coatLit = albedo === 1 ? coat : coat.mul(albedo);
    // Base mesh = undercoat with the lock shading (bare parts keep their colour).
    const under = mix(float(1), grain.mul(COAT.root), haired);
    material.colorNode = mix(lit, coatLit, haired).mul(under);
    if (fill) material.emissiveNode = fill(mix(baseColor, coat, haired).mul(under));
  }
  if (furShells > 0) {
    const furComb = attribute('furComb', 'vec4');
    // Shells.
    shellMaterial = new THREE.MeshPhysicalNodeMaterial({
      roughness: 1, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35, alphaTest: .5, alphaToCoverage: true,
    });
    const h = attribute('lifePose', 'vec4').z;
    // Locks: the cut rises with the shell height (whole near the root, lock cores at the top),
    // each lock ending a little higher or lower. The edge ramp is one pixel wide (screen
    // derivative of the noise, at least 1/8 of the noise range): a soft ramp under alpha to
    // coverage dithers into single dots.
    const cut = mix(float(COAT.cut[0]), float(COAT.cut[1]), h).add(n4.a.sub(.5).mul(.24));
    const lockA = n4.r.sub(cut).div(fwidth(n4.r).clamp(.002, .125)).mul(.8).add(.5);
    // Far away the lower half of the shells stays whole and the rest go, instead of flickering.
    const shelled = smoothstep(COAT.shellHair[0], COAT.shellHair[1], fur.w);
    // Alpha test at .5 with alpha to coverage (three smooths the cut over a pixel).
    shellMaterial.opacityNode = mix(lockA, float(.5).sub(h).mul(3).add(.5), tiny.mul(.75)).mul(shelled);
    const shade = mix(float(COAT.root), float(COAT.tip), h).mul(grain);
    shellMaterial.colorNode = coatLit.mul(shade);
    if (fill) shellMaterial.emissiveNode = fill(coat.mul(shade));
    // Fuzz: sheen at grazing angles lights the outline against the sun (shadowed with the sun).
    shellMaterial.sheenNode = coatLit.mul(COAT.sheen).mul(h);
    shellMaterial.sheenRoughnessNode = float(COAT.sheenRoughness);
    shellMaterial.positionNode = quadrupedPositionNode(rig, undefined, {
      // Mirrors fur.js shellOffset: (normal * h + comb * bend * h^2) * length.
      displace: pose => fur.xyz.mul(pose.z).add(comb.mul(furComb.w.mul(pose.z).mul(pose.z))).mul(fur.w),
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
    update(states) {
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
        const shown = n > 0 && !pending && (states[0].scale ?? 1) > 0;
        for (let s = 0; s < furShells; s++) {
          shellArray.set(array.subarray(0, INSTANCE_STRIDE), s * INSTANCE_STRIDE);
          shellArray[s * INSTANCE_STRIDE + SHELL_SLOT] = (s + 1) / furShells;
        }
        shells.count = shown ? furShells : 0; shells.visible = shown;
        shellBuffer.needsUpdate = true;
      }
    },
    dispose() {
      mesh.geometry.dispose(); material.dispose();
      if (shells) { mesh.remove(shells); shells.geometry.dispose(); shellMaterial.dispose(); }
      noiseTex?.dispose();
    },
  };
}
