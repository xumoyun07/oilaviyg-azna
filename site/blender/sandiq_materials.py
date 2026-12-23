"""Cycles materials for the chest. A texture from site/textures-src is used when the file exists,
otherwise the same surface is drawn by Blender nodes. Which of the two was used is returned by apply().

The look has three layers: texture, dirt where surfaces meet (ambient occlusion), wear on edges (bevel normal).
"""
import os

import bpy

SRC = "Z:/oilaviy g'azna/site/textures-src/"
SOURCES = {}
TREES = {}  # name -> Tree; sandiq_export bakes from .color, .rough, .dark, .wear, .vary


class Tree:
    def __init__(self, name):
        self.m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        self.t = self.m.node_tree
        self.t.nodes.clear()
        self.out = self.add("ShaderNodeOutputMaterial")
        self.b = self.add("ShaderNodeBsdfPrincipled")
        self.link(self.b.outputs[0], self.out.inputs[0])
        self.color = self.rough = self.dark = self.wear = self.vary = None
        TREES[name] = self

    def add(self, kind, **props):
        n = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, a, b):
        self.t.links.new(a, b)

    def ramp(self, src, *stops):
        n = self.add("ShaderNodeValToRGB")
        el = n.color_ramp.elements
        while len(el) < len(stops):
            el.new(0.5)
        for e, (pos, val) in zip(el, stops):
            e.position = pos
            e.color = (*val, 1) if isinstance(val, tuple) else (val, val, val, 1)
        self.link(src, n.inputs[0])
        return n.outputs[0]

    def mix(self, fac, a, b, mode="MIX"):
        n = self.add("ShaderNodeMix", data_type="RGBA", blend_type=mode)
        for sock, v in ((n.inputs[0], fac), (n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.link(v, sock)
            else:
                sock.default_value = (*v, 1) if isinstance(v, tuple) else v
        return n.outputs[2]

    def noise(self, vec, scale, detail=5.0, rough=0.55):
        n = self.add("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value, n.inputs["Detail"].default_value, n.inputs["Roughness"].default_value = scale, detail, rough
        self.link(vec, n.inputs["Vector"])
        return n.outputs[0]

    def mapped(self, out, scale):
        c = self.add("ShaderNodeTexCoord")
        n = self.add("ShaderNodeMapping")
        n.inputs["Scale"].default_value = scale
        self.link(c.outputs[out], n.inputs[0])
        return n.outputs[0]

    def uv(self, su, sv):
        """UVs are metres, u runs along the grain."""
        return self.mapped("UV", (su, sv, 1))

    def texture(self, name, size):
        if os.path.exists(os.path.join(SRC, name + ".png")):
            SOURCES[name] = "image"
            return self.image(name, size)
        SOURCES[name] = "nodes"
        return getattr(self, "draw_" + name)()

    def draw_walnut(self):
        figure = self.noise(self.uv(1.1, 15), 1.0, 6, 0.6)
        col = self.ramp(figure, (0.30, (0.040, 0.014, 0.006)), (0.46, (0.112, 0.040, 0.016)), (0.60, (0.190, 0.073, 0.029)), (0.74, (0.070, 0.025, 0.010)))
        fibre = self.noise(self.uv(5, 190), 1.0, 5, 0.65)
        col = self.mix(0.60, col, self.ramp(fibre, (0.34, 0.45), (0.62, 1.12)), "MULTIPLY")
        pores = self.noise(self.uv(22, 620), 1.0, 2, 0.5)
        col = self.mix(0.75, col, self.ramp(pores, (0.33, 0.20), (0.42, 1.0)), "MULTIPLY")
        cracks = self.noise(self.uv(1.7, 58), 1.0, 3, 0.5)
        return self.mix(self.ramp(cracks, (0.245, 1.0), (0.275, 0.0)), col, (0.016, 0.008, 0.004))

    def draw_turquoise(self):
        cloud = self.noise(self.uv(5, 7), 1.0, 7, 0.62)
        col = self.ramp(cloud, (0.30, (0.105, 0.190, 0.160)), (0.50, (0.092, 0.262, 0.242)), (0.72, (0.120, 0.315, 0.295)))
        brush = self.noise(self.uv(7, 230), 1.0, 5, 0.6)
        col = self.mix(0.45, col, self.ramp(brush, (0.34, 0.55), (0.60, 1.08)), "MULTIPLY")
        cracks = self.noise(self.uv(6, 120), 1.0, 3, 0.5)
        return self.mix(self.ramp(cracks, (0.27, 0.85), (0.31, 0.0)), col, (0.050, 0.060, 0.045))

    def draw_linen(self):
        warp = self.add("ShaderNodeTexWave", bands_direction="X")
        weft = self.add("ShaderNodeTexWave", bands_direction="Y")
        for w in (warp, weft):
            w.inputs["Scale"].default_value = 130
            w.inputs["Distortion"].default_value = 1.4
            w.inputs["Detail Scale"].default_value = 0.4
            self.link(self.uv(1, 1), w.inputs["Vector"])
        weave = self.math("MULTIPLY", self.math("ADD", warp.outputs["Fac"], weft.outputs["Fac"]), 0.5)
        col = self.ramp(weave, (0.15, (0.26, 0.195, 0.125)), (0.75, (0.52, 0.42, 0.30)))
        slub = self.noise(self.uv(9, 160), 1.0, 3, 0.5)
        return self.mix(0.35, col, self.ramp(slub, (0.35, 0.65), (0.65, 1.1)), "MULTIPLY")

    def image(self, name, size, non_color=False):
        n = self.add("ShaderNodeTexImage")
        img = bpy.data.images.load(os.path.join(SRC, name + ".png"), check_existing=True)
        n.image = img
        self.link(self.mapped("UV", (1 / size, 1 / size, 1)), n.inputs[0])
        return n.outputs[0]

    def occlusion(self, dist, lo, hi):
        """1 in corners and grooves, 0 on open surfaces."""
        n = self.add("ShaderNodeAmbientOcclusion", samples=8)
        n.inputs["Distance"].default_value = dist
        return self.ramp(n.outputs[1], (lo, 1.0), (hi, 0.0))

    def edges(self, radius, lo, hi):
        """1 on sharp edges, 0 elsewhere."""
        bev = self.add("ShaderNodeBevel", samples=6)
        bev.inputs[0].default_value = radius
        geo = self.add("ShaderNodeNewGeometry")
        dot = self.add("ShaderNodeVectorMath", operation="DOT_PRODUCT")
        self.link(bev.outputs[0], dot.inputs[0])
        self.link(geo.outputs["True Normal"], dot.inputs[1])
        return self.ramp(dot.outputs["Value"], (lo, 1.0), (hi, 0.0))

    def bump(self, height, strength, dist):
        n = self.add("ShaderNodeBump")
        n.inputs["Strength"].default_value, n.inputs["Distance"].default_value = strength, dist
        self.link(height, n.inputs["Height"])
        self.link(n.outputs[0], self.b.inputs["Normal"])

    def math(self, op, a, b):
        n = self.add("ShaderNodeMath", operation=op)
        for sock, v in zip(n.inputs, (a, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.link(v, sock)
            else:
                sock.default_value = v
        return n.outputs[0]


# Splits that run in from the lid ends: (end, y of the split, length, width at the end), metres.
CRACKS = [(-1, -0.115, 0.23, 0.0080), (-1, 0.060, 0.17, 0.0050), (-1, 0.215, 0.10, 0.0040),
          (1, -0.050, 0.19, 0.0064), (1, 0.125, 0.25, 0.0080), (1, -0.230, 0.09, 0.0040)]


def lid_cracks(t):
    xyz = t.add("ShaderNodeSeparateXYZ")
    t.link(t.mapped("Object", (1, 1, 1)), xyz.inputs[0])
    x, y, z = xyz.outputs
    wobble = t.math("MULTIPLY", t.math("SUBTRACT", t.noise(t.mapped("Object", (13, 0, 24)), 1.0, 5), 0.5), 0.030)
    # On the end face the split narrows on its way down.
    down = t.ramp(z, (0.945, 0.0), (0.995, 1.0))
    total = 0.0
    for end, y0, length, width in CRACKS:
        depth = t.math("SUBTRACT", 0.7725, t.math("MULTIPLY", x, end))
        half = t.math("MULTIPLY", t.math("SUBTRACT", 1.0, t.math("DIVIDE", depth, length)), width / 2)
        half = t.math("MULTIPLY", half, down)
        off = t.math("ABSOLUTE", t.math("SUBTRACT", t.math("ADD", y, wobble), y0), 0.0)
        total = t.math("MAXIMUM", total, t.math("LESS_THAN", off, half))
    return t.math("MULTIPLY", total, t.math("GREATER_THAN", z, 0.935))


def strokes(t, angle, cell, size, share):
    """Sparse short marks. angle is measured from the grain, cell is (length, width) of one grid cell in metres."""
    turn = t.add("ShaderNodeMapping")
    turn.inputs["Rotation"].default_value = (0, 0, angle)
    t.link(t.mapped("UV", (1, 1, 1)), turn.inputs[0])
    fit = t.add("ShaderNodeMapping")
    fit.inputs["Scale"].default_value = (1 / cell[0], 1 / cell[1], 1)
    t.link(turn.outputs[0], fit.inputs[0])
    v = t.add("ShaderNodeTexVoronoi", voronoi_dimensions="2D")
    v.inputs["Scale"].default_value = 1.0
    t.link(fit.outputs[0], v.inputs["Vector"])
    pick = t.add("ShaderNodeSeparateColor")
    t.link(v.outputs["Color"], pick.inputs[0])
    chosen = t.math("GREATER_THAN", pick.outputs[0], 1 - share)
    reach = t.math("MULTIPLY", pick.outputs[1], size)
    inside = t.math("SUBTRACT", 1.0, t.math("DIVIDE", v.outputs["Distance"], t.math("ADD", reach, 0.03)))
    return t.math("MULTIPLY", chosen, t.ramp(inside, (0.0, 0.0), (0.45, 1.0)))


def panel_rim(t, start):
    """0 inside a turquoise panel, 1 at its frame. Numbers are the panel centre and half size from sandiq_build."""
    xyz = t.add("ShaderNodeSeparateXYZ")
    t.link(t.mapped("Object", (1, 1, 1)), xyz.inputs[0])
    u = t.math("SUBTRACT", 0.2795, t.math("ABSOLUTE", t.math("SUBTRACT", t.math("ABSOLUTE", xyz.outputs[0], 0.0), 0.3565), 0.0))
    v = t.math("SUBTRACT", 0.2315, t.math("ABSOLUTE", t.math("SUBTRACT", xyz.outputs[2], 0.4385), 0.0))
    return t.ramp(t.math("MINIMUM", u, v), (0.0, 1.0), (start * 0.35, 0.55), (start, 0.0))


def occ_of(t):
    grit = t.noise(t.mapped("Object", (1, 1, 1)), 60)
    return t.math("MULTIPLY", t.occlusion(0.03, 0.35, 0.95), t.ramp(grit, (0.25, 0.55), (0.6, 1.0)))


def painted(name, image, size, tint, gain, dirt, wear_color, rough, bump, edge_width=0.008, edge_grit=(0.42, 0.62)):
    t = Tree(name)
    tex = t.texture(image, size)
    col = t.mix(gain, tex, tint, "MULTIPLY")
    big = t.noise(t.mapped("Object", (1, 1, 1)), 3.5)
    shade = t.ramp(big, (0.3, 0.55), (0.7, 1.0))
    col = t.mix(0.35, col, shade, "MULTIPLY")
    t.vary = t.math("SUBTRACT", 1.0, t.math("MULTIPLY", 0.35, t.math("SUBTRACT", 1.0, shade)))
    t.dark = t.math("MULTIPLY", occ_of(t), 0.80)
    grit = t.noise(t.mapped("Object", (1, 1, 1)), 60)
    col = t.mix(t.dark, col, dirt)
    cut = 0.0
    if name == "turquoise":
        stain = t.noise(t.mapped("Object", (1, 1, 1)), 22, 6, 0.65)
        rim = t.math("MULTIPLY", panel_rim(t, 0.100), t.ramp(stain, (0.34, 0.30), (0.62, 1.0)))
        col = t.mix(t.math("MULTIPLY", rim, 0.92), col, (0.066, 0.060, 0.036))
        chips = t.ramp(t.noise(t.uv(16, 44), 1.0, 5, 0.6), (0.655, 0.0), (0.68, 1.0))
        col = t.mix(t.math("MULTIPLY", chips, 0.8), col, (0.24, 0.20, 0.14))
    edge = t.math("MULTIPLY", t.edges(edge_width, 0.88, 0.99), t.ramp(grit, (edge_grit[0], 0.0), (edge_grit[1], 0.9)))
    col = t.mix(edge, col, wear_color)
    t.wear = edge
    if name == "walnut":
        knocks = t.math("MAXIMUM", strokes(t, 1.22, (0.210, 0.017), 0.16, 0.050), strokes(t, 1.80, (0.120, 0.014), 0.15, 0.030))
        cracks = lid_cracks(t)
        joints = t.math("MULTIPLY", t.occlusion(0.055, 0.45, 0.98), 0.55)
        col = t.mix(joints, col, (0.020, 0.010, 0.006))
        col = t.mix(t.math("MULTIPLY", knocks, 0.82), col, (0.014, 0.007, 0.004))
        col = t.mix(cracks, col, (0.004, 0.002, 0.001))
        light = t.math("SUBTRACT", 1.0, t.dark)
        for part in (joints, t.math("MULTIPLY", knocks, 0.82), cracks):
            light = t.math("MULTIPLY", light, t.math("SUBTRACT", 1.0, part))
        t.dark = t.math("SUBTRACT", 1.0, light)
        cut = t.math("ADD", t.math("MULTIPLY", knocks, 0.9), t.math("MULTIPLY", cracks, 2.0))
    t.link(col, t.b.inputs["Base Color"])
    lum = t.add("ShaderNodeRGBToBW")
    t.link(tex, lum.inputs[0])
    t.link(t.ramp(lum.outputs[0], (0.02, rough + 0.16), (0.30, rough)), t.b.inputs["Roughness"])
    # Hand-planed unevenness and a few dents on top of the grain.
    dents = t.ramp(t.noise(t.mapped("Object", (1, 1, 1)), 17, 3, 0.45), (0.24, 0.0), (0.34, 1.0))
    height = t.math("ADD", t.math("MULTIPLY", lum.outputs[0], 1.0), t.math("MULTIPLY", dents, 0.55))
    t.bump(t.math("SUBTRACT", t.math("ADD", height, t.math("MULTIPLY", big, 1.6)), cut), bump, 0.0022)
    return t


def brass(name="brass", tone=1.0):
    t = Tree(name)
    fine = t.noise(t.mapped("Object", (6, 60, 260)), 6, 4)
    cloud = t.noise(t.mapped("Object", (1, 1, 1)), 14, 6)
    col = t.mix(t.math("ADD", t.math("MULTIPLY", t.ramp(cloud, (0.30, 0.0), (0.72, 1.0)), 0.35), t.math("MULTIPLY", t.ramp(t.noise(t.mapped("Object", (5, 5, 90)), 5.0, 4), (0.32, 0.0), (0.68, 1.0)), 0.65)), tuple(c * tone for c in (0.180, 0.116, 0.056)), tuple(c * tone for c in (0.335, 0.228, 0.122)))
    grime = t.occlusion(0.045, 0.50, 1.0)
    col = t.mix(t.math("MULTIPLY", grime, 0.45), col, (0.085, 0.053, 0.025))
    occ = t.occlusion(0.014, 0.45, 0.97)
    col = t.mix(t.math("MULTIPLY", occ, 0.86), col, (0.050, 0.030, 0.013))
    edge = t.edges(0.0028, 0.80, 0.98)
    col = t.mix(t.math("MULTIPLY", edge, 0.65), col, (0.60, 0.45, 0.25))
    t.link(col, t.b.inputs["Base Color"])
    t.b.inputs["Metallic"].default_value = 1.0
    r = t.math("ADD", t.ramp(cloud, (0.30, 0.44), (0.72, 0.29)), t.math("MULTIPLY", occ, 0.25))
    t.link(t.math("ADD", r, t.ramp(fine, (0.3, 0.0), (0.7, 0.10))), t.b.inputs["Roughness"])
    t.bump(fine, 0.22, 0.0005)


def flat(name, color, rough):
    t = Tree(name)
    t.b.inputs["Base Color"].default_value = (*color, 1)
    t.b.inputs["Roughness"].default_value = rough


def remember():
    """Keeps, for every material, the socket or value behind Base Color and Roughness."""
    for t in TREES.values():
        for attr, name in (("color", "Base Color"), ("rough", "Roughness")):
            sock = t.b.inputs[name]
            v = sock.default_value
            setattr(t, attr, sock.links[0].from_socket if sock.links else (tuple(v)[:3] if name == "Base Color" else v))


def apply(clay_from="turquoise"):
    painted("walnut", "walnut", 0.62, (0.84, 0.86, 0.66), 1.0, (0.022, 0.011, 0.006), (0.33, 0.165, 0.075), 0.40, 0.60)
    painted("turquoise", "turquoise", 0.60, (0.80, 0.82, 0.84), 1.0, (0.040, 0.034, 0.022), (0.36, 0.29, 0.21), 0.56, 0.45, 0.0024, (0.36, 0.56))
    painted("linen", "linen", 0.62, (1.55, 1.52, 1.62), 1.0, (0.075, 0.050, 0.030), (0.52, 0.42, 0.30), 0.92, 0.9)
    # Clay is the same worn paint with another pigment, so both paints age alike.
    t = Tree("clay")
    lum = t.add("ShaderNodeRGBToBW")
    t.link(t.texture(clay_from, 0.60), lum.inputs[0])
    col = t.ramp(lum.outputs[0], (0.02, (0.11, 0.030, 0.013)), (0.22, (0.180, 0.044, 0.022)), (0.45, (0.260, 0.073, 0.037)))
    col = t.mix(t.math("MULTIPLY", t.occlusion(0.03, 0.30, 0.95), 0.78), col, (0.030, 0.014, 0.008))
    t.link(col, t.b.inputs["Base Color"])
    t.b.inputs["Roughness"].default_value = 0.6
    t.bump(lum.outputs[0], 0.3, 0.0012)
    brass()
    brass("brass_dark", 0.52)
    # Bare wood inside the carving: pale on the walls, brown at the bottom.
    t = Tree("groove")
    t.link(t.mix(t.occlusion(0.007, 0.25, 0.80), (0.165, 0.112, 0.078), (0.035, 0.022, 0.015)), t.b.inputs["Base Color"])
    t.b.inputs["Roughness"].default_value = 0.9
    flat("engraving", (0.055, 0.035, 0.018), 0.7)
    flat("void", (0.004, 0.003, 0.002), 1.0)
    remember()
    return dict(SOURCES)
