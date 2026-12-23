"""What the MOIRAI experiment promises about artwork, rest and fallbacks. Needs a running experimental IRIS, Playwright and Pillow.
    python tests/iris/moirai.py [url]
"""
import io
import sys
import time

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:7717/"
URL, GPU = BASE + "?test", ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
failed = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name, "" if ok else detail)
    if not ok:
        failed.append(name)


def shot(page, clip=None):
    return Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")


def worst(a, b):
    return max(hi for _, hi in ImageChops.difference(a, b).getextrema())


with sync_playwright() as pw:
    def start(args=GPU, **k):
        b = pw.chromium.launch(channel="msedge", headless=True, args=args)
        p = b.new_page(**{"viewport": {"width": 1600, "height": 1200}, "bypass_csp": True, **k})
        p.errors = []
        p.on("pageerror", lambda e: p.errors.append(str(e)))
        p.goto(URL); p.wait_for_function("window.iris && iris.wall.tiles.size > 5"); time.sleep(2)
        return b, p

    b, p = start(viewport={"width": 1600, "height": 800}); js, key = p.evaluate, p.keyboard.press
    check("the light layer runs", js("iris.light.on"))
    asleep = "() => new Promise(r => { const n = iris.light.frames; setTimeout(() => r(iris.light.frames - n), 1500) })"
    time.sleep(1.5); check("a resting wall draws nothing", js(asleep) == 0)

    # artwork at rest: exactly the file's own pixels
    n = 0
    for i in js("iris.result.ids.filter((_, i) => iris.result.w[i] <= 1500 && iris.result.h[i] <= 1600).slice(0, 5)"):
        js("id => iris.wall.on.open(id)", i); time.sleep(1); p.mouse.move(800, 300); key("1"); time.sleep(1.2)
        r = js("(() => { const r = iris.viewer.frame.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })()")
        plain = b.new_page(viewport={"width": 1600, "height": 1600}, bypass_csp=True); plain.goto(f"{BASE}api/file/{i}")     # the same browser showing the bare file
        plain.evaluate("() => { const i = document.images[0]; document.body.style.cssText = 'margin:0'; i.style.cssText = 'position:absolute;left:0;top:0;width:' + i.naturalWidth + 'px;height:auto;max-width:none'; return i.decode() }")
        size = plain.evaluate("[document.images[0].naturalWidth, document.images[0].naturalHeight]"); real = shot(plain, {"x": 0, "y": 0, "width": size[0], "height": size[1]}); plain.close()
        x, y = max(0, round(r[0])), max(0, round(r[1])); ox, oy = x - round(r[0]), y - round(r[1]); w, h = min(real.width - ox, 1600 - x), min(real.height - oy, 700 - y)
        if abs(r[2] - real.width) > .6:
            key("Escape"); key("Escape"); time.sleep(.8); continue                       # small pictures are shown larger than their pixels
        n += 1
        d = worst(shot(p, {"x": x, "y": y, "width": w, "height": h}), real.crop((ox, oy, ox + w, oy + h)))
        check(f"picture {i} is shown pixel for pixel (largest difference {d} of 255)", d <= 1, d)
        key("Escape"); time.sleep(.6); js("iris.viewer.isOpen") and key("Escape"); time.sleep(.8)
    check("at least one picture was compared", n > 0)

    # the wall with its light layer equals the wall without it
    js("iris.light.aim(null)"); p.mouse.move(5, 795); time.sleep(1.8)
    area = {"x": 0, "y": 0, "width": 1580, "height": 700}; a = shot(p, area)
    js("document.querySelector('#light').style.display = document.querySelector('#ink').style.display = 'none'"); time.sleep(.2); c = shot(p, area)
    js("document.querySelector('#light').style.display = ''")
    check("at rest the light layer changes no pixel of the wall", worst(a, c) == 0)

    # interruption
    i = js("iris.wall.inView()[3]")
    for _ in range(5):
        js("id => iris.wall.on.open(id)", i); p.wait_for_timeout(70); key("Escape"); p.wait_for_timeout(70)
    time.sleep(1.4)
    check("opening and closing five times in a hurry ends clean", js("document.querySelector('.viewer').hidden && !document.querySelector('.lifted') && !document.querySelector('.opening') && document.querySelector('#wall').style.visibility === ''"))

    # inside
    js("id => iris.wall.on.open(id)", i); time.sleep(1)
    js("() => { const b = document.createElement('div'); b.className = 'toasts'; b.id = 'probe'; b.innerHTML = '<div class=toast style=\"width:900px;height:60px\"></div>'; document.body.append(b); iris.light.wake(); }"); time.sleep(.6)
    check("a message over the open picture stays black", max(hi for _, hi in shot(p, {"x": 0, "y": 0, "width": 900, "height": 60}).getextrema()) == 0)
    js("document.querySelector('#probe').remove()"); key("g"); time.sleep(3)
    check("G goes inside", js("iris.viewer.inside.on"))
    key("Enter"); time.sleep(2.2)
    j = js("iris.viewer.id")
    check("choosing a part makes it the whole", j != i and not js("iris.viewer.inside.on"))
    key("Escape"); time.sleep(1); check("and Escape returns to where it was", js("iris.viewer.id") == i)
    key("Escape"); time.sleep(1.2); check("then to the wall", js("iris.wall.shown && !iris.viewer.isOpen"))
    p.mouse.move(5, 795); time.sleep(2.5); k = js(asleep); check("everything rests again", k == 0, [k, js("[iris.light.target.key, iris.light.target.spin, iris.light.work, iris.light.drift, iris.light.until - performance.now()]")])

    # dialogs keep focus and give it back
    key("m"); time.sleep(.8)
    check("contents take the focus and the rest is inert", js("!!document.activeElement.closest('dialog') && document.querySelector('#wall').inert"))
    key("Escape"); time.sleep(.4); check("closing gives it back", js("!document.querySelector('dialog') && !document.querySelector('#wall').inert"))

    # the words of a search field stay a native field
    key("/"); p.keyboard.type("abc"); key("Shift+Home"); check("text is selected natively", js("getSelection().toString() === 'abc' || document.activeElement.selectionEnd - document.activeElement.selectionStart === 3"))
    key("Escape"); check("no errors", not p.errors, p.errors[:2]); b.close()

    b, p = start(reduced_motion="reduce")
    p.mouse.move(500, 300); p.wait_for_timeout(120); p.mouse.move(900, 300); time.sleep(.2)
    check("reduced motion: the body is simply there", p.evaluate("iris.light.raf === 0") and not p.evaluate("document.querySelector('.opening')")); check("reduced motion: no errors", not p.errors, p.errors[:2]); b.close()

    b, p = start(args=["--disable-gpu", "--disable-webgl", "--disable-3d-apis"])
    check("without WebGL the gallery still works", not p.evaluate("iris.light.on")); p.evaluate("iris.wall.on.open(iris.wall.inView()[2])"); time.sleep(1.2)
    check("and opens pictures", p.evaluate("iris.viewer.isOpen && iris.viewer.pic.querySelector('img').naturalWidth > 0")); p.keyboard.press("Escape"); time.sleep(1); check("and closes them", not p.evaluate("iris.viewer.isOpen"))
    check("without WebGL: no errors", not p.errors, p.errors[:2]); b.close()

    b, p = start(viewport={"width": 420, "height": 800})
    check("a narrow window has no sideways scrolling", p.evaluate("document.documentElement.scrollWidth <= innerWidth")); b.close()

print(f"\n{len(failed)} failed")
sys.exit(bool(failed))
