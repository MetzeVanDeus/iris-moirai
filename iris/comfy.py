"""What a ComfyUI graph says about one saved file.

The walking itself is upstream's graphwalk (scripts/iib/parsers/graphwalk.py), used only through its public
functions. This module decides *which* output node wrote the file, reads every sampling stage on that branch,
and says so when the graph cannot answer. Nothing in a workflow is ever executed.
"""
import json
import re

from scripts.iib.parsers import graphwalk as gw

MAX_NODES = 20000
_TEXT_ROLES = ("positive", "negative")


def _ref(v):
    return isinstance(v, list) and len(v) == 2 and isinstance(v[0], (str, int)) and isinstance(v[1], int)


def _inputs(node) -> dict:
    i = node.get("inputs") if isinstance(node, dict) else None
    return i if isinstance(i, dict) else {}


def load(text) -> dict | None:
    """A graph in API format, tolerating the NaN that ComfyUI writes and the {"prompt": …} wrapper."""
    try:
        g = json.loads(text) if isinstance(text, (str, bytes)) else text
    except (ValueError, RecursionError):
        return None
    if isinstance(g, dict) and isinstance(g.get("prompt"), dict):
        g = g["prompt"]
    if not isinstance(g, dict) or len(g) > MAX_NODES:
        return None
    g = {str(k): v for k, v in g.items() if isinstance(v, dict) and isinstance(v.get("class_type"), str)}
    return g or None


def upstream(graph: dict, start: str) -> set[str]:
    """The node and everything it takes a signal from."""
    seen, todo = set(), [start]
    while todo:
        n = todo.pop()
        if n in seen or n not in graph:
            continue
        seen.add(n)
        todo += [str(v[0]) for v in _inputs(graph[n]).values() if _ref(v)]
    return seen


def outputs(graph: dict) -> list[str]:
    rules = gw.DEFAULT_RULES
    used = {str(v[0]) for n in graph.values() for v in _inputs(n).values() if _ref(v)}
    saves, others, previews = [], [], []
    for nid in sorted(graph, key=lambda n: (not n.isdigit(), int(n) if n.isdigit() else 0, n)):
        cls, inp = graph[nid]["class_type"], _inputs(graph[nid])
        if cls in rules.save_classes and _ref(inp.get(rules.save_classes[cls])):
            saves.append(nid)
        elif _ref(inp.get("images")):
            if cls in rules.preview_classes:
                previews.append(nid)
            elif nid not in used:
                others.append(nid)
    return saves + others or previews


def _prefix_pattern(prefix: str):
    """filename_prefix as a pattern for the file's stem. %date%-style tokens match anything."""
    last = re.split(r"[\\/]", prefix)[-1]
    parts = re.split(r"%[^%]+%", last)
    if not "".join(parts):
        return None
    return re.compile(".*?".join(map(re.escape, parts)) + r"_\d{3,}_?(?:\s*\(\d+\))?$", re.I), len("".join(parts))


def _written_by(graph, outs, stem):
    """Output nodes whose filename_prefix fits this file's name, most specific first."""
    hits = []
    for nid in outs:
        prefix = _inputs(graph[nid]).get("filename_prefix")
        pat = _prefix_pattern(prefix) if isinstance(prefix, str) else None
        if pat and pat[0].match(stem):
            hits.append((pat[1], nid))
    best = max((n for n, _ in hits), default=0)
    return [nid for n, nid in hits if n == best]


def _is_sampler(node) -> bool:
    cls, keys = node["class_type"], set(_inputs(node))
    r = gw.DEFAULT_RULES
    return (cls in r.sampler_classes or cls in r.custom_samplers or gw.CUSTOM_SIGNATURE <= keys
            or gw.ADVANCED_SIGNATURE <= keys or (gw.SAMPLER_SIGNATURE <= keys and bool({"seed", "noise_seed"} & keys)))


def _stage_nodes(sub: dict, out: str) -> list[str]:
    """Samplers on the image path of this output, first pass first."""
    walker, key = gw.Walker(sub), gw.DEFAULT_RULES.save_classes.get(sub[out]["class_type"], "images")
    found = []
    try:
        for hop in walker.walk(_inputs(sub[out]).get(key), gw.IMAGE):
            nid = str(hop.node_id)
            if nid in sub and _is_sampler(sub[nid]) and nid not in found:
                found.append(nid)
    except (RecursionError, AttributeError, TypeError, KeyError, ValueError):
        pass
    return found[::-1]


def _stage(sub: dict, nid: str) -> dict | None:
    """One sampler read on its own: a small graph in which it is the only pass."""
    g = {k: v for k, v in sub.items() if not _is_sampler(v) or k == nid}
    node = json.loads(json.dumps(sub[nid]))
    node["inputs"]["latent_image"] = ["iris:latent", 0]
    g = {k: v for k, v in g.items() if v["class_type"] not in gw.DEFAULT_RULES.save_classes}
    g |= {nid: node, "iris:latent": {"class_type": "EmptyLatentImage", "inputs": {"width": 8, "height": 8, "batch_size": 1}},
          "iris:decode": {"class_type": "VAEDecode", "inputs": {"samples": [nid, 0]}},
          "iris:save": {"class_type": "SaveImage", "inputs": {"images": ["iris:decode", 0], "filename_prefix": "x"}}}
    info = gw.extract_from_prompt(g)
    if info:
        try:
            info["denoise"] = gw.Walker(sub).scalar(_inputs(sub[nid]).get("denoise"), "denoise")
        except Exception:  # noqa: BLE001 - one odd widget must not cost the stage
            info["denoise"] = None
    return info


def _num(v, cast=float):
    try:
        return None if v is None or isinstance(v, (bool, list, dict)) else cast(v)
    except (TypeError, ValueError, OverflowError):
        return None


def _settings(info: dict) -> dict:
    seed = _num(info.get("seed"), int)
    return {
        "model": info.get("model_name") or None, "seed": seed, "steps": _num(info.get("steps")),
        "cfg": _num(info.get("cfg")), "sampler": info.get("sampler_name") if isinstance(info.get("sampler_name"), str) else None,
        "scheduler": info.get("scheduler") if isinstance(info.get("scheduler"), str) else None,
        "denoise": _num(info.get("denoise")),
        "loras": [{"name": n, "strength": _num(w)} for n, w in info.get("loras") or [] if isinstance(n, str)],
    }


def _open_text(sub, stages, role):
    """Class of the node where a prompt's text stops being recorded in the graph, if that is why it is empty."""
    for sid in stages:
        ref = _inputs(sub[sid]).get(role)
        guider = _inputs(sub[sid]).get("guider")
        if ref is None and _ref(guider) and str(guider[0]) in sub:
            g = _inputs(sub[str(guider[0])])
            ref = g.get(role) or (g.get("conditioning") if role == "positive" else None)
        if not _ref(ref):
            continue
        w = gw.Walker(sub)
        try:
            if not w.cond_open(ref):
                return None
        except Exception:  # noqa: BLE001
            pass
        classes = [sub[n]["class_type"] for n in upstream(sub, str(ref[0]))
                   if not any(_ref(v) for v in _inputs(sub[n]).values())
                   and "Loader" not in sub[n]["class_type"]]
        return classes[0] if classes else sub[str(ref[0])]["class_type"] if str(ref[0]) in sub else "unknown"
    return None


def _read_output(graph: dict, out: str) -> dict | None:
    ids = upstream(graph, out)
    sub = {k: graph[k] for k in ids}
    info = gw.extract_from_prompt(sub)
    if not info:
        return None
    stage_ids = _stage_nodes(sub, out)
    stages = []
    for i, sid in enumerate(stage_ids):
        s = _stage(sub, sid)
        if s:
            stages.append({"node": f"#{sid} {sub[sid]['class_type']}", **_settings(s),
                           "prompt": s["positive"] or None, "negative": s["negative"] or None})
    r = _settings(info)
    r.pop("denoise")
    r |= {"prompt": info["positive"] or None, "negative": info["negative"] or None,
          "gen_w": _num(info.get("width"), int), "gen_h": _num(info.get("height"), int), "clip_skip": info.get("clip_skip"), "stages": []}
    for i, s in enumerate(stages):
        role = "base" if i == 0 else "refiner" if s["model"] and s["model"] != stages[0]["model"] else "second pass" if i == 1 else f"pass {i + 1}"
        text = {k: s.pop(k) for k in ("prompt", "negative")}
        r["stages"].append({"role": role, **s, **{k: v for k, v in text.items() if v and v != r[k]}})
    if len(r["stages"]) == 1:
        r["denoise"] = r["stages"][0]["denoise"]
    # every LoRA with the stage it acted in; the first strength seen is the one that counts for search
    if len(r["stages"]) > 1:
        merged = {}
        for s in r["stages"]:
            for lo in s["loras"]:
                merged.setdefault(lo["name"], {**lo, "stage": s["role"]})
        r["loras"] = list(merged.values()) or r["loras"]

    vaes, ups, tools, notes = [], [], [], []
    w = gw.Walker(sub)
    for nid in sorted(ids, key=lambda n: (len(n), n)):
        cls, inp = sub[nid]["class_type"], _inputs(sub[nid])
        name = inp.get("vae_name")
        if isinstance(name, str) and name not in vaes:
            vaes.append(name)
        if "Upscale" in cls and isinstance(inp.get("model_name"), str) and inp["model_name"] not in ups:
            ups.append(inp["model_name"])
        elif cls in ("LatentUpscale", "LatentUpscaleBy") and "latent" not in ups:
            ups.append("latent")
        if cls in ("ControlNetLoader", "IPAdapterModelLoader") :
            for v in inp.values():
                if isinstance(v, str):
                    tools.append({"name": "ControlNet" if cls[0] == "C" else "IP-Adapter", "node": f"#{nid}", "settings": {"model": v}})
    r |= {"vae": vaes, "upscalers": ups, "tools": tools}
    for role in _TEXT_ROLES:
        if not r["prompt" if role == "positive" else "negative"]:
            cls = _open_text(sub, stage_ids, role)
            if cls:
                notes.append(f"The {role} prompt was made while the workflow ran (by {cls}) and is not stored in the file.")
    r["notes"], r["output"] = notes, f"#{out} {graph[out]['class_type']}"
    del w
    return r


_CLAIMS = ("model", "seed", "steps", "cfg", "sampler", "scheduler", "loras", "prompt", "negative", "gen_w", "gen_h",
           "clip_skip", "vae", "upscalers", "stages", "tools", "denoise")


def parse(graph: dict, stem: str, size: tuple[int, int]) -> dict | None:
    """Parameters of the branch that wrote this file. Where several branches could have, only what they agree on."""
    outs = outputs(graph)
    if not outs:
        info = gw.extract_from_prompt(graph)
        if not info:
            return None
        r = _settings(info) | {"prompt": info["positive"] or None, "negative": info["negative"] or None, "stages": [],
                               "notes": ["The graph has no output node; read from its only sampler."], "branch": "none"}
        return r
    named = _written_by(graph, outs, stem)
    pool = named or outs
    read = [(o, r) for o in pool if (r := _read_output(graph, o))]
    if not read:
        return None
    first = read[0][1]
    if len(read) == 1:
        first["branch"] = "only" if len(outs) == 1 else "named" if named else "only sampled"
        return first
    same = lambda a, b, k: a.get(k) == b.get(k)  # noqa: E731
    if all(same(first, r, k) for _, r in read for k in _CLAIMS if k not in ("stages", "upscalers")):
        # same generation saved at several points (before and after an upscale, say)
        exact = [r for _, r in read if (r.get("gen_w"), r.get("gen_h")) == size and not r["upscalers"]]
        best = exact[0] if exact else first
        best["branch"] = "same settings on every branch"
        return best
    sized = [r for _, r in read if (r.get("gen_w"), r.get("gen_h")) == size]
    if len(sized) == 1 and all((r.get("gen_w"), r.get("gen_h")) not in ((None, None), size) for _, r in read if r is not sized[0]):
        sized[0]["branch"] = "matched by size"
        return sized[0]
    out = {k: first.get(k) if all(same(first, r, k) for _, r in read) else ([] if isinstance(first.get(k), list) else None)
           for k in _CLAIMS}
    out["branch"] = "ambiguous"
    out["candidates"] = [{"output": r["output"], "model": r["model"], "seed": r["seed"], "prompt": (r["prompt"] or "")[:400],
                          "loras": [x["name"] for x in r["loras"]]} for _, r in read[:8]]
    out["notes"] = [f"This workflow saved images from {len(read)} branches and the file does not say which one made it. "
                    "Only settings shared by all of them are shown as facts."]
    return out


def workflow_hints(text) -> dict | None:
    """From an editor workflow without an execution graph: names that appear in it. Evidence, not claims."""
    try:
        wf = json.loads(text)
    except (ValueError, TypeError, RecursionError):
        return None
    if not isinstance(wf, dict) or not isinstance(wf.get("nodes"), list):
        return None
    names = []
    for n in wf["nodes"][:MAX_NODES]:
        vals = n.get("widgets_values") if isinstance(n, dict) else None
        for v in (vals.values() if isinstance(vals, dict) else vals if isinstance(vals, list) else []):
            if isinstance(v, str) and re.search(r"\.(safetensors|ckpt|gguf|sft|pth?)$", v, re.I) and v not in names:
                names.append(v)
    return {"files": names[:40]}
