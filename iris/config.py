"""Where IRIS keeps things. Everything lives next to the app unless iris.json or IRIS_DATA says otherwise,
so the whole folder can be moved to another PC or drive."""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


class Mistake(Exception):
    """Something the user can put right; its text is shown as it is."""


def _settings() -> dict:
    """iris.json. A mistake in it stops the start: falling back to another data folder would look like lost favorites."""
    try:
        text = (ROOT / "iris.json").read_text("utf-8-sig")
    except OSError:
        return {}
    try:
        found = json.loads(text)
        if not isinstance(found, dict) or any(ord(c) < 32 for k in ("data", "models") for c in str(found.get(k) or "")) or not 0 < int(found.get("port") or 1) < 65536:
            raise ValueError
        return found
    except (ValueError, TypeError):
        raise Mistake(f"There is a mistake in {ROOT / 'iris.json'}.\n\nWrite every backslash in a path twice, for example\n{{\"data\": \"D:\\\\iris-data\"}}") from None


_local = _settings()
DATA = Path(os.environ.get("IRIS_DATA") or _local.get("data") or ROOT / "data")
if not DATA.is_absolute():
    DATA = ROOT / DATA
MODELS = Path(os.environ.get("IRIS_MODELS") or _local.get("models") or DATA / "models")
if not MODELS.is_absolute():
    MODELS = ROOT / MODELS
CACHE = DATA / "cache"
PORT = int(os.environ.get("IRIS_PORT") or _local.get("port") or 7717)

INDEX_DB = DATA / "index.db"              # rebuildable
ANNOTATIONS_DB = DATA / "annotations.db"  # yours: favorites, tags, collections, corrections
LOG = DATA / "iris.log"

EXTS = {".png", ".webp", ".jpg", ".jpeg", ".jfif", ".avif", ".gif", ".bmp"}

PARSER_V = 2   # bump: metadata is parsed again
THUMB_V = 3    # bump: pixels are processed again
CLEAN_V = 1    # bump: semantic prompt text (and its vectors) are rebuilt
VOCAB_V = 5    # bump: visual tags are scored again
CONCEPT_V = 3  # bump: UCE concepts are derived again


def ensure() -> None:
    for p in (DATA, CACHE, MODELS):
        p.mkdir(parents=True, exist_ok=True)
