"""Finds files, reads them once, keeps up with changes, and survives drives that come and go.

There is no job queue on disk: what is left to do always follows from the index itself (parser version,
pixel version, vectors present), so a restart simply carries on.
"""
import json
import logging
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from PIL import UnidentifiedImageError
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from . import config, db, meta, pixels, volumes
from .text import fold, norm_name

log = logging.getLogger("iris")
SKIP_DIRS = {"$recycle.bin", "system volume information", ".git", "node_modules", "@eadir", "#recycle", ".thumbnails"}
SETTLE = 1.5          # seconds a new file must be quiet before it is read
RETRY = (2, 5, 15, 60, 300)
BROKEN = (UnidentifiedImageError, ValueError, SyntaxError, EOFError)


def is_image(name: str) -> bool:
    return os.path.splitext(name)[1].lower() in config.EXTS and not name.startswith("._")


def _own(path: str) -> bool:
    """IRIS's previews and libraries, when someone adds the folder or drive that IRIS itself is in."""
    p = os.path.normcase(path) + os.sep
    return any(p.startswith(os.path.normcase(str(d)) + os.sep) for d in (config.DATA, config.MODELS, config.ROOT / "runtime"))


def walk(root: str):
    """(relative path, size, mtime) of every image. Raises OSError if the root itself cannot be listed,
    and yields ('!', dir, None) for a folder that could not be, so its files are not taken for deleted."""
    stack = [""]
    while stack:
        rel = stack.pop()
        try:
            entries = list(os.scandir(volumes.long(os.path.join(root, rel) if rel else root)))
        except OSError:
            if not rel:
                raise
            yield "!", rel, None
            continue
        for e in entries:
            try:
                r = os.path.join(rel, e.name) if rel else e.name
                if e.is_dir(follow_symlinks=False):
                    reparse = getattr(e.stat(follow_symlinks=False), "st_file_attributes", 0) & 0x400
                    if e.name.lower() not in SKIP_DIRS and not reparse and not _own(os.path.join(root, r)):
                        stack.append(r)
                elif is_image(e.name):
                    s = e.stat()
                    yield r, s.st_size, s.st_mtime
            except OSError:
                continue


def _same(row, size, mtime) -> bool:
    return row["size"] == size and abs(row["mtime"] - mtime) <= .01


class Ingest:
    def __init__(self, bus):
        self.bus = bus
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.altered = threading.Event()   # something stacks may depend on has changed
        self.paused = db.setting("pause_index") == "1"
        self.roots: dict[int, str | None] = {}
        self.scanning: dict[int, dict] = {}
        self.locks: dict[int, threading.Lock] = {}
        self.watch: dict[int, Observer] = {}
        self.pending: dict[tuple[int, str], float] = {}
        self.plock = threading.Lock()
        self.visible: list[int] = []
        self.known = {v["serial"] for v in volumes.overview() if v["serial"]}
        self.processed = 0
        workers = max(2, min(4, (os.cpu_count() or 4) // 2))   # measured: more only fight over the interpreter
        self.pool = ThreadPoolExecutor(workers, "iris-pixels")
        self.slow_pool = ThreadPoolExecutor(2, "iris-slow")   # one slow NAS must not hold up a fast disk
        self.claims: dict[int, threading.Lock] = {}
        self.threads = [threading.Thread(target=f, name=f.__name__, daemon=True) for f in (self._mounts, self._events, self._work)]

    def start(self):
        for t in self.threads:
            t.start()

    def shutdown(self):
        self.stop.set()
        self.wake.set()
        for o in list(self.watch.values()):
            o.stop()
        self.pool.shutdown(wait=True, cancel_futures=True)
        self.slow_pool.shutdown(wait=False, cancel_futures=True)
        for t in self.threads:
            t.join(3)

    # ---- libraries ----------------------------------------------------------------------------------

    def add(self, path: str) -> dict:
        path = os.path.expandvars(path.strip().strip('"'))
        if len(path) == 2 and path[1] == ":":
            path += "\\"
        if not os.path.isabs(path):
            raise ValueError("Type the whole path, such as D:\\Art or \\\\nas\\pictures.")
        path = os.path.abspath(path)
        if not volumes.isdir(path):
            raise ValueError("IRIS can't open that share. Open it once in File Explorer so Windows signs in, then try again."
                             if path.startswith("\\\\") else "That folder doesn't exist or can't be opened.")
        if _own(path):
            raise ValueError("That is IRIS's own cache folder.")
        d = volumes.describe(path)
        mine = os.path.normcase(d["path"]).rstrip("\\/")
        for r in db.rows("SELECT * FROM libraries"):
            other = os.path.normcase(self.roots.get(r["id"]) or r["path"]).rstrip("\\/")
            if mine == other or mine.startswith(other + os.sep):
                raise ValueError(f"“{r['name']}” already covers this folder.")
            if other.startswith(mine + os.sep):
                raise ValueError(f"This folder contains “{r['name']}”, which is already in IRIS. Remove that one first to add the parent.")
        name = os.path.basename(d["path"].rstrip("\\/")) or d["label"] or d["path"]
        with db.write() as c:
            i = c.execute("INSERT INTO libraries(name,kind,path,volume,label,rel_root,added) VALUES(?,?,?,?,?,?,?)",
                          (name, d["kind"], d["path"], d["volume"], d["label"], d["rel_root"], time.time())).lastrowid
        self.roots[i] = d["path"]
        self._attach(i)
        return {"id": i, "name": name}

    def remove(self, lib: int):
        """Forgets a library: its index, previews and vectors. Its files, and everything you made of them, stay."""
        self._detach(lib)
        self.roots.pop(lib, None)
        with db.write() as c:
            mine = c.execute("SELECT DISTINCT cid, text_key FROM images WHERE library=?", (lib,)).fetchall()
            c.execute("DELETE FROM fts WHERE rowid IN (SELECT id FROM images WHERE library=?)", (lib,))
            c.execute("DELETE FROM images WHERE library=?", (lib,))
            c.execute("DELETE FROM libraries WHERE id=?", (lib,))
            cids = [k for k in {r["cid"] for r in mine if r["cid"]} if not c.execute("SELECT 1 FROM images WHERE cid=? LIMIT 1", (k,)).fetchone()]
            texts = [k for k in {r["text_key"] for r in mine if r["text_key"]} if not c.execute("SELECT 1 FROM images WHERE text_key=? LIMIT 1", (k,)).fetchone()]
            c.execute("CREATE TEMP TABLE IF NOT EXISTS gone(key TEXT PRIMARY KEY)")
            c.executemany("INSERT OR IGNORE INTO temp.gone VALUES(?)", [(k,) for k in cids + texts])
            for table in ("vectors", "auto_tags", "concepts", "done"):
                c.execute(f"DELETE FROM {table} WHERE key IN (SELECT key FROM temp.gone)")
            c.execute("DELETE FROM temp.gone")
        self.bus.emit("reset")
        threading.Thread(target=self._sweep, args=(cids,), daemon=True, name="iris-sweep").start()

    @staticmethod
    def _sweep(cids):
        for k in cids:
            for size in pixels.KIND:
                pixels.thumb_path(k, size).unlink(missing_ok=True)

    def path(self, row) -> str | None:
        root = self.roots.get(row["library"])
        return os.path.join(root, row["rel"]) if root else None

    def _spawn_scan(self, lib: int, **kw):
        threading.Thread(target=self.scan, args=(lib,), kwargs=kw, daemon=True, name=f"scan-{lib}").start()

    def _attach(self, lib: int):
        self._spawn_scan(lib)
        root = self.roots.get(lib)
        if root and lib not in self.watch:
            try:
                o = Observer()
                o.schedule(_Handler(self, lib), root, recursive=True)
                o.start()
                self.watch[lib] = o
            except OSError as e:  # some shares cannot notify; the periodic look in _mounts covers them
                log.info("no change events for library %s: %s", lib, e)

    def _detach(self, lib: int):
        o = self.watch.pop(lib, None)
        if o:
            o.stop()

    def _mounts(self):
        """Follows drives and shares. Runs apart because an absent NAS can block a call for many seconds."""
        looked: dict[int, float] = {}
        first = True
        while not self.stop.is_set():
            try:
                for r in db.rows("SELECT * FROM libraries"):
                    self._mount(r, looked, first)
                self._new_drives()
            except Exception:  # noqa: BLE001 - this thread must outlive any odd drive
                log.exception("drive check failed")
            first = False
            self.stop.wait(3)

    def _mount(self, r, looked, first):
        lib, root, was = r["id"], volumes.resolve(r), self.roots.get(r["id"])
        if root != was or first or bool(root) != bool(r["online"]):
            self.roots[lib] = root
            with db.write() as c:
                c.execute("UPDATE libraries SET online=?, path=COALESCE(?,path) WHERE id=?", (int(bool(root)), root, lib))
            self._detach(lib)
            if root:
                self._attach(lib)
                looked[lib] = time.time()
            if not first:
                self.bus.emit("library", {"id": lib, "name": r["name"], "online": bool(root)})
        elif root:
            # change events over SMB and on some USB bridges get lost, so look again now and then
            every = {"network": 90, "removable": 120}.get(r["kind"], 900)
            if time.time() - looked.setdefault(lib, time.time()) > every:
                looked[lib] = time.time()
                self._spawn_scan(lib, quiet=True)

    def _new_drives(self):
        now = volumes.overview()
        covered = {r["volume"] for r in db.rows("SELECT volume FROM libraries")}
        for v in now:
            if v["serial"] and v["serial"] not in self.known and v["serial"] not in covered:
                self.bus.emit("drive", {"root": v["root"], "label": v["label"] or v["root"], "kind": v["kind"]})
        self.known = {v["serial"] for v in now if v["serial"]}

    # ---- scanning -----------------------------------------------------------------------------------

    def scan(self, lib: int, quiet: bool = False, force: bool = False):
        lock = self.locks.setdefault(lib, threading.Lock())
        if not lock.acquire(blocking=False):
            return
        try:
            root = self.roots.get(lib)
            if root:
                if not quiet:
                    self.scanning[lib] = {"found": 0}
                self._scan(lib, root, force)
        except RuntimeError:
            pass  # shutting down
        finally:
            self.scanning.pop(lib, None)
            lock.release()
            self.bus.emit("progress")
            self.wake.set()

    def _scan(self, lib, root, force):
        if force:
            with db.write() as c:
                c.execute("UPDATE images SET meta_v=0, tries=0, retry_at=0 WHERE library=?", (lib,))
                c.execute("UPDATE images SET thumb_v=0, error=NULL WHERE library=? AND error IS NOT NULL", (lib,))
        known = {r["rel"]: r for r in db.rows("SELECT id,rel,size,mtime,missing FROM images WHERE library=?", (lib,))}
        seen, fresh, unread = set(), [], []
        try:
            for rel, size, mtime in walk(root):
                if self.stop.is_set():
                    return
                if rel == "!":
                    unread.append(size + os.sep)
                    continue
                seen.add(rel)
                k = known.get(rel)
                if k is None or k["missing"] or not _same(k, size, mtime):
                    fresh.append((rel, size, mtime))
                if lib in self.scanning:
                    self.scanning[lib]["found"] = len(seen)
                if len(fresh) >= 400 and not known:   # first scan: show things while still walking
                    self._store(lib, fresh, {}, [])
                    fresh = []
        except OSError as e:
            log.info("scan of library %s stopped: %s", lib, e)
            return  # the drive went away mid-walk; nothing may be concluded from what was not seen
        gone = [r for rel, r in known.items() if rel not in seen and not r["missing"] and not any(rel.startswith(u) for u in unread)]
        if gone and not volumes.isdir(root):
            return
        self._store(lib, fresh, known, gone)
        with db.write() as c:
            c.execute("UPDATE libraries SET scanned=?, error=? WHERE id=?",
                      (time.time(), f"{len(unread)} folders could not be opened" if unread else None, lib))

    def _store(self, lib, fresh, known, gone):
        if not fresh and not gone:
            return
        # A file that vanished here and one that appeared there with the same size and time is a move:
        # the row keeps its id, so favorites, vectors and thumbnails need no work at all.
        absent = {}
        now = time.time()
        with db.write() as c:
            away = list(gone) + c.execute("SELECT id,size,mtime,rel FROM images WHERE missing=1").fetchall()
            for r in away:
                absent.setdefault((r["size"], round(r["mtime"], 2)), {})[r["id"]] = r
            moved = set()
            for rel, size, mtime in fresh:
                folder, name = os.path.split(rel)
                k = known.get(rel) or c.execute("SELECT id,size,mtime,missing FROM images WHERE library=? AND rel=?", (lib, rel)).fetchone()
                if k is not None:
                    again = "" if _same(k, size, mtime) else ",meta_v=0,thumb_v=0,error=NULL,tries=0,retry_at=0"
                    c.execute(f"UPDATE images SET size=?,mtime=?,missing=0{again} WHERE id=?", (size, mtime, k["id"]))
                    continue
                twins = absent.get((size, round(mtime, 2)), {})
                if len(twins) > 1:
                    twins = {i: t for i, t in twins.items() if os.path.basename(t["rel"]) == name}
                if len(twins) == 1:
                    i = next(iter(twins))
                    absent[(size, round(mtime, 2))].pop(i)
                    moved.add(i)
                    c.execute("UPDATE images SET library=?,rel=?,name=?,folder=?,folder_f=?,missing=0 WHERE id=?",
                              (lib, rel, name, folder, fold(folder), i))
                    c.execute("UPDATE fts SET name=? WHERE rowid=?", (fold(name), i))
                    continue
                c.execute("INSERT INTO images(library,rel,name,folder,folder_f,size,mtime,first_seen,retry_at) VALUES(?,?,?,?,?,?,?,?,?)",
                          (lib, rel, name, folder, fold(folder), size, mtime, now, now + SETTLE if now - mtime < 10 else 0))
            lost = [(g["id"],) for g in gone if g["id"] not in moved]
            c.executemany("UPDATE images SET missing=1 WHERE id=?", lost)
        self.altered.set()
        self.bus.emit("changed")
        self.wake.set()

    def touch(self, lib: int, path: str):
        if _own(path):
            return
        with self.plock:
            self.pending[(lib, path)] = time.monotonic()

    def _events(self):
        """Debounced file events: a burst of writes becomes one look at the file."""
        while not self.stop.wait(.4):
            try:
                self._flush_events()
            except RuntimeError:
                return
            except Exception:  # noqa: BLE001
                log.exception("file events failed")

    def _flush_events(self):
        t = time.monotonic()
        with self.plock:
            if len(self.pending) > 3000:   # a whole tree moved: one scan is cheaper than thousands of looks
                libs, self.pending = {k[0] for k in self.pending}, {}
                for lib in libs:
                    self._spawn_scan(lib)
            ready = [k for k, at in self.pending.items() if t - at > .8]
            for k in ready:
                del self.pending[k]
        by: dict[int, tuple[list, dict, list]] = {}
        for lib, path in ready:
            root = self.roots.get(lib)
            if not root:
                continue
            rel = os.path.relpath(path, root)
            row = db.one("SELECT id,rel,size,mtime,missing FROM images WHERE library=? AND rel=?", (lib, rel))
            fresh, known, gone = by.setdefault(lib, ([], {}, []))
            try:
                s = os.stat(volumes.long(path))
            except FileNotFoundError:
                if row and not row["missing"]:
                    gone.append(row)
                continue
            except OSError:
                self.touch(lib, path)
                continue
            if not s.st_size or (row and not row["missing"] and _same(row, s.st_size, s.st_mtime)):
                continue
            fresh.append((rel, s.st_size, s.st_mtime))
            if row:
                known[rel] = row
        for lib, (fresh, known, gone) in by.items():
            if gone and not volumes.isdir(self.roots.get(lib) or ""):
                gone = []
            self._store(lib, fresh, known, gone)

    # ---- reading files ------------------------------------------------------------------------------

    def _work(self):
        """Metadata first because it is cheap, then pixels; what is on screen always goes ahead."""
        while not self.stop.is_set():
            try:
                if self.paused or not self._step():
                    self.wake.wait(1.0)
                    self.wake.clear()
            except RuntimeError:
                return
            except Exception:  # noqa: BLE001
                log.exception("ingest step failed")
                self.stop.wait(2)

    def _step(self) -> bool:
        live = [i for i, r in self.roots.items() if r]
        if not live:
            return False
        q = f"library IN ({','.join(map(str, live))}) AND missing=0 AND retry_at<=?"
        now = time.time()
        batch = db.rows(f"SELECT * FROM images WHERE meta_v<? AND {q} ORDER BY mtime DESC LIMIT 200", (config.PARSER_V, now))
        if batch:
            by = {}
            for r in batch:
                by.setdefault(r["library"], []).append(r)
            self._run(self._meta_batch, [v[i:i + 25] for v in by.values() for i in range(0, len(v), 25)])
        else:
            vis = ",".join(str(int(v)) for v in self.visible[:80]) or "0"
            batch = db.rows(f"SELECT * FROM images WHERE thumb_v<? AND {q} ORDER BY id IN ({vis}) DESC, mtime DESC LIMIT 96", (config.THUMB_V, now))
            if not batch:
                return False
            self._run(self.pixels, batch)
            self.bus.emit("work")
        self.altered.set()
        self.bus.emit("changed")
        self.bus.emit("progress")
        return True

    def _run(self, fn, items):
        slow = {r["id"] for r in db.rows("SELECT id FROM libraries WHERE kind!='local'")}
        futures = []
        for it in items:
            lib = (it[0] if isinstance(it, list) else it)["library"]
            futures.append((self.slow_pool if lib in slow else self.pool).submit(fn, it))
        for f in futures:
            try:
                f.result()
            except RuntimeError:
                raise
            except Exception:  # noqa: BLE001 - one file never stops the rest
                log.exception("ingest task failed")

    def _fail(self, row, e, permanent):
        n = row["tries"] + 1
        msg = str(e)[:300] or type(e).__name__
        with db.write() as c:
            if (permanent and time.time() - row["mtime"] > 20) or n > len(RETRY):
                c.execute("UPDATE images SET error=?, tries=?, meta_v=?, thumb_v=? WHERE id=?", (msg, n, config.PARSER_V, config.THUMB_V, row["id"]))
            else:  # still being written, locked, or the drive hiccuped
                c.execute("UPDATE images SET tries=?, retry_at=? WHERE id=?", (n, time.time() + RETRY[min(n, len(RETRY)) - 1], row["id"]))

    def _meta_batch(self, batch):
        done = []
        for row in batch:
            p = self.path(row)
            if not p or self.stop.is_set():
                continue
            try:
                done.append((row, meta.read(volumes.long(p), os.path.splitext(row["name"])[0])))
            except BROKEN as e:
                self._fail(row, "Not a readable image" if isinstance(e, UnidentifiedImageError) else e, True)
            except FileNotFoundError:
                if volumes.isdir(self.roots.get(row["library"]) or ""):
                    with db.write() as c:
                        c.execute("UPDATE images SET missing=1 WHERE id=?", (row["id"],))
            except OSError as e:
                self._fail(row, e, False)
        if done:
            with db.write() as c:
                for row, r in done:
                    store_meta(c, row["id"], row["name"], r)

    def pixels(self, row) -> str | None:
        """Hash, thumbnails and palette of one image. A second caller for the same image waits for the first."""
        with self.claims.setdefault(row["id"], threading.Lock()):
            try:
                return self._pixels(row["id"])
            finally:
                self.claims.pop(row["id"], None)

    def _pixels(self, i: int) -> str | None:
        row = db.one("SELECT * FROM images WHERE id=?", (i,))
        if row is None or row["thumb_v"] >= config.THUMB_V:
            return row and row["cid"]
        p = self.path(row)
        if not p:
            return None
        try:
            r = pixels.process(volumes.long(p))
        except FileNotFoundError:
            return None
        except BROKEN as e:
            self._fail(row, e, True)
            return None
        except OSError as e:
            # Pillow reports truncated data as a plain OSError; a real I/O problem has an errno
            self._fail(row, e, e.errno is None)
            return None
        with db.write() as c:
            if not row["cid"]:
                # moved and re-stamped: same bytes as a row whose file is gone, which this one replaces
                old = c.execute("SELECT id, first_seen FROM images WHERE cid=? AND missing=1 AND id!=?", (r["cid"], i)).fetchone()
                if old:
                    c.execute("DELETE FROM fts WHERE rowid=?", (old["id"],))
                    c.execute("DELETE FROM images WHERE id=?", (old["id"],))
                    c.execute("UPDATE images SET first_seen=? WHERE id=?", (old["first_seen"], i))
            c.execute("UPDATE images SET cid=?,pixel=?,phash=?,palette=?,color=?,thumb_v=?,error=NULL,tries=0 WHERE id=?",
                      (r["cid"], r["pixel"], r["phash"], json.dumps(r["palette"]), r["color"], config.THUMB_V, i))
            c.execute("DELETE FROM auto_tags WHERE key=? AND source='palette'", (r["cid"],))
            c.executemany("INSERT OR REPLACE INTO auto_tags VALUES(?,?,?,?,?,?)",
                          [(r["cid"], n, "palette", "color", s, None) for n, s in pixels.color_names(r["palette"]).items()])
        self.processed += 1
        return r["cid"]

    # ---- state --------------------------------------------------------------------------------------

    def progress(self) -> dict:
        return {**db.memo("progress", self._progress), "paused": self.paused, "scanning": {k: v["found"] for k, v in list(self.scanning.items())}}

    def _progress(self) -> dict:
        r = db.one("SELECT COUNT(*) n, SUM(meta_v<?) meta, SUM(thumb_v<?) pixels, SUM(error IS NOT NULL) damaged,"
                   "SUM(prompt IS NOT NULL) prompts, SUM(source IS NOT NULL) sourced, SUM(raw IS NOT NULL) graphs FROM images WHERE missing=0",
                   (config.PARSER_V, config.THUMB_V))
        return {"total": r["n"], "meta_left": r["meta"] or 0, "pixels_left": r["pixels"] or 0, "damaged": r["damaged"] or 0,
                "with_prompt": r["prompts"] or 0, "with_source": r["sourced"] or 0, "with_graph": r["graphs"] or 0,
                "paused": self.paused, "scanning": {k: v["found"] for k, v in list(self.scanning.items())}}

    def pause(self, on: bool):
        self.paused = on
        db.set_setting("pause_index", int(on))
        self.wake.set()
        self.bus.emit("progress")


def int64(v):
    """ComfyUI seeds run to 2**64-1 and SQLite integers do not, so the same bits are stored."""
    if v is None or not -(1 << 63) <= v < 1 << 64:
        return None
    return v - (1 << 64) if v >= 1 << 63 else v


def store_meta(c, i: int, name: str, r: dict):
    m, d = r["meta"], meta.derive(r["meta"])
    rest = {k: v for k, v in m.items() if k not in ("prompt", "negative") and v not in (None, [], "")}
    c.execute("UPDATE images SET w=?,h=?,fmt=?,source=?,prompt=?,negative=?,text_key=?,meta=?,raw=?,model=?,seed=?,steps=?,cfg=?,"
              "sampler=?,scheduler=?,recipe=?,meta_v=?,tries=0,retry_at=0 WHERE id=?",
              (r["w"], r["h"], r["fmt"], r["source"], m.get("prompt"), m.get("negative"), d["text_key"],
               json.dumps(rest, ensure_ascii=False), r["raw"], m.get("model"), int64(m.get("seed")), m.get("steps"),
               m.get("cfg"), m.get("sampler"), m.get("scheduler"), d["recipe"], config.PARSER_V, i))
    c.execute("DELETE FROM facets WHERE image=?", (i,))
    c.executemany("INSERT INTO facets VALUES(?,?,?,?,?,?)", [(i, *f) for f in d["facets"]])
    c.execute("DELETE FROM fts WHERE rowid=?", (i,))
    names = " ".join(norm_name(f[1]) for f in d["facets"] if f[0] in ("model", "lora", "vae", "upscaler"))
    c.execute("INSERT INTO fts(rowid,name,prompt,negative,models,params) VALUES(?,?,?,?,?,?)",
              (i, fold(name), fold(m.get("prompt")), fold(m.get("negative")), names,
               fold(" ".join(str(m.get(k) or "") for k in ("seed", "sampler", "scheduler")))))


class _Handler(FileSystemEventHandler):
    def __init__(self, ingest, lib):
        self.i, self.lib = ingest, lib

    def _see(self, p, unsure=False):
        p = os.fsdecode(p) if p else ""
        if is_image(os.path.basename(p)):
            self.i.touch(self.lib, p)
        elif unsure and "." not in os.path.basename(p):  # Windows does not say whether a deleted name was a folder
            self.i._spawn_scan(self.lib, quiet=True)

    def on_created(self, e):
        self.i._spawn_scan(self.lib, quiet=True) if e.is_directory else self._see(e.src_path)

    def on_modified(self, e):
        if not e.is_directory:
            self._see(e.src_path)

    def on_deleted(self, e):
        self._see(e.src_path, True)

    def on_moved(self, e):
        if e.is_directory:
            self.i._spawn_scan(self.lib, quiet=True)
        else:
            self._see(e.src_path)
            self._see(e.dest_path)
