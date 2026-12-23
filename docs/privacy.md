# Privacy and storage

## What leaves your computer

**Nothing, while you use it.** No account, telemetry, update check, remote font or remote image.

IRIS goes online only for these three things, each after a question:

| When | Where | What is sent |
|---|---|---|
| Setup, repair, and an update that changes libraries | github.com (Python and its installer), pypi.org, and pytorch.org for search by meaning | a download request. The installer also names the Windows and Python versions, to get matching files |
| *Add search by meaning* | the same | the same |
| Downloading the models | huggingface.co and its file servers | an ordinary download request |

The download itself tells those sites your IP address, like any download. Your pictures, prompts, file names and searches are never sent.

The process that runs the model is started in offline mode. The interface is a page from `127.0.0.1`, and a content security policy stops it from loading anything from elsewhere. It opens in a window of Edge or Chrome.

## Your pictures

Originals are opened for reading only. IRIS has no function that writes, moves, renames or deletes one, and it leaves no files in your folders. The tests compare the originals before and after.

## What IRIS keeps

Everything it writes is in the `data` folder beside `IRIS.cmd`:

| | Holds | If you delete it |
|---|---|---|
| `annotations.db` | favorites and the paths of those pictures, tags, collections, corrections, interface settings and recent searches | **they are gone** |
| `index.db` | file paths, prompts, settings, colours, vectors | rebuilt from the originals |
| `cache` | previews | rebuilt |
| `models` | the downloaded models | downloaded again |
| `iris.log` | starts and errors, sometimes with file names | nothing is lost |
| `in-use`, `port` | marks of a running copy | nothing is lost |

The browser keeps copies too, as with any page: previews and pictures you looked at stay in its cache for a while. To clear them, delete the site data of `127.0.0.1` in Edge or Chrome. Searches are not written into the browser history.

These files are not encrypted. Anyone who can open the folder can see previews and prompts, also of pictures on a drive that is not connected. *Remove from IRIS* also deletes that folder's index entries, vectors and previews. *Forget recent searches* is in the settings.
