// Distance culling of life instances (people, animals, vehicles). Pure, no three.js.
// Every life kind is one InstancedMesh, and three draws it in every pass whose camera sees its
// bounding sphere (beauty, AO pre-pass, each shadow cascade). With the sphere around all actors
// (up to 270 m away) every kind was drawn in every pass. Only instances within `draw` metres of
// the eye are drawn, and only those within `shadow` metres cast shadows (a 1.7 m figure 80 m
// away throws a shadow of a few texels in the far cascades); the casters come first, so the
// shadow caster draws the first `casters` instances of the same buffer.

// Actors are drawn within 200 m of the camera (a person there is about 7 px tall at 1072 px and
// the default FOV); vehicles are larger and drive faster, so they keep the shadow far distance.
export const ACTOR_DRAW_DISTANCE = 200;
export const VEHICLE_DRAW_DISTANCE = 320;
export const SHADOW_DISTANCE = 80;

// states: instance states with x, z (scale 0: never drawn); eye: {x, z}; out: reused result.
// Returns out with list (drawn states: casters first, each band in input order) and casters.
export function cullInstances(states, eye, { draw = ACTOR_DRAW_DISTANCE, shadow = SHADOW_DISTANCE } = {}, out = { list: [], casters: 0 }) {
  const list = out.list;
  list.length = 0;
  const d2 = draw * draw, s2 = Math.min(shadow, draw) ** 2;
  for (const s of states) if ((s.scale ?? 1) > 0 && distance2(s, eye) <= s2) list.push(s);
  out.casters = list.length;
  for (const s of states) {
    if ((s.scale ?? 1) <= 0) continue;
    const d = distance2(s, eye);
    if (d > s2 && d <= d2) list.push(s);
  }
  return out;
}

function distance2(s, eye) { const dx = s.x - eye.x, dz = s.z - eye.z; return dx * dx + dz * dz; }
