"""What you make of the pictures (favorites, tags, covers, collections) and the rediscovery view."""
import json
import time

import numpy as np

from . import db, pixels
from .query import int64_out
from .text import fold, model_label

SEARCH_KEYS = ("q", "mode", "refs", "blend", "sources", "sort", "seed")


def _cid(i: int, ingest) -> str:
    r = db.one("SELECT * FROM images WHERE id=?", (i,))
    if r is None:
        raise KeyError(i)
    cid = r["cid"] or ingest.pixels(r)
    if not cid:
        raise ValueError("This picture can't be read right now, so it can't be marked yet.")
    return cid


def favorite(ids, on: bool, ingest):
    now = time.time()
    keys = [(_cid(i, ingest), i) for i in ids]
    with db.write() as c:
        for cid, i in keys:
            if on:
                rel = c.execute("SELECT rel FROM images WHERE id=?", (i,)).fetchone()[0]
                c.execute("INSERT OR IGNORE INTO user.favorites VALUES(?,?,?)", (cid, now, rel))
            else:
                c.execute("DELETE FROM user.favorites WHERE cid=?", (cid,))


# ---- tags ---------------------------------------------------------------------------------------------------------

def _clean(tag: str) -> str:
    tag = " ".join(tag.replace('"', "").split())[:60].strip(" ,")
    if not tag:
        raise ValueError("A tag needs a name.")
    return tag


def tag(ids, name: str, state: str | None, ingest):
    """state: manual | accepted | dismissed, or None to forget what was said."""
    name = _clean(name)
    # a renamed tag is stored under the name a detector gave it, so the decision survives another rename
    keys = [_cid(i, ingest) for i in ids]
    names = [r[0] for r in db.rows("SELECT tag FROM user.tag_rules WHERE target=?", (name,))] + [name]
    with db.write() as c:
        for cid in keys:
            for n in names:
                if state is None:
                    c.execute("DELETE FROM user.tags WHERE cid=? AND tag=?", (cid, n))
                elif n == name or state == "dismissed":
                    c.execute("INSERT OR REPLACE INTO user.tags VALUES(?,?,?,?)", (cid, n, state, time.time()))


def rule(name: str, target=None, pinned=None, hidden=None):
    """Rename and merge are the same thing: a tag points at the name it should have."""
    name = _clean(name)
    olds = [r[0] for r in db.rows("SELECT tag FROM user.tag_rules WHERE target=?", (name,))]
    with db.write() as c:
        for t in [name] + (olds if target else []):
            c.execute("INSERT OR IGNORE INTO user.tag_rules(tag) VALUES(?)", (t,))
        if target is not None:
            target = _clean(target) if target else None
            for t in [name] + olds:
                c.execute("UPDATE user.tag_rules SET target=? WHERE tag=?", (None if target == t else target, t))
            if target:
                c.execute("UPDATE user.tag_rules SET target=NULL WHERE tag=?", (target,))
        for col, v in (("pinned", pinned), ("hidden", hidden)):
            if v is not None:
                c.execute(f"UPDATE user.tag_rules SET {col}=? WHERE tag=?", (int(v), name))
        c.execute("DELETE FROM user.tag_rules WHERE target IS NULL AND pinned=0 AND hidden=0")


def tags_of(row) -> list[dict]:
    """Every tag of a picture with who says so. What the prompt asked for and what the pixels show stay apart."""
    rules = {r["tag"]: r for r in db.rows("SELECT * FROM user.tag_rules")}
    said = {r["tag"]: r["state"] for r in db.rows("SELECT tag,state FROM user.tags WHERE cid=?", (row["cid"] or "",))}
    out: dict[str, dict] = {}
    for r in db.rows("SELECT * FROM auto_tags WHERE key IN (?,?) ORDER BY source, score DESC", (row["cid"] or "", row["text_key"] or "")):
        ru = rules.get(r["tag"])
        if (ru and ru["hidden"]) or said.get(r["tag"]) == "dismissed":
            continue
        name = ru["target"] if ru and ru["target"] else r["tag"]
        t = out.setdefault(name, {"tag": name, "raw": r["tag"], "sources": [], "group": r["grp"], "pinned": bool(rules.get(name) and rules[name]["pinned"])})
        t["sources"].append(r["source"])
        if said.get(r["tag"]) == "accepted" or said.get(name) == "accepted":
            t["accepted"] = True
        if r["ref"]:
            t["ref"] = r["ref"]
    for n, state in said.items():
        if state != "dismissed":
            ru = rules.get(n)
            name = ru["target"] if ru and ru["target"] else n
            t = out.setdefault(name, {"tag": name, "raw": n, "sources": [], "group": "yours", "pinned": bool(rules.get(name) and rules[name]["pinned"])})
            if state == "manual":
                t["sources"].append("you")
    return sorted(out.values(), key=lambda t: not t["pinned"])


# ---- one picture ----------------------------------------------------------------------------------------------------

def details(i: int, ingest, enrich) -> dict | None:
    r = db.one("SELECT i.*, l.name lib_name, l.online, l.kind lib_kind, i.cid IN (SELECT cid FROM user.favorites) fav "
               "FROM images i JOIN libraries l ON l.id=i.library WHERE i.id=?", (i,))
    if r is None:
        return None
    m = json.loads(r["meta"] or "{}")
    m.pop("text", None)
    for d in [m, *m.get("stages", []), *m.get("candidates", [])]:
        if d.get("seed") is not None:
            d["seed"] = str(int64_out(d["seed"]))      # beyond what JavaScript numbers can hold
    stack = enrich.stacks.get(enrich.stack_of.get(i), [])
    concepts = []
    if r["text_key"]:
        enrich.concepts.load() if enrich.concepts.tag is None and db.one("SELECT 1 FROM concepts LIMIT 1") else None
        for c in db.rows("SELECT concept, score FROM concepts WHERE key=? ORDER BY score DESC LIMIT 60", (r["text_key"],)):
            if c["concept"] in enrich.concepts.label:
                concepts.append({"id": c["concept"], "label": enrich.concepts.label[c["concept"]], "tag": enrich.concepts.tag[c["concept"]]})
    return {
        "id": i, "name": r["name"], "folder": r["folder"], "library": {"id": r["library"], "name": r["lib_name"], "online": bool(r["online"]), "kind": r["lib_kind"]},
        "path": ingest.path(r), "size": r["size"], "mtime": r["mtime"], "added": r["first_seen"], "w": r["w"], "h": r["h"], "format": r["fmt"], "error": r["error"],
        "source": r["source"], "prompt": r["prompt"], "negative": r["negative"], "seed": None if r["seed"] is None else str(int64_out(r["seed"])),
        "model": r["model"], "model_label": model_label(r["model"]) if r["model"] else None, "steps": r["steps"], "cfg": r["cfg"], "sampler": r["sampler"],
        "scheduler": r["scheduler"], "meta": m, "graph": r["raw"] is not None, "palette": json.loads(r["palette"] or "[]"), "color": r["color"],
        "fav": bool(r["fav"]), "tags": tags_of(r), "concepts": concepts, "stack": stack, "stack_why": {k: enrich.why.get(k) for k in stack},
        "vectors": {"image": enrich.vec.get("image", r["cid"]) is not None, "prompt": enrich.vec.get("prompt", r["text_key"]) is not None},
        "v": (r["cid"] or "")[:8], "ungrouped": bool(db.one("SELECT 1 FROM user.ungrouped WHERE cid=?", (r["cid"] or "",))),
    }


# ---- collections: a saved question, not a list ------------------------------------------------------------------------

def save_collection(name: str, state: dict, i: int | None = None) -> int:
    state = {k: state[k] for k in SEARCH_KEYS if state.get(k) not in (None, "", [], ())}
    if state.get("refs"):
        rs = db.rows(f"SELECT id,cid FROM images WHERE id IN ({','.join(str(int(x)) for x in state['refs'])})")
        state["refs"] = [r["cid"] for r in rs if r["cid"]]      # ids belong to the index, content survives it
    name = " ".join(name.split())[:80] or "Untitled"
    with db.write() as c:
        if i:
            c.execute("UPDATE user.collections SET name=?, state=? WHERE id=?", (name, json.dumps(state), i))
            return i
        return c.execute("INSERT INTO user.collections(name,state,at) VALUES(?,?,?)", (name, json.dumps(state), time.time())).lastrowid


def open_state(state: dict) -> dict:
    s = dict(state)
    if s.get("refs"):
        ids = [db.one("SELECT MIN(id) FROM images WHERE cid=? AND missing=0", (c,))[0] for c in s["refs"]]
        s["refs"] = [x for x in ids if x]
    return s


def collections(search) -> list[dict]:
    out = []
    for r in db.rows("SELECT * FROM user.collections ORDER BY at DESC"):
        s = open_state(json.loads(r["state"]))
        try:
            hit = search.run(**{k: v for k, v in s.items() if k in SEARCH_KEYS}, limit=400)
        except Exception:  # noqa: BLE001 - one odd saved search must not hide the others
            hit = {"total": 0, "ids": [], "semantic": "failed"}
        out.append({"id": r["id"], "name": r["name"], "state": s, "count": hit["total"], "mosaic": mosaic(hit["ids"][:max(5, len(hit["ids"]) // 3)] if hit.get("nearest") else hit["ids"], search.enrich), "waking": hit["semantic"] == "waking"})
    return out


def mosaic(ids, enrich, n=5) -> list[dict]:
    """A few pictures that show the range of a set, not five of the same."""
    if not ids:
        return []
    ids = list(ids[:400])
    rs = {r["id"]: r for r in db.rows(f"SELECT id,cid,w,h,color,thumb_v FROM images WHERE id IN ({','.join(map(str, ids))})")}
    ids = [i for i in ids if i in rs]
    picked, vecs = ids[:1], []
    v = {i: enrich.vec.get("image", rs[i]["cid"]) for i in ids}
    if v[ids[0]] is not None:
        have = [i for i in ids if v[i] is not None]
        m = np.stack([v[i] for i in have])
        near = m @ v[ids[0]]
        while len(picked) < min(n, len(have)):
            k = int(np.argmin(near))
            picked.append(have[k])
            near = np.maximum(near, m @ m[k])
    else:
        step = max(1, len(ids) // n)
        picked = ids[::step][:n]
    return [{"id": i, "w": rs[i]["w"], "h": rs[i]["h"], "c": rs[i]["color"], "v": (rs[i]["cid"] or "")[:8]} for i in picked]


# ---- rediscovery ------------------------------------------------------------------------------------------------------

def _kmeans(x: np.ndarray, k: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    c = [x[rng.integers(len(x))]]
    for _ in range(k - 1):                    # k-means++ on the sphere
        d = np.clip(1 - np.max(x @ np.stack(c).T, 1), 1e-6, None) ** 2
        c.append(x[rng.choice(len(x), p=d / d.sum())])
    c = np.stack(c)
    for _ in range(15):
        who = (x @ c.T).argmax(1)
        c = np.stack([x[who == j].mean(0) if (who == j).any() else c[j] for j in range(k)])
        c /= np.linalg.norm(c, axis=1, keepdims=True) + 1e-9
    return (x @ c.T).argmax(1), c


def rediscover(enrich, seed: int = 0) -> dict:
    rs = db.rows("SELECT id,cid,mtime,w,h,color,palette FROM images WHERE missing=0 AND cid IS NOT NULL AND thumb_v>0 AND error IS NULL ORDER BY mtime")
    lead, seen = [], set()
    for r in rs:                              # one voice per stack
        s = enrich.stack_of.get(r["id"], -r["id"])
        if s not in seen:
            seen.add(s)
            lead.append(r)
    out = {"families": [], "palettes": [], "old": []}
    ruled = {r["tag"]: r for r in db.rows("SELECT * FROM user.tag_rules")}
    have = [r for r in lead if enrich.vec.get("image", r["cid"]) is not None]
    if len(have) >= 12:
        x = np.stack([enrich.vec.get("image", r["cid"]) for r in have])
        mean = x.mean(0)
        x = x - mean                          # what all pictures share says nothing about families
        x /= np.linalg.norm(x, axis=1, keepdims=True) + 1e-9
        who, c = _kmeans(x, int(np.clip(round(len(have) / 7), 4, 16)), seed)
        t = enrich.tagger
        named = t.vec is not None and t.mean is not None and t.space == enrich.vec.space
        used = set()
        for j in range(len(c)):
            m = np.nonzero(who == j)[0]
            if len(m) < 3:
                continue
            m = m[np.argsort(-(x[m] @ c[j]))]
            name = []
            if named:      # what the family as a whole answers to more than the library does
                z = (x[m].mean(0) @ (t.vec - t.vec.mean(0)).T) / t.std
                for i in np.argsort(-z):
                    g, tg, _ = t.tags[i]
                    ru = ruled.get(tg)
                    if g in ("composition",) or tg in used or (ru and ru["hidden"]) or (name and g == name[0][0]):
                        continue
                    name.append((g, ru["target"] if ru and ru["target"] else tg))
                    used.add(tg)
                    if len(name) == 2:
                        break
            name = [n for g, n in sorted(name, key=lambda x: x[0] not in ('subject', 'setting'))]
            ids = [have[k]["id"] for k in m]
            out["families"].append({"name": name, "count": len(m), "refs": ids[:3], "mosaic": mosaic(ids, enrich, 5)})
        out["families"].sort(key=lambda f: -f["count"])
    pairs: dict[tuple, list] = {}
    skip = {"dark", "bright", "gray", "black", "white"}
    colors: dict[str, list] = {}
    for t in db.rows("SELECT key, tag FROM auto_tags WHERE source='palette' ORDER BY key, score DESC"):
        colors.setdefault(t["key"], []).append(t["tag"])
    for r in lead:
        names = [n for n in colors.get(r["cid"], ()) if n not in skip]
        if "monochrome" in names:
            pairs.setdefault(("monochrome",), []).append(r)
        elif names:
            pairs.setdefault(tuple(sorted(names[:2])), []).append(r)
    for names, group in sorted(pairs.items(), key=lambda p: -len(p[1]))[:10]:
        if len(group) >= 3:
            sw = [json.loads(r["palette"])[:3] for r in group[-24:]]
            hexes = [h for h, _ in sorted((p for s in sw for p in s), key=lambda p: -_vivid(p[0]))]
            out["palettes"].append({"name": list(names), "count": len(group), "q": " ".join(f"color:{n}" for n in names),
                                    "colors": hexes[::max(1, len(hexes) // 5)][:5], "mosaic": mosaic([r["id"] for r in group[::-1]], enrich, 4)})
    rng = np.random.default_rng(seed + 7)
    old = lead[:max(8, len(lead) // 2)]
    pick = sorted(rng.choice(len(old), min(12, len(old)), replace=False)) if old else []
    out["old"] = [{"id": old[k]["id"], "w": old[k]["w"], "h": old[k]["h"], "c": old[k]["color"], "v": old[k]["cid"][:8], "mtime": old[k]["mtime"]} for k in pick]
    return out


def _vivid(h):
    c = [int(h[i:i + 2], 16) for i in (1, 3, 5)]
    return max(c) - min(c)


def all_tags(search, prefix="") -> list[dict]:
    rules = {r["tag"]: r for r in db.rows("SELECT * FROM user.tag_rules")}
    return [{"tag": t, "n": n, "pinned": bool(t in rules and rules[t]["pinned"]), "from": [k for k, r in rules.items() if r["target"] == t]}
            for t, n in search.tags(fold(prefix), 200)]
