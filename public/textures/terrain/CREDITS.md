# Terrain texture credits

All maps are the 1K JPG downloads from Poly Haven (the two added for the main street and
Muddy Tracks re-encoded to JPEG quality 84, otherwise unmodified; all Huffman tables
then optimised losslessly with `jpegtran -optimize -copy none`, same decoded pixels), then
re-encoded from those JPGs to WebP with `cwebp -m 6 -metadata none`: albedo and `_disp`
quality 82 (Rock Ground 02 and Sparse Grass albedo with `-sharp_yuv`), normal maps quality 90
with `-sharp_yuv`. Licence:
CC0 1.0 (public domain), https://polyhaven.com/license

| Files | Asset | Author | Real tile size | Source |
| --- | --- | --- | --- | --- |
| `snow_02_diff_1k.webp`, `snow_02_nor_gl_1k.webp` | Snow 02 | Rob Tuytel | 2 m | https://polyhaven.com/a/snow_02 |
| `withered_grass_diff_1k.webp`, `withered_grass_nor_gl_1k.webp` | Withered Grass | Charlotte Baglioni | 2 m | https://polyhaven.com/a/withered_grass |
| `rock_ground_02_diff_1k.webp`, `rock_ground_02_nor_gl_1k.webp` | Rock Ground 02 | Rob Tuytel | 3 m | https://polyhaven.com/a/rock_ground_02 |
| `rocky_trail_diff_1k.webp`, `rocky_trail_nor_gl_1k.webp` | Rocky Trail | Amal Kumar | 2 m | https://polyhaven.com/a/rocky_trail |
| `sparse_grass_diff_1k.webp`, `sparse_grass_nor_gl_1k.webp` | Sparse Grass | Amal Kumar | 2 m | https://polyhaven.com/a/sparse_grass |
| `muddy_tracks_diff_1k.webp`, `muddy_tracks_nor_gl_1k.webp`, `muddy_tracks_disp_1k.webp` | Muddy Tracks | Amal Kumar | 2.25 m | https://polyhaven.com/a/muddy_tracks |

`_diff` is sRGB albedo, `_nor_gl` an OpenGL-convention (Y+) tangent-space
normal map. `src/terrainMaterial.js` projects them on world XZ and rescales
the albedo to winter values (snow about 0.82, frozen grass darker).

Rocky Trail is the trodden dirt, gravel drives and dirt roads of the village (both
seasons); Sparse Grass is the patchy summer grass (`?season=summer`, loaded only then).
Muddy Tracks is the summer main street (`src/paths.js`, summer only): laid in road
coordinates with stochastic hex tiling (`src/hexTile.js`), its brightness on the
calibrated mud colour, `_disp` (greyscale height, re-encoded) marks the wet lows.
