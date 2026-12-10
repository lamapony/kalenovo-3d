# Texture credits

All textures are CC0 1.0 (public domain dedication). Downloaded as 1K JPG
(colour, OpenGL normal, roughness), then re-encoded to JPEG quality 84 to keep
the folder small (brick downscaled to 512 px). The roof-only sets `metal/` and
`slate/` are downscaled to 512 px (2x2 box filter, linear light for colour, then
JPEG quality 95): roofs are seen from 5 m and more, where the 1K level is not
sampled. All maps were then re-encoded from those JPGs to WebP with
`cwebp -m 6 -metadata none`: colour and roughness quality 82 (`brick` and `snow`
colour with `-sharp_yuv`), normal maps quality 90 with `-sharp_yuv`. No other changes.

| Folder | Source asset | URL | Licence |
| --- | --- | --- | --- |
| `logs/` | Poly Haven, "Rough Wood" (`rough_wood`) | https://polyhaven.com/a/rough_wood | CC0 |
| `planks/` | Poly Haven, "Wood Planks Grey" (`wood_planks_grey`) | https://polyhaven.com/a/wood_planks_grey | CC0 |
| `painted/` | ambientCG, `PaintedWood009C` | https://ambientcg.com/view?id=PaintedWood009C | CC0 |
| `metal/` | Poly Haven, "Corrugated Iron" (`corrugated_iron`) | https://polyhaven.com/a/corrugated_iron | CC0 |
| `slate/` | Poly Haven, "Asbestos Sheet 02" (`asbestos_sheet_02`) | https://polyhaven.com/a/asbestos_sheet_02 | CC0 |
| `snow/` | ambientCG, `Snow010A` | https://ambientcg.com/view?id=Snow010A | CC0 |
| `road/` | ambientCG, `Snow013` | https://ambientcg.com/view?id=Snow013 | CC0 |
| `ruts/` | ambientCG, `Snow011` | https://ambientcg.com/view?id=Snow011 | CC0 |
| `bark/` | Poly Haven, "Pine Bark" (`pine_bark`) | https://polyhaven.com/a/pine_bark | CC0 |
| `brick/` | ambientCG, `Bricks097` | https://ambientcg.com/view?id=Bricks097 | CC0 |

Licence texts: https://polyhaven.com/license and https://docs.ambientcg.com/license/
(both CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/).
Attribution is not required; it is recorded here for provenance.

Main-street house kit (`src/village/kit/`): no new files. It reuses the sets
above (`logs`, `painted`, `slate` for slate grime, `planks`, `brick`) and draws
the profiled sheet, metal tile, standing seam, soft tile, corrugated sheet,
chain-link, concrete panel and roller-shutter patterns procedurally in TSL.
