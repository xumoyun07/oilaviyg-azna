"""Turns the chest into what the browser loads: one GLB with geometry and baked maps next to it.

Wood and linen keep their repeating texture (UV 0, metres divided by the tile size) and get a mask map
(UV 1): R dirt, knocks and cracks, G worn edges, B large tone change. Panels and brass get their final colour.
Call the steps one by one, each stays under the time limit of the Blender MCP socket:
prepare() -> bake("wood") -> bake("panels") -> bake("lock") -> bake("brass") -> export().
"""
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

BASE = "Z:/oilaviy g'azna/site/"
BAKED = BASE + "blender/baked/"
MODELS = BASE + "public/models/"
TILE = {"walnut": 0.62, "linen": 0.62}
SIZE = {"wood": 2048, "panels": 2048, "lock": 1024, "brass": 2048}
COLL = "SandiqExport"


def group_of(ob):
    lid = ob.parent.name == "lid"
    if ob.name.startswith("lock_"):
        return "lock", ob.name
    if ob.name.startswith(("panel_", "frame_")):
        return "panels", "panels"
    if ob.name.startswith("brass_"):
        return "brass", "brass_lid" if lid else "brass_body"
    if ob.name.startswith("lining_"):
        return "wood", ob.name
    return "wood", "lid_wood" if lid else "body_wood"


def prepare():
    """Joins the evaluated parts into one mesh per map. The part name is kept in a face attribute."""
    old = bpy.data.collections.get(COLL)
    if old:
        for ob in list(old.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.collections.remove(old)
    coll = bpy.data.collections.new(COLL)
    bpy.context.scene.collection.children.link(coll)
    dg = bpy.context.evaluated_depsgraph_get()
    joined, parts = {}, {}
    for ob in bpy.data.collections["Sandiq"].objects:
        if ob.type != "MESH":
            continue
        atlas, part = group_of(ob)
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.transform(ob.matrix_world)
        if ob.name.startswith("lining_"):
            me.flip_normals()  # the cloth is seen from inside the chest
        ids = parts.setdefault(atlas, [])
        if part not in ids:
            ids.append(part)
        attr = me.attributes.new("part", "INT", "FACE")
        attr.data.foreach_set("value", [ids.index(part)] * len(me.polygons))
        if not me.uv_layers:
            me.uv_layers.new(name="UVMap")
        me.uv_layers[0].name = "UVMap"
        copy = bpy.data.objects.new("x_" + ob.name, me)
        coll.objects.link(copy)
        joined.setdefault(atlas, []).append(copy)
    report = {}
    for atlas, obs in joined.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in obs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = obs[0]
        if len(obs) > 1:
            bpy.ops.object.join()
        ob = bpy.context.view_layer.objects.active
        ob.name = "bake_" + atlas
        ob["parts"] = parts[atlas]
        unwrap(ob, atlas)
        ob.data.calc_loop_triangles()
        report[atlas] = {"tris": len(ob.data.loop_triangles), "parts": parts[atlas], "mats": [m.name for m in ob.data.materials]}
    return report


def unwrap(ob, atlas):
    me = ob.data
    uv = me.uv_layers.new(name="Atlas")
    me.uv_layers.active = uv
    if atlas in ("panels", "lock"):
        # Straight from the front: these parts are only ever read face on.
        for poly in me.polygons:
            for li in poly.loop_indices:
                x, _y, z = me.vertices[me.loops[li].vertex_index].co
                if atlas == "lock" and ob.data.materials[poly.material_index].name == "void":
                    uv.data[li].uv = (0.03 + x * 0.2, 0.03 + (z - 0.72) * 0.2)  # its own black corner
                elif atlas == "lock":
                    uv.data[li].uv = (0.5 + x / 0.30, 0.5 + (z - 0.739) / 0.30)
                else:
                    right = poly.center.x > 0
                    u, v = (x - (0.3565 if right else -0.3565)) / 1.04 + 0.5, (z - 0.4385) / 1.04
                    uv.data[li].uv = (u, v + (0.75 if right else 0.25))
        return
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.05, island_margin=0.0015, area_weight=0.0, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake(atlas, trees, samples=6):
    """trees is TREES of sandiq_materials after apply(). Materials are rewired to emission and stay so."""
    ob = bpy.data.objects["bake_" + atlas]
    for o in bpy.data.objects:
        if o.type in ("MESH", "CURVE"):
            o.hide_render = not o.name.startswith("bake_")
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device, sc.cycles.samples = "CPU", samples
    sc.render.bake.margin = 6
    os.makedirs(BAKED, exist_ok=True)
    files = []
    for kind in (["mask"] if atlas == "wood" else ["color", "rough"] if atlas in ("brass", "lock") else ["color"]):
        size = SIZE[atlas] if kind != "rough" else 1024
        img = bpy.data.images.new(f"bake_{atlas}_{kind}", size, size, alpha=False)
        img.colorspace_settings.name = "sRGB" if kind == "color" else "Non-Color"
        for slot in ob.material_slots:
            t = trees[slot.material.name]
            em = t.add("ShaderNodeEmission")
            if kind == "mask":
                c = t.add("ShaderNodeCombineColor")
                for i, sock in enumerate((t.dark, t.wear, t.vary)):
                    t.link(sock, c.inputs[i])
                t.link(c.outputs[0], em.inputs[0])
            else:
                v = t.color if kind == "color" else t.rough
                if isinstance(v, bpy.types.NodeSocket):
                    t.link(v, em.inputs[0])
                else:
                    em.inputs[0].default_value = (*v, 1) if isinstance(v, tuple) else (v, v, v, 1)
            t.link(em.outputs[0], t.out.inputs[0])
            node = t.add("ShaderNodeTexImage")
            node.image = img
            t.t.nodes.active = node
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        ob.data.uv_layers.active = ob.data.uv_layers["Atlas"]
        bpy.ops.object.bake(type="EMIT", margin=6, use_clear=True)
        img.filepath_raw, img.file_format = BAKED + f"{atlas}_{kind}.png", "PNG"
        img.save()
        px = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        files.append({"file": f"{atlas}_{kind}.png", "mean": [round(float(c), 3) for c in px.reshape(-1, 4)[:, :3].mean(axis=0)]})
        bpy.data.images.remove(img)
    return files


def export(hinge):
    """Splits the joined meshes back into named parts, gives each one plain material and writes the GLB."""
    coll = bpy.data.collections[COLL]
    for ob in [o for o in coll.objects if not o.name.startswith("bake_")]:
        bpy.data.objects.remove(ob, do_unlink=True)
    root = bpy.data.objects.new("chest", None)
    lid = bpy.data.objects.new("chest_lid", None)
    coll.objects.link(root)
    coll.objects.link(lid)
    lid.parent, lid.location = root, hinge
    made, tris = [root, lid], 0
    for src in [o for o in coll.objects if o.name.startswith("bake_")]:
        atlas = src.name[5:]
        for i, part in enumerate(src["parts"]):
            on_lid = part in ("lid_wood", "lock_upper", "brass_lid", "lining_lid")
            bm = bmesh.new()
            bm.from_mesh(src.data)
            layer = bm.faces.layers.int["part"]
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[layer] != i], context="FACES")
            uv0 = bm.loops.layers.uv["UVMap"]
            tile = TILE["linen" if part.startswith("lining") else "walnut"]
            for f in bm.faces:
                f.material_index = 0
                for l in f.loops:
                    l[uv0].uv = l[uv0].uv / tile
            bmesh.ops.triangulate(bm, faces=bm.faces)
            bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
            bmesh.ops.triangulate(bm, faces=bm.faces)
            if on_lid:
                bm.transform(Matrix.Translation(-hinge))
            me = bpy.data.meshes.new("web_" + part)
            bm.to_mesh(me)
            tris += len(bm.faces)
            bm.free()
            repaired = me.validate()
            if repaired:
                print("repaired", part)
            me.attributes.remove(me.attributes["part"])
            if atlas != "wood":
                # Only one UV set is needed when the colour is baked.
                me.uv_layers.remove(me.uv_layers["UVMap"])
            me.materials.clear()
            name = "web_" + ("linen" if part.startswith("lining") else "walnut" if atlas == "wood" else atlas)
            me.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
            ob = bpy.data.objects.new("web_" + part, me)
            coll.objects.link(ob)
            ob.parent = lid if on_lid else root
            made.append(ob)
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    for ob in made:
        ob.select_set(True)
    os.makedirs(MODELS, exist_ok=True)
    path = MODELS + "sandiq.glb"
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, use_active_scene=True, export_yup=True, export_apply=False,
        export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
        export_animations=False, export_cameras=False, export_lights=False,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14, export_draco_normal_quantization=10, export_draco_texcoord_quantization=13)
    return {"triangles": tris, "kb": round(os.path.getsize(path) / 1024), "parts": [o.name for o in made]}
