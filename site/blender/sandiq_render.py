"""Studio and the seven camera views that match docs/brand/sandiq/01..07."""
import math

import bpy
from mathutils import Vector

VIEWS = {
    # name: (azimuth from the front in degrees, elevation, distance, target, focal mm, lid angle)
    "three_quarter": (29, 17, 5.2, (0.02, 0.0, 0.46), 86, 0),
    "front": (0, 9, 5.6, (0.0, 0.0, 0.50), 96, 0),
    "lock": (0, 11, 2.3, (0.0, -0.435, 0.735), 118, 0),
    "open": (29, 17, 5.2, (0.02, 0.0, 0.62), 80, 58),
    "top": (0, 88, 5.6, (0.0, 0.0, 0.9), 88, 0),
    "back": (180, 9, 5.6, (0.0, 0.0, 0.50), 96, 0),
    "lid_end": (62, 34, 2.6, (0.60, -0.05, 0.93), 100, 0),
    "side": (90, 9, 5.6, (0.0, 0.0, 0.50), 96, 0),
}

REV = 3  # raise after changing lights or the backdrop, the studio is then rebuilt


def studio():
    sc = bpy.context.scene
    coll = bpy.data.collections.get("Studio")
    if coll and coll.get("rev") != REV:
        for ob in list(coll.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.collections.remove(coll)
        coll = None
    if not coll:
        coll = bpy.data.collections.new("Studio")
        coll["rev"] = REV
        sc.collection.children.link(coll)
        # Cyclorama: floor that curves into a wall.
        pts = [(-6.0, 0.0), (2.5, 0.0)] + [(2.5 + 1.6 * math.sin(math.radians(a)), 1.6 - 1.6 * math.cos(math.radians(a))) for a in range(10, 91, 10)] + [(4.1, 7.0)]
        me = bpy.data.meshes.new("cyclorama")
        me.from_pydata([(x, y, z) for x in (-9, 9) for y, z in pts], [], [(i, i + 1, i + 1 + len(pts), i + len(pts)) for i in range(len(pts) - 1)])
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        ob = bpy.data.objects.new("cyclorama", me)
        m = bpy.data.materials.get("plaster_studio") or bpy.data.materials.new("plaster_studio")
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (0.70, 0.68, 0.64, 1)
        b.inputs["Roughness"].default_value = 0.95
        me.materials.append(m)
        coll.objects.link(ob)

        def light(name, loc, target, size, power, color):
            d = bpy.data.lights.new(name, "AREA")
            d.shape, d.size, d.energy, d.color = "DISK", size, power, color
            o = bpy.data.objects.new(name, d)
            o.location = loc
            o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
            coll.objects.link(o)

        light("key", (-3.2, -3.4, 4.2), (0, 0, 0.5), 2.4, 330, (1.0, 0.97, 0.93))
        light("fill", (3.8, -3.6, 2.0), (0, 0, 0.5), 3.0, 70, (1.0, 0.96, 0.92))
        light("top", (0.3, 0.6, 5.0), (0, 0, 0.5), 3.0, 120, (1.0, 0.97, 0.93))
        cam = bpy.data.objects.new("studio_cam", bpy.data.cameras.new("studio_cam"))
        coll.objects.link(cam)
        w = sc.world or bpy.data.worlds.new("World")
        sc.world = w
        bg = w.node_tree.nodes.get("Background")
        bg.inputs[0].default_value = (0.86, 0.85, 0.83, 1)
        bg.inputs[1].default_value = 0.35
    return bpy.data.objects["studio_cam"]


def render(view, path, size=900, engine="BLENDER_EEVEE", samples=48, device="CPU"):
    sc = bpy.context.scene
    cam = studio()
    az, el, dist, target, focal, lid = VIEWS[view]
    a, e = math.radians(az), math.radians(el)
    t = Vector(target)
    cam.location = t + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist
    cam.rotation_euler = (t - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = focal
    sc.camera = cam
    # The wall would hide the chest from behind, so the studio turns with the camera.
    turn = math.radians(round(az / 90) * 90)
    for n in ("cyclorama", "key", "fill", "top"):
        o = bpy.data.objects[n]
        base = o.get("base_loc") or list(o.location)
        rot = o.get("base_rot") or list(o.rotation_euler)
        o["base_loc"], o["base_rot"] = list(base), list(rot)
        v = Vector(base)
        c, s = math.cos(turn), math.sin(turn)
        o.location = (v.x * c - v.y * s, v.x * s + v.y * c, v.z)
        o.rotation_mode = "XYZ"
        o.rotation_euler = (rot[0], rot[1], rot[2] + turn)
    bpy.data.objects["lid"].rotation_euler.x = -math.radians(lid)
    for ob in bpy.data.objects:
        if ob.name in ("Cube", "Light"):
            ob.hide_render = True
    sc.view_settings.view_transform = "Khronos PBR Neutral"
    r = sc.render
    r.engine = engine
    if engine == "CYCLES":
        sc.cycles.samples, sc.cycles.use_denoising = samples, True
        sc.cycles.device = device
    r.resolution_x = r.resolution_y = size
    r.resolution_percentage = 100
    r.image_settings.file_format = "PNG"
    r.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects["lid"].rotation_euler.x = 0
    return path
