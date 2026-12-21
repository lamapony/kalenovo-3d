// Marker rule of 'markers' animal geometry (animals/mesh.js): a coat marker vertex (red -1)
// interpolated with a real colour inside one triangle turns into a bright stray colour on the GPU,
// so every triangle has 0 or 3 marker vertices. -> number of mixed triangles.
export function markerViolations(g) {
  let bad = 0;
  for (let t = 0; t < g.triangles; t++) {
    let m = 0;
    for (let k = 0; k < 3; k++) if (g.color[(t * 3 + k) * 3] < -.5) m++;
    if (m !== 0 && m !== 3) bad++;
  }
  return bad;
}
