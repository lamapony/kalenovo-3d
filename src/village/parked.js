// The parked vehicles of the main-street passports (layout.js carPlacements): the UAZ-3303 flatbed of
// tolstikhina-n-1944 and the silver liftback of tolstikhina-n-2343, at their places with the
// passport's colour and angle. Drawn with the life vehicles' mesh and material (life/vehicles/
// mesh.js: near model within 40 m, the phone's within 20 m, far beyond, shadow twin within
// SHADOW_RANGE, frustum culled); one mesh per vehicle (capacity 1, its own paint). Until the
// Blender models (public/models/parked.glb, tools/blender/vehicles.py --parked) have loaded, and
// if loading fails, they are the old boxes (buildParkedBoxes, as village/kit/cars.js drew them).
// Their collision rects stay in the house layout.
import * as THREE from 'three/webgpu';
import { createVehicleMesh } from '../life/vehicles/mesh.js';
import { createBuilder, hexToLinear, PART } from '../life/vehicles/model.js';
import { groundPose } from '../life/vehicles/pose.js';

// Must match tools/blender/vehicles.py TRUCK / CAR (passport length and width).
export const PARKED_DIMS = Object.freeze({
  truck: Object.freeze({ length: 4.46, width: 2.04, height: 2.2, wheelbase: 2.3, track: 1.44, wheelRadius: .39, wheelWidth: .24, clearance: .22, axles: [1.15, -1.15] }),
  car: Object.freeze({ length: 4.4, width: 1.75, height: 1.49, wheelbase: 2.7, track: 1.5, wheelRadius: .31, wheelWidth: .2, clearance: .14, axles: [1.35, -1.35] }),
});
export const SHADOW_RANGE = 120;
// Winter: the tyres stand a little in the snow.
export const SNOW_SINK = .03;

// Pure: the old boxes (village/kit/cars.js) in the vehicle vertex layout; painted parts take the
// passport colour from the instance paint.
export function buildParkedBoxes(kind) {
  const b = createBuilder(), white = [1, 1, 1], dark = [.03, .03, .03], glass = [.02, .025, .03], wood = hexToLinear('#8a7354');
  const tyre = { tyre: [.02, .02, .02], hub: [.12, .12, .12], hubDark: [.05, .05, .05] };
  const box = (w, h, l, x, y, z, colour) => b.box([x - w / 2, y - h / 2, z - l / 2], [x + w / 2, y + h / 2, z + l / 2], colour);
  if (kind === 'truck') {
    // UAZ-3303: a forward-control cab, a plank bed with the floor at 1.04 m, two axles.
    const d = PARKED_DIMS.truck, W = d.width, L = d.length, zf = d.wheelbase / 2, cabBack = zf - .55;
    b.set(PART.paint);
    box(1.95, 1.5, L / 2 - cabBack, 0, 1.31, (L / 2 + cabBack) / 2, white);
    b.set(PART.glass);
    box(1.7, .45, .05, 0, 1.65, L / 2 - .3, glass);
    b.set(PART.body);
    box(1.0, .2, L - .4, 0, .75, -.1, dark);
    const bz0 = -L / 2 + .02, bz1 = cabBack - .08, bl = bz1 - bz0, bz = (bz0 + bz1) / 2;
    box(W, .08, bl, 0, 1.0, bz, wood);
    for (const s of [-1, 1]) {
      box(.04, .46, bl, s * (W / 2 - .02), 1.28, bz, wood);
      for (let k = 0; k < 2; k++) box(.03, .22, bl - .3, s * (W / 2 - .01), 1.72 + k * .27, bz, wood);
    }
    box(W, .46, .04, 0, 1.28, bz0, wood);
    for (const z of [zf, -zf]) for (const s of [-1, 1]) b.wheel([s * d.track / 2, d.wheelRadius, z], d.wheelRadius, d.wheelWidth, 'x', s, { segments: 12, colours: tyre });
  } else {
    const W = 1.72, L = 4.4;
    b.set(PART.paint);
    box(W, .62, L, 0, .62, 0, white);
    box(W - .04, .12, L - .5, 0, .99, -.1, white);
    box(W - .16, .06, 1.9, 0, 1.43, -.25, white);
    b.set(PART.glass);
    box(W - .14, .36, 2.1, 0, 1.23, -.22, glass);
    b.set(PART.body);
    box(W + .02, .16, .12, 0, .42, L / 2 - .02, dark); box(W + .02, .16, .12, 0, .42, -L / 2 + .02, dark);
    b.set(PART.head); for (const s of [-1, 1]) box(.3, .1, .03, s * .6, .78, L / 2 + .005, hexToLinear('#e8e2d0'));
    b.set(PART.lamp); for (const s of [-1, 1]) box(.25, .14, .03, s * .65, .82, -L / 2 - .005, hexToLinear('#8a1d1d'));
    b.set(PART.body);
    for (const z of [L / 2 - .85, -L / 2 + .8]) for (const s of [-1, 1]) b.wheel([s * (W / 2 - .1), .31, z], .31, .2, 'x', s, { segments: 12, colours: tyre });
  }
  return b.build();
}

// Pure: instance state of a placement {vehicle, x, z, angle} on the ground (four wheel contacts).
export function parkedState(c, ground, { winter = true } = {}) {
  const d = PARKED_DIMS[c.vehicle === 'truck' ? 'truck' : 'car'], yaw = -c.angle;
  const pose = groundPose(ground, c.x, c.z, yaw, { wheelbase: d.wheelbase, track: d.track });
  return { x: c.x, y: pose.y - (winter ? SNOW_SINK : 0), z: c.z, yaw, pitch: pose.pitch, roll: pose.roll, scale: 1, brake: 0, spin: 0, steer: 0, paint: 0 };
}

// placements: plot.cars of the main-street layout; ground(x, z) the drawn ground.
export function createParkedVehicles({ placements, ground, quality = 'high', albedo = 1, snowFill = 0, gloss = 1, winter = true }) {
  const group = new THREE.Group();
  group.name = 'parked vehicles';
  const items = placements.map(c => {
    const kind = c.vehicle === 'truck' ? 'truck' : 'car';
    const type = { name: kind, dims: PARKED_DIMS[kind], paints: [hexToLinear(c.color ?? (kind === 'truck' ? '#4f5a3a' : '#b4b7b9'))], build: () => buildParkedBoxes(kind) };
    const mesh = createVehicleMesh({ type, capacity: 1, albedo, snowFill, gloss, lights: 0, quality });
    mesh.mesh.name = `parked ${kind}`;
    group.add(mesh.mesh);
    return { kind, type, mesh, state: parkedState(c, ground, { winter }) };
  });
  const list = [];
  let disposed = false;
  return {
    group,
    get count() { return items.length; },
    get loaded() { return items.length > 0 && items.every(i => i.mesh.loaded); },
    // eye: the view camera's position; shadow twins only within SHADOW_RANGE.
    update(eye) {
      for (const item of items) {
        list[0] = item.state;
        const near = Math.hypot(item.state.x - eye.x, item.state.z - eye.z) <= SHADOW_RANGE;
        item.mesh.update(list, near ? 1 : 0, eye);
      }
    },
    // After the first frame: fetch and swap in the Blender models; any failure keeps the boxes.
    async load(url, fetchImpl = globalThis.fetch) {
      if (!items.length || disposed) return false;
      const { glbToParkedGeometries } = await import('../life/vehicles/glb.js');
      const response = await fetchImpl(url, { priority: 'low' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      if (disposed) return false; // released while loading: nothing to swap into
      const models = glbToParkedGeometries(buffer, items.map(i => i.type), { winter, onError: (error, name) => console.warn(`Kalenovo: parked ${name} stays a box (${error.message})`) });
      for (const item of items) {
        const m = models[item.kind];
        if (m) item.mesh.setModels({ near: m.near, mid: m.near, far: m.far });
      }
      return true;
    },
    get disposed() { return disposed; },
    // Idempotent; a load still pending afterwards swaps nothing in.
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const item of items) { group.remove(item.mesh.mesh); item.mesh.dispose(); }
    },
  };
}
