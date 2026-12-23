"""Helper for Blender MCP: exec this file, then call go(views=...). Rebuilds the chest and renders the views."""
import os
import bpy

BASE = "Z:/oilaviy g'azna/site/blender/"


def load(name):
    ns = {"__name__": name}
    with open(BASE + name + ".py", encoding="utf-8") as fh:
        exec(compile(fh.read(), name + ".py", "exec"), ns)
    return ns


def go(views=(), size=900, rebuild=True, **kw):
    os.makedirs(BASE + "renders", exist_ok=True)
    out = load("sandiq_build")["build"]() if rebuild else {}
    out["textures"] = load("sandiq_materials")["apply"]()
    r = load("sandiq_render")
    for v in views:
        r["render"](v, BASE + f"renders/{v}.png", size, **kw)
    return out
