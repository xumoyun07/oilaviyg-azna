"""The home of section 6 for a phone: a tall pointed niche, two shelves in its back wall, and a plaster front
under the ledge that carries the words. Helpers, baking and export come from nisha_build.py.

build(n, b) -> n["join"]() -> n["bake"]() -> n["denoise"]() -> n["export"](); shadow(b) makes the shadow of section 1.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

BASE = "Z:/oilaviy g'azna/site/"
WALL_Y, BACK_Y, EDGE_Y = -0.15, 0.86, -0.98
HALF, SPRING, APEX = 0.97, 1.02, 2.0
SIDE, TOP, BOTTOM = 2.0, 3.0, -2.5


def setup(n):
    n.update(SCENE="NishaTall", OBJECT="web_niche_tall", NAME="niche-tall", MODEL="nisha-tall", SIZE=2048, SIDE=SIDE, TOP=TOP, BOTTOM=BOTTOM, BACK=1.1)
    return n


def chest(co, material):
    """Stands where the chest will stand and only throws shade."""
    prof = [(-0.41, 0.05), (0.41, 0.05), (0.41, 0.78)] + [(0.41 * math.cos(a), 0.78 + 0.22 * math.sin(a)) for a in [math.pi * i / 12 for i in range(1, 12)]] + [(-0.41, 0.78)]
    bm = bmesh.new()
    a, b = [[bm.verts.new((x, y, z)) for y, z in prof] for x in (-0.75, 0.75)]
    bm.faces.new(a)
    bm.faces.new(b)
    for i in range(len(prof)):
        bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
    return bm


def build(n, b):
    add, slab, band, arch, lathe, mat = (n[k] for k in ("add", "slab", "band", "arch", "lathe", "mat"))
    old = bpy.data.scenes.get(n["SCENE"])
    if old:
        for ob in list(old.collection.all_objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new(n["SCENE"])
    co = sc.collection
    plaster = mat("plaster", (0.70, 0.645, 0.545))
    clay = mat("clay", (0.36, 0.135, 0.065), tiles=True)
    glaze = mat("glaze", (0.075, 0.27, 0.25))
    cream = mat("cream", (0.66, 0.58, 0.44))
    clayware = mat("clayware", (0.38, 0.14, 0.07))

    wall = add("wall", slab([(-SIDE, 0), (SIDE, 0), (SIDE, TOP), (-SIDE, TOP)], WALL_Y, 1.2), plaster, co)
    small = [(x * 0.86, z * 0.86) for x, z in arch(0.19, 0.27, 0.47, 10)]
    sx0, sz0 = 0.44, 1.16
    cuts = [slab(arch(HALF, SPRING, APEX, base=-0.1), WALL_Y - 0.2, BACK_Y)]
    for sx in (-1, 1):
        cuts.append(slab([(sx * sx0 + x, sz0 + z) for x, z in small], BACK_Y - 0.1, BACK_Y + 0.2))
    for i, bm in enumerate(cuts):
        c = add(f"tcut{i}", bm, plaster, co)
        m = wall.modifiers.new(f"cut{i}", "BOOLEAN")
        m.object, m.operation, m.solver = c, "DIFFERENCE", "EXACT"
        c.hide_render = True
        c.display_type = "WIRE"

    path = arch(HALF, SPRING, APEX)
    add("band_arch", band(list(reversed(path)), 0.02, 0.07, WALL_Y - 0.024, WALL_Y + 0.005), plaster, co)
    add("band_thin", band(list(reversed(path)), 0.095, 0.112, WALL_Y - 0.012, WALL_Y + 0.005), plaster, co)
    for sx in (-1, 1):
        add("band_small", band([(sx * sx0 + x, sz0 + z) for x, z in reversed(small)], 0.012, 0.036, BACK_Y - 0.014, BACK_Y + 0.005), plaster, co)

    # The carving of the chest in plaster over the shoulders of the arch.
    outer = arch(HALF + 0.13, SPRING, APEX + 0.13)
    right = [p for p in outer if p[0] >= -1e-6 and p[1] > 1.1]
    spandrel = [(1.75, right[0][1])] + right + [(0.0, 2.8), (1.75, 2.8)]
    cu = bpy.data.curves.new("tganch", "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", 0.008, 1
    for p, q, _k in b["girih_lines"]():
        s = 1.5
        cx, cz = 0.92, 2.13
        for a, c in b["clip_segment"]((cx + p[0] * s, cz + p[1] * s), (cx + q[0] * s, cz + q[1] * s), spandrel):
            for sx in (-1, 1):
                sp = cu.splines.new("POLY")
                sp.points.add(1)
                for pt, w in zip(sp.points, (a, c)):
                    pt.co = (sx * w[0], WALL_Y - 0.002, w[1], 1)
    ganch = bpy.data.objects.new("tganch", cu)
    cu.materials.append(plaster)
    co.objects.link(ganch)

    def box(name, x, y0, y1, z0, z1, m):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, verts=bm.verts, vec=(2 * x, y1 - y0, z1 - z0))
        bmesh.ops.translate(bm, verts=bm.verts, vec=(0, (y0 + y1) / 2, (z0 + z1) / 2))
        return add(name, bm, m, co)

    box("ledge", SIDE, EDGE_Y - 0.03, 0.96, -0.05, 0, clay)
    box("ledge_front", SIDE, EDGE_Y, 0.96, BOTTOM, -0.05, plaster)
    # A frame for the words, stepped like the mouldings of the arch.
    fx, z0, z1 = 0.80, -1.62, -0.21
    frame = [(-fx, z0), (-fx, z1), (fx, z1), (fx, z0)]
    add("frame", band(frame, 0.0, 0.045, EDGE_Y - 0.022, EDGE_Y + 0.004, closed=True), plaster, co)
    add("frame_thin", band(frame, -0.045, -0.03, EDGE_Y - 0.010, EDGE_Y + 0.004, closed=True), plaster, co)

    jug = lathe([(0.045, 0), (0.052, 0.012), (0.085, 0.07), (0.092, 0.115), (0.07, 0.17), (0.035, 0.205), (0.030, 0.25), (0.044, 0.285), (0.037, 0.285), (0.024, 0.25)])
    ob = add("tjug", jug, glaze, co, True)
    ob.location = (sx0, BACK_Y + 0.09, sz0)
    for i, (r, m) in enumerate(((0.108, cream), (0.101, glaze), (0.094, clayware))):
        bowl = lathe([(r * 0.42, 0), (r * 0.45, 0.012), (r * 0.8, 0.03), (r, 0.075), (r * 0.96, 0.075), (r * 0.74, 0.034), (0.002, 0.018)])
        ob = add("tbowl", bowl, m, co, True)
        ob.location = (-sx0, BACK_Y + 0.09, sz0 + i * 0.036)

    shade = add("tchest", chest(co, plaster), mat("chest", (0.13, 0.055, 0.025)), co)
    shade.rotation_euler.z = math.radians(-24)
    shade["helper"] = 1

    # Evening sun through a lattice that only the sun can see. It crosses the opening and lands on the back wall.
    sun = bpy.data.objects.new("tsun", bpy.data.lights.new("tsun", "SUN"))
    d = Vector((0.42, 0.85, -0.34)).normalized()
    sun.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    sun.data.energy, sun.data.angle, sun.data.color = 5.6, math.radians(0.45), (1.0, 0.66, 0.36)
    co.objects.link(sun)
    centre = Vector((0.30, BACK_Y, 1.28)) - d * 4.0
    s = 2.0
    hole = [(-0.55, -0.62), (0.55, -0.62), (0.55, 0.62), (-0.55, 0.62)]
    big = [(-9, -9), (9, -9), (9, 9), (-9, 9)]
    bm = bmesh.new()
    o = [bm.verts.new((x, 0, z)) for x, z in big]
    h = [bm.verts.new((x, 0, z)) for x, z in hole]
    for i in range(4):
        bm.faces.new((o[i - 1], o[i], h[i], h[i - 1]))
    grid = bpy.data.curves.new("tlattice", "CURVE")
    grid.dimensions, grid.bevel_depth = "3D", 0.016
    for p, q, _k in b["girih_lines"]():
        for a, c in b["clip_segment"]((p[0] * s, p[1] * s), (q[0] * s, q[1] * s), hole):
            sp = grid.splines.new("POLY")
            sp.points.add(1)
            for pt, w in zip(sp.points, (a, c)):
                pt.co = (w[0], 0, w[1], 1)
    lattice = bpy.data.objects.new("tlattice", grid)
    co.objects.link(lattice)
    for ob in (add("tscreen", bm, plaster, co), lattice):
        ob.location = centre
        ob.visible_diffuse = ob.visible_glossy = ob.visible_camera = False
        ob["helper"] = 1

    fill = bpy.data.objects.new("tfill", bpy.data.lights.new("tfill", "AREA"))
    fill.data.energy, fill.data.size, fill.data.color = 85, 2.6, (1.0, 0.80, 0.60)
    fill.location = (-1.8, -4.2, 2.6)
    fill.rotation_euler = (Vector((0.1, 0, 0.3)) - fill.location).to_track_quat("-Z", "Y").to_euler()
    fill.visible_camera = False
    co.objects.link(fill)
    sc.world = bpy.data.worlds["n_world"]
    sc.view_settings.view_transform = "Standard"
    return {"objects": len(co.objects)}


def preview(n, path, samples=16, size=(393, 852)):
    """Camera of the phone page: 40 degrees high, chest 84 % of the width, its middle at 40 % of the height, leaning 11 degrees."""
    sc = bpy.data.scenes[n["SCENE"]]
    bpy.context.window.scene = sc
    cam = bpy.data.objects.new("tcam", bpy.data.cameras.new("tcam"))
    sc.collection.objects.link(cam)
    cam.data.sensor_fit, cam.data.angle = "VERTICAL", math.radians(40)
    d = 1.77 / (0.84 * 2 * math.tan(math.radians(20)) * size[0] / size[1])
    lean = Matrix.Rotation(math.radians(11), 4, "X")
    # The page leans the room to the viewer; here the camera goes round the room instead.
    cam.matrix_world = Matrix.Translation((0, 0, 0.51)) @ lean.inverted() @ Matrix.Translation((0, -d, -0.1 * 2 * math.tan(math.radians(20)) * d)) @ Matrix.Rotation(math.radians(90), 4, "X")
    sc.camera = cam
    sc.render.engine = "CYCLES"
    sc.cycles.device, sc.cycles.samples, sc.cycles.use_denoising = "CPU", samples, True
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = *size, 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=n["SCENE"])
    bpy.data.objects.remove(cam)


def shadow(size=512, samples=48, yaw=-28, pitch=13):
    """Sun shadow of the closed chest on the floor of section 1, 5 x 4 m, white where light falls."""
    old = bpy.data.scenes.get("Shadow")
    if old:
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new("Shadow")
    sc.collection.children.link(bpy.data.collections["Sandiq"])
    w = bpy.data.worlds.get("s_world") or bpy.data.worlds.new("s_world")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[1].default_value = 0
    sc.world = w
    bpy.ops.object.select_all(action="DESELECT")
    me = bpy.data.meshes.new("s_floor")
    me.from_pydata([(-2.5, -2, 0), (2.5, -2, 0), (2.5, 2, 0), (-2.5, 2, 0)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for l, c in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l.uv = c
    floor = bpy.data.objects.new("s_floor", me)
    m = bpy.data.materials.get("s_floor") or bpy.data.materials.new("s_floor")
    m.use_nodes = True
    img = bpy.data.images.new("s_bake", size, size, float_buffer=False)
    node = m.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = img
    m.node_tree.nodes.active = node
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (1, 1, 1, 1)
    me.materials.append(m)
    sc.collection.objects.link(floor)
    # Light of the page, seen from the turned and leaning chest.
    to = Matrix.Rotation(math.radians(-yaw), 3, "Z") @ Matrix.Rotation(math.radians(-pitch), 3, "X") @ Vector((-2.4, -2.9, 3.6))
    lamp = bpy.data.objects.new("s_sun", bpy.data.lights.new("s_sun", "SUN"))
    lamp.rotation_euler = to.to_track_quat("Z", "Y").to_euler()
    lamp.data.energy, lamp.data.angle = math.pi / to.normalized().z, math.radians(7)
    sc.collection.objects.link(lamp)
    bpy.context.window.scene = sc
    sc.render.engine = "CYCLES"
    sc.cycles.device, sc.cycles.samples = "CPU", samples
    for o in bpy.context.view_layer.objects:
        o.select_set(o == floor)
    bpy.context.view_layer.objects.active = floor
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "COLOR"}, margin=0, use_clear=True)
    img.filepath_raw, img.file_format = BASE + "blender/baked/shadow.png", "PNG"
    img.save()
    bpy.data.scenes.remove(sc)
    for ob in (floor, lamp):
        bpy.data.objects.remove(ob)
    bpy.data.images.remove(img)
    return {"ok": True}
