"""Turns the generated originals into walnut/turquoise/linen/plaster.png that repeat without a seam.

Runs inside Blender (it has numpy). The originals are read only.
"""
import os

import bpy
import numpy as np

SRC = "Z:/oilaviy g'azna/site/textures-src/"
ORIGINALS = {
    # name: (file, share of large light and dark areas to remove, blend band in pixels; 0 = already seamless)
    "walnut": ("Gemini_Generated_Image_735f2766a106373e.jpeg", 0.75, 220),
    "turquoise": ("Gemini_Generated_Image_735f2766a106373e (1).jpeg", 0.35, 0),
    "linen": ("Gemini_Generated_Image_735f2766a106373e (2).jpeg", 0.35, 0),
    "plaster": ("Gemini_Generated_Image_735f2766a106373e (3).jpeg", 0.0, 0),
}


def read(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[..., :3].copy()


def write(path, a):
    h, w = a.shape[:2]
    img = bpy.data.images.new("tmp_texture", w, h)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = np.clip(a, 0, 1)
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw, img.file_format = path, "PNG"
    img.save()
    bpy.data.images.remove(img)


def blurred(lum, sigma):
    p = sigma * 2
    big = np.pad(lum, p, mode="reflect")
    fy, fx = np.fft.fftfreq(big.shape[0])[:, None], np.fft.rfftfreq(big.shape[1])[None]
    blur = np.fft.irfft2(np.fft.rfft2(big) * np.exp(-2 * (np.pi * sigma) ** 2 * (fx ** 2 + fy ** 2)), big.shape)[p:-p, p:-p]
    return blur.astype(np.float32)


def flatten(a, share, sigma=260):
    lum = a.mean(axis=2)
    blur = blurred(lum, sigma)
    return a * ((lum.mean() / blur) ** share)[..., None].astype(np.float32)


def close_axis(a, band):
    """Joins the end of axis 1 to its start along the path where both sides differ least."""
    n = a.shape[1] - band
    head, tail = a[:, :band], a[:, n:]
    cost = ((head - tail) ** 2).sum(axis=2)
    acc = cost.copy()
    for y in range(1, len(acc)):
        q = np.pad(acc[y - 1], 1, constant_values=np.inf)
        acc[y] += np.minimum(np.minimum(q[:-2], q[1:-1]), q[2:])
    x = int(acc[-1].argmin())
    path = np.empty(len(acc))
    for y in range(len(acc) - 1, -1, -1):
        path[y] = x
        if y:
            lo = max(x - 1, 0)
            x = lo + int(acc[y - 1][lo:x + 2].argmin())
    w = np.clip((np.arange(band)[None] - path[:, None]) / 26 + 0.5, 0, 1)
    ramp = np.arange(band) / band
    edge = np.minimum(ramp, 1 - ramp) * band
    w = np.where(edge[None] < 8, ramp[None] > 0.5, w)[..., None].astype(np.float32)
    # Fine grain is cut along the path, broad colour fades over the whole band, so no step is left.
    low = np.stack([blurred(a[..., c], 22) for c in range(3)], axis=2)
    lh, lt = low[:, :band], low[:, n:]
    s = (ramp * ramp * (3 - 2 * ramp))[None, :, None].astype(np.float32)
    out = a[:, :n].copy()
    out[:, :band] = lt * (1 - s) + lh * s + (tail - lt) * (1 - w) + (head - lh) * w
    return out


def seam(a):
    """Jump across the border divided by the usual jump between neighbours. About 1 means no visible seam."""
    x = np.abs(a[:, 0] - a[:, -1]).mean() / np.abs(np.diff(a, axis=1)).mean()
    y = np.abs(a[0] - a[-1]).mean() / np.abs(np.diff(a, axis=0)).mean()
    return round(float(x), 2), round(float(y), 2)


def prepare():
    report = {}
    for name, (file, share, band) in ORIGINALS.items():
        a = read(os.path.join(SRC, file))
        before = seam(a)
        if share:
            a = flatten(a, share)
        if band:
            a = close_axis(a, band)
            a = close_axis(a.transpose(1, 0, 2), band).transpose(1, 0, 2)
        write(os.path.join(SRC, name + ".png"), a)
        report[name] = {"before": before, "after": seam(a), "size": a.shape[:2]}
        old = bpy.data.images.get(name + ".png")
        if old:
            old.reload()
    return report
