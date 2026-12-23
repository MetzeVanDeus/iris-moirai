"""python -m iris [--open]  Starts IRIS, or brings the running one up."""
import argparse
import logging
import logging.handlers
import msvcrt
import multiprocessing
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

os.environ.setdefault("OPENBLAS_NUM_THREADS", "4")   # many small jobs in parallel; more threads per job only collide


def running(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as r:
            return b'"iris"' in r.read(200)
    except OSError:
        return False


def alone(data):
    """Holds the data folder for this copy. Returns the port of the copy that already has it, or None.

    Two copies on one database would lose each other's changes, and a port alone does not tell: it may belong to another program.
    """
    f = open(data / "in-use", "a")
    try:
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        f.close()
        try:
            return int((data / "port").read_text())
        except (OSError, ValueError):
            return 0
    alone.file = f           # stays open, and with it the lock, until this process ends
    return None


def show(port: int):
    """A window without browser furniture when Edge or Chrome is there, else a normal tab."""
    url = f"http://127.0.0.1:{port}/"
    for exe in ("msedge", "chrome"):
        for base in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
            p = os.path.join(os.environ.get(base, ""), {"msedge": r"Microsoft\Edge\Application\msedge.exe", "chrome": r"Google\Chrome\Application\chrome.exe"}[exe])
            if os.path.isfile(p):
                subprocess.Popen([p, f"--app={url}", "--start-maximized"], close_fds=True)
                return
        if p := shutil.which(exe):
            subprocess.Popen([p, f"--app={url}"])
            return
    webbrowser.open(url)


def main():
    a = argparse.ArgumentParser(prog="iris")
    a.add_argument("--open", action="store_true", help="open the window")
    a.add_argument("--port", type=int)
    args = a.parse_args()
    from . import config
    port = args.port or config.PORT
    if running(port):
        show(port) if args.open else print(f"IRIS is already running at http://127.0.0.1:{port}")
        return 0
    config.ensure()
    if (other := alone(config.DATA)) is not None:
        for _ in range(40):                       # it may still be starting, or closing
            if other and running(other):
                show(other) if args.open else print(f"IRIS is already running at http://127.0.0.1:{other}")
                return 0
            time.sleep(.5)
            if (other := alone(config.DATA)) is None:
                break
        else:
            raise config.Mistake("Another copy of IRIS is using this library and does not answer. Wait a moment, or end it in the Task Manager (pythonw.exe), and start again.")
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:      # another program sits there: take a free one
            s.close()
            with socket.socket() as f:
                f.bind(("127.0.0.1", 0))
                port = f.getsockname()[1]
    (config.DATA / "port").write_text(str(port))
    log = logging.getLogger("iris")
    log.setLevel(logging.INFO)
    h = logging.handlers.RotatingFileHandler(config.LOG, maxBytes=1_000_000, backupCount=1, encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(h)
    if sys.stderr is None:   # started without a console
        sys.stdout = sys.stderr = open(os.devnull, "w")
    import uvicorn

    from .server import app
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", access_log=False, timeout_graceful_shutdown=3))
    app.state.quit = lambda: setattr(server, "should_exit", True)
    if args.open:
        def wait():
            for _ in range(240):
                if running(port):
                    return show(port)
                time.sleep(.25)
        threading.Thread(target=wait, daemon=True).start()
    log.info("starting on port %s", port)
    server.run()
    log.info("stopped")
    return 0


def _say(text: str):
    """Started by a double click there is no console, so a failure needs a window."""
    if sys.stderr is not None and sys.stderr.name != os.devnull:
        print(text, file=sys.stderr)
    elif sys.platform == "win32":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, "IRIS", 0x10)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        if type(e).__name__ != "Mistake":
            logging.getLogger("iris").exception("could not start")
        _say(str(e) if type(e).__name__ == "Mistake" else f"IRIS could not start.\n\n{type(e).__name__}: {e}\n\nIf this keeps happening, run setup\\repair.cmd. It keeps your library, favorites and collections.")
        sys.exit(1)
