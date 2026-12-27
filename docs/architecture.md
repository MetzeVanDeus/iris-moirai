# Architecture

```
IRIS.cmd → python -m iris → server (FastAPI, 127.0.0.1)
                              ├ ingest    finds, reads and previews files          threads
                              ├ enrich    vectors, tags, stacks                    one thread
                              ├ infer     the model                                separate process
                              ├ search    filters in SQL, exact vector scan, rank fusion
                              └ web/      plain ES modules, no build step
data/  index.db (rebuildable) · annotations.db (yours) · cache/ (previews) · models/
```

| File | Does |
|---|---|
| `iris/volumes.py` | disks by serial number, shares by name, the folder dialog |
| `iris/ingest.py` | scan, change events, moves, retries, pause. Marks a file missing only when its library is reachable |
| `iris/meta.py`, `iris/comfy.py` | metadata. Finds the save node that wrote the file, then walks back with [Infinite Image Browsing](https://github.com/zanllp/infinite-image-browsing)'s `graphwalk.py`. Never runs a workflow |
| `iris/pixels.py` | content hash, previews, perceptual hash, palette |
| `iris/infer.py`, `iris/enrich.py` | models, vectors, tags, stacks |
| `iris/query.py`, `iris/search.py` | search language, ranking |
| `iris/collect.py` | favorites, tags, collections, rediscovery |
| `web/js/light.js` | the three lights and the one body, see [MOIRAI](moirai.md). Draws only while something moves |
| `web/js/inside.js` | the picture made of its relatives |
| `web/js/layout.js` | wall geometry, pure functions |
| `web/js/nav.js` | every place is a history entry; Back restores it |
| `web/js/source.js` | where everything comes from. The [website](../site/README.md) puts another file in its place |

## Why it stands on Infinite Image Browsing

Reading ComfyUI graphs correctly is hard and slowly learned. That project has a tested walker for it, and readers for the other tools. IRIS keeps those, with their tests, in `scripts/iib`. The server, index, search and interface are its own.

What IRIS adds around the walker: when one workflow saves several pictures, it finds the save node that wrote *this* file and follows only that branch. When the graph cannot settle it, IRIS says so.

## Decisions

- **Two databases.** The index can be deleted at any time. Annotations are keyed by a hash of the file's bytes. An edited file is a new picture to them.
- **Exact scan, no vector index.** It is fast enough at 10,000 pictures and stays correct under any filter.
- **Rank fusion** (reciprocal, k = 60). The picture counts 1, prompt meaning 0.6, all words together 1, some of the words 0.15.
- **Stacks** keep three reasons apart: same bytes or pixels, nearly the same picture, same prompt and model. The last is a guess about origin and is called a family.
- **Versions** in `iris/config.py` make only affected work run again.
- **Guard:** Host, Origin and Sec-Fetch-Site are checked on each request, changes need an extra header, and file paths are resolved and must lie in a library.
