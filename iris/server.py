"""The local web server. Loopback only, one origin only, and no route that can change or delete a picture."""
import asyncio
import json
import logging
import mimetypes
import os
import subprocess
import threading
import time
import zlib
from contextlib import asynccontextmanager
from pathlib import Path

import psutil
from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, collect, config, db, infer, volumes
from .bus import Bus
from .enrich import Enrich
from .ingest import Ingest
from .pixels import thumb_path
from .search import Search, Stale

log = logging.getLogger("iris")
FOREVER = {"Cache-Control": "private, max-age=31536000, immutable"}
SHOWN = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp", "GIF": "image/gif", "AVIF": "image/avif", "BMP": "image/bmp"}
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("font/woff2", ".woff2")


class Core:
    """Everything that lives as long as the app does."""

    def __init__(self):
        db.init()
        self.bus = Bus()
        self.engine = infer.Engine(self.bus, mode=os.environ.get("IRIS_ENGINE") or db.setting("engine", "auto"), idle=int(db.setting("idle", "300")))
        self.ingest = Ingest(self.bus)
        self.enrich = Enrich(self.bus, self.engine, self.ingest)
        self.search = Search(self.engine, self.enrich)
        self.setup = infer.Setup(self.bus)
        self.setup.done = lambda: (self.engine.retry(), setattr(self.enrich, "idle", None))
        self.started = time.time()
        self.quit = lambda: None

    def start(self):
        self.ingest.start()
        self.enrich.start()

    def close(self):
        self.enrich.stop.set()
        self.enrich.dirty.set()
        self.ingest.shutdown()
        self.engine.close()
        self.enrich.thread.join(5)
        db.close()

    def state(self) -> dict:
        p, left = self.ingest.progress(), self.enrich.left()
        libs = []
        counts = db.memo("counts", lambda: {r[0]: (r[1], r[2]) for r in db.rows("SELECT library, COUNT(*), SUM(thumb_v<?) FROM images WHERE missing=0 GROUP BY library", (config.THUMB_V,))})
        for r in db.rows("SELECT * FROM libraries ORDER BY added"):
            n = counts.get(r["id"], (0, 0))
            libs.append({"id": r["id"], "name": r["name"], "path": r["path"], "kind": r["kind"], "label": r["label"], "online": bool(r["online"]),
                         "scanned": r["scanned"], "error": r["error"], "count": n[0], "left": n[1] or 0, "scanning": r["id"] in self.ingest.scanning})
        models = [{"id": k, "installed": infer.installed(k), "title": m["title"], "by": m["by"], "license": m["license"], "purpose": m["purpose"],
                   "bytes": m["bytes"], "source": f"huggingface.co/{m['repo']}", "optional": m.get("optional", False)} for k, m in infer.MODELS.items()]
        return {
            "version": __version__, "libraries": libs, "index": p, "understand": left | {"seen": bool(self.enrich.vec.row.get("image"))},
            "models": {"list": models, "dest": str(config.MODELS), "state": self.engine.state, "mode": self.engine.mode, "error": self.engine.error,
                       "info": self.engine.info, "download": self.setup.state, "runtime": infer.RUNTIME, "available": self.engine.available, "idle": self.engine.idle},
            "favorites": db.one("SELECT COUNT(*) FROM user.favorites WHERE cid IN (SELECT cid FROM images WHERE missing=0)")[0],
            "data": str(config.DATA), "ui": json.loads(db.setting("ui", "{}")),
        }


core: Core | None = None


@asynccontextmanager
async def lifespan(app):
    global core
    core = Core()
    core.bus.loop = asyncio.get_running_loop()
    core.quit = app.state.quit
    core.start()
    watch = asyncio.create_task(_leave_when_alone())
    yield
    watch.cancel()
    await asyncio.to_thread(core.close)


async def _leave_when_alone():
    """With its window closed and nothing left to do, IRIS ends by itself instead of lingering unseen."""
    while True:
        await asyncio.sleep(5)
        b = core.bus
        if b.had_client and not b.clients and time.time() - b.last_client > 90 and os.environ.get("IRIS_STAY") != "1":
            if await asyncio.to_thread(db.setting, "linger", "0") == "1":
                continue
            p, u = await asyncio.to_thread(core.ingest.progress), await asyncio.to_thread(core.enrich.left)
            busy = (p["pixels_left"] or p["meta_left"]) and not p["paused"] or (core.engine.available and not u["paused"] and u["images"])
            if not busy or time.time() - b.last_client > 3600:
                core.quit()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.state.quit = lambda: None


class Guard:
    """Only this machine, only by its loopback name (no DNS rebinding), and changes only from IRIS's own page."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        h = {k.decode("latin1"): v.decode("latin1") for k, v in scope["headers"]}
        host = h.get("host", "").rsplit(":", 1)[0]
        origin = h.get("origin")
        ok = host in ("127.0.0.1", "localhost") and (not origin or origin.split("://")[-1] == h.get("host")) and h.get("sec-fetch-site", "same-origin") in ("same-origin", "none")
        if ok and scope["method"] not in ("GET", "HEAD"):
            ok = h.get("x-iris") == "1"
        if not ok:
            return await Response("Not allowed", 403)(scope, receive, send)

        async def guarded(m):
            if m["type"] == "http.response.start":
                m["headers"] = [*m["headers"], (b"x-content-type-options", b"nosniff"), (b"cross-origin-resource-policy", b"same-origin"), (b"referrer-policy", b"no-referrer"),
                                (b"content-security-policy", b"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")]
            await send(m)
        await self.app(scope, receive, guarded)


app.add_middleware(Guard)


@app.exception_handler(ValueError)
def _said_no(_: Request, e: ValueError):
    return JSONResponse({"error": str(e)}, 400)


@app.exception_handler(KeyError)
def _gone(_: Request, e: KeyError):
    return JSONResponse({"error": "That picture is no longer in the index."}, 404)


# ---- state and events -------------------------------------------------------------------------------------------------

class Out(Response):
    media_type = "application/json"

    def render(self, content) -> bytes:
        return json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")


@app.get("/api/state")
def state():
    return core.state()


@app.get("/api/health")
def health():
    return {"iris": __version__}


@app.get("/api/events")
async def events():
    return StreamingResponse(core.bus.stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@app.get("/api/usage")
def usage():
    """Measured, on request: memory and disk IRIS takes."""
    me = psutil.Process()
    kids = me.children(recursive=True)
    size = lambda p: sum(f.stat().st_size for f in p.rglob("*") if f.is_file())  # noqa: E731
    vram = core.engine.submit("stats", None, 0).result(10)["vram"] if core.engine.warm else 0
    return {"ram": me.memory_info().rss, "model_ram": sum(k.memory_info().rss for k in kids), "vram": vram, "thumbs": size(config.CACHE),
            "index": sum(f.stat().st_size for f in config.DATA.glob("index.db*")), "annotations": config.ANNOTATIONS_DB.stat().st_size}


# ---- finding ------------------------------------------------------------------------------------------------------------

@app.post("/api/search")
def search(b: dict = Body(...)):
    try:
        # written out here: the framework's own conversion looks at each of 40,000 numbers and takes longer than the search
        return Out(core.search.run(
            q=str(b.get("q", ""))[:4000], mode=b.get("mode", "all"), refs=[int(x) for x in b.get("refs", [])][:12], blend=min(1, max(0, float(b.get("blend", .5)))),
            sources=b.get("sources"), sort=b.get("sort", "new"), seed=int(b.get("seed", 0)), collapse=b.get("collapse", True), wait=min(120, float(b.get("wait", 0))),
            client=str(b.get("client", ""))[:40], seq=int(b.get("seq", 0)), offset=int(b.get("offset", 0)), limit=min(50000, int(b.get("limit", 20000))),
            expand=b.get("expand"), least=min(2000, int(b.get("least", 0)))))
    except Stale:
        return {"stale": True}


@app.get("/api/suggest")
def suggest(q: str = ""):
    return core.search.suggest(q[:400])


@app.get("/api/images/{i}")
def image(i: int):
    d = collect.details(i, core.ingest, core.enrich)
    if d is None:
        raise KeyError(i)
    return d


@app.get("/api/images/{i}/graph")
def graph(i: int):
    r = db.one("SELECT raw FROM images WHERE id=?", (i,))
    if not r or not r["raw"]:
        raise HTTPException(404)
    return Response(zlib.decompress(r["raw"]), media_type="application/json")


@app.get("/api/rediscover")
def rediscover(seed: int = 0):
    return collect.rediscover(core.enrich, seed)


@app.get("/api/problems")
def problems():
    return [dict(r) for r in db.rows("SELECT i.id,i.name,i.folder,i.error,l.name library FROM images i JOIN libraries l ON l.id=i.library WHERE i.missing=0 AND i.error IS NOT NULL ORDER BY i.mtime DESC LIMIT 300")]


# ---- pictures -------------------------------------------------------------------------------------------------------------

@app.get("/api/thumb/{i}/{size}")
def thumb(i: int, size: str):
    if size not in ("s", "m"):
        raise HTTPException(404)
    r = db.one("SELECT * FROM images WHERE id=?", (i,))
    if r is None:
        raise HTTPException(404)
    p = thumb_path(r["cid"], size) if r["cid"] and r["thumb_v"] >= config.THUMB_V else None
    if p is None or not p.exists():
        if p is not None and core.ingest.path(r):       # the cache was cleared
            with db.write() as c:
                c.execute("UPDATE images SET thumb_v=0 WHERE id=?", (i,))
            r = db.one("SELECT * FROM images WHERE id=?", (i,))
        cid = core.ingest.pixels(r) if not r["error"] else None
        if not cid:
            return Response(status_code=404, headers={"Cache-Control": "no-store"})
        p = thumb_path(cid, size)
    return FileResponse(p, media_type="image/jpeg" if size == "m" else "image/webp", headers=FOREVER)


def _original(i: int) -> tuple:
    """The file behind an id, only if it really lies inside a folder you added."""
    r = db.one("SELECT * FROM images WHERE id=?", (i,))
    root = r and core.ingest.roots.get(r["library"])
    if not root:
        raise HTTPException(404, "offline" if r else "unknown")
    real, base = os.path.realpath(os.path.join(root, r["rel"])), os.path.realpath(root)
    if os.path.commonpath([os.path.normcase(real), os.path.normcase(base)]) != os.path.normcase(base).rstrip("\\") and not os.path.normcase(real).startswith(os.path.normcase(base).rstrip("\\") + "\\"):
        raise HTTPException(403)
    if not os.path.isfile(volumes.long(real)):
        raise HTTPException(404, "missing")
    return r, volumes.long(real)


@app.get("/api/file/{i}")
def original(i: int):
    r, p = _original(i)
    return FileResponse(p, media_type=SHOWN.get(r["fmt"], "application/octet-stream"), headers={"Cache-Control": "private, max-age=3600"})


@app.post("/api/images/{i}/reveal")
def reveal(i: int):
    _, p = _original(i)
    subprocess.Popen(f'explorer.exe /select,"{p.removeprefix(chr(92) * 2 + "?" + chr(92))}"')
    return {}


@app.post("/api/visible")
def visible(ids: list[int] = Body(...)):
    core.ingest.visible = ids[:80]
    return {}


# ---- what you make of them ----------------------------------------------------------------------------------------------

def _done(what="changed"):
    core.bus.emit(what)
    return {}


@app.post("/api/favorite")
def favorite(b: dict = Body(...)):
    collect.favorite([int(x) for x in b["ids"]], bool(b["on"]), core.ingest)
    return {}


@app.post("/api/tag")
def tag(b: dict = Body(...)):
    if b.get("state") not in (None, "manual", "accepted", "dismissed"):
        raise ValueError("Unknown tag state.")
    collect.tag([int(x) for x in b["ids"]], b["tag"], b.get("state"), core.ingest)
    return {}


@app.get("/api/tags")
def tags(q: str = ""):
    return collect.all_tags(core.search, q)


@app.post("/api/tag-rule")
def tag_rule(b: dict = Body(...)):
    collect.rule(b["tag"], b.get("target"), b.get("pinned"), b.get("hidden"))
    return _done()


@app.post("/api/stack")
def stack(b: dict = Body(...)):
    r = db.one("SELECT cid FROM images WHERE id=?", (int(b["id"]),))
    if not r or not r["cid"]:
        raise ValueError("This picture isn't processed yet.")
    if b["do"] == "cover":
        mates = core.enrich.stacks.get(core.enrich.stack_of.get(int(b["id"])), [])
        cids = [x[0] for x in db.rows(f"SELECT DISTINCT cid FROM images WHERE id IN ({','.join(map(str, mates)) or 0})")]
        with db.write() as c:
            c.executemany("DELETE FROM user.covers WHERE cid=?", [(x,) for x in cids])
            c.execute("INSERT OR REPLACE INTO user.covers VALUES(?,?)", (r["cid"], time.time()))
    else:
        with db.write() as c:
            if b["do"] == "ungroup":
                c.execute("INSERT OR REPLACE INTO user.ungrouped VALUES(?,?)", (r["cid"], time.time()))
            elif b["do"] == "regroup":
                c.execute("DELETE FROM user.ungrouped WHERE cid=?", (r["cid"],))
        core.enrich.restack()
    return _done()


@app.get("/api/collections")
def collections():
    return collect.collections(core.search)


@app.post("/api/collections")
def save_collection(b: dict = Body(...)):
    return {"id": collect.save_collection(b.get("name", ""), b.get("state") or {}, b.get("id"))}


@app.delete("/api/collections/{i}")
def drop_collection(i: int):
    with db.write() as c:
        c.execute("DELETE FROM user.collections WHERE id=?", (i,))
    return {}


# ---- libraries, indexing, models ------------------------------------------------------------------------------------------

@app.get("/api/places")
def places():
    """Drives and shares that are connected now, as starting points for adding a folder."""
    return [{k: v[k] for k in ("root", "kind", "label")} for v in volumes.overview()]


_picking = threading.Lock()


@app.post("/api/libraries/pick")
def pick():
    if not _picking.acquire(blocking=False):
        raise ValueError("The folder dialog is already open.")
    try:
        paths = volumes.pick_folders()
    finally:
        _picking.release()
    return _add(paths)


def _add(paths):
    added, errors = [], []
    for p in paths:
        try:
            added.append(core.ingest.add(p))
        except (ValueError, OSError) as e:
            errors.append(f"{p}: {e}" if len(paths) > 1 else str(e))
    core.bus.emit("reset") if added else None
    return {"added": added, "errors": errors}


@app.post("/api/libraries")
def add_library(b: dict = Body(...)):
    r = _add([str(b["path"])])
    if r["errors"]:
        raise ValueError(r["errors"][0])
    return r


@app.delete("/api/libraries/{i}")
def remove_library(i: int):
    core.ingest.remove(i)
    core.enrich.dirty.set()
    return {}


@app.post("/api/rescan")
def rescan(b: dict = Body({})):
    for i in [int(b["id"])] if b.get("id") else list(core.ingest.roots):
        core.ingest._spawn_scan(i, force=bool(b.get("force", True)))
    return {}


@app.post("/api/pause")
def pause(b: dict = Body(...)):
    if "index" in b:
        core.ingest.pause(bool(b["index"]))
    if "understand" in b:
        core.enrich.pause(bool(b["understand"]))
    return {}


@app.post("/api/models/download")
def download(b: dict = Body(...)):
    names = [n for n in b.get("names", []) if n in infer.MODELS]
    core.setup.start(names)
    return {}


@app.post("/api/models/cancel")
def cancel():
    core.setup.cancel.set()
    return {}


@app.post("/api/models/runtime")
def add_runtime():
    """Closes IRIS and lets the setup window add the libraries the models need. It opens IRIS again when it is done."""
    if infer.RUNTIME:
        raise ValueError("The libraries are already installed.")
    script = config.ROOT / "setup" / "setup.ps1"
    if not script.is_file() or not (config.ROOT / "runtime").is_dir():
        raise ValueError("This copy of IRIS was not installed by its own setup.")
    subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script), "-Mode", "auto", "-Wait", str(os.getpid()), "-Open"],
                     cwd=config.ROOT, creationflags=subprocess.CREATE_NEW_CONSOLE, close_fds=True)
    return quit_app()


@app.post("/api/models/release")
def release():
    core.engine.release()
    return {}


@app.post("/api/settings")
def settings(b: dict = Body(...)):
    if "ui" in b:
        db.set_setting("ui", json.dumps({**json.loads(db.setting("ui", "{}")), **b["ui"]}))
    if b.get("engine") in ("auto", "cpu", "off"):
        db.set_setting("engine", b["engine"])
        core.engine.set_mode(b["engine"])
    if "idle" in b:
        core.engine.idle = max(0, int(b["idle"]))
        db.set_setting("idle", core.engine.idle)
    if "linger" in b:
        db.set_setting("linger", int(bool(b["linger"])))
    return {}


@app.post("/api/quit")
def quit_app():
    core.bus.emit("bye")
    threading.Timer(.3, core.quit).start()
    return {}


class Web(StaticFiles):
    async def get_response(self, path, scope):
        r = await super().get_response(path, scope)
        r.headers["Cache-Control"] = "max-age=31536000, immutable" if path.endswith(".woff2") else "no-cache"
        return r


app.mount("/", Web(directory=Path(config.WEB), html=True))
