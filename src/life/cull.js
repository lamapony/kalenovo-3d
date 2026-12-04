// Distance culling of life instances (people, animals, vehicles). Pure, no three.js.
// Every life kind is one InstancedMesh, and three draws it in every pass whose camera sees its
// bounding sphere (beauty, AO pre-pass, each shadow cascade). With the sphere around all actors
// (up to 270 m away) every kind was drawn in every shadow cascade. Only instances within `draw`
// metres of the eye are drawn, and only those within `shadow` metres cast shadows; the casters
// come first, so the shadow twin (instanced.js) draws the first `casters` instances of the same
// buffer and far cascades cull it when no instance of the kind is near.

// Draw distances sit just beyond the despawn radii (actors 270 m, vehicles 350 m; both leave only
// outside the view), so nothing vanishes in view while the camera stands; a figure walked away
// from goes at 280 m (about 5 px tall). Shadows: within 120 m (a person there is about 12 px
// tall at the default FOV; at 80 m the long winter shadows of figures beyond were missed).
export const ACTOR_DRAW_DISTANCE = 280;
export const VEHICLE_DRAW_DISTANCE = 360;
export const SHADOW_DISTANCE = 120;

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
