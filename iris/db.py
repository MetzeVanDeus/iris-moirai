"""Two SQLite files: index.db can be deleted and rebuilt; annotations.db holds what you made."""
import sqlite3
import threading
from contextlib import contextmanager

from . import config

INDEX = """
CREATE TABLE IF NOT EXISTS libraries(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,      -- local | removable | network
  path TEXT NOT NULL, volume TEXT, label TEXT, rel_root TEXT,          -- volume serial + path below it survive a new drive letter
  online INTEGER NOT NULL DEFAULT 1, added REAL NOT NULL, scanned REAL, error TEXT);
CREATE TABLE IF NOT EXISTS images(
  id INTEGER PRIMARY KEY, library INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  rel TEXT NOT NULL, name TEXT NOT NULL, folder TEXT NOT NULL, folder_f TEXT NOT NULL,
  size INTEGER NOT NULL, mtime REAL NOT NULL, first_seen REAL NOT NULL,
  missing INTEGER NOT NULL DEFAULT 0, error TEXT, tries INTEGER NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0,
  w INTEGER, h INTEGER, fmt TEXT, cid TEXT, pixel TEXT, phash INTEGER, color TEXT, palette TEXT,
  meta_v INTEGER NOT NULL DEFAULT 0, thumb_v INTEGER NOT NULL DEFAULT 0,
  source TEXT, prompt TEXT, negative TEXT, text_key TEXT, meta TEXT, raw BLOB,
  model TEXT, seed INTEGER, steps REAL, cfg REAL, sampler TEXT, scheduler TEXT, recipe TEXT,
  UNIQUE(library, rel));
CREATE INDEX IF NOT EXISTS i_time ON images(mtime DESC, id DESC);
CREATE INDEX IF NOT EXISTS i_seen ON images(first_seen DESC);
CREATE INDEX IF NOT EXISTS i_cid ON images(cid);
CREATE INDEX IF NOT EXISTS i_seed ON images(seed);
CREATE INDEX IF NOT EXISTS i_recipe ON images(recipe);
CREATE INDEX IF NOT EXISTS i_text ON images(text_key);
CREATE INDEX IF NOT EXISTS i_meta ON images(meta_v);
CREATE INDEX IF NOT EXISTS i_thumb ON images(thumb_v);
CREATE INDEX IF NOT EXISTS i_count ON images(missing, library, meta_v, thumb_v, cid, text_key, (error IS NOT NULL), (prompt IS NOT NULL), (source IS NOT NULL), (raw IS NOT NULL));
CREATE TABLE IF NOT EXISTS facets(
  image INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, value TEXT NOT NULL, norm TEXT NOT NULL, stage TEXT, strength REAL);
CREATE INDEX IF NOT EXISTS f_image ON facets(image);
CREATE INDEX IF NOT EXISTS f_norm ON facets(kind, norm);
CREATE TABLE IF NOT EXISTS auto_tags(                 -- keyed by content, so copies and moves cost nothing
  key TEXT NOT NULL, tag TEXT NOT NULL, source TEXT NOT NULL,  -- pixels | palette | prompt
  grp TEXT, score REAL, ref TEXT, PRIMARY KEY(key, source, tag)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS t_tag ON auto_tags(tag);
CREATE TABLE IF NOT EXISTS vectors(
  key TEXT NOT NULL, kind TEXT NOT NULL, space TEXT NOT NULL,  -- kind: image (key=cid) | prompt (key=text hash) | query
  vec BLOB NOT NULL, PRIMARY KEY(space, kind, key)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS concepts(key TEXT NOT NULL, concept INTEGER NOT NULL, score REAL NOT NULL, PRIMARY KEY(key, concept)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS done(key TEXT NOT NULL, stage TEXT NOT NULL, PRIMARY KEY(stage, key)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(name, prompt, negative, models, params, tokenize="unicode61 remove_diacritics 0");
"""

ANNOTATIONS = """
CREATE TABLE IF NOT EXISTS favorites(cid TEXT PRIMARY KEY, at REAL NOT NULL, path TEXT);
CREATE TABLE IF NOT EXISTS tags(                      -- your word on a tag always wins over a detector
  cid TEXT NOT NULL, tag TEXT NOT NULL, state TEXT NOT NULL,  -- manual | accepted | dismissed
  at REAL NOT NULL, PRIMARY KEY(cid, tag));
CREATE TABLE IF NOT EXISTS tag_rules(tag TEXT PRIMARY KEY, target TEXT, pinned INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS ungrouped(cid TEXT PRIMARY KEY, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS covers(cid TEXT PRIMARY KEY, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
"""

_local = threading.local()
_lock = threading.RLock()
_writer: sqlite3.Connection | None = None
version = 0      # grows with every write, so anything derived can tell whether it is still true
_memo: dict = {}


def memo(key, make):
    """A derived answer, kept until something is written."""
    at = version
    old = _memo.get(key)
    if old and old[0] == at:
        return old[1]
    out = make()
    _memo[key] = (at, out)
    return out


def _open() -> sqlite3.Connection:
    con = sqlite3.connect(config.INDEX_DB, timeout=30, check_same_thread=False, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA secure_delete=ON")        # a removed prompt is overwritten, not just forgotten
    con.execute("PRAGMA cache_size=-8000")
    con.execute("ATTACH ? AS user", (str(config.ANNOTATIONS_DB),))
    con.execute("PRAGMA user.journal_mode=WAL")
    con.execute("PRAGMA user.synchronous=FULL")
    return con


def init() -> None:
    global _writer
    config.ensure()
    a = sqlite3.connect(config.ANNOTATIONS_DB)
    a.executescript(ANNOTATIONS)
    a.close()
    _writer = _open()
    _writer.executescript(INDEX)


def close() -> None:
    global _writer
    with _lock:
        if _writer:
            _writer.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            _writer.close()
            _writer = None
    _local.__dict__.clear()


def read() -> sqlite3.Connection:
    """This thread's reading connection."""
    con = getattr(_local, "con", None)
    if con is None or getattr(_local, "path", None) != config.INDEX_DB:
        con = _local.con = _open()
        _local.path = config.INDEX_DB
    return con


@contextmanager
def write():
    """One writer at a time, one transaction."""
    global version
    with _lock:
        if _writer is None:
            raise RuntimeError("IRIS is shutting down")
        _writer.execute("BEGIN IMMEDIATE")
        try:
            yield _writer
        except BaseException:
            _writer.execute("ROLLBACK")
            raise
        _writer.execute("COMMIT")
        version += 1


def rows(sql, args=()):
    return read().execute(sql, args).fetchall()


def one(sql, args=()):
    return read().execute(sql, args).fetchone()


def setting(key, default=None):
    r = one("SELECT v FROM user.settings WHERE k=?", (key,))
    return r[0] if r else default


def set_setting(key, value) -> None:
    with write() as c:
        c.execute("INSERT OR REPLACE INTO user.settings VALUES(?,?)", (key, str(value)))
