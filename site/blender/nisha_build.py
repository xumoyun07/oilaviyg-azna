"""The home of section 6: a plaster niche with a pointed arch, a clay-tiled ledge and evening sun through a lattice.

Same axes as the chest: X right, Y back, Z up, the chest stands at the origin. All light is baked into one texture.
Steps, each under the time limit of the MCP socket: build() -> bake() -> export().
"""
import math
import os

import bmesh
import bpy
from mathutils import Vector

BASE = "Z:/oilaviy g'azna/site/"
SCENE = "Nisha"
WALL_Y, BACK_Y = -0.15, 0.86
HALF, SPRING, APEX = 1.30, 0.62, 1.26
SIZE = 3072
# nisha_tall.py loads this file and sets its own names and limits.
OBJECT, NAME, MODEL = "web_niche", "niche", "nisha"
SIDE, TOP, BOTTOM, BACK = 3.0, 3.1, -0.95, 0.9


def arch(half, spring, apex, n=18, base=0.0):
    """Four-centred outline, from the bottom right corner over the point to the bottom left."""
    pts = [(half, base)]
    r1 = half * 0.36
    cx = half - r1
    a1 = math.radians(52)
    pts += [(cx + r1 * math.cos(a1 * i / n), spring + r1 * math.sin(a1 * i / n)) for i in range(n + 1)]
    x0, z0 = pts[-1]
    # The upper curve starts along the lower one and meets the point.
    tx, tz = -math.sin(a1), math.cos(a1)
    k = 0.42 * x0
    p1 = (x0 + tx * k, z0 + tz * k)
    p2 = (0.30 * x0, apex - 0.10)
    for i in range(1, n + 1):
        t = i / n
        u = 1 - t
        pts.append(tuple(u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d for a, b, c, d in zip((x0, z0), p1, p2, (0.0, apex))))
    return pts + [(-x, z) for x, z in reversed(pts[:-1])]


def mat(name, color, rough=1.0, image=None, scale=1.0, tiles=False):
    m = bpy.data.materials.get("n_" + name) or bpy.data.materials.new("n_" + name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out, bsdf = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeBsdfDiffuse")
    t.links.new(bsdf.outputs[0], out.inputs[0])
    bsdf.inputs[0].default_value = (*color, 1)
    if tiles:
        co, br = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeTexBrick")
        br.offset = 0.0
        br.inputs["Color1"].default_value = (*color, 1)
        br.inputs["Color2"].default_value = (*[c * 0.72 for c in color], 1)
        br.inputs["Mortar"].default_value = (0.30, 0.25, 0.19, 1)
        br.inputs["Scale"].default_value = 1.0
        br.inputs["Mortar Size"].default_value = 0.005
        br.inputs["Mortar Smooth"].default_value = 0.4
        br.inputs["Brick Width"].default_value = br.inputs["Row Height"].default_value = 0.29
        t.links.new(co.outputs["Object"], br.inputs["Vector"])
        noise, mix = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeMix")
        noise.inputs["Scale"].default_value = 9
        noise.inputs["Detail"].default_value = 8
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 0.45
        t.links.new(co.outputs["Object"], noise.inputs["Vector"])
        t.links.new(br.outputs["Color"], mix.inputs[6])
        t.links.new(noise.outputs["Fac"], mix.inputs[7])
        t.links.new(mix.outputs[2], bsdf.inputs[0])
    return m


def add(name, bm, material, coll, smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    me.materials.append(material)
    coll.objects.link(ob)
    return ob


def slab(pts, y0, y1):
    """Outline in (x, z) pushed from y0 to y1."""
    bm = bmesh.new()
    a, b = [[bm.verts.new((x, y, z)) for x, z in pts] for y in (y0, y1)]
    bm.faces.new(a)
    bm.faces.new(b)
    for i in range(len(pts)):
        bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
    return bm


def band(path, w0, w1, y0, y1, closed=False):
    """Moulding along a path in (x, z): offsets w0..w1 to the left of the direction, standing out from y1 to y0."""
    n = len(path)

    def off(i, w):
        p = Vector(path[i])
        ds = []
        if i > 0 or closed:
            ds.append((p - Vector(path[i - 1])).normalized())
        if i < n - 1 or closed:
            ds.append((Vector(path[(i + 1) % n]) - p).normalized())
        ns = [Vector((-d.y, d.x)) for d in ds]
        m = sum(ns, Vector((0, 0))).normalized()
        return p + m * (w / max(m.dot(ns[0]), 0.3))

    bm = bmesh.new()
    c = 0.3 * (w1 - w0)
    prof = [(w0, y1), (w0, y0 + c * 0.6), (w0 + c, y0), (w1 - c, y0), (w1, y0 + c * 0.6), (w1, y1)]
    rows = [[bm.verts.new((*(off(i, w)[:1]), y, off(i, w)[1])) for w, y in prof] for i in range(n)]
    for r, s in zip(rows, rows[1:] + ([rows[0]] if closed else [])):
        for k in range(len(prof) - 1):
            bm.faces.new((r[k], r[k + 1], s[k + 1], s[k]))
    return bm


def lathe(prof, n=40):
    bm = bmesh.new()
    rows = [[bm.verts.new((r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n), z)) for k in range(n)] for r, z in prof]
    for a, b in zip(rows, rows[1:]):
        for k in range(n):
            bm.faces.new((a[k - 1], a[k], b[k], b[k - 1]))
    bm.faces.new(rows[0])
    return bm


def build(b):
    """b: namespace of sandiq_build, for the carving pattern."""
    old = bpy.data.scenes.get(SCENE)
    if old:
        for ob in list(old.collection.all_objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new(SCENE)
    co = sc.collection
    plaster = mat("plaster", (0.70, 0.645, 0.545))
    clay = mat("clay", (0.36, 0.135, 0.065), tiles=True)
    glaze = mat("glaze", (0.075, 0.27, 0.25))
    cream = mat("cream", (0.66, 0.58, 0.44))
    clayware = mat("clayware", (0.38, 0.14, 0.07))

    wall = add("wall", slab([(-3.0, 0), (3.0, 0), (3.0, 3.1), (-3.0, 3.1)], WALL_Y, 1.1), plaster, co)
    small = arch(0.19, 0.27, 0.45, 10)
    cuts = [slab(arch(HALF, SPRING, APEX, base=-0.1), WALL_Y - 0.2, BACK_Y)]
    for sx in (-1, 1):
        cuts.append(slab([(sx * 1.98 + x, 0.62 + z) for x, z in small], WALL_Y - 0.2, 0.16))
    for i, bm in enumerate(cuts):
        c = add(f"cut{i}", bm, plaster, co)
        m = wall.modifiers.new(f"cut{i}", "BOOLEAN")
        m.object, m.operation, m.solver = c, "DIFFERENCE", "EXACT"
        c.hide_render = True
        c.display_type = "WIRE"

    # Mouldings: around the arch, around the whole portal, around the small niches.
    path = arch(HALF, SPRING, APEX)
    add("band_arch", band(list(reversed(path)), 0.02, 0.075, WALL_Y - 0.022, WALL_Y + 0.005), plaster, co)
    fx, fz = 1.62, 1.90
    portal = [(-fx, 0), (-fx, fz), (fx, fz), (fx, 0)]
    add("band_in", band(portal, 0.0, 0.03, WALL_Y - 0.016, WALL_Y + 0.005), plaster, co)
    add("band_out", band(portal, 0.055, 0.125, WALL_Y - 0.036, WALL_Y + 0.005), plaster, co)
    for sx in (-1, 1):
        add("band_small", band([(sx * 1.98 + x, 0.62 + z) for x, z in reversed(small)], 0.012, 0.04, WALL_Y - 0.014, WALL_Y + 0.005), plaster, co)

    # The carving of the chest again, in plaster, in both corners above the arch.
    outer = arch(HALF + 0.095, SPRING, APEX + 0.095)
    right = [p for p in outer if p[0] >= -1e-6 and p[1] > 0.7]
    spandrel = [(fx - 0.02, right[0][1])] + right + [(0.0, fz - 0.02), (fx - 0.02, fz - 0.02)]
    cu = bpy.data.curves.new("ganch", "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", 0.0075, 1
    for cx, cz in ((1.285, 1.235),):
        for p, q, _k in b["girih_lines"]():
            s = 1.12
            for a, c in b["clip_segment"]((cx + p[0] * s, cz + p[1] * s), (cx + q[0] * s, cz + q[1] * s), spandrel):
                for sx in (-1, 1):
                    sp = cu.splines.new("POLY")
                    sp.points.add(1)
                    for pt, w in zip(sp.points, (a, c)):
                        pt.co = (sx * w[0], WALL_Y - 0.002, w[1], 1)
    ganch = bpy.data.objects.new("ganch", cu)
    cu.materials.append(plaster)
    co.objects.link(ganch)

    # Ledge: clay tiles on top, plaster below, then the floor of the room.
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=bm.verts, vec=(6.0, 3.26, 0.05))
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, -0.67, -0.025))
    add("ledge", bm, clay, co)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=bm.verts, vec=(6.0, 3.1, 0.9))
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, -0.56, -0.5))
    add("ledge_front", bm, plaster, co)

    jug = lathe([(0.045, 0), (0.052, 0.012), (0.085, 0.07), (0.092, 0.115), (0.07, 0.17), (0.035, 0.205), (0.030, 0.25), (0.044, 0.285), (0.037, 0.285), (0.024, 0.25)])
    ob = add("jug", jug, glaze, co, True)
    ob.location = (1.98, 0.0, 0.62)
    for i, (r, m) in enumerate(((0.115, cream), (0.108, glaze), (0.100, clayware))):
        bowl = lathe([(r * 0.42, 0), (r * 0.45, 0.012), (r * 0.8, 0.03), (r, 0.075), (r * 0.96, 0.075), (r * 0.74, 0.034), (0.002, 0.018)])
        ob = add("bowl", bowl, m, co, True)
        ob.location = (-1.98, 0.0, 0.62 + i * 0.036)

    # Evening sun, low from the front left, through a lattice that only the sun can see.
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    d = Vector((0.62, 0.72, -0.40)).normalized()
    sun.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    sun.data.energy, sun.data.angle, sun.data.color = 5.2, math.radians(0.45), (1.0, 0.66, 0.36)
    co.objects.link(sun)
    target = Vector((1.72, WALL_Y, 1.02))
    centre = target - d * 3.0
    s = 2.1
    hole = [(-0.60, -0.52), (0.60, -0.52), (0.60, 0.52), (-0.60, 0.52)]
    big = [(-9, -9), (9, -9), (9, 9), (-9, 9)]
    bm = bmesh.new()
    o = [bm.verts.new((x, 0, z)) for x, z in big]
    h = [bm.verts.new((x, 0, z)) for x, z in hole]
    for i in range(4):
        bm.faces.new((o[i - 1], o[i], h[i], h[i - 1]))
    grid = bpy.data.curves.new("lattice", "CURVE")
    grid.dimensions, grid.bevel_depth = "3D", 0.017
    for p, q, _k in b["girih_lines"]():
        for a, c in b["clip_segment"]((p[0] * s, p[1] * s), (q[0] * s, q[1] * s), hole):
            sp = grid.splines.new("POLY")
            sp.points.add(1)
            for pt, w in zip(sp.points, (a, c)):
                pt.co = (w[0], 0, w[1], 1)
    lattice = bpy.data.objects.new("lattice", grid)
    co.objects.link(lattice)
    for ob in (add("screen", bm, plaster, co), lattice):
        ob.location = centre
        ob.visible_diffuse = ob.visible_glossy = ob.visible_camera = False
        ob["helper"] = 1

    # A lamp outside the frame keeps the far end of the niche from going grey.
    fill = bpy.data.objects.new("fill", bpy.data.lights.new("fill", "AREA"))
    fill.data.energy, fill.data.size, fill.data.color = 60, 2.6, (1.0, 0.80, 0.60)
    fill.location = (-2.4, -3.2, 2.6)
    fill.rotation_euler = (Vector((0.1, 0, 0.6)) - fill.location).to_track_quat("-Z", "Y").to_euler()
    fill.visible_camera = False
    co.objects.link(fill)
    w = bpy.data.worlds.get("n_world") or bpy.data.worlds.new("n_world")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.86, 0.76, 0.66, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.66
    sc.world = w
    sc.view_settings.view_transform = "Standard"
    return {"objects": len(co.objects)}


def join():
    """One mesh with one unwrapped UV layer, only what a visitor can see."""
    sc = bpy.data.scenes[SCENE]
    old = bpy.data.objects.get(OBJECT)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
    bpy.context.window.scene = sc
    dg = bpy.context.evaluated_depsgraph_get()
    bm, mats = bmesh.new(), []
    for ob in sc.collection.objects:
        if ob.type not in ("MESH", "CURVE") or ob.hide_render or ob.get("helper"):
            continue
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
        me.transform(ob.matrix_world)
        m = ob.data.materials[0]
        if m not in mats:
            mats.append(m)
        for p in me.polygons:
            p.material_index = mats.index(m)
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    # Backs of the blocks and faces turned away from the room never show.
    hidden = []
    for f in bm.faces:
        c = f.calc_center_median()
        if c.y > BACK or f.normal.y > 0.6 and c.y > -0.12 and abs(c.x) < SIDE and c.z < 0 or abs(c.x) > SIDE - 0.01 or c.z > TOP - 0.01 or c.z < BOTTOM + 0.01 or (abs(f.normal.z) > 0.9 and c.z < -0.04):
            hidden.append(f)
    bmesh.ops.delete(bm, geom=hidden, context="FACES")
    me = bpy.data.meshes.new(OBJECT)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(OBJECT, me)
    sc.collection.objects.link(ob)
    for o in bpy.context.view_layer.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.1, island_margin=0.0015, area_weight=0.0, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    me.calc_loop_triangles()
    return {"tris": len(me.loop_triangles)}


def bake(samples=32):
    sc = bpy.data.scenes[SCENE]
    bpy.context.window.scene = sc
    ob = bpy.data.objects[OBJECT]
    for o in sc.collection.objects:
        if o.type in ("MESH", "CURVE") and not o.get("helper"):
            o.hide_render = o != ob
    sc.render.engine = "CYCLES"
    sc.cycles.device, sc.cycles.samples = "CPU", samples
    sc.cycles.max_bounces, sc.cycles.diffuse_bounces = 5, 4
    img = bpy.data.images.get(NAME + "_bake")
    if img:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(NAME + "_bake", SIZE, SIZE, float_buffer=True)
    for slot in ob.material_slots:
        t = slot.material.node_tree
        n = t.nodes.get("bake") or t.nodes.new("ShaderNodeTexImage")
        n.name, n.image = "bake", img
        t.nodes.active = n
    for o in bpy.context.view_layer.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type="COMBINED", pass_filter={"DIRECT", "INDIRECT", "DIFFUSE", "EMIT"}, margin=8, use_clear=True)
    os.makedirs(BASE + "blender/baked", exist_ok=True)
    img.filepath_raw, img.file_format = BASE + f"blender/baked/{NAME}.exr", "OPEN_EXR"
    img.save()
    return {"ok": True}


def denoise():
    """Cleans the baked noise with the denoiser of the compositor and saves an 8 bit picture."""
    path = BASE + "blender/baked/" + NAME
    sc = bpy.data.scenes.new("Denoise")
    img = bpy.data.images.load(path + ".exr", check_existing=False)
    sc.render.resolution_x, sc.render.resolution_y = img.size
    ng = bpy.data.node_groups.new("dn", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    i, d, o = [ng.nodes.new(n) for n in ("CompositorNodeImage", "CompositorNodeDenoise", "NodeGroupOutput")]
    i.image = img
    ng.links.new(i.outputs[0], d.inputs[0])
    ng.links.new(d.outputs[0], o.inputs[0])
    sc.compositing_node_group = ng
    cam = bpy.data.objects.new("dcam", bpy.data.cameras.new("dcam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine, sc.cycles.samples = "CYCLES", 1
    sc.view_settings.view_transform = "Standard"
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = path + ".png"
    bpy.ops.render.render(write_still=True, scene="Denoise")
    bpy.data.scenes.remove(sc)
    bpy.data.objects.remove(cam)
    bpy.data.images.remove(img)
    bpy.data.node_groups.remove(ng)


def preview(path, samples=24, size=(1000, 625)):
    sc = bpy.data.scenes[SCENE]
    bpy.context.window.scene = sc
    cam = bpy.data.objects.get("n_cam")
    if not cam:
        cam = bpy.data.objects.new("n_cam", bpy.data.cameras.new("n_cam"))
        sc.collection.objects.link(cam)
    cam.data.sensor_width, cam.data.angle = 36, 2 * math.atan(math.tan(math.radians(13)) * 1.6)
    cam.location = (0, -5.8, 2.05)
    cam.rotation_euler = (Vector((0, 0, 0.86)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    sc.render.engine = "CYCLES"
    sc.cycles.device, sc.cycles.samples, sc.cycles.use_denoising = "CPU", samples, True
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=SCENE)


def export():
    ob = bpy.data.objects[OBJECT]
    bpy.context.window.scene = bpy.data.scenes[SCENE]
    for o in bpy.context.view_layer.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    path = BASE + f"public/models/{MODEL}.glb"
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, use_active_scene=True, export_format="GLB", export_materials="NONE", export_normals=False,
                              export_draco_mesh_compression_enable=True, export_draco_position_quantization=14, export_draco_texcoord_quantization=14)
    return {"kb": os.path.getsize(path) // 1024}
