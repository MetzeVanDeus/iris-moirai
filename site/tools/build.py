"""Puts the website together. Nothing is compiled: files are copied, one is exchanged, and the template gets its numbers.

    python build.py <demo folder made by export.py, with say.json and say.bin> <folder with film.mp4, film-720.mp4, poster.jpg, social.jpg> <out folder>

The app is web/ as it is, except js/source.js, which here answers in the page (site/js/source.js, engine.js, query.js, say.js)."""
import base64, io, json, os, shutil, sys
from html import escape
from pathlib import Path

from PIL import Image

demo, media, out = map(Path, sys.argv[1:4])
here, web = Path(__file__).parents[1], Path(__file__).parents[2] / "web"
REPO = "https://github.com/MetzeVanDeus/iris-moirai"
VERSION = "0.9.0"
URL = "https://metzevandeus.github.io/iris-moirai/"
STORY = json.loads((here / "story.json").read_text("utf-8"))      # which pictures the page tells its story with

out.mkdir(parents=True, exist_ok=True)
for d in ("app", "js"):
    shutil.rmtree(out / d, ignore_errors=True)
shutil.copytree(web, out / "app", ignore=shutil.ignore_patterns("index.html", "manifest.webmanifest"))
for f in ("source", "engine", "query", "say"):
    shutil.copy(here / "js" / f"{f}.js", out / "app" / "js" / f"{f}.js")
(out / "js").mkdir()
for f in ("site", "descent", "sound"):
    shutil.copy(here / "js" / f"{f}.js", out / "js" / f"{f}.js")
for f in ("site.css", "voices.mp3"):
    shutil.copy(here / f, out / f)
(out / ".nojekyll").write_text("")


def link(a, b):                                                    # large files: linked if the disk allows it, else copied
    if b.exists() and b.stat().st_size == a.stat().st_size and b.stat().st_mtime == a.stat().st_mtime:
        return
    b.parent.mkdir(parents=True, exist_ok=True)
    b.unlink(missing_ok=True)
    try:
        os.link(a, b)
    except OSError:
        shutil.copy2(a, b)


for f in ("film.mp4", "film-720.mp4", "social.jpg"):
    link(media / f, out / f)
if demo.resolve() != (out / "demo").resolve():
    for f in demo.rglob("*"):
        if f.is_file():
            link(f, out / "demo" / f.relative_to(demo))

rows = json.loads((demo / "first.json").read_text("utf-8"))
index = json.loads((demo / "index.json").read_text("utf-8"))
index["collections"] = [dict(id=i + 1, name=n, state=s) for i, (n, s) in enumerate(STORY["collections"])]
(out / "demo" / "index.json").unlink(missing_ok=True)
(out / "demo" / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), "utf-8", newline="\n")
prompt = {r["id"]: r["prompt"] for r in index["images"]}
slot = {}
for i, r in enumerate(rows):
    slot.setdefault(r[4], []).append(i)
pick = lambda k: slot[STORY[k][0]][STORY[k][1]]  # noqa: E731
eye, p1, p2 = pick("eye"), pick("lost"), pick("lights")
b = io.BytesIO()
Image.open(demo / "m" / f"{rows[eye][0]}.webp").resize((72, 72), Image.LANCZOS).save(b, "WEBP", quality=70, method=6)
Image.open(media / "poster.jpg").convert("RGB").resize((1600, 900), Image.LANCZOS).save(out / "poster.webp", quality=76, method=6)
mean = "#%02x%02x%02x" % Image.open(media / "poster.jpg").convert("RGB").resize((1, 1), Image.BOX).getpixel((0, 0))
first = dict(eye=eye, p1=p1, p2=p2, film=mean, tiny="data:image/webp;base64," + base64.b64encode(b.getvalue()).decode(), pics=[r[:4] for r in rows])
mods = ["js/site.js", "js/descent.js"] + [f"app/js/{m}.js" for m in ("light", "util", "source", "engine", "query", "say")]
page = (here / "index.html").read_text("utf-8")
for k, v in dict(COUNT=len(rows), URL=URL, REPO=REPO, ZIP=f"{REPO}/releases/download/v{VERSION}/iris-moirai-{VERSION}-windows.zip", EYE=rows[eye][0], P1=rows[p1][0], P2=rows[p2][0],
                 A1=escape(prompt[rows[p1][0]]), A2=escape(prompt[rows[p2][0]]), FIRST=json.dumps(first, separators=(",", ":")), PRELOAD="\n".join(f'<link rel="modulepreload" href="{m}">' for m in mods) + '\n<link rel="preload" href="demo/atlas-0.webp" as="image">').items():
    page = page.replace(f"%{k}%", str(v))
(out / "index.html").write_text(page, "utf-8", newline="\n")
print(f"{len(rows)} pictures, {sum(f.stat().st_size for f in out.rglob('*') if f.is_file()) / 1e6:.0f} MB in {out}")
