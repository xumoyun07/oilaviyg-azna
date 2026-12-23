"""Builds the G'azna chest (sandiq) from primitives. 1 m = 1000 px of docs/brand/sandiq/02-front.jpg.

Axes: X right, Y back (front face looks to -Y), Z up. Origin: centre of the bottom.
Run inside Blender: exec(compile(open(path).read(), path, "exec"), {"__name__": "sandiq_build"}) then build().
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import delaunay_2d_cdt

COLL = "Sandiq"

# --- sizes, metres -----------------------------------------------------------------
BODY_HX, LID_HX = 0.766, 0.7725
FRONT, BACK = -0.435, 0.435
Z_FLOOR, Z_BODY_TOP, Z_LID_BOTTOM = 0.087, 0.790, 0.797
Z_LID_EDGE, Z_LID_TOP = 0.918, 1.022
BOARD = 0.036
STRAP_X, STRAP_HW = 0.392, 0.031
LOCK_Z, LOCK_R = 0.739, 0.144
HINGE = Vector((0.0, BACK + 0.012, 0.7935))
PANEL_CX, PANEL_CZ = 0.3565, 0.4385
PANEL_HX, PANEL_HZ = 0.2795, 0.2315
PETALS = 8


# --- 2D helpers --------------------------------------------------------------------
def area(p):
    return 0.5 * sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))


def ccw(p):
    return list(p) if area(p) > 0 else list(reversed(p))


def inside(pt, poly):
    x, y = pt
    c = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def clip_segment(a, b, poly):
    """Parts of segment ab that lie inside poly (any simple polygon)."""
    ts = [0.0, 1.0]
    dx, dy = b[0] - a[0], b[1] - a[1]
    for i in range(len(poly)):
        p, q = poly[i - 1], poly[i]
        ex, ey = q[0] - p[0], q[1] - p[1]
        den = dx * ey - dy * ex
        if abs(den) < 1e-12:
            continue
        t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / den
        s = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / den
        if 0 < t < 1 and -1e-9 <= s <= 1 + 1e-9:
            ts.append(t)
    ts.sort()
    out = []
    for t0, t1 in zip(ts, ts[1:]):
        if t1 - t0 < 1e-6:
            continue
        m = (t0 + t1) / 2
        if inside((a[0] + dx * m, a[1] + dy * m), poly):
            out.append(((a[0] + dx * t0, a[1] + dy * t0), (a[0] + dx * t1, a[1] + dy * t1)))
    return out


def arc(cx, cy, r, a0, a1, n):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def planar_faces(outline, lines):
    """Cells of the arrangement. lines: [(a, b, kind)], kind 0 is silent. Returns [(points, kind per edge)]."""
    verts, edges, flags = [], [], []

    def add(a, b, carved):
        verts.extend([Vector(a), Vector(b)])
        edges.append((len(verts) - 2, len(verts) - 1))
        flags.append(carved)

    for i in range(len(outline)):
        add(outline[i - 1], outline[i], 0)
    for a, b, carved in lines:
        for p, q in clip_segment(a, b, outline):
            add(p, q, carved)
    vs, es, _f, _ov, oe, _of = delaunay_2d_cdt(verts, edges, [], 2, 1e-6)
    carved = {}
    nb = {i: set() for i in range(len(vs))}
    for (i, j), src in zip(es, oe):
        if not src:
            continue
        nb[i].add(j)
        nb[j].add(i)
        carved[frozenset((i, j))] = min((flags[k] for k in src if k < len(flags) and flags[k]), default=0)
    order = {i: sorted(n, key=lambda j: math.atan2(vs[j].y - vs[i].y, vs[j].x - vs[i].x)) for i, n in nb.items()}
    seen, faces = set(), []
    for i in nb:
        for j in nb[i]:
            if (i, j) in seen:
                continue
            loop, a, b = [], i, j
            while (a, b) not in seen:
                seen.add((a, b))
                loop.append(a)
                ring = order[b]
                a, b = b, ring[(ring.index(a) - 1) % len(ring)]
            pts = [(vs[k].x, vs[k].y) for k in loop]
            if len(loop) > 2 and area(pts) > 1e-8:
                fl = [carved[frozenset((loop[k], loop[(k + 1) % len(loop)]))] for k in range(len(loop))]
                faces.append((pts, fl))
    return faces


def inset(pts, dist):
    """Offsets edge k (pts[k] -> pts[k+1]) inwards by dist[k]. Edges that vanish are collapsed to one point.

    Returns one point per input corner, or None when the whole cell vanishes.
    """
    n = len(pts)
    lines = []
    for k in range(n):
        a, b = Vector(pts[k]), Vector(pts[(k + 1) % n])
        d = (b - a).normalized()
        nrm = Vector((-d.y, d.x))
        lines.append((a + nrm * dist[k], b + nrm * dist[k], d, nrm))

    def meet(i, j):
        (_p0, p1, d0, _n0), (q0, _q1, d1, _n1) = lines[i], lines[j]
        det = d0.x * d1.y - d0.y * d1.x
        if abs(det) < 1e-3:
            return (p1 + q0) / 2
        w = q0 - p1
        return p1 + d0 * ((w.x * d1.y - w.y * d1.x) / det)

    active = list(range(n))
    while len(active) >= 3:
        m = len(active)
        corner = [meet(active[i - 1], active[i]) for i in range(m)]
        worst, worst_len = None, -1e-9
        for i in range(m):
            along = (corner[(i + 1) % m] - corner[i]).dot(lines[active[i]][2])
            if along < worst_len:
                worst, worst_len = i, along
        if worst is None:
            break
        active.pop(worst)
    if len(active) < 3 or area(corner) < 1e-7:
        return None
    out = []
    for i in range(n):
        k = next((idx for idx, e in enumerate(active) if e >= i), 0)
        out.append(tuple(corner[k]))
    return out


# --- mesh helpers ------------------------------------------------------------------
def collection():
    c = bpy.data.collections.get(COLL)
    if not c:
        c = bpy.data.collections.new(COLL)
        bpy.context.scene.collection.children.link(c)
    return c


def material(name):
    base = {
        "walnut": ((0.17, 0.065, 0.024), 0.0, 0.5), "brass": ((0.40, 0.27, 0.105), 1.0, 0.36), "brass_dark": ((0.20, 0.135, 0.055), 1.0, 0.42),
        "turquoise": ((0.085, 0.27, 0.25), 0.0, 0.6), "clay": ((0.33, 0.085, 0.04), 0.0, 0.6),
        "linen": ((0.46, 0.37, 0.26), 0.0, 0.95), "groove": ((0.055, 0.035, 0.022), 0.0, 0.9),
        "engraving": ((0.055, 0.035, 0.018), 0.0, 0.7),
        "void": ((0.004, 0.003, 0.002), 0.0, 1.0),
    }[name]
    m = bpy.data.materials.get(name)
    if not m:
        m = bpy.data.materials.new(name)
        b = m.node_tree.nodes.get("Principled BSDF")
        b.inputs["Base Color"].default_value = (*base[0], 1)
        b.inputs["Metallic"].default_value = base[1]
        b.inputs["Roughness"].default_value = base[2]
        m.diffuse_color = (*base[0], 1)
    return m


def finish(name, bm, mats, parent=None, bevel=0.0, segments=2, smooth=False, uv=None):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if uv:
        uv(bm)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(material(m))
    ob = bpy.data.objects.new(name, me)
    collection().objects.link(ob)
    if parent:
        ob.parent = parent
        ob.matrix_parent_inverse = parent.matrix_world.inverted()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    if bevel:
        mod = ob.modifiers.new("bevel", "BEVEL")
        mod.width, mod.segments, mod.limit_method, mod.angle_limit = bevel, segments, "ANGLE", math.radians(35)
        mod.harden_normals = True
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    return ob


def box_uv(grain, seed, stretch=1.0, start=None):
    """Metre-scaled UVs, u along the grain axis, shifted per board so neighbours do not repeat."""
    rnd = random.Random(seed)
    ou, ov = rnd.random() * 3, rnd.random() * 3
    if start is not None:
        ou = start

    def run(bm):
        layer = bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            k = max(range(3), key=lambda i: abs(f.normal[i]))
            rest = [i for i in range(3) if i != k]
            u, v = (grain, [i for i in rest if i != grain][0]) if grain in rest else rest
            for l in f.loops:
                l[layer].uv = (l.vert.co[u] * (stretch if u == grain else 1.0) + ou, l.vert.co[v] + ov)
    return run


def add_box(bm, x0, x1, y0, y1, z0, z1, mat=0):
    m = Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Diagonal((x1 - x0, y1 - y0, z1 - z0, 1))
    geom = bmesh.ops.create_cube(bm, size=1, matrix=m)
    for v in geom["verts"]:
        for f in v.link_faces:
            f.material_index = mat


def roughen(bm, axis, seed, step=0.085, amp=0.0017):
    """Hand-made edges: cuts across the grain, then pushes vertices in by up to amp. Never out, brass lies on top."""
    rnd = random.Random(seed)
    co = [v.co[axis] for v in bm.verts]
    lo, hi = min(co), max(co)
    n = Vector([1.0 if i == axis else 0.0 for i in range(3)])
    for k in range(1, max(int((hi - lo) / step), 1)):
        at = lo + (hi - lo) * (k + rnd.uniform(-0.25, 0.25)) / max(int((hi - lo) / step), 1)
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=n * at, plane_no=n)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    for v in bm.verts:
        d = v.normal.copy()
        if lo + 1e-4 < v.co[axis] < hi - 1e-4:
            d[axis] = 0
        v.co -= d * amp * rnd.random() ** 1.6


def board(name, x0, x1, y0, y1, z0, z1, parent, grain, bevel=0.004, **uv):
    bm = bmesh.new()
    add_box(bm, x0, x1, y0, y1, z0, z1)
    roughen(bm, grain, name)
    return finish(name, bm, ["walnut"], parent, bevel, uv=box_uv(grain, name, **uv))


def prism(bm, poly, to3d, h0, h1):
    """Extrudes a 2D polygon between heights h0 and h1 of the mapping to3d(u, v, h)."""
    p = ccw(poly)
    lo = [bm.verts.new(to3d(u, v, h0)) for u, v in p]
    hi = [bm.verts.new(to3d(u, v, h1)) for u, v in p]
    bm.faces.new(lo)
    bm.faces.new(hi)
    for i in range(len(p)):
        bm.faces.new((lo[i - 1], lo[i], hi[i], hi[i - 1]))


def wrapped_plate(bm, poly, to3d, h, cuts_u=(), cuts_v=()):
    """A plate that follows a bent surface: cut the flat polygon along the bends, then map it."""
    flat = bmesh.new()
    flat.faces.new([flat.verts.new((u, v, 0)) for u, v in ccw(poly)])
    for axis, cuts in ((Vector((1, 0, 0)), cuts_u), (Vector((0, 1, 0)), cuts_v)):
        for c in cuts:
            bmesh.ops.bisect_plane(flat, geom=flat.verts[:] + flat.edges[:] + flat.faces[:], plane_co=axis * c, plane_no=axis)
    flat.verts.index_update()
    lo = [bm.verts.new(to3d(v.co.x, v.co.y, 0.0)) for v in flat.verts]
    hi = [bm.verts.new(to3d(v.co.x, v.co.y, h)) for v in flat.verts]
    for f in flat.faces:
        ids = [v.index for v in f.verts]
        bm.faces.new([hi[i] for i in ids])
        bm.faces.new([lo[i] for i in reversed(ids)])
    for e in flat.edges:
        if e.is_boundary:
            a, b = (v.index for v in e.verts)
            bm.faces.new((lo[a], lo[b], hi[b], hi[a]))
    flat.free()


def rivet(bm, centre, normal, r=0.0115, round_=14):
    rot = Vector((0, 0, 1)).rotation_difference(Vector(normal)).to_matrix().to_4x4()
    m = Matrix.Translation(centre) @ rot @ Matrix.Diagonal((1, 1, 0.72, 1))
    geom = bmesh.ops.create_uvsphere(bm, u_segments=round_, v_segments=round_ // 2 + 1, radius=r, matrix=m)
    for v in geom["verts"]:
        for f in v.link_faces:
            f.smooth = True
    n = Vector(normal)
    low = [v for v in geom["verts"] if (v.co - Vector(centre)).dot(n) < -r * 0.3]
    bmesh.ops.delete(bm, geom=low, context="VERTS")


def tube(bm, pts, radii, n=10):
    rings, up = [], Vector((1, 0, 0))
    for i, p in enumerate(pts):
        d = (Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)])).normalized()
        a = d.cross(up).normalized()
        b = d.cross(a)
        rings.append([bm.verts.new(Vector(p) + (a * math.cos(2 * math.pi * k / n) + b * math.sin(2 * math.pi * k / n)) * radii[i]) for k in range(n)])
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(n):
            bm.faces.new((r0[k - 1], r0[k], r1[k], r1[k - 1]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])


# --- carving -----------------------------------------------------------------------
STRAP, LINE = 1, 2


def carve(bm, outline, lines, to3d, strap, groove, depth, tag=None):
    """Surface with carved lines. STRAP lines get a groove on both sides, LINE lines are one groove.

    Materials: 0 surface, 1 groove, 2+ from tag().
    """
    cells = []
    for pts, fl in planar_faces(ccw(outline), lines):
        n = len(pts)
        steps = ((strap, 0.0), (strap + groove / 2, 0.0), (strap + groove, groove / 2))
        rings = [pts]
        for a, b in steps:
            r = inset(pts, [a if k == STRAP else b if k == LINE else 0.0 for k in fl])
            if r is None:
                break
            rings.append(r)
        if len(rings) < 4:
            bm.faces.new([bm.verts.new(to3d(u, v, 0.0)) for u, v in pts])
            continue

        def height(i, level):
            kinds = {fl[i], fl[i - 1]} - {0}
            if not kinds or level == 3:
                return 0.0
            return -depth if level == 2 or kinds == {LINE} else 0.0

        vs = [[bm.verts.new(to3d(r[i][0], r[i][1], height(i, k))) for i in range(n)] for k, r in enumerate(rings)]
        for k in range(3):
            for i in range(n):
                if not fl[i] or (fl[i] == LINE and k < 2):
                    continue
                j = (i + 1) % n
                f = bm.faces.new((vs[k][i], vs[k][j], vs[k + 1][j], vs[k + 1][i]))
                f.material_index = 0 if k == 0 else 1
        top = bm.faces.new(vs[3])
        a6 = area(rings[3]) * 6
        cx = sum((p[0] + q[0]) * (p[0] * q[1] - q[0] * p[1]) for p, q in zip(rings[3], rings[3][1:] + rings[3][:1])) / a6
        cz = sum((p[1] + q[1]) * (p[0] * q[1] - q[0] * p[1]) for p, q in zip(rings[3], rings[3][1:] + rings[3][:1])) / a6
        if tag:
            top.material_index = tag((cx, cz), rings[3]) or 0
        cells.append(rings[3])
    return cells


# First quarter of the pattern, measured on 02-front.jpg (3105 px per metre), centre of the star at 0, 0.
GIRIH_PX = 3105.0
GIRIH_STRAPS = [
    [(182, 0), (218, 92), (125, 120), (90, 194), (0, 162)],              # star
    [(400, 0), (218, 92), (294, 263), (90, 194), (0, 367)],              # inner sides of the petals
    [(400, 0), (566, 69)], [(0, 367), (67, 504)],                        # petals close on the frame straps
    [(0, 647), (232, 504), (350, 397), (294, 263), (448, 305), (566, 190), (705, 0)],
    [(0, 647), (300, 832)], [(705, 0), (930, 274)],                      # crossings run out to the border
    [(67, 504), (232, 504), (705, 504), (950, 271)],                     # horizontal strap with a chamfer
    [(566, 69), (566, 190), (566, 504), (566, 617), (330, 843)],         # vertical strap with a chamfer
]
GIRIH_SPURS = [[(400, 504), (400, 577), (514, 670)], [(566, 334), (675, 334), (781, 432)]]


def girih_lines():
    lines, seen = [], set()
    for group, kind in ((GIRIH_STRAPS, STRAP), (GIRIH_SPURS, LINE)):
        for path in group:
            for a, b in zip(path, path[1:]):
                for sx in (1, -1):
                    for sz in (1, -1):
                        p = (sx * a[0] / GIRIH_PX, sz * a[1] / GIRIH_PX)
                        q = (sx * b[0] / GIRIH_PX, sz * b[1] / GIRIH_PX)
                        key = frozenset((tuple(round(c + 0.0, 6) + 0.0 for c in p), tuple(round(c, 6) + 0.0 for c in q)))
                        if key not in seen:
                            seen.add(key)
                            lines.append((p, q, kind))
    return lines


def panel_outline(cx, hx, hz, cut_r):
    """Rectangle around the panel centre with the corner near the lock cut by an arc. Local coordinates."""
    sx = 1 if cx < 0 else -1
    lx, lz = -cx, LOCK_Z - PANEL_CZ
    x_in = lx - sx * math.sqrt(max(cut_r ** 2 - (lz - hz) ** 2, 0))
    z_in = lz - math.sqrt(max(cut_r ** 2 - (abs(lx) - hx) ** 2, 0))
    a0 = math.degrees(math.atan2(hz - lz, x_in - lx))
    a1 = math.degrees(math.atan2(z_in - lz, sx * hx - lx))
    if sx > 0:
        a0, a1 = a0 % 360, a1 % 360
    pts = [(-sx * hx, -hz), (-sx * hx, hz)] + arc(lx, lz, cut_r, a0, a1, 10) + [(sx * hx, -hz)]
    return ccw(pts)


# --- lid surface -------------------------------------------------------------------
def lid_profile(off=0.0, n=22):
    """Outer lid section in (y, z) from the front bottom over the dome to the back bottom."""
    h, half = Z_LID_TOP - Z_LID_EDGE, BACK - 0.004
    R = (half ** 2 + h ** 2) / (2 * h)
    a = math.degrees(math.asin(half / R))
    dome = [(-math.sin(math.radians(a - 2 * a * i / n)) * (R + off), Z_LID_TOP - R + math.cos(math.radians(a - 2 * a * i / n)) * (R + off)) for i in range(n + 1)]
    r = 0.012
    front = [(FRONT - off, Z_LID_BOTTOM), (FRONT - off, Z_LID_EDGE - r), (FRONT - off + r * 0.3, Z_LID_EDGE - r * 0.3)]
    return front + dome[1:-1] + [(-y, z) for y, z in reversed(front)]


class Bend:
    """Arc-length mapping of the lid section: (x, s, h) -> 3D point on the lid surface."""

    def __init__(self):
        self.p = [Vector(q) for q in lid_profile()]
        self.s = [0.0]
        for a, b in zip(self.p, self.p[1:]):
            self.s.append(self.s[-1] + (b - a).length)

    @property
    def length(self):
        return self.s[-1]

    def point(self, s):
        s = min(max(s, 0.0), self.length)
        i = max(k for k in range(len(self.s) - 1) if self.s[k] <= s + 1e-9)
        f = (s - self.s[i]) / (self.s[i + 1] - self.s[i])
        p = self.p[i].lerp(self.p[i + 1], f)

        def nrm(k):
            d = (self.p[k + 1] - self.p[k]).normalized()
            return Vector((-d.y, d.x))

        n = nrm(i)
        if f < 1e-6 and i > 0:
            n = (n + nrm(i - 1)).normalized()
        elif f > 1 - 1e-6 and i < len(self.p) - 2:
            n = (n + nrm(i + 1)).normalized()
        return p, n

    def __call__(self, x, s, h):
        p, n = self.point(s)
        q = p + n * h
        return Vector((x, q.x, q.y))

    def cuts(self, a=0.0, b=9.0):
        return [s for s in self.s if a + 1e-4 < s < b - 1e-4]


def scallop(w, body, lobe=0.021):
    """End of a brass bracket, pointing to +u: straight, a small notch, then a three-lobed tip."""
    h = w / 2
    return ([(body - 0.030, -h), (body - 0.024, -h * 0.62), (body - 0.014, -h * 0.62)] +
            arc(body - 0.004, -h * 0.40, h * 0.42, -100, -10, 4) +
            arc(body, 0, lobe, -38, 38, 6) +
            arc(body - 0.004, h * 0.40, h * 0.42, 10, 100, 4) +
            [(body - 0.014, h * 0.62), (body - 0.024, h * 0.62), (body - 0.030, h)])


# --- parts -------------------------------------------------------------------------
def build_wood(root, lid):
    f, b, hx = FRONT, BACK, BODY_HX
    board("body_rail_top", -hx + 0.099, hx - 0.099, f, f + BOARD, 0.697, Z_BODY_TOP, root, 0)
    board("body_rail_bottom", -hx, hx, f + 0.001, f + BOARD, Z_FLOOR, 0.178, root, 0)
    for s, side in ((-1, "L"), (1, "R")):
        x = sorted((s * hx, s * (hx - 0.098)))
        board(f"body_stile_{side}", *x, f, f + BOARD, 0.179, Z_BODY_TOP, root, 2)
        xs = sorted((s * hx, s * (hx - BOARD)))
        board(f"body_side_{side}", *xs, f + BOARD + 0.0008, b - 0.052, Z_FLOOR, Z_BODY_TOP, root, 1)
        board(f"body_post_{side}", *xs, b - 0.051, b, Z_FLOOR, Z_BODY_TOP, root, 2)
    board("body_stile_mid", -0.050, 0.050, f + 0.0015, f + BOARD, 0.179, 0.696, root, 2)
    board("body_back", -hx + BOARD + 0.0008, hx - BOARD - 0.0008, b - BOARD, b, Z_FLOOR, Z_BODY_TOP, root, 0, stretch=0.6, start=0.686)  # one knot, not three
    board("body_floor", -hx + 0.03, hx - 0.03, f + 0.03, b - 0.03, Z_FLOOR + 0.01, Z_FLOOR + 0.03, root, 0, 0)

    # Bracket feet: an ogee on every visible face.
    def foot(w0, w1):
        return ([(0, 0), (w0, 0)] + [(w0 + 0.012, 0.028)] + arc(w0 + 0.040, 0.030, 0.026, 180, 100, 4) +
                [(w1 - 0.022, 0.060)] + arc(w1 - 0.022, 0.082, 0.020, -80, 0, 4) + [(w1, Z_FLOOR + 0.0005), (0, Z_FLOOR + 0.0005)])

    for sx in (-1, 1):
        for sy in (-1, 1):
            bm = bmesh.new()
            prism(bm, foot(0.142, 0.236), lambda u, v, h: Vector((sx * (hx - u), sy * (b - h), v)), 0.0, 0.040)
            # The side board starts behind the front one, so no two faces share a plane.
            prism(bm, [(max(u, 0.003), v) for u, v in foot(0.150, 0.250)], lambda u, v, h: Vector((sx * (hx - h), sy * (b - u), v)), 0.0006, 0.040)
            finish(f"body_foot_{'L' if sx < 0 else 'R'}{'F' if sy < 0 else 'B'}", bm, ["walnut"], root, 0.004, uv=box_uv(0, sx * 3 + sy))

    # Lid: a bent shell plus two end boards.
    prof = lid_profile()
    inner = [(y * (1 - 0.075), Z_LID_BOTTOM + (z - Z_LID_BOTTOM) * 0.70) for y, z in prof]
    bend = Bend()
    bm = bmesh.new()
    layer = bm.loops.layers.uv.new("UVMap")
    xs = (-LID_HX, LID_HX)
    out = [[bm.verts.new((x, y, z)) for y, z in prof] for x in xs]
    inn = [[bm.verts.new((x, y, z)) for y, z in inner] for x in xs]
    for ring, flip in ((out, 1), (inn, -1)):
        for i in range(len(prof) - 1):
            face = bm.faces.new((ring[0][i], ring[1][i], ring[1][i + 1], ring[0][i + 1]))
            for l in face.loops:
                k = i if l.vert in (ring[0][i], ring[1][i]) else i + 1
                l[layer].uv = (l.vert.co.x * 0.6 + 0.7115, bend.s[k] + (0.2 if flip > 0 else 2.0))
    for e in (0, 1):
        for i in range(len(prof) - 1):
            face = bm.faces.new((out[e][i], out[e][i + 1], inn[e][i + 1], inn[e][i]))
            for l in face.loops:
                l[layer].uv = (l.vert.co.y, l.vert.co.z)
    for i in (0, len(prof) - 1):
        face = bm.faces.new((out[0][i], out[1][i], inn[1][i], inn[0][i]))
        for l in face.loops:
            l[layer].uv = (l.vert.co.x + 0.7, l.vert.co.y)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    roughen(bm, 0, "lid", 0.11, 0.0015)
    finish("lid_shell", bm, ["walnut"], lid, 0.005)
    for s, side in ((-1, "L"), (1, "R")):
        bm = bmesh.new()
        p2 = [(y, z) for y, z in inner]
        prism(bm, p2, lambda y, z, h: Vector((s * (LID_HX - h), y, z)), 0.003, 0.034)
        finish(f"lid_end_{side}", bm, ["walnut"], lid, 0.002, uv=box_uv(1, 40 + s))


def build_panels(root):
    cells_out = None
    for cx, side in ((-PANEL_CX, "L"), (PANEL_CX, "R")):
        def to3d(u, v, h, y=FRONT + 0.013):
            return Vector((cx + u, y - h, PANEL_CZ + v))

        outer, inner = panel_outline(cx, 0.3065, 0.2585, 0.146), panel_outline(cx, PANEL_HX, PANEL_HZ, 0.181)
        bm = bmesh.new()
        n = len(outer)
        rings = [(outer, 0.004), (inner, 0.004), (inner, -0.004)]
        vs = [[bm.verts.new(to3d(u, v, h)) for u, v in ring] for ring, h in rings]
        for a, b in zip(vs, vs[1:]):
            for i in range(n):
                bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
        finish(f"frame_{side}", bm, ["clay"], root, 0.0, uv=box_uv(0, side))

        bm = bmesh.new()

        def petal(c, _ring):
            r, a = math.hypot(*c), math.degrees(math.atan2(c[1], c[0]))
            if r < 0.02:
                return 3
            return 2 if 0.112 < r < 0.150 and abs((a - 22.5 + 22.5) % 45 - 22.5) < 9 else 0

        cells = carve(bm, inner, girih_lines(), to3d, 0.0055, 0.0052, 0.0050, petal)
        finish(f"panel_{side}", bm, ["turquoise", "groove", "turquoise", "turquoise"], root, 0.0, uv=box_uv(0, side + "p"))
        if side == "L":
            cells_out = cells

        cu = bpy.data.curves.new(f"girih_{side}", "CURVE")
        cu.dimensions = "3D"
        for a, b, kind in girih_lines():
            for p, q in clip_segment(a, b, inner):
                sp = cu.splines.new("POLY")
                sp.points.add(1)
                for pt, w in zip(sp.points, (p, q)):
                    pt.co = (*to3d(w[0], w[1], 0.002), 1)
        ob = bpy.data.objects.new(f"girih_{side}", cu)
        collection().objects.link(ob)
        ob.parent = root
        ob.hide_render = True
        ob.hide_viewport = True
    return cells_out


def lock_lines():
    def star(r):
        q = r / math.sqrt(2)
        pts = []
        for k in range(16):
            rr = r if k % 2 == 0 else q / math.cos(math.radians(22.5))
            a = math.radians(22.5 * k)
            pts.append((rr * math.cos(a), rr * math.sin(a)))
        return pts

    def closed(p):
        return [(p[i - 1], p[i], LINE) for i in range(len(p))]

    lines = closed(star(0.090)) + closed(star(0.0745))
    flower = []
    for k in range(8):
        a = 45 * k + 22.5
        c = 0.039
        flower += arc(c * math.cos(math.radians(a)), c * math.sin(math.radians(a)), 0.0185, a - 78, a + 78, 7)
    lines += closed(flower)
    key = arc(0, 0.004, 0.0125, -62, 242, 32) + [(-0.0088, -0.031), (0.0088, -0.031)]
    return lines, key


def build_lock(root, lid):
    lines, key = lock_lines()
    seam_lo, seam_hi = Z_BODY_TOP - LOCK_Z, Z_LID_BOTTOM - LOCK_Z
    for name, parent, keep in (("lock_lower", root, "lo"), ("lock_upper", lid, "hi")):
        if keep == "lo":
            a = math.degrees(math.asin(seam_lo / LOCK_R))
            outline = arc(0, 0, LOCK_R, 180 - a, 360 + a, 60)
        else:
            a = math.degrees(math.asin(seam_hi / LOCK_R))
            outline = arc(0, 0, LOCK_R, a, 180 - a, 32)
        rim = inset(ccw(outline), [0.0035] * len(outline))

        def to3d(u, v, h, y=FRONT - 0.009):
            return Vector((u, y - h, LOCK_Z + v))

        bm = bmesh.new()

        carve(bm, rim, lines, to3d, 0.0, 0.0036, 0.0022)
        if keep == "lo":
            # The keyhole is a black plate a hair above the brass, with the lock pin inside it.
            hole = bm.faces.new([bm.verts.new(to3d(u, v, 0.0006)) for u, v in key])
            hole.material_index = 2
            rivet(bm, to3d(0, 0.004, 0.0006), (0, -1, 0), 0.0036)
            # A brass rim around it, laid on the plate.
            loop = ccw(key)
            rim_k = [[bm.verts.new(to3d(u, v, h)) for u, v in (inset(loop, [-w] * len(loop)) if w else loop)] for w, h in ((0, 0.0004), (0.0006, 0.0021), (0.0026, 0.0021), (0.0034, -0.0002))]
            for p, q in zip(rim_k, rim_k[1:]):
                for i in range(len(loop)):
                    bm.faces.new((p[i - 1], p[i], q[i], q[i - 1]))
        o = ccw(outline)
        levels = [[bm.verts.new(to3d(u, v, h)) for u, v in p] for p, h in ((rim, 0.0), (o, -0.0025), (o, -0.012))]
        for p, q in zip(levels, levels[1:]):
            for i in range(len(o)):
                bm.faces.new((p[i - 1], p[i], q[i], q[i - 1]))
        for k in range(8):
            a = math.radians(45 * k)
            u, v = 0.122 * math.cos(a), 0.122 * math.sin(a)
            if (v < seam_lo) == (keep == "lo"):
                rivet(bm, to3d(u, v, 0.0015), (0, -1, 0), round_=28)
        finish(name, bm, ["brass", "engraving", "void"], parent)


def build_brass(root, lid):
    bend = Bend()
    L, H = bend.length, 0.0045

    def surf(x, s, h):
        return bend(x, s, h)

    def lid_rivet(bm, x, s):
        p, n = bend.point(s)
        rivet(bm, bend(x, s, H), (0, n.x, n.y))

    edge = Z_LID_EDGE - Z_LID_BOTTOM
    for s, side in ((-1, "L"), (1, "R")):
        x = s * STRAP_X
        bm = bmesh.new()
        wrapped_plate(bm, [(x - STRAP_HW, 0.001), (x + STRAP_HW, 0.001), (x + STRAP_HW, L - 0.001), (x - STRAP_HW, L - 0.001)], surf, H, cuts_v=bend.cuts())
        for q in (0.028, 0.100):
            lid_rivet(bm, x, q)
        for k in range(6):
            lid_rivet(bm, x, edge + 0.045 + (L - 2 * edge - 0.09) * k / 5)
        # Back half of the hinge that belongs to the lid.
        def back(u, v, h):
            return Vector((u, BACK + h, v))
        prism(bm, [(x - 0.090, Z_LID_BOTTOM + 0.001), (x + 0.090, Z_LID_BOTTOM + 0.001), (x + 0.090, 0.862), (x - 0.090, 0.862)], back, 0.0, H + 0.0015)
        for dx in (-0.064, 0.064):
            rivet(bm, back(x + dx, 0.834, H + 0.0015), (0, 1, 0))
        finish(f"brass_strap_{side}", bm, ["brass"], lid, 0.0012, 2)

        # Front tab, T-strap and hinge barrel on the body.
        bm = bmesh.new()
        tab = [(-STRAP_HW, Z_BODY_TOP - 0.001), (-STRAP_HW, 0.728), (-STRAP_HW * 0.62, 0.726)] + arc(0, 0.727, STRAP_HW * 0.66, 200, 340, 8) + [(STRAP_HW * 0.62, 0.726), (STRAP_HW, 0.728), (STRAP_HW, Z_BODY_TOP - 0.001)]
        prism(bm, [(x + u, v) for u, v in tab], lambda u, v, h: Vector((u, FRONT - h, v)), 0.0, H)
        rivet(bm, (x, FRONT - H, 0.744), (0, -1, 0))
        t = [(x - 0.090, Z_BODY_TOP - 0.001), (x - 0.090, 0.722), (x - STRAP_HW, 0.722), (x - STRAP_HW, 0.108), (x + STRAP_HW, 0.108), (x + STRAP_HW, 0.722), (x + 0.090, 0.722), (x + 0.090, Z_BODY_TOP - 0.001)]
        prism(bm, t, back, 0.0, H)
        for dx in (-0.064, 0.064):
            rivet(bm, back(x + dx, 0.750, H), (0, 1, 0))
        for z in (0.688, 0.555, 0.415, 0.280, 0.148):
            rivet(bm, back(x, z, H), (0, 1, 0))
        finish(f"brass_hinge_{side}", bm, ["brass"], root, 0.0012, 2)
        bm = bmesh.new()
        for k in range(3):
            x0 = x - 0.090 + 0.0605 * k
            m = Matrix.Translation((x0 + 0.0293, HINGE.y, HINGE.z)) @ Matrix.Rotation(math.pi / 2, 4, "Y")
            bmesh.ops.create_cone(bm, cap_ends=True, segments=18, radius1=0.0105, radius2=0.0105, depth=0.0585, matrix=m)
        finish(f"brass_barrel_{side}", bm, ["brass"], root, 0.0008, 1)

        # Lid corner caps, front and back, plus their side plates.
        for sy in (-1, 1):
            bm = bmesh.new()
            c = edge if sy < 0 else L - edge
            def cap(u, v, w=0.104, up=0.100, dn=0.088):
                return (s * (LID_HX + 0.0006 - u), c - sy * v if sy < 0 else c - v)
            shape = [(0, -0.088), (0.012, -0.088)] + [(0.012 + 0.066 * math.sin(math.radians(a)), -0.022 - 0.066 * math.cos(math.radians(a))) for a in range(15, 76, 15)] + [(0.084, -0.030), (0.094, -0.022), (0.104, 0.0)] + [(0.104, 0.008), (0.094, 0.030), (0.084, 0.038)] + [(0.012 + 0.066 * math.cos(math.radians(a)), 0.034 + 0.066 * math.sin(math.radians(a))) for a in range(15, 76, 15)] + [(0.012, 0.100), (0, 0.100)]
            wrapped_plate(bm, [cap(u, v) for u, v in shape], surf, H, cuts_v=bend.cuts())
            for u, v in ((0.055, -0.050), (0.055, 0.056)):
                lid_rivet(bm, *cap(u, v))
            def side_map(u, v, h):
                return Vector((s * (LID_HX + h), sy * (BACK + 0.0006 - u), v))
            plate = [(0, 0.832), (0.022, 0.832)] + [(0.022 + 0.066 * math.sin(math.radians(a)), 0.898 - 0.066 * math.cos(math.radians(a))) for a in range(15, 76, 15)] + [(0.092, 0.888), (0.102, 0.900), (0.106, 0.9345), (0.06, 0.930), (0.02, Z_LID_EDGE + 0.002), (0, Z_LID_EDGE - 0.004)]
            prism(bm, plate, side_map, 0.0, H)
            rivet(bm, side_map(0.056, 0.880, H), (s, 0, 0))
            finish(f"brass_cap_{side}{'F' if sy < 0 else 'B'}", bm, ["brass"], lid, 0.0012, 2)

            # Body corner brackets wrap around the vertical edge.
            for z, w, tagz in ((0.742, 0.057, "T"), (0.133, 0.055, "B")):
                bm = bmesh.new()
                end = scallop(w, 0.118)
                poly = [(u, v) for u, v in end] + [(-u, v) for u, v in reversed(end)]
                def around(u, v, h, z=z):
                    if u >= 0:
                        return Vector((s * (BODY_HX - u + (h if u < 1e-6 else 0)), sy * (BACK + h), z + v))
                    return Vector((s * (BODY_HX + h), sy * (BACK + u), z + v))
                wrapped_plate(bm, poly, around, H, cuts_u=(0.0,))
                rivet(bm, around(0.118, 0, H), (0, sy, 0), 0.0105)
                rivet(bm, around(-0.118, 0, H), (s, 0, 0), 0.0105)
                finish(f"brass_corner_{side}{'F' if sy < 0 else 'B'}{tagz}", bm, ["brass"], root, 0.0012, 2)

        # Bail handle.
        bm = bmesh.new()
        def out(y, z, h):
            return Vector((s * (BODY_HX + h), y, z))
        for sy in (-1, 1):
            ros = [((0.040 + 0.0028 * math.cos(math.radians(8 * a))) * math.cos(math.radians(a)), (0.040 + 0.0028 * math.cos(math.radians(8 * a))) * math.sin(math.radians(a))) for a in range(0, 360, 9)]
            prism(bm, [(sy * 0.128 + u, 0.590 + v) for u, v in ros], out, 0.0, 0.004)
            tube(bm, [out(sy * 0.128, 0.590, 0.0), out(sy * 0.128, 0.590, 0.030)], [0.010, 0.012], 12)
            for a in (45, 135, 225, 315):
                rivet(bm, out(sy * 0.128 + 0.028 * math.cos(math.radians(a)), 0.590 + 0.028 * math.sin(math.radians(a)), 0.004), (s, 0, 0), 0.0042)
        path, rad = [], []
        for k in range(33):
            q = -1 + 2 * k / 32
            y = 0.150 * math.copysign(min(1.0, abs(q) * 1.28), q) if abs(q) > 0.78 else 0.150 * q * 1.28
            z = 0.590 - 0.112 * (1 - max(0.0, (abs(q) - 0.34) / 0.66) ** 2.6)
            path.append(out(y if abs(q) < 0.93 else math.copysign(0.150 - 0.022 * (abs(q) - 0.93) / 0.07, q), z, 0.022))
            rad.append(0.0082 + 0.0045 * math.exp(-(q / 0.33) ** 2))
        tube(bm, path, rad, 12)
        finish(f"brass_handle_{side}", bm, ["brass_dark"], root, smooth=True)


def build_lining(root, lid):
    x, f, b, z0, z1 = BODY_HX - BOARD - 0.004, FRONT + BOARD + 0.004, BACK - BOARD - 0.004, 0.125, Z_BODY_TOP - 0.012
    bm = bmesh.new()
    lo = [bm.verts.new(p) for p in ((-x, f, z0), (x, f, z0), (x, b, z0), (-x, b, z0))]
    hi = [bm.verts.new((v.co.x, v.co.y, z1)) for v in lo]
    bm.faces.new(lo)
    for i in range(4):
        bm.faces.new((lo[i - 1], lo[i], hi[i], hi[i - 1]))
    ob = finish("lining_body", bm, ["linen"], root, uv=box_uv(0, 7))
    prof = [(y * 0.905, Z_LID_BOTTOM + 0.008 + (z - Z_LID_BOTTOM) * 0.64) for y, z in lid_profile()]
    bm = bmesh.new()
    xs = LID_HX - 0.040
    a, c = [[bm.verts.new((s * xs, y, z)) for y, z in prof] for s in (-1, 1)]
    for i in range(len(prof) - 1):
        bm.faces.new((a[i], c[i], c[i + 1], a[i + 1]))
    bm.faces.new(a)
    bm.faces.new(c)
    finish("lining_lid", bm, ["linen"], lid, uv=box_uv(0, 8))
    bm = bmesh.new()
    for k in range(7):
        px = -0.63 + 0.21 * k
        rivet(bm, (px, b, z1 - 0.018), (0, -1, 0), 0.0055)
        rivet(bm, (px, f, z1 - 0.018), (0, 1, 0), 0.0055)
    for k in range(4):
        for s in (-1, 1):
            rivet(bm, (s * x, -0.30 + 0.20 * k, z1 - 0.018), (-s, 0, 0), 0.0055)
    finish("brass_tacks_body", bm, ["brass"], root, smooth=True)
    # Hasp loop under the lid: it drops into the front board behind the lock plate.
    bm = bmesh.new()
    add_box(bm, -0.085, 0.085, FRONT + 0.006, FRONT + 0.030, Z_LID_BOTTOM - 0.002, Z_LID_BOTTOM + 0.002)
    loop = [(0.0, FRONT + 0.018 + 0.010 * math.cos(math.radians(a)), Z_LID_BOTTOM - 0.016 - 0.016 * math.sin(math.radians(a))) for a in range(-60, 241, 25)]
    tube(bm, loop, [0.0035] * len(loop), 8)
    finish("brass_hasp", bm, ["brass"], lid, 0.0005, 1)
    return ob


def clear():
    c = bpy.data.collections.get(COLL)
    if not c:
        return
    for ob in list(c.objects):
        data = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        if data and data.users == 0:
            (bpy.data.curves if isinstance(data, bpy.types.Curve) else bpy.data.meshes).remove(data)


def build():
    clear()
    coll = collection()
    root = bpy.data.objects.new("sandiq_root", None)
    lid = bpy.data.objects.new("lid", None)
    for e in (root, lid):
        e.empty_display_size = 0.1
        coll.objects.link(e)
    lid.location = HINGE
    lid.parent = root
    bpy.context.view_layer.update()
    build_wood(root, lid)
    cells = build_panels(root)
    build_lock(root, lid)
    build_brass(root, lid)
    build_lining(root, lid)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for ob in coll.objects:
        if ob.type == "MESH":
            me = ob.evaluated_get(dg).to_mesh()
            me.calc_loop_triangles()
            tris += len(me.loop_triangles)
            ob.evaluated_get(dg).to_mesh_clear()
    petals = sum(1 for p in bpy.data.objects["panel_L"].data.polygons if p.material_index == 2)
    return {"objects": len(coll.objects), "triangles": tris, "cells": len(cells), "petals": petals}
