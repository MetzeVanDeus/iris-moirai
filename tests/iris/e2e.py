"""Drives the real app in Edge. Needs a running IRIS with at least 60 varied pictures, and `pip install playwright`.
    python tests/iris/e2e.py [url]
"""
import sys
import time

from playwright.sync_api import sync_playwright

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:7717/") + "?test"
passed, failed = 0, []


def check(name, ok, detail=""):
    global passed
    print(("ok   " if ok else "FAIL ") + name, "" if ok else detail)
    if ok:
        passed += 1
    else:
        failed.append(name)


def near(a, b, by=2):
    return a is not None and b is not None and all(abs(x - y) <= by for x, y in zip(a, b))


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="msedge", headless=True)
    page = b.new_page(viewport={"width": 1920, "height": 1080}, bypass_csp=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    js, key, wait = page.evaluate, page.keyboard.press, lambda s=.9: time.sleep(s)
    rect = lambda i: js("i => { const r = iris.wall.rect(i); return r && [r.left, r.top, r.width, r.height] }", i)  # noqa: E731
    page.goto(URL)
    page.wait_for_function("window.iris && iris.wall.tiles.size > 5")
    wait()

    art = js("""() => { const l = iris.wall.l; let a = 0; for (let i = 0; i < l.y.length; i++) a += l.w[i] * Math.max(0, Math.min(1080, l.y[i] + l.h[i]) - Math.max(0, l.y[i])); return a / innerWidth / 1080 }""")
    check(f"art covers at least 85% of the window ({art:.1%})", art >= .85)
    check("tiles keep their picture's proportions", js("() => iris.result.ids.every((_, i) => Math.abs(iris.wall.l.w[i] / iris.wall.l.h[i] - iris.result.w[i] / iris.result.h[i]) < .02)"))

    # open from the middle of the wall and come back to exactly the same place
    js("scrollTo(0, 1400)"); wait()
    i = js("iris.wall.inView().find(id => { const r = iris.wall.rect(id); return r.top > 150 && r.bottom < 900 })")
    before, y = rect(i), js("scrollY")
    page.mouse.click(before[0] + 20, before[1] + 20); page.wait_for_timeout(16)
    f = js("(() => { const r = iris.viewer.frame.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })()")
    check("the viewer starts at the tile", abs(f[0] - before[0]) < 420 and f[2] < 1300, f"{before} {f}")
    wait(1.2)
    check("the full original replaces the preview", js("!!iris.viewer.pic.querySelector('.full.on') && iris.viewer.pic.querySelector('.full').naturalWidth === iris.viewer.m.w"))
    key("Escape"); wait()
    check("closing returns to the same scroll position", js("scrollY") == y)
    check("the tile is where it was", near(rect(i), before))
    check("keyboard focus is back on the tile", js("document.activeElement.id_") == i)
    check("the viewer is gone", js("document.querySelector('.viewer').hidden"))

    # interrupt the opening half way
    page.mouse.click(before[0] + 20, before[1] + 20); page.wait_for_timeout(90); key("Escape"); wait()
    check("an interrupted opening still closes cleanly", js("document.querySelector('.viewer').hidden && !document.querySelector('.lifted')") and near(rect(i), before))

    # walking far away inside the viewer, then closing: the wall follows
    page.mouse.click(before[0] + 20, before[1] + 20); wait(.4)
    for _ in range(40):
        key("ArrowRight"); page.wait_for_timeout(25)
    wait(.6)
    j = js("iris.viewer.id")
    check("40 quick steps end on a picture that is really shown", js("iris.nav.state.open") == j and js("iris.viewer.stage.children.length") == 1, js("iris.viewer.stage.children.length"))
    check("at most three originals are held", js("iris.viewer.cache.size") <= 3)
    key("Escape"); wait(1.1)
    r = rect(j)
    check("the wall came along to the picture last seen", r is not None and r[1] < 1080 and r[1] + r[3] > 0, r)

    # zoom, on a wide picture: one narrower than the window is kept centred instead
    k = js("iris.wall.inView().find(id => { const r = iris.wall.rect(id); return r.top > 60 && r.bottom < 960 && r.width / r.height > 1.7 && r.width / r.height < 1.9 })"); r = rect(k)
    page.mouse.click(r[0] + 9, r[1] + 9); wait()
    page.mouse.move(700, 400)
    point = "(() => { const r = iris.viewer.frame.getBoundingClientRect(); return [(700 - r.left) / r.width, (400 - r.top) / r.height] })()"
    p0 = js(point); page.mouse.wheel(0, -600); wait(); p1 = js(point)
    check("wheel zoom keeps the point under the cursor", near(p0, p1, .02), f"{p0} {p1}")
    key("1"); wait(.7)
    check("1 shows actual pixels", js("Math.abs(iris.viewer.frame.getBoundingClientRect().width * devicePixelRatio - iris.viewer.m.w) < 3") or js("iris.viewer.actual < 1"))
    key("0"); wait(.6); page.mouse.dblclick(800, 450); wait(.7)
    check("double click zooms", js("!iris.viewer.isFit"))
    key("Escape"); wait(.6); check("Escape first returns to fit", js("iris.viewer.isFit && iris.viewer.isOpen"))
    key("h"); wait(.6); check("H hides everything but the picture", js("iris.viewer.bare && getComputedStyle(iris.viewer.dock).opacity === '0'")); key("h")

    # favorite from the viewer
    fav = js("iris.wall.fav.has(iris.viewer.id)"); m = js("iris.viewer.id")
    key("f"); wait(.5); check("F toggles favorite and it is stored", page.request.get(f"{URL.split('?')[0]}api/images/{m}").json()["fav"] != fav)
    key("f"); wait(.5); key("Escape"); wait()

    # density: the picture under the pointer stays
    js("scrollTo(0, 1200)"); wait(.5)
    a = js("iris.wall.inView().find(id => { const r = iris.wall.rect(id); return r.top > 200 && r.bottom < 800 })"); r = rect(a); cy = r[1] + r[3] / 2
    page.mouse.move(r[0] + r[2] / 2, cy); page.keyboard.down("Control"); page.mouse.wheel(0, -200); page.keyboard.up("Control"); wait()
    r2 = rect(a)
    check("changing size keeps the picture under the pointer at its height", r2 is not None and abs(r2[1] + r2[3] / 2 - cy) < 3, f"{r} {r2}")
    key("Control+0"); wait()

    # search: typing is never intercepted, stale answers never win, back restores the wall
    js("scrollTo(0, 900)"); wait(.6); y = js("scrollY"); ids = js("iris.result.ids.length")
    key("/"); page.keyboard.type("fsw exm", delay=30); wait(.3)
    check("shortcut letters are just letters while typing", js("document.querySelector('.field input').value") == "fsw exm" and js("iris.nav.state.page") == "wall")
    page.keyboard.press("Control+a")
    for q in ["neon", "fox", "cat", "lighthouse"]:
        page.keyboard.press("Control+a"); page.keyboard.type(q, delay=12)
    wait(2.5)
    truth = page.request.post(URL.split("?")[0] + "api/search", headers={"X-IRIS": "1"}, data={"q": "lighthouse", "wait": 60}).json()["ids"]
    wait(.5)
    check("after rapid typing the wall shows the last question", js("iris.result.ids") == truth)
    check("the count is shown", js("document.querySelector('.field output').textContent") == str(len(truth)))
    key("Enter"); wait(.3); key("Escape"); wait()
    check("one step back restores the wall and its place", js("iris.nav.state.q") == "" and js("iris.result.ids.length") == ids and abs(js("scrollY") - y) < 2, f"{js('iris.nav.state.q')} {js('scrollY')} {y}")

    # exploring: a trail of three, back through all of it
    k = js("iris.wall.inView()[4]"); place = rect(k)
    trail = []
    for step in range(3):
        trail.append(js("[iris.nav.state.refs.join(), Math.round(scrollY)]"))
        js("id => iris.wall.on.explore(id)", k if step == 0 else js("iris.result.ids[5]")); wait(1.6)
        check(f"exploration {step + 1} leads with its anchor", js("iris.result.ids[0]") == js("iris.nav.state.refs[0]"))
        js("scrollTo(0, 300)"); wait(.5)
    check("the trail remembers where it came from", js("iris.nav.state.trail.length") == 2)
    for want in reversed(trail):
        key("Escape"); wait(.8)
        got = js("[iris.nav.state.refs.join(), Math.round(scrollY)]")
        check(f"back to {want}", got[0] == want[0] and abs(got[1] - want[1]) < 3, got)
    check("the first wall is exactly where it was left", near(rect(k), place), f"{rect(k)} {place}")

    # several references and a phrase
    two = js("iris.wall.inView().slice(0, 2)")
    for t in two:
        js("id => iris.wall.on.pick(id)", t)
    page.get_by_role("button", name="Explore together").click(); wait(1.5)
    check("two references are explored together", js("iris.nav.state.refs") == two)
    key("/"); page.keyboard.type("warmer colours"); wait(1.5)
    check("a phrase steers without losing the references", js("iris.nav.state.refs") == two and js("iris.result.steer") == ["warmer"])
    key("Escape"); wait(.3)

    # exploring from an open picture: it leads the new wall and can be seen
    js("iris.wall.on.open(iris.wall.inView()[2])"); wait(1.1); m = js("iris.viewer.id"); key("e"); wait(1.8)
    check("exploring from the viewer keeps its picture in sight", js("m => iris.result.ids[0] === m && getComputedStyle(iris.wall.tiles.get(m)).visibility === 'visible'", m))
    key("Escape"); wait(.8); key("Escape"); wait(.8)

    # deep link: the picture opens although no wall was ever shown, and closing lands on the wall
    page.goto("about:blank"); page.goto(f"{URL}#/?open={k}"); page.wait_for_function("window.iris && iris.viewer.isOpen"); wait()
    check("a direct link opens the picture", js("iris.viewer.id") == k)
    key("Escape"); wait(1.1); check("and closes onto the wall", js("iris.wall.shown && !iris.viewer.isOpen && iris.wall.inView().includes(iris.wall.focus)"))

    # the first folder was just added: welcome page to wall without a reload
    js("iris.nav.go({ page: 'welcome' })"); wait(.5); js("iris.nav.go({ page: 'wall' })"); wait()
    check("the search bar is there after the welcome page", js("getComputedStyle(document.querySelector('.bar')).visibility") == "visible")

    # keyboard only
    key("ArrowRight"); key("ArrowDown"); wait(.3)
    at = js("document.activeElement.id_"); key("Enter"); wait(.8)
    check("arrows and Enter open the focused picture", at is not None and js("iris.viewer.id") == at)
    key("Escape"); wait()

    # fast scrolling leaves nothing behind
    for _ in range(12):
        page.mouse.wheel(0, 4000); page.wait_for_timeout(20)
    wait(1)
    check("after flying through, everything in view has its picture", js("iris.wall.inView().every(id => iris.wall.tiles.get(id)?.img?.naturalWidth > 0)"))
    check("only nearby tiles exist as elements", js("iris.wall.tiles.size") < 160, js("iris.wall.tiles.size"))
    check("no page errors", not errors, errors[:3])
    b.close()

print(f"\n{passed} passed, {len(failed)} failed")
sys.exit(bool(failed))
