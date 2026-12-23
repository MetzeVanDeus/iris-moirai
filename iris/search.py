"""Finding pictures. Hard filters decide what may appear; ranking decides the order; every result can say why it is there.

Three witnesses are ranked apart and only then fused by reciprocal rank (RRF): words (full text), prompt meaning, and the
picture itself. Scores of different witnesses are never added up, because they are not on the same scale.
"""
import hashlib
import json
import re
import threading
import time
from collections import OrderedDict

import numpy as np

from . import db, infer, pixels, query
from .text import fold

RRF_K = 60
DEPTH = 400           # how far down each witness is heard
NEAREST = 240         # how many "closest" pictures a purely semantic question shows
MODES = {"all": ("words", "prompt", "image"), "looks": ("image",), "says": ("prompt", "words"), "exact": ("words",)}


class Stale(Exception):
    pass


class Search:
    def __init__(self, engine, enrich):
        self.engine, self.enrich = engine, enrich
        self.latest: dict[str, int] = {}
        self.cache: OrderedDict = OrderedDict()
        self.tones: dict[str, tuple] = {}
        self.lock = threading.Lock()

    # ---- query vectors --------------------------------------------------------------------------------

    def vector(self, text: str, wait: float) -> np.ndarray | None:
        """The vector of a phrase. Remembered on disk, so a repeated search needs no model at all."""
        space = infer.space()
        key = hashlib.blake2b(" ".join(text.split()).encode(), digest_size=12).hexdigest()
        with self.lock:
            if (space, key) in self.cache:
                self.cache.move_to_end((space, key))
                return self.cache[(space, key)]
        r = db.one("SELECT vec FROM vectors WHERE space=? AND kind='query' AND key=?", (space, key))
        if r:
            v = np.frombuffer(r["vec"], np.float16).astype(np.float32)
        else:
            if not self.engine.available or (wait == 0 and not self.engine.warm):
                if self.engine.available:
                    self.engine.submit("query", ["warm up"], 0)
                return None
            v = self.engine.submit("query", [text], 0).result(timeout=wait or 10)[0]
            with db.write() as c:
                c.execute("INSERT OR REPLACE INTO vectors VALUES(?,?,?,?)", (key, "query", space, v.astype(np.float16).tobytes()))
        with self.lock:
            self.cache[(space, key)] = v
            while len(self.cache) > 500:
                self.cache.popitem(last=False)
        return v

    # ---- the search ----------------------------------------------------------------------------------

    def run(self, q="", mode="all", refs=(), blend=.5, sources=None, sort="new", seed=0, collapse=True, wait=0.0, client="", seq=0,
            offset=0, limit=20000, expand=None, least=0) -> dict:
        t0 = time.perf_counter()
        if client:
            self.latest[client] = max(seq, self.latest.get(client, 0))
        parsed = query.parse(q)
        mode = mode if mode in MODES else "all"
        use = [s for s in MODES[mode] if not sources or s in sources]
        ranked = bool(parsed.free or refs)
        where, args = parsed.where(exact=mode == "exact")
        if expand:
            ids = self.enrich.stacks.get(self.enrich.stack_of.get(expand), [expand])
            where, args = f"i.id IN ({','.join(map(str, ids))})", []
            ranked, collapse = False, False
        rs = db.rows(f"SELECT i.id,i.cid,i.text_key,i.w,i.h,i.color,i.mtime,i.first_seen,i.library,i.thumb_v,"
                     f"i.cid IN (SELECT cid FROM user.favorites) fav FROM images i WHERE {where}", args)
        self._fresh(client, seq)
        semantic, why, note = "unused", {}, None
        if ranked and mode != "exact" or refs:
            order, why, semantic = self._rank(rs, parsed, use, refs, float(blend), wait, least)
            self._fresh(client, seq)
            pos = {r["id"]: r for r in rs}
            rs = [pos[i] for i in order]
        elif parsed.free and mode == "exact":
            score = self._words(parsed, {r["id"] for r in rs})
            rs.sort(key=lambda r: (score.get(r["id"], (1e9,))[0], -r["mtime"]))
        elif sort == "shuffle":
            rs.sort(key=lambda r: _mix(r["id"], seed))
        elif sort == "added":
            rs.sort(key=lambda r: (-r["first_seen"], -r["mtime"], -r["id"]))
        else:
            rs.sort(key=lambda r: (r["mtime"], r["id"]), reverse=sort != "old")
        found = len(rs)
        count = {}
        if collapse:
            rs, count = self._collapse(rs, browsing=not ranked)
        page = rs[offset:offset + limit]
        return {
            "total": len(rs), "found": found, "offset": offset,
            "ids": [r["id"] for r in page], "w": [r["w"] for r in page], "h": [r["h"] for r in page],
            "c": [r["color"] or "" for r in page], "fav": [r["id"] for r in page if r["fav"]],
            "n": {r["id"]: count[r["id"]] for r in page if count.get(r["id"], 1) > 1},
            "v": {r["id"]: r["cid"][:8] for r in page if r["cid"] and r["thumb_v"]},
            "why": {r["id"]: why[r["id"]] for r in page if r["id"] in why},
            "chips": [{"label": c.label, "raw": c.raw, "kind": c.kind, "neg": c.neg} for c in parsed.clauses],
            "free": parsed.free, "warnings": parsed.warnings, "semantic": semantic, "steer": [w for k, n in (steering(parsed.free)[0] if refs else {}).items() for w in [("warmer", "brighter", "more colourful")[k] if n > 0 else ("cooler", "darker", "more muted")[k]]],
            "nearest": ranked and mode != "exact" and semantic == "ready", "note": note,
            "ms": round((time.perf_counter() - t0) * 1000, 1), "seq": seq,
        }

    def _fresh(self, client, seq):
        if client and self.latest.get(client, 0) > seq:
            raise Stale

    def _words(self, parsed, allowed) -> dict[int, tuple[int, str]]:
        """{image: (rank, how)}. Pictures that have every word come before those that have some."""
        if not parsed.words:
            return {}
        words = list(dict.fromkeys(parsed.words))
        cols = "{name prompt models params}"
        # bm25 weights: name, prompt, negative, models, params. The negative column is never matched here.
        bm = "bm25(fts, 6.0, 3.0, 0.0, 5.0, 8.0)"
        out: dict[int, tuple[int, str]] = {}
        content = [w for w in words if w not in _COMMON] or words
        for expr, how in ((" AND ".join(query.fts_quote(w) + "*" for w in content), "all"),
                          (" OR ".join(query.fts_quote(w) for w in content), "some")):
            if how == "some" and len(content) < 2:
                break
            for r in db.rows(f"SELECT rowid FROM fts WHERE fts MATCH ? ORDER BY {bm} LIMIT 3000", (f"{cols} : ({expr})",)):
                if r[0] in allowed and r[0] not in out:
                    out[r[0]] = (len(out) + 1, how)
        return out

    def _rank(self, rs, parsed, use, refs, blend, wait, least=0):
        ids = np.array([r["id"] for r in rs], np.int64)
        if not len(ids):
            return [], {}, "ready"
        v, scores, state = self.enrich.vec, {}, "unused"
        steer, phrase = steering(parsed.free) if refs else ({}, parsed.free)
        # What a picture shows counts most. A prompt says what was asked for, which the model may have ignored,
        # and one shared word ("night") says little; every word of the query together says a lot.
        weight = {"words": 1.0, "prompt": .6 if "image" in use else 1.0, "image": 1.0}
        if refs:
            weight["image"], weight["prompt"] = 2 * blend, 2 * (1 - blend)
        qv = None
        if phrase and not (phrase.isdigit() and len(phrase) > 4) and ({"prompt", "image"} & set(use)):
            state = "off" if not self.engine.available else "ready"
            try:
                qv = self.vector(phrase, wait)
            except Exception:  # noqa: BLE001 - search by words still works
                state = "failed"
            if qv is None and state == "ready":
                state = "waking"
            elif qv is not None:
                state = "ready"
        ref_rows = db.rows(f"SELECT id,cid,text_key FROM images WHERE id IN ({','.join(str(int(r)) for r in refs) or 0})")
        if refs and not self.engine.available and not any(r[c] and v.get(k, r[c]) is not None for r in ref_rows for k, c in (("prompt", "text_key"), ("image", "cid"))):
            state = "off"                                              # nothing was ever learned about these pictures
        for kind, col in (("prompt", "text_key"), ("image", "cid")):
            if kind not in use or weight[kind] <= 0:
                continue
            anchors = [x for r in ref_rows if r[col] and (x := v.get(kind, r[col])) is not None]
            rows = v.row.get(kind, {})
            at = np.array([rows.get(r[col], -1) for r in rs])
            total = np.zeros(len(rs), np.float32)
            asked = 0
            if anchors:
                # near any of the references counts, near all of them counts more
                s = np.stack([v.sims(kind, a) for a in anchors])
                total += _z((.5 * s.max(0) + .5 * s.mean(0)), at)
                asked += 1
            if qv is not None:
                total += _z(v.sims(kind, qv), at) * (.9 if anchors else 1)
                asked += 1
            if asked and kind == "image" and steer:      # measured from pixels, so it can be trusted to steer
                total += self._tone(rs, steer)
            if asked:
                total[at < 0] = -np.inf
                scores[kind] = total
                state = "ready" if state == "unused" else state
        fused, why = np.zeros(len(rs)), {}
        place = {int(i): k for k, i in enumerate(ids)}
        words = self._words(parsed, place.keys()) if "words" in use and parsed.words and not steer else {}
        for i, (rank, how) in words.items():
            k = place[i]
            fused[k] += weight["words"] / (RRF_K + rank) * (1.0 if how == "all" else .15)
            why.setdefault(i, {})["words"] = [rank, how]
        for kind, s in scores.items():
            order = np.argsort(-s)[:DEPTH]
            order = order[np.isfinite(s[order])]
            fused[order] += weight[kind] / (RRF_K + np.arange(1, len(order) + 1))
            for rank, k in enumerate(order, 1):
                why.setdefault(int(ids[k]), {})[kind] = rank
        # a name or number typed exactly is an address, not a hint
        typed = fold(parsed.free).strip()
        if typed and ("words" in use) and (len(typed) > 4 or typed.isdigit()):
            for r in _exact(typed):
                if r in place:
                    fused[place[r]] += 1
                    why.setdefault(r, {})["exact"] = 1
        order = np.argsort(-fused, kind="stable")
        order = order[fused[order] > 0]
        # Meaning has no natural end: everything is somewhat near everything. Stop where nothing stands out from the library.
        best = np.max([s for s in scores.values()], 0) if scores else np.full(len(rs), -np.inf)
        bar = max(.8, .3 * float(best.max())) if len(best) else 0
        least = least or (60 if refs else 12)
        out = []
        for n, k in enumerate(order):
            i = int(ids[k])
            if i in words and (words[i][1] == "all" or not scores) or n < NEAREST and (best[k] >= bar or n < least):
                out.append(i)
        for r in refs:            # the anchor stands at the head of its own wall
            if r in place:
                out = [r] + [i for i in out if i != r]
        return out, why, state

    def _tone(self, rs, steer) -> np.ndarray:
        """Warmth, lightness and colourfulness of each picture's measured palette, standardised."""
        out = np.zeros(len(rs), np.float32)
        t = np.array([self._tones(r["cid"]) for r in rs], np.float32)
        t = (t - t.mean(0)) / (t.std(0) + 1e-6)
        for k, sign in steer.items():
            out += sign * 1.1 * t[:, k]
        return out

    def _tones(self, cid):
        if cid not in self.tones:
            r = db.one("SELECT palette FROM images WHERE cid=? LIMIT 1", (cid,))
            pal = json.loads(r[0]) if r and r[0] else []
            self.tones[cid] = pixels.tones(pal)
        return self.tones[cid]

    def _collapse(self, rs, browsing):
        stack_of = self.enrich.stack_of
        seen, count, out = {}, {}, []
        covers = {r[0] for r in db.rows("SELECT cid FROM user.covers")} if browsing else set()
        for r in rs:
            s = stack_of.get(r["id"])
            if s is None:
                out.append(r)
                continue
            if s in seen:
                k = seen[s]
                count[out[k]["id"]] += 1
                if r["cid"] in covers and out[k]["cid"] not in covers:
                    count[r["id"]] = count.pop(out[k]["id"])
                    out[k] = r
                continue
            seen[s] = len(out)
            count[r["id"]] = 1
            out.append(r)
        return out, count

    # ---- typing help ------------------------------------------------------------------------------------

    def suggest(self, q: str) -> list[dict]:
        """Continuations of the last word: filters, models, LoRAs, tags, file names. Local index only."""
        last = q.split(" ")[-1] if not q.endswith(" ") else ""
        head = q[:len(q) - len(last)]
        neg = "-" if last.startswith("-") else ""
        word = last[len(neg):]
        out = []

        def add(kind, text, insert, n=None):
            out.append({"kind": kind, "text": text, "q": head + neg + insert + " ", "n": n})

        key, _, val = word.partition(":")
        quote = lambda s: f'"{s}"' if " " in s or ":" in s else s  # noqa: E731
        if _ and query.KEYS.get(fold(key)):
            kind, f = query.KEYS[fold(key)], fold(val.strip('"'))
            if kind in ("model", "lora", "vae", "sampler", "scheduler", "upscaler", "tool"):
                for r in db.rows("SELECT MIN(value) v, norm, COUNT(DISTINCT image) n FROM facets WHERE kind=? AND norm LIKE ? GROUP BY norm ORDER BY n DESC LIMIT 8", (kind, f"%{f}%")):
                    add(kind, _label(kind, r["v"]), f"{key}:{quote(_label(kind, r['v']))}", r["n"])
            elif kind in ("tag", "color"):
                for t, n in self.tags(f, 8, "palette" if kind == "color" else None):
                    add(kind, t, f"{key}:{quote(t)}", n)
            elif kind in ("has", "is"):
                for o in (query.HAS if kind == "has" else [*query.IS, *query.SHAPES]):
                    if o.startswith(f):
                        add(kind, o, f"{key}:{o}")
            elif kind == "folder":
                for r in db.rows("SELECT folder, COUNT(*) n FROM images WHERE missing=0 AND folder!='' AND folder_f LIKE ? GROUP BY folder ORDER BY n DESC LIMIT 8", (f"%{f}%",)):
                    add("folder", r["folder"], f"{key}:{quote(r['folder'])}", r["n"])
            return out[:8]
        f = fold(word)
        if len(f) < 2:
            return []
        for t, n in self.tags(f, 4):
            add("tag", t, f"tag:{quote(t)}", n)
        for r in db.rows("SELECT kind, MIN(value) v, COUNT(DISTINCT image) n FROM facets WHERE kind IN ('model','lora') AND ' '||norm LIKE ? GROUP BY kind, norm ORDER BY n DESC LIMIT 4", (f"% {f}%",)):
            add(r["kind"], _label(r["kind"], r["v"]), f"{r['kind']}:{quote(_label(r['kind'], r['v']))}", r["n"])
        for k in dict.fromkeys(query.KEYS.values()):
            if k.startswith(f) and len(k) > 2:
                out.append({"kind": "filter", "text": f"{k}:", "q": head + neg + k + ":", "n": None})
        return out[:8]

    def tags(self, prefix="", limit=60, source=None) -> list[tuple[str, int]]:
        everything = db.memo(("tags", source), lambda: self._tags(source))
        return [(t, k) for t, k in everything if not prefix or any(w.startswith(prefix) for w in [fold(t), *fold(t).split()])][:limit]

    def _tags(self, source) -> list[tuple[str, int]]:
        rules = {r["tag"]: r for r in db.rows("SELECT * FROM user.tag_rules")}
        src = f"AND t.source='{source}'" if source else ""
        n: dict[str, int] = {}
        for r in db.rows(f"SELECT t.tag, COUNT(DISTINCT i.id) n FROM auto_tags t JOIN images i ON i.cid=t.key WHERE i.missing=0 AND t.source!='prompt' {src} GROUP BY t.tag"):
            n[r["tag"]] = r["n"]
        if not source:
            for r in db.rows("SELECT t.tag, COUNT(DISTINCT i.id) n FROM auto_tags t JOIN images i ON i.text_key=t.key WHERE i.missing=0 AND t.source='prompt' GROUP BY t.tag"):
                n[r["tag"]] = max(n.get(r["tag"], 0), r["n"])
            for r in db.rows("SELECT tag, COUNT(*) n FROM user.tags WHERE state='manual' GROUP BY tag"):
                n[r["tag"]] = n.get(r["tag"], 0) + r["n"]
        merged: dict[str, int] = {}
        for t, k in n.items():
            rule = rules.get(t)
            if rule and rule["hidden"]:
                continue
            t = rule["target"] if rule and rule["target"] else t
            merged[t] = merged.get(t, 0) + k
        pins = {t for t, r in rules.items() if r["pinned"]}
        return sorted(merged.items(), key=lambda x: (x[0] not in pins, -x[1], x[0]))


_STEER = [(0, 1, r"warm(er)?( colou?rs?| tones?| light)?|(daha )?sicak( renk\w*| ton\w*)?"), (0, -1, r"cool(er)?( colou?rs?| tones?)?|cold(er)?( colou?rs?)?|(daha )?soguk( renk\w*| ton\w*)?"),
          (1, 1, r"bright(er)?|light(er)|(daha )?(aydinlik|parlak)"), (1, -1, r"dark(er)?|(daha )?(karanlik|koyu)"),
          (2, 1, r"more colou?rful|more vivid|(daha )?(renkli|canli)"), (2, -1, r"muted|less colou?rful|paler?|(daha )?(soluk|renksiz)")]
_SAME = r"(the )?same (atmosphere|mood|vibe|feeling|scene|style)|similar|but|with|ayni (atmosfer|hava|his|stil)|ama|benzer"


def steering(text: str) -> tuple[dict[int, int], str]:
    """'same atmosphere, warmer colors' beside a reference picture: what can be measured, and the words left for meaning."""
    s, out = fold(text), {}
    for k, sign, pat in _STEER:
        s, n = re.subn(rf"\b(?:{pat})\b", " ", s)
        if n:
            out[k] = sign
    if not out:
        return {}, text
    s = re.sub(rf"\b(?:{_SAME})\b", " ", s)
    return out, " ".join(re.findall(r"\w+", s))


def _label(kind, v):
    from .text import model_label
    return model_label(v) if kind in ("model", "lora", "vae", "upscaler") else v


def _exact(typed) -> list[int]:
    ids = [r[0] for r in db.rows("SELECT id FROM images WHERE missing=0 AND (LOWER(name)=? OR LOWER(name) LIKE ? ESCAPE '^')", (typed, query._like(typed) + ".%"))]
    if typed.isdigit() and 4 < len(typed) <= 20 and int(typed) < 1 << 64:
        n = int(typed)
        ids += [r[0] for r in db.rows("SELECT id FROM images WHERE seed=?", (n - (1 << 64) if n >= 1 << 63 else n,))]
    return ids


def _z(sims, at):
    """Similarities of the allowed rows, centred and scaled so a phrase and a reference picture can steer together."""
    if not len(sims):
        return np.zeros(len(at), np.float32)
    s = np.where(at >= 0, sims[np.maximum(at, 0)], 0)
    ok = at >= 0
    if ok.sum() < 2:
        return s
    return (s - s[ok].mean()) / (s[ok].std() + 1e-6)


def _mix(i: int, seed: int) -> int:
    """Shuffle order that depends only on the picture and the seed, so newcomers do not disturb it."""
    x = (i * 0x9E3779B97F4A7C15 + seed * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
    x = ((x ^ x >> 30) * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
    x = ((x ^ x >> 27) * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF
    return x ^ x >> 31


_COMMON = {fold(w) for w in "a an the of in on at with and or to by for from is it under over der das ein eine und mit von le les un une et avec dans el los las una y con en por para bir ve ile bu için gibi altında üstünde".split()}
