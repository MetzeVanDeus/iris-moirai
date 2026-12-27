<h1 align="center">IRIS × MOIRAI</h1>

<p align="center">
  <a href="https://metzevandeus.github.io/iris-moirai/"><img src="docs/media/loop.webp" width="1200" alt="A wall of pictures. The view sinks into one of them until it turns into hundreds of smaller pictures, and another one takes its place."></a>
</p>

<p align="center"><b>Rediscover what you've created.</b><br>A private gallery for AI-generated artwork that runs on your own PC.</p>

<p align="center">
  <a href="https://metzevandeus.github.io/iris-moirai/#/">Try it in the browser</a> &nbsp;·&nbsp;
  <a href="https://metzevandeus.github.io/iris-moirai/#film">Watch the film</a> (68 seconds, with sound) &nbsp;·&nbsp;
  <a href="https://github.com/MetzeVanDeus/iris-moirai/releases/latest">Download for Windows</a>
</p>

---

Generated pictures pile up in dated folders, and most are seen once. IRIS opens straight into all of them. It finds a picture by what it shows, by what you wrote, or by any setting you used, and it shows you ones you had forgotten. It never changes a file, and nothing you look at leaves your computer.

## Search for what you remember

<img src="docs/media/search.webp" width="1200" alt="The words 'rain at night' above a wall of night streets, umbrellas and wet windows.">

Describe the picture. IRIS compares your words with the picture itself, with the meaning of its prompt, and with the words in it. Each result can tell you why it is there. Filters go in the same line: `lantern model:klein steps:>4 after:30d`.

## Go inside

<img src="docs/media/inside.webp" width="1200" alt="A landscape painting dissolving into hundreds of small pictures that keep its colours.">

Every picture can be rebuilt from its relatives in your library. Zoom in until one of them becomes the whole, step into it, and keep going.

## Wander

<img src="docs/media/wall.webp" width="1200" alt="The gallery wall in full proportions, one picture lit by the pointer.">

- **Explore from here** builds a wall around one picture, by look or by idea.
- **Rediscover** brings back what you have not seen for a while.
- **Collections** are searches worth keeping. New pictures that fit join by themselves.
- **Variations** of one prompt share a place on the wall. *Details* spreads them out.
- **Compare** lays two pictures over each other and lists which settings differ.

The interface is called [MOIRAI](docs/moirai.md): everything in it is made of three lights that turn white when they agree. Settled pictures are shown untouched, pixel for pixel.

## Install

You need Windows 10 or 11 (64-bit). Nothing is installed outside the IRIS folder.

1. [Download](https://github.com/MetzeVanDeus/iris-moirai/releases/latest) the zip and unpack all of it.
2. Open `IRIS.cmd`. The program is not code-signed, so Windows may ask: *More info*, *Run anyway*.
3. Press Enter to fetch the gallery (about 50 MB), then choose your picture folders.

To start over, remove or update it, see [Installing](docs/install.md).

### Search by meaning

Browsing, word search, filters and colours work on any PC. Searching by description, *Explore from here* and *Go inside* use an open model on your computer. Add it when you want it, under *Library and settings*:

| | NVIDIA card, 4 GB or more | No NVIDIA card |
|---|---|---|
| Libraries | 2.2 GB | 250 MB |
| Models | 1.75 GB | 1.75 GB |
| On disk, all in all | about 5.5 GB | about 3.5 GB |
| First look at your pictures | about 14 per second (RTX 4070 SUPER) | about 10 seconds each |

IRIS shows size, source and license before it downloads. After five idle minutes it hands the graphics memory back to your generator. [About the models](docs/models.md)

## Reads

PNG, JPEG, WebP, AVIF, GIF and BMP, with generation data from ComfyUI, A1111, Forge, Fooocus, InvokeAI, NovelAI and StableSwarmUI. Pictures without data work too. Folders can be on internal and external drives or on a NAS; when a drive is away, its previews stay.

## Privacy

- IRIS answers only to your own PC and goes online only to download what you agreed to. No account, no telemetry, no update check.
- Your originals are opened for reading only. No sidecar files.
- Favorites and tags live in one file, `data\annotations.db`. Everything else can be rebuilt.

[Exactly what is stored and sent](docs/privacy.md)

## Keys

| | | | |
|---|---|---|---|
| `/` search | `Enter` open | `F` favorite | `E` explore from here |
| `G` go inside | `S` shuffle | `C` compare | `M` contents |
| `I` details | `H` hide the words | `Shift F` fullscreen | `?` all keys |

`G`, `I`, `H` and `C` work in an open picture. `Esc` always goes back one step.

## Limits

This is a first public version, tested on one PC. Videos are not shown. AMD and Intel graphics are not used for the model. *Go inside* needs at least 24 pictures the model has looked at. [Measurements and known gaps](docs/measurements.md)

## Credits and license

IRIS began as a fork of [Infinite Image Browsing](https://github.com/zanllp/infinite-image-browsing) by [zanllp](https://github.com/zanllp) and contributors. Its metadata readers, ComfyUI graph walker and image hashing do that work here, and the first commit of this repository holds the imported files unchanged. If you want file management, video or an extension inside your WebUI, use the original.

[MIT license](LICENSE) · [Third-party software and models](THIRD_PARTY_LICENSES.md) · [How it is built](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
