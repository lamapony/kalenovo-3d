// Life vehicle types: dimensions, footprint (blockers, gaps, turn planning: the body plus a little
// air), paints (linear RGB; PART.paint vertices take one by the instance's paint index) and the
// geometry builder. Pure, no three.js. The UAZ keeps its own vertex colours (no paint parts).
import { buildUazGeometry, hexToLinear, VEHICLE_DIMS } from './model.js';
import { buildNivaGeometry, NIVA_DIMS } from './niva.js';
import { buildBukhankaGeometry, BUKHANKA_DIMS } from './bukhanka.js';

const footprint = d => Object.freeze({ halfLength: Math.round((d.length / 2 + .15) * 100) / 100, halfWidth: Math.round((d.width / 2 + .1) * 100) / 100 });
const paints = list => Object.freeze(list.map(hexToLinear));

export const VEHICLE_TYPES = Object.freeze([
  Object.freeze({ name: 'uaz', dims: VEHICLE_DIMS, footprint: footprint(VEHICLE_DIMS), paints: paints(['#3b4a2d']), build: buildUazGeometry }),
  // Worn beige, light blue, faded red.
  Object.freeze({ name: 'niva', dims: NIVA_DIMS, footprint: footprint(NIVA_DIMS), paints: paints(['#a39270', '#7890a0', '#7a352b']), build: buildNivaGeometry }),
  // Army green, faded orange, cream.
  Object.freeze({ name: 'bukhanka', dims: BUKHANKA_DIMS, footprint: footprint(BUKHANKA_DIMS), paints: paints(['#46553a', '#9a6640', '#bdb596']), build: buildBukhankaGeometry }),
]);
export const typeByName = name => VEHICLE_TYPES.find(t => t.name === name);
