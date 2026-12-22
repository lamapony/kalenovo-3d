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
PAINT, DARK, RUBBER, GLASS, HEAD, CHROME, CANVAS, UNDER, TAIL, PLATE, RIM, AMBER, SNOW, WOOD, OLDWOOD = range(15)
PARTS = ('body', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR', 'lamp', 'glass', 'paint', 'head')
PART_OF = {PAINT: 'paint', GLASS: 'glass', TAIL: 'lamp', HEAD: 'head', SNOW: 'snow'}


def lin(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# Albedo per class (linear); PAINT is a shade (the instance paint multiplies it).
BASE = {
    PAINT: (1, 1, 1), DARK: lin('#262624'), RUBBER: lin('#191918'), GLASS: lin('#1c2326'), HEAD: lin('#d8dcd8'),
    CHROME: lin('#9a9c9c'), CANVAS: lin('#4a4c3a'), UNDER: lin('#161615'), TAIL: lin('#8c1a14'), PLATE: lin('#d9d9d2'),
    RIM: lin('#3a3f36'), AMBER: lin('#c8701c'),
    # Parked vehicles: snow on top, fresh light boards, old grey boards.
    SNOW: lin('#e9edf2'), WOOD: lin('#b89a72'), OLDWOOD: lin('#7d776c'),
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


def obox(m, c, u, v, hu, hv, hn, cls, faces=6, classes=None):
    """Oriented box: centre c, unit axes u, v (n = u x v), half sizes; faces=5 drops the -n face.
    classes: {'n': cls} for the +n face (the rest take cls)."""
    c, u, v = Vector(c), Vector(u).normalized(), Vector(v).normalized()
    n = u.cross(v).normalized()
    corners = {}
    for a in (-1, 1):
        for b in (-1, 1):
            for e in (-1, 1):
                corners[(a, b, e)] = m.bm.verts.new(c + u * (a * hu) + v * (b * hv) + n * (e * hn))
    quads = {
        'u+': [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)], 'u-': [(-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)],
        'v+': [(-1, 1, -1), (-1, 1, 1), (1, 1, 1), (1, 1, -1)], 'v-': [(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)],
        'n+': [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)], 'n-': [(-1, -1, -1), (-1, 1, -1), (1, 1, -1), (1, -1, -1)],
    }
    for k, q in quads.items():
        if faces == 5 and k == 'n-':
            continue
        m.face([corners[p] for p in q], (classes or {}).get(k[0], cls) if k == 'n+' else cls, inside=c)


def uaz(L):
    """UAZ-469 after the measured photographs (front axle at z = zf): a short nose whose face is one
    panel over the full width under a visor hood, wings one surface with the doors (flat tops just
    under the hood edge, a shoulder line at 1.1 running into the doors), the cabin far back behind a
    windshield leaning 22 degrees, low wide windows, a hard top in body colour with thin pillars."""
    d = UAZ
    st, det = L['round'], L['detail']
    zf = d['wheelbase'] / 2
    r = d['wheelRadius']
    hw = .89
    shell, parts = Mesh('shell'), Mesh('parts')
    Rr = .5
    zP, zR = zf + .46, -zf - .80          # front panel, body end
    zW = zf - .63                         # windshield foot
    lean = math.tan(math.radians(22))
    hood_y = lambda z: 1.17 + (1.36 - 1.17) * max(0.0, min(1.0, (zP - z) / (zP - zW)))
    belt = 1.30

    def shoulder(z):
        # Wing tops 12 cm under the hood's edge, rising into the belt line at the doors.
        return belt if z < zW - .02 else min(belt, hood_y(z) - .12)

    # Lower body: face panel, wings, doors and tub in one loft; both arches cut into it.
    zs = [zP, zP - .025, zP - .08, zW + .06, zW - .02, -zf - .74, zR + .03]
    for cz in (zf, -zf):
        zs += [cz + Rr * math.cos(math.radians(a)) for a in range(0, 181, 180 // (8 if det == 2 else 4 if det else 3))]
    zs = sorted(set(round(z, 4) for z in zs if zR <= z <= zP), reverse=True)
    zs = [z for z in zs if z <= zP] + ([zR] if zR not in zs else [])
    zs = sorted(set(zs), reverse=True)
    secs = []
    for z in zs:
        y0 = max(arch_y(z, zf, Rr, r - .04, .48), arch_y(z, -zf, Rr, r - .04, .48))
        y1 = shoulder(z)
        sd = [(1.1, .008)] if (det and y1 > 1.16) else [1.1 if y1 > 1.16 else y1 - .05]
        if y0 > y1 - .12:
            y0 = y1 - .12
        # Front corners rounded in plan (the wings curve round to the face).
        secs.append(dict(z=z, hw=hw - (.05 if z > zP - .01 else .016 if z > zP - .05 else 0), y0=y0, y1=y1, rb=.03, rt=.035 if y1 > 1.16 else .05, crown=.01, side=[max(y0 + .04, .62)] + sd if det else sd))
    n0 = max(len(s['side']) for s in secs)
    for s in secs:
        while len(s['side']) < n0:
            s['side'].insert(0, s['y0'] + s['rb'] + .005)

    def body(c, n):
        if n.y < -.6:
            return UNDER if det or c.y > .56 else None
        return PAINT
    loft(shell, secs, st, body)

    # Arch lips: a flat band round each arch, standing a little off the side.
    for cz in (zf, -zf) if det else ():
        steps = 6 if det == 2 else 4
        outer = [(cz + .57 * math.cos(math.radians(a)), r - .04 + .57 * math.sin(math.radians(a))) for a in range(0, 181, 180 // steps)]
        inner = [(cz + Rr * math.cos(math.radians(a)), r - .04 + Rr * math.sin(math.radians(a))) for a in range(180, -1, -(180 // steps))]
        clip = lambda q: (max(zR + .02, min(zP - .04, q[0])), max(q[1], .45))
        poly = [clip(q) for q in outer] + [clip(q) for q in inner]
        poly = [q for k, q in enumerate(poly) if k == 0 or (abs(q[0] - poly[k - 1][0]) > 1e-4 or abs(q[1] - poly[k - 1][1]) > 1e-4)]
        mirror_x(lambda s, poly=poly: extrude_x(shell, poly, s * (hw - .01), s * (hw + .022), PAINT))

    # Hood: overhangs the face like a visor with a rounded lip, rises to the windshield.
    hood = []
    hz = (zP + .045, zP + .02, zP - .04, zP - .4, zW + .45, zW + .1, zW - .01) if det else (zP + .045, zP - .04, zW - .01)
    for k, z in enumerate(hz):
        top = hood_y(min(z, zP))
        lo = top - .07 if k == 0 else (top - .1 if k == 1 else .95)
        hood.append(dict(z=z, hw=.79 if k else .77, y0=lo, y1=top - (.012 if k == 0 else 0), rb=.03 if k < 2 else .02, rt=.05, roof=.02, side=[lo + .03] if det else []))
    loft(shell, hood, st, lambda c, n: PAINT if n.y > -.3 else DARK)
    if det >= 1:
        # The raised middle of the hood, low and soft.
        ridge = [dict(z=z, hw=.34, y0=hood_y(z) + .005, y1=hood_y(z) + .035, rb=.01, rt=.03, roof=.006, side=[]) for z in (zP - .12, (zP + zW) / 2, zW + .12)]
        loft(shell, ridge, st, lambda c, n: PAINT if n.y > -.5 else None)
        # Louvres on the hood's side near the cabin, a small round repeater behind them.
        for s in (1, -1):
            for k in range(6 if det == 2 else 0):
                z = zW + .2 + k * .035
                box(parts, (min(s * .79, s * .797), shoulder(z) + .03, z), (max(s * .79, s * .797), shoulder(z) + .085, z + .014), DARK, 'px nx pz nz')
            lathe(parts, (s * (hw + .004), shoulder(zW + .1) - .06, zW + .1), 'x', [(.03, 0), (.028, .008), (0.0, .012)], max(6, L['lamp'] // 2), lambda i, j: AMBER, out_sign=s)

    # The face reaches up under the hood's lip.
    box(parts, (-.76, hood_y(zP) - .2, zP - .06), (.76, hood_y(zP) - .05, zP), PAINT, 'pz py px nx')
    # The face: two wide low mesh openings one above the other and three narrow slots, recessed in
    # the panel; round lamps in chrome rings near its ends, orange indicators under them.
    for (w, h, y) in ((.64, .11, .985), (.74, .13, .83)):
        pane(parts, V(0, y, zP + .006), V(1, 0, 0), V(0, 1, 0), w, h, .035, max(1, st), DARK, ring_w=.016 if det == 2 else 0, ring_cls=CHROME if y > .9 else PAINT, lift=.005)
    if det:
        for k in (-1, 0, 1):
            pane(parts, V(k * .2, .715, zP + .007), V(1, 0, 0), V(0, 1, 0), .14, .028, .01, 1, DARK)
    for s in (1, -1):
        lamp(parts, (s * .62, .92, zP - .02), 1, .095, .06, L['lamp'], HEAD, bezel=.022 if det == 2 else 0, bezel_cls=CHROME, simple=not det)
        if det:
            lamp(parts, (s * .62, .74, zP - .01), 1, .042, .03, max(6, L['lamp'] // 2), AMBER, ring_cls=CHROME)

    # Bumpers: a steel bar on two brackets, front and rear; blank plates.
    bf = 'px nx py ny pz nz' if det else 'px nx py pz nz'
    box(shell, (-.88, .44, zP + .03), (.88, .58, zf + .56), DARK, bf)
    box(shell, (-.86, .45, -2.05), (.86, .56, zR + .01), DARK, bf)
    if det >= 1:
        for s in (1, -1):
            box(shell, (s * .45 - .04, .38, zP - .05), (s * .45 + .04, .46, zP + .04), DARK)
        box(parts, (-.26, .47, zf + .56), (.26, .565, zf + .568), PLATE, 'pz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
        box(parts, (-.2, .6, zR - .01), (.2, .7, zR), PLATE, 'nz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})

    # Hard top in body colour: windshield frame leaning back 22 degrees, thin pillars, low wide
    # windows (1.40 to 1.86), rounded edges; the doors' window frames are part of it.
    rake = lambda y, x: -max(0.0, y - 1.36) * lean
    tz = [zW + .02, zW - .06, -.14, -.24, -.87, -.97, -1.84, zR] if det else [zW + .02, zW - .06, -.19, -.92, zR]
    tops = [dict(z=z, hw=.862, y0=belt - .03, y1=2.0, rb=.01, rt=.09, roof=.015, tumble=.035, side=[1.40, 1.86], dz=rake if k < 2 else None) for k, z in enumerate(tz)]
    win = ((zW - .06, -.14), (-.24, -.87), (-.97, -1.84)) if det else ((zW - .06, -.19), (-.19, -.92), (-.92, zR + .1))

    def top(c, n):
        if n.y < -.5:
            return None
        zz = c.z - rake(c.y, 0) if c.z > zW - .2 else c.z  # the A pillar leans with the windshield
        if abs(n.x) > .6 and 1.40 < c.y < 1.86 and any(z1 < zz < z0 for z0, z1 in win):
            return GLASS
        return PAINT
    loft(shell, tops, st, top, cap_cls=(PAINT, PAINT))
    # Windshield: two panes either side of a thin post, rubber round them; wipers at the foot.
    tilt = V(0, 1, -lean).normalized()
    yc = (1.40 + 1.88) / 2
    for s in (1, -1):
        c = V(s * .42, yc, zW + .02 + rake(yc, 0) + .012)
        pane(parts, c, V(1, 0, 0), tilt, .74, (1.88 - 1.40) / tilt.y, .03, max(1, st), GLASS, ring_w=.014 if det else 0, lift=.006)
        if det:
            obox(parts, V(s * .3, 1.43, zW + .03 - .03 * lean), V(1, 0, 0), tilt, .2, .006, .008, DARK)
    # Rear window in the tailgate (above the spare wheel).
    pane(parts, V(0, 1.64, zR - .006), V(-1, 0, 0), V(0, 1, 0), 1.2, .4, .05, max(1, st), GLASS, ring_w=.016 if det else 0, lift=.004)

    # Doors: shut lines slanting forward at the bottom, outside hinges, handles, the fuel flap
    # between the doors; mirrors on arms at the front doors.
    for s in (1, -1):
        x = s * (hw + .002)
        if det == 2:
            for (zt, zb, yb) in ((zW - .03, zW - .03, .5), (-.19, -.07, .5), (-.92, -.8, .72)):
                # Pieces along the side's own chords (side points .62 and the 1.1 crease, y0 .48
                # and the belt between the arches), 6 mm outside them: never in the paint's plane.
                def sx(y):
                    t = (y - .48) / (belt - .48)
                    return hw + .01 * 4 * t * (1 - t)
                knots = [(.62, sx(.62)), (1.1, sx(1.1) + .008), (belt - .035, sx(belt - .035))]
                chord = lambda y: next(xa + (xb - xa) * (y - ya) / (yb_ - ya) for (ya, xa), (yb_, xb) in zip(knots, knots[1:]) if y <= yb_ + 1e-9) if y >= .62 else knots[0][1]
                ys = [yb] + [k for k, _ in knots[1:-1] if yb < k < belt - .035] + [belt - .035]
                for ya, yb2 in zip(ys, ys[1:]):
                    za, zb2 = zb + (zt - zb) * (ya - yb) / (belt - .035 - yb), zb + (zt - zb) * (yb2 - yb) / (belt - .035 - yb)
                    xa, xb = chord(ya) + .006, chord(yb2) + .006
                    vv = V(xb - xa, yb2 - ya, zb2 - za)
                    obox(parts, V(s * (xa + xb) / 2, (ya + yb2) / 2, (za + zb2) / 2), V(0, 0, 1), V(s * vv.x, vv.y, vv.z) * -s, .004, vv.length / 2, .002, DARK, faces=5)
        if det >= 1:
            for z0 in (zW - .06, -.11) if det == 2 else ():
                for hy in (.72, 1.12):
                    box(parts, (min(s * hw, x + s * .02), hy, z0 - .05), (max(s * hw, x + s * .02), hy + .06, z0 + .012), PAINT)
            for zh in (-.12, -.82):
                box(parts, (min(s * hw, x + s * .038), 1.2, zh + .02), (max(s * hw, x + s * .038), 1.225, zh + .13), CHROME)
            box(parts, (min(s * hw, x + s * .006), .8, -.34), (max(s * hw, x + s * .006), .9, -.25), PAINT, 'px nx py ny pz nz', classes={'py': DARK, 'ny': DARK, 'pz': DARK, 'nz': DARK})
        if det:
            box(parts, (min(s * .87, s * 1.0), 1.4, zW - .12), (max(s * .87, s * 1.0), 1.42, zW - .1), DARK)
        box(parts, (min(s * .97, s * 1.08), 1.36, zW - .15), (max(s * .97, s * 1.08), 1.52, zW - .1), DARK, 'px nx py ny pz nz' if det else 'pz px nx')

    # Rear: tail lamps on the tub's back, the spare wheel on the tailgate.
    for s in (1, -1):
        box(parts, (s * .74 - .06, .74, zR - .015), (s * .74 + .06, .92, zR + .002), TAIL, 'nz px nx py ny' if det else 'nz', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
    sl = LOD['mid'] if det == 2 else LOD['far']
    spare = wheel_profile(.36, .22, sl, r_rim=.19, spare=sl is LOD['far'])
    lathe(parts, (0, 1.05, zR - .15), 'z', spare['profile'], sl['wheel'] + 4 * (det == 2) - (not det), spare['classify'], spare['bump'], out_sign=-1)
    if det:
        box(parts, (-.06, .98, zR - .05), (.06, 1.12, zR + .01), DARK)

    # Underside: frame rails, axles, tank, all dark, behind the sills.
    if not det:
        return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM
    box(shell, (-.48, .3, -1.95), (-.36, .48, zP - .02), UNDER)
    box(shell, (.36, .3, -1.95), (.48, .48, zP - .02), UNDER)
    for z in (-zf, zf):
        box(parts, (-.66, r - .06, z - .06), (.66, r + .06, z + .06), UNDER, 'py ny pz nz')
        box(parts, (-.12, r - .09, z - .12), (.12, r + .1, z + .12), UNDER)
    box(shell, (-.6, .32, -1.8), (.6, .48, -1.45), UNDER)
    return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM


# --- the UAZ-452-like van ("bukhanka") -----------------------------------------------------------

VAN = dict(length=4.46, width=1.97, height=2.06, wheelbase=2.3, track=1.44, wheelRadius=.39, wheelWidth=.24, clearance=.3)


def van(L, cab=False):
    """UAZ-452 after the measured photographs (front axle at z = zf): one loaf whose full round nose
    bulges ahead of the windshield (foremost at +1.0 m, y 1.0) and wraps round to the doors (plan
    radius .3), a step back to a wide low windshield leaning 27.5 degrees, a roof with a visor lip and
    a soft crown; lamps in shallow dishes with the indicators below them, a blank hatch and a
    trapezoid grille standing on the bumper; the front wheel under the cab door. cab: only the cab of
    the UAZ-3303 flatbed (the parked truck): it ends in a flat back wall behind the cab door."""
    d = VAN
    st, det = L['round'], L['detail']
    zf, r = d['wheelbase'] / 2, d['wheelRadius']
    hw, zB = .975, (zf - .55 if cab else -2.2)
    zW = zf + .73                     # windshield foot at the corner
    zN = zf + 1.0                     # foremost point of the nose
    yW0, yW1 = 1.38, 1.86             # windshield glass
    lean = math.tan(math.radians(27.5))
    shell, parts = Mesh('shell'), Mesh('parts')
    R = .48
    rake = lambda y, x: -max(0.0, y - yW0 + .02) * lean

    def arches(z):
        return max(arch_y(z, zf, R, r - .03, .52), arch_y(z, -zf, R, r - .03, .52))
    zs = [zW - .06]
    for cz in (zf, -zf):
        zs += [cz + R * math.cos(math.radians(a)) for a in range(0, 181, 180 // (8 if det == 2 else 4))]
    zs += [-1.95, zB + .12]
    zs = sorted(set(round(z, 4) for z in zs if zB + .11 < z < zW - .05), reverse=True)
    if det == 2:
        side = [(1.42, 0.0), (1.445, .012), (1.47, 0.0), (1.92, .016)]
    elif det:
        # No belt crease on the phone level: its collapse merged the crease ring (12 mm out) with
        # the ring at the window foot and left the wall under the glass in the glass's plane.
        side = [(1.42, 0.0), (1.47, 0.0), (1.92, .016)]
    else:
        side = [1.445, 1.92]

    def sec(z, k=1.0, y0=None, dz=None):
        lo = min(arches(z) if y0 is None else y0, 1.0)
        # Every section stays behind the windshield plane (no wall of roof ahead of it).
        cut = lambda y, x, z=z: min(0.0, zW + .02 + rake(y, x) - z)
        return dict(z=z, hw=hw * k, y0=lo, y1=d['height'], rb=.05, rt=.12 + (1 - k) * .4, roof=.035, tumble=.03, side=list(side), dz=cut)
    # Cab front: the windshield plane leaning back (the nose covers it below the foot).
    secs = [sec(zW + .02, .955, y0=.6), sec(zW - .03, .99, y0=.58)] + [sec(z) for z in zs] + [sec(zB + .05, .985, y0=.58), sec(zB, .94, y0=.62)]

    def body(c, n):
        if n.y < -.6:
            return UNDER if det or c.y > .6 else None
        return PAINT
    loft(shell, secs, st, body, cap_cls=(PAINT, PAINT))

    # The nose: a round loaf end from the windshield foot to +1.0 m, round in plan (radius .3),
    # fullest at the lamps (y 1.0), a superellipse in profile.
    ts = (0, .3, .5, .65, .78, .87, .93, .97, .995) if det == 2 else (0, .5, .78, .93, .995) if det else (0, .6, .9, .995)
    nose = []
    for t in ts:
        z = zW - .03 + t * (zN - zW + .03)
        top = 1.0 + (yW0 - .01 - 1.0) * (1 - t ** 2.5) ** (1 / 2.5)
        bot = 1.0 - (1.0 - .58) * (1 - t ** 4) ** .25
        dzp = (z - (zN - .3))
        w = hw - (.3 - math.sqrt(max(0.0, .09 - dzp * dzp))) if dzp > 0 else hw
        h = top - bot
        nose.append(dict(z=z, hw=w * (.99 if t == 0 else 1), y0=bot, y1=top, rb=min(.1, h * .3), rt=min(.22, h * .42), crown=.01, side=[]))
    loft(shell, nose, st, lambda c, n: UNDER if n.y < -.7 and c.y < .7 else PAINT)

    # Roof visor over the windshield.
    tilt = V(0, 1, -lean).normalized()
    ytop = d['height'] - .1
    if det:
        obox(shell, V(0, ytop + .03, zW + rake(ytop, 0) + .03), V(1, 0, 0), V(0, 0, 1), hw * .9, .05, .015, PAINT)
    # Windshield: one wide low pane with rounded corners in rubber; wipers.
    yc = (yW0 + yW1) / 2
    c = V(0, yc, zW + .02 + rake(yc, 0) + (.006 if det else .015))
    pane(parts, c, V(1, 0, 0), tilt, 1.66, (yW1 - yW0) / tilt.y, .1, max(1, st), GLASS, ring_w=.03 if det else 0, lift=.008)
    if det:
        for s in (1, -1):
            obox(parts, V(s * .3, yW0 + .05, zW + .03 + rake(yW0 + .05, 0)), V(1, 0, 0), tilt, .24, .006, .008, DARK)
    # Face: lamps in shallow dishes, indicators below, a blank hatch, the trapezoid grille on the bumper.
    for s in (1, -1):
        lamp(parts, (s * .61, 1.0, zN - .022), 1, .085, .05, L['lamp'], HEAD, bezel=.03 if det == 2 else 0, bezel_cls=DARK, simple=not det)
        if det:
            lamp(parts, (s * .61, .75, zN - .017), 1, .038, .03, max(6, L['lamp'] // 2), AMBER, ring_cls=CHROME)
    if det:
        pane(parts, V(0, 1.18, zN - .012), V(1, 0, 0), V(0, 1, -.15), .44, .12, .02, 1, PAINT, ring_w=.01, ring_cls=DARK, lift=.004)
    gy0, gy1, gz0, gz1 = .6, .96, zN + .004, zN + .012
    pts = [V(-.42, gy0, gz0), V(.42, gy0, gz0), V(.325, gy1, gz1), V(-.325, gy1, gz1)]
    shell_back = [p + V(0, 0, -.08) for p in pts]
    parts.face(pts, DARK, out=V(0, 0, 1))
    for a, b in ((0, 1), (1, 2), (2, 3), (3, 0)):
        parts.face([pts[a], pts[b], shell_back[b], shell_back[a]], CHROME if det else DARK, inside=(0, .78, zN - .1))
    bf = 'px nx py ny pz nz' if det else 'px nx py pz nz'
    box(shell, (-.98, .45, zN - .06), (.98, .6, zN + .05), DARK, bf)
    if not cab:
        box(shell, (-.98, .45, zB - .06), (.98, .6, zB + .04), DARK, bf)
    if det:
        box(parts, (-.26, .47, zN + .05), (.26, .58, zN + .058), PLATE, 'pz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
        if not cab:
            box(parts, (-.2, .62, zB - .012), (.2, .72, zB), PLATE, 'nz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
    # Side windows with rounded corners (1.47 to 1.93): cab door, side door and two saloon windows;
    # door shut lines (the cab door from +.75 to -.40 m, over the front wheel), handles, mirrors.
    xs = hw + (.004 if det else .012)
    wy = (1.47 + 1.93) / 2
    for s in (1, -1):
        for zc, w in ((zf + .2, .66),) if cab else ((zf + .2, .66), (zf - .78, .5), (-.5, .78), (-1.36, .78)):
            pane(parts, V(s * xs, wy, zc), V(0, 0, 1) * (-s), V(0, 1, 0), w, .46, .07, max(1, st), GLASS, ring_w=.022 if det else 0, lift=.006)
        if det:
            for zz in (zf + .75, zf - .40) if cab else (zf + .75, zf - .40, -.05, -1.82):
                box(parts, (min(s * hw, s * (hw + .004)), .6, zz - .004), (max(s * hw, s * (hw + .004)), 1.92, zz + .004), DARK, 'px nx')
            for zh in (zf - .3,) if cab else (zf - .3, -.15):
                box(parts, (min(s * hw, s * (hw + .025)), 1.3, zh), (max(s * hw, s * (hw + .025)), 1.325, zh + .12), CHROME)
        box(parts, (min(s * .9, s * 1.12), 1.5, zW - .2), (max(s * .9, s * 1.12), 1.52, zW - .17), DARK, 'px nx py ny pz nz' if det else 'pz px nx')
        box(parts, (min(s * 1.08, s * 1.15), 1.4, zW - .22), (max(s * 1.08, s * 1.15), 1.62, zW - .16), DARK, 'px nx py ny pz nz' if det else 'pz px nx')
    if cab:
        # Back wall: one small window; nothing else (the bed stands behind it).
        pane(parts, V(0, 1.68, zB - (.005 if det else .014)), V(-1, 0, 0), V(0, 1, 0), .7, .3, .06, max(1, st), GLASS, ring_w=.02 if det else 0, lift=.006)
        return d, [shell], [parts], None, RIM
    # Rear: two doors with rounded windows, tall tail lamps, mud flaps.
    for s in (1, -1):
        pane(parts, V(s * .42, 1.6, zB - (.005 if det else .014)), V(-1, 0, 0), V(0, 1, 0), .6, .44, .08, max(1, st), GLASS, ring_w=.02 if det else 0, lift=.006)
        box(parts, (s * .86 - .06, .72, zB - .02), (s * .86 + .06, 1.08, zB + .005), TAIL, 'nz px nx py ny' if det else 'nz', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
        if det:
            box(parts, (min(s * .72, s * .95), .3, -zf - .5), (max(s * .72, s * .95), .62, -zf - .49), RUBBER)
    if det:
        box(parts, (-.004, .74, zB - .012), (.004, 1.9, zB), DARK, 'nz')
    if not det:
        return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM
    # Underside: frame rails and axles.
    for s in (1, -1):
        box(shell, (min(s * .38, s * .5), .32, -2.0), (max(s * .38, s * .5), .52, 1.95), UNDER)
    if cab:
        return d, [shell], [parts], None, RIM
    for z in (-zf, zf):
        box(parts, (-.66, r - .06, z - .06), (.66, r + .06, z + .06), UNDER, 'py ny pz nz')
        box(parts, (-.12, r - .09, z - .12), (.12, r + .1, z + .12), UNDER)
    return d, [shell], [parts], wheel_profile(r, d['wheelWidth'], L, r_rim=.19), RIM


# --- the VAZ-2121-like Niva ----------------------------------------------------------------------

NIVA = dict(length=3.74, width=1.68, height=1.64, wheelbase=2.2, track=1.43, wheelRadius=.34, wheelWidth=.2, clearance=.22)


def niva(L):
    """VAZ-2121 after the measured photographs (front axle at z = zf): high flanks and low windows
    (belt 1.11, windows to 1.50), the hood wrapping over the wings from .96 at the face to 1.15 at a
    windshield leaning back 43 degrees, its shut line running along the side at .92 as a crease to the
    tail; the black grille over the whole width between the wing ends with the round lamps at its
    ends and wide indicators above them; flared arch lips; a tailgate leaning forward 25 degrees."""
    d = NIVA
    st, det = L['round'], L['detail']
    zf, r = d['wheelbase'] / 2, d['wheelRadius']
    hw, belt = .82, 1.11
    zP, zB = zf + .55, -zf - .78        # face, body end
    zW = .50                            # windshield foot (hood 1.15 there)
    wl = math.tan(math.radians(43))
    tl = math.tan(math.radians(25))
    shell, parts = Mesh('shell'), Mesh('parts')
    R = .42

    def hood(z):
        return .96 + (1.15 - .96) * max(0.0, min(1.0, (zP - z) / (zP - zW)))

    # Lower body: the hood wraps over the wings to the belt line, both arches cut in.
    zs = [zP - .03, zP - .25, zW + .1, zW, zW - .04]
    for cz in (zf, -zf):
        zs += [cz + R * math.cos(math.radians(a)) for a in range(0, 181, 180 // (4 + 2 * st if det else 3))]
    zs += [zB + .25, zB + .06]
    zs = sorted(set(round(z, 4) for z in zs if zB < z < zP), reverse=True)

    def lo(z):
        return max(arch_y(z, zf, R, r - .03, .36), arch_y(z, -zf, R, r - .03, .36))

    def top(z):
        return hood(z) if z >= zW - .01 else belt

    def sec(z, k=1.0):
        y0, y1 = lo(z), top(z) - (1 - k) * .03
        side = [max(.6, y0 + .05), (.92, .008)] if det else [max(.6, y0 + .05)]
        return dict(z=z, hw=hw * k, y0=y0 if k == 1 else .42, y1=y1, rb=.05, rt=min(.07, y1 - .935), crown=.015, roof=.012, side=side)
    secs = [sec(zP, .95)] + [sec(z) for z in zs] + [sec(zB, .96)]

    def lower(c, n):
        if n.y < -.6:
            return UNDER if det or c.y > .4 else None
        return PAINT
    loft(shell, secs, st, lower)

    # Flared lips round the arches.
    if det:
        for cz in (zf, -zf):
            steps = 6 if det == 2 else 4
            outer = [(cz + (R + .06) * math.cos(math.radians(a)), r - .03 + (R + .06) * math.sin(math.radians(a))) for a in range(0, 181, 180 // steps)]
            inner = [(cz + R * math.cos(math.radians(a)), r - .03 + R * math.sin(math.radians(a))) for a in range(180, -1, -(180 // steps))]
            clip = lambda q: (max(zB + .02, min(zP - .04, q[0])), max(q[1], .36))
            poly = [clip(q) for q in outer] + [clip(q) for q in inner]
            mirror_x(lambda s, poly=poly: extrude_x(shell, poly, s * (hw - .01), s * (hw + .022), PAINT))

    # Greenhouse: windshield leaning back 43 degrees, long door window, quarter window, a roof, the
    # tailgate leaning forward 25 degrees.
    ws = lambda z: 1.15 + (zW - z) / wl
    front = [zW + .02, .45, .3, .15] + ([.07] if det == 2 else []) if det else [zW + .02, .3, .07]
    # Pillars: B between the door and quarter windows, C behind the quarter window.
    prof = [(z, ws(z)) for z in front] + [(0.0, 1.64), (-.52, 1.64), (-.6, 1.64), (-1.36, 1.64), (-1.46, 1.64)]
    rear = [zB + .33, zB + .25, zB + .18, zB + .1, zB + .03] if det else [zB + .3, zB + .18, zB + .03]
    prof += [(z, min(1.64, belt + (z - zB) / tl) if z < zB + .25 else (1.62 if z < zB + .3 else 1.64)) for z in rear]
    gh = []
    for z, y1 in prof:
        h = max(y1 - belt, .03)
        rt = min(.06, h * .3)
        gh.append(dict(z=z, hw=.79 - .05 * (h / .53), y0=belt, y1=belt + h, rb=.005, rt=rt, tumble=.04, side=[belt + .005, min(1.50, belt + h - rt - .005)] if h > .3 else [belt + .005 + h * .1, belt + h * .3]))

    def green(c, n):
        if n.y < -.5:
            return None
        if n.z > .35 and abs(c.x) < .66 and c.y < 1.6:
            return GLASS
        if abs(n.x) > .55 and belt + .005 < c.y < 1.50:
            if -.52 < c.z < zW - (c.y - 1.15) * wl - .08 or -1.36 < c.z < -.6:
                return GLASS
        return PAINT
    loft(shell, gh, st, green, cap_cls=(PAINT, PAINT))
    # Tailgate window (leaning forward), black grille with the round lamps at its ends, indicators above.
    tilt = V(0, 1, tl).normalized()
    yc = (1.19 + 1.55) / 2
    pane(parts, V(0, yc, zB + (yc - belt) * tl - (.004 if det else .012)), V(-1, 0, 0), tilt, 1.06, (1.55 - 1.19) / tilt.y, .06, max(1, st), GLASS, ring_w=.02 if det else 0, lift=.006)
    box(parts, (-.75, .62, zP - .01), (.75, .85, zP + .007), DARK, 'pz')
    for s in (1, -1):
        lamp(parts, (s * .6, .735, zP - .005), 1, .08, .05, L['lamp'], HEAD, bezel=.015 if det else 0, bezel_cls=DARK, simple=not det)
        if det:
            box(parts, (s * .6 - .1, .865, zP - .03), (s * .6 + .1, .91, zP + .004), AMBER, 'pz py ny px nx', classes={'py': DARK, 'ny': DARK, 'px': DARK, 'nx': DARK})
        box(parts, (s * .62 - .13, .62, zB - .015), (s * .62 + .13, .78, zB + .02), TAIL, 'nz px nx py ny' if det else 'nz', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
    if det:
        for k in range(3):
            box(parts, (-.46, .66 + k * .06, zP + .007), (.46, .68 + k * .06, zP + .015), DARK, 'pz py ny')
    bf = 'px nx py ny pz nz' if det else 'px nx py pz nz'
    box(shell, (-.84, .4, zP - .03), (.84, .54, zf + .62), DARK, bf)
    box(shell, (-.84, .4, zB - .06), (.84, .54, zB + .02), DARK, bf)
    xs = hw + .006
    for s in (1, -1):
        if det:
            if s > 0:
                box(parts, (-.25, .42, zf + .62), (.25, .53, zf + .628), PLATE, 'pz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
                box(parts, (-.2, .82, zB - .012), (.2, .92, zB), PLATE, 'nz px nx py ny', classes={'px': DARK, 'nx': DARK, 'py': DARK, 'ny': DARK})
            for zz in (.47, -.62):
                box(parts, (min(s * hw, s * xs), .42, zz - .004), (max(s * hw, s * xs), belt, zz + .004), DARK, 'px nx')
            box(parts, (min(s * hw, s * (hw + .025)), 1.0, -.5), (max(s * hw, s * (hw + .025)), 1.025, -.38), CHROME)
            # Three slanted slots in the rear pillar.
            for k in range(3):
                obox(parts, V(s * .742, 1.32 + k * .07, -1.52), V(0, 0, 1), V(0, 1, .5), .07, .012, .006, DARK)
        box(parts, (min(s * .78, s * .97), 1.14, zW - .12), (max(s * .78, s * .97), 1.26, zW - .06), DARK, 'px nx py ny pz nz' if det else 'pz px nx')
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
    # Cap ngons stay too: a collapse slides a vertex freely in their plane (it went below the ground).
    for f in m.bm.faces:
        if len(f.verts) > 4:
            keep.update(v.index for v in f.verts)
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


# --- the two parked vehicles (src/village/parked.js) ----------------------------------------------
# Same frame, classes and file format; static: the wheels are part of the body (no wheel nodes),
# a "snow" part carries the winter cover (the loader drops it in summer). `--parked` writes
# public/models/parked.glb.

def hn(x, z, k=0):
    """Deterministic hash noise 0..1 of a place."""
    v = math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453
    return v - math.floor(v)


def snow_slab(m, x0, x1, z0, z1, top, dmax, nx, nz, edge=.12, dmin=.03):
    """Snow on a top surface y = top(x, z) over x0..x1, z0..z1 (x0 = 0: the middle, no edge there):
    dmin..dmax deep, a few mm at the open edges, uneven; a grid and a rim down to the surface."""
    def depth(x, z):
        e = min(x1 - x, (x - x0) if x0 > 0 else 9, z1 - z, z - z0)
        t = max(0.0, min(1.0, e / edge))
        d = dmin + (dmax - dmin) * hn(round(x, 3), round(z, 3), 1) ** .7
        return .004 + (d - .004) * (t * t * (3 - 2 * t))
    xs = [x0 + (x1 - x0) * i / nx for i in range(nx + 1)]
    zs = [z0 + (z1 - z0) * j / nz for j in range(nz + 1)]
    grid = [[m.bm.verts.new(V(x, top(x, z) + depth(x, z), z)) for x in xs] for z in zs]
    for j in range(nz):
        for i in range(nx):
            m.face([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]], SNOW, out=V(0, 1, 0))
    edges = [([grid[0][i] for i in range(nx + 1)], V(0, 0, -1)), ([grid[nz][i] for i in range(nx + 1)], V(0, 0, 1)),
             ([grid[j][nx] for j in range(nz + 1)], V(1, 0, 0))]
    if x0 > 0:
        edges.append(([grid[j][0] for j in range(nz + 1)], V(-1, 0, 0)))
    for row, out in edges:
        low = [m.bm.verts.new(V(v.co.x, top(v.co.x, v.co.z) - .006, v.co.z)) for v in row]
        for k in range(len(row) - 1):
            m.face([row[k], row[k + 1], low[k + 1], low[k]], SNOW, out=out)


def parked_wheel(r, w, L, r_rim, lug=0.0, rim=RIM):
    """The mid wheel profile (seven bands; the parked near level stays under the phone's budget)
    with lugs on the tread when lug > 0 (a chunky tyre at no extra triangles); far: the far one."""
    wp = wheel_profile(r, w, dict(L, detail=min(1, L['detail'])), r_rim=r_rim, rim=rim)
    if L['detail']:
        # No inner sidewall band (it faces the frame and is never seen).
        prof = wp['profile'][1:]
        wp = dict(profile=prof, classify=lambda i, j, c=wp['classify']: c(i + 1, j), bump=None)
        if lug:
            wp['bump'] = lambda i, j: -lug if i in (1, 2) and j % 2 else 0.0
    return wp


def hub_y(r, segs):
    """Hub height that puts the lathe's lowest tread vertex on the ground (y = 0)."""
    off = min(abs((2 * math.pi * j / segs - 1.5 * math.pi + math.pi) % (2 * math.pi) - math.pi) for j in range(segs))
    return r * math.cos(off)


TRUCK = dict(length=4.46, width=2.04, height=2.2, wheelbase=2.3, track=1.44, wheelRadius=.39, wheelWidth=.24, clearance=.22)
TRUCK_AXLES = (1.15, -1.15)
TRUCK_BED = dict(floor=1.04, hw=1.02, z0=-2.18, z1=.52, fresh=(1.05, 1.205, 1.36, 1.515), old=((1.6, 1.83), (1.88, 2.1)), post=2.17)


def truck(L, winter=True):
    """UAZ-3303 flatbed (tolstikhina-n-1944), +z the nose (to the gate): the van's forward-control
    cab (van(L, cab=True): nose, windscreen, doors, lamps) with a flat back wall, two axles under
    it; a plank bed whose floor is 1.04 m up: light fresh sides three planks high with dark steel
    straps, above them two rows of old grey boards with ragged ends and gaps, nailed to grey
    uprights that reach down over the fresh planks and stand above the cab roof; frame, tank and
    mudflaps under the bed."""
    st, det = L['round'], L['detail']
    # The cab one step less round than the van's near level (the phone's 2,500 triangles).
    _, shells, partss, _, _ = van(dict(L, round=max(1, L['round'] - 1), lamp=8) if det == 2 else L, cab=True)
    shell, parts = shells[0], partss[0]
    r, B = TRUCK['wheelRadius'], TRUCK_BED
    zb0, zb1, hw, fl = B['z0'], B['z1'], B['hw'], B['floor']
    # Wheels (static, part of the body), a chunky tread.
    wp = parked_wheel(r, TRUCK['wheelWidth'], L, .19, lug=.02)
    segs = {2: 10, 1: 10, 0: 6}[det]   # even: the lugs alternate
    for z in TRUCK_AXLES:
        lathe(parts, (TRUCK['track'] / 2, hub_y(r, segs), z), 'x', wp['profile'], segs, wp['classify'], wp['bump'], out_sign=1)
    # Frame under the bed, cross beams, tank between the axles, mudflaps, rear beam with lamps.
    box(parts, (.3, .86, zb0 + .02), (.52, .96, zb1 - .04), UNDER, 'px nx ny pz nz')
    if det:
        for z in (-1.9, -.4):
            box(parts, (0, .7, z - .04), (.9, .86, z + .04), UNDER, 'px ny pz nz')
        box(parts, (.56, .42, -.6), (.92, .74, .05), DARK, 'px py ny pz nz')                 # tank
    box(parts, (.5, .26, -1.64), (.95, .72, -1.625), RUBBER, 'px nx pz nz')                 # mudflap
    box(parts, (0, .72, zb0 - .06), (.98, .86, zb0 + .04), DARK, 'px py ny pz nz')
    box(parts, (.74, .74, zb0 - .07), (.94, .84, zb0 - .06), TAIL, 'nz')
    if det:
        box(parts, (0, .73, zb0 - .07), (.15, .85, zb0 - .062), PLATE, 'nz')
    # Floor, then the fresh sides: three light planks, tailgate and headboard the same.
    box(shell, (0, fl - .08, zb0), (hw, fl, zb1), WOOD, 'px py ny pz nz', classes={'ny': UNDER})
    fr = B['fresh']
    planks = list(zip(fr[:-1], fr[1:])) if det else [(fr[0], fr[-1])]
    for y0, y1 in planks:
        y1 -= .008 if det else 0
        box(parts, (hw - .04, y0, zb0), (hw, y1, zb1), WOOD, 'px nx py ny')
        box(parts, (0, y0, zb0), (hw - .04, y1, zb0 + .04), WOOD, 'py ny pz nz')
    # Headboard behind the cab: one board (hidden by the cab but for its top).
    box(parts, (0, fr[0], zb1 - .04), (hw - .04, fr[-1], zb1), WOOD, 'py nz')
    # Dark steel straps over the fresh planks (between the uprights), on the tailgate too.
    posts = (.42, -.36, -1.14, -1.92) if det else (.42, -1.14)
    if det:
        for z in (.05, -.75, -1.53, -2.18):
            box(parts, (hw, fl - .06, z - .025), (hw + .008, fr[-1] + .02, z + .025), DARK, 'px pz nz py')
        for x in (.3, .8):
            box(parts, (x - .025, fl - .06, zb0 - .008), (x + .025, fr[-1] + .02, zb0), DARK, 'nz px nx py')
    # Grey uprights outside the planks, their tops .05 to .15 above the cab roof (2.06).
    for k, z in enumerate(posts):
        top = B['post'] - .06 * hn(z, 2, 4)
        lean = (hn(z, 1, 2) - .5) * .05
        obox(parts, V(hw + .046, (fl + .1 + top) / 2, z), V(0, 0, 1), V(lean, 1, 0), .045, (top - fl - .1) / 2, .02, OLDWOOD)
    # Two rows of old grey boards nailed to them, ragged ends, gaps, a little tilt.
    if det:
        segs_ = (((zb1 - .02, -.55), (-.62, -1.7), (-1.78, zb0 + .1)), ((zb1 - .1, -1.0), (-1.08, zb0 + .25)))
    else:
        segs_ = (((zb1 - .02, zb0 + .1),), ((zb1 - .1, zb0 + .25),))
    for (y0, y1), row in zip(B['old'], segs_):
        for z1, z0 in row:
            tilt = (hn(z0, y0, 5) - .5) * .03
            obox(parts, V(hw + .004, (y0 + y1) / 2, (z0 + z1) / 2), V(0, tilt, 1), V(0, 1, 0), (z1 - z0) / 2, (y1 - y0) / 2, .012, OLDWOOD)
    if det:
        # The rear: one old board across, ragged.
        obox(parts, V(.52, 1.71, zb0 - .02), V(1, 0, 0), V(0, 1, 0), .47, .1, .015, OLDWOOD)
    if winter:
        g = {2: (2, 3), 1: (2, 3), 0: (1, 1)}[det]
        snow_slab(parts, 0, .78, .72, 1.72, lambda x, z: 2.055 - .05 * (x / .78) ** 2, .06, g[0], g[1])
        snow_slab(parts, 0, hw - .05, zb0 + .05, zb1 - .05, lambda x, z: fl, .07, g[0], g[1] + 1, edge=.2)
        if det:
            for yy, za, zz in ((fr[-1], zb0, zb1), (B['old'][0][1], zb0 + .1, zb1 - .02), (B['old'][1][1], zb0 + .25, zb1 - .1)):
                box(parts, (hw - .03, yy + .002, za + .04), (hw + .026, yy + .02 + .015 * hn(yy, za, 3), zz - .04), SNOW, 'px py nx')
    return TRUCK, [shell], [parts]


CAR = dict(length=4.4, width=1.75, height=1.49, wheelbase=2.7, track=1.5, wheelRadius=.31, wheelWidth=.2, clearance=.14)
# The liftback's tail, one skin: in plan an ellipse quarter from the side (depth back from the
# body's end) to the middle (zM), so the middle lies ~.14 behind the lamp corners and the corner
# radius is depth^2 / hw (~.22); in profile the plate field is upright and a little hollow, the
# skin swells out .11 from .62 m down (widest at .5) and rolls in under the car at .25; the dark
# lip juts .1 over the field. The offsets fade in over the first .3 m from the side (no edge at
# the wheel arch). Lamps lie in the skin on the corner: .64 to .97 m high, clear above .86.
TAIL_SKIN = dict(zM=-2.12, depth=.436, hollow=1.0, lip=.1,
                 rows=[(.24, .26), (.27, -.03), (.34, -.08), (.42, -.105), (.5, -.11), (.57, -.085), (.64, -.02), (.75, .012), (.86, .01), (.97, 0.0), (1.0, 0.0), (1.003, -.1), (1.045, -.1)],
                 lamp=(.64, .86, .97), lamp_s=(.12, .36))


def tail_skin(m, hw, zS, y_top, det):
    """The x >= 0 half of the liftback's tail as one grid of quads (rows by height, columns along
    the plan outline from the side to the middle) and a dark deck on top of the lip."""
    T = TAIL_SKIN
    D, zM = T['depth'], T['zM']
    # Plan outline by arc length from the side join.
    N = 200
    pts = [(hw * math.cos(t), zS - D * math.sin(t)) for t in (k / N * math.pi / 2 for k in range(N + 1))]
    acc = [0.0]
    for (xa, za), (xb, zb) in zip(pts, pts[1:]):
        acc.append(acc[-1] + math.hypot(xb - xa, zb - za))

    def at(s):
        for k in range(N):
            if acc[k + 1] >= s:
                t = (s - acc[k]) / max(acc[k + 1] - acc[k], 1e-9)
                return pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t
        return pts[-1]
    total = acc[-1]
    l0, l1 = T['lamp_s']
    if det == 2:
        ss = [0.0, .06, l0, .24, l1, .5, .65, .8, total - .12, total]
        rows = [r for k, r in enumerate(T['rows']) if k != 2]
    elif det == 1:
        ss = [0.0, l0, l1, .6, total - .15, total]
        rows = [T['rows'][i] for i in (0, 1, 2, 4, 6, 7, 9, 10, 11, 12)]
    else:
        ss = [0.0, l1, .6, total]
        rows = [T['rows'][i] for i in (0, 1, 4, 6, 10, 11, 12)]
    ss = sorted(set(min(v, total) for v in ss))
    cols = [at(v) for v in ss]
    fade = lambda v: 0.0 if v <= 0 else 1.0 if v >= .3 else (lambda q: q * q * (3 - 2 * q))(v / .3)
    ytop = max(y_top, rows[-1][0])
    grid = []
    for v, (x, z) in zip(ss, cols):
        w = fade(v)
        col = []
        for y, p in rows:
            yy = ytop if y == rows[-1][0] else y
            col.append(V(x, yy, z + p * w))
        grid.append(m.verts(col))
    ya, yc, yb = T['lamp']
    for a in range(len(grid) - 1):
        for b in range(len(rows) - 1):
            q = [grid[a][b], grid[a + 1][b], grid[a + 1][b + 1], grid[a][b + 1]]
            ym = (rows[b][0] + rows[b + 1][0]) / 2
            sm = (ss[a] + ss[a + 1]) / 2
            if b == 0:
                cls = UNDER
            elif ym > 1.0:
                cls = DARK
            elif l0 <= sm <= l1 and ya <= ym <= yb:
                cls = CHROME if ym > yc else TAIL
            else:
                cls = PAINT
            c = sum((v.co for v in q), Vector()) / 4
            m.face(q, cls, inside=V(0, .6, zS + .3) if c.y > .3 else V(c.x * .5, .6, zS))
    # The deck on the lip, back to the body's end (under the rear glass).
    top = [g[-1] for g in grid]
    inner = m.verts([V(v.co.x, v.co.y, zS) for v in top[1:]])
    for a in range(len(top) - 1):
        q0 = top[a] if a == 0 else inner[a - 1]
        q = [top[a], top[a + 1], inner[a], q0] if a else [top[0], top[1], inner[0]]
        m.face(q, DARK, out=V(0, 1, 0))



def liftback(L, winter=True):
    """Silver five-door liftback (tolstikhina-n-2343), no make, no badge, +z the nose: a low hood,
    a raked windshield, an arched roof (top 1.49 m) falling to a short high tail, a large sloping
    rear window, tall rear lamps on the corners, light alloy wheels."""
    st, det = L['round'], L['detail']
    shell, parts = Mesh('shell'), Mesh('parts')
    zf, r, hw = CAR['wheelbase'] / 2, CAR['wheelRadius'], .865
    zN, zT, R = 2.2, -2.2, .35
    hood = lambda z: .7 + .22 * max(0.0, min(1.0, (zN - .05 - z) / (zN - .05 - 1.2)))
    belt = lambda z: .94 + .08 * max(0.0, min(1.0, (1.2 - z) / 3.15))
    top = lambda z: hood(z) if z > 1.2 else belt(z)
    zs = [zN - .1, 1.75, 1.2, 1.1, -1.95, zT + .08]
    n_arch = 6 if det == 2 else 4 if det else 3
    for cz in (zf, -zf):
        zs += [cz + R * math.cos(math.pi * k / n_arch) for k in range(n_arch + 1)]
    zs = sorted(set(round(z, 4) for z in zs if zT + .05 < z < zN - .05), reverse=True)

    def lo(z):
        return max(arch_y(z, zf, R, r - .02, .2), arch_y(z, -zf, R, r - .02, .2))

    def sec(z, k=1.0, y0=None, y1=None):
        yt, yb = (top(z) if y1 is None else y1), (lo(z) if y0 is None else y0)
        return dict(z=z, hw=hw * k, y0=yb, y1=yt, rb=.06, rt=.06, crown=.02, roof=.01, side=[(min(max(.62, yb + .04), yt - .08), .008 if det and yb < .56 else 0.0)])
    zS = TAIL_SKIN['zM'] + TAIL_SKIN['depth']   # the body ends here; the tail skin goes on behind
    zs = [z for z in zs if z > zS + .03]
    secs = [sec(zN, .86, .28, .6), sec(zN - .03, .94, .24, .67)] + [sec(z) for z in zs] + [sec(zS)]
    loft(shell, secs, st, lambda c, n: UNDER if n.y < -.6 else PAINT, cap_cls=(DARK, UNDER))
    tail_skin(shell, hw, zS, top(zS), det)
    prof = [(1.2, .93), (.95, 1.05), (.7, 1.17), (.45, 1.29), (.2, 1.4), (-.13, 1.47), (-.29, 1.49), (-.6, 1.47), (-.9, 1.4), (-1.18, 1.31), (-1.32, 1.26), (-1.65, 1.15), (-1.95, 1.06)]
    if not det:
        prof = [prof[i] for i in (0, 3, 6, 8, 11, 12)]
    gh = []
    for z, y1 in prof:
        b = belt(z)
        h = max(y1 - b, .03)
        gh.append(dict(z=z, hw=.84 - .2 * min(1.0, h / .5), y0=b, y1=b + h, rb=.005, rt=min(.1, h * .4), tumble=.06, side=[b + h * .5]))

    def green(c, n):
        if n.y < -.5:
            return None
        if c.z > .2 and n.z > .3 and abs(c.x) < .72:
            return GLASS
        if c.z < -.75 and n.z < -.25 and abs(c.x) < .7 and c.y > 1.09:
            return GLASS
        if abs(n.x) > .4 and belt(c.z) + .02 < c.y < 1.38 and (-.13 < c.z < 1.05 - (c.y - .95) * 1.6 or -1.18 < c.z < -.29 or (-1.62 < c.z < -1.32 and c.y < 1.2)):
            return GLASS
        return PAINT
    loft(shell, gh, st, green, cap_cls=(PAINT, PAINT))
    # Tail: spoiler lip, a glass strip, tall lamps on the corners, plates, lower intake.
    if det:
        zp = TAIL_SKIN['zM'] + .012 * TAIL_SKIN['hollow']
        box(parts, (0, .7, zp - .012), (.25, .82, zp - .006), PLATE, 'nz')
        box(parts, (0, .44, zN - .01), (.25, .55, zN + .006), PLATE, 'pz')
        box(parts, (0, .27, zN - .02), (.45, .42, zN + .012), DARK, 'pz px')
    obox(parts, V(.55, .64, zN - .06), V(.94, 0, -.34), V(0, 1, 0), .2, .055, .02, HEAD)
    if det:
        for zz in (1.05, -.21, -1.25):
            box(parts, (hw + .014, .36, zz - .004), (hw + .02, belt(zz), zz + .004), DARK, 'px')
        for cz in (zf, -zf):
            box(parts, (.5, .12, cz - R), (.52, r + R - .02, cz + R), DARK, 'px')
    if det:
        for zh in (.55, -.62):
            box(parts, (hw + .002, .9, zh), (hw + .022, .925, zh + .13), CHROME)
        box(parts, (.86, .98, 1.02), (1.0, 1.08, 1.12), PAINT)
    wp = parked_wheel(r, CAR['wheelWidth'], L, .2, rim=CHROME)
    if det:
        # Spokes: every other segment of the dish (band 4) is a dark gap; the hub (band 5) stays.
        wp['classify'] = lambda i, j, c=wp['classify']: DARK if i == 4 and j % 2 else c(i, j)
    segs = {2: 16, 1: 12, 0: 7}[det]
    for z in (zf, -zf):
        lathe(parts, (CAR['track'] / 2, hub_y(r, segs), z), 'x', wp['profile'], segs, wp['classify'], wp['bump'], out_sign=1)
        if det:
            box(parts, (0, r - .05, z - .05), (.64, r + .05, z + .05), UNDER, 'px py ny pz nz')
    if winter:
        g = {2: (3, 5), 1: (2, 3), 0: (1, 2)}[det]

        def roof(x, z):
            for (za, ya), (zb, yb) in zip(prof, prof[1:]):
                if zb <= z <= za:
                    return ya + (yb - ya) * (z - za) / (zb - za) - .03 * (x / .7) ** 2 + .004
            return prof[-1][1]
        snow_slab(parts, 0, .6, -.85, .15, roof, .07, g[0], g[1])
        snow_slab(parts, 0, .66, 1.35, zN - .2, lambda x, z: hood(z) + .03 - .02 * (x / .66) ** 2, .05, max(1, g[0] - 1), max(1, g[1] - 2))
        if det:
            box(parts, (0, 1.047, -2.15), (.4, 1.07, -1.99), SNOW, 'px py pz nz')                # on the lip
            box(parts, (0, .94, 1.12), (.7, .97, 1.22), SNOW, 'px py pz nz')                # along the wipers
    return CAR, [shell], [parts]


PARKED = ('truck', 'car')
# Two levels (all vehicle files together stay under 480 KB): near (desktop within 40 m and the
# phone within 20 m, so under the phone's 2,500 triangles) and far.
PARKED_LOD = {'near': dict(round=2, bevel=None, wheel=12, lamp=10, detail=2, target=None), 'far': LOD['far']}


def build_parked(type_name, lod, winter=True):
    L = PARKED_LOD[lod]
    dims, shells, details = {'truck': truck, 'car': liftback}[type_name](L, winter)
    objs = [to_object(m, L['bevel']) for m in shells] + [to_object(m, None) for m in details]
    body = [t for o in objs for t in mesh_data(o)]
    if not L['bevel']:
        body = angle_normals(body)
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    allv, allf = [], []
    for p, _, _ in body:
        base = len(allv)
        allv.extend(Vector(q) for q in p)
        allf.append((base, base + 1, base + 2))
    bvh = BVHTree.FromPolygons(allv, allf, epsilon=0.0)
    parts = {}
    for p, n, c in clip_half(body):
        parts.setdefault(PART_OF.get(c, 'body'), []).append((p, n, c))
    return dims, {name: shade(tris, bvh, (0, 0, 0)) for name, tris in parts.items()}


def main_parked():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    w = GlbWriter()
    roots, stats, results = [], {}, {}
    for t in PARKED:
        if ONLY and t != ONLY:
            continue
        lod_nodes = []
        for lod in PARKED_LOD:
            dims, out = build_parked(t, lod)
            results[(t, lod)] = (dims, {}, out)
            kids, tris = [], 0
            for part in ('body', 'paint', 'glass', 'lamp', 'head', 'snow'):
                if part in out:
                    mesh = w.mesh(f'{t}.{lod}.{part}', out[part])
                    kids.append(w.node(f'{t}.{lod}.{part}', mesh))
                    kids.append(w.node(f'{t}.{lod}.{part}.mirror', mesh, mirror=True))
                    tris += 2 * len(out[part]['index']) // 3
            stats[f'{t}.{lod}'] = tris
            print(f'{t} {lod}: {tris} triangles', {k: len(v['index']) // 3 for k, v in out.items()})
            lod_nodes.append(w.node(f'{t}.{lod}', children=kids))
        roots.append(w.node(t, children=lod_nodes))
    path = os.path.join(ROOT, arg('--out', 'public/models/parked.glb'))
    w.write(path, roots, dict(source='tools/blender/vehicles.py --parked', quant=QUANT, triangles=stats))
    print(f'GLB {path} {os.path.getsize(path)} bytes')
    if RENDER:
        render(results, RENDER)


def look_at(eye, target):
    from mathutils import Matrix
    f = (target - eye).normalized()
    r = f.cross(V(0, 1, 0)).normalized()
    u = r.cross(f)
    return Matrix(((r.x, u.x, -f.x), (r.y, u.y, -f.y), (r.z, u.z, -f.z))).to_euler()


PREVIEW_PAINT = {'uaz': '#3b4a2d', 'bukhanka': '#46553a', 'niva': '#a39270', 'truck': '#4f5a3a', 'car': '#b4b7b9'}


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
        if os.environ.get('VIEWS'):
            # Extra looks: "name:yaw,distance,height,target height,lens;..." (near level only).
            views = {k: tuple(float(v) for v in a.split(',')) for k, _, a in (e.partition(':') for e in os.environ['VIEWS'].split(';'))}
        if lod != 'near':
            views = {'threequarter': views['threequarter']} if 'threequarter' in views else {}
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


if '--parked' in ARGS:
    main_parked()
else:
    main()
