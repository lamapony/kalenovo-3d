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
// before the joints, so walk, jump, tuck and squash move the hair with the body. Strands are
// alpha-to-coverage cut from a Worley noise of the rest-pose position, stretched along the comb:
// fixed to the body, they do not swim. The base mesh is the undercoat: darker roots, same grain.
import * as THREE from 'three/webgpu';
import { attribute, cameraProjectionMatrix, clamp, dot, float, max, min, mix, mx_noise_float, mx_worley_noise_float, normalWorld, positionGeometry, positionView, screenSize, smoothstep, vec3 } from 'three/tsl';
import { season } from '../../season.js';
import { buildDogGeometry, VERTEX_STRIDE, VERTEX_OFFSETS } from './model.js';
import { quadrupedPositionNode } from './rigNode.js';
import { createInstanceArray, writeInstance, INSTANCE_OFFSETS, INSTANCE_STRIDE } from './instances.js';
import { buildFurAttributes, FUR_OFFSETS, FUR_STRIDE } from './fur.js';

// Coat look. frequency: strand cells per metre across the hair; along: cell size factor along the
// comb (longer strands); radius, taper: strand width at the root and its loss towards the tip
// (cell units); root, tip: colour scale at the root (and the base mesh) and at the tip, set so the
// coat keeps the mean brightness of the smooth one (within 2 % in the start frames); grain: colour
// streak strength; clump: tuft noise per metre; sheen: fuzz lobe of the shells.
export const COAT = Object.freeze({
  frequency: 200, along: .2, radius: .62, taper: .8, root: .95, tip: 1.35, grain: .18, clump: 38,
  sheen: .45, sheenRoughness: .55,
});
// Offset of pose2 (the shell height) in an instance.
const SHELL_SLOT = INSTANCE_OFFSETS.lifePose + 2;

const SNOW_FILL = [.62, .66, .74];

// Rest-pose strand coordinates: the position in cells, compressed along the comb (the hair lies
// that way, so the cells are long strands).
function strandCoords(comb) {
  const p = positionGeometry;
  return p.sub(comb.mul(dot(p, comb).mul(1 - COAT.along))).mul(COAT.frequency);
}

// snowFill: 0..1 strength of the winter snow-bounce fill (snowFillFactor of the sun height);
// albedo: direct-light scale of the coat (coatAlbedoScale of the scene look);
// furShells: coat shells over the base mesh (0: the smooth coat, no fur data); furScale: hair length scale.
export function createDogMesh(dog, rig, { capacity = 8, snowFill = 1, albedo = 1, furShells = 0, furScale = 1 } = {}) {
  let data = buildDogGeometry(dog, rig);
  const array = createInstanceArray(capacity);
  const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const shellArray = furShells > 0 ? createInstanceArray(furShells) : null;
  const shellBuffer = shellArray && new THREE.InstancedInterleavedBuffer(shellArray, INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
  const radius = Math.max(dog.lengthM, dog.heightM) * 1.4;
  // Vertex buffers (WebGPU allows 8 per pipeline): per vertex, fur per vertex, per instance.
  const makeBuffers = next => ({
    vertex: new THREE.InterleavedBuffer(next.interleaved, VERTEX_STRIDE),
    fur: furShells > 0 ? new THREE.InterleavedBuffer(buildFurAttributes(next, dog, { scale: furScale }).array, FUR_STRIDE) : null,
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
  const baseColor = attribute('color', 'vec3');
  // Lower direct albedo in strong sun keeps the saddle mid-dark and the cream off white.
  const lit = albedo === 1 ? baseColor : baseColor.mul(albedo);
  // Soft cool snow-bounce fill for winter fur, mostly from below (fades with the daylight):
  // proportional to the coat so the zones keep their contrast and the saddle stays mid grey
  // in shade, never black.
  const fill = !season.summer && snowFill > 0
    ? coat => coat.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(float(1).sub(max(normalWorld.y, 0).mul(.35)))
    : null;
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: .96, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35,
  });
  let shells = null, shellMaterial = null, buffers = makeBuffers(data);
  if (furShells > 0) {
    const fur = attribute('furDir', 'vec4'), furComb = attribute('furComb', 'vec4'), comb = furComb.xyz;
    const haired = smoothstep(.0008, .003, fur.w);
    const q = strandCoords(comb);
    // Hair colour grain: slow noise in the stretched cells reads as streaks along the hair.
    const streak = mx_noise_float(q.mul(.45));
    const grain = streak.mul(COAT.grain).add(1);
    // Zone edges: each streak takes its own colour or the blended neighbourhood tone.
    const tone = attribute('furTone', 'vec4').xyz;
    const coat = mix(baseColor, tone, clamp(mx_noise_float(q.mul(.21).add(7.3)).mul(1.3).add(.5), 0, 1));
    const coatLit = albedo === 1 ? coat : coat.mul(albedo);
    // Base mesh = undercoat at the roots (bare parts keep their colour).
    const under = mix(float(1), grain.mul(COAT.root), haired);
    material.colorNode = mix(lit, coatLit, haired).mul(under);
    if (fill) material.emissiveNode = fill(mix(baseColor, coat, haired).mul(under));
    // Shells.
    shellMaterial = new THREE.MeshPhysicalNodeMaterial({
      roughness: 1, metalness: 0, envMapIntensity: season.summer ? .9 : 1.35, alphaTest: .5, alphaToCoverage: true,
    });
    const h = attribute('lifePose', 'vec4').z;
    // Strands: Worley distance to the nearest strand centre; thinner towards the tips, and the
    // tips end at varying heights in clumps (a broken outline instead of a hard one).
    const d = mx_worley_noise_float(q);
    const clump = mx_noise_float(positionGeometry.mul(COAT.clump));
    const tip = clump.mul(.26).add(mx_noise_float(q.mul(.31)).mul(.1)).add(.74);
    const strand = float(COAT.radius).mul(float(1).sub(h.mul(COAT.taper))).sub(d).div(COAT.radius);
    const ends = tip.sub(h).mul(4);
    // Cells smaller than about a pixel (by distance, not by slope, so the outline keeps its
    // strands): the shells below half height stay whole and the rest go, instead of strands
    // flickering as the dog moves.
    const pixel = positionView.z.negate().mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y));
    const tiny = smoothstep(.7, 1.6, pixel.mul(COAT.frequency)).mul(.75);
    // Alpha test at .5 with alpha to coverage (three smooths the cut over a pixel).
    shellMaterial.opacityNode = mix(min(strand, ends).mul(2).add(.5), float(.5).sub(h).mul(3).add(.5), tiny).mul(haired);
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
  } else {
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
    },
  };
}
