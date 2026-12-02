// Shadow-only merge of opaque village meshes. In a shadow pass three replaces every
// material by one shadow material and keeps from the original only what changes depth:
// side (or shadowSide), alphaTest, masks, position/depth nodes, transparency. Meshes whose
// materials have none of those besides `side` render identical depth, so a tile's casters
// can be drawn as one position-only mesh per side instead of one draw per material.

// Layer of the merged shadow casters: the shadow cameras render it, the view camera does not.
export const SHADOW_LAYER = 1;

// Shadow-relevant key of a material, or null when the material must cast on its own.
export function shadowMergeKey(material) {
  const node = k => material[k] && material[k].isNode;
  if (material.transparent || material.alphaTest > 0 || material.shadowSide != null || material.alphaMap
    || material.displacementMap || node('positionNode') || node('castShadowPositionNode') || node('castShadowNode')
    || node('maskNode') || node('maskShadowNode') || node('depthNode')) return null;
  return `side${material.side}`;
}

// Concatenate the vertex arrays of several indexed parts (same attribute names, item sizes in
// `sizes`) and their indices, offset into the merged vertex range. Returns the merged arrays and
// each part's range in the merged index (draw range start/count).
export function mergeParts(parts, sizes) {
  const names = Object.keys(sizes);
  let vertices = 0, indices = 0;
  for (const p of parts) { vertices += p.attributes[names[0]].length / sizes[names[0]]; indices += p.index.length; }
  const attributes = Object.fromEntries(names.map(n => [n, new Float32Array(vertices * sizes[n])]));
  const index = new Uint32Array(indices), ranges = [];
  let v = 0, i = 0;
  for (const p of parts) {
    for (const n of names) attributes[n].set(p.attributes[n], v * sizes[n]);
    for (let k = 0; k < p.index.length; k++) index[i + k] = p.index[k] + v;
    ranges.push({ start: i, count: p.index.length });
    v += p.attributes[names[0]].length / sizes[names[0]]; i += p.index.length;
  }
  return { attributes, index, ranges };
}
