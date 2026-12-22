# Village horse (winter coat) for the life layer, built headless in Blender.
#   Blender -b -P tools/blender/horse.py -- [--out public/models/horse.glb] [--render DIR]
# Deterministic, no external assets. The skin is one closed surface: a signed distance field of soft
# forms (trunk, barrel, shoulders, haunches, neck, head, legs with knee, fetlock and hock) joined by
# smooth minimum, polygonised on a 1 cm grid (surface nets), relaxed and decimated by Blender to two
# levels (near <= 7,000, mid <= the old procedural mid). Hooves, eyes, nostrils, ears, mane, forelock
# and tail are separate closed pieces. Model frame as src/life/animals/horse.js: metres, facing -Z,
# +X right, ground y = 0. Own glb writer (positions int16, normals int8, COLOR_0 rgba8, _RIG: part
# id and joint blend weight), read by src/life/animals/horseGlb.js; pivots come from horse.js.
import bpy
import bmesh
import json
import math
import os
import struct
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def arg(name, default=None):
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


OUT = os.path.join(ROOT, arg('--out', 'public/models/horse.glb'))
RENDER = arg('--render')
QUANT = 2.0
H = 1.4
LIMITS = dict(near=7000, mid=1187)
SKIN = dict(near=4200, mid=670)

# Parts as PART in src/life/dog/model.js.
PART = dict(body=0, head=1, jaw=2, earL=3, earR=4, legFLu=5, legFLl=6, legFRu=7, legFRl=8,
            legHLu=9, legHLl=10, legHRu=11, legHRl=12, tail=13)
# Joints as horse.js (FRONT, HIND, neck pivot, poll).
FRONT = dict(x=.16, top=1.02, z=-.46, joint=.49)
HIND = dict(x=.165, top=1.08, z=.5, joint=.53, hockZ=.66)
NECK_PIVOT = np.array([0, 1.12, -.52])
NECK_DIR = np.array([0, .74, -.67]) / np.linalg.norm([0, .74, -.67])
NECK_UP = np.array([0, -NECK_DIR[2], NECK_DIR[1]])
POLL = NECK_PIVOT + NECK_DIR * .86
H_DIR = np.array([0, -.766, -.643]) / np.linalg.norm([0, -.766, -.643])
H_UP = np.array([0, -H_DIR[2], H_DIR[1]])
H0 = POLL + H_UP * -.01
BAND = .10  # joint blend band (m): knee, hock, poll
NECK_BAND = .7  # neck base (see rig_of)
THROAT_BAND = .1  # jaw weight fading back along the throat (see rig_of)


def smooth(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- signed distance field
def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * .25


def cone(P, a, b, ra, rb, scale=(1, 1, 1)):
    """Capsule a -> b with the radius going ra -> rb (P: N x 3), optionally squashed per axis."""
    s = np.array(scale, dtype=np.float32)
    a, b = np.array(a, dtype=np.float32), np.array(b, dtype=np.float32)
    q = (P - a) / s
    ab = (b - a) / s
    t = np.clip(q @ ab / (ab @ ab), 0, 1)
    d = np.linalg.norm(q - t[:, None] * ab, axis=1)
    return (d - (ra + (rb - ra) * t)) * s.min()


def ellipsoid(P, c, r, axes=None):
    q = P - np.array(c, dtype=np.float32)
    if axes is not None:
        q = q @ np.array(axes, dtype=np.float32).T
    r = np.array(r, dtype=np.float32)
    k0 = np.linalg.norm(q / r, axis=1)
    k1 = np.linalg.norm(q / (r * r), axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def head_frame():
    """Axes of the head: x across, hUp, hDir (rows)."""
    return [[1, 0, 0], list(H_UP), list(H_DIR)]


def hp(s, u, x=0.0):
    p = H0 + H_DIR * s + H_UP * u
    return [x, p[1], p[2]]


def neck_frame():
    return [[1, 0, 0], list(NECK_UP), list(NECK_DIR)]


def np_(s, u, x=0.0):
    p = NECK_PIVOT + NECK_DIR * s + NECK_UP * u
    return [x, p[1], p[2]]


def leg_fields(P, s):
    """Front and hind leg of one side (s = -1 left, 1 right): {name: distance}."""
    fx, hx = s * FRONT['x'], s * HIND['x']
    fz, hz = FRONT['z'], HIND['hockZ']
    f = {}
    # Front: forearm (wide at the elbow), the elbow point behind, knee, cannon, fetlock, pastern.
    forearm = cone(P, [fx * 1.02, .8, fz + .01], [fx, .5, fz - .005], .094, .055, (1, 1, 1.12))
    elbow = ellipsoid(P, [fx * .96, .7, fz + .075], [.06, .07, .065])
    knee = ellipsoid(P, [fx, .49, fz - .008], [.052, .06, .052])
    cannon = cone(P, [fx, .48, fz - .004], [fx, .21, fz - .012], .044, .042, (1, 1, 1.15))
    fet = ellipsoid(P, [fx, .19, fz - .006], [.05, .055, .058])
    pastern = cone(P, [fx, .18, fz - .012], [fx, .05, fz - .03], .043, .047)
    upper = smin(forearm, elbow, .05)
    lower = smin(smin(smin(knee, cannon, .05), fet, .05), pastern, .03)
    f['front'] = smin(upper, lower, .04)
    # Hind: stifle and gaskin from the haunch, hock with its point, cannon, fetlock, pastern.
    stifle = ellipsoid(P, [hx * 1.02, .86, .44], [.1, .13, .11])
    gaskin = cone(P, [hx, .86, .55], [hx, .57, hz], .1, .05, (1, 1, 1.25))
    hock = ellipsoid(P, [hx, .54, hz + .005], [.048, .065, .06])
    point = cone(P, [hx, .6, hz + .03], [hx, .53, hz + .062], .028, .022)
    hcannon = cone(P, [hx, .52, hz - .005], [hx, .21, hz - .045], .044, .042, (1, 1, 1.15))
    hfet = ellipsoid(P, [hx, .19, hz - .05], [.05, .055, .058])
    hpastern = cone(P, [hx, .18, hz - .055], [hx, .05, hz - .07], .043, .047)
    hupper = smin(stifle, gaskin, .08)
    hlower = smin(smin(smin(smin(hock, point, .03), hcannon, .05), hfet, .05), hpastern, .03)
    f['hind'] = smin(hupper, hlower, .05)
    return f


def horse_sdf(P):
    # Trunk: barrel (deep, round belly), chest and shoulders, withers ridge, loin, croup, haunches.
    barrel = ellipsoid(P, [0, .99, -.02], [.31, .355, .6])
    chest = ellipsoid(P, [0, 1.02, -.43], [.255, .37, .33])
    breast = ellipsoid(P, [0, .97, -.62], [.2, .2, .14])
    withers = cone(P, [0, 1.3, -.18], [0, 1.35, -.46], .07, .075, (1, 1, 1))
    shoulders = [ellipsoid(P, [s * .14, 1.05, -.47], [.13, .3, .16]) for s in (-1, 1)]
    croup = ellipsoid(P, [0, 1.1, .44], [.29, .27, .34])
    haunch = [ellipsoid(P, [s * .145, 1.0, .53], [.15, .27, .24]) for s in (-1, 1)]
    buttock = ellipsoid(P, [0, 1.08, .66], [.2, .2, .12])
    tailhead = ellipsoid(P, [0, 1.27, .64], [.09, .07, .11])
    body = smin(barrel, chest, .18)
    body = smin(body, breast, .1)
    body = smin(body, withers, .12)
    body = smin(body, croup, .16)
    body = smin(body, buttock, .1)
    body = smin(body, tailhead, .08)
    for e in shoulders + haunch:
        body = smin(body, e, .1)
    # Neck: deep at the base, flat sideways, arched crest, the throat narrow under the jaw.
    nf = neck_frame()
    neck = ellipsoid(P, np_(.32, .01), [.145, .205, .36], nf)
    neckb = ellipsoid(P, np_(.1, -.01), [.21, .28, .22], nf)
    crest = ellipsoid(P, np_(.45, .14), [.05, .07, .36], nf)
    throat = ellipsoid(P, np_(.74, -.02), [.085, .13, .14], nf)
    neckf = smin(smin(smin(neck, neckb, .14), crest, .08), throat, .1)
    # Head: wide jowl and cheek, flat forehead, straight nose, soft round muzzle, the chin.
    hf = head_frame()
    jowl = ellipsoid(P, hp(.13, -.05), [.112, .135, .14], hf)
    skull = ellipsoid(P, hp(.1, .045), [.104, .072, .13], hf)
    nose = cone(P, hp(.12, .045), hp(.5, .02), .072, .06, (1.1, 1, 1))
    lowjaw = cone(P, hp(.2, -.11), hp(.5, -.035), .05, .045, (1.2, 1, 1))
    muzzle = ellipsoid(P, hp(.55, -.012), [.079, .083, .088], hf)
    lip = ellipsoid(P, hp(.58, -.07), [.058, .03, .055], hf)
    brows = [ellipsoid(P, hp(.125, .06, s * .09), [.03, .022, .045], hf) for s in (-1, 1)]
    head = smin(smin(jowl, skull, .07), nose, .08)
    head = smin(smin(head, lowjaw, .06), muzzle, .07)
    head = smin(head, lip, .03)
    for b in brows:
        head = smin(head, b, .025)
    nostrils = [ellipsoid(P, hp(.585, .0, s * .05), [.022, .028, .02], hf) for s in (-1, 1)]
    for n in nostrils:
        head = np.maximum(head, -n)  # hollow in the muzzle where the dark nostril piece sits
    d = smin(body, neckf, .14)
    d = smin(d, head, .07)
    for s in (-1, 1):
        lf = leg_fields(P, s)
        d = smin(d, lf['front'], .07)
        d = smin(d, lf['hind'], .1)
    return np.minimum(d, P[:, 1] * 0 + 9)  # (keep float32)


# ---------------------------------------------------------------- surface nets
def surface_nets(fn, lo, hi, step):
    xs = [np.arange(lo[k], hi[k] + step * .5, step, dtype=np.float32) for k in range(3)]
    X, Y, Z = np.meshgrid(*xs, indexing='ij')
    P = np.stack([X.ravel(), Y.ravel(), Z.ravel()], 1)
    F = np.empty(len(P), np.float32)
    for i in range(0, len(P), 400000):
        F[i:i + 400000] = fn(P[i:i + 400000])
    F = F.reshape(X.shape)
    nx, ny, nz = F.shape
    inside = F < 0
    corners = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    cs = np.stack([inside[a:nx - 1 + a, b:ny - 1 + b, c:nz - 1 + c] for a, b, c in corners])
    active = cs.any(0) & ~cs.all(0)
    idx = -np.ones(active.shape, np.int64)
    ai = np.argwhere(active)
    idx[active] = np.arange(len(ai))
    # Vertex per active cell: mean of the edge crossings.
    acc = np.zeros((len(ai), 3), np.float64)
    cnt = np.zeros(len(ai), np.float64)
    edges = [((0, 0, 0), (1, 0, 0)), ((0, 1, 0), (1, 1, 0)), ((0, 0, 1), (1, 0, 1)), ((0, 1, 1), (1, 1, 1)),
             ((0, 0, 0), (0, 1, 0)), ((1, 0, 0), (1, 1, 0)), ((0, 0, 1), (0, 1, 1)), ((1, 0, 1), (1, 1, 1)),
             ((0, 0, 0), (0, 0, 1)), ((1, 0, 0), (1, 0, 1)), ((0, 1, 0), (0, 1, 1)), ((1, 1, 0), (1, 1, 1))]
    i0, j0, k0 = ai[:, 0], ai[:, 1], ai[:, 2]
    for a, b in edges:
        fa = F[i0 + a[0], j0 + a[1], k0 + a[2]]
        fb = F[i0 + b[0], j0 + b[1], k0 + b[2]]
        m = (fa < 0) != (fb < 0)
        t = fa[m] / (fa[m] - fb[m])
        pa = np.stack([xs[0][i0[m] + a[0]], xs[1][j0[m] + a[1]], xs[2][k0[m] + a[2]]], 1)
        pb = np.stack([xs[0][i0[m] + b[0]], xs[1][j0[m] + b[1]], xs[2][k0[m] + b[2]]], 1)
        acc[m] += pa + (pb - pa) * t[:, None]
        cnt[m] += 1
    verts = acc / cnt[:, None]
    quads = []
    # Quads round every grid edge with a sign change (the four cells sharing it).
    for axis in range(3):
        sl = [slice(1, n - 1) for n in F.shape]
        sl[axis] = slice(0, F.shape[axis] - 1)
        a = inside[tuple(sl)]
        sl2 = list(sl)
        sl2[axis] = slice(1, F.shape[axis])
        b = inside[tuple(sl2)]
        ch = np.argwhere(a != b)
        flip = a[tuple(ch.T)]
        off = [[0, 0, 0] for _ in range(4)]
        u, v = [k for k in range(3) if k != axis]
        base = ch.copy()
        base[:, u] += 1
        base[:, v] += 1  # sl started at 1 on the other axes
        for q, (du, dv) in enumerate([(-1, -1), (0, -1), (0, 0), (-1, 0)]):
            off[q][u], off[q][v] = du, dv
        cells = [idx[tuple((base + np.array(o)).T)] for o in off]
        quad = np.stack(cells, 1)
        quad[flip] = quad[flip][:, ::-1]
        quads.append(quad[(quad >= 0).all(1)])
    return verts, np.concatenate(quads)


# ---------------------------------------------------------------- Blender mesh helpers
def to_object(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    me.validate()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def clean(o, smooth_iters=4):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for _ in range(smooth_iters):
        bmesh.ops.smooth_vert(bm, verts=bm.verts, factor=.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()


def decimated(o, target):
    c = o.copy()
    c.data = o.data.copy()
    bpy.context.scene.collection.objects.link(c)
    tris = len(c.data.polygons)
    mod = c.modifiers.new('dec', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = target / tris
    mod.use_symmetry = True
    mod.symmetry_axis = 'X'
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(c.evaluated_get(dg))
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    bpy.data.objects.remove(c)
    return me


def mesh_arrays(me):
    V = np.array([v.co[:] for v in me.vertices], np.float64)
    T = np.array([p.vertices[:] for p in me.polygons], np.int64)
    # Smooth normals, area weighted.
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    fn = np.cross(b - a, c - a)
    N = np.zeros_like(V)
    for k in range(3):
        np.add.at(N, T[:, k], fn)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    return V, T, N


# ---------------------------------------------------------------- parts, weights, coat
def rig_of(V):
    """Part id and joint blend weight (0 = moves with the parent, 1 = fully its own) per vertex."""
    n = len(V)
    part = np.zeros(n, np.int64)
    w = np.zeros(n, np.float64)
    x, y, z = V[:, 0], V[:, 1], V[:, 2]
    # Neck (PART.head): beyond the plane through the withers top and the breast at the throat's base,
    # the weight rising over BAND; head (PART.jaw): past the poll along the head, over BAND.
    nb = np.array([1.40, -.40]), np.array([.98, -.80])
    d = nb[1] - nb[0]
    nrm = np.array([-d[1], d[0]]) / np.linalg.norm(d)
    if nrm @ NECK_DIR[1:] < 0:
        nrm = -nrm
    sn = (np.stack([y, z], 1) - nb[0]) @ nrm
    neck = sn > -.01
    part[neck] = PART['head']
    # The neck's pivot sits ~.3 m inside the chest and grazing turns it 1.46 rad: the weight rises
    # over NECK_BAND, not BAND, or the crest and the throat fold at the base.
    w[neck] = smooth(-.01, NECK_BAND, sn[neck])
    sh = (V - POLL) @ H_DIR
    sp = (V - POLL) @ NECK_DIR
    # Grazing opens the throat by 1.8 rad: behind the jowl the weight also fades back along the neck
    # (THROAT_BAND), or the jaw's edge at the throat stretches into one flat wedge.
    inhead = neck & (sh > -BAND / 2) & (sp > -.12 - THROAT_BAND)
    part[inhead] = PART['jaw']
    # The lower jaw and the chin lie below that throat line too: past .04 m along the head they turn
    # with it in full, or the grazing head leaves its chin behind (a boot shape).
    w[inhead] = smooth(-BAND / 2, BAND / 2, sh[inhead]) * np.maximum(
        smooth(-.12 - THROAT_BAND, -.06, sp[inhead]), smooth(.04, .20, sh[inhead]))
    # Legs. Upper parts: the shoulder and the haunch turn about pivots ~.35 m inside the trunk, so
    # their weight rises from 0 at the pivot's height to 1 where the leg leaves the trunk (a band
    # of ~.35 m, the skin over shoulder and thigh moves with the leg a little); the territory fades
    # to 0 towards the middle line. Lower parts: BAND centred on the knee / hock.
    for s, (up, low) in ((-1, ('legFLu', 'legFLl')), (1, ('legFRu', 'legFRl'))):
        terr = smooth(0, .09, s * x) * smooth(-.8, -.64, z) * smooth(-.02, -.3, z) * (~neck)
        hw = smooth(FRONT['top'] - .04, .62, y) * terr
        m = (hw > 0) & ~((part == PART['head']) | (part == PART['jaw']))
        part[m], w[m] = PART[up], hw[m]
        lm = (y < FRONT['joint'] + BAND / 2) & (np.hypot(x - s * FRONT['x'], z - FRONT['z']) < .14)
        part[lm], w[lm] = PART[low], smooth(FRONT['joint'] + BAND / 2, FRONT['joint'] - BAND / 2, y[lm])
    for s, (up, low) in ((-1, ('legHLu', 'legHLl')), (1, ('legHRu', 'legHRl'))):
        terr = smooth(0, .09, s * x) * smooth(.02, .3, z) * (~neck)
        hw = smooth(HIND['top'] - .02, .78, y) * terr
        m = (hw > 0)
        part[m], w[m] = PART[up], hw[m]
        lm = (y < HIND['joint'] + BAND / 2) & (np.hypot(x - s * HIND['x'], z - HIND['hockZ']) < .16)
        part[lm], w[lm] = PART[low], smooth(HIND['joint'] + BAND / 2, HIND['joint'] - BAND / 2, y[lm])
    return part, w


def coat_of(V, N, part):
    """(shade, mask) per skin vertex: the form of a winter coat and the dark points."""
    x, y, z = V[:, 0], V[:, 1], V[:, 2]
    side = np.abs(N[:, 0])
    g = lambda v, c, w: np.exp(-((v - c) / w) ** 2)
    shade = np.ones(len(V))
    body = part == PART['body']
    shade += .1 * smooth(.35, .85, side) * g(y, 1.06, .18) * g(z, .05, .38) * body
    shade -= .2 * smooth(-.35, -.8, N[:, 1]) * g(z, .4, .15)                # groin
    shade -= .16 * smooth(-.2, -.7, N[:, 1]) * g(z, -.38, .1) * g(y, .66, .12)  # behind the elbow
    shade -= .07 * smooth(-.6, -.95, N[:, 1])
    shade -= .04 * smooth(.6, .95, N[:, 1])
    shade += .05 * smooth(.3, .8, side) * g(y, 1.1, .14) * (g(z, -.48, .13) + g(z, .55, .14))
    # Neck: darker throat, head: a darker jowl underside.
    nu = N @ NECK_UP
    isneck = part == PART['head']
    shade -= .16 * smooth(-.15, -.7, nu) * isneck
    isjaw = part == PART['jaw']
    shade -= .08 * smooth(-.2, -.7, N[:, 1]) * isjaw
    for s in (-1, 1):
        de = np.linalg.norm(V - np.array(hp(.125, .025, s * .1)), axis=1)
        shade -= .22 * smooth(.06, .02, de) * isjaw
    # Inside of the legs darker.
    leg = part >= PART['legFLu']
    shade -= .1 * smooth(.2, .7, -np.sign(x) * N[:, 0]) * leg * (y > .4)
    # Dark points (second colour): lower legs from just above the knee / hock, the muzzle, a touch
    # at the ear tips (ears are their own pieces).
    front = z < 0
    joint = np.where(front, FRONT['joint'], HIND['joint'])
    mask = smooth(joint + .1, joint - .03, y) * leg
    dm = np.linalg.norm(V - np.array(hp(.58, -.02)), axis=1)
    mask = np.maximum(mask, .4 * smooth(.1, .03, dm) * isjaw)
    return np.clip(shade, .6, 1.2), np.clip(mask, 0, 1)


# ---------------------------------------------------------------- separate pieces
class Pieces:
    """Small closed pieces (hooves, eyes, ears, hair) as lists of vertices and triangles."""

    def __init__(self):
        self.V, self.T, self.N, self.col, self.part = [], [], [], [], []

    def add(self, verts, tris, normals, col, part):
        base = sum(len(v) for v in self.V)
        self.V.append(np.array(verts, np.float64))
        self.T.append(np.array(tris, np.int64) + base)
        self.N.append(np.array(normals, np.float64))
        self.col.append(np.array(col, np.float64))
        self.part.append(np.full(len(verts), PART[part]))

    def loft(self, rings, part, col, sides, cap0=True, tip=None, smooth_normals=True):
        """rings: list of (centre, right, up, hw, hh); col: fn(ring t, angle) -> rgba (a = marker)."""
        verts, cols, tris = [], [], []
        n = len(rings)
        for i, (c, r, u, hw, hh) in enumerate(rings):
            for j in range(sides):
                a = 2 * math.pi * j / sides
                verts.append(np.array(c) + np.array(r) * math.cos(a) * hw + np.array(u) * math.sin(a) * hh)
                cols.append(col(i / max(1, n - 1), a))
        for i in range(n - 1):
            for j in range(sides):
                a, b = i * sides + j, i * sides + (j + 1) % sides
                c, d = a + sides, b + sides
                tris += [(a, c, b), (b, c, d)]
        if tip is not None:
            verts.append(np.array(tip))
            cols.append(col(1, 0))
            t = len(verts) - 1
            for j in range(sides):
                a, b = (n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides
                tris.append((a, t, b))
        else:
            c = np.mean(verts[-sides:], 0)
            verts.append(c)
            cols.append(col(1, 0))
            t = len(verts) - 1
            for j in range(sides):
                a, b = (n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides
                tris.append((a, t, b))
        if cap0:
            c = np.mean(verts[:sides], 0)
            verts.append(c)
            cols.append(col(0, 0))
            t = len(verts) - 1
            for j in range(sides):
                tris.append(((j + 1) % sides, t, j))
        V = np.array(verts)
        T = np.array(tris)
        # Orientation: outwards from the piece's centre line.
        a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
        fn = np.cross(b - a, c - a)
        mid = (a + b + c) / 3
        out = (fn * (mid - np.mean(V, 0))).sum(1)
        if (out < 0).sum() > len(T) / 2:
            T = T[:, ::-1]
        N = np.zeros_like(V)
        fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
        for k in range(3):
            np.add.at(N, T[:, k], fn)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        self.add(V, T, N, cols, part)


def norm3(v):
    v = np.array(v, np.float64)
    return v / np.linalg.norm(v)


def lin(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]


REAL = dict(hoof=lin('#4a423c'), sole=lin('#3a3430'), eye=lin('#120f0d'), nostril=lin('#1a1513'))


def coatc(shade=1.0, mask=0.0):
    return [0.0, shade, mask, 1.0]


def realc(rgb):
    return [*rgb, 0.0]


def hash1(i):
    v = math.sin(i * 127.1 + 311.7) * 43758.5453
    return v - math.floor(v)


def surface_x(y, z):
    xs = np.linspace(0, .2, 401, dtype=np.float32)
    d = horse_sdf(np.stack([xs, np.full_like(xs, y), np.full_like(xs, z)], 1))
    return float(xs[np.argmax(d > 0)])


def sdf_at(q):
    return float(horse_sdf(np.array([q], np.float32))[0])


def outside(q, gap):
    """q pushed out along the field's gradient until it is `gap` outside the skin."""
    q = np.array(q, np.float64)
    for _ in range(6):
        d = sdf_at(q)
        if d >= gap:
            return q
        g = np.array([sdf_at(q + e) - sdf_at(q - e) for e in np.eye(3) * .003]) / .006
        q = q + norm3(g) * (gap - d)
    return q


def crest_top(sv):
    """The top of the neck (skin) above the neck's axis at sv."""
    c = np.array(np_(sv, 0))
    us = np.linspace(0, .4, 161)
    d = horse_sdf(np.array([c + NECK_UP * u for u in us], np.float32))
    return c + NECK_UP * us[np.argmax(d > 0)]


def card(pc, pts, across, width, normals, part, lock, mask):
    """A hair card along pts (root first), `width` across, tapering to .6 at the tip. COLOR_0: r .5 + .5 v
    (v 0 at the root .. 1 at the tip), g (lock + across) / LOCKS (which drawn lock of the hair picture,
    animals/mesh.js horseHair, and 0..1 across the card), b the mask."""
    across = norm3(across)
    verts, cols, ns, tris = [], [], [], []
    n = len(pts)
    for i, q in enumerate(pts):
        t = i / (n - 1)
        h = width * (1 - .4 * t) / 2
        for sgn in (-1, 1):
            verts.append(np.array(q) + across * h * sgn)
            cols.append([.5 + .5 * t, (lock % LOCKS + (sgn + 1) / 2) / LOCKS, mask, 1.0])
            ns.append(normals[i])
    for i in range(n - 1):
        a, b, c, d = 2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 3
        tris += [(a, c, b), (b, c, d)]
    # Two sides (the material is one-sided: a DoubleSide back face drew as a bright sheen). The
    # front is wound along the card's plane normal p on the side of the given normals; each side's
    # normal is the given one mirrored to its side of the plane, so both keep the hair's shading
    # (a fringe looking down stays lit as hair under the belly, not as a face up to the sun).
    v0, v1, v2 = (verts[k] for k in tris[0])
    p = norm3(np.cross(v1 - v0, v2 - v0))
    if np.dot(p, normals[0]) < 0:
        p = -p
        tris = [(a, c, b) for a, b, c in tris]

    def side(q, sgn):
        q = np.array(q, np.float64)
        return norm3(q + p * (sgn * max(.35, abs(q @ p)) - q @ p))
    m = len(verts)
    tris += [(a + m, c + m, b + m) for a, b, c in tris]
    pc.add(verts + verts, tris, [side(q, 1) for q in ns] + [side(q, -1) for q in ns], cols + cols, part)


LOCKS = 4  # cardTextures.js HAIR_LOCKS


def lock_of(k):
    return int(hash1(k) * LOCKS) % LOCKS


def surface_y(x, z, y0=.3, y1=1.5):
    ys = np.linspace(y0, y1, 241)
    d = horse_sdf(np.array([[x, y, z] for y in ys], np.float32))
    return float(ys[np.argmax(d < 0)])


def fringe(pc):
    """Winter outline hair (near): short cards hanging from the belly line, under the jaw and the
    throat, behind the elbows and behind the fetlocks."""
    k = 0
    down = np.array([0, -1.0, 0])
    for x in (-.15, -.05, .05, .15):
        for z in np.arange(-.3, .31, .055):
            k += 1
            y = surface_y(x + .01 * hash1(k), z)
            root = np.array([x, y + .012, z + .01 * hash1(k + 3)])
            length = .035 + .03 * hash1(k + 9)
            card(pc, [root, root + (down + [np.sign(x) * .25, 0, 0]) * length], [0, 0, 1], .065, [norm3([x * 2, -1, 0])] * 2, 'body', lock_of(k + 300), 0)
    for j in range(7):  # under the jaw and down the throat
        for x in (-.035, .035):
            k += 1
            if j < 4:
                c = np.array(hp(.06 + .09 * j, -.1, x))
                part = 'jaw'
            else:
                c = np.array(np_(.5 + .12 * (j - 4), -.12, x))
                part = 'head'
            ys = np.linspace(c[1], c[1] - .3, 121)
            d = horse_sdf(np.array([[c[0], y, c[2]] for y in ys], np.float32))
            root = np.array([c[0], ys[np.argmax(d > 0)] + .012, c[2]])
            length = .04 + .03 * hash1(k + 21)
            card(pc, [root, root + (down + [np.sign(x) * .2, 0, 0]) * length], [0, 0, 1], .06, [norm3([x * 4, -1, 0])] * 2, part, lock_of(k + 300), 0)
    for s in (-1, 1):  # behind the elbows
        for j in range(3):
            k += 1
            root = outside(np.array([s * FRONT['x'] * .95, .66 + .03 * j, FRONT['z'] + .1]), -.01)
            card(pc, [root, root + norm3([0, -1, .4]) * (.05 + .02 * hash1(k))], [1, 0, 0], .05, [norm3([0, -.3, 1])] * 2, 'body', lock_of(k + 300), 0)
    for x, z, low in ((-FRONT['x'], FRONT['z'], 'legFLl'), (FRONT['x'], FRONT['z'], 'legFRl'),
                      (-HIND['x'], HIND['hockZ'] - .05, 'legHLl'), (HIND['x'], HIND['hockZ'] - .05, 'legHRl')):
        for j in range(2):  # fetlock feathers
            k += 1
            root = np.array([x + (j - .5) * .03, .22, z + .035])
            card(pc, [root, root + norm3([0, -1, .35]) * (.06 + .02 * hash1(k))], [1, 0, 0], .05, [norm3([0, -.2, 1])] * 2, low, lock_of(k + 300), 1)


def pieces(level):
    fine = level == 'near'
    pc = Pieces()
    X = [1, 0, 0]
    # Hooves: a flared horn wall, darker sole, closed at the top inside the pastern.
    hs = 12 if fine else 6
    for x, z, (up, low) in ((-FRONT['x'], FRONT['z'] - .03, ('legFLu', 'legFLl')), (FRONT['x'], FRONT['z'] - .03, ('legFRu', 'legFRl')),
                            (-HIND['x'], HIND['hockZ'] - .07, ('legHLu', 'legHLl')), (HIND['x'], HIND['hockZ'] - .07, ('legHRu', 'legHRl'))):
        top = .07 * H
        rings = [([x, 0, z - .006], X, [0, 0, 1], .078, .085), ([x, .045, z - .002], X, [0, 0, 1], .068, .072),
                 ([x, top, z + .004], X, [0, 0, 1], .052, .054)]
        if not fine:
            rings = [rings[0], rings[2]]
        pc.loft(rings, low, lambda t, a: realc(REAL['hoof'] if t > .01 else REAL['sole']), hs)
    # Eyes: dark, set in the side of the head under the brow; nostrils: dark ovals in the hollows.
    es = 8 if fine else 5
    for s in (-1, 1):
        e = np.array(hp(.125, .025, 0))
        e[0] = s * surface_x(e[1], e[2]) - s * .002  # on the skin, a little set in under the brow
        out = norm3([s, .15, -.25])
        r1 = norm3(np.cross(out, [0, 1, 0]))
        u1 = np.cross(r1, out)
        pc.loft([(e - out * .012, r1, u1, .028, .02), (e + out * .007, r1, u1, .023, .016)], 'jaw', lambda t, a: realc(REAL['eye']), es, tip=e + out * .013)
        if fine:
            nps = np.array(hp(.585, 0, s * .05))
            out = norm3([s * .9, 0, 0]) + H_DIR * .5
            out = norm3(out)
            pc.loft([(nps - out * .02, H_DIR, H_UP, .02, .025), (nps + out * .001, H_DIR, H_UP, .016, .021)], 'jaw', lambda t, a: realc(REAL['nostril']), 6, tip=nps + out * .004)
    # Ears: at the poll, 12 cm, pointed, a hollow front (darker), dark rims at the tip.
    for s, name in ((-1, 'earL'), (1, 'earR')):
        base = np.array([s * .055, POLL[1] + .07, POLL[2] + .02])
        tilt = norm3([s * .25, 1, .12])
        rings = [(base - tilt * .03, X, [0, 0, 1], .034, .025), (base + tilt * .04, X, [0, 0, 1], .033, .021), (base + tilt * .08, X, [0, 0, 1], .021, .014)]
        pc.loft(rings if fine else [rings[0], rings[2]], name, lambda t, a: coatc(.66 if math.sin(a) < -.3 else .95, .55 * smooth(.6, 1, t)), 8 if fine else 4, tip=base + tilt * .125)
    # Hair cards (B): flat strips, v = 0 at the root .. 1 at the tip in COLOR_0.r (.5 + .5 v); the
    # material draws the strands along them and cuts the ragged tips (animals/mesh.js horseHair).
    # Mane: 50 cards from the crest, most falling to the left side, about a fifth to the right, 36..46 cm
    # (shorter near the poll), in 4 pieces bending with the neck, 1.5 cm over the skin at the root
    # and lifting off to 3.5 cm at the tip; under them (near) a second, shorter layer, and short
    # hairs standing up along the crest. Each card shows one drawn lock (lock_of).
    def mane_card(j, side, length, lift, width):
        sv = .24 + .64 * (j % 50 + .2 + .6 * hash1(j)) / 50
        top = crest_top(sv)
        down = norm3([side * .2, -1 - .9 * NECK_UP[1], -.9 * NECK_UP[2]])
        p0 = top + NECK_UP * .015 + np.array([side * .01, 0, 0])
        p1 = top - NECK_UP * .03 + np.array([side * .055, 0, 0])
        segs = 4 if fine else 2
        pts = [p0] + [p1 + down * length * k / (segs - 1) for k in range(segs)]
        pts = [outside(q, lift + .02 * (i / segs) ** 2) for i, q in enumerate(pts)]
        nrm = [norm3((q - NECK_PIVOT) - NECK_DIR * ((q - NECK_PIVOT) @ NECK_DIR)) for q in pts]
        card(pc, pts, NECK_DIR, width, nrm, 'head', lock_of(j + 90), 1)
    n = 50 if fine else 14
    for j in range(n):
        jj = j if fine else int(j * 50 / n)
        sv = .24 + .64 * (jj + .2 + .6 * hash1(jj)) / 50
        side = -1 if hash1(jj + 7) > .2 else 1
        # 36..46 cm and 9..12 cm wide (look 3, B: the mane covers about half the neck's side at its
        # middle, the cards overlap, so it is no row of spikes one sees through).
        length = (.36 + .10 * hash1(jj + 40)) * (.75 if sv > .78 else 1)
        mane_card(jj, side, length, .015, (.09 + .03 * hash1(jj + 60)) * (1.3 if not fine else 1))
    if fine:
        for j in range(24):  # the under layer: shorter, closer to the skin
            jj = 500 + j * 2
            mane_card(jj, -1 if hash1(jj + 7) > .2 else 1, .26 + .08 * hash1(jj + 40), .01, .085)
        for j in range(16):  # short hairs standing up along the crest
            top = crest_top(.26 + .6 * (j + .5) / 16)
            q0 = top - NECK_UP * .01
            card(pc, [q0, q0 + norm3(NECK_UP + [(-1) ** j * .3, 0, 0]) * (.04 + .02 * hash1(j + 700))], NECK_DIR, .05,
                 [norm3([(-1) ** j, .2, 0])] * 2, 'head', lock_of(j + 720), 1)
    # Forelock: from the poll between the ears down the forehead to the eyes.
    for j in range(6 if fine else 3):
        xs = ((j + .5) / (6 if fine else 3) - .5) * .09
        reach = .14 + .06 * hash1(j + 80)
        pts = [outside(np.array(hp(-.03 + (reach + .03) * t, .08 - .02 * t, xs * (1 + .6 * t))), .01) for t in ((0, .5, 1) if fine else (0, 1))]
        card(pc, pts, [1, 0, 0], .035 if fine else .06, [H_UP] * len(pts), 'jaw', lock_of(j + 85), 1)
    # Tail: a dock from the croup and a fan of cards round it down to .26 of the height, two
    # crossing through the middle so it is never hollow.
    pc.loft([([0, 1.29, .69], X, [0, 0, 1], .045, .045), ([0, 1.25, .77], X, [0, 0, 1], .05, .045), ([0, 1.16, .82], X, [0, 0, 1], .042, .04)],
            'tail', lambda t, a: coatc(1, 1), 8 if fine else 5)
    n = 18 if fine else 8
    end = .26 * H
    for j in range(n):
        a = (j + .5) / n * 2 * math.pi + .3 * hash1(j + 120)
        mid = j < 2
        r = (lambda k: 0.0) if mid else (lambda k: k)
        e = end + .06 * hash1(j + 160)
        axis = [([0, 1.22, .8], r(.02)), ([0, 1.02, .855], r(.045)), ([0, .76, .87], r(.06)), ([0, e, .865], r(.045))]
        if not fine:
            axis = [axis[0], axis[2], axis[3]]
        pts = [np.array(c) + np.array([math.cos(a) * rr, 0, math.sin(a) * rr * .6]) for c, rr in axis]
        tang = [-math.sin(a), 0, math.cos(a) * .6] if not mid else [math.cos(a * 2), 0, math.sin(a * 2)]
        out = norm3([math.cos(a), 0, math.sin(a) * .6 + .2])
        card(pc, pts, tang, .085 if fine else .12, [out] * len(pts), 'tail', lock_of(j + 200), 1)
    if fine:
        fringe(pc)
    return pc


# ---------------------------------------------------------------- glb
class GlbWriter:
    def __init__(self):
        self.bin = bytearray()
        self.views, self.accessors, self.meshes, self.nodes = [], [], [], []

    def view(self, data, stride=None, target=34962):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = dict(buffer=0, byteOffset=len(self.bin), byteLength=len(data))
        if stride:
            v['byteStride'] = stride
        if target:
            v['target'] = target
        self.bin += data
        self.views.append(v)
        return len(self.views) - 1

    def accessor(self, view, ctype, count, type_, normalized=False, mn=None, mx=None):
        a = dict(bufferView=view, componentType=ctype, count=count, type=type_)
        if normalized:
            a['normalized'] = True
        if mn is not None:
            a['min'], a['max'] = mn, mx
        self.accessors.append(a)
        return len(self.accessors) - 1

    def mesh(self, name, V, N, C, R, T):
        q = np.clip(np.round(V / QUANT * 32767), -32767, 32767).astype('<i2')
        pos = np.zeros((len(V), 4), '<i2')
        pos[:, :3] = q
        N = np.array(N, np.float64)
        bad = np.linalg.norm(N, axis=1) < .5
        N[bad] = [0, 1, 0]  # a vertex whose faces cancel (a piece's tip): any normal will do
        nq = np.zeros((len(V), 4), 'i1')
        nq[:, :3] = np.clip(np.round(N * 127), -127, 127)
        C = np.array(C, np.float64)
        real = C[:, 3] < .5  # real colours are stored as sRGB (horseGlb.js decodes them)
        lin_ = np.clip(C[real, :3], 0, 1)
        C[real, :3] = np.where(lin_ <= .0031308, lin_ * 12.92, 1.055 * lin_ ** (1 / 2.4) - .055)
        cq = np.clip(np.round(C * 255), 0, 255).astype('u1')
        rq = np.zeros((len(V), 4), 'u1')
        rq[:, :2] = R
        mn = (q.min(0) / 32767).tolist()
        mx = (q.max(0) / 32767).tolist()
        idx = T.astype('<u2').ravel()
        attrs = dict(
            POSITION=self.accessor(self.view(pos.tobytes(), 8), 5122, len(V), 'VEC3', True, mn, mx),
            NORMAL=self.accessor(self.view(nq.tobytes(), 4), 5120, len(V), 'VEC3', True),
            COLOR_0=self.accessor(self.view(cq.tobytes(), 4), 5121, len(V), 'VEC4', True),
            _RIG=self.accessor(self.view(rq.tobytes(), 4), 5121, len(V), 'VEC2'),
        )
        ind = self.accessor(self.view(idx.tobytes(), None, 34963), 5123, len(idx), 'SCALAR')
        self.meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=ind, mode=4)]))
        self.nodes.append(dict(name=name, mesh=len(self.meshes) - 1, scale=[QUANT] * 3))
        return len(self.nodes) - 1

    def write(self, path, roots, extras):
        doc = dict(asset=dict(version='2.0', generator='tools/blender/horse.py'), extensionsUsed=['KHR_mesh_quantization'],
                   extensionsRequired=['KHR_mesh_quantization'], scene=0, scenes=[dict(nodes=roots, extras=extras)],
                   nodes=self.nodes, meshes=self.meshes, accessors=self.accessors, bufferViews=self.views, buffers=[dict(byteLength=len(self.bin))])
        js = json.dumps(doc, separators=(',', ':')).encode()
        js += b' ' * ((4 - len(js) % 4) % 4)
        while len(self.bin) % 4:
            self.bin.append(0)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, total))
            f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942) + bytes(self.bin))


def level_data(skin, level):
    V, T, N = mesh_arrays(skin)
    part, w = rig_of(V)
    shade, mask = coat_of(V, N, part)
    C = np.stack([np.zeros(len(V)), shade / 1.25, mask, np.ones(len(V))], 1)
    pc = pieces(level)
    Vs, Ns, Cs, Ps, Ws = [V], [N], [C], [part], [w]
    out_T = [T] + [t + len(V) for t in pc.T]  # piece indices count over all pieces
    for v, n, c, p in zip(pc.V, pc.N, pc.col, pc.part):
        c = np.array(c)
        c[c[:, 3] > .5, 1] /= 1.25
        # Hair on the neck and the head bends with the skin under it (its weight where the skin's
        # part is its own, else it moves with its part).
        rp, rw = rig_of(v)
        Vs.append(v), Ns.append(n), Cs.append(c), Ps.append(p), Ws.append(np.where(rp == p, rw, 1.0))
    V = np.concatenate(Vs)
    T = np.concatenate(out_T)
    N = np.concatenate(Ns)
    C = np.concatenate(Cs)
    R = np.stack([np.concatenate(Ps), np.round(np.concatenate(Ws) * 255)], 1)
    return V, N, C, R, T


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    verts, quads = surface_nets(horse_sdf, (-.36, -.03, -1.62), (.36, 1.95, .98), .01)
    o = to_object('skin', verts, quads)
    clean(o, 3)
    print('dense skin', len(o.data.polygons))
    gw = GlbWriter()
    roots, extras = [], dict(heightM=H, levels={})
    for level in ('near', 'mid'):
        me = decimated(o, SKIN[level])
        V, N, C, R, T = level_data(me, level)
        tris = len(T)
        print(level, 'triangles', tris, 'skin', len(me.polygons))
        assert tris <= LIMITS[level], (level, tris)
        roots.append(gw.mesh(level, V, N, C, R, T))
        extras['levels'][level] = tris
        if RENDER:
            render(V, T, C, level)
    gw.write(OUT, roots, extras)
    print('wrote', OUT, os.path.getsize(OUT))


def render(V, T, C, level):
    os.makedirs(RENDER, exist_ok=True)
    me = bpy.data.meshes.new('r' + level)
    me.from_pydata([(v[0], -v[2], v[1]) for v in V], [], [tuple(map(int, t)) for t in T])
    col = me.color_attributes.new('c', 'FLOAT_COLOR', 'POINT')
    bay, dark = lin('#7d5a3c'), lin('#2a2420')
    for i, c in enumerate(C):
        if c[3] > .5:
            rgb = [(a + (b - a) * c[2]) * c[1] * 1.25 for a, b in zip(bay, dark)]
        else:
            rgb = list(c[:3])
        col.data[i].color = (*rgb, 1)
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new('r' + level, me)
    bpy.context.scene.collection.objects.link(ob)
    for other in bpy.context.scene.objects:
        other.hide_render = other is not ob
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.color_type = 'VERTEX'
    sc.display.shading.light = 'STUDIO'
    sc.render.resolution_x, sc.render.resolution_y = 900, 700
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
    sc.camera = cam
    from mathutils import Vector
    for name, eye, tgt in (('side', (-4.2, .2, 1.0), (0, .25, .95)), ('front', (-1.3, 3.4, 1.3), (0, .3, 1.0)),
                           ('head', (-1.1, 2.3, 1.65), (0, 1.25, 1.45)), ('back', (-1.4, -3.0, 1.5), (0, -.2, .9))):
        cam.location = Vector(eye)
        cam.rotation_euler = (Vector(tgt) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
        cam.data.lens = 35
        sc.render.filepath = os.path.join(RENDER, f'{level}-{name}.png')
        bpy.ops.render.render(write_still=True)


main()
