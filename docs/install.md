# Installing, updating, removing

## You need

| | Gallery | With search by meaning |
|---|---|---|
| Windows | 10 or 11, 64-bit, Intel or AMD | the same |
| Browser | Edge (part of Windows) or Chrome | the same |
| Download | about 50 MB | 2.2 GB of libraries with an NVIDIA card, 250 MB without, plus 1.75 GB of models |
| Disk | 250 MB, and about 180 KB per picture for previews | 3.5 GB or 1.5 GB, plus the models |
| Graphics | anything | an NVIDIA card with 4 GB or more is recommended; about 2.5 GB is used while the model is awake |

Without an NVIDIA card the processor does the work. Searching stays quick, but the first look at each picture takes about ten seconds: fine for hundreds of pictures, slow for many thousands. AMD and Intel graphics are not used for the model. Linux and macOS are not supported.

## Install

1. Download `iris-moirai-….zip` from the releases page and unpack **all of it**, for example to `C:\IRIS`. An external drive works too. These do not: `Program Files`, network shares, and paths with `[` or `]`. Avoid folders that OneDrive or another service synchronizes, often *Documents* and *Desktop*: it would upload your previews and prompts.
2. Open `IRIS.cmd`. Windows may warn about a file from the internet: choose *More info*, then *Run anyway*.
3. A window asks before it downloads anything. **Enter** installs the gallery; **A** adds the libraries for search by meaning.
4. IRIS opens. Choose your picture folders.

If the download is interrupted, open `IRIS.cmd` again. It continues.

For search by meaning, open *Contents* (`M`), *Library and settings*, *Understanding*. IRIS shows the size, source and license before it downloads the models.

For a desktop shortcut: `powershell -ExecutionPolicy Bypass -File setup\setup.ps1 -Shortcut`

## Update

Quit IRIS (*Library and settings*, at the bottom; it also ends by itself about a minute and a half after its window is closed), unpack the new version over the old folder, and start it. Your `data` folder is not part of the download, so it stays. If libraries changed, the setup says how much it downloads and updates them. To be careful, copy `data\annotations.db` first.

## Move or remove

- **Move:** quit IRIS and move the whole folder, to another drive or another PC.
- **Remove:** quit IRIS and delete the folder. There is no installer entry, no registry key and no service. Your pictures are not in that folder and stay where they are.
- **Keep your favorites:** save `data\annotations.db` before you delete.

## When something is wrong

| What you see | What to do |
|---|---|
| Nothing opens, or an error window | Run `setup\repair.cmd`. It reinstalls the libraries and keeps your library |
| "Not enough free space" | Free some, or move the IRIS folder to a larger drive |
| "IRIS cannot write into its own folder" | Move it out of `Program Files` or a read-only place, for example to `C:\IRIS` |
| A share cannot be added | Open it once in File Explorer so Windows signs in |
| Pictures are missing | *Library and settings* lists damaged files. *Look for changes now* reads the folder again |
| Search by meaning runs on the processor | The settings say why. A newer NVIDIA driver usually helps. ComfyUI may also have filled the card |
| The picture generator needs the memory | IRIS lets go after five idle minutes, or at once with *Free the graphics memory now* |
| Motion feels slow or too much | *Low impact* or *Motion* in the settings. The Windows setting for reduced motion is always respected |
| "There is a mistake in iris.json" | Write every backslash twice, as below |
| Something else | `data\iris.log` holds errors. It can contain file names, so look before you share it |

Everything except `data\annotations.db` can be deleted and is built again.

## Settings in a file

`iris.json` beside `IRIS.cmd`, all keys optional: `{"data": "D:\\iris-data", "models": "D:\\models", "port": 7717}`
