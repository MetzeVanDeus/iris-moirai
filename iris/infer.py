"""Local model inference in a process of its own.

The web server never imports torch. Ending this process is what "release VRAM" means: Windows gets every byte back.
Backends produce unit vectors in one space per backend; `space` names it, and vectors of different spaces never meet.
"""
import hashlib
import importlib.util
import itertools
import logging
import multiprocessing as mp
import os
import queue
import shutil
import threading
import time
import urllib.request
from concurrent.futures import Future

import numpy as np

from . import config

log = logging.getLogger("iris")

RUNTIME = importlib.util.find_spec("torch") is not None      # setup can leave the model libraries out
HF = "https://huggingface.co"
MODELS = {
    "embeddinggemma-2": {
        "title": "EmbeddingGemma 2", "by": "Google", "license": "Apache 2.0", "repo": "google/embeddinggemma-2",
        "rev": "f9972ac22e696a105c482202646979e33e4b5a1e",
        "sha256": {"model.safetensors": "197a32965d4b1105faf060417baa899e193fb73cd401f42ec9295234d5553d79",
                   "tokenizer.json": "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
                   "tokenizer.model": "e594c8a90eb08d8bda498ff4747977dc827ae0c3c56b5c0d41a605a22d02ef03"},
        "purpose": "Understands pictures and prompts, in English and many other languages",
        "check": {"model.safetensors": 1488915288},
        "files": ["config.json", "config_sentence_transformers.json", "modules.json", "preprocessor_config.json", "processor_config.json",
                  "sentence_bert_config.json", "tokenizer_config.json", "chat_template.jinja", "1_Pooling/config.json", "2_Normalize/config.json",
                  "tokenizer.model", "tokenizer.json", "model.safetensors"], "bytes": 1525800000},
    "uce-gemma": {
        "title": "UCE Gemma concept head", "by": "K. Peng, J. Kleinberg, N. Garg", "license": "Apache 2.0", "repo": "klpeng/uce-gemma",
        "rev": "250b1e7efac4fc1ff47532fa998bb753738daa73",
        "sha256": {"encoder.safetensors": "507cae4b1a87e2977cfe16a42b7dfdf7382a9e9a87dd41218ff01746d6b41199",
                   "labels.csv": "31dcdc4d261a8f541be4f38b041471cc973e4e5823c2f90fad8eb8e7ceb5f84e"},
        "purpose": "Names the ideas in a prompt",
        "check": {"encoder.safetensors": 191668820, "labels.csv": 30605764},
        "files": ["config.json", "LICENSE", "NOTICE", "fidelities.csv", "labels.csv", "encoder.safetensors"], "bytes": 223700000},
    "siglip2-base-patch16-256": {
        "title": "SigLIP 2 (fallback)", "by": "Google", "license": "Apache 2.0", "repo": "google/siglip2-base-patch16-256",
        "rev": "3f9f96cb90da5dbc758b01813f2f6f1aee24c1ab",
        "sha256": {"model.safetensors": "6125cacc01fa93bdc98a0c5101cefcd69b2ed1f8ab4f38d86f4ad5984f5dc863",
                   "tokenizer.json": "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322",
                   "tokenizer.model": "61a7b147390c64585d6c3543dd6fc636906c9af3865a5548f27f31aee1d4c8e2"},
        "purpose": "Used only if EmbeddingGemma 2 cannot run", "optional": True,
        "check": {"model.safetensors": 1500000000},
        "files": ["config.json", "preprocessor_config.json", "special_tokens_map.json", "tokenizer_config.json", "tokenizer.model",
                  "tokenizer.json", "model.safetensors"], "bytes": 1540000000},
}


def installed(name: str) -> bool:
    m = MODELS[name]
    d = config.MODELS / name
    try:
        return all((d / f).is_file() for f in m["files"]) and all((d / f).stat().st_size >= n * .99 for f, n in m["check"].items())
    except OSError:
        return False


BROKEN: set[str] = set()     # backends that would not start in this session


def backend() -> str | None:
    return next((n for n in ("embeddinggemma-2", "siglip2-base-patch16-256") if n not in BROKEN and installed(n)), None)


def space(name: str | None = None) -> str:
    name = name or backend()
    return f"{name}@{MODELS[name]['rev'][:7]}/768" if name else "none"


# ---- one-time download: the only thing in IRIS that ever uses the internet, and only on request --------------------

class Setup:
    def __init__(self, bus):
        self.bus, self.state, self.cancel = bus, {"running": False}, threading.Event()
        self.done = lambda: None

    def start(self, names):
        if self.state.get("running"):
            return
        need = sum(MODELS[n]["bytes"] for n in names if not installed(n))
        if shutil.disk_usage(config.MODELS).free < need * 1.05:
            raise ValueError(f"Not enough free space on {config.MODELS.drive or config.MODELS}: {need / 1e9:.1f} GB needed.")
        self.cancel.clear()
        self.state = {"running": True, "done": 0, "total": need, "file": ""}
        threading.Thread(target=self._run, args=(names,), daemon=True).start()

    def _run(self, names):
        try:
            for n in names:
                if not installed(n):
                    m = MODELS[n]
                    for f in m["files"]:
                        self._fetch(f"{HF}/{m['repo']}/resolve/{m['rev']}/{f}", config.MODELS / n / f, m["sha256"].get(f))
            self.state = {"running": False, "finished": True}
            BROKEN.clear() if "siglip2-base-patch16-256" not in names else None
            self.done()
        except Exception as e:  # noqa: BLE001
            self.state = {"running": False, "error": "Stopped. Finished files are kept." if self.cancel.is_set() else f"The download stopped ({e}). Start it again to continue where it left off."}
        self.bus.emit("models")

    def _fetch(self, url, dest, sha):
        if dest.is_file():
            self.state["done"] += dest.stat().st_size
            return
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        have = part.stat().st_size if part.exists() else 0
        req = urllib.request.Request(url, headers={"User-Agent": "python", **({"Range": f"bytes={have}-"} if have else {})})
        self.state["file"] = dest.name
        with urllib.request.urlopen(req, timeout=60) as r:
            if have and r.status != 206:
                have = 0
            total = have + int(r.headers.get("Content-Length") or 0)
            self.state["done"] += have
            with open(part, "ab" if have else "wb") as f:
                last = 0
                while chunk := r.read(1 << 20):
                    if self.cancel.is_set():
                        raise InterruptedError
                    f.write(chunk)
                    self.state["done"] += len(chunk)
                    if time.time() - last > .5:
                        last = time.time()
                        self.bus.emit("models")
        if total and part.stat().st_size != total:
            raise OSError("incomplete file")
        if sha:   # as published on Hugging Face for this revision, and pinned here
            h = hashlib.sha256()
            with open(part, "rb") as f:
                while chunk := f.read(1 << 22):
                    h.update(chunk)
            if h.hexdigest() != sha:
                part.unlink()
                raise OSError("checksum mismatch, the file was discarded")
        os.replace(part, dest)


# ---- the worker process ------------------------------------------------------------------------------------------

class _Gemma:
    """EmbeddingGemma 2 through sentence-transformers. Text gets the task prefixes it was trained with, pixels get none."""

    def __init__(self, path, device):
        import torch
        from sentence_transformers import SentenceTransformer
        # float16 is out of this model's range and silently ruins vectors; bfloat16 or float32 only
        dtype = torch.bfloat16 if device == "cuda" and torch.cuda.is_bf16_supported() else torch.float32
        self.m = SentenceTransformer(str(path), device=device, model_kwargs={"dtype": dtype, "attn_implementation": "sdpa"},
                                     config_kwargs={"audio_config": None}, local_files_only=True)
        self.batch = 16 if device == "cuda" else 4

    def _enc(self, x, **kw):
        v = self.m.encode(x, batch_size=self.batch, normalize_embeddings=True, convert_to_numpy=True, show_progress_bar=False, **kw)
        v = np.asarray(v, np.float32)
        return v / np.linalg.norm(v, axis=1, keepdims=True)

    def query(self, texts): return self._enc(texts, prompt_name="SearchQuery")
    def document(self, texts): return self._enc(texts, prompt_name="Document")
    def label(self, texts): return self._enc(texts, prompt_name="SearchQuery")
    def image(self, ims): return self._enc(ims)


class _Siglip:
    def __init__(self, path, device):
        import torch
        from transformers import AutoModel, AutoProcessor
        self.t, self.dev = torch, device
        self.m = AutoModel.from_pretrained(path, local_files_only=True, dtype=torch.float32).to(device).eval()
        self.p = AutoProcessor.from_pretrained(path, local_files_only=True)

    def _n(self, v):
        v = getattr(v, "pooler_output", v)
        v = v.float().cpu().numpy()
        return v / np.linalg.norm(v, axis=1, keepdims=True)

    def _text(self, texts):
        with self.t.inference_mode():
            x = self.p(text=[t.lower() for t in texts], padding="max_length", max_length=64, truncation=True, return_tensors="pt").to(self.dev)
            return self._n(self.m.get_text_features(**x))
    query = document = label = _text

    def image(self, ims):
        with self.t.inference_mode():
            return self._n(self.m.get_image_features(**self.p(images=ims, return_tensors="pt").to(self.dev)))


def _worker(conn, name, path, uce, device, threads):
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", TOKENIZERS_PARALLELISM="false", HF_HUB_DISABLE_TELEMETRY="1")
    note = None
    try:
        import torch
        from PIL import Image
        if device == "cuda" and not torch.cuda.is_available():
            device = "cpu"
        build = _Gemma if name == "embeddinggemma-2" else _Siglip
        model = None
        if device == "cuda":
            try:                                     # a card can be visible and still be too old for this torch, or full
                model = build(path, device)
                model.query(["ready"])
            except Exception as e:  # noqa: BLE001
                note, model, device = f"The graphics card could not be used ({type(e).__name__}), so the processor does the work.", None, "cpu"
                torch.cuda.empty_cache()
        if model is None:
            torch.set_num_threads(threads)
            model = build(path, device)
        head = None
        conn.send(("ready", {"device": device, "gpu": torch.cuda.get_device_name(0) if device == "cuda" else None, "note": note}))
    except Exception as e:  # noqa: BLE001
        conn.send(("failed", f"{type(e).__name__}: {e}"))
        return
    while True:
        try:
            op, data = conn.recv()
        except (EOFError, OSError):
            return
        try:
            if op == "image":
                ims = []
                for p in data:
                    with Image.open(p) as im:
                        ims.append(im.convert("RGB"))
                out = model.image(ims)
            elif op == "concepts":
                if head is None:
                    from safetensors.torch import load_file
                    t = load_file(str(uce / "encoder.safetensors"))
                    head = (t["weight"].float().to(device), t["bias"].float().to(device))
                with torch.inference_mode():
                    logits = torch.nn.functional.linear(torch.from_numpy(data).to(device), *head)
                    v, i = logits.topk(128, dim=-1)
                    out = i.cpu().numpy(), torch.sigmoid(v).cpu().numpy()
            elif op == "stats":
                out = {"vram": torch.cuda.max_memory_reserved() if device == "cuda" else 0}
            else:
                out = getattr(model, op)(data)
            conn.send(("ok", out))
        except Exception as e:  # noqa: BLE001
            if device == "cuda":
                torch.cuda.empty_cache()
            conn.send(("error", f"{type(e).__name__}: {e}"))


class Engine:
    """Priority queue in front of the worker: a typed query overtakes any amount of background work."""

    def __init__(self, bus, mode="auto", idle=300):
        self.bus, self.mode, self.idle = bus, mode, idle
        self.q, self.seq = queue.PriorityQueue(), itertools.count()
        self.proc = self.conn = None
        self.info, self.error, self.used = {}, None, 0.0
        self.state = "asleep"      # asleep | loading | ready | failed
        self.closed = False
        self.lock = threading.Lock()
        threading.Thread(target=self._loop, name="iris-engine", daemon=True).start()

    @property
    def available(self) -> bool:
        return RUNTIME and self.mode != "off" and backend() is not None and self.state != "failed"

    @property
    def warm(self) -> bool:
        return self.state == "ready"

    def submit(self, op, data, priority=5) -> Future:
        f = Future()
        if not self.available:
            f.set_exception(RuntimeError(self.error or "Local models are not available"))
        else:
            self.q.put((priority, next(self.seq), op, data, f))
        return f

    def _loop(self):
        while not self.closed:
            try:
                _, _, op, data, f = self.q.get(timeout=2)
            except queue.Empty:
                if self.proc and self.idle and time.time() - self.used > self.idle:
                    self.release()
                continue
            if op is None or not f.set_running_or_notify_cancel():
                continue
            with self.lock:
                try:
                    if not self.proc:
                        self._start()
                    self.conn.send((op, data))
                    if not self.conn.poll(300):
                        raise TimeoutError("The model did not answer")
                    kind, out = self.conn.recv()
                    self.used = time.time()
                    if kind == "ok":
                        f.set_result(out)
                    else:
                        f.set_exception(RuntimeError(out))
                except Exception as e:  # noqa: BLE001
                    self._kill()
                    f.set_exception(e)

    def _start(self):
        name = backend()
        if not name or self.mode == "off":
            raise RuntimeError("Local models are not available")
        self._set("loading")
        ctx = mp.get_context("spawn")
        self.conn, child = ctx.Pipe()
        device = "cpu" if self.mode == "cpu" else "cuda"
        self.proc = ctx.Process(target=_worker, daemon=True, name="iris-models",
                                args=(child, name, config.MODELS / name, config.MODELS / "uce-gemma", device, max(2, (os.cpu_count() or 4) // 4)))
        self.proc.start()
        child.close()
        if not self.conn.poll(240):
            raise TimeoutError("The model took too long to load")
        kind, info = self.conn.recv()
        if kind != "ready":
            self.error = info
            self._kill()
            BROKEN.add(name)
            if backend():        # its vectors live in a space of their own, so nothing gets mixed
                log.warning("%s did not start (%s), using %s", name, info, backend())
                return self._start()
            self._set("failed")
            raise RuntimeError(info)
        self.info, self.error = {**info, "backend": name, "space": space(name)}, None
        self.used = time.time()
        self._set("ready")

    def _set(self, s):
        self.state = s
        self.bus.emit("models")

    def _kill(self):
        if self.proc:
            self.proc.kill()
            self.proc.join(5)
            self.conn.close()
        self.proc = self.conn = None
        if self.state != "failed":
            self._set("asleep")

    def release(self):
        with self.lock:
            self._kill()

    def retry(self):
        """New model files arrived: an earlier failure no longer counts."""
        if self.state == "failed":
            self.error = None
            self._set("asleep")

    def set_mode(self, mode):
        self.mode = mode
        BROKEN.clear()
        self.release()
        self.state, self.error = "asleep", None
        self.bus.emit("models")

    def close(self):
        self.closed = True
        self.mode = "off"
        if self.proc:
            self.proc.kill()
