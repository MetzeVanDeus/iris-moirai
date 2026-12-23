"""The query language, against a real index."""
import json

import pytest


@pytest.mark.parametrize("q,want", [
    ('model:Example lora:"film grain" cfg:4..6 portrait -tag:monochrome', {"spaces.png"}),
    ("seed:472918472", {"yağmurlu ışık.png"}),
    ("472918472", {"yağmurlu ışık.png"}),
    ("seed:18446744073709551615", {"long " + "x" * 180 + ".png"}),
    ("negative:bicycle", {"negative-only.png", "fog_00001_.png", "kite_00001_.png", "renamed.png"}),
    ("negative:umbrella", {"negative-only.png"}),
    ("umbrella", set()),
    ('"red poppies"', {"asked-red.png"}),
    ("folder:isiklari", {"yağmurlu ışık.png"}),
    ('folder:"Gece Işıkları"', {"yağmurlu ışık.png"}),
    ("YAĞMUR İZLANDA", {"yağmurlu ışık.png"}),
    ("gece yağmur altında neon ışıklı bir sokak", {"yağmurlu ışık.png"}),
    ("cfg:<3", {"fog_00001_.png", "kite_00001_.png", "renamed.png"}),
    ("lora:grain", {"kite_00001_.png", "spaces.png"}),
    ("is:ambiguous", {"renamed.png"}),
])
def test_queries(shared, q, want):
    assert set(shared.names(q, "exact")) == want


def test_missing_prompt_filter(shared):
    got = set(shared.names("has:missing-prompt landscape", "exact"))
    assert {"bare.png", "really-webp.png"} <= got and not got & {"asked-red.png", "spaces.png", "rotated.jpg"}


def test_dates_and_favorites(shared):
    i = shared.find("asked-red.png")
    shared.post("favorite", ids=[i], on=True)
    assert shared.names('"red poppies" before:2099-11-01 favorite:true', "exact") == ["asked-red.png"]
    assert shared.names('"red poppies" before:2001-11-01 favorite:true', "exact") == []
    shared.post("favorite", ids=[i], on=False)
    assert shared.names("favorite:true") == []


@pytest.mark.parametrize("q", ['"unclosed', "nonsense:thing", "cfg:abc", "-", "(((", 'lora:"', "* OR AND NOT", "'; DROP TABLE images; --", "before:2026-99-99", "a" * 5000, "\x00", "🌊 %_\\"])
def test_nothing_typed_can_break_the_search(shared, q):
    assert "ids" in shared.post("search", q=q)


def test_a_mistyped_filter_offers_the_fix(shared):
    assert shared.post("search", q="modle:Example")["warnings"][0]["fix"] == "model:Example"


def test_without_models_words_still_work(shared):
    r = shared.post("search", q="lighthouse", wait=5)
    assert r["semantic"] not in ("ready", "waking") and len(r["ids"]) >= 1


def test_damaged_files_are_named_and_skipped(shared):
    assert {p["name"] for p in shared.get("problems")} == {"half.png", "text.png"}


def test_orientation_and_real_format(shared):
    r = shared.get(f"images/{shared.find('rotated.jpg')}")
    assert (r["w"], r["h"]) == (240, 320)
    assert shared.get(f"images/{shared.find('really-webp.png')}")["format"] == "WEBP"


def test_thumbnail_and_original_are_served(shared):
    i = shared.find("asked-red.png")
    assert shared.raw("GET", f"/api/thumb/{i}/s")[1][8:12] == b"WEBP"
    assert shared.raw("GET", f"/api/file/{i}")[1] == (shared.root / "asked-red.png").read_bytes()


def test_only_the_own_page_is_let_in(shared):
    assert shared.raw("GET", "/api/state", headers={"Host": "evil.example"})[0] == 403
    assert shared.raw("GET", "/api/state", headers={"Origin": "http://evil.example"})[0] == 403
    assert shared.raw("GET", "/api/state", headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
    assert shared.raw("POST", "/api/quit", {}, {"X-IRIS": ""})[0] == 403
    assert shared.raw("GET", "/../iris/config.py")[0] == 404
    assert shared.raw("GET", "/..%2f..%2firis%2fconfig.py")[0] == 404
    assert shared.raw("GET", "/api/file/999999")[0] == 404


def test_no_upstream_or_destructive_route():
    from iris.server import app
    paths = {(m, r.path) for r in app.routes for m in getattr(r, "methods", None) or []}
    assert {p for m, p in paths if m == "DELETE"} == {"/api/collections/{i}", "/api/libraries/{i}"}
    assert not [p for _, p in paths if any(w in p for w in ("infinite_image", "move", "delete", "copy", "mkdir", "upload"))]


def test_originals_untouched(shared):
    from conftest import hashes
    assert hashes(shared.root) == shared.before


def test_graph_export_is_json(shared):
    code, body = shared.raw("GET", f"/api/images/{shared.find('fog_00001_.png')}/graph")
    assert code == 200 and json.loads(body)
