// Texture file names, pure (no three.js): shared by the loaders (src/textures.js,
// src/terrainMaterial.js) and by entry.js, which prefetches them with the data (prefetch.js).

// Village PBR sets public/textures/<name>/{color,normal,rough}.webp (textures.js textureSet);
// every set is used in both seasons.
export const VILLAGE_SETS = ['bark', 'brick', 'logs', 'metal', 'painted', 'planks', 'road', 'ruts', 'slate', 'snow'];
export const VILLAGE_MAPS = ['color', 'normal', 'rough'];
export const villageTexturePath = (name, map) => `textures/${name}/${map}.webp`;

// Poly Haven ground sets in public/textures/terrain (terrainMaterial.js adds tile sizes and mean albedo).
export const TERRAIN_SETS = {
  snow: { file: 'snow_02' },
  grass: { file: 'withered_grass' },
  rock: { file: 'rock_ground_02' },
  trail: { file: 'rocky_trail', summerOnly: true },
  sgrass: { file: 'sparse_grass', summerOnly: true },
  mud: { file: 'muddy_tracks', summerOnly: true, disp: true },
};
export const terrainTexturePath = file => `textures/terrain/${file}`;
export const terrainMapFiles = set => [`${set.file}_diff_1k.webp`, `${set.file}_nor_gl_1k.webp`, ...(set.disp ? [`${set.file}_disp_1k.webp`] : [])];

// Approximate bytes of all maps for a season (only the weight on the loading bar).
export const TEXTURE_BYTES = { winter: 6.45e6, summer: 8.74e6 };

// Every map the scene loads for the season, relative to the base URL.
export function textureFiles({ summer = false } = {}) {
  const files = [];
  for (const set of Object.values(TERRAIN_SETS)) {
    if (set.summerOnly && !summer) continue;
    for (const file of terrainMapFiles(set)) files.push(terrainTexturePath(file));
  }
  for (const name of VILLAGE_SETS) for (const map of VILLAGE_MAPS) files.push(villageTexturePath(name, map));
  return files;
}
