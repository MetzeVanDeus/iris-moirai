"""One full read of a file: content hash, thumbnails, perceptual hash and palette.
The original is only ever opened for reading."""
import contextlib
import hashlib
import io
import os
import threading

import numpy as np
from PIL import Image, ImageOps

from scripts.iib.image_hash import hash_pixels, normalize_rgb

from . import config

SIZES = {"s": 384, "m": 1024}
KIND = {"s": "webp", "m": "jpg"}   # at 1024 px, WebP takes ten times as long to write as JPEG and saves a third of the space
_big = threading.Lock()


def thumb_path(cid: str, size: str):
    return config.CACHE / cid[:2] / f"{cid}.{size}.{KIND[size]}"


def _save(im: Image.Image, dest) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(f".{threading.get_ident()}.tmp")
    try:
        if dest.suffix == ".jpg":
            im.save(tmp, "JPEG", quality=88)
        else:
            im.save(tmp, "WEBP", quality=80, method=1)
        os.replace(tmp, dest)
    finally:
        if tmp.exists():
            tmp.unlink()


def _lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float32) / 255
    c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    m = np.array([[.4124, .2126, .0193], [.3576, .7152, .1192], [.1805, .0722, .9505]], np.float32)
    xyz = c @ m / np.array([.9505, 1, 1.089], np.float32)
    f = np.where(xyz > .008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def palette(im: Image.Image, k: int = 6) -> list[tuple[str, float]]:
    """Dominant colours as (#hex, share), measured from pixels by k-means in Lab."""
    rgb = np.asarray(im.convert("RGB").resize((40, 40), Image.BOX)).reshape(-1, 3)
    lab = _lab(rgb)
    # farthest-point start: deterministic, and small vivid areas get a seat
    centers = [lab.mean(0)]
    vivid = 1 + np.hypot(lab[:, 1], lab[:, 2]) / 60
    for _ in range(k - 1):
        d = np.min([((lab - c) ** 2).sum(1) for c in centers], 0)
        centers.append(lab[int(np.argmax(d * vivid))])
    c = np.array(centers, np.float32)
    for _ in range(8):
        who = np.eye(k, dtype=np.float32)[((c * c).sum(1) - 2 * lab @ c.T).argmin(1)]
        n = who.sum(0)[:, None]
        c = np.where(n > 0, who.T @ lab / np.maximum(n, 1), c)
    who = ((c * c).sum(1) - 2 * lab @ c.T).argmin(1)
    out = []
    for i in range(k):
        m = who == i
        if m.mean() > .015:
            out.append(("#%02x%02x%02x" % tuple(int(v) for v in np.median(rgb[m], 0)), round(float(m.mean()), 3)))
    return sorted(out, key=lambda x: -x[1])


def _family(L: float, a: float, b: float) -> str:
    chroma, hue = float(np.hypot(a, b)), float(np.degrees(np.arctan2(b, a)) % 360)
    if L < 12 or (chroma < 11 and L < 22):
        return "black"
    if chroma < 11:
        return "white" if L > 84 else "gray"
    if L > 58 and (hue < 25 or hue >= 340):
        return "pink"
    if hue < 42 or hue >= 350:
        return "red"
    if hue < 72:
        return "orange" if L > 48 else "brown"
    if hue < 104:
        return "yellow" if L > 55 else "brown"
    for name, upto in (("green", 165), ("teal", 235), ("blue", 295), ("purple", 330)):
        if hue < upto:
            return name
    return "pink"


def color_names(pal) -> dict[str, float]:
    """Plain colour families with their share of the picture."""
    out: dict[str, float] = {}
    chroma, light = 0.0, 0.0
    for hexa, share in pal:
        L, a, b = _lab(np.array([[int(hexa[i:i + 2], 16) for i in (1, 3, 5)]]))[0]
        n = _family(float(L), float(a), float(b))
        chroma += float(np.hypot(a, b)) * share
        light += float(L) * share
        out[n] = out.get(n, 0) + share
    out = {k: round(v, 3) for k, v in out.items() if v >= .1}
    if chroma < 7 and not set(out) - {"black", "white", "gray"}:
        out["monochrome"] = 1.0
    if light < 24:
        out["dark"] = round(1 - light / 100, 2)
    elif light > 72:
        out["bright"] = round(light / 100, 2)
    return out


def tones(pal) -> tuple[float, float, float]:
    """(warmth, lightness, colourfulness) of a palette."""
    out = np.zeros(3)
    for hexa, share in pal:
        L, a, b = _lab(np.array([[int(hexa[i:i + 2], 16) for i in (1, 3, 5)]]))[0]
        out += share * np.array([.5 * a + b, L, np.hypot(a, b)])
    return tuple(float(x) for x in out)


def _tone(pal) -> str:
    """The colour a placeholder and the ambient light take: the most present colour that has any."""
    def score(p):
        r, g, b = (int(p[0][i:i + 2], 16) for i in (1, 3, 5))
        return p[1] ** .5 * (max(r, g, b) - min(r, g, b) + 12)
    return max(pal, key=score)[0] if pal else "#222222"


def process(path: str) -> dict:
    """OSError with an errno: cannot be read now. Any other error: the file is damaged."""
    with open(path, "rb") as f:
        data = f.read()
    cid = hashlib.blake2b(data, digest_size=16).hexdigest()
    with Image.open(io.BytesIO(data)) as im:
        big = im.width * im.height > 30_000_000
    with _big if big else contextlib.nullcontext():
        with Image.open(io.BytesIO(data)) as im:
            if im.format == "JPEG" and max(im.size) > 4096:
                im.draft("RGB", (2048, 2048))
            im.load()
            rgb = normalize_rgb(ImageOps.exif_transpose(im))
        pixel, _, phash = hash_pixels(rgb)
        for name in ("m", "s"):
            side = SIZES[name]
            if max(rgb.size) > side:
                rgb = rgb.copy()
                rgb.thumbnail((side, side), Image.LANCZOS, reducing_gap=3)
            _save(rgb, thumb_path(cid, name))
        pal = palette(rgb)
    return {"cid": cid, "pixel": pixel, "phash": phash, "palette": pal, "color": _tone(pal)}
