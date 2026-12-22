// Life vehicles of one type (types.js): vertex colours, body panels in the instance's paint, no
// textures, wheels and body pose in a TSL positionNode (rigNode.js). Levels of detail: a near
// InstancedMesh for the vehicles within `nearDistance` of the eye (2 m of hysteresis), a far one
// for the rest, and a shadow twin (SHADOW_LAYER, far model) for the first `casters` vehicles, so
// every cascade draws the light model. All three share the material (one pipeline) and each has
// its own instance buffer (three vec4, instances.js). Until setModels (the Blender glb, glb.js)
// the far mesh and the twin draw the procedural model and the near mesh nothing, so a failed or
// slow download leaves the old vehicles driving. The world transform lives in the instance
// attributes: the instance matrices stay identity and the bounding spheres follow the instances.
import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, clamp, cos, dot, float, max, min, mix, mx_noise_float, normalWorld, output, positionWorld, reflect, sin, smoothstep, step, vec2, vec3, vec4 } from 'three/tsl';
import { reflectedSky } from '../../village/glass.js';
import { season } from '../../season.js';
import { SHADOW_LAYER } from '../../village/shadowMerge.js';
import { PART, VERTEX_OFFSETS, VERTEX_STRIDE } from './model.js';
import { VEHICLE_TYPES } from './types.js';
import { vehiclePositionNode } from './rigNode.js';
import { createVehicleInstanceArray, writeVehicleInstance, VEHICLE_INSTANCE_OFFSETS, VEHICLE_INSTANCE_STRIDE } from './instances.js';

const BRAKE_GLOW = [1.4, .06, .03];
const SNOW_FILL = [.62, .66, .74];
export const NEAR_DISTANCE = Object.freeze({ high: 40, low: 20 });
const HYSTERESIS = 2;

// Pure: which states draw near. states: instance states (x, z); eye {x, z}; was: WeakMap of the
// previous choice per state (updated); near/far: reused output lists. A vehicle turns near under
// distance - hysteresis and far beyond distance + hysteresis. enabled false: all far.
export function splitByDistance(states, eye, { distance, enabled = true, was, near, far }) {
  near.length = 0; far.length = 0;
  const inner = (distance - HYSTERESIS) ** 2, outer = (distance + HYSTERESIS) ** 2;
  for (const s of states) {
    const dx = s.x - eye.x, dz = s.z - eye.z, d2 = dx * dx + dz * dz;
    const isNear = enabled && (was.get(s) ? d2 < outer : d2 < inner);
    was.set(s, isNear);
    (isNear ? near : far).push(s);
  }
}

// albedo: direct-light scale of the paint (the dog's coatAlbedoScale of the scene look), so the
// muted green stays muted under the bright snow exposure; snowFill: 0..1 winter snow-bounce fill
// (the dog's snowFillFactor), so faces in shade keep their colour instead of going black;
// gloss: share of the usual reflection on the matte surfaces (MATTE), the look's lifeGain, as the
// coats (life/matte.js); quality: 'high' (near model within 40 m) or 'low' (the mid model within 20 m).
export function createVehicleMesh({ type = VEHICLE_TYPES[0], capacity = 6, albedo = 1, snowFill = 0, gloss = 1, lights = 0, quality = 'high' } = {}) {
  const fallback = type.build(), dims = type.dims;
  const radius = Math.hypot(dims.length / 2 + .2, dims.width / 2, dims.height);
  const material = createVehicleMaterial(type, { albedo, snowFill, gloss, lights });

  // One vertex buffer per model, shared by the levels that draw it (far mesh and shadow twin).
  const vertexBuffers = new WeakMap();
  function makeGeometry(data, instanceBuffer) {
    const vertices = data?.interleaved?.length / VERTEX_STRIDE;
    if (!(data?.interleaved instanceof Float32Array) || !(vertices > 0) || vertices % 3 || !Number.isInteger(vertices)) throw new Error(`${type.name}: no usable vertex data`);
    const geometry = new THREE.BufferGeometry();
    let vertexBuffer = vertexBuffers.get(data);
    if (!vertexBuffer) { vertexBuffer = new THREE.InterleavedBuffer(data.interleaved, VERTEX_STRIDE); vertexBuffers.set(data, vertexBuffer); }
    for (const [name, [offset, size]] of Object.entries(VERTEX_OFFSETS))
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertexBuffer, size, offset));
    // The model-frame position and normal again under their own names for the material: read after
    // the positionNode, positionGeometry/normalGeometry are the posed world ones (same buffer).
    geometry.setAttribute('vehiclePosition', new THREE.InterleavedBufferAttribute(vertexBuffer, 3, VERTEX_OFFSETS.position[0]));
    geometry.setAttribute('vehicleNormal', new THREE.InterleavedBufferAttribute(vertexBuffer, 3, VERTEX_OFFSETS.normal[0]));
    for (const [name, offset] of Object.entries(VEHICLE_INSTANCE_OFFSETS))
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(instanceBuffer, 4, offset));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return geometry;
  }
  // One instanced mesh with its own instance buffer.
  function makeLevel(name, data, { shadow = false } = {}) {
    const array = createVehicleInstanceArray(capacity);
    const instanceBuffer = new THREE.InstancedInterleavedBuffer(array, VEHICLE_INSTANCE_STRIDE).setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.InstancedMesh(makeGeometry(data, instanceBuffer), material, capacity);
    mesh.name = name;
    mesh.count = 0; mesh.visible = false;
    mesh.castShadow = shadow; mesh.receiveShadow = !shadow;
    if (shadow) mesh.layers.set(SHADOW_LAYER);
    mesh.matrixAutoUpdate = false;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    return { mesh, array, instanceBuffer };
  }
  const base = type.name === 'uaz' ? 'life vehicles' : `life vehicles ${type.name}`;
  const far = makeLevel(base, fallback);
  const near = makeLevel(`${base} near`, fallback);
  const caster = makeLevel(`${base} shadow`, fallback, { shadow: true });
  far.mesh.add(caster.mesh, near.mesh); // children[0]: the shadow twin, as every life kind
  let models = null, triangles = { near: 0, far: fallback.triangles };
  const nearDistance = NEAR_DISTANCE[quality] ?? NEAR_DISTANCE.high, nearLevel = quality === 'low' ? 'mid' : 'near';
  const was = new WeakMap(), lists = { near: [], far: [] };
  const split = { distance: nearDistance, enabled: false, was, ...lists }, noEye = { x: Infinity, z: Infinity };
  const box = new THREE.Box3(), point = new THREE.Vector3();
  function fit(level, states, n) {
    for (let i = 0; i < n; i++) writeVehicleInstance(level.array, i, states[i]);
    level.mesh.count = n; level.mesh.visible = n > 0;
    if (!n) return;
    box.makeEmpty();
    for (let i = 0; i < n; i++) box.expandByPoint(point.set(states[i].x, states[i].y, states[i].z));
    box.getCenter(level.mesh.boundingSphere.center);
    level.mesh.boundingSphere.center.y += dims.height / 2;
    level.mesh.boundingSphere.radius = radius + box.getSize(point).length() / 2;
    level.instanceBuffer.needsUpdate = true;
  }
  // Puts prepared geometries in place; the instance buffers live on in them: release only the
  // old vertex data.
  function commit(level, geometry) {
    const old = level.mesh.geometry;
    level.mesh.geometry = geometry;
    for (const name of Object.keys(VEHICLE_INSTANCE_OFFSETS)) old.deleteAttribute(name);
    old.dispose();
  }
  return {
    mesh: far.mesh,
    near: near.mesh,
    caster: caster.mesh,
    capacity,
    type: type.name,
    get triangles() { return triangles; },
    get loaded() { return models !== null; },
    // Blender levels {near, mid, far} (glb.js); the near mesh takes near (high) or mid (low).
    // All three levels switch or none: the geometries are made first, and a failure disposes
    // them, leaves the procedural model in place and throws.
    setModels(levels) {
      if (models || !levels?.far || !levels[nearLevel]) return false;
      const made = [];
      try {
        for (const [level, data] of [[far, levels.far], [caster, levels.far], [near, levels[nearLevel]]]) made.push([level, makeGeometry(data, level.instanceBuffer)]);
      } catch (error) {
        for (const [, geometry] of made) { for (const name of Object.keys(VEHICLE_INSTANCE_OFFSETS)) geometry.deleteAttribute(name); geometry.dispose(); }
        throw error;
      }
      for (const [level, geometry] of made) commit(level, geometry);
      models = levels;
      triangles = { near: levels[nearLevel].triangles, far: levels.far.triangles };
      return true;
    },
    // states: instance states to draw, the first `casters` cast shadows (cull.js); eye {x, z}.
    update(states, casters = states.length, eye = null) {
      const n = Math.min(states.length, capacity), c = Math.min(casters, n);
      const list = states.length > capacity ? states.slice(0, capacity) : states;
      split.enabled = models !== null && eye !== null;
      splitByDistance(list, eye ?? noEye, split);
      fit(near, lists.near, lists.near.length);
      fit(far, lists.far, lists.far.length);
      fit(caster, list, c);
      // The far mesh is the parent: keep it in the scene graph while any level draws.
      far.mesh.visible = n > 0;
    },
    dispose() {
      far.mesh.remove(near.mesh, caster.mesh);
      for (const level of [near, far, caster]) { level.mesh.dispose(); level.mesh.geometry.dispose(); }
      material.dispose();
    },
  };
}

// Headlights of the moving vehicles by the sun height (degrees): off by day, rising through
// sunset, full at night. Pure.
export function headlightGlow(elevation) {
  if (!Number.isFinite(elevation)) return 0;
  const t = Math.min(1, Math.max(0, (8 - elevation) / 10));
  return t * t * (3 - 2 * t);
}

// Per surface class (glb.js SURFACE): roughness, metalness. Old painted steel is a dielectric with
// a soft clear highlight; only chrome is metal; rubber, canvas and the underside are matte.
const SURFACE_LOOK = [
  [.42, 0], [.62, 0], [.88, 0], [.06, 0], [.12, 0], [.28, .85], [.9, 0], [.95, 0], [.22, 0], [.5, 0], [.55, 0], [.3, 0],
  // The parked ones: snow, fresh boards, old grey boards.
  [.8, 0], [.82, 0], [.9, 0],
];
// Surface classes that take the look's gloss (glb.js SURFACE): dark plastic, rubber, canvas, the
// underside and the boards. Their colours are scaled by lifeGain in the winter afternoon; the 4 %
// reflection at full strength lay on them as a grey veil (tyres drew clay grey). Paint, glass,
// chrome, lamps and snow keep their reflection.
export const MATTE = Object.freeze([1, 2, 6, 7, 13, 14]);
// Paint, painted rims and glass: their reflection of the environment and the sun scaled by
// gloss ** PAINT_GLOSS. Their colours under the afternoon are scaled to about .06 (albedo), the
// reflection was not: the sun's highlight washed the UAZ's sunlit side to beige (L 82, h 84 for
// paint L 29, h 128) and the snow in the windows turned them silver. The glass keeps its sky in
// the emissive reflection below (reflectedSky x Fresnel).
export const PAINTED = Object.freeze([0, 10, 3]);
export const PAINT_GLOSS = 2;
// Colour constancy of the paint under a look with a gloss (the winter afternoon), as the village's
// (village/snowFill.js ADAPT_SUN, OWN_CHROMA): the lit paint keeps its luminance and its
// chromaticity is pulled this share towards the paint's own; the low warm sun turned the UAZ's
// green olive yellow (hue 128 -> 92).
export const PAINT_ADAPT = .7, PAINT_CHROMA = .8;
// Window band (m above the ground: lowest and highest glass of the side windows) per type, for the
// cabin seen through the glass: a view ray that leaves the cabin through the far side between these
// heights sees out of the far window; below them it meets the seats and the doors.
export const WINDOW_BAND = Object.freeze({ uaz: [1.4, 1.86], bukhanka: [1.47, 1.93], niva: [1.11, 1.5], truck: [1.47, 1.93], car: [1, 1.42] });
// Share of the outside seen through two panes and the cabin (far windows), and of the horizon sky
// that lights the seats and the inner doors (a dark cabin by day).
export const CABIN = Object.freeze({ far: .05, seat: .03, wall: .006 });
// Distance along a ray component `dir` from `p` to the wall at +-half it heads for. The sign is never
// 0 (an axis-aligned view ray has dir 0 there: sign(0) made the divisor 0 and the cabin undefined).
const JS_OPS = { sgn: v => (v >= 0 ? 1 : -1), mag: v => Math.max(Math.abs(v), 1e-3), mul: (a, b) => a * b, sub: (a, b) => a - b, div: (a, b) => a / b };
const TSL_OPS = { sgn: v => step(0, v).mul(2).sub(1), mag: v => max(abs(v), 1e-3), mul: (a, b) => a.mul(b), sub: (a, b) => a.sub(b), div: (a, b) => a.div(b) };
export function boxExit(p, dir, half, o = JS_OPS) {
  const s = o.sgn(dir);
  return o.div(o.sub(o.mul(s, half), p), o.mul(s, o.mag(dir)));
}
export const GLASS_REFLECT = 1;
const HEAD_GLOW = [1, .86, .62], TAIL_GLOW = [.28, .015, .008];
const SALT = [.36, .345, .32], SNOW = [.78, .8, .84], SLUSH = [.2, .19, .17], TREAD_SNOW = [.5, .52, .56];
// Winter film: at most this much of the paint's colour goes to salt (at the sills and behind the
// wheels), and nothing from this height (m) up: just under the door handles.
export const SALT_MAX = .33;
export const SALT_TOP = Object.freeze({ uaz: 1.0, niva: .82, bukhanka: 1.05, truck: 1.15, car: .8 });

// The life vehicles' material: vertex colours (albedo with baked AO), paint panels in the
// instance's paint, roughness and metal by surface class, glass that reflects the scene's sky,
// tail lamps glowing red while braking; winter: road salt and dirt growing towards the sills and
// behind the wheels, snow dust on low ledges, the snow-bounce fill; lights (0..1, headlightGlow):
// headlights on and tail lamps faint at dusk and night.
export function createVehicleMaterial(type, { albedo = 1, snowFill = 0, gloss = 1, lights = 0 } = {}) {
  const part = attribute('part', 'float'), surface = attribute('surface', 'float');
  const is = id => step(id - .5, part).sub(step(id + .5, part));
  const isS = id => step(id - .5, surface).sub(step(id + .5, surface));
  const material = gloss === 1 ? new THREE.MeshStandardNodeMaterial({ roughness: .5, metalness: 0 })
    : new THREE.MeshPhysicalNodeMaterial({ roughness: .5, metalness: 0 });
  if (gloss !== 1) {
    let matte = float(0), painted = float(0);
    for (const k of MATTE) matte = matte.add(isS(k));
    for (const k of PAINTED) painted = painted.add(isS(k));
    material.specularIntensityNode = mix(mix(float(1), float(gloss ** PAINT_GLOSS), painted), float(gloss), matte);
  }
  const vertexColor = attribute('color', 'vec3');
  // Paint panels: the instance's paint (up to three per type) times the vertex shade.
  const paintIndex = attribute('carWheel', 'vec4').z;
  let paint = vec3(...type.paints[0]);
  type.paints.slice(1, 3).forEach((c, k) => { paint = mix(paint, vec3(...c), step(k + .5, paintIndex)); });
  // Sun-faded, a little uneven: model-fixed noise (it moves with the body), paler on top.
  const p = attribute('vehiclePosition', 'vec3'), n = attribute('vehicleNormal', 'vec3'), pivot = attribute('pivot', 'vec3');
  const wheel = step(PART.wheelFL - .5, part).mul(step(part, PART.wheelRR + .5));
  const blot = mx_noise_float(p.mul(2.3).add(paintIndex.mul(7.1)));
  const fade = max(max(n.y, 0).mul(.08).add(blot.mul(.05)), 0);
  const faded = mix(paint, vec3(dot(paint, vec3(.2126, .7152, .0722))), fade.mul(1.6)).mul(float(1).add(fade));
  const isPaint = is(PART.paint);
  let base = mix(vertexColor, faded.mul(vertexColor), isPaint);
  let rough = float(SURFACE_LOOK[0][0]);
  let metal = float(0);
  SURFACE_LOOK.forEach(([r, m], k) => { if (k) { rough = mix(rough, float(r), isS(k)); if (m) metal = metal.add(isS(k).mul(m)); } });
  rough = rough.add(blot.mul(.06).mul(isPaint));
  const glass = is(PART.glass);
  if (!season.summer) {
    const d = type.dims, wz = d.wheelbase / 2, r = d.wheelRadius;
    // Road salt on the body (model frame: it rides with the car): a sill band with an uneven,
    // streaky upper edge, and splash fans that start at the back of each tyre and spread back and
    // up in spots; at most SALT_MAX of the colour, nothing from SALT_TOP up, none on glass, lamps or wheels.
    const edge = float(r * 1.35).add(mx_noise_float(vec2(p.z.mul(2.2), p.x.mul(.7))).mul(.07))
      .add(max(mx_noise_float(vec2(p.z.mul(17), p.x.mul(3))), 0).mul(.18));
    const sill = float(1).sub(smoothstep(edge.sub(.22), edge, p.y)).mul(mx_noise_float(p.mul(vec3(7, 20, 5))).mul(.25).add(.8));
    const spots = smoothstep(.05, .45, mx_noise_float(p.mul(vec3(13, 21, 9))));
    const fan = z0 => {
      const back = float(z0).sub(p.z); // metres behind the axle
      return smoothstep(-.1, .15, back).mul(float(1).sub(smoothstep(.35, 1.0, back)))
        .mul(float(1).sub(smoothstep(r * 1.1, r * 1.9, p.y.sub(back.mul(.25)))));
    };
    const splash = max(fan(wz), fan(-wz)).mul(mix(float(.3), float(1), spots));
    const top = float(1).sub(smoothstep(SALT_TOP[type.name] - .15, SALT_TOP[type.name], p.y));
    const onLamp = is(PART.head).add(is(PART.lamp));
    const under = isS(7);
    // Not on tyres, rims, snow or boards either (the parked vehicles' wheels are part of the body).
    const bare = float(1).sub(isS(2)).sub(isS(10)).sub(isS(12)).sub(isS(13)).sub(isS(14));
    const film = clamp(mix(max(sill, splash), float(.5), under), 0, 1).mul(top).mul(float(1).sub(glass)).mul(float(1).sub(wheel)).mul(float(1).sub(onLamp)).mul(bare);
    base = mix(base, vec3(...SALT), film.mul(SALT_MAX));
    rough = mix(rough, float(.85), film.mul(.6));
    // Tyres stay rubber: slush in patches only in the tread grooves and on the outer sidewall by the
    // shoulder, snow in some grooves, salt in patches on the rims.
    const radial = vec2(p.y.sub(pivot.y), p.z.sub(pivot.z)).length(), axial = p.x.sub(pivot.x).abs();
    const patch = smoothstep(.1, .5, mx_noise_float(p.sub(pivot).mul(vec3(6, 11, 11)).add(pivot.mul(3.1))));
    const rubber = isS(2).mul(wheel);
    const groove = step(radial, r - .006).mul(step(axial, d.wheelWidth * .3));
    const shoulder = smoothstep(r - .085, r - .06, radial).mul(float(1).sub(smoothstep(r - .03, r - .015, radial))).mul(step(d.wheelWidth * .42, axial));
    base = mix(base, vec3(...SLUSH), rubber.mul(shoulder.add(groove)).mul(patch).mul(.55));
    base = mix(base, vec3(...TREAD_SNOW), rubber.mul(groove).mul(patch).mul(smoothstep(.55, .8, mx_noise_float(p.sub(pivot).mul(23)))).mul(.6));
    const rim = wheel.mul(float(1).sub(isS(2)));
    base = mix(base, vec3(...SALT), rim.mul(patch).mul(.3));
    rough = mix(rough, float(.9), rubber.mul(patch).mul(.5));
    // Snow dust on low ledges facing up (bumpers, sills, steps); not on the wheels.
    const ledge = smoothstep(.75, .95, n.y).mul(float(1).sub(smoothstep(.55, .8, p.y))).mul(mx_noise_float(p.mul(11)).mul(.5).add(.5)).mul(float(1).sub(wheel)).mul(float(1).sub(isS(2)));
    base = mix(base, vec3(...SNOW), ledge.mul(.55));
  }
  material.colorNode = mix(albedo === 1 ? base : base.mul(albedo), vec3(.012, .013, .014), glass);
  material.roughnessNode = rough;
  material.metalnessNode = metal;
  let emissive = vec3(...BRAKE_GLOW).mul(is(PART.lamp)).mul(attribute('carTilt', 'vec4').w);
  if (lights > 0) emissive = emissive.add(vec3(...HEAD_GLOW).mul(3 * lights).mul(is(PART.head))).add(vec3(...TAIL_GLOW).mul(lights).mul(is(PART.lamp)));
  // Glass: the room is dark; the pane reflects the scene's sky and the snow (village/glass.js).
  const toFrag = positionWorld.sub(cameraPosition), view = toFrag.div(max(toFrag.length(), 1e-4));
  const k = float(1).sub(clamp(dot(view.negate(), normalWorld), 0, 1));
  const fresnel = k.mul(k).mul(k).mul(k).mul(.6).add(.06);
  // Under the afternoon the reflection keeps gloss ** GLASS_REFLECT of its strength, so the cabin
  // shows through as in a photo of a van in a sunny snow street (dark panes, the far windows).
  emissive = emissive.add(reflectedSky(reflect(view, normalWorld)).mul(fresnel).mul(.75 * gloss ** GLASS_REFLECT).mul(glass));
  {
    // The cabin through the glass, in the model frame (yaw only): the view ray leaves the cabin box
    // through the far side or end; between the window heights it sees out (the far windows, the
    // scene through two panes), lower it meets the seat backs (a row every .9 m) and the doors.
    const yaw = attribute('carXform', 'vec4').w, c = cos(yaw), sn = sin(yaw);
    const dm = vec3(view.x.mul(c).sub(view.z.mul(sn)), view.y, view.z.mul(c).add(view.x.mul(sn)));
    const d = type.dims, hx = d.width / 2 - .1, hz = d.length / 2 - .2;
    const band = WINDOW_BAND[type.name] ?? [d.height * .62, d.height * .92];
    const tx = boxExit(p.x, dm.x, hx, TSL_OPS), tz = boxExit(p.z, dm.z, hz, TSL_OPS);
    const exitY = p.y.add(dm.y.mul(max(min(tx, tz), 0)));
    const out = smoothstep(band[0] - .03, band[0] + .03, exitY).mul(float(1).sub(smoothstep(band[1] - .08, band[1] - .02, exitY)));
    // Seat backs and head rests half a metre and a metre and a half in: they stand in front of the
    // far windows (backs up to the window foot, two head rests .25 m wide reaching .22 m above it).
    const seatAt = t => {
      const q = p.add(dm.mul(t));
      const back = float(1).sub(smoothstep(band[0] - .02, band[0] + .03, q.y)).mul(smoothstep(band[0] - .7, band[0] - .6, q.y));
      const rest = float(1).sub(smoothstep(band[0] + .19, band[0] + .24, q.y)).mul(float(1).sub(smoothstep(.1, .14, abs(abs(q.x).sub(hx * .52)))));
      return max(back, rest).mul(step(abs(q.z), hz - .3)).mul(step(abs(q.x), hx));
    };
    const seat = max(seatAt(.55), seatAt(1.5));
    const horizon = dot(reflectedSky(vec3(view.x, .05, view.z)), vec3(.2126, .7152, .0722));
    const inside = mix(vec3(CABIN.wall), vec3(CABIN.seat * 1.05, CABIN.seat, CABIN.seat * .9), seat).mul(horizon);
    const cabin = mix(inside, reflectedSky(view).mul(CABIN.far), out.mul(float(1).sub(seat)));
    emissive = emissive.add(cabin.mul(float(1).sub(fresnel)).mul(glass));
  }
  if (!season.summer && snowFill > 0) {
    // Cool bounce from the snow, mostly from below (as the dog's coat), proportional to the paint.
    const bounce = float(1).sub(max(normalWorld.y, 0).mul(.35));
    emissive = emissive.add(base.mul(vec3(...SNOW_FILL.map(v => v * snowFill))).mul(bounce).mul(float(1).sub(glass)));
  }
  material.emissiveNode = emissive;
  if (gloss !== 1) {
    const W = vec3(.2126, .7152, .0722), own = max(dot(faded, W), 1e-4);
    const target = mix(vec3(own), faded, PAINT_CHROMA).mul(dot(output.rgb, W).div(own));
    material.outputNode = vec4(mix(output.rgb, target, isPaint.mul(PAINT_ADAPT)), output.a);
  }
  material.positionNode = vehiclePositionNode();
  material.name = `life vehicle ${type.name} (rig)`;
  return material;
}
