// Vehicles of the life layer: lane pilots plus their pose on the drawn ground, as flat instance
// states for vehicles/mesh.js. Pure, no three.js. The first vehicle starts on the main street
// 40..90 m ahead of the start view (the seed picks the side and the spot); freeze (seconds) runs the
// simulation to that time on the first update, with the obstacles of that moment, then holds it.
import { createLanePilot, startAhead, seededStart } from './lanePilot.js';
import { MAIN_STREET } from '../graph/laneGraph.js';
import { groundPose, smoothPose, inFootprint } from '../vehicles/pose.js';
import { VEHICLE_DIMS } from '../vehicles/model.js';

const TAU = Math.PI * 2;

// view: {x, z, fx, fz} start viewpoint and unit view direction; ground(x, z): the drawn surface.
export function createTraffic({ graph, ground = () => 0, seed = 1, count = 1, view = null, freeze = null, street = MAIN_STREET } = {}) {
  const vehicles = [];
  for (let i = 0; i < count; i++) {
    const s = seed + i * 7919;
    const start = (view && startAhead(graph, view, s, { name: street })) || seededStart(graph, s);
    vehicles.push({ pilot: createLanePilot(graph, { seed: s, start }), pose: null, instance: {} });
  }
  let frozen = false;

  function refresh(dt, snap) {
    for (const v of vehicles) {
      const s = v.pilot.state;
      v.pose = smoothPose(snap ? null : v.pose, groundPose(ground, s.x, s.z, s.heading), dt);
      Object.assign(v.instance, {
        x: s.x, y: v.pose.y, z: s.z, yaw: s.heading, pitch: v.pose.pitch, roll: v.pose.roll, scale: 1,
        brake: s.braking ? 1 : 0, spin: (s.odometer / VEHICLE_DIMS.wheelRadius) % TAU, steer: s.steer,
      });
    }
  }
  refresh(0, true);

  return {
    vehicles,
    get instances() { return vehicles.map(v => v.instance); },
    // obstacles: [{x, z, r}] (the player).
    update(dt, obstacles = []) {
      if (freeze !== null) {
        if (!frozen) { for (const v of vehicles) v.pilot.fastForward(freeze, obstacles); refresh(0, true); frozen = true; }
        return this.instances;
      }
      for (const v of vehicles) v.pilot.advance(dt, obstacles);
      refresh(dt, false);
      return this.instances;
    },
    // Inside a vehicle footprint grown by margin (the player's radius).
    blocked(x, z, margin = 0) { return vehicles.some(v => inFootprint(x, z, v.pilot.state, margin)); },
  };
}
