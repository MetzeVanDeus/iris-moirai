"""Everything here draws its own pictures and starts its own IRIS with a throw-away data folder. No model is needed."""
import hashlib
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from PIL import Image, ImageDraw, PngImagePlugin

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))


def draw(color, size=(320, 240), n=0):
    """A distinct picture per n, so that nothing is mistaken for a duplicate."""
    im = Image.new("RGB", size, color)
    d = ImageDraw.Draw(im)
    for k in range(12):
        x, y, r = (n * 97 + k * 53) % size[0], (n * 61 + k * 37) % size[1], 8 + (n * 13 + k * 11) % 50
        d.ellipse((x - r, y - r, x + r, y + r), fill=((n * 71 + k * 40) % 256, (n * 29 + k * 90) % 256, (k * 21) % 256))
    return im


def save(path, im, parameters=None, graph=None, workflow=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    info = PngImagePlugin.PngInfo()
    if parameters:
        info.add_itxt("parameters", parameters)
    if graph:
        info.add_text("prompt", graph if isinstance(graph, str) else json.dumps(graph))
    if workflow:
        info.add_text("workflow", json.dumps(workflow))
    im.save(path, pnginfo=info)
    return path


def a1111(prompt, negative="", seed=1, cfg=5, model="Example", size="320x240", steps=20):
    return f"{prompt}\nNegative prompt: {negative}\nSteps: {steps}, Sampler: euler, CFG scale: {cfg}, Seed: {seed}, Size: {size}, Model: {model}"


def two_branches():
    """Two samplers, two texts, two savers, one checkpoint, and a LoRA that only the second branch uses."""
    s = lambda seed, model, pos: {"class_type": "KSampler", "inputs": {"seed": seed, "steps": 8, "cfg": 2.5, "sampler_name": "euler", "scheduler": "simple", "denoise": 1,  # noqa: E731
                                                                      "model": model, "positive": [pos, 0], "negative": ["4", 0], "latent_image": ["5", 0]}}
    t = lambda x: {"class_type": "CLIPTextEncode", "inputs": {"text": x, "clip": ["1", 1]}}  # noqa: E731
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "base/dream v1.safetensors"}},
        "2": t("a lighthouse in fog"), "3": t("a red kite over dunes"), "4": t("bicycle"),
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 320, "height": 240, "batch_size": 1}},
        "6": {"class_type": "LoraLoader", "inputs": {"lora_name": "styles/Film Grain v2.1 (soft).safetensors", "strength_model": .65, "strength_clip": .5, "model": ["1", 0], "clip": ["1", 1]}},
        "7": s(101, ["1", 0], "2"), "8": s(202, ["6", 0], "3"),
        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["7", 0], "vae": ["1", 2]}}, "10": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["1", 2]}},
        "11": {"class_type": "SaveImage", "inputs": {"images": ["9", 0], "filename_prefix": "fog"}}, "12": {"class_type": "SaveImage", "inputs": {"images": ["10", 0], "filename_prefix": "kite"}},
    }


def library(root: Path):
    save(root / "fog_00001_.png", draw("#667", n=1), graph=two_branches())
    save(root / "kite_00001_.png", draw("#c96", n=2), graph=two_branches())
    save(root / "renamed.png", draw("#686", n=3), graph=two_branches())
    save(root / "asked-red.png", draw("#1040c0", n=4), a1111("a field of bright red poppies", "blurry", 11))
    save(root / "negative-only.png", draw("#dde", n=5), a1111("a quiet winter forest", "bicycle, umbrella", 12))
    save(root / "Gece Işıkları" / "İç" / "yağmurlu ışık.png", draw("#204", n=6), a1111("gece yağmur altında neon ışıklı bir sokak, İzlanda", "bulanık", 472918472))
    save(root / "spaces.png", draw("#a87", (240, 360), 7), a1111("portrait of a fisherman <lora:Film Grain v2.1 (soft):0.65>", "", 14, 4.5, size="240x360"))
    save(root / "bare.png", draw("#3a5", n=8))
    save(root / ("long " + "x" * 180 + ".png"), draw("#a3a", n=9), a1111("lemons on a table", "", 2 ** 64 - 1))
    save(root / "broken-json.png", draw("#840", n=10), graph='{"1": {"class_type": "KSampler", "inputs"')
    data = (root / "bare.png").read_bytes()
    (root / "half.png").write_bytes(data[:len(data) // 2])
    (root / "text.png").write_bytes(b"I am not a picture")
    draw("#5cc", n=11).save(root / "really-webp.png", "WEBP")
    ex = Image.Exif()
    ex[0x0112] = 6
    draw("#cc5", n=12).save(root / "rotated.jpg", exif=ex)
    old = time.time() - 3600
    for p in root.rglob("*"):
        if p.is_file():
            os.utime(p, (old, old))
    return root


def hashes(root: Path) -> dict:
    return {str(p.relative_to(root)): (hashlib.sha256(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns) for p in root.rglob("*") if p.is_file()}


class Iris:
    """A real server process."""

    def __init__(self, data: Path, engine="off"):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.data, self.env = data, {**os.environ, "IRIS_DATA": str(data), "IRIS_ENGINE": engine, "IRIS_STAY": "1"}
        self.p = None

    def start(self):
        self.p = subprocess.Popen([sys.executable, "-m", "iris", "--port", str(self.port)], cwd=REPO, env=self.env)
        self.until(lambda: self.get("health"), 40)
        return self

    def raw(self, method, path, body=None, headers=None):
        r = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method, data=None if body is None else json.dumps(body).encode(),
                                   headers={"X-IRIS": "1", "content-type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(r, timeout=60) as f:
                return f.status, f.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def call(self, method, path, body=None):
        code, data = self.raw(method, "/api/" + path, body)
        assert code == 200, (path, code, data[:300])
        return json.loads(data)

    def get(self, path): return self.call("GET", path)
    def post(self, route, /, **body): return self.call("POST", route, body)

    def until(self, f, seconds=30):
        end = time.time() + seconds
        while True:
            try:
                if v := f():
                    return v
            except (OSError, AssertionError):
                pass
            assert time.time() < end, "waited too long"
            time.sleep(.15)

    def add(self, path):
        i = self.post("libraries", path=str(path))["added"][0]["id"]
        self.settled()
        return i

    def settled(self):
        def done():
            s = self.get("state")
            return all(x["scanned"] and not x["scanning"] for x in s["libraries"]) and not s["index"]["meta_left"] and not s["index"]["pixels_left"]
        self.until(done, 60)

    def names(self, q="", mode="all", **k):
        return [self.name(i) for i in self.post("search", q=q, mode=mode, collapse=False, **k)["ids"]]

    def find(self, name): return next(i for i in self.post("search", q="", collapse=False)["ids"] if self.name(i) == name)
    def name(self, i): return self.get(f"images/{i}")["name"]

    def quit(self):
        self.raw("POST", "/api/quit", {})
        return self.p.wait(20)

    def kill(self):
        if self.p and self.p.poll() is None:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.p.pid)], capture_output=True) if os.name == "nt" else self.p.kill()
            self.p.wait(10)


@pytest.fixture
def iris(tmp_path):
    x = Iris(tmp_path / "data").start()
    yield x
    x.kill()


@pytest.fixture(scope="module")
def shared(tmp_path_factory):
    """One indexed library for the tests that only read."""
    root = library(tmp_path_factory.mktemp("lib"))
    x = Iris(tmp_path_factory.mktemp("data")).start()
    x.root, x.before = root, hashes(root)
    x.lib = x.add(root)
    yield x
    x.kill()
