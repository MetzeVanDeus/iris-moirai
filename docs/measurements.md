# Measurements

One PC: Windows 11, Core i5-13400F, 32 GB, RTX 4070 SUPER 12 GB, December 2026. Yours will differ. Other graphics cards, touch screens and a real NAS have not been tested.

## 10,000 pictures

Synthetic library, 1024 px, on an internal disk.

| | Median | 95% |
|---|---|---|
| Search for a word | 65 ms | 77 ms |
| Phrase with filters | 53 ms | 66 ms |
| A sentence, all sources | 311 ms | 364 ms |
| A sentence, by look only | 243 ms | 326 ms |

- **First sentence** while the model sleeps: about 13 s, once. Word matches are shown meanwhile.
- **Reading a new library:** first pictures after 0.8 s, all metadata in 20 s, previews 44 per second.
- **Understanding:** 12 to 16 pictures per second on the graphics card, about 14 minutes for all. On the processor about 10 s per picture.
- **Scrolling:** 5.0 ms per frame at 2560 × 1380, 99% under 5.2 ms at 30,000 px/s. Crossing the wall with the pointer, 1% of frames take 20 ms or more.
- **At rest:** nothing is drawn, 0% graphics use.
- **Memory:** server 376 MB. The model process takes 2.4 GB of memory and about 2.5 GB on the graphics card, and gives all of it back after five idle minutes. The interface holds about 400 MB on the graphics card.

## Artwork

At actual size, five pictures were compared with their files: the largest difference was 0 of 255. Switching the light layer on and off changes no pixel of a resting wall.

## Search quality

50 descriptions were searched in 143 pictures, with the right answers written down beforehand by a vision model in a single pass. That shows gross errors, not fine differences.

| | First hit right, set of 30 | set of 20 |
|---|---|---|
| Looks like | 29 | 19 |
| All | 28 | 16 |
| Prompt says | 23 | 14 |
| Exact | 8 | 5 |

The weights of *All* were adjusted after the first set, so the second is the fairer one. To find a scene by description, *Looks like* is the best mode.

Automatic tags from pixels were right in 124 of 144 cases (86%). Typical errors: *smoke* on ink paintings, *station* beside trains.

## Known gaps

- An edited file is a new picture: it loses its favorite.
- Changes on some network shares are noticed only by a look every 90 seconds.
- Videos are not shown.
- In small libraries, *Go inside* repeats the same relatives visibly. It needs at least 24 understood pictures.
