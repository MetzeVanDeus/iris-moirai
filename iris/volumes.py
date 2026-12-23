"""Drives and shares. A library is remembered by its volume, not by a drive letter that may change."""
import ctypes
import os
import subprocess
import sys
from ctypes import wintypes
from pathlib import Path

WIN = sys.platform == "win32"
KINDS = {2: "removable", 3: "local", 4: "network", 5: "optical", 6: "local"}


def _k32():
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.GetDriveTypeW.argtypes = [wintypes.LPCWSTR]
    return k


def drives() -> list[str]:
    if not WIN:
        return ["/"]
    mask = _k32().GetLogicalDrives()
    return [f"{chr(65 + i)}:\\" for i in range(26) if mask >> i & 1]


def volume(root: str) -> tuple[str, str] | None:
    """(serial, label) of a mounted volume, or None when nothing is there."""
    if not WIN:
        try:
            return str(os.stat(root).st_dev), root
        except OSError:
            return None
    label, serial = ctypes.create_unicode_buffer(261), wintypes.DWORD()
    k = _k32()
    old = k.SetErrorMode(1)  # never pop up "insert a disk"
    try:
        ok = k.GetVolumeInformationW(root, label, 261, ctypes.byref(serial), None, None, None, 0)
    finally:
        k.SetErrorMode(old)
    return (f"{serial.value:08X}", label.value) if ok else None


def _usb(letter: str) -> bool:
    """External USB disks report themselves as fixed; ask the bus."""
    k = _k32()
    k.CreateFileW.restype = wintypes.HANDLE
    h = k.CreateFileW(f"\\\\.\\{letter}:", 0, 3, None, 3, 0, None)
    if h in (None, wintypes.HANDLE(-1).value):
        return False
    try:
        query = (ctypes.c_ulong * 3)(0, 0, 0)  # StorageDeviceProperty, PropertyStandardQuery
        out, n = ctypes.create_string_buffer(1024), wintypes.DWORD()
        ok = k.DeviceIoControl(wintypes.HANDLE(h), 0x2D1400, query, 12, out, 1024, ctypes.byref(n), None)
        return bool(ok) and int.from_bytes(out.raw[28:32], "little") in (4, 7, 12, 13)  # 1394, USB, SD, MMC
    finally:
        k.CloseHandle(wintypes.HANDLE(h))


def kind(root: str) -> str:
    if root.startswith("\\\\"):
        return "network"
    if not WIN:
        return "local"
    t = KINDS.get(_k32().GetDriveTypeW(root), "local")
    return "removable" if t == "local" and _usb(root[0]) else t


def unc(path: str) -> str:
    """Z:\\art -> \\\\nas\\share\\art for mapped network drives. Mappings differ between PCs and sessions; shares do not."""
    if not WIN or path.startswith("\\\\") or path[1:2] != ":":
        return path
    if _k32().GetDriveTypeW(path[:2] + "\\") != 4:
        return path
    buf, n = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
    if ctypes.WinDLL("mpr").WNetGetConnectionW(path[:2], buf, ctypes.byref(n)) != 0:
        return path
    return buf.value + path[2:]


def unsubst(path: str) -> str:
    """X:\\ made with "subst" is only a nickname for a folder. It shares that disk's serial, so it must never be taken for a disk."""
    buf = ctypes.create_unicode_buffer(2048)
    if path[1:2] == ":" and _k32().QueryDosDeviceW(path[:2], buf, 2048) and buf.value.startswith("\\??\\"):
        to = buf.value[4:]
        to = "\\\\" + to[4:] if to.startswith("UNC\\") else to
        return os.path.normpath(to.rstrip("\\") + "\\" + path[2:].lstrip("\\"))
    return path


def describe(path: str) -> dict:
    """What to store for a chosen folder."""
    path = os.path.normpath(path)
    if WIN and not path.startswith("\\\\"):
        path = unc(unsubst(path))
    if path.startswith("\\\\"):
        return {"path": path, "kind": "network", "volume": None, "label": path.lstrip("\\").split("\\")[0], "rel_root": None}
    root = os.path.splitdrive(path)[0] + "\\" if WIN else "/"
    v = volume(root)
    return {"path": path, "kind": kind(root), "volume": v and v[0], "label": v and v[1], "rel_root": path[len(root):]}


def resolve(lib) -> str | None:
    """Where the library is right now, or None while its drive or share is away."""
    if lib["kind"] == "network" or not lib["volume"] or not WIN:
        return lib["path"] if isdir(lib["path"]) else None
    here = os.path.splitdrive(lib["path"])[0] + "\\"
    for root in [here] + [d for d in drives() if d != here]:
        v = volume(root)
        if v and v[0] == lib["volume"]:
            p = os.path.join(root, lib["rel_root"]) if lib["rel_root"] else root
            return p if isdir(p) else None
    return None


def isdir(p: str) -> bool:
    try:
        with os.scandir(p):
            return True
    except OSError:
        return False


def overview() -> list[dict]:
    out = []
    for d in drives():
        t = _k32().GetDriveTypeW(d) if WIN else 3
        if t == 4:
            out.append({"root": d, "kind": "network", "label": unc(d).rstrip("\\"), "serial": None})
            continue
        v = volume(d)
        if v:
            out.append({"root": d, "kind": kind(d), "label": v[1], "serial": v[0]})
    return out


def pick_folders() -> list[str]:
    """The Windows folder dialog, with several folders selectable at once."""
    if not WIN:
        return []
    r = subprocess.run(
        ["powershell.exe", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", str(Path(__file__).with_name("pick.ps1"))],
        capture_output=True, creationflags=0x08000000)
    text = r.stdout.decode("utf-8", "replace")
    if r.returncode:
        raise OSError(r.stderr.decode("utf-8", "replace")[-400:] or "The folder dialog could not open")
    return [line.strip("\ufeff\r ") for line in text.splitlines() if line.strip("\ufeff\r ")]


def long(path: str) -> str:
    """Extended form, so paths beyond 260 characters open whatever the system setting is."""
    if not WIN or len(path) < 248 or path.startswith("\\\\?\\"):
        return path
    return "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path
