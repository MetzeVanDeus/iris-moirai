"""Files come, go, move and return; what you made of them stays."""
import os
import shutil
import subprocess
import sys
import time

import pytest
from conftest import Iris, a1111, draw, hashes, library, save


def test_new_file_to_favorite_to_restart(iris, tmp_path):
    root = library(tmp_path / "art")
    iris.add(root)
    save(root / "new.png", draw("#09c", n=77), a1111("a submarine under ice", "", 777))
    iris.until(lambda: iris.names("submarine", "exact") == ["new.png"], 20)
    iris.settled()
    i = iris.find("new.png")
    iris.post("favorite", ids=[i], on=True)
    iris.post("tag", ids=[i], tag="keepers", state="manual")
    iris.post("collections", name="Ice", state={"q": "submarine"})
    assert iris.quit() == 0
    iris.start()
    assert iris.names("favorite:true tag:keepers") == ["new.png"]
    assert iris.get("collections")[0]["count"] == 1


def test_half_written_file_is_picked_up_when_complete(iris, tmp_path):
    root = tmp_path / "art"
    save(root / "a.png", draw("#09c", n=1))
    iris.add(root)
    whole = save(tmp_path / "x.png", draw("#c33", n=5), a1111("slowly written", "", 5)).read_bytes()
    with open(root / "slow.png", "wb") as f:
        f.write(whole[:len(whole) // 2])
        f.flush()
        import time
        time.sleep(3)
        f.write(whole[len(whole) // 2:])
    iris.until(lambda: iris.names("slowly", "exact") == ["slow.png"], 40)
    iris.until(lambda: not iris.get("problems"), 5)


def test_moved_and_renamed_files_keep_everything(iris, tmp_path):
    root = library(tmp_path / "art")
    iris.add(root)
    i = iris.find("asked-red.png")
    iris.post("favorite", ids=[i], on=True)
    (root / "Yeni klasör").mkdir()
    shutil.move(root / "asked-red.png", root / "Yeni klasör" / "kırmızı.png")
    iris.until(lambda: iris.names("favorite:true") == ["kırmızı.png"], 20)
    assert iris.names("asked", "exact") == []
    # and while IRIS is not looking
    iris.quit()
    shutil.move(root / "Yeni klasör" / "kırmızı.png", root / "back.png")
    os.utime(root / "back.png")
    iris.start()
    iris.until(lambda: iris.names("favorite:true") == ["back.png"], 20)


def test_replaced_file_is_read_again_and_same_name_elsewhere_is_separate(iris, tmp_path):
    root = tmp_path / "art"
    save(root / "one" / "x.png", draw("#09c", n=1), a1111("first"))
    save(root / "two" / "x.png", draw("#c90", n=2), a1111("second"))
    iris.add(root)
    assert len(iris.names("x.png", "exact")) == 2
    save(root / "one" / "x.png", draw("#0c9", n=3), a1111("third"))
    iris.until(lambda: len(iris.names("third", "exact")) == 1 and not iris.names("first", "exact"), 20)
    assert len(iris.names("second", "exact")) == 1


def test_killed_in_the_middle_then_resumes(tmp_path):
    root = tmp_path / "art"
    for n in range(220):
        save(root / f"{n:03}.png", draw((n, 90, 255 - n), (1400, 1000), n), a1111(f"number{n}", "", n))
    before = hashes(root)
    x = Iris(tmp_path / "data").start()
    try:
        x.post("libraries", path=str(root))
        x.until(lambda: 5 < 220 - x.get("state")["index"]["pixels_left"] < 215 and not x.get("state")["index"]["meta_left"], 40)
        x.kill()
        x.start()
        assert 0 < x.get("state")["index"]["pixels_left"] < 215, "should continue, not start again"
        x.settled()
        assert x.post("search", q="", collapse=False)["total"] == 220
        assert not x.get("problems")
        assert hashes(root) == before
    finally:
        x.kill()


def test_pause_and_resume(iris, tmp_path):
    iris.post("pause", index=True)
    root = library(tmp_path / "art")
    iris.post("libraries", path=str(root))
    iris.until(lambda: iris.get("state")["index"]["meta_left"] >= 12)
    import time
    time.sleep(1.5)
    assert iris.get("state")["index"]["meta_left"] >= 12
    iris.post("pause", index=False)
    iris.settled()


def test_deleting_the_index_keeps_your_work(iris, tmp_path):
    root = library(tmp_path / "art")
    iris.add(root)
    i = iris.find("spaces.png")
    iris.post("favorite", ids=[i], on=True)
    iris.post("tag", ids=[i], tag="harbour", state="manual")
    iris.post("tag-rule", tag="harbour", target="harbor")
    iris.quit()
    for p in (tmp_path / "data").glob("index.db*"):
        p.unlink()
    iris.start()
    iris.add(root)
    assert iris.names("favorite:true tag:harbor") == ["spaces.png"]


def test_a_folder_that_holds_iris_itself_does_not_show_its_previews(iris, tmp_path):
    library(tmp_path / "art")
    iris.add(tmp_path)
    assert len(list((tmp_path / "data" / "cache").rglob("*.webp"))) > 8
    first = iris.names("")
    iris.post("rescan")
    time.sleep(2)
    assert iris.names("") == first and all("art" in x["folder"] for x in [iris.call("GET", f"images/{iris.find(first[0])}")])


@pytest.mark.parametrize("path", ["", "art", ".", "C:art"])
def test_half_a_path_is_not_guessed(iris, path):
    assert iris.raw("POST", "/api/libraries", {"path": path})[0] == 400


def test_removing_a_folder_leaves_the_files_and_no_previews(iris, tmp_path):
    root, other = library(tmp_path / "art"), tmp_path / "other"
    other.mkdir()
    (other / "copy.png").write_bytes((root / "spaces.png").read_bytes())      # the same picture, in a folder that stays
    before, lib = hashes(root), iris.add(root)
    iris.add(other)
    iris.post("favorite", ids=[iris.find("asked-red.png")], on=True)
    cache = tmp_path / "data" / "cache"
    assert len(list(cache.rglob("*.webp"))) > 8
    iris.call("DELETE", f"libraries/{lib}")
    iris.until(lambda: len(list(cache.rglob("*.webp"))) == 1)
    assert iris.names("") == ["copy.png"]
    assert iris.raw("GET", f"/api/thumb/{iris.find('copy.png')}/m")[0] == 200
    assert hashes(root) == before
    iris.add(root)
    assert iris.names("favorite:true") == ["asked-red.png"]


def test_overlapping_folders_are_refused(iris, tmp_path):
    root = library(tmp_path / "art")
    iris.add(root)
    assert iris.raw("POST", "/api/libraries", {"path": str(root / "Gece Işıkları")})[0] == 400
    assert iris.raw("POST", "/api/libraries", {"path": str(tmp_path)})[0] == 400
    assert iris.raw("POST", "/api/libraries", {"path": str(tmp_path / "nowhere")})[0] == 400


def test_library_goes_away_and_returns(iris, tmp_path):
    """The root stops existing, as it does when a disk is unplugged or a NAS sleeps."""
    root = library(tmp_path / "art")
    iris.add(root)
    total, i = iris.post("search", q="")["total"], iris.find("asked-red.png")
    on = lambda v: iris.get("state")["libraries"][0]["online"] is v  # noqa: E731
    iris.quit()                       # with IRIS running, Windows would refuse to rename a watched folder
    root.rename(tmp_path / "away")
    iris.start()
    iris.until(lambda: on(False), 25)
    assert iris.post("search", q="")["total"] == total
    assert iris.raw("GET", f"/api/thumb/{i}/m")[0] == 200
    assert iris.raw("GET", f"/api/file/{i}")[0] == 404
    iris.post("favorite", ids=[i], on=True)
    iris.post("rescan")
    (tmp_path / "away").rename(root)
    iris.until(lambda: on(True), 25)
    iris.settled()
    assert iris.raw("GET", f"/api/file/{i}")[0] == 200
    assert iris.names("favorite:true") == ["asked-red.png"]
    assert iris.post("search", q="")["total"] == total


@pytest.mark.skipif(sys.platform != "win32", reason="Windows drives")
def test_disk_comes_back_under_another_letter(monkeypatch):
    from iris import volumes
    lib = {"kind": "removable", "volume": "ABCD-1234", "path": "E:\\Art", "rel_root": "Art"}
    disks = {"E:\\": ("0000-0001", "other"), "F:\\": ("ABCD-1234", "mine")}
    monkeypatch.setattr(volumes, "drives", lambda: list(disks))
    monkeypatch.setattr(volumes, "volume", disks.get)
    monkeypatch.setattr(volumes, "isdir", lambda p: p == "F:\\Art")
    assert volumes.resolve(lib) == "F:\\Art"
    del disks["F:\\"]
    assert volumes.resolve(lib) is None, "another disk under the old letter is not this library"


@pytest.mark.skipif(sys.platform != "win32", reason="Windows drives")
def test_subst_letter_is_seen_through(tmp_path):
    from iris import volumes
    letter = next(c for c in "YXWVUTSRQ" if not os.path.exists(c + ":\\"))
    subprocess.run(["subst", letter + ":", str(tmp_path)], check=True)
    try:
        assert volumes.describe(letter + ":\\")["path"] == str(tmp_path)
        assert volumes.describe(letter + ":\\a\\b")["path"] == str(tmp_path / "a" / "b")
    finally:
        subprocess.run(["subst", letter + ":", "/d"])
