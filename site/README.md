# The website

One page that is also IRIS. The visitor falls through pictures made of pictures, and at the end steps into the app, which runs in the browser on 280 pictures made for it.

There is no build system and no server. `tools/build.py` copies files into a folder, and any static host can serve it.

## One descent

There is one camera. Scroll is depth. A picture is made of the library's pictures; one of those comes closer, becomes the picture, and is made of others again. Every place on the page is a resting point of that fall, and the page never takes the scroll away from the visitor.

The [three lights](../docs/moirai.md) are taken literally: the camera exists three times, blue ahead of green ahead of red, and the image is their sum. When they agree, each picture has exactly its own colours and drawing stops.

| Place | What happens |
|---|---|
| `#top` | Three lights find each other and are an eye, made of all 280 pictures |
| `#lost` | One picture, and what IRIS is for |
| `#remember` | A real search. The mosaic answers too: a picture lights up in the light of the witness that recognised it |
| `#lights` | The picture under three lamps that follow the hand at three speeds |
| `#film` | The film. Nothing of it is loaded before Play |
| `#iris` | The way into the app. The mosaic's pictures fly to their places on the wall |
| `#download` | The same eye |
| `#/…` | The app itself. Every address of the app works as a link |

Any picture in a mosaic can be chosen. Before the lights it becomes the next world, after them it opens in the app.

## Files

| | |
|---|---|
| `js/descent.js` | The camera and its shader, grown out of `web/js/inside.js` |
| `js/site.js` | Places, words, search, film, and the way into the app and back |
| `js/sound.js`, `voices.mp3` | The film's score, taken apart: a chord for each place, three notes for the three lights, a note for each picture. Loaded when someone turns sound on. `tools/voices.py` renders the instruments |
| `js/source.js` | Takes the place of `web/js/source.js`: the app's questions, answered in the page |
| `js/engine.js`, `js/query.js` | `iris/search.py`, `enrich.py`, `collect.py` and `query.py` in JavaScript |
| `js/say.js` | A text model of 2.4 million weights |
| `story.json` | Which pictures tell the story, and the collections the demonstration starts with |

The app is `web/`, unchanged except for that one file.

## What the demonstration can do

| | |
|---|---|
| The same code | Wall, curated layout, viewer, zoom, filmstrip, slideshow, Go inside, Explore from here, details, compare, variations, picks, shortcuts, touch |
| The same answers, computed in the page | Filters, words, sorting, shuffle, stacks, typing help, tags, similarity |
| Close, not the same | Search by description (see below). Rediscover groups by the same method but starts from other random numbers |
| Kept in this browser | Favorites, tags, collections, settings. *IRIS, Library and settings* forgets them |
| Changed | Library and settings says what differs from an installed IRIS |
| Left out | Adding folders, scanning, models, Show in Explorer, quitting: they need your computer |

Pictures are WebP copies of at most 1600 pixels, not the untouched files an installed IRIS shows. The page contacts no server but its own, and never an IRIS running on the visitor's computer.

### How close

`tools/parity.mjs` asks an installed IRIS and the page the same questions about the same 280 pictures:

| | |
|---|---|
| Filters, words, sorting, stacks | 24 of 26 answers identical. The other two contain free text, which goes to the text model |
| Typing help | 12 of 12 identical |
| Details, tags, variations | 32 of 32 identical |
| Explore from here | 96% of the first 12 shared |
| 30 descriptions | 86% of the first 12 shared; IRIS's best answer was among the page's first six every time |

The text model learned from EmbeddingGemma 2 on 125,000 short descriptions, mostly cut from DiffusionDB prompts (CC0), and was tuned to this collection. The 30 descriptions were written for this test. It knows short English phrases. It is no measure of how good IRIS is, only of how alike the two are. Storing vectors in one byte per number keeps 98.8% of each picture's 20 nearest.

## Make it

```
python site/tools/export.py <iris data> <library folder> http://127.0.0.1:<port> <demo>
python site/tools/student.py <corpus.json> <teacher vectors> <iris data>/index.db <demo>
node   site/tools/parity.mjs <demo> http://127.0.0.1:<port>
python site/tools/build.py <demo> <film folder> <out>
```

`export.py` writes prompts, file names and settings into public files. Use it only on a library made to be shown.

Add `?test` to an address to get `window.site`.
