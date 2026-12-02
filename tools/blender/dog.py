# Player dog (laika) for the life layer, built headless in Blender from primitives.
#   Blender -b -P tools/blender/dog.py -- [--out public/models/player-dog.glb] [--render DIR]
# Deterministic, no external assets. Colours come from data/player-dog.json (linear vertex
# colours, COLOR_0). One object per rig part (names as PART in src/life/dog/model.js); each
# object origin is its joint pivot. Model frame as the project: facing -Z, +X right, ground
# y = 0 (glTF Y-up); the model is built at MODEL_H x MODEL_L and the loader rescales it.
import bpy
import bmesh
import json
import math
import os
import sys
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def arg(name, default=None):
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


OUT = os.path.join(ROOT, arg('--out', 'public/models/player-dog.glb'))
RENDER = arg('--render')
DOC = json.load(open(os.path.join(ROOT, 'data/player-dog.json')))
MODEL_H, MODEL_L = 0.6, 0.72


def lin(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


C = {k: lin(v) for k, v in DOC['colors'].items()}


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def smooth(e0, e1, v):
    t = max(0.0, min(1.0, (v - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


# Model frame (x right, y up, z back) <-> Blender (x, -z, y); the glTF exporter maps back.
def B(p):
    return Vector((p[0], -p[2], p[1]))


def M(v):
    return (v.x, v.z, -v.y)


# Rig joints, same formulas as quadrupedRig in src/life/rig.js.
H, L = MODEL_H, MODEL_L
SHOULDER = (0.075 * H / 0.55, 0.74 * H, -0.31 * L)
HIP = (0.07 * H / 0.55, 0.76 * H, 0.3 * L)
KNEE_F = SHOULDER[1] - 0.38 * H
KNEE_H = HIP[1] - 0.42 * H
NECK = (0, 0.646, -0.352)
JAW = (0, 0.648, -0.49)
EAR = (0.053, 0.724, -0.424)
TAIL = (0, 0.52, 0.345)


def norm(v):
    v = Vector(v)
    return v.normalized() if v.length > 1e-9 else v


# Loft through sections: c, hw, up, dn (half sizes), pear, right, upv, jag (fur zigzag on
# alternating ring vertices, weighted by jw(cos, sin) when given).
def loft(bm, secs, sides, caps=(True, True), tips=(None, None), phase=0.0):
    # Optional per section: angles (one per ring vertex, increasing over one turn) and marks
    # (int per ring vertex, kept in the 'mark' vertex layer for painting).
    n, rings = len(secs), []
    mark = bm.verts.layers.int.get('mark') or bm.verts.layers.int.new('mark')
    for i, s in enumerate(secs):
        prev, nxt = Vector(secs[max(0, i - 1)]['c']), Vector(secs[min(n - 1, i + 1)]['c'])
        t = norm(nxt - prev)
        right = norm(s['right']) if 'right' in s else norm(t.cross(Vector((0, 1, 0))))
        up = norm(s['upv']) if 'upv' in s else norm(right.cross(t))
        ring = []
        for j in range(sides):
            a = s['angles'][j] if 'angles' in s else math.pi / 2 + phase + j * 2 * math.pi / sides
            cx, sy = math.cos(a), math.sin(a)
            hw = s['hw'] * (1 - s.get('pear', 0) * sy)
            hh = s.get('up', s.get('hh')) if sy >= 0 else s.get('dn', s.get('hh'))
            jag = s.get('jag', 0)
            if jag:
                w = s['jw'](cx, sy) if 'jw' in s else 1
                jag *= w * (1 if j % 2 == 0 else -0.35)
            p = Vector(s['c']) + right * hw * cx * (1 + jag) + up * hh * sy * (1 + jag)
            v = bm.verts.new(B(p))
            v[mark] = s['marks'][j] if 'marks' in s else 0
            ring.append(v)
        rings.append(ring)
    for i in range(n - 1):
        for j in range(sides):
            k = (j + 1) % sides
            bm.faces.new((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))
    for e, i in ((0, 0), (1, n - 1)):
        if not caps[e]:
            continue
        if tips[e] is not None:
            tip = bm.verts.new(B(tips[e]))
            for j in range(sides):
                bm.faces.new((rings[i][j], rings[i][(j + 1) % sides], tip))
        else:
            bm.faces.new(rings[i])
    return bm


def sec(c, hw, up, dn=None, **kw):
    return dict(c=c, hw=hw, up=up, dn=up if dn is None else dn, **kw)


def ellipsoid(bm, c, r, segs=8, rings=5):
    out = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1)
    for v in out['verts']:
        p = M(v.co)
        v.co = B((c[0] + p[0] * r[0], c[1] + p[1] * r[1], c[2] + p[2] * r[2]))
    return bm


def catmull(points, steps):
    pts = [Vector(p) for p in points]
    pts = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]
    out = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1:i + 3]
        for k in range(steps):
            t = k / steps
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(pts[-2])
    return out


def ramp(pts, v):
    # Piecewise linear through (x, y) pairs sorted by x, clamped at the ends.
    if v <= pts[0][0]:
        return pts[0][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if v <= x1:
            return y0 + (y1 - y0) * (v - x0) / (x1 - x0)
    return pts[-1][1]


# Saddle edge along the body (z back -> elevation in degrees on the torso section): down to
# the widest line behind the shoulder, rising over the forechest and the croup.
SADDLE_EDGE = [(-0.38, 58), (-0.3, 38), (-0.22, 10), (-0.12, -4), (0.12, -6), (0.26, 6), (0.39, 34)]
# Loft marks (vertex layer 'mark'): saddle and flank side of the saddle edge, leg hinge rings.
MARK_SADDLE, MARK_FLANK, MARK_JOINT = 1, 2, 3


# ---------------------------------------------------------------- pieces
# A piece: (zone, bmesh builder, subsurf levels, triangle target or None).
X, FWD = (1, 0, 0), (0, 0, -1)


def refine(keys, steps):
    # Catmull-Rom through key sections (centre and sizes), steps new sections per key span.
    num = ('hw', 'up', 'dn', 'pear')
    vecs = [list(k['c']) + [k.get(f, 0.0) for f in num] for k in keys]
    vecs = [[2 * a - b for a, b in zip(vecs[0], vecs[1])]] + vecs + [[2 * a - b for a, b in zip(vecs[-1], vecs[-2])]]
    out = []
    for i in range(1, len(vecs) - 2):
        p0, p1, p2, p3 = vecs[i - 1:i + 3]
        n = steps[i - 1] if isinstance(steps, (list, tuple)) else steps
        for k in range(n):
            t = k / n
            v = [0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t ** 3)
                 for a, b, c, d in zip(p0, p1, p2, p3)]
            out.append(dict(c=tuple(v[:3]), **dict(zip(num, v[3:]))))
    last = keys[-1]
    out.append(dict(c=last['c'], **{f: last.get(f, 0.0) for f in num}))
    return out


def torso(bm):
    # Direct loft (no subdivision or decimation) so the saddle edge loops stay where placed.
    keys = [
        sec((0, 0.505, 0.365), 0.078, 0.062, 0.068),
        sec((0, 0.506, 0.312), 0.11, 0.09, 0.1),
        sec((0, 0.508, 0.215), 0.13, 0.096, 0.106),
        sec((0, 0.508, 0.1), 0.118, 0.09, 0.09),
        sec((0, 0.49, -0.02), 0.132, 0.106, 0.138),
        sec((0, 0.472, -0.13), 0.152, 0.13, 0.19, pear=-0.12),
        sec((0, 0.474, -0.232), 0.146, 0.128, 0.182, pear=-0.12),
        sec((0, 0.462, -0.312), 0.12, 0.112, 0.138, pear=-0.08),
        sec((0, 0.45, -0.36), 0.072, 0.068, 0.084),
    ]
    secs = refine(keys, [1, 2, 2, 2, 2, 1, 1, 1])
    for k, sc in enumerate(secs):
        # Saddle edge as a narrow band of two edge loops, zigzagging section to section (tufts).
        eb = math.radians(ramp(SADDLE_EDGE, sc['c'][2]) + (6 if k % 2 else -6))
        d = math.radians(3)
        top = [math.pi / 2, eb + (math.pi / 2 - eb) * 2 / 3, eb + (math.pi / 2 - eb) / 3, eb + d]
        low = [eb - d, eb - (eb + math.pi / 2) / 3, eb - (eb + math.pi / 2) * 2 / 3]
        left = top + low
        sc['angles'] = [math.pi - e for e in left] + [1.5 * math.pi] + [2 * math.pi + e for e in reversed(left[1:])]
        sc['marks'] = [MARK_SADDLE] * 4 + [MARK_FLANK] * 7 + [MARK_SADDLE] * 3
    return loft(bm, secs, 14, tips=((0, 0.505, 0.392), (0, 0.446, -0.38)))


def neck(bm):
    return loft(bm, [
        sec((0, 0.5, -0.22), 0.112, 0.105, 0.13, pear=0.08),
        sec((0, 0.565, -0.29), 0.1, 0.09, 0.118, pear=0.14),
        sec((0, 0.625, -0.338), 0.076, 0.062, 0.088, pear=0.1),
        sec((0, 0.665, -0.37), 0.054, 0.046, 0.05),
    ], 10, caps=(False, False))


def ruff(bm):
    # Shaggy collar of guard hair over the shoulders and throat, clear of the head.
    side = lambda cx, sy: 0.4 + 0.6 * abs(cx)
    return loft(bm, [
        sec((0, 0.53, -0.25), 0.1, 0.084, 0.13, jag=0.05, jw=side),
        sec((0, 0.57, -0.3), 0.114, 0.076, 0.138, pear=0.1, jag=0.1, jw=side),
        sec((0, 0.61, -0.342), 0.094, 0.06, 0.108, pear=0.14, jag=0.08, jw=side),
        sec((0, 0.645, -0.362), 0.06, 0.05, 0.06),
    ], 16, caps=(False, False), phase=math.pi / 16)


def head(bm):
    cheek = lambda cx, sy: max(0.0, abs(cx) - 0.3) * (1 if sy < 0.5 else 0.3)
    return loft(bm, [
        sec((0, 0.682, -0.352), 0.09, 0.076, 0.072, pear=0.12),
        sec((0, 0.698, -0.412), 0.114, 0.082, 0.084, pear=0.24, jag=0.12, jw=cheek),
        sec((0, 0.693, -0.46), 0.09, 0.076, 0.07, pear=0.18),
        sec((0, 0.681, -0.494), 0.066, 0.054, 0.054, pear=0.12),
        sec((0, 0.673, -0.535), 0.05, 0.043, 0.04, pear=0.08),
        sec((0, 0.669, -0.568), 0.036, 0.032, 0.029),
    ], 12, tips=((0, 0.676, -0.312), (0, 0.672, -0.586)))


def eyes(bm):
    for s in (-1, 1):
        ellipsoid(bm, (s * 0.053, 0.724, -0.47), (0.0125, 0.0095, 0.011), 6, 3)
    return bm


def nose(bm):
    return ellipsoid(bm, (0, 0.678, -0.58), (0.022, 0.018, 0.016), 6, 3)


def jaw(bm):
    return loft(bm, [
        sec((0, 0.646, -0.48), 0.046, 0.018, 0.02),
        sec((0, 0.643, -0.528), 0.036, 0.015, 0.016),
        sec((0, 0.646, -0.562), 0.025, 0.012, 0.012),
    ], 8, tips=(None, (0, 0.649, -0.574)))


def ear(s):
    def build(bm):
        bx, by, bz = s * EAR[0], EAR[1], EAR[2]
        # Base: front-in, front-out, back-out, back-in; mid ring; tip. Cupped front face.
        P = [(bx - s * 0.03, by + 0.014, bz - 0.016), (bx + s * 0.032, by - 0.014, bz - 0.012),
             (bx + s * 0.03, by - 0.012, bz + 0.024), (bx - s * 0.026, by + 0.014, bz + 0.024),
             (bx - s * 0.012, by + 0.07, bz - 0.014), (bx + s * 0.042, by + 0.058, bz - 0.008),
             (bx + s * 0.038, by + 0.06, bz + 0.018), (bx - s * 0.004, by + 0.072, bz + 0.014),
             (bx + s * 0.036, by + 0.14, bz - 0.002),
             (bx + s * 0.01, by + 0.034, bz + 0.006)]  # cup, recessed toward the back
        v = [bm.verts.new(B(p)) for p in P]
        for f in ((0, 1, 9), (1, 5, 9), (5, 4, 9), (4, 0, 9), (4, 5, 8),
                  (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (5, 6, 8), (6, 7, 8), (7, 4, 8), (0, 3, 2, 1)):
            bm.faces.new([v[i] for i in f])
        return bm
    return build


def dome(at, r, steps=1):
    # Rings closing a joint end as a half ellipsoid around the pivot height y0 (sign: +1 up, -1
    # down), so a segment hinged there keeps its surface while it rotates.
    def build(y0, sign, hw, d, **kw):
        out = []
        for k in range(1, steps + 1):
            a = k / (steps + 1) * math.pi / 2
            out.append(at(y0 + sign * d * math.sin(a), hw * math.cos(a), d * math.cos(a), **kw))
        return out
    return build


def leg(s, front, lower):
    j = SHOULDER if front else HIP
    x, z = s * j[0], j[2]
    knee = KNEE_F if front else KNEE_H
    kw = dict(right=X, upv=FWD)

    # Horizontal ring: hw half width (x), fw / bw half depth to the front / back (z).
    def at(y, hw, fw, bw=None, dz=0.0, dx=0.0, joint=False, **extra):
        if joint:  # the hinge ring (custom normals, see hinge_normals)
            extra['marks'] = [MARK_JOINT] * 8
        return dict(c=(x + s * dx, y, z + dz), hw=hw, up=fw, dn=fw if bw is None else bw, **kw, **extra)

    def build(bm):
        r = 0.031 if front else 0.029  # joint radius (hinge about x)
        if not lower and front:
            # Shoulder and upper arm bulge on the chest side, elbow pointing back, forearm top.
            secs = [at(0.5, 0.036, 0.05, 0.05, dz=0.012, dx=-0.012), at(0.43, 0.054, 0.066, 0.058, dx=0.002),
                    at(0.36, 0.05, 0.058, 0.054, dz=0.006, dx=0.004), at(0.305, 0.048, 0.046, 0.064, dz=0.012, dx=0.002),
                    at(0.262, 0.034, 0.033, 0.037, dz=0.002), at(knee, 0.032, r, r, joint=True)]
            secs += dome(at, r)(knee, -1, 0.032, r)
            loft(bm, secs, 8, caps=(False, True), tips=(None, (x, knee - r, z)))
        elif not lower:
            # Muscular thigh with britches behind, stifle forward, gaskin sloping back to the hock;
            # the hock point stands out behind the joint.
            secs = [at(0.53, 0.044, 0.06, 0.07, dx=-0.012), at(0.455, 0.07, 0.085, 0.108, dx=0.004),
                    at(0.385, 0.068, 0.07, 0.118, dz=-0.018, dx=0.006, jag=0.08, jw=lambda cx, sy: max(0.0, -sy)),
                    at(0.322, 0.046, 0.044, 0.082, dz=-0.04, dx=0.004, jag=0.1, jw=lambda cx, sy: max(0.0, -sy)),
                    at(0.262, 0.033, 0.03, 0.048, dz=-0.016), at(knee, r, r, r + 0.008, joint=True)]
            secs += dome(at, r)(knee, -1, r, r)
            loft(bm, secs, 8, caps=(False, True), tips=(None, (x, knee - r, z)))
        elif front:
            # Forearm tapering to the wrist (carpus), pastern slightly forward, toed paw.
            secs = [at(knee - 0.002, 0.031, r * 0.985, joint=True), at(0.17, 0.025, 0.026, 0.027),
                    at(0.115, 0.022, 0.022, 0.024), at(0.088, 0.027, 0.025, 0.036, dz=0.002),
                    at(0.058, 0.022, 0.022, 0.023, dz=-0.012), at(0.03, 0.025, 0.026, dz=-0.02)]
            loft(bm, secs, 8, caps=(True, False), tips=((x, knee + r * 0.9, z), None))  # open end inside the paw
            paw(bm, x, z - 0.024, 1.0)
        else:
            # Slim upright metatarsus to the hind paw.
            secs = [at(knee - 0.002, 0.0285, r * 0.985, joint=True), at(0.17, 0.023, 0.024, 0.026),
                    at(0.1, 0.022, 0.022, 0.024), at(0.06, 0.023, 0.023, 0.025, dz=-0.004),
                    at(0.03, 0.024, 0.025, dz=-0.01)]
            loft(bm, secs, 8, caps=(True, False), tips=((x, knee + r * 0.9, z), None))
            paw(bm, x, z - 0.018, 0.94)
        return bm
    return build


def paw(bm, x, z, k):
    # Oval paw, longer than wide, with a notched front edge (two middle toes, side toes).
    toes = lambda cx, sy: max(0.0, sy) ** 2
    kw = dict(right=X, upv=FWD)
    secs = [dict(c=(x, 0.034, z + 0.004), hw=0.03 * k, up=0.036 * k, dn=0.028 * k, jag=-0.12, jw=toes, **kw),
            dict(c=(x, 0.012, z), hw=0.037 * k, up=0.05 * k, dn=0.032 * k, jag=-0.3, jw=toes, **kw),
            dict(c=(x, 0.0, z + 0.002), hw=0.033 * k, up=0.044 * k, dn=0.028 * k, jag=-0.22, jw=toes, **kw)]
    return loft(bm, secs, 8, tips=((x, 0.05, z + 0.01), None))


TAIL_PATH = [(0, 0.515, 0.335), (0, 0.598, 0.386), (0.006, 0.685, 0.402), (0.016, 0.745, 0.375),
             (0.03, 0.765, 0.3), (0.046, 0.725, 0.232), (0.06, 0.655, 0.218), (0.07, 0.615, 0.255),
             (0.074, 0.608, 0.3)]
TAIL_R = [0.032, 0.048, 0.062, 0.07, 0.072, 0.07, 0.064, 0.056, 0.044]
TAIL_C = catmull(TAIL_PATH, 2)


def tail(bm):
    secs, n = [], len(TAIL_C)
    for i, c in enumerate(TAIL_C):
        u = i / (n - 1) * (len(TAIL_R) - 1)
        k = min(int(u), len(TAIL_R) - 2)
        r = TAIL_R[k] + (TAIL_R[k + 1] - TAIL_R[k]) * (u - k)
        fluff = 1 + (0.07 if i % 2 else -0.04) * (1 if 0 < i < n - 1 else 0)
        secs.append(dict(c=tuple(c), hw=r * fluff * 0.92, up=r * fluff, dn=r * fluff, jag=0.1 if 0 < i < n - 1 else 0))
    end = TAIL_C[-1] + (TAIL_C[-1] - TAIL_C[-2]).normalized() * 0.03
    return loft(bm, secs, 10, caps=(False, True), tips=(None, tuple(end)))


ZONE = dict(base=0, eye=1, nose=2, neck=3, ruff=4)
PARTS = {
    'body': ((0, 0.42, 0), None, [('base', torso, 0, None), ('neck', neck, 1, 84), ('ruff', ruff, 1, 116)]),
    'head': (NECK, None, [('base', head, 1, 186), ('eye', eyes, 0, None), ('nose', nose, 0, None)]),
    'jaw': (JAW, 'head', [('base', jaw, 0, None)]),
    'earL': ((-EAR[0], EAR[1], EAR[2]), 'head', [('base', ear(-1), 0, None)]),
    'earR': (EAR, 'head', [('base', ear(1), 0, None)]),
    'tail': (TAIL, None, [('base', tail, 1, 204)]),
}
for key, s, front in (('FL', -1, True), ('FR', 1, True), ('HL', -1, False), ('HR', 1, False)):
    j = SHOULDER if front else HIP
    top = (s * j[0], j[1], j[2])
    PARTS[f'leg{key}u'] = (top, None, [('base', leg(s, front, False), 0, None)])
    PARTS[f'leg{key}l'] = ((top[0], KNEE_F if front else KNEE_H, top[2]), f'leg{key}u', [('base', leg(s, front, True), 0, None)])


# ---------------------------------------------------------------- colour zones
def tail_t(p):
    best, bt = 1e9, 0
    n = len(TAIL_C)
    for i in range(n - 1):
        a, b = TAIL_C[i], TAIL_C[i + 1]
        ab = b - a
        u = max(0, min(1, (Vector(p) - a).dot(ab) / ab.length_squared))
        d = (a + ab * u - Vector(p)).length
        if d < best:
            best, bt = d, (i + u) / (n - 1)
    return bt


TAIL_RING = Vector((0.035, 0.66, 0.315))


def socks():
    return mix(C['legs'], C['tailTip'], 0.35)


def paint(part, zone, mark, p, n, fc, fn):
    # p, n: corner position and normal; fc, fn: centre and normal of its triangle; mark: the
    # loft mark of the vertex (the saddle edge is a pair of close edge loops, so the colour
    # changes across one narrow band and stays crisp).
    x, y, z = p
    nx, ny, nz = n
    if zone == ZONE['eye']:
        return C['eyes']
    if zone == ZONE['nose']:
        return C['nose']
    if part == 'body' and zone == ZONE['base']:
        if mark == MARK_SADDLE or (mark == 0 and z > 0):  # unmarked: the rump and chest tips
            col = mix(C['saddle'], C['back'], 0.22 * smooth(0.75, 0.2, ny))
            # Darker patch toward the tail root.
            return mix(col, C['tailTop'], smooth(0.24, 0.34, z) * 0.8)
        belly = mix(C['chest'], C['legs'], 0.5)
        col = mix(mix(C['flanks'], C['back'], 0.22), belly, smooth(-0.2, -0.62, ny))
        # Cream forechest and brisket, pale britches on the lower rump.
        col = mix(col, C['chest'], smooth(-0.24, -0.33, z))
        return mix(col, belly, smooth(0.24, 0.34, z) * 0.8)
    if part == 'body':
        # Neck and ruff: grey crest continuing the saddle, pale grey-cream sides, cream throat.
        top = ny * 0.6 + max(0.0, nz) * 0.5
        side = mix(C['chest'], C['flanks'], 0.6 if zone == ZONE['ruff'] else 0.45)
        col = mix(side, mix(C['back'], C['saddle'], 0.35), smooth(0.32, 0.5, top))
        return mix(col, C['chest'], max(smooth(-0.15, -0.45, ny), smooth(-0.45, -0.75, nz) * smooth(0.3, 0.0, ny)))
    if part == 'head':
        if z < -0.5:  # muzzle: sand bridge over pale cream sides
            return mix(mix(C['chest'], C['muzzle'], 0.4), mix(C['muzzle'], C['forehead'], 0.6), smooth(0.35, 0.8, ny))
        cap = smooth(0.15, 0.6, ny) * (1 - smooth(-0.47, -0.5, z) * 0.5)
        col = mix(C['chest'], C['forehead'], cap)
        col = mix(col, C['back'], smooth(0.5, 0.9, ny) * smooth(-0.42, -0.34, z) * 0.6)
        return mix(col, C['chest'], smooth(-0.1, -0.5, ny))
    if part == 'jaw':
        return mix(C['chest'], C['muzzle'], 0.25)
    if part.startswith('ear'):
        rim = smooth(0.8, 0.83, y) * 0.6
        if nz < -0.2:
            return mix(C['earInside'], C['earOutside'], rim)
        return mix(C['earOutside'], C['saddle'], 0.35 + rim)
    if part == 'tail':
        t = tail_t(p)
        if t > 0.74:
            return C['tailTip']
        col = mix(mix(C['back'], C['tail'], smooth(0.18, 0.5, t)), C['tailTip'], smooth(0.5, 0.74, t))
        outer = (Vector(p) - TAIL_RING).normalized().dot(Vector(n))
        # Dark root and a dark streak along the outer underside of the first half; white plume.
        under = smooth(0.3, 0.8, outer) * smooth(0.1, -0.4, ny)
        dark = (1 - smooth(0.06, 0.24, t)) + under * (1 - smooth(0.32, 0.5, t))
        return mix(col, C['tailTop'], min(1, dark) * 0.9)
    out = nx * (1 if x > 0 else -1)
    if part.startswith('legH') and part.endswith('u'):
        # Grey outer thigh under the saddle, cream britches behind and inside.
        w = smooth(0.28, 0.35, y) * smooth(-0.1, 0.35, out) * smooth(0.55, 0.2, nz)
        return mix(C['legs'], mix(C['flanks'], C['back'], 0.22 + 0.5 * smooth(0.4, 0.46, y)), w)
    if part.endswith('u'):
        # Grey-sand outer shoulder, cream from the elbow down.
        return mix(C['legs'], C['flanks'], smooth(0.33, 0.39, y) * smooth(0.1, 0.5, out))
    if fc[1] < 0.012 and fn[2] < -0.35:  # claws along the front edge of the paw
        return mix(C['legs'], C['nose'], 0.5)
    # Same tone on both sides of the hinge; the socks lighten from mid cannon down.
    return mix(C['legs'], socks(), smooth(0.17, 0.09, y))


# ---------------------------------------------------------------- build
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def evaluated(bm, levels, target):
    me = bpy.data.meshes.new('tmp')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new('tmp', me)
    bpy.context.scene.collection.objects.link(obj)
    if levels:
        m = obj.modifiers.new('sub', 'SUBSURF')
        m.levels = m.render_levels = levels
    if target:
        dg = bpy.context.evaluated_depsgraph_get()
        tris = sum(len(p.vertices) - 2 for p in obj.evaluated_get(dg).data.polygons)
        d = obj.modifiers.new('dec', 'DECIMATE')
        d.decimate_type = 'COLLAPSE'
        d.ratio = min(1.0, target / tris)
        d.use_collapse_triangulate = True
    tri = obj.modifiers.new('tri', 'TRIANGULATE')
    tri.quad_method, tri.ngon_method = 'FIXED', 'CLIP'  # deterministic diagonals
    dg = bpy.context.evaluated_depsgraph_get()
    out = bpy.data.meshes.new_from_object(obj.evaluated_get(dg))
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(me)
    return out


def hinge_normals(me, marks):
    # Hinge rings (upper end and lower start share the outline) get the horizontal normal of
    # their elliptic outline, so the two segments shade the same at the seam.
    ring = [v for v in me.vertices if marks[v.index] == MARK_JOINT]
    if not ring:
        return
    c = sum((v.co for v in ring), Vector()) / len(ring)
    ax = max(abs(v.co.x - c.x) for v in ring)
    ay = max(abs(v.co.y - c.y) for v in ring)
    normals = [tuple(n.vector) for n in me.corner_normals]
    for loop in me.loops:
        if marks[loop.vertex_index] == MARK_JOINT:
            d = me.vertices[loop.vertex_index].co - c
            normals[loop.index] = tuple(Vector((d.x / ax ** 2, d.y / ay ** 2, 0)).normalized())
    me.normals_split_custom_set(normals)


def build_part(name, pivot, pieces):
    bm = bmesh.new()
    zl, ml = bm.verts.layers.int.new('zone'), bm.verts.layers.int.new('mark')
    for zone, fn, levels, target in pieces:
        me = evaluated(fn(bmesh.new()), levels, target)
        marks = [d.value for d in me.attributes['mark'].data] if 'mark' in me.attributes else None
        before = len(bm.verts)
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        for i, v in enumerate(bm.verts[before:]):
            v[zl] = ZONE[zone]
            v[ml] = marks[i] if marks and levels == 0 else 0
        bpy.data.meshes.remove(me)
    # Stable face order (triangulation order of small pieces varies between runs).
    def face_key(f):
        c = f.calc_center_median()
        return round(c.z * 1e4) * 1e10 + round(c.y * 1e4) * 1e5 + round(c.x * 1e4)
    bm.faces.sort(key=face_key)
    bm.faces.index_update()
    zones, marks = [v[zl] for v in bm.verts], [v[ml] for v in bm.verts]
    origin = B(pivot)
    for v in bm.verts:
        v.co -= origin
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(48 if name.startswith('ear') else 80 if name.startswith('leg') else 62))
    hinge_normals(me, marks)
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    normals = me.corner_normals
    for poly in me.polygons:
        fc, fn = M(poly.center + origin), M(poly.normal)
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            p, n = M(me.vertices[vi].co + origin), M(normals[li].vector)
            col.data[li].color = (*paint(name, zones[vi], marks[vi], p, n, fc, fn), 1.0)
    me.color_attributes.active_color = col
    me.color_attributes.render_color_index = 0
    obj = bpy.data.objects.new(name, me)
    obj.location = origin
    bpy.context.scene.collection.objects.link(obj)
    return obj


def main():
    reset()
    objs = [build_part(name, pivot, pieces) for name, (pivot, _parent, pieces) in PARTS.items()]
    total = 0
    for o in objs:
        tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
        total += tris
        print(f'part {o.name:7s} {tris:5d} tris')
    print(f'TOTAL {total} tris')
    scene = bpy.context.scene
    scene['heightM'], scene['lengthM'] = MODEL_H, MODEL_L
    scene['source'] = 'tools/blender/dog.py'
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=OUT, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
        export_materials='NONE', export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True,
        export_all_vertex_colors=False, export_texcoords=False, export_normals=True, export_extras=True,
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False)
    print(f'GLB {OUT} {os.path.getsize(OUT)} bytes')
    if RENDER:
        render(objs, RENDER)


def render(objs, folder):
    os.makedirs(folder, exist_ok=True)
    mat = bpy.data.materials.new('coat')
    mat.use_nodes = True
    nt = mat.node_tree
    attr = nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.95
    nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    for o in objs:
        o.data.materials.append(mat)
    # Standing pose of the rig (quadrupedRig stand): hind thigh back, metatarsus upright.
    by = {o.name: o for o in objs}
    bpy.context.view_layer.update()
    for key in ('HL', 'HR'):
        up, lo = by[f'leg{key}u'], by[f'leg{key}l']
        lo.parent = up
        lo.matrix_parent_inverse = up.matrix_world.inverted()
        up.rotation_euler.x, lo.rotation_euler.x = -0.16, 0.2
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 16
    scene.cycles.device = 'CPU'
    scene.render.resolution_x = scene.render.resolution_y = 640
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.58, 0.62, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    scene.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 2.5
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    ground = bpy.data.meshes.new('ground')
    gb = bmesh.new()
    bmesh.ops.create_grid(gb, x_segments=1, y_segments=1, size=2)
    gb.to_mesh(ground)
    gb.free()
    scene.collection.objects.link(bpy.data.objects.new('ground', ground))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.lens = 50
    scene.collection.objects.link(cam)
    scene.camera = cam
    # name: yaw (0 looks at the face), distance, camera height, target height (Blender z).
    views = {'back': (180, 2.2, 0.55, 0.42), 'right': (90, 2.2, 0.55, 0.42), 'front': (0, 2.2, 0.55, 0.42),
             'left': (-90, 2.2, 0.55, 0.42), 'threequarter': (135, 2.2, 0.55, 0.42),
             'legs': (70, 1.05, 0.08, 0.2), 'saddle': (150, 1.5, 0.95, 0.45), 'legsrear': (-115, 1.0, 0.05, 0.2)}
    for name, (yaw, dist, h, tz) in views.items():
        a = math.radians(yaw)
        # Dog faces +Y in Blender.
        target = Vector((0, 0, tz))
        cam.location = target + Vector((math.sin(a) * dist, math.cos(a) * dist, h))
        cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(folder, f'{name}.png')
        bpy.ops.render.render(write_still=True)


main()
