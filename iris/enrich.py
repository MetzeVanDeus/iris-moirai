"""Progressive understanding: vectors, tags from pixels, ideas from prompts, and stacks. Runs after things are already visible."""
import csv
import hashlib
import json
import logging
import re
import threading
import time
from pathlib import Path

import numpy as np

from . import config, db, infer
from .pixels import thumb_path
from .text import chunks, clean_prompt, fold

log = logging.getLogger("iris")
VOCAB = Path(__file__).with_name("vocab.json")
STATS = Path(__file__).with_name("vocab_stats.json")
TEMPLATES = ("{}", "an artwork showing {}")


# ---- ideas in prompts (UCE) -----------------------------------------------------------------------------------

_QUOTED = re.compile(r"[“\"]([^”\"]+)[”\"]")
_NOISE = re.compile(
    r"\b(titles?|queries|question|names?|surname|first|last|prefix|suffix|substring|string|letters?|digits?|numbers?|text|articles?|biograph\w*|wikipedia|"
    r"language|english|sentence|phrase|list|users?|people named|places?|entities|entity|works|topics about|companies|brand|sports?|teams?|"
    r"politic\w*|legislat\w*|software|website|discourse|vocabulary|creators|references? to|equipment|artists?|painters)\b", re.I)
_STOP = set(fold(w) for w in """
the a an and of in on with under above below top bottom left right side small large big tiny huge old new single one two three first second between behind front
background concept image images picture visual depict plate station mat epic word term name color colour various set series full high low long short deep hard soft
wide open close empty around through over into across along from by for at to is style detail detailed view scene art artwork work drawing print paper light dark
shape line surface texture movement appearance position direction quality size time day year style visual shadow surrounding thing object part half
smallness absence presence closeness emptiness quantity scale number counting exact exactly exactness instrument material people person water
""".split())
_RENAME = {"photographic practice": "photography", "film": "cinematic", "cinema": "cinematic", "films": "cinematic", "sea": "sea", "fungi": "mushrooms", "autumn": "autumn", "fall": "autumn",
           "painting": "painting", "ukiyo-e japanese art": "ukiyo-e", "ukiyo-e": "ukiyo-e", "science-fiction": "science fiction", "spaceflight": "space travel", "light": "light", "nighttime": "night",
           "trams": "tram", "lighthouses": "lighthouse", "hills": "hill", "dunes": "dunes", "engraving": "engraving", "botany": "botanical", "illustration": "illustration", "weather": "weather"}


def concept_tag(label: str, category: str, f1: float) -> str | None:
    """A UCE label as a tag a person would use, or None. 'The word “fox” and its variants' -> 'fox'."""
    if category == "language_structure" or f1 < .78:
        return None
    m = _QUOTED.search(label)
    if m and re.match(r"(the|mentions?|text|“|\"|forms?|occurrences?|words?)", label, re.I):
        s = m.group(1)
    else:
        s = re.sub(r"^(mentions? of|the (?:color|concept of|word|topic of)|content about|text about|depictions? of|descriptions? of)\s+(the )?(colou?rs? )?", "", label, flags=re.I)
        s = re.split(r"\s+(?:and|or|including|across|in|with|as|terms|equivalents|mentions|concepts)\b|[,/(:;]|\s[-–—]\s", s)[0]
        s = re.sub(r"[- ](related|themed|centered|focused|specific).*$|\s+(content|topics?|subjects?|themes?|imagery|practice|scenes?|locations?|geology)$", "", s, flags=re.I)
        if _NOISE.search(label) and category != "lexical":
            return None
    s = re.sub(r"\s+", " ", s).strip(" .’'").lower()
    s = _RENAME.get(s, s)
    if not re.fullmatch(r"[^\W\d_]{3,}(?:[ -][^\W\d_]{2,}){0,1}", s) or fold(s) in _STOP or _NOISE.search(s):
        return None
    return s


# Ideas worth a tag even when the prompt words them differently or in another language. Anything else must be in the prompt.
_IDEAS = set("""night rain snow winter autumn spring summer sunset sunrise dawn dusk morning evening storm fog wind sky cloud star moon sun space planet sea ocean beach coast lake river waterfall
underwater island mountain hill cliff canyon desert forest jungle tree flower garden field landscape cityscape city village street alley market bridge road harbor ruins castle tower temple church
cathedral mosque palace house cabin interior window door room library museum workshop kitchen cafe restaurant train tram car motorcycle bicycle boat ship airplane spaceship robot machine clock
cat dog fox wolf bear horse deer rabbit owl bird fish whale jellyfish turtle insect butterfly dragon monster ghost angel witch knight samurai warrior astronaut diver dancer musician queen king
portrait self-portrait face hands woman man child couple crowd fashion dress costume jewelry mask armor food fruit tea coffee bread glass ceramics porcelain textile embroidery paper wood stone marble gold silver
painting watercolor illustration engraving sculpture photography collage mosaic calligraphy ukiyo-e animation comic poster typography pattern abstract geometric surreal minimalism baroque renaissance gothic
art-nouveau art-deco impressionism cubism cyberpunk steampunk retro vintage nostalgia cinematic noir horror fantasy mythology fairy-tale science-fiction loneliness love melancholy peace joy dream solitude silence
smoke fire lava lightning neon fireworks lantern candle reflection shadow silhouette symmetry isometric macro bokeh festival music dance architecture astronomy botanical japan""".split())
_EMPTY = set("""hold rise cut dot fall set run turn lit warm cool soft pale empty tall open wear wearing look seen made still minimum impression composition atmosphere explore platform studio shot lens frame pot table roof
bark ridge stamp leaves drop grow walk stand sit read reading glow bright colorful colourful decorate pictures photos photo film style tones hue decade floor wall corner edge wide-angle carpet shelf jugs lamp
""".split())


def _stem(w: str) -> str:
    for end, put in (("ies", "y"), ("ves", "f"), ("sses", "ss"), ("ches", "ch"), ("shes", "sh"), ("s", ""), ("ing", ""), ("ed", "")):
        if w.endswith(end) and len(w) - len(end) >= 3 and not w.endswith("ss"):
            return w[:-len(end)] + put
    return w


def worthy(tags, prompt: str, known: dict[str, str]) -> list[str]:
    """Which ideas of one prompt become visible tags, in the wording the visual vocabulary uses. Precision first."""
    said = {_stem(w) for w in re.findall(r"[^\W\d_]+", fold(prompt))}
    out = []
    for t in tags:
        if t.startswith("named ") or t in _EMPTY:
            continue
        t = re.sub(r" colou?r$", "", t)
        stems = [_stem(w) for w in fold(t).split()]
        t = known.get(" ".join(stems), t)
        if t not in out and ("-".join(stems) in _IDEA_STEMS or all(w in said for w in stems)):
            out.append(t)
    return out


_IDEA_STEMS = {"-".join(_stem(w) for w in fold(i).split("-")) for i in _IDEAS}


class Concepts:
    def __init__(self):
        self.tag: dict[int, str] | None = None
        self.label: dict[int, str] = {}

    def load(self) -> dict[int, str]:
        if self.tag is None:
            d, tags, labels = config.MODELS / "uce-gemma", {}, {}
            with open(d / "fidelities.csv", encoding="utf-8", newline="") as f:
                f1 = {int(r["concept_id"]): float(r["f1"]) for r in csv.DictReader(f)}
            with open(d / "labels.csv", encoding="utf-8", newline="") as f:
                for r in csv.DictReader(f):
                    i = int(r["concept_id"])
                    t = concept_tag(r["label"], r["category"], f1.get(i, 0))
                    if t:
                        tags[i], labels[i] = t, r["label"]
            self.tag, self.label = tags, labels
        return self.tag


# ---- vectors in memory ------------------------------------------------------------------------------------------

class Vectors:
    """All vectors of the current space, in RAM. An exact scan of 100,000 × 768 takes tens of milliseconds, so there is no
    approximate index to keep in step or to distrust."""

    def __init__(self):
        self.lock, self.space = threading.Lock(), None
        self.row: dict[str, dict[str, int]] = {}
        self.mat: dict[str, np.ndarray] = {}
        self.n: dict[str, int] = {}

    def load(self, space):
        with self.lock:
            self.space = space
            for kind in ("image", "prompt"):
                rs = db.rows("SELECT key, vec FROM vectors WHERE space=? AND kind=?", (space, kind))
                self.row[kind] = {r["key"]: i for i, r in enumerate(rs)}
                self.n[kind] = len(rs)
                m = np.empty((max(1024, int(len(rs) * 1.3)), 768), np.float32)
                for i, r in enumerate(rs):
                    m[i] = np.frombuffer(r["vec"], np.float16)
                self.mat[kind] = m

    def add(self, kind, keys, vecs):
        with db.write() as c:
            c.executemany("INSERT OR REPLACE INTO vectors VALUES(?,?,?,?)",
                          [(k, kind, self.space, v.astype(np.float16).tobytes()) for k, v in zip(keys, vecs)])
        with self.lock:
            for k, v in zip(keys, vecs):
                i = self.row[kind].get(k)
                if i is None:
                    i = self.n[kind]
                    if i >= len(self.mat[kind]):
                        self.mat[kind] = np.concatenate([self.mat[kind], np.empty_like(self.mat[kind])])
                    self.n[kind] += 1
                self.mat[kind][i] = v
                self.row[kind][k] = i     # published only once the numbers are in place

    def get(self, kind, key):
        i = self.row.get(kind, {}).get(key)
        return None if i is None else self.mat[kind][i]

    def sims(self, kind, q) -> np.ndarray:
        n = self.n.get(kind, 0)
        return self.mat[kind][:n] @ q.astype(np.float32) if n else np.empty(0, np.float32)


# ---- tags from pixels -------------------------------------------------------------------------------------------

class Tagger:
    def __init__(self):
        raw = VOCAB.read_bytes()
        self.version = hashlib.blake2b(raw + str(config.VOCAB_V).encode(), digest_size=6).hexdigest()
        v = json.loads(raw)
        self.groups = {g: d["max"] for g, d in v.items() if g != "_"}
        self.tags = [(g, t, p) for g, d in v.items() if g != "_" for t, p in d["tags"].items()]
        self.phrases = [tpl.format(p) for _, _, p in self.tags for tpl in TEMPLATES]
        self.vec = None
        self.mean = self.std = None

    def ready(self, engine, space):
        if self.vec is not None and self.space == space:
            return
        key = f"vocab:{self.version}"
        r = db.one("SELECT vec FROM vectors WHERE space=? AND kind='vocab' AND key=?", (space, key))
        if r:
            v = np.frombuffer(r["vec"], np.float16).astype(np.float32).reshape(len(self.tags), -1)
        else:
            v = np.concatenate([engine.submit("label", self.phrases[i:i + 64], 4).result() for i in range(0, len(self.phrases), 64)])
            v = v.reshape(len(self.tags), len(TEMPLATES), -1).mean(1)
            v /= np.linalg.norm(v, axis=1, keepdims=True)
            with db.write() as c:
                c.execute("INSERT OR REPLACE INTO vectors VALUES(?,?,?,?)", (key, "vocab", space, v.astype(np.float16).tobytes()))
        self.vec, self.space, self.mean = v, space, None

    def calibrate(self, images: np.ndarray):
        """How strongly each phrase answers to pictures in general. Without this a few phrases win everywhere.
        Bundled reference numbers steady small libraries; from a few hundred images on, your own dominate."""
        s = images @ self.vec.T
        mean, std = s.mean(0) if len(s) else np.zeros(len(self.tags)), s.std(0) if len(s) > 1 else np.zeros(len(self.tags))
        try:
            ref = json.loads(STATS.read_text("utf-8"))
            ref = ref["tags"] if ref["space"] == self.space else {}
        except (OSError, ValueError, KeyError):
            ref = {}
        w = len(s) / (len(s) + 150)
        for i, (_, t, _) in enumerate(self.tags):
            if t in ref:
                mean[i], std[i] = w * mean[i] + (1 - w) * ref[t][0], w * std[i] + (1 - w) * ref[t][1]
        self.mean, self.std = mean, np.maximum(std, .008)

    def score(self, vecs: np.ndarray) -> list[list[tuple[str, str, float]]]:
        """(group, tag, strength) per image. Strength orders tags; it is not a probability and is never shown as one."""
        z = (vecs @ self.vec.T - self.mean) / self.std
        out = []
        for row in z:
            picks = []
            for g, limit in self.groups.items():
                idx = [i for i, t in enumerate(self.tags) if t[0] == g]
                order = sorted(idx, key=lambda i: -row[i])
                best = row[order[0]]
                bar = max({"subject": 1.95}.get(g, 2.0), best * .75)
                picks += [(g, self.tags[i][1], round(float(row[i]), 2)) for i in order[:limit] if row[i] >= bar]
            # the long tail is where the mistakes are: a tag must hold up beside the clearest one of its picture
            top = max((s for _, _, s in picks), default=0)
            out.append(sorted((p for p in picks if p[2] >= .5 * top), key=lambda p: -p[2])[:7])
        return out


# ---- stacks -----------------------------------------------------------------------------------------------------

def groups() -> tuple[dict[int, int], dict[int, list[int]], dict[int, str]]:
    """({image: stack}, {stack: images}, {image: why}). Three kinds of evidence, kept apart:
    'copy' same bytes or same pixels, 'near' almost the same picture, 'family' same prompt and model (inferred, not lineage)."""
    rs = db.rows("SELECT id,cid,pixel,phash,recipe,w,h,mtime FROM images WHERE missing=0 AND w IS NOT NULL ORDER BY mtime, id")
    apart = {r[0] for r in db.rows("SELECT cid FROM user.ungrouped")}
    parent = {r["id"]: r["id"] for r in rs}
    why: dict[int, str] = {}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def join(a, b, kind):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
        for i in (a, b):
            if why.get(i) != "copy" and not (why.get(i) == "near" and kind == "family"):
                why[i] = kind

    for col, kind in (("cid", "copy"), ("pixel", "copy"), ("recipe", "family")):
        first = {}
        for r in rs:
            k = r[col]
            if not k or (r["cid"] in apart and kind != "copy"):
                continue
            if k in first:
                join(first[k], r["id"], kind)
            else:
                first[k] = r["id"]
    ph = [r for r in rs if r["phash"] is not None and r["cid"] not in apart]
    if len(ph) > 1:
        h = np.array([r["phash"] for r in ph], np.int64).astype(np.uint64)
        ar = np.array([r["w"] / r["h"] for r in ph])
        for s in range(0, len(h), 512):
            d = np.bitwise_count(h[s:s + 512, None] ^ h[None, s:])
            a, b = np.nonzero(d <= 4)
            for i, j in zip(a + s, b + s):
                if i < j and abs(ar[i] - ar[j]) < .02:
                    join(ph[i]["id"], ph[j]["id"], "near")
    members: dict[int, list[int]] = {}
    for r in rs:
        members.setdefault(find(r["id"]), []).append(r["id"])
    members = {k: v for k, v in members.items() if len(v) > 1}
    return {i: k for k, v in members.items() for i in v}, members, why


# ---- the pipeline -----------------------------------------------------------------------------------------------

class Enrich:
    def __init__(self, bus, engine, ingest):
        self.idle = None
        self.bus, self.engine, self.ingest = bus, engine, ingest
        self.vec, self.tagger, self.concepts = Vectors(), Tagger(), Concepts()
        self.paused = db.setting("pause_inference") == "1"
        self.stack_of, self.stacks, self.why = {}, {}, {}
        self.dirty, self.rest = ingest.altered, 0.0
        self.dirty.set()
        self.stop = threading.Event()
        self.note = None
        self.vec.load(infer.space())
        self.thread = threading.Thread(target=self._loop, name="iris-enrich", daemon=True)

    def start(self):
        self.thread.start()

    def _loop(self):
        while not self.stop.is_set():
            try:
                self._restack()
                busy = not self.paused and self.engine.available and self._step()
            except Exception as e:  # noqa: BLE001
                if self.stop.is_set():
                    return
                log.warning("enrichment: %s", e)
                self.note = str(e)
                busy = False
                self.stop.wait(5)
            if not busy:
                self.stop.wait(.7)

    def _restack(self):
        if self.dirty.is_set() and time.monotonic() > self.rest:
            self.dirty.clear()
            t = time.monotonic()
            self.restack()
            self.rest = time.monotonic() + max(2, 8 * (time.monotonic() - t))   # comparing 100,000 pictures is not free

    def restack(self):
        before = self.stack_of
        self.stack_of, self.stacks, self.why = groups()
        if before != self.stack_of:
            self.bus.emit("changed")

    def left(self) -> dict:
        im, pr = db.memo(("left", self.vec.space), self._left)
        return {"images": im, "prompts": pr, "paused": self.paused, "note": self.note}

    def _left(self):
        s = self.vec.space
        im = db.one("SELECT COUNT(DISTINCT cid) FROM images WHERE missing=0 AND cid IS NOT NULL AND cid NOT IN (SELECT key FROM vectors WHERE space=? AND kind='image')", (s,))[0]
        pr = db.one("SELECT COUNT(DISTINCT text_key) FROM images WHERE missing=0 AND text_key IS NOT NULL AND text_key NOT IN (SELECT key FROM vectors WHERE space=? AND kind='prompt')", (s,))[0]
        return im, pr

    def _step(self) -> bool:
        space, at = infer.space(), db.version
        if self.idle == (space, at):       # nothing was written since there was nothing to do
            return False
        if space != self.vec.space:
            self.vec.load(space)
        batch = 16 if self.engine.mode != "cpu" else 4
        # prompts first: one short text gives both search and ideas
        rs = db.rows("SELECT text_key, prompt FROM images WHERE missing=0 AND text_key IS NOT NULL AND text_key NOT IN "
                     "(SELECT key FROM vectors WHERE space=? AND kind='prompt') GROUP BY text_key ORDER BY MAX(mtime) DESC LIMIT 32", (space,))
        if rs:
            return self._prompts(rs)
        if space.startswith("embeddinggemma") and infer.installed("uce-gemma"):
            rs = db.rows("SELECT DISTINCT text_key FROM images WHERE missing=0 AND text_key IS NOT NULL AND text_key NOT IN (SELECT key FROM done WHERE stage=?) LIMIT 256",
                         (f"uce{config.CONCEPT_V}",))
            if rs:
                return self._ideas([r[0] for r in rs])
        vis = ",".join(str(int(v)) for v in self.ingest.visible[:80]) or "0"
        rs = db.rows(f"SELECT cid FROM images WHERE missing=0 AND cid IS NOT NULL AND cid NOT IN (SELECT key FROM vectors WHERE space=? AND kind='image') "
                     f"GROUP BY cid ORDER BY MAX(id IN ({vis})) DESC, MAX(mtime) DESC LIMIT {batch}", (space,))
        rs = [r[0] for r in rs if thumb_path(r[0], "m").exists()]
        if rs:
            self.vec.add("image", rs, self.engine.submit("image", [str(thumb_path(k, "m")) for k in rs]).result())
            self.note = None
            self.bus.emit("progress")
            self.bus.emit("vectors")
            return True
        stage = f"tags:{self.tagger.version}:{space}"
        rs = [r[0] for r in db.rows("SELECT key FROM vectors WHERE space=? AND kind='image' AND key NOT IN (SELECT key FROM done WHERE stage=?) LIMIT 2000", (space, stage))]
        if rs:
            return self._tags(rs, stage, space)
        if self.tagger.mean is None and self.vec.n["image"] and db.one("SELECT 1 FROM vectors WHERE space=? AND kind='vocab' AND key=?", (space, f"vocab:{self.tagger.version}")):
            self.tagger.ready(self.engine, space)
            self.tagger.calibrate(self.vec.mat["image"][:self.vec.n["image"]])
        self.idle = (space, at)
        return False

    def _prompts(self, rs):
        texts, owner = [], []
        for r in rs:
            for part in chunks(clean_prompt(r["prompt"])):
                texts.append(part)
                owner.append(r["text_key"])
        v = self.engine.submit("document", texts).result()
        keys = list(dict.fromkeys(owner))
        own = np.array([keys.index(o) for o in owner])
        out = np.stack([v[own == i].mean(0) for i in range(len(keys))])
        out /= np.linalg.norm(out, axis=1, keepdims=True)
        self.vec.add("prompt", keys, out)
        self.bus.emit("progress")
        return True

    def _ideas(self, keys):
        """Same document vector, one matrix multiplication more. Only prompt text goes through this head."""
        tags = self.concepts.load()
        m = np.stack([self.vec.get("prompt", k) for k in keys])
        m = m / np.linalg.norm(m, axis=1, keepdims=True)
        ids, sc = self.engine.submit("concepts", m).result()
        words = {r[0]: r[1] for r in db.rows(f"SELECT text_key, prompt FROM images WHERE text_key IN ({','.join('?' * len(keys))}) GROUP BY text_key", keys)}
        known = {" ".join(_stem(w) for w in fold(t).split()): t for _, t, _ in self.tagger.tags}
        with db.write() as c:
            for k, i, s in zip(keys, ids, sc):
                c.execute("DELETE FROM concepts WHERE key=?", (k,))
                c.execute("DELETE FROM auto_tags WHERE key=? AND source='prompt'", (k,))
                on = s > .92278
                c.executemany("INSERT INTO concepts VALUES(?,?,?)", [(k, int(a), round(float(b), 5)) for a, b in zip(i[on], s[on])])
                found = {}
                for a, b in zip(i, s):
                    if b >= .95 and int(a) in tags:
                        for t in worthy([tags[int(a)]], words.get(k, ""), known):
                            found.setdefault(t, (float(b), int(a)))
                c.executemany("INSERT OR REPLACE INTO auto_tags VALUES(?,?,?,?,?,?)",
                              [(k, t, "prompt", "idea", s, f"uce:{a}") for t, (s, a) in list(found.items())[:10]])
            c.executemany("INSERT OR REPLACE INTO done VALUES(?,?)", [(k, f"uce{config.CONCEPT_V}") for k in keys])
        self.bus.emit("changed")
        return True

    def _tags(self, keys, stage, space):
        self.tagger.ready(self.engine, space)
        self.tagger.calibrate(self.vec.mat["image"][:self.vec.n["image"]])
        picks = self.tagger.score(np.stack([self.vec.get("image", k) for k in keys]))
        with db.write() as c:
            c.executemany("DELETE FROM auto_tags WHERE key=? AND source='pixels'", [(k,) for k in keys])
            c.executemany("INSERT OR REPLACE INTO auto_tags VALUES(?,?,?,?,?,?)",
                          [(k, t, "pixels", g, z, None) for k, ps in zip(keys, picks) for g, t, z in ps])
            c.executemany("DELETE FROM done WHERE key=? AND stage LIKE 'tags:%'", [(k,) for k in keys])
            c.executemany("INSERT OR REPLACE INTO done VALUES(?,?)", [(k, stage) for k in keys])
        self.dirty.set()
        self.bus.emit("changed")
        return True

    def pause(self, on: bool):
        self.paused = on
        db.set_setting("pause_inference", int(on))
        if on:
            self.engine.release()
        self.bus.emit("progress")
