#!/usr/bin/env python3
"""The ground under a part of the country as small static files, from TNO's GeoTOP (open data, CC0).

GeoTOP is a grid of blocks of 100 x 100 x 0.5 m with, per block, the probability of each kind of soil. This writes one
gzipped file per square kilometre (10 x 10 columns) and an index.json; src/ground/tiles.ts reads them.

    make-tiles.py <folder with geotop_<variable>.nc> <out folder> <x0> <y0> <x1> <y1> [--margin 2.7 --margin-share 80]

x and y are RD New (EPSG:28992) in kilometres. Needs numpy and netCDF4. The .nc files hold the variables lithok, strat and
kans_1 ... kans_3 of https://www.dinodata.nl/opendap/GeoTOP/geotop.nc on its own axes x, y, z.

A file, before gzip (little-endian):
    4 bytes   'GRD1'
    int16     top of the grid, in half metres NAP (the upper side of the first layer)
    uint8     layers, each half a metre, downwards
    uint8     0
    100 x 3   uint8 per column, row by row from the south-west: surface, first sand of at least 2 m, first such sand of the
              Pleistocene (the sand piles stand on in the west), each its upper side in layers under the top; 255 = none
    then per kind of soil (fill, peat, clay, sandy clay or loam) and per column its layers from the top down, two to a byte
    (the first in the high half): the probability in fifteenths. What is left over is sand, gravel or shells. Above the
    surface a column repeats its top block.
"""
import argparse, gzip, json, os
import numpy as np
import netCDF4

MISSING, NONE = -127, None
BELOW_SAND = 16        # keep 8 m under the deep sand
MAX_DEEP = 90          # and 45 m under a column's own surface at most
MAX_LAYERS = 250


def first_run(mask, n):
    """index from the top of the first n in a row, or None"""
    c = 0
    for i, b in enumerate(mask):
        c = c + 1 if b else 0
        if c == n:
            return i - n + 1
    return None


def column(lith, strat):
    """surface, first sand, first Pleistocene sand (all int half metres NAP) and the index of the top block"""
    has = np.nonzero(lith != MISSING)[0]
    if not len(has):
        return None
    top = int(has[-1])
    l, s = lith[has[0]:top + 1][::-1], strat[has[0]:top + 1][::-1]
    sand = (l >= 5) & (l <= 9)
    old = (s >= 3000) & (s < 6000) & (s != 4055)
    nap = lambda k: NONE if k is None else top + 1 - k - 100
    return nap(0), nap(first_run(sand, 4)), nap(first_run(sand & old, 4)), top, int(has[0])


def tile(v, ix, iy):
    lith, strat = v['lithok'][ix:ix + 10, iy:iy + 10, :], v['strat'][ix:ix + 10, iy:iy + 10, :]
    if lith.shape[:2] != (10, 10):
        return None
    cols = [column(lith[i, j], strat[i, j]) for j in range(10) for i in range(10)]
    known = [c for c in cols if c]
    if not known:
        return None
    top = max(c[0] for c in known)
    floor = min(max((c[2] if c[2] is not NONE else c[0] - 50) - BELOW_SAND, c[0] - MAX_DEEP) for c in known)
    n = int(np.clip(top - floor, 20, MAX_LAYERS))
    n += n % 2
    p = np.stack([v[f'kans_{k}'][ix:ix + 10, iy:iy + 10, :] for k in (1, 2, 3)])
    out = np.zeros((4, 100, n), np.uint8)
    head = np.full((100, 3), 255, np.uint8)
    for at, c in enumerate(cols):
        if not c:
            continue
        head[at] = [255 if h is NONE else min(255, top - h) for h in c[:3]]
        i, j = at % 10, at // 10
        # layer k has its upper side at top - k half metres NAP: block top - k + 99 of the source
        z = np.clip(top - np.arange(n) + 99, c[4], c[3])
        fill = lith[i, j, z] == 0
        out[0, at] = np.where(fill, 15, 0)
        for q in range(3):
            out[q + 1, at] = np.where(fill, 0, np.rint(np.clip(p[q, i, j, z], 0, 100) * 0.15))
    packed = (out[..., 0::2] << 4) | out[..., 1::2]
    raw = b'GRD1' + np.array([top], '<i2').tobytes() + bytes([n, 0]) + head.tobytes() + packed.tobytes()
    return gzip.compress(raw, 9, mtime=0)


def open_source(folder):
    v = {}
    for name in ('lithok', 'strat', 'kans_1', 'kans_2', 'kans_3'):
        d = netCDF4.Dataset(os.path.join(folder, f'geotop_{name}.nc'))
        v[name] = d[name]
        v[name].set_auto_maskandscale(False)
    return v, int(round(float(d['x'][0]))), int(round(float(d['y'][0])))


def main():
    a = argparse.ArgumentParser()
    a.add_argument('source'); a.add_argument('out')
    for n in ('x0', 'y0', 'x1', 'y1'):
        a.add_argument(n, type=int)
    a.add_argument('--margin', type=float, help='how far the deep sand was off against soundings here, metres')
    a.add_argument('--margin-share', type=int, help='...for this share of them, per cent')
    a = a.parse_args()
    v, ox, oy = open_source(a.source)
    os.makedirs(a.out, exist_ok=True)
    tiles, size = [], 0
    for x in range(a.x0, a.x1):
        for y in range(a.y0, a.y1):
            ix, iy = (x * 1000 - ox) // 100, (y * 1000 - oy) // 100
            t = tile(v, ix, iy) if ix >= 0 and iy >= 0 else None
            if not t:
                continue
            with open(os.path.join(a.out, f'{x}_{y}.grd'), 'wb') as f:
                f.write(t)
            tiles.append([x, y]); size += len(t)
    index = {'source': 'GeoTOP v1.6.1, TNO Geologische Dienst Nederland (CC0)', 'tiles': tiles}
    if a.margin:
        index['margin'] = {'metres': a.margin, 'share': a.margin_share}
    with open(os.path.join(a.out, 'index.json'), 'w') as f:
        json.dump(index, f, separators=(',', ':'))
    print(f'{len(tiles)} files, {size} bytes, {size / max(1, len(tiles)):.0f} each')


if __name__ == '__main__':
    main()
