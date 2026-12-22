# Life vehicles (UAZ-469-like 4x4, UAZ-452-like van, VAZ-2121-like Niva) built headless in Blender
# from lofts, extrusions and lathes, three levels of detail each:
#   Blender -b -P tools/blender/vehicles.py -- [--out public/models/vehicles.glb] [--render DIR] [--only uaz]
# Deterministic, no external assets, no lettering. Frame as src/life/vehicles/model.js: facing +Z,
# +X is the vehicle's left, ground y = 0, origin between the axles (the numbers here are game
# metres; Blender only holds them). The glb is written by hand (quantized: positions int16 with the
# node scale QUANT, normals int8, COLOR_0 rgba uint8: rgb the albedo with baked ambient occlusion,
# a = surface class * 17). Nodes "<type>.<lod>.<part>": part as PART in model.js (paint takes the
# instance paint, the colour is its shade); the four wheel nodes share one mesh, the right ones
# mirrored (scale -x); a node's translation is its pivot (wheel hub; origin for the rest).
import bpy
import bmesh
import math
import os
import struct
import sys
import json
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def arg(name, default=None):
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


OUT = os.path.join(ROOT, arg('--out', 'public/models/vehicles.glb'))
RENDER = arg('--render')
ONLY = arg('--only')
QUANT = 4.0  # int16 positions span +-QUANT metres around the node

# Surface classes (COLOR_0 alpha = class * 17; src/life/vehicles/glb.js SURFACE).
PAINT, DARK, RUBBER, GLASS, HEAD, CHROME, CANVAS, UNDER, TAIL, PLATE, RIM, AMBER = range(12)
PARTS = ('body', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR', 'lamp', 'glass', 'paint', 'head')
PART_OF = {PAINT: 'paint', GLASS: 'glass', TAIL: 'lamp', HEAD: 'head'}


def lin(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# Albedo per class (linear); PAINT is a shade (the instance paint multiplies it).
BASE = {
    PAINT: (1, 1, 1), DARK: lin('#262624'), RUBBER: lin('#191918'), GLASS: lin('#1c2326'), HEAD: lin('#d8dcd8'),
    CHROME: lin('#9a9c9c'), CANVAS: lin('#4a4c3a'), UNDER: lin('#161615'), TAIL: lin('#8c1a14'), PLATE: lin('#d9d9d2'),
    RIM: lin('#3a3f36'), AMBER: lin('#c8701c'),
}

LODS = ('near', 'mid', 'far')
# Per level: rounded corner steps, bevel (width, segments) or None, wheel segments, details.
LOD = {
    'near': dict(round=3, bevel=(0.014, 2), wheel=20, lamp=16, detail=2, target=None),
    'mid': dict(round=2, bevel=None, wheel=14, lamp=8, detail=1, target=1300),
    'far': dict(round=1, bevel=None, wheel=7, lamp=6, detail=0, target=None),
}


class Mesh:
    """One bmesh with a face class layer; faces oriented away from a given inside point."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.cls = self.bm.faces.layers.int.new('cls')

    def face(self, pts, cls, inside=None, out=None):
        vs = [p if isinstance(p, bmesh.types.BMVert) else self.bm.verts.new(p) for p in pts]
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None
        f[self.cls] = cls
        f.normal_update()
        if inside is not None or out is not None:
            d = (f.calc_center_median() - Vector(inside)) if out is None else Vector(out)
            if f.normal.dot(d) < 0:
                f.normal_flip()
        return f

    def verts(self, pts):
        return [self.bm.verts.new(p) for p in pts]


def V(x, y, z):
    return Vector((x, y, z))


# --- primitives -------------------------------------------------------------------------------

def ring(s, steps):
    """Closed section ring at s['z']: rounded rectangle, side crown, roof crown and tumblehome.
    s: z, hw, y0, y1, rb, rt, crown (side bulge), roof (roof crown), tumble (roof inset), side
    (extra side ys), dz (per-point z shift by y: callable or None)."""
    z, hw, y0, y1 = s['z'], s['hw'], s['y0'], s['y1']
    rb, rt = s.get('rb', 0.04), s.get('rt', 0.06)
    crown, roof, tumble = s.get('crown', 0.0), s.get('roof', 0.0), s.get('tumble', 0.0)
    side = s.get('side', [])

    def sx(y):
        t = (y - y0) / max(y1 - y0, 1e-6)
        return hw + crown * 4 * t * (1 - t) - tumble * max(0.0, t - .5) * 2

    half = [(0.0, y0)]
    for k in range(steps + 1):
        a = -math.pi / 2 + k / steps * math.pi / 2
        cy = y0 + rb
        half.append((sx(cy) - rb + math.cos(a) * rb, cy + math.sin(a) * rb))
    for y in side:
        # (y, dx): a side point pushed out by dx (a crease, the gutter).
        y, dx = (y, 0.0) if isinstance(y, (int, float)) else y
        half.append((sx(y) + dx, y))
    top_x = sx(y1 - rt)
    for k in range(steps + 1):
        a = k / steps * math.pi / 2
        half.append((top_x - rt + math.cos(a) * rt, y1 - rt + math.sin(a) * rt + roof * (1 - ((top_x - rt) / max(hw, 1e-6)) ** 2) * (k / steps)))
    half.append((0.0, y1 + roof))
    pts = half + [(-x, y) for x, y in reversed(half[1:-1])]
    dz = s.get('dz')
    return [V(x, y, z + (dz(y, x) if dz else 0.0)) for x, y in pts]


def loft(m, sections, steps, classify, caps=(True, True), cap_cls=(None, None)):
    """Rings through the sections (front to back or any order along z); classify(centre, normal)
    -> class or None (skip). Caps: ngons, class cap_cls or classify."""
    rings = [m.verts(ring(s, steps)) for s in sections]
    n = len(rings[0])
    for k in range(len(rings) - 1):
        A, B = rings[k], rings[k + 1]
        zc = (sections[k]['z'] + sections[k + 1]['z']) / 2
        yc = (sections[k]['y0'] + sections[k]['y1'] + sections[k + 1]['y0'] + sections[k + 1]['y1']) / 4
        for i in range(n):
            q = [A[i], A[(i + 1) % n], B[(i + 1) % n], B[i]]
            c = sum((v.co for v in q), Vector()) / 4
            nn = (q[1].co - q[0].co).cross(q[3].co - q[0].co)
            out = c - V(0, yc, zc)
            if nn.dot(out) < 0:
                nn = -nn
            if nn.length < 1e-12:
                continue
            got = classify(c, nn.normalized())
            if got is None:
                continue
            m.face(q, got, out=out)
    for end, (idx, sign) in enumerate([(0, -1), (len(rings) - 1, 1)]):
        if not caps[end]:
            continue
        R = rings[idx]
        direction = 1 if sections[-1]['z'] > sections[0]['z'] else -1
        c = sum((v.co for v in R), Vector()) / len(R)
        got = cap_cls[end] if cap_cls[end] is not None else classify(c, V(0, 0, sign * direction))
        if got is not None:
            m.face(R, got, out=V(0, 0, sign * direction))
    return rings


def box(m, a, b, cls, faces='px nx py ny pz nz', classes=None):
    (x0, y0, z0), (x1, y1, z1) = a, b
    F = {
        'px': [(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], 'nx': [(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)],
        'py': [(x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0)], 'ny': [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)],
        'pz': [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], 'nz': [(x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (x1, y0, z0)],
    }
    c = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    vs = {}
    for f in faces.split():
        q = [vs.setdefault(p, m.bm.verts.new(p)) for p in F[f]]
        m.face(q, (classes or {}).get(f, cls), inside=c)


def extrude_x(m, poly, x0, x1, cls, side_cls=None):
    """Side polygon [(z, y)] (convex or not, no holes) extruded from x0 to x1: two ngon faces and
    the band; side_cls for the outer face (at x1 if |x1| > |x0|)."""
    a = m.verts([V(x0, y, z) for z, y in poly])
    b = m.verts([V(x1, y, z) for z, y in poly])
    outer = x1 if abs(x1) > abs(x0) else x0
    m.face(a, side_cls if (side_cls is not None and outer == x0) else cls, out=V(x0 - x1, 0, 0))
    m.face(b, side_cls if (side_cls is not None and outer == x1) else cls, out=V(x1 - x0, 0, 0))
    n = len(poly)
    cz = sum(p[0] for p in poly) / n
    cy = sum(p[1] for p in poly) / n
    area2 = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n))
    for i in range(n):
        j = (i + 1) % n
        q = [a[i], a[j], b[j], b[i]]
        # Outward in the side plane: the edge normal of a counter-clockwise polygon.
        dz, dy = poly[j][0] - poly[i][0], poly[j][1] - poly[i][1]
        nz, ny = (dy, -dz) if area2 > 0 else (-dy, dz)
        m.face(q, cls, out=V(0, ny, nz))
    return a, b


def lathe(m, centre, axis, profile, segs, classify, bump=None, out_sign=1):
    """Surface of revolution about `axis` ('x' or 'z') through centre; profile [(radius, axial)];
    classify(i, j) -> class for the band between profile points i, i+1 at segment j; bump(i, j) ->
    radius added to profile point i at segment j (tread lugs)."""
    cx, cy, cz = centre

    def at(r, ax, a):
        u, v = math.cos(a) * r, math.sin(a) * r
        return V(cx + ax * out_sign, cy + v, cz + u) if axis == 'x' else V(cx + u, cy + v, cz + ax * out_sign)

    rows = []
    for i, (r, ax) in enumerate(profile):
        if r <= 1e-6:
            v = m.bm.verts.new(at(0, ax, 0))
            rows.append([v] * segs)
        else:
            rows.append([m.bm.verts.new(at(r + (bump(i, j) if bump else 0), ax, j / segs * 2 * math.pi)) for j in range(segs)])
    ctr = V(cx, cy, cz)
    for i in range(len(profile) - 1):
        for j in range(segs):
            k = (j + 1) % segs
            q = [rows[i][j], rows[i][k], rows[i + 1][k], rows[i + 1][j]]
            uniq = []
            for v in q:
                if v not in uniq:
                    uniq.append(v)
            if len(uniq) < 3:
                continue
            c = sum((v.co for v in uniq), Vector()) / len(uniq)
            radial = c - ctr
            if axis == 'x':
                radial.x = 0
            else:
                radial.z = 0
            ax_dir = V(out_sign, 0, 0) if axis == 'x' else V(0, 0, out_sign)
            # Outward: radial for bands that run along the axis, along the axis for discs.
            dr = profile[i + 1][0] - profile[i][0]
            da = profile[i + 1][1] - profile[i][1]
            # Normal of the profile segment in (radial, axial) is (da, -dr) or its opposite.
            nr, na = da, -dr
            if (nr, na) == (0, 0):
                continue
            o = radial.normalized() * nr + ax_dir * na if radial.length > 1e-9 else ax_dir * na
            m.face(uniq, classify(i, j), out=o * profile_side(profile, i))
    return rows


def profile_side(profile, i):
    return 1


def pane(m, c, u, v, w, h, r, steps, cls, ring_w=0.0, ring_cls=RUBBER, lift=0.0):
    """Rounded rectangle in the plane (u, v) at c facing n = u x v: ngon of class cls, and a band
    ring_w wide around it (class ring_cls) whose outer edge sits `lift` lower."""
    n = u.cross(v).normalized()

    def outline(ww, hh, rr):
        pts = []
        for cx, cy, a0 in ((ww / 2 - rr, hh / 2 - rr, 0), (-ww / 2 + rr, hh / 2 - rr, 90), (-ww / 2 + rr, -hh / 2 + rr, 180), (ww / 2 - rr, -hh / 2 + rr, 270)):
            for k in range(steps + 1):
                a = math.radians(a0 + 90 * k / steps)
                pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
        return pts

    inner = outline(w, h, r)
    iv = m.verts([c + u * x + v * y for x, y in inner])
    m.face(iv, cls, out=n)
    if ring_w > 0:
        outer = outline(w + 2 * ring_w, h + 2 * ring_w, r + ring_w)
        ov = m.verts([c + u * x + v * y - n * lift for x, y in outer])
        k = len(inner)
        for i in range(k):
            j = (i + 1) % k
            m.face([iv[i], iv[j], ov[j], ov[i]], ring_cls, out=n)
    return iv


def lamp(m, c, facing, r, depth, segs, lens_cls, ring_cls=CHROME, bezel=0.0, bezel_cls=None, dome=0.35, simple=False):
    """Round lamp at c looking along facing (+1 or -1 along z): a bezel ring, a bright ring, a
    domed lens (simple: ring and flat lens only)."""
    if simple:
        lathe(m, c, 'z', [(r + .006, depth * .35), (r * .85, depth * .55), (0.0, depth * .6)], segs, lambda i, j: ring_cls if i == 0 else lens_cls, out_sign=facing)
        return
    prof = []
    if bezel > 0:
        prof += [(r + bezel, -depth * .3), (r + bezel * .6, depth * .2)]
    prof += [(r + .006, depth * .35), (r, depth * .55), (r * .92, depth * .55), (r * .6, depth * (.55 + dome * .5)), (0.0, depth * (.55 + dome))]
    nb = 2 if bezel > 0 else 0

    def cl(i, j):
        if i < nb:
            return bezel_cls if bezel_cls is not None else PAINT
        if i < nb + 2:
            return ring_cls
        return lens_cls
    lathe(m, c, 'z', prof, segs, cl, out_sign=facing)


def mirror_x(fn):
    for s in (1, -1):
        fn(s)


# --- the UAZ-469-like 4x4 -----------------------------------------------------------------------

UAZ = dict(length=4.1, width=1.8, height=2.0, wheelbase=2.38, track=1.44, wheelRadius=.39, wheelWidth=.24, clearance=.3)


def arch_y(z, cz, R, cy, base):
    d = z - cz
    return max(base, cy + math.sqrt(max(R * R - d * d, 0))) if abs(d) < R else base


def uaz(L):
    d = UAZ
    st, det = L['round'], L['detail']
    zf = d['wheelbase'] / 2
    r = d['wheelRadius']
    hw = .89
    shell, parts = Mesh('shell'), Mesh('parts')
    Rr = .5

    # Tub: cowl to the rear, sill 0.5, belt 1.2, the rear arch cut into it (bottom follows the arch).
    zs = [.9, .78]
    zs += [-zf + Rr * math.cos(math.radians(a)) for a in range(0, 181, 180 // (4 + 2 * st if det else 3))]
    zs += [-1.85, -1.98]
    zs = sorted(set(round(z, 4) for z in zs), reverse=True)
    secs = []
    for z in zs:
        y0 = arch_y(z, -zf, Rr, r - .04, .5)
        secs.append(dict(z=z, hw=hw, y0=y0, y1=1.2, rb=.03, rt=.035, crown=.012, side=([min(.7, max(y0 + .05, .62)), .98, 1.1] if y0 < .66 else [max(.98, y0 + .05), 1.1]) if det else [max(.98, y0 + .05)]))
    # Same point count on every ring: pad the side lists.
    for s in secs:
        while len(s['side']) < (3 if det else 1):
            s['side'].insert(0, s['y0'] + s['rb'] + .01 * (3 - len(s['side'])))

    def tub(c, n):
        if n.y < -.6:
            # The far level drops the flat floor, never the arches (they close the body).
            return UNDER if det or c.y > .56 else None
        return PAINT
    loft(shell, secs, st, tub)

    # Engine bay under the hood (dark below, hidden by the wings) and the hood with its raised middle.
    hood = []
    for z in ((.9, 1.2, 1.5, 1.8, 1.93) if det else (.9, 1.93)):
        hood.append(dict(z=z, hw=.62, y0=.62, y1=1.12 + .03 * (1.93 - z) / 1.03, rb=.02, rt=.03, roof=.025, side=[.9, 1.0] if det else []))
    loft(shell, hood, st, lambda c, n: PAINT if n.y > .3 or abs(n.x) > .5 else DARK)
    # Hood ridge: the raised middle as a low plate with sloped sides.
    if det >= 1:
        for z0, z1 in ((.95, 1.9),):
            ridge = [dict(z=z, hw=.36, y0=1.10, y1=1.175 + .02 * (1.93 - z) / 1.03, rb=.01, rt=.05, roof=.008, side=[1.13]) for z in (z0, (z0 + z1) / 2, z1)]
            loft(shell, ridge, st, lambda c, n: PAINT if n.y > -.5 else None)

    # Front wings: separate curved pieces over the front wheels, an arch cut, a lip.
    zfa = zf
    arch = [(zfa + .5 * math.cos(math.radians(a)), r - .04 + .5 * math.sin(math.radians(a))) for a in range(0, 181, 180 // (4 + 2 * st))]
    def wing(s):
        poly = [(.74, .5), (.74, .96), (1.2, .98), (1.62, .975)]
        poly += [(1.62 + .3 * math.sin(math.radians(a)), .675 + .3 * math.cos(math.radians(a))) for a in range(20, 91, 70 // (2 + st))]
        poly += [(1.99, .62)]
        poly += [(z, y) for z, y in arch if z < 1.99 and z > .74]
        poly = [p for p in poly]
        # Counter-clockwise order in (z, y) is not needed: extrude_x orients by area.
        extrude_x(shell, poly, s * .6, s * .905, PAINT)
    mirror_x(wing)

    # Front panel with the wide grille opening and round headlights.
    box(shell, (-.62, .55, 1.9), (.62, 1.1, 1.945), PAINT)
    box(parts, (-.36, .62, 1.946), (.36, 1.0, 1.95), DARK, 'pz')
    if det >= 1:
        for k in range(7 if det == 2 else 4):
            x = -.3 + k * .6 / (6 if det == 2 else 3)
            box(parts, (x - .012, .64, 1.95), (x + .012, .98, 1.965), PAINT, 'px nx py pz')
    for s in (1, -1):
        lamp(parts, (s * .5, .96, 1.945), 1, .085, .05, L['lamp'], HEAD, bezel=.012 if det else 0, bezel_cls=PAINT, simple=not det)
        if det:
            lamp(parts, (s * .5, .74, 1.945), 1, .035, .03, max(6, L['lamp'] // 2), AMBER, ring_cls=CHROME)

    # Bumpers: steel bar on two brackets, front and rear; blank plates.
    bf = 'px nx py ny pz nz' if det else 'px nx py pz nz'
    box(shell, (-.9, .44, 1.99), (.9, .56, 2.05), DARK, bf)
    box(shell, (-.88, .46, -2.05), (.88, .56, -1.98), DARK, bf)
    if det >= 1:
        for s in (1, -1):
            box(shell, (s * .45 - .04, .4, 1.9), (s * .45 + .04, .48, 2.0), DARK)
        box(parts, (-.26, .465, 2.05), (.26, .56, 2.058), PLATE, 'pz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
        box(parts, (-.2, .6, -1.995), (.2, .7, -1.985), PLATE, 'nz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})

    # Windshield: upright frame with two panes up to the top's front edge; wipers.
    wy0, wy1, wz = 1.17, 1.94, .93
    ff = 'px nx py ny pz nz' if det else 'pz py px nx'
    box(shell, (-.87, wy0, wz - .035), (.87, wy0 + .07, wz + .03), PAINT, ff if det else 'pz py')
    box(shell, (-.87, wy1 - .05, wz - .035), (.87, wy1, wz + .03), PAINT, ff if det else 'pz py')
    for s in (1, -1):
        box(shell, (min(s * .8, s * .87), wy0, wz - .035), (max(s * .8, s * .87), wy1, wz + .03), PAINT, ff)
    if det:
        box(shell, (-.035, wy0, wz - .02), (.035, wy1, wz + .03), PAINT, ff)
    for s in (1, -1):
        pane(parts, V(s * .4175, (wy0 + .07 + wy1 - .05) / 2, wz + .012), V(1, 0, 0), V(0, 1, 0), .725, wy1 - .05 - wy0 - .07, .03, max(1, st), GLASS, ring_w=.016 if det else 0, lift=.006)
    box(parts, (-.82, wy0 + .07, wz - .02), (.82, wy1 - .05, wz - .01), DARK, 'pz')
    if det >= 1:
        for s in (1, -1):
            box(parts, (s * .32 - .24, wy0 + .075, wz + .03), (s * .32 + .2, wy0 + .09, wz + .045), DARK, 'pz py ny')

    # Top: canvas over a rigid frame; the door frames hold glass, the canvas a small window.
    tops = []
    for z in ((.895, .86, .06, .0, -.06, -.86, -.92, -1.15, -1.75, -1.96) if det else (.895, .86, .06, -.06, -.86, -1.96)):
        tops.append(dict(z=z, hw=.865, y0=1.2, y1=1.98, rb=.01, rt=.07, roof=.012, tumble=.03, side=[1.26, 1.72, 1.8]))

    def top(c, n):
        if n.y < -.5:
            return None
        if abs(n.x) > .6 and 1.26 < c.y < 1.72:
            if .06 < c.z < .86 or -.86 < c.z < -.06:
                return GLASS
            if -1.75 < c.z < -1.15:
                return GLASS
        if abs(n.x) > .6 and c.y < 1.8 and -.92 < c.z < .9:
            return PAINT
        if n.z > .6:
            return PAINT
        return CANVAS
    loft(shell, tops, st, top)

    # Doors: seams, outside hinges, handles; mirrors on the front doors.
    for s in (1, -1):
        x = s * (hw + .013)
        if det >= 1:
            for z0, z1 in ((.78, .02), (-.02, -.86)):
                for zz in (z0, z1):
                    if det == 2:
                        box(parts, (min(x, x + s * .004), .52, zz - .004), (max(x, x + s * .004), 1.2, zz + .004), DARK, 'px nx')
                for hy in (.68, 1.06):
                    box(parts, (min(s * hw, x + s * .02), hy, z0 - .05), (max(s * hw, x + s * .02), hy + .06, z0 + .015), PAINT)
                box(parts, (min(s * hw, x + s * .025), 1.02, z1 + .05), (max(s * hw, x + s * .025), 1.045, z1 + .17), CHROME)
            if det == 2:
                box(parts, (min(x, x + s * .004), .52, -1.97), (max(x, x + s * .004), 1.2, -1.96), DARK, 'px nx')
        if det:
            box(parts, (min(s * .87, s * 1.0), 1.33, .8), (max(s * .87, s * 1.0), 1.35, .82), DARK)
        box(parts, (min(s * .97, s * 1.08), 1.3, .79), (max(s * .97, s * 1.08), 1.46, .83), DARK, 'px nx py ny pz nz' if det else 'pz px nx')

    # Rear: tail lamps on the tub's back, spare wheel on the tailgate.
    for s in (1, -1):
        box(parts, (s * .74 - .07, .74, -1.99), (s * .74 + .07, .92, -1.975), TAIL, 'nz px nx py ny' if det else 'nz', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
    sl = LOD['mid'] if det == 2 else LOD['far']
    spare = wheel_profile(.36, .22, sl, r_rim=.19, spare=sl is LOD['far'])
    lathe(parts, (0, 1.05, -2.0 - .11), 'z', spare['profile'], sl['wheel'] + 4 * (det == 2) - (not det), spare['classify'], spare['bump'], out_sign=-1)
    if det:
        box(parts, (-.06, .98, -2.0), (.06, 1.12, -1.97), DARK)

    # Underside: frame rails, axles, tank, all dark; a closed floor.
    if not det:
        return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM
    box(shell, (-.48, .3, -1.95), (-.36, .5, 1.95), UNDER)
    box(shell, (.36, .3, -1.95), (.48, .5, 1.95), UNDER)
    for z in (-zf, zf):
        box(parts, (-.66, r - .06, z - .06), (.66, r + .06, z + .06), UNDER, 'py ny pz nz')
        box(parts, (-.12, r - .09, z - .12), (.12, r + .1, z + .12), UNDER)
    box(shell, (-.6, .32, -1.8), (.6, .5, -1.45), UNDER)
    return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM


# --- the UAZ-452-like van ("bukhanka") -----------------------------------------------------------

VAN = dict(length=4.46, width=1.97, height=2.06, wheelbase=2.3, track=1.44, wheelRadius=.39, wheelWidth=.24, clearance=.3)


def van(L):
    d = VAN
    st, det = L['round'], L['detail']
    zf, r = d['wheelbase'] / 2, d['wheelRadius']
    hw, zF, zB = .975, 2.14, -2.2
    shell, parts = Mesh('shell'), Mesh('parts')
    R = .48
    rake = lambda y, x: -max(0.0, y - 1.25) * .16  # the windshield leans back

    def arches(z):
        return max(arch_y(z, zf, R, r - .03, .52), arch_y(z, -zf, R, r - .03, .52))
    zs = [zF - .14, zF - .3]
    for cz in (zf, -zf):
        zs += [cz + R * math.cos(math.radians(a)) for a in range(0, 181, 180 // (4 + 2 * st if det else 4))]
    zs += [-1.95, zB + .12]
    zs = sorted(set(round(z, 4) for z in zs), reverse=True)
    side = [((1.1, .014) if det else 1.1), ((1.93, .02) if det else 1.93)]
    if det:
        side = [(1.07, 0.0), (1.1, .014), (1.13, 0.0), (1.9, 0.0), (1.93, .02), (1.96, 0.0)]

    def sec(z, k=1.0, y0=None, dz=None):
        lo = arches(z) if y0 is None else y0
        lo = min(lo, 1.0)
        sd = [(q[0], q[1] * k) if isinstance(q, tuple) else q for q in side]
        sd = [p for p in sd if (p[0] if isinstance(p, tuple) else p) > lo + .08] if lo > .9 else sd
        return dict(z=z, hw=hw * k + (1 - k) * .0, y0=lo, y1=d['height'] - (1 - k) * .1, rb=.05, rt=.2 + (1 - k) * .1, tumble=.04, side=sd, dz=dz)
    secs = [sec(zF, .93, y0=.62, dz=rake), sec(zF - .06, .985, y0=.58, dz=rake)] + [sec(z) for z in zs] + [sec(zB + .05, .985, y0=.58), sec(zB, .94, y0=.62)]
    n0 = len(ring(secs[0], st))
    for sct in secs:
        while len(ring(sct, st)) < n0:
            ys = [p[0] if isinstance(p, tuple) else p for p in sct['side']]
            sct['side'].insert(0, sct['y0'] + sct['rb'] + .01 * (1 + len(ys)))

    def body(c, n):
        if n.y < -.6:
            return UNDER if det or c.y > .6 else None
        return PAINT
    loft(shell, secs, st, body)

    # Windshield: two big raked panes with rounded corners in rubber, the post between them.
    tilt = V(0, 1, -.16).normalized()
    for s in (1, -1):
        c = V(s * .44, 1.62, zF + rake(1.62, 0) + (.006 if det else .015))
        pane(parts, c, V(1, 0, 0), tilt, .8, .6, .1, max(1, st), GLASS, ring_w=.03 if det else 0, lift=.008)
    # Snout: round headlights in rings, indicators above them, the small grille, bumper, plate.
    for s in (1, -1):
        lamp(parts, (s * .64, .93, zF - .005), 1, .085, .05, L['lamp'], HEAD, bezel=.02 if det else 0, bezel_cls=CHROME, simple=not det)
        if det:
            lamp(parts, (s * .64, 1.12, zF - .01), 1, .03, .025, max(6, L['lamp'] // 2), AMBER, ring_cls=DARK)
    box(parts, (-.3, .78, zF - .01), (.3, 1.02, zF + .006), DARK, 'pz')
    if det:
        for k in range(4):
            y = .81 + k * .055
            box(parts, (-.28, y, zF + .006), (.28, y + .025, zF + .016), PAINT, 'pz py ny')
    bf = 'px nx py ny pz nz' if det else 'px nx py pz nz'
    box(shell, (-.98, .45, zF - .04), (.98, .6, zF + .06), DARK, bf)
    box(shell, (-.98, .45, zB - .06), (.98, .6, zB + .04), DARK, bf)
    if det:
        box(parts, (-.26, .47, zF + .06), (.26, .58, zF + .068), PLATE, 'pz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
        box(parts, (-.2, .62, zB - .012), (.2, .72, zB), PLATE, 'nz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
    # Side windows with rounded corners: cab doors and three along the saloon; door seams, handles.
    xs = hw + (.004 if det else .012)
    for s in (1, -1):
        for zc, w in ((1.62, .62), (.62, .72), (-.25, .72), (-1.12, .72)):
            pane(parts, V(s * xs, 1.6, zc), V(0, 0, 1) * (-s), V(0, 1, 0), w, .5, .09, max(1, st), GLASS, ring_w=.022 if det else 0, lift=.006)
        if det:
            for zz in (1.95, 1.22, -1.75):
                box(parts, (min(s * hw, s * (hw + .004)), .62, zz - .004), (max(s * hw, s * (hw + .004)), 1.9, zz + .004), DARK, 'px nx')
            box(parts, (min(s * hw, s * (hw + .025)), 1.22, 1.3), (max(s * hw, s * (hw + .025)), 1.245, 1.42), CHROME)
        # Mirrors on arms at the front corners.
        box(parts, (min(s * .9, s * 1.12), 1.5, zF - .2), (max(s * .9, s * 1.12), 1.52, zF - .17), DARK, 'px nx py ny pz nz' if det else 'pz px nx')
        box(parts, (min(s * 1.08, s * 1.15), 1.4, zF - .22), (max(s * 1.08, s * 1.15), 1.62, zF - .16), DARK, 'px nx py ny pz nz' if det else 'pz px nx')
    # Rear: two doors with rounded windows, tall tail lamps, mud flaps.
    for s in (1, -1):
        pane(parts, V(s * .42, 1.58, zB - (.005 if det else .014)), V(-1, 0, 0), V(0, 1, 0), .6, .44, .08, max(1, st), GLASS, ring_w=.02 if det else 0, lift=.006)
        box(parts, (s * .86 - .06, .72, zB - .02), (s * .86 + .06, 1.08, zB + .005), TAIL, 'nz px nx py ny' if det else 'nz', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
        if det:
            box(parts, (min(s * .72, s * .95), .3, -zf - .5), (max(s * .72, s * .95), .62, -zf - .49), RUBBER)
    if det:
        box(parts, (-.004, .64, zB - .012), (.004, 1.9, zB), DARK, 'nz')
    if not det:
        return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM
    # Underside: frame rails and axles.
    for s in (1, -1):
        box(shell, (min(s * .38, s * .5), .32, -2.0), (max(s * .38, s * .5), .52, 1.95), UNDER)
    for z in (-zf, zf):
        box(parts, (-.66, r - .06, z - .06), (.66, r + .06, z + .06), UNDER, 'py ny pz nz')
        box(parts, (-.12, r - .09, z - .12), (.12, r + .1, z + .12), UNDER)
    return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM


# --- the VAZ-2121-like Niva ----------------------------------------------------------------------

NIVA = dict(length=3.74, width=1.68, height=1.64, wheelbase=2.2, track=1.43, wheelRadius=.34, wheelWidth=.2, clearance=.22)


def niva(L):
    d = NIVA
    st, det = L['round'], L['detail']
    zf, r = d['wheelbase'] / 2, d['wheelRadius']
    hw, zF, zB, belt = .82, 1.82, -1.82, .99
    shell, parts = Mesh('shell'), Mesh('parts')
    R = .42

    # Lower body: the hood wraps over the wings to the belt line, both arches cut in.
    zs = [zF - .08, zF - .3, .78, .74]
    for cz in (zf, -zf):
        zs += [cz + R * math.cos(math.radians(a)) for a in range(0, 181, 180 // (4 + 2 * st if det else 3))]
    zs += [zB + .25, zB + .08]
    zs = sorted(set(round(z, 4) for z in zs), reverse=True)

    def lo(z):
        return max(arch_y(z, zf, R, r - .03, .36), arch_y(z, -zf, R, r - .03, .36))

    def hood(z):
        return belt - .06 * max(0.0, min(1.0, (z - .78) / (zF - .78)))
    side = [.6, (.93, .008)] if det else [.6]

    def sec(z, k=1.0):
        y0 = lo(z)
        sd = [q for q in side if (q[0] if isinstance(q, tuple) else q) > y0 + .06]
        while len(sd) < len(side):
            sd.insert(0, y0 + .05 + .01 * len(sd))
        return dict(z=z, hw=hw * k, y0=y0 if k == 1 else .42, y1=hood(z) - (1 - k) * .03, rb=.05, rt=.07, crown=.015, roof=.012, side=sd)
    secs = [sec(zF, .95)] + [sec(z) for z in zs] + [sec(zB, .96)]

    def lower(c, n):
        if n.y < -.6:
            return UNDER if det or c.y > .4 else None
        return PAINT
    loft(shell, secs, st, lower)

    # Greenhouse: raked windshield, long door window, quarter window, upright tailgate.
    gh = []
    prof = [(.8, belt + .005), (.62, 1.2), (.42, 1.42), (.22, 1.6), (.12, 1.64), (-.45, 1.64), (-.55, 1.64), (-1.4, 1.64), (-1.62, 1.635), (-1.74, 1.61), (-1.76, belt + .005)]
    if not det:
        prof = [(.8, belt + .005), (.5, 1.33), (.17, 1.63), (-.5, 1.64), (-1.4, 1.64), (-1.72, 1.62), (-1.76, belt + .005)]
    for z, y1 in prof:
        h = max(y1 - belt, .02)
        gh.append(dict(z=z, hw=.79 - .06 * (h / .65), y0=belt, y1=belt + max(h, .03), rb=.005, rt=min(.06, h * .3), tumble=.05, side=[belt + .05, min(belt + .55, belt + h - .03)] if h > .2 else [belt + .01, belt + .02]))

    def green(c, n):
        if n.y < -.5:
            return None
        if n.z > .35 and abs(c.x) < .66 and c.y < 1.6:
            return GLASS
        if abs(n.x) > .55 and belt + .05 < c.y < 1.56:
            if -.42 < c.z < .7 or -1.34 < c.z < -.62:
                return GLASS
        return PAINT
    loft(shell, gh, st, green, cap_cls=(PAINT, PAINT))
    # Tailgate window on the back, black grille and round headlights with indicators above them.
    pane(parts, V(0, 1.3, -1.765 - (.004 if det else .012)), V(-1, 0, 0), V(0, 1, 0), 1.1, .45, .06, max(1, st), GLASS, ring_w=.02 if det else 0, lift=.006)
    box(parts, (-.42, .62, zF - .01), (.42, .84, zF + .006), DARK, 'pz')
    for s in (1, -1):
        lamp(parts, (s * .6, .73, zF - .02), 1, .08, .05, L['lamp'], HEAD, bezel=.015 if det else 0, bezel_cls=DARK, simple=not det)
        if det:
            box(parts, (s * .6 - .07, .84, zF - .02), (s * .6 + .07, .88, zF + .004), AMBER, 'pz py ny px nx', classes={'py': DARK, 'ny': DARK, 'px': DARK, 'nx': DARK})
        box(parts, (s * .64 - .12, .62, zB - .015), (s * .64 + .12, .76, zB + .02), TAIL, 'nz px nx py ny' if det else 'nz', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
    if det:
        for k in range(3):
            box(parts, (-.4, .66 + k * .06, zF + .006), (.4, .68 + k * .06, zF + .014), DARK, 'pz py ny')
    bf = 'px nx py ny pz nz' if det else 'px nx py pz nz'
    box(shell, (-.84, .4, zF - .02), (.84, .54, zF + .05), DARK, bf)
    box(shell, (-.84, .4, zB - .05), (.84, .54, zB + .02), DARK, bf)
    xs = hw + .006
    for s in (1, -1):
        if det:
            box(parts, (-.25, .42, zF + .05), (.25, .53, zF + .058), PLATE, 'pz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK}) if s > 0 else None
            box(parts, (-.2, .82, zB - .012), (.2, .92, zB), PLATE, 'nz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK}) if s > 0 else None
            for zz in (.76, -.5):
                box(parts, (min(s * hw, s * xs), .42, zz - .004), (max(s * hw, s * xs), belt, zz + .004), DARK, 'px nx')
            box(parts, (min(s * hw, s * (hw + .025)), .9, -.4), (max(s * hw, s * (hw + .025)), .925, -.28), CHROME)
            # Vents on the rear pillar.
            for k in range(4):
                box(parts, (min(s * .74, s * .755), 1.1 + k * .07, -1.6), (max(s * .74, s * .755), 1.13 + k * .07, -1.45), DARK, 'px nx')
        box(parts, (min(s * .78, s * .97), 1.08, .58), (max(s * .78, s * .97), 1.2, .64), DARK, 'px nx py ny pz nz' if det else 'pz px nx')
    if not det:
        return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.17, rim=PLATE), PLATE
    for s in (1, -1):
        box(shell, (min(s * .34, s * .46), .23, -1.6), (max(s * .34, s * .46), .4, 1.6), UNDER)
    for z in (-zf, zf):
        box(parts, (-.66, r - .05, z - .05), (.66, r + .05, z + .05), UNDER, 'py ny pz nz')
    return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.17, rim=PLATE), PLATE


def wheel_profile(r, w, L, r_rim=.19, holes=5, lug=.012, spare=False, rim=RIM):
    """Tyre with sidewall, shoulders and a coarse tread; steel rim with holes; axial + is the outer side."""
    h = w / 2
    det = L['detail']
    if det == 2:
        prof = [(r_rim * .95, -h * .7), (r - .06, -h), (r - .015, -h * .85), (r, -h * .45), (r, h * .45), (r - .015, h * .85), (r - .06, h),
                (r_rim + .025, h * .88), (r_rim, h * .6), (r_rim * .72, h * .5), (r_rim * .42, h * .52), (r_rim * .2, h * .7), (0.0, h * .74)]
        tyre, tread, band = 7, (3, 4), 9
    elif det == 1:
        prof = [(r_rim, -h), (r - .04, -h), (r, -h * .5), (r, h * .5), (r - .04, h), (r_rim + .02, h * .85), (r_rim * .6, h * .5), (0.0, h * .7)]
        tyre, tread, band = 5, None, -1
    else:
        prof = [(r, -h * .5), (r, h * .5), (r_rim + .02, h * .85), (0.0, h * .6)] if not spare else [(r * .8, -h), (r, -h * .5), (r, h * .5), (r - .04, h), (0.0, h * .7)]
        tyre, tread, band = (2 if not spare else 3), None, -1
    segs = L['wheel']

    def classify(i, j):
        if i < tyre:
            return RUBBER
        if i == band and j % (segs // holes) == 0:
            return UNDER
        return rim

    def bump(i, j):
        if not tread or not (tread[0] <= i <= tread[1]):
            return 0.0
        return -lug if (j + (i - tread[0])) % 2 else 0.0  # grooves: the lugs stay at r (ground y = 0)
    return dict(profile=prof, classify=classify, bump=bump if tread else None)


# --- assembly, normals, AO, export ---------------------------------------------------------------

def to_object(m, bevel):
    me = bpy.data.meshes.new(m.name)
    bmesh.ops.remove_doubles(m.bm, verts=m.bm.verts, dist=1e-6)
    # Vertices on a class border or an open edge stay put when a level is collapsed (decimate).
    keep = set()
    for e in m.bm.edges:
        fs = e.link_faces
        if len(fs) != 2 or fs[0][m.cls] != fs[1][m.cls]:
            keep.update(v.index for v in e.verts)
    m.bm.verts.index_update()
    m.bm.to_mesh(me)
    m.bm.free()
    for p in me.polygons:
        p.use_smooth = True
    o = bpy.data.objects.new(m.name, me)
    bpy.context.scene.collection.objects.link(o)
    g = o.vertex_groups.new(name='free')
    g.add([v.index for v in me.vertices if v.index not in keep], 1.0, 'REPLACE')
    if bevel:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width, b.segments = bevel
        b.limit_method = 'ANGLE'
        b.angle_limit = math.radians(40)
        b.harden_normals = True
        b.use_clamp_overlap = True
        b.profile = .7
        wn = o.modifiers.new('wn', 'WEIGHTED_NORMAL')
        wn.keep_sharp = True
        wn.mode = 'FACE_AREA'
        wn.weight = 50
    else:
        me.set_sharp_from_angle(angle=math.radians(40))
    return o


def mesh_data(o):
    """Evaluated object -> triangles: list of (3 positions, 3 normals, class)."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(dg)
    me = ev.to_mesh()
    me.calc_loop_triangles()
    cls = me.attributes['cls'].data
    cn = me.corner_normals
    tris = []
    for lt in me.loop_triangles:
        p = [tuple(me.vertices[v].co) for v in lt.vertices]
        n = [tuple(cn[l].vector) for l in lt.loops]
        if any(Vector(m).length < .5 for m in n):
            # A degenerate corner normal (bevel on a sliver): the triangle's own normal.
            f = (Vector(p[1]) - Vector(p[0])).cross(Vector(p[2]) - Vector(p[0]))
            if f.length < 1e-12:
                continue
            n = [tuple(f.normalized()) if Vector(m).length < .5 else m for m in n]
        tris.append((p, n, cls[lt.polygon_index].value))
    ev.to_mesh_clear()
    return tris


def ao_dirs(count=24):
    g = math.pi * (3 - math.sqrt(5))
    out = []
    for i in range(count):
        z = 1 - (i + .5) / count  # cosine-ish: more rays near the normal
        rr = math.sqrt(max(0, 1 - z * z))
        out.append((math.cos(g * i) * rr, math.sin(g * i) * rr, z))
    return out


DIRS = ao_dirs()


def occlusion(bvh, p, n, reach=.55):
    n = Vector(n).normalized()
    t = n.orthogonal().normalized()
    b = n.cross(t)
    origin = Vector(p) + n * .004
    hit = 0.0
    total = 0.0
    for x, y, z in DIRS:
        d = (t * x + b * y + n * z).normalized()
        w = z
        total += w
        loc, _, _, dist = bvh.ray_cast(origin, d, reach)
        if loc is not None:
            hit += w * (1 - dist / reach) ** .5
        elif d.y < -1e-3:
            # The ground under the vehicle (y = 0).
            g = -origin.y / d.y
            if g < reach:
                hit += w * .6 * (1 - g / reach) ** .5
    return 1 - .8 * hit / total


def build(type_name, lod):
    L = LOD[lod]
    maker = {'uaz': uaz, 'bukhanka': van, 'niva': niva}[type_name]
    dims, shells, details, wheel, rim_cls = maker(L)
    objs = [to_object(m, L['bevel']) for m in shells] + [to_object(m, None) for m in details]
    wm = Mesh('wheel')
    lathe(wm, (0, 0, 0), 'x', wheel['profile'], L['wheel'], wheel['classify'], wheel['bump'], out_sign=1)
    wobj = to_object(wm, None)
    body = [t for o in objs for t in mesh_data(o)]
    if os.environ.get('VDEBUG'):
        import collections
        cnt = collections.Counter(c for _, _, c in body)
        print(lod, dict(cnt))
    if L['target'] and len(body) > L['target']:
        # Collapse to the level's budget (same outline), then normals by angle again.
        # Only the shells (the details keep their shape: lamps, wheels, the spare).
        rest = len(body) - sum(len(mesh_data(o)) for o in objs[:len(shells)])
        for o in objs[:len(shells)]:
            dec = o.modifiers.new('decimate', 'DECIMATE')
            dec.ratio = max(.1, (L['target'] - rest) / (len(body) - rest))
            dec.use_collapse_triangulate = True
            dec.vertex_group = 'free'
            dec.vertex_group_factor = 1000
        body = [t for o in objs for t in angle_normals(mesh_data(o))]
    elif not L['bevel']:
        body = angle_normals(body)
    wtris = mesh_data(wobj)
    for o in objs + [wobj]:
        bpy.data.objects.remove(o, do_unlink=True)
    hubs = {'wheelFL': (dims['track'] / 2, dims['wheelRadius'], dims['wheelbase'] / 2, 1),
            'wheelFR': (-dims['track'] / 2, dims['wheelRadius'], dims['wheelbase'] / 2, -1),
            'wheelRL': (dims['track'] / 2, dims['wheelRadius'], -dims['wheelbase'] / 2, 1),
            'wheelRR': (-dims['track'] / 2, dims['wheelRadius'], -dims['wheelbase'] / 2, -1)}
    # AO against the whole assembly (body and four placed wheels).
    allv, allf = [], []
    def add(tris, tf):
        for p, _, _ in tris:
            base = len(allv)
            allv.extend(Vector(tf(q)) for q in p)
            allf.append((base, base + 1, base + 2))
    add(body, lambda q: q)
    for hx, hy, hz, s in hubs.values():
        add(wtris, lambda q, hx=hx, hy=hy, hz=hz, s=s: (hx + s * q[0], hy + q[1], hz + q[2]))
    bvh = BVHTree.FromPolygons(allv, allf, epsilon=0.0)
    hx, hy, hz, _ = hubs['wheelFL']
    parts = {}
    for p, n, c in clip_half(body):
        parts.setdefault(PART_OF.get(c, 'body'), []).append((p, n, c))
    out = {name: shade(tris, bvh, (0, 0, 0)) for name, tris in parts.items()}
    out['wheel'] = shade(wtris, bvh, (hx, hy, hz))
    return dims, hubs, out


def angle_normals(tris, limit=40):
    """Corner normals: the area-weighted face normals around the corner's position whose angle to
    the corner's face is under `limit` (smooth across soft edges, sharp at creases)."""
    cos = math.cos(math.radians(limit))
    faces, around = [], {}
    for p, _, c in tris:
        a, b, d = (Vector(q) for q in p)
        n = (b - a).cross(d - a)
        faces.append(n)
        for q in p:
            around.setdefault((round(q[0], 4), round(q[1], 4), round(q[2], 4)), []).append(len(faces) - 1)
    out = []
    for (p, _, c), n in zip(tris, faces):
        nn = n.normalized() if n.length > 1e-12 else Vector((0, 1, 0))
        ns = []
        for q in p:
            acc = Vector()
            for f in around[(round(q[0], 4), round(q[1], 4), round(q[2], 4))]:
                m = faces[f]
                if m.length > 1e-12 and m.normalized().dot(nn) > cos:
                    acc += m
            ns.append(tuple(acc.normalized() if acc.length > 1e-12 else nn))
        out.append((p, ns, c))
    return out


def clip_half(tris, eps=1e-5):
    """The x >= 0 half (the loader mirrors it): triangles crossing x = 0 are cut there."""
    out = []
    for p, n, c in tris:
        xs = [q[0] for q in p]
        if min(xs) >= -eps:
            out.append((p, n, c))
            continue
        if max(xs) <= eps:
            continue
        poly = []
        for i in range(3):
            a, b = i, (i + 1) % 3
            pa, pb, na, nb = Vector(p[a]), Vector(p[b]), Vector(n[a]), Vector(n[b])
            if pa.x >= 0:
                poly.append((pa, na))
            if (pa.x >= 0) != (pb.x >= 0):
                t = pa.x / (pa.x - pb.x)
                q = pa.lerp(pb, t)
                q.x = 0.0
                poly.append((q, na.lerp(nb, t).normalized()))
        for k in range(1, len(poly) - 1):
            tri = [poly[0], poly[k], poly[k + 1]]
            if ((tri[1][0] - tri[0][0]).cross(tri[2][0] - tri[0][0])).length > 1e-10:
                out.append(([tuple(v) for v, _ in tri], [tuple(m) for _, m in tri], c))
    return out


def shade(tris, bvh, offset):
    """Indexed vertices: position (local), normal, rgba (albedo x AO, class * 17)."""
    verts, index, seen = [], [], {}
    ao_cache = {}
    for p, n, c in tris:
        tri = []
        for q, m in zip(p, n):
            key = (round(q[0], 4), round(q[1], 4), round(q[2], 4), round(m[0], 2), round(m[1], 2), round(m[2], 2), c)
            k = seen.get(key)
            if k is None:
                wp = (q[0] + offset[0], q[1] + offset[1], q[2] + offset[2])
                ak = (key[:6])
                a = ao_cache.get(ak)
                if a is None:
                    a = ao_cache[ak] = occlusion(bvh, wp, m)
                rgb = tuple(min(1.0, v * a) for v in BASE[c])
                k = seen[key] = len(verts)
                verts.append((q, m, rgb, c))
            tri.append(k)
        # Corners merged by the quantized key: a sliver, dropped.
        if len(set(tri)) == 3:
            index.extend(tri)
    return dict(verts=verts, index=index)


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

    def mesh(self, name, data):
        vs, idx = data['verts'], data['index']
        pos, nor, col = bytearray(), bytearray(), bytearray()
        q = lambda v: max(-32767, min(32767, round(v / QUANT * 32767)))
        mn, mx = [1e9] * 3, [-1e9] * 3
        for p, n, rgb, c in vs:
            qp = [q(v) for v in p]
            for k in range(3):
                mn[k] = min(mn[k], qp[k] / 32767)
                mx[k] = max(mx[k], qp[k] / 32767)
            pos += struct.pack('<hhhh', *qp, 0)
            l = math.sqrt(sum(v * v for v in n)) or 1
            nor += struct.pack('<bbbb', *[max(-127, min(127, round(v / l * 127))) for v in n], 0)
            srgb = [round(max(0.0, min(1.0, v)) ** (1 / 2.2) * 255) for v in rgb]
            col += struct.pack('<BBBB', *srgb, c * 17)
        ctype = 5123 if len(vs) < 65535 else 5125
        ib = struct.pack(f'<{len(idx)}{"H" if ctype == 5123 else "I"}', *idx)
        attrs = dict(
            POSITION=self.accessor(self.view(pos, 8), 5122, len(vs), 'VEC3', True, mn, mx),
            NORMAL=self.accessor(self.view(nor, 4), 5120, len(vs), 'VEC3', True),
            COLOR_0=self.accessor(self.view(col, 4), 5121, len(vs), 'VEC4', True),
        )
        ind = self.accessor(self.view(ib, None, 34963), ctype, len(idx), 'SCALAR')
        self.meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=ind, mode=4)]))
        return len(self.meshes) - 1

    def node(self, name, mesh=None, translation=(0, 0, 0), mirror=False, children=None):
        n = dict(name=name)
        if mesh is not None:
            n['mesh'] = mesh
            n['scale'] = [-QUANT if mirror else QUANT, QUANT, QUANT]
        if any(translation):
            n['translation'] = [round(v, 5) for v in translation]
        if children:
            n['children'] = children
        self.nodes.append(n)
        return len(self.nodes) - 1

    def write(self, path, roots, extras):
        doc = dict(asset=dict(version='2.0', generator='tools/blender/vehicles.py'), extensionsUsed=['KHR_mesh_quantization'],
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


TYPES = ('uaz', 'bukhanka', 'niva')


def main():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    w = GlbWriter()
    roots, results, stats = [], {}, {}
    for t in TYPES:
        if ONLY and t != ONLY:
            continue
        lod_nodes = []
        for lod in LODS:
            dims, hubs, out = build(t, lod)
            results[(t, lod)] = (dims, hubs, out)
            kids = []
            tris = 0
            for part in ('body', 'paint', 'glass', 'lamp', 'head'):
                if part in out:
                    mesh = w.mesh(f'{t}.{lod}.{part}', out[part])
                    kids.append(w.node(f'{t}.{lod}.{part}', mesh))
                    kids.append(w.node(f'{t}.{lod}.{part}.mirror', mesh, mirror=True))
                    tris += 2 * len(out[part]['index']) // 3
            wmesh = w.mesh(f'{t}.{lod}.wheel', out['wheel'])
            for name, (hx, hy, hz, s) in hubs.items():
                kids.append(w.node(f'{t}.{lod}.{name}', wmesh, (hx, hy, hz), mirror=s < 0))
            tris += 4 * len(out['wheel']['index']) // 3
            stats[f'{t}.{lod}'] = tris
            print({k: len(v['index']) // 3 for k, v in out.items()})
            print(f'{t} {lod}: {tris} triangles, {sum(len(v["verts"]) for v in out.values())} vertices')
            lod_nodes.append(w.node(f'{t}.{lod}', children=kids))
        roots.append(w.node(t, children=lod_nodes))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    w.write(OUT, roots, dict(source='tools/blender/vehicles.py', quant=QUANT, triangles=stats))
    print(f'GLB {OUT} {os.path.getsize(OUT)} bytes')
    if RENDER:
        render(results, RENDER)


def look_at(eye, target):
    from mathutils import Matrix
    f = (target - eye).normalized()
    r = f.cross(V(0, 1, 0)).normalized()
    u = r.cross(f)
    return Matrix(((r.x, u.x, -f.x), (r.y, u.y, -f.y), (r.z, u.z, -f.z))).to_euler()


PREVIEW_PAINT = {'uaz': '#3b4a2d', 'bukhanka': '#46553a', 'niva': '#a39270'}


def render(results, folder):
    os.makedirs(folder, exist_ok=True)
    scene = bpy.context.scene
    mat = bpy.data.materials.new('v')
    mat.use_nodes = True
    nt = mat.node_tree
    attr = nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.45
    nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    scene.cycles.device = 'CPU'
    scene.render.resolution_x, scene.render.resolution_y = 900, 560
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.6, 0.66, 0.75, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3
    scene.collection.objects.link(sun)
    # Game frame: y up. Sun from the front left, high.
    sun.rotation_euler = look_at(V(3, 6, 4), V(0, 0, 0))
    gme = bpy.data.meshes.new('ground')
    gme.from_pydata([(-20, 0, -20), (20, 0, -20), (20, 0, 20), (-20, 0, 20)], [], [(0, 3, 2, 1)])
    g = bpy.data.objects.new('ground', gme)
    scene.collection.objects.link(g)
    gm = bpy.data.materials.new('g')
    gm.use_nodes = True
    gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.7, .72, .76, 1)
    gme.materials.append(gm)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    for (t, lod), (dims, hubs, out) in results.items():
        paint = lin(PREVIEW_PAINT[t])
        objs = []
        def place(name, data, tf, flip=False):
            vs = data['verts']
            me = bpy.data.meshes.new(name)
            pts = [tf(p) for p, _, _, _ in vs]
            idx = data['index']
            faces = [tuple(idx[i:i + 3]) if not flip else (idx[i], idx[i + 2], idx[i + 1]) for i in range(0, len(idx), 3)]
            me.from_pydata(pts, [], faces)
            col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
            for i, (_, n, rgb, c) in enumerate(vs):
                rgb = tuple(a * b for a, b in zip(rgb, paint)) if c == PAINT else rgb
                col.data[i].color = (*rgb, 1)
            me.normals_split_custom_set_from_vertices([((-n[0] if flip else n[0]), n[1], n[2]) for _, n, _, _ in vs])
            me.materials.append(mat)
            o = bpy.data.objects.new(name, me)
            scene.collection.objects.link(o)
            objs.append(o)
        for part, data in out.items():
            if part == 'wheel':
                for name, (hx, hy, hz, s) in hubs.items():
                    place(name, data, lambda p, hx=hx, hy=hy, hz=hz, s=s: (hx + s * p[0], hy + p[1], hz + p[2]), flip=s < 0)
            else:
                place(part, data, lambda p: p)
                place(part + 'm', data, lambda p: (-p[0], p[1], p[2]), flip=True)
        views = {'side': (90, 7.5, 1.0, .95, 30), 'front': (0, 7.5, 1.0, .95, 30), 'rear': (180, 7.5, 1.0, .95, 30),
                 'threequarter': (35, 7.0, 1.6, .9, 32), 'close': (30, 3.2, 1.3, 1.0, 40)}
        if lod != 'near':
            views = {'threequarter': views['threequarter']}
        for name, (yaw, dist, h, tz, lens) in views.items():
            a = math.radians(yaw)
            target = V(0, tz, 0)
            cam.data.lens = lens
            # yaw 0 looks at the front (+z), 90 at the left side (+x).
            cam.location = target + V(math.sin(a) * dist, h - tz, math.cos(a) * dist)
            cam.rotation_euler = look_at(cam.location, target)
            scene.render.filepath = os.path.join(folder, f'{t}-{lod}-{name}.png')
            bpy.ops.render.render(write_still=True)
        for o in objs:
            bpy.data.objects.remove(o, do_unlink=True)


main()
