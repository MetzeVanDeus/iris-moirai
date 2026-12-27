"""Exports one indexed IRIS library as static files for the website's demonstration. Reads the index of a running IRIS; changes nothing.

    python export.py <iris data folder> <library folder> <http://127.0.0.1:port> <out folder>

Out: index.json (everything the page needs to search and show), vectors.bin (int8), graphs.json, first.json (ids, shapes, colours),
atlas-0.webp (every picture, tiny), s/ m/ l/ (WebP copies at 384, 1024 and 1600 pixels). Paths, drive names and dates of your own never
leave: folder names below the library, file names, prompts and generation settings do, so export only what you mean to publish."""
import csv, io, json, sqlite3, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

data, lib, url, out = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4])
sys.path.insert(0, str(Path(__file__).parents[2]))
from iris import __version__, enrich, pixels  # noqa: E402

for d in "sml":
    (out / d).mkdir(parents=True, exist_ok=True)
con = sqlite3.connect(f"file:{(data / 'index.db').as_posix()}?mode=ro", uri=True)
con.row_factory = sqlite3.Row
rs = con.execute("SELECT * FROM images WHERE missing=0 AND error IS NULL AND cid IS NOT NULL ORDER BY id").fetchall()
space = con.execute("SELECT space FROM vectors WHERE kind='image' LIMIT 1").fetchone()[0]
vec = {k: {r["key"]: np.frombuffer(r["vec"], np.float16).astype(np.float32) for r in con.execute("SELECT key,vec FROM vectors WHERE kind=? AND space=?", (k, space))} for k in ("image", "prompt")}
short = lambda k: k and k[:12]  # noqa: E731
get = lambda p: urllib.request.urlopen(f"{url}/api/{p}").read()  # noqa: E731

images, tags, graphs = [], {}, {}
for r in rs:
    pal = json.loads(r["palette"])
    f = con.execute("SELECT name,prompt,negative,models,params FROM fts WHERE rowid=?", (r["id"],)).fetchone()
    images.append(dict(id=r["id"], cid=short(r["cid"]), tk=short(r["text_key"]), name=r["name"], folder=r["folder"], w=r["w"], h=r["h"], size=r["size"], mtime=round(r["mtime"]), added=round(r["mtime"]),
        fmt=r["fmt"], source=r["source"], prompt=r["prompt"], negative=r["negative"], model=r["model"], seed=None if r["seed"] is None else str(r["seed"] % (1 << 64)), steps=r["steps"], cfg=r["cfg"], sampler=r["sampler"], scheduler=r["scheduler"],
        color=r["color"], palette=pal, tones=[round(float(x), 2) for x in pixels.tones(pal)], meta=json.loads(r["meta"] or "{}"), graph=bool(r["raw"]), recipe=r["recipe"] and r["recipe"][:10], fts=[x or "" for x in f],
        facets=[list(x) for x in con.execute("SELECT kind,value,norm,stage,strength FROM facets WHERE image=?", (r["id"],))]))
    if r["raw"]:
        graphs[r["id"]] = json.loads(get(f"images/{r['id']}/graph"))
    for k in (r["cid"], r["text_key"]):
        if k and short(k) not in tags:
            tags[short(k)] = [[t["tag"], t["source"], t["grp"], round(t["score"] or 0, 3), None] for t in con.execute("SELECT * FROM auto_tags WHERE key=?", (k,))]

h = np.array([r["phash"] for r in rs], np.int64).astype(np.uint64)
ar = np.array([r["w"] / r["h"] for r in rs])
near = [[rs[i]["id"], rs[j]["id"]] for i, j in zip(*np.nonzero(np.triu(np.bitwise_count(h[:, None] ^ h[None]) <= 4, 1))) if abs(ar[i] - ar[j]) < .02]

ik, pk = list(dict.fromkeys(r["cid"] for r in rs)), list(dict.fromkeys(r["text_key"] for r in rs if r["text_key"]))
t = enrich.Tagger()
raw = con.execute("SELECT vec FROM vectors WHERE kind='vocab' AND space=? AND key LIKE 'vocab:%'", (space,)).fetchone()[0]
t.vec, t.space = np.frombuffer(raw, np.float16).astype(np.float32).reshape(len(t.tags), -1), space
I, P = np.stack([vec["image"][k] for k in ik]), np.stack([vec["prompt"][k] for k in pk])
t.calibrate(I)
M = np.concatenate([I, P, t.vec])
q = np.round(M / np.abs(M).max(1, keepdims=True) * 127).astype(np.int8)
q.tofile(out / "vectors.bin")


def unit(m):
    m = m.astype(np.float32)
    return m / np.linalg.norm(m, axis=1, keepdims=True)


# what rounding to one byte does to the order of things
for name, a, b in (("pictures", I, q[:len(I)]), ("prompts", P, q[len(I):len(I) + len(P)])):
    A, B = unit(a) @ unit(a).T, unit(b) @ unit(b).T
    ta, tb = np.argsort(-A, 1)[:, 1:21], np.argsort(-B, 1)[:, 1:21]
    print(f"int8, {name}: cosine to the original {np.mean((unit(a) * unit(b)).sum(1)):.6f}, nearest 20 kept {np.mean([len(set(x) & set(y)) / 20 for x, y in zip(ta, tb)]):.4f}")

dump = lambda n, o: (out / n).write_text(json.dumps(o, ensure_ascii=False, separators=(",", ":")), "utf-8")  # noqa: E731
dump("index.json", dict(version=__version__, name="Demonstration", images=images, tags=tags, near=near, collections=[], vec=dict(image=[short(k) for k in ik], prompt=[short(k) for k in pk]),
    vocab=dict(tags=[[g, n] for g, n, _ in t.tags], mean=[round(float(x), 5) for x in t.mean], std=[round(float(x), 5) for x in t.std])))
dump("graphs.json", graphs)
dump("first.json", [[r["id"], r["w"], r["h"], r["color"], r["name"].rsplit("_", 2)[0]] for r in rs])


def copies(r):
    im = Image.open(lib / r["rel"]).convert("RGB")
    for d, px, ql in (("l", 1600, 82), ("m", 1024, 78), ("s", 384, 74)):
        c = im.copy()
        c.thumbnail((px, px), Image.LANCZOS)
        c.save(out / d / f"{r['id']}.webp", quality=ql, method=6)
    return im.resize((64, 64), Image.LANCZOS), im.resize((160, 160), Image.LANCZOS)


def sheet(tiles, px, cols, name, ql):
    a = Image.new("RGB", (cols * px, -(-len(tiles) // cols) * px))
    for i, x in enumerate(tiles):
        a.paste(x, (i % cols * px, i // cols * px))
    a.save(out / name, quality=ql, method=6)


with ThreadPoolExecutor(8) as ex:
    tiny = list(ex.map(copies, rs))
sheet([a for a, _ in tiny], 64, 16, "atlas-0.webp", 58)                      # the first look at everything, in one request
for i in range(0, len(tiny), 70):
    sheet([b for _, b in tiny[i:i + 70]], 160, 10, f"atlas-{i // 70 + 1}.webp", 70)      # and then a sharper one
print(len(rs), "pictures;", ", ".join(f"{p.name} {sum(f.stat().st_size for f in (p.glob('*') if p.is_dir() else [p])) / 1e6:.2f} MB" for p in sorted(out.iterdir())))
