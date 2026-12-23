"""The search language: free words, "exact phrases", -exclusions and key:value filters. See docs/search.md.

Anything that is not understood is searched as plain words and reported, never an error.
"""
import datetime as dt
import difflib
import re
from dataclasses import dataclass, field

from . import db
from .text import fold, norm_name

KEYS = {
    "model": "model", "checkpoint": "model", "ckpt": "model", "lora": "lora", "vae": "vae", "sampler": "sampler", "scheduler": "scheduler",
    "upscaler": "upscaler", "tool": "tool", "node": "tool", "tag": "tag", "folder": "folder", "path": "folder", "library": "library", "drive": "library",
    "name": "name", "file": "name", "prompt": "prompt", "negative": "negative", "neg": "negative", "seed": "seed", "steps": "steps", "cfg": "cfg",
    "width": "w", "height": "h", "mp": "mp", "before": "before", "after": "after", "since": "after", "date": "date", "on": "date",
    "favorite": "favorite", "fav": "favorite", "favourite": "favorite", "has": "has", "is": "is", "color": "color", "colour": "color",
    "source": "source", "format": "format", "stage": "stage",
}
SHAPES = {"portrait": "h > w*1.05", "landscape": "w > h*1.05", "square": "ABS(w-h) <= 0.05*MIN(w,h)"}
_TOKEN = re.compile(r'(-?)(?:([^\W\d_]+):(>=|<=|>|<)?("[^"]*"?|[^\s"]+)((?:@|:)-?[\d.]+(?:\.\.-?[\d.]+)?)?|"([^"]*)"?|([^\s"]+))')


@dataclass
class Clause:
    kind: str
    label: str              # what the chip says
    raw: str                # the exact text to take out of the query again
    sql: str = ""
    args: list = field(default_factory=list)
    neg: bool = False


@dataclass
class Query:
    text: str
    clauses: list[Clause] = field(default_factory=list)
    words: list[str] = field(default_factory=list)       # free words, folded, for full-text search
    phrases: list[str] = field(default_factory=list)
    free: str = ""                                       # free words as typed, for meaning
    warnings: list[dict] = field(default_factory=list)

    def where(self, exact=False) -> tuple[str, list]:
        sql, args = ["i.missing=0", "i.w IS NOT NULL"], []
        if not any(c.kind == "is" and "damaged" in c.label for c in self.clauses):
            sql.append("i.error IS NULL")
        for c in self.clauses:
            sql.append(f"NOT ({c.sql})" if c.neg else f"({c.sql})")
            args += c.args
        if exact:
            for w in self.words:
                s, a = _word_sql(w)
                sql.append(s)
                args += a
        return " AND ".join(sql), args


def int64_out(v):
    """Seeds above 2**63 are stored as the same bits, signed. This is the way back."""
    return v + (1 << 64) if isinstance(v, int) and v < 0 else v


def fts_quote(s: str) -> str:
    return '"' + s.replace('"', '""') + '"'


_COLS = "{name prompt models params}"


def _match(expr: str) -> tuple[str, list]:
    return "i.id IN (SELECT rowid FROM fts WHERE fts MATCH ?)", [expr]


def _word_sql(w: str) -> tuple[str, list]:
    """One word anywhere it is evidence *for* the picture: name, prompt, models, seed, tags. Never the negative prompt."""
    s, a = _match(f"{_COLS} : {fts_quote(w)}*") if re.search(r"\w", w) else ("0", [])
    t, b = tag_sql(w, exact=True)
    return f"({s} OR {t})", a + b


def tag_names(term: str, exact=False) -> tuple[list[str], list[str]]:
    """(tags as detectors wrote them, tags as you wrote them) that a search term stands for, renames and merges included."""
    want = fold(term).strip()
    rules = {r["tag"]: r["target"] for r in db.rows("SELECT tag,target FROM user.tag_rules WHERE target IS NOT NULL")}
    # hops along the index from tag to tag instead of reading every row
    auto = [r[0] for r in db.rows("WITH RECURSIVE t(x) AS (SELECT MIN(tag) FROM auto_tags UNION ALL SELECT (SELECT MIN(tag) FROM auto_tags WHERE tag>x) FROM t WHERE x IS NOT NULL) "
                                  "SELECT x FROM t WHERE x IS NOT NULL")]
    mine = [r[0] for r in db.rows("SELECT DISTINCT tag FROM user.tags")]
    shown = lambda t: rules.get(t, t)  # noqa: E731
    pick = lambda f: ([t for t in auto if f(fold(shown(t)))], [t for t in mine if f(fold(shown(t)))])  # noqa: E731
    a, m = pick(lambda t: t == want)
    if not a and not m and not exact:
        a, m = pick(lambda t: want in t)
    return a, m


def tag_sql(term: str, exact=False, source: str | None = None) -> tuple[str, list]:
    auto, mine = tag_names(term, exact)
    if not auto and not mine:
        return "0", []
    q = ",".join("?" * len(auto)) or "''"
    m = ",".join("?" * len(mine + auto))
    src = f" AND source='{source}'" if source else ""
    sql = (f"((i.cid IN (SELECT key FROM auto_tags WHERE tag IN ({q}){src} AND source!='prompt') OR i.text_key IN "
           f"(SELECT key FROM auto_tags WHERE tag IN ({q}){src} AND source='prompt')) AND NOT EXISTS "
           f"(SELECT 1 FROM user.tags u WHERE u.cid=i.cid AND u.state='dismissed' AND u.tag IN ({m})))")
    args = auto + auto + mine + auto
    if not source:
        sql = f"({sql} OR i.cid IN (SELECT cid FROM user.tags WHERE state!='dismissed' AND tag IN ({m})))"
        args += mine + auto
    return sql, args


def _dates(v: str) -> tuple[float, float] | None:
    today = dt.date.today()
    names = {"today": (today, today), "yesterday": (today - dt.timedelta(1),) * 2}
    if v in names:
        a, b = names[v]
        b += dt.timedelta(1)
    elif m := re.fullmatch(r"(\d+)(d|w|m|y)", v):
        a, b = today - dt.timedelta(int(m[1]) * {"d": 1, "w": 7, "m": 30, "y": 365}[m[2]]), today + dt.timedelta(1)
    elif m := re.fullmatch(r"(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?", v):
        y, mo, d = int(m[1]), int(m[2] or 1), int(m[3] or 1)
        try:
            a = dt.date(y, mo, d)
        except ValueError:
            return None
        b = a + dt.timedelta(1) if m[3] else dt.date(y + mo // 12, mo % 12 + 1, 1) if m[2] else dt.date(y + 1, 1, 1)
    else:
        return None
    stamp = lambda x: dt.datetime(x.year, x.month, x.day).timestamp()  # noqa: E731
    return stamp(a), stamp(b)


_NUM = r"-?\d+(?:[.,]\d+)?"


def _range(v: str, op: str | None):
    """(low, high, low inclusive, high inclusive) of 4..6, 4.., ..6, >4 or 7.5"""
    f = lambda s: float(s.replace(",", "."))  # noqa: E731
    if m := re.fullmatch(rf"({_NUM})?\.\.({_NUM})?", v):
        if m[1] or m[2]:
            return f(m[1]) if m[1] else None, f(m[2]) if m[2] else None, True, True
    if re.fullmatch(_NUM, v):
        x = f(v)
        return {">": (x, None, False, True), ">=": (x, None, True, True), "<": (None, x, True, False), "<=": (None, x, True, True)}.get(op or "", (x, x, True, True))
    return None


def _between(col, r) -> tuple[str, list]:
    lo, hi, li, hi_i = r
    if lo is not None and lo == hi:
        return f"ABS({col} - ?) < 0.0005", [lo]
    s, a = [f"{col} IS NOT NULL"], []
    if lo is not None:
        s.append(f"{col} {'>=' if li else '>'} ?")
        a.append(lo)
    if hi is not None:
        s.append(f"{col} {'<=' if hi_i else '<'} ?")
        a.append(hi)
    return " AND ".join(s), a


HAS = {
    "prompt": "i.prompt IS NOT NULL", "missing-prompt": "i.prompt IS NULL", "no-prompt": "i.prompt IS NULL", "negative": "i.negative IS NOT NULL",
    "metadata": "i.source IS NOT NULL", "missing-metadata": "i.source IS NULL", "workflow": "i.raw IS NOT NULL",
    "lora": "EXISTS(SELECT 1 FROM facets f WHERE f.image=i.id AND f.kind='lora')", "seed": "i.seed IS NOT NULL", "model": "i.model IS NOT NULL",
    "refiner": "EXISTS(SELECT 1 FROM facets f WHERE f.image=i.id AND f.stage='refiner')",
    "upscaler": "EXISTS(SELECT 1 FROM facets f WHERE f.image=i.id AND f.kind='upscaler')",
    "tags": "i.cid IN (SELECT cid FROM user.tags WHERE state='manual')",
}
IS = {
    "favorite": "i.cid IN (SELECT cid FROM user.favorites)", "damaged": "i.error IS NOT NULL",
    "offline": "i.library IN (SELECT id FROM libraries WHERE online=0)", "online": "i.library IN (SELECT id FROM libraries WHERE online=1)",
    "ambiguous": "i.meta LIKE '%\"branch\": \"ambiguous\"%'",
    "copy": "i.cid IN (SELECT cid FROM images WHERE missing=0 AND cid IS NOT NULL GROUP BY cid HAVING COUNT(*)>1)",
}


def _filter(kind: str, value: str, op: str | None, extra: str | None) -> tuple[str, str, list] | None:
    """(label, sql, args), or None when the value makes no sense for this key."""
    v = value.strip()
    if not v:
        return None
    f = fold(v)
    if kind in ("model", "lora", "vae", "upscaler", "sampler", "scheduler", "tool", "stage"):
        n = norm_name(v) if kind in ("model", "lora", "vae", "upscaler") else f
        if kind == "stage":
            return f"stage {v}", "EXISTS(SELECT 1 FROM facets f WHERE f.image=i.id AND f.stage=?)", [f]
        # whole words of the alias, so lora:ink finds "ink wash XL" and not "pinkish"
        sql, args = "f.kind=? AND ' '||f.norm LIKE ?", [kind, f"% {n}%"]
        label = f"{kind} {v}"
        if extra:
            r = _range(extra[1:], None)
            if r:
                s, a = _between("f.strength", r)
                sql, args, label = sql + " AND " + s, args + a, f"{label} at {extra[1:]}"
        return label, f"EXISTS(SELECT 1 FROM facets f WHERE f.image=i.id AND {sql})", args
    if kind == "tag":
        s, a = tag_sql(v)
        return f"tagged {v}", s, a
    if kind == "color":
        s, a = tag_sql(v, True, "palette")
        return f"colour {v}", s, a
    if kind == "folder":
        return f"in {v}", "i.folder_f LIKE ? ESCAPE '^'", [f"%{_like(f.replace('/', chr(92)))}%"]
    if kind == "library":
        ids = [r["id"] for r in db.rows("SELECT * FROM libraries") if f in (str(r["id"]), fold(r["name"])) or f in fold(r["name"]) or f in fold(r["label"])]
        return f"library {v}", f"i.library IN ({','.join(map(str, ids)) or -1})", []
    if kind == "name":
        return f"file {v}", "i.id IN (SELECT rowid FROM fts WHERE name LIKE ? ESCAPE '^')", [f"%{_like(f)}%"]
    if kind in ("prompt", "negative"):
        words = re.findall(r"\w+", f)
        return (f"{'prompt says' if kind == 'prompt' else 'negative says'} {v}", *_match(f"{kind} : {fts_quote(' '.join(words))}")) if words else None
    if kind == "seed":
        if not re.fullmatch(r"\d{1,20}", v) or int(v) >= 1 << 64:
            return None
        n = int(v)
        return f"seed {v}", "i.seed=?", [n - (1 << 64) if n >= 1 << 63 else n]
    if kind in ("steps", "cfg", "w", "h", "mp"):
        r = _range(v, op)
        if not r:
            return None
        s, a = _between({"mp": "(i.w*i.h/1000000.0)"}.get(kind, f"i.{kind}"), r)
        return f"{ {'w': 'width', 'h': 'height', 'mp': 'megapixels'}.get(kind, kind)} {(op or '')}{v.replace('..', '–')}", s, a
    if kind in ("before", "after", "date"):
        ends = [_dates(x) if x else None for x in f.split("..")] if ".." in f else [_dates(f)]
        if kind == "date" and len(ends) == 2 and any(ends):
            lo, hi = ends[0][0] if ends[0] else 0, ends[1][1] if ends[1] else 9e12
            return f"made {v.replace('..', ' – ')}", "i.mtime>=? AND i.mtime<?", [lo, hi]
        if len(ends) != 1 or not ends[0]:
            return None
        a, b = ends[0]
        return {"before": (f"before {v}", "i.mtime<?", [a]), "after": (f"since {v}", "i.mtime>=?", [a]),
                "date": (f"made {v}", "i.mtime>=? AND i.mtime<?", [a, b])}[kind]
    if kind == "favorite":
        yes = f in ("true", "yes", "1", "evet", "on")
        return ("favorites" if yes else "not favorites"), ("" if yes else "NOT ") + IS["favorite"], []
    if kind == "has":
        key = f.replace("_", "-")
        return (f"has {key}" if "missing" not in key and "no-" not in key else key.replace("missing-", "no ").replace("no-", "no "), HAS[key], []) if key in HAS else None
    if kind == "is":
        if f in SHAPES:
            return f, "i.w IS NOT NULL AND " + _shape(f), []
        return (f, IS[f], []) if f in IS else None
    if kind == "source":
        return f"source {v}", "i.source=?", [{"a1111": "a1111", "comfy": "comfyui"}.get(f, f)]
    if kind == "format":
        return f"format {v}", "i.fmt=?", [{"jpg": "JPEG"}.get(f, v.upper())]
    return None


def _shape(name):
    return re.sub(r"\b([wh])\b", r"i.\1", SHAPES[name])


def _like(s):
    return re.sub(r"([%_^])", r"^\1", s)


def parse(text: str) -> Query:
    q = Query(text)
    shapes, free = [], []
    for m in _TOKEN.finditer(text):
        neg, key, op, val, extra, phrase, word = m.groups()
        raw, neg = m.group(0), bool(neg)
        if key:
            kind = KEYS.get(fold(key))
            made = _filter(kind, val.strip('"'), op, extra) if kind else None
            if not made and extra and kind:       # model:foo:0.8 style names keep their tail
                made = _filter(kind, (val + extra).strip('"'), op, None)
            if made:
                label, sql, args = made
                q.clauses.append(Clause(kind, ("not " if neg else "") + label, raw, sql, args, neg))
                continue
            if kind:
                q.warnings.append({"raw": raw, "message": f"“{raw}” isn't a value {key}: understands, so it is searched as words.", "fix": _fix_value(kind, val)})
            elif re.fullmatch(r"[^\W\d_]{2,12}", key) and (near := difflib.get_close_matches(fold(key), KEYS, 1, .7)):
                q.warnings.append({"raw": raw, "message": f"There is no “{key}:” filter, so it is searched as words.", "fix": raw.replace(key, near[0], 1)})
            phrase = val.strip('"') if val.startswith('"') else None
            word = None if phrase else f"{key} {val}"
        if phrase is not None:
            words = re.findall(r"\w+", fold(phrase))
            if not words:
                continue
            s, a = _match(f"{{name prompt models}} : {fts_quote(' '.join(words))}")
            t, b = tag_sql(phrase, exact=True)
            q.clauses.append(Clause("phrase", ("not " if neg else "") + f"“{phrase}”", raw, f"({s} OR {t})", a + b, neg))
            if not neg:
                q.phrases.append(phrase)
            continue
        if fold(word) in SHAPES:
            shapes.append((fold(word), raw, neg, word))
            free.append((word, raw))
            continue
        words = re.findall(r"\w+", fold(word))
        if not words:
            continue
        if neg and len(word) > 1:
            s, a = _word_sql(" ".join(words))
            q.clauses.append(Clause("exclude", f"without {word}", raw, s, a, True))
        else:
            free.append((word, raw))
    # "portrait" is a shape next to filters, but a subject inside a sentence ("portrait of a diver")
    alone = len(free) == len(shapes)
    for name, raw, neg, word in shapes:
        if alone or neg:
            q.clauses.append(Clause("shape", ("not " if neg else "") + name, raw, _shape(name), [], neg))
            free = [f for f in free if f[1] is not raw and f != (word, raw)]
        else:
            q.warnings.append({"raw": raw, "message": f"“{word}” is read as part of your description.", "fix": f"is:{name}", "soft": True})
    q.free = " ".join(w for w, _ in free)
    q.words = [w for f, _ in free for w in re.findall(r"\w+", fold(f))]
    return q


def _fix_value(kind, val):
    options = {"has": HAS, "is": {**IS, **SHAPES}}.get(kind)
    near = difflib.get_close_matches(fold(val), options, 1, .5) if options else None
    return f"{kind}:{near[0]}" if near else None
