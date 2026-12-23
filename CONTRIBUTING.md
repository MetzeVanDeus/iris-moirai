# Contributing

Bug reports help most when they say what you did, what you saw, and which program made the picture. A file that IRIS reads wrongly is worth more than a description of it. **Check that you want to share its prompt first.**

## Running from source

Start `IRIS.cmd` once, or use your own Python 3.12:

    pip install -r setup/core.lock -r setup/dev.txt
    python -m iris --open

Set `IRIS_DATA` to an empty folder, and `IRIS_PORT` to another port, to keep experiments away from your own library. There is no build step for the interface: edit `web/` and reload.

## Before a pull request

    pytest tests
    node --test tests/iris/layout.test.mjs
    python tests/iris/e2e.py http://127.0.0.1:7717/      # needs a running IRIS with a library, and Edge
    python tests/iris/moirai.py http://127.0.0.1:7717/

- Originals stay read-only. A change that writes into a user's folder will not be merged.
- Nothing may go online unless the user asked for it.
- The interface follows [MOIRAI](docs/moirai.md): no icons, cards, shadows or colours that merely decorate, and nothing drawn while nothing happens.
- Fixes to `scripts/iib` are best sent [upstream](https://github.com/zanllp/infinite-image-browsing) too.

## Releasing

1. Raise `__version__` in `iris/__init__.py` and write the changelog. If a `.lock` file changed, raise the number in `setup/revision`, so that existing installations update.
2. Commit, then `git tag v0.9.0`.
3. `powershell -ExecutionPolicy Bypass -File setup\package.ps1 -Ref v0.9.0` writes the package, the source and `SHA256SUMS` to `..\dist`.
4. Unpack the package into a new folder and start `IRIS.cmd` before publishing it.
