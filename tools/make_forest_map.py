"""Packs the real forest map into public/data/forest-map.bin (read by src/forestMap.js).

Inputs: two PNGs made from ESA WorldCover 2021 (CC BY 4.0, tree cover) and Copernicus Sentinel-2
late-autumn scenes (leafless share: birch and larch are bare when the pines are still green),
north up, centred on the scene centre, local metres as in the game (x east, z south):
  near: 360 x 360 cells of 10 m (+-1.8 km), far: 500 x 500 cells of 30 m (+-7.5 km).
  R = trees 0 or 255, G = share of leafless trees 0..255.

Output (gzip of): 'KFOR', version 1, layer count, then per layer the header
  uint16 n, uint16 cell m, uint16 half size m, uint8 levels
followed by all headers' cells, row 0 = north (z = -half + (row + .5) * cell), one byte per cell:
  0 = no trees, 1..levels = trees, leafless share (v - 1) / (levels - 1).
The far layer keeps 4 leafless levels (its 30 m cells mix stands anyway), the near layer 8.

Usage: python3 tools/make_forest_map.py forest-near.png forest-far.png [public/data/forest-map.bin]
"""
import gzip
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

LAYERS = [("near", 1800, 10, 8), ("far", 7500, 30, 4)]


def layer(path, half, cell, levels):
    a = np.asarray(Image.open(path).convert("RGB"))
    n = int(round(2 * half / cell))
    assert a.shape[:2] == (n, n), f"{path}: expected {n} x {n}, got {a.shape[:2]}"
    trees = a[..., 0] > 127
    share = np.round(a[..., 1] / 255 * (levels - 1))
    return n, np.where(trees, 1 + share, 0).astype(np.uint8)


def main():
    near, far, out = (sys.argv[1:] + ["public/data/forest-map.bin"])[:3]
    head, body = [b"KFOR", struct.pack("<BB", 1, len(LAYERS))], []
    for (name, half, cell, levels), path in zip(LAYERS, (near, far)):
        n, v = layer(path, half, cell, levels)
        head.append(struct.pack("<HHHB", n, cell, half, levels))
        body.append(v.tobytes())
        print(f"{name}: {n} x {n} cells of {cell} m, trees {np.mean(v > 0):.1%}, leafless share in trees {np.mean((v[v > 0] - 1) / (levels - 1)):.1%}")
    # mtime 0: the same inputs give the same bytes.
    data = gzip.compress(b"".join(head + body), compresslevel=9, mtime=0)
    Path(out).write_bytes(data)
    print(f"{out}: {len(data)} bytes")


if __name__ == "__main__":
    main()
