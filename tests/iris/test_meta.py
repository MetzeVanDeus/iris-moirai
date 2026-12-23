"""What IRIS reads out of files, without a server."""
import json

import pytest
from conftest import a1111, draw, save, two_branches

from iris import comfy, meta, text


def read(p):
    r = meta.read(str(p), p.stem)
    return {"prompt": None, "seed": None, "negative": None, **r["meta"], **r}


def test_each_output_gets_only_its_own_branch(tmp_path):
    fog = read(save(tmp_path / "fog_00001_.png", draw("#667"), graph=two_branches()))
    kite = read(save(tmp_path / "kite_00001_.png", draw("#667"), graph=two_branches()))
    assert (fog["prompt"], fog["seed"]) == ("a lighthouse in fog", 101)
    assert (kite["prompt"], kite["seed"]) == ("a red kite over dunes", 202)
    assert "Film Grain" not in json.dumps(fog["meta"]) and "Film Grain" in json.dumps(kite["meta"])
    assert fog["negative"] == "bicycle" and "bicycle" not in fog["prompt"]


def test_unclear_branch_is_reported_not_guessed(tmp_path):
    r = read(save(tmp_path / "renamed.png", draw("#667"), graph=two_branches()))
    assert r["prompt"] is None and r["seed"] is None
    assert len(r["candidates"]) == 2


@pytest.mark.parametrize("bad", ['{"1": {"class_type": "KS', "[]", "null", '{"1": 3}', '{"1":{"class_type":"SaveImage","inputs":{"images":["1",0]}}}', "[" * 5000])
def test_malformed_graphs_are_survived(tmp_path, bad):
    r = read(save(tmp_path / "x.png", draw("#667"), graph=bad))
    assert r["w"] == 320 and not r["prompt"]


def test_nan_in_graph():
    g = json.dumps(two_branches()).replace('"denoise": 1', '"denoise": NaN')
    assert comfy.load(g)


def test_parameters_with_lora_spaces(tmp_path):
    r = read(save(tmp_path / "a.png", draw("#667"), a1111("fisherman <lora:Film Grain v2.1 (soft):0.65>", "blurry", 14, 4.5)))
    assert r["seed"] == 14 and r["cfg"] == 4.5 and r["negative"] == "blurry"
    assert "Film Grain v2.1 (soft)" in json.dumps(r["meta"])


def test_turkish_folding():
    assert text.fold("GECE IŞIĞI İzlanda") == text.fold("gece ışığı izlanda") == text.fold("gece isigi izlanda")
    import unicodedata
    assert text.fold(unicodedata.normalize("NFD", "yağmur çölü")) == text.fold("yağmur çölü")


def test_semantic_copy_drops_syntax_and_boilerplate():
    s = text.clean_prompt("(masterpiece:1.4), best quality, ((a fox)) in snow <lora:x y:0.8>, 8k").lower()
    assert "fox" in s and "snow" in s
    assert not any(x in s for x in ("masterpiece", "lora", "1.4", "(", "<"))


def test_settings_lines():
    from scripts.iib.tool import read_settings
    for line, want in {
        "Steps: 20, Sampler: Euler a, Size: 512x768": [("Steps", "20"), ("Sampler", "Euler a"), ("Size", "512x768")],
        'Hashes: "a: 1, b: 2", T: x': [("Hashes", '"a: 1, b: 2"'), ("T", "x")],
        'Note: "say \\"hi, you\\"", T: x': [("Note", '"say \\"hi, you\\""'), ("T", "x")],
        'Open: "never, closed: 1': [("Open", '"never'), ("closed", "1")],
        "a phrase, (odd) Seed: 5, : 7, URL: http://x:80": [("Seed", "5"), ("URL", "http://x:80")],
        "Empty: , Last:": [("Empty", ""), ("Last", "")], "nothing here": [], "": [],
    }.items():
        assert read_settings(line) == want, line


def test_a_broken_settings_line_costs_no_more_than_its_length():
    import time

    from scripts.iib.tool import parse_generation_parameters
    t = time.perf_counter()
    for s in ("word " * 20000, 'a: "' + "\\" * 50000, 'a: "' + '\\"' * 20000, '"' * 50000, "a: b\nSteps: , " + "word " * 20000):
        parse_generation_parameters(s)
    assert time.perf_counter() - t < 3
