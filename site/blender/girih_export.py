"""Carving lines, petals and star of one panel for the browser. Metres from the panel centre, x right, y up."""
import json
import math

OUT = "Z:/oilaviy g'azna/site/src/core/girih.json"


def chains(b):
    """Straps as polylines cut by the panel outline. No piece is written twice."""
    outline = b["panel_outline"](-b["PANEL_CX"], b["PANEL_HX"], b["PANEL_HZ"], 0.181)
    px, seen, out = b["GIRIH_PX"], set(), []
    key = lambda p: (round(p[0], 5) + 0.0, round(p[1], 5) + 0.0)
    for path in b["GIRIH_STRAPS"] + b["GIRIH_SPURS"]:
        for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
            pts = [(sx * x / px, sy * y / px) for x, y in path]
            run = []
            for p, q in zip(pts, pts[1:]):
                pair = frozenset((key(p), key(q)))
                parts = [] if pair in seen else b["clip_segment"](p, q, outline)
                seen.add(pair)
                if not parts and run:
                    out.append(run)
                    run = []
                for a, c in parts:
                    if run and key(run[-1]) == key(a):
                        run.append(c)
                    else:
                        if run:
                            out.append(run)
                        run = [a, c]
            if run:
                out.append(run)
    return out, outline


def go(b):
    lines, outline = chains(b)
    petals, star = [], None
    for pts, fl in b["planar_faces"](b["ccw"](outline), b["girih_lines"]()):
        r = b["inset"](pts, [0.0105 if k else 0.0 for k in fl])
        if not r:
            continue
        cx, cy = sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r)
        d, a = math.hypot(cx, cy), math.degrees(math.atan2(cy, cx))
        if d < 0.02:
            star = r
        elif 0.112 < d < 0.150 and abs(a % 45 - 22.5) < 9.01 or 0.112 < d < 0.150 and min(a % 45, 45 - a % 45) < 9:
            petals.append((a, r))
    petals.sort(key=lambda p: -((p[0] - 91) % 360))
    rnd = lambda ps: [[round(x, 5), round(y, 5)] for x, y in ps]
    data = {"width": 2 * b["PANEL_HX"], "height": 2 * b["PANEL_HZ"], "lines": [rnd(l) for l in lines], "petals": [rnd(p) for _a, p in petals], "star": rnd(star)}
    json.dump(data, open(OUT, "w"), separators=(",", ":"))
    return {"lines": len(lines), "petals": len(petals), "angles": [round(a) for a, _ in petals], "corners": [len(p) for _, p in petals], "star": len(star), "longest": max(len(l) for l in lines)}
