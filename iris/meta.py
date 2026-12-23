"""Reads what a file says about itself. Opens files read-only and never decodes pixels here."""
import hashlib
import json
import os
import re
import zlib

from PIL import Image, PngImagePlugin

try:
    import pillow_avif  # noqa: F401 - registers AVIF
except ImportError:
    pass

from scripts.iib.parsers.comfyui import _get_comfyui_prompt_dict  # upstream's PNG/WebP/JPEG chunk reader
from scripts.iib.parsers.fooocus import FooocusParser
from scripts.iib.parsers.invoke_ai import InvokeAIParser
from scripts.iib.parsers.novelai import NovelAIParser
from scripts.iib.parsers.sd_webui import SdWebUIParser
from scripts.iib.parsers.stable_swarm_ui import StableSwarmUIParser

from . import comfy
from .text import clean_prompt, fold, model_label, norm_name

PngImagePlugin.MAX_TEXT_CHUNK = 16 << 20
PngImagePlugin.MAX_TEXT_MEMORY = 64 << 20
Image.MAX_IMAGE_PIXELS = 400_000_000
MAX_RAW = 4 << 20

_OTHERS = [("fooocus", FooocusParser), ("novelai", NovelAIParser), ("invokeai", InvokeAIParser), ("swarmui", StableSwarmUIParser)]


def _split(raw: str) -> tuple[str, str, str]:
    """(prompt, negative, parameter line) of an A1111-style text, original case and wording kept."""
    lines, prompt, neg, params, where = raw.strip().split("\n"), [], [], "", 0
    if re.match(r"\s*Steps: ", lines[-1]) or len(re.findall(r"(?:^|, )[A-Z][\w ]+: ", lines[-1])) >= 3:
        params = lines.pop()
    for line in lines:
        if line.startswith("Negative prompt:"):
            where, line = 1, line[16:].lstrip()
        elif where == 0 and line.startswith("Steps: "):
            params = params or line
            continue
        (neg if where else prompt).append(line)
    return "\n".join(prompt).strip(), "\n".join(neg).strip(), params


def _a1111(raw: str, meta: dict) -> dict:
    prompt, negative, _ = _split(raw)
    get = lambda *ks: next((str(meta[k]) for k in ks if meta.get(k) not in (None, "", "None", "Unknown")), None)  # noqa: E731
    loras = [{"name": n, "strength": float(w) if w else 1.0}
             for n, w in re.findall(r"<(?:lora|lyco):([^:>]+)(?::(-?\d*\.?\d+))?[^>]*>", prompt, re.I)]
    size = get("Size-1"), get("Size-2")
    r = {"prompt": None if prompt in ("", "None") else prompt, "negative": None if negative in ("", "None") else negative,
         "model": get("Model"), "seed": comfy._num(get("Seed", "seed"), int), "steps": comfy._num(get("Steps", "steps")),
         "cfg": comfy._num(get("CFG scale", "cfg_scale", "Guidance Scale")), "sampler": get("Sampler", "scheduler"),
         "scheduler": get("Schedule type", "Scheduler"), "denoise": comfy._num(get("Denoising strength")), "loras": loras,
         "gen_w": comfy._num(size[0], int), "gen_h": comfy._num(size[1], int), "vae": [get("VAE")] if get("VAE") else [],
         "upscalers": [get("Hires upscaler")] if get("Hires upscaler") else [], "stages": [], "tools": [], "notes": []}
    if get("Refiner"):
        r["stages"] = [{"role": "base", "model": r["model"]}, {"role": "refiner", "model": get("Refiner")}]
    return r


def read(path: str, stem: str) -> dict:
    """{w, h, fmt, orientation, source, raw, meta}. Raises OSError/ValueError only when the file is not an image."""
    with Image.open(path) as im:
        w, h = im.size
        try:
            orient = im.getexif().get(0x0112, 1)
        except Exception:  # noqa: BLE001 - a broken EXIF block is not a broken picture
            orient = 1
        if orient in (5, 6, 7, 8):
            w, h = h, w
        out = {"w": w, "h": h, "fmt": im.format, "source": None, "raw": None, "meta": {}}
        try:
            _fill(im, path, stem, (w, h), out)
        except Exception as e:  # noqa: BLE001 - malformed metadata costs the metadata, not the image
            out["meta"] = {"notes": [f"The embedded metadata could not be read ({type(e).__name__})."]}
        return out


def _fill(im, path, stem, size, out):
    info = im.info
    graph = None
    if im.format in ("PNG", "WEBP", "JPEG"):
        try:
            graph = _get_comfyui_prompt_dict(im)
        except Exception:  # noqa: BLE001
            graph = None
    if graph is None and isinstance(info.get("prompt"), str):
        graph = info["prompt"]
    graph = comfy.load(graph) if graph is not None else None
    workflow = info.get("workflow") if isinstance(info.get("workflow"), str) else None
    if graph:
        out["source"] = "comfyui"
        text = json.dumps(graph, ensure_ascii=False, separators=(",", ":"))
        if len(text) <= MAX_RAW:
            out["raw"] = zlib.compress(text.encode("utf-8", "surrogatepass"))
        m = comfy.parse(graph, stem, size)
        if m:
            out["meta"] = m
            return
        out["meta"] = {"notes": ["This workflow has no sampler IRIS can follow, so no settings are claimed."]}
        # an A1111 text beside the graph is then the better witness
    params = info.get("parameters")
    for name, parser in _OTHERS:
        if parser.test(im, path):
            g = parser.parse(im, path)
            _take(out, name, g.raw_info, g.params.meta)
            return
    if isinstance(params, str) or info.get("exif") or info.get("comment"):
        g = SdWebUIParser.parse(im, path) if not _sidecar(path) else None
        raw = g.raw_info if g else ""
        if raw and ("Steps:" in raw or "Negative prompt:" in raw or isinstance(params, str)):
            _take(out, "a1111", re.sub(r", Source Identifier: [^,]*$", "", raw), g.params.meta)
            return
    if workflow and not out["source"]:
        hints = comfy.workflow_hints(workflow)
        if hints:
            out["source"] = "comfyui"
            out["meta"] = {"evidence": hints["files"], "notes": [
                "Only the editor workflow is stored, not the graph that ran. Names found in it are listed as evidence."]}


def _sidecar(path):  # upstream would read a .txt beside the file; metadata must come from the image itself
    return os.path.exists(os.path.splitext(path)[0] + ".txt") and not _has_own(path)


def _has_own(path):
    with Image.open(path) as im:
        return bool(im.info.get("parameters") or im.info.get("exif"))


def _take(out, source, raw, meta):
    if not raw:
        return
    out["source"] = out["source"] or source
    out["meta"] = _a1111(raw, meta) | {"text": raw[:200_000]}


def derive(m: dict) -> dict:
    """Columns and facets that follow from the parsed metadata alone."""
    prompt = m.get("prompt") or ""
    clean = clean_prompt(prompt)
    facets = []

    def add(kind, value, stage=None, strength=None):
        if value and (kind, value, stage) not in {(f[0], f[1], f[3]) for f in facets}:
            facets.append((kind, value, norm_name(value) if kind in ("model", "lora", "vae", "upscaler") else fold(value), stage, strength))

    many = len(m.get("stages") or []) > 1
    for s in m.get("stages") or []:
        add("model", s.get("model"), s["role"] if many else None)
        if many:
            add("sampler", s.get("sampler"), s["role"])
    if not any(f[0] == "model" for f in facets):
        add("model", m.get("model"))
    for lo in m.get("loras") or []:
        add("lora", lo["name"], lo.get("stage"), lo.get("strength"))
    if not any(f[0] == "sampler" for f in facets):
        add("sampler", m.get("sampler"))
    add("scheduler", m.get("scheduler"))
    for v in m.get("vae") or []:
        add("vae", v)
    for v in m.get("upscalers") or []:
        add("upscaler", v)
    for t in m.get("tools") or []:
        add("tool", t["name"])
        for k in ("profile", "model"):
            if isinstance(t["settings"].get(k), str):
                add("tool", f"{t['name']} {model_label(t['settings'][k])}")
    recipe = None
    if clean:
        # same words and same model, whatever the seed: an inferred family, never claimed as lineage
        recipe = hashlib.blake2b((fold(clean) + "\0" + norm_name(m.get("model") or "")).encode(), digest_size=10).hexdigest()
    return {"clean": clean, "text_key": hashlib.blake2b(clean.encode(), digest_size=12).hexdigest() if clean else None,
            "facets": facets, "recipe": recipe}
