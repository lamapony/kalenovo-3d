# Data sources

Everything in `public/data/` comes from open datasets. The scene does not add
names, landmarks or history that are not in these sources.

## Elevation: Copernicus DEM GLO-30

- Dataset: Copernicus DEM GLO-30 (30 m global DSM), 1 x 1 degree tile **N51 E107**
  (`glo30_N51_E107.tif`, 2400 x 3600 px, 1.5 x 1 arc-second pixels).
- Vertical datum: **EGM2008** geoid; heights are metres above it.
- Licence: free to use under the Copernicus DEM licence. Required attribution
  (also in the page footer):

  > Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved

### How the heightmaps were made

`tools/make_dem.py` samples the tile on a local metric grid centred on the
scene centre in `meta.json` (`x = (lon - centerLon) * metersPerDegLon`,
`z = -(lat - centerLat) * metersPerDegLat`), treating GLO-30 pixels as point
samples (`AREA_OR_POINT=Point`), with scipy `map_coordinates`:

```sh
python3 tools/make_dem.py --dem glo30_N51_E107.tif --meta public/data/meta.json --out public/data
# optional: --check-old <old heightmap.f32> prints the difference to the older 257 grid
# (removed from public/ as unused; restore it with: git show af39398:public/data/heightmap.f32 > /tmp/heightmap.f32)
```

| File | Grid | Area | Spacing | Resampling |
| --- | --- | --- | --- | --- |
| `heightmap-513.u16` (source `data/heightmap-513.f32`) | 513 x 513 | ±1800 m (walkable near tile) | 7.03 m | cubic spline (interpolated, no extra detail beyond ~30 m) |
| `heightmap-far-7500m-257.f32` | 257 x 257 | ±7500 m (horizon ring) | 58.6 m | cubic spline |
| `heightmap.f32`, `heightmap-16bit.png` | 257 x 257 | ±1800 m | 14.1 m | bilinear (older files, never loaded at runtime; removed from `public/data`, kept in git history up to af39398) |

Layout of the `.f32` files (see `dem-info.json`): Float32 little-endian,
row-major, row 0 = north (`z = -half`), column 0 = west (`x = -half`).

The near grid ships as `heightmap-513.u16`: the same layout quantised to uint16
(`height = min + q * step`, step 3.8 mm, max error 1.9 mm) with each row stored as
deltas to the west neighbour, so it gzips to 322 KB instead of 838 KB. make_dem.py
writes the Float32 grid; keep it as `data/heightmap-513.f32` (not shipped) and run
`node tools/encode-heightmap.mjs`, which writes the `.u16` file and the `near.file`
and `near.encoding` entries of `public/data/dem-info.json` (decoder:
`src/heightfield.js`, tested against the Float32 source).

In the scene, heights are taken relative to `meta.centerElev` and multiplied by
`VERTICAL_EXAGGERATION = 1.25` (`src/heightfield.js`), the same factor for the
near tile, the far ring and the ground sampler.

## Map features: OpenStreetMap

`osm.geojson` (roads, waterways, woods, a few buildings). © OpenStreetMap
contributors, licensed under the Open Database License (ODbL). One additional
unnamed `highway: "service"` LineString (`lane: true`, `source: "lane-layout"`)
was added locally for the unmapped N–S dirt lane between Таёжная and Школьная
(lon 107.12256, lat 51.76041–51.75920, ~135 m).

## Forest: ESA WorldCover 2021 and Copernicus Sentinel-2

`forest-map.bin` (gzip, read by `src/forestMap.js`, packed by `tools/make_forest_map.py`):
where trees stand and the share of leafless trees (birch, larch) among them, on 10 m cells over
the walkable tile (+-1.8 km) and 30 m cells out to +-7.5 km, local metres as in the game.
- Tree cover: ESA WorldCover 10 m 2021 v200 (class 10, tree cover), © ESA WorldCover project
  2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
  consortium, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
- Leafless share: Copernicus Sentinel-2 L2A late-autumn scenes (27 Oct 2022, 23 Nov 2022,
  5 Nov 2024, 26 Oct 2025, tile 48UXC, read from the public Element 84 Earth Search catalogue):
  where the pines are still green and birch and larch are bare. Contains modified Copernicus
  Sentinel data 2022-2025.
The OSM wood polygon is no longer used for trees.

## Building footprints: GlobalBuildingAtlas

`buildings-gba.geojson`. GlobalBuildingAtlas (Technical University of Munich),
CC BY-NC 4.0 (non-commercial use, https://creativecommons.org/licenses/by-nc/4.0/).
Dataset: https://github.com/zhu-xlab/GlobalBuildingAtlas. OSM buildings take
precedence where both overlap. The GeoJSON carries the same notice in its
top-level `attribution` and `license` members.

## Sun position

Not data, but derived: `src/sun.js` computes the sun direction for
25 November 2025, 14:00 local time (UTC+8) at the scene centre with the NOAA
solar position algorithm (elevation about 15°, azimuth about 200°).
`?tod=sunset` uses 16:20 the same day (about 3° high, azimuth about 230°).
`?tod=night` uses 21:00; its moonlight direction is artistic (azimuth 130°,
32° high), not a lunar ephemeris.

## Lighting and textures (art assets, not data about the village)

- Image-based lighting: **Stierberg Sunrise** HDRI by Grzegorz Wronkowski,
  Poly Haven, CC0 1.0. https://polyhaven.com/a/stierberg_sunrise
  File `public/env/stierberg_sunrise_512.hdr` (the 1K download box-filtered to 512x256); details in `public/env/CREDITS.md`.
- Ground textures (Poly Haven, CC0 1.0), in `public/textures/terrain/`,
  details in `public/textures/terrain/CREDITS.md`:
  **Snow 02** (Rob Tuytel, https://polyhaven.com/a/snow_02),
  **Withered Grass** (Charlotte Baglioni, https://polyhaven.com/a/withered_grass),
  **Rock Ground 02** (Rob Tuytel, https://polyhaven.com/a/rock_ground_02),
  **Rocky Trail** and **Sparse Grass** (Amal Kumar, https://polyhaven.com/a/rocky_trail,
  https://polyhaven.com/a/sparse_grass).
- Village textures (houses, roofs, fences, roads, bark), CC0 1.0, in
  `public/textures/<set>/`, per-folder sources in `public/textures/CREDITS.md`:
  Poly Haven **Rough Wood**, **Wood Planks Grey**, **Corrugated Iron**,
  **Asbestos Sheet 02**, **Pine Bark**; ambientCG **PaintedWood009C**,
  **Snow010A**, **Snow013**, **Snow011**, **Bricks097**.

## Procedural village (not data about the village)

Footprints from OSM and GlobalBuildingAtlas are split into plots along the
street (`src/village/plan.js`). Each plot gets a generic log or plank house,
outbuildings, fences, trees and power poles from a fixed random seed. House
styles, fences, sheds and trees are illustrative only: they do not record how
any real house or yard in Kalenovo looks. Generic houses are not built inside
the main-street passport plots (below).

## Main street passports: улица Толстихина

`data/main-street-houses.json`: one passport per house or plot along улица
Толстихина (house size, wall material and colour, roof shape/material/colour,
windows, наличники, shutters, fence and gate, outbuildings). Source: own
observation of public street imagery (August 2021), satellite imagery where
there is no street imagery, and the owner for the family house
(`tolstikhina-45`, «Толстихина, 45»). Only derived parameters are stored; no
image, crop or derivative of the imagery is redistributed in this repository.
Positions are approximate: phase B re-anchored them on the imagery camera
positions and, for the houses checked against the photos, measured the facade
distance from the ground line against the horizon (camera about 2.5 m up), so
expect errors of a metre or two (several metres for satellite passports).
The street itself follows the same camera positions: `centreline` in that file is
the lateral offset of each imagery capture position from the OSM way (position
metadata only), smoothed and shifted 0.5 m south (the capture car drove on the
north half), and replaces the OSM way of улица Толстихина between its ends
(`src/village/street.js`). The OSM way sits up to 4 m off that track.
`sidewalkEnds` marks the observed east stretch (imagery east002 to east042) with a
concrete curb, a walkway and black metal railing sections on the south side; where the
railing breaks (at gates, drives and now and then) is generic, not observed.
Colours are medians of photo pixels under overcast light, not paint codes.
The houses are rebuilt with a procedural kit (`src/village/kit/`); details the
photos do not show (backs of houses, yards, interiors) are generic. The yards behind
and beside the passport houses (vegetable beds, banyas, sheds, woodpiles,
greenhouses, outhouses, garden trees, fences between and behind plots) and the
trodden ground, gravel drives and tilled soil are seeded generic content
(`src/village/kit/yard.js`, `groundMask.js`): illustrative, not observed.

## Школьная–Таёжная lane (unnamed dirt lane)

`data/shkolnaya-tayozhnaya-lane.json` (pure layout in `src/village/lane.js`,
builder in `src/village/laneBuild.js`): derived parameters for the unnamed N–S
dirt lane connecting Таёжная (`way/327960009`) and Школьная (`way/327960005`)
at lon 107.12256 (~135 m, ±10 m E–W uncertainty) and the objects visible near
its northern ~60 m mouth and southern vista (palisades, houses, outbuildings,
spruce, yield sign, poles, concrete pit cover, sand pile). No imagery is stored
or redistributed in the repository, no house-number plates are encoded, and the
southern ~85 m without close coverage is kept to palisades and generic set-back
yards.

CC0 needs no attribution; the footer credits Poly Haven and ambientCG anyway.
The main-street kit adds no texture files: roofing (wave slate, profiled sheet,
metal tile, standing seam, soft tile), chain-link, concrete panels and roller
shutters are procedural TSL on top of the existing CC0 sets.
The sky, clouds, fog and colour grade are procedural (`src/atmosphere.js`,
`src/post.js`).
