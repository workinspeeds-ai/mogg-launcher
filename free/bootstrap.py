"""Mogg Free v2 for Windows. The same worker handles first install and exit updates."""
import ctypes
import json
import logging
import os
from pathlib import Path
import sys
import tempfile
import threading

import free_feed as feed

LOG = logging.getLogger("mogg-update")


def safe(folder):
    if folder.resolve() != folder or folder.is_symlink() or folder.is_junction():
        raise ValueError("Unexpected install path")
    folder.mkdir(exist_ok=True)
    return folder


def prepare(root):
    for name in ("mogg-releases", "mogg-download"):
        safe(root / name)
    state = root / "mogg-current.json"
    with feed.launch_gate(root / 'init') as held:
        if not held:
            raise feed.Deferred()
        if not state.exists():
            feed.atomic_json(state, {"revision": "20261219090531", "version": "2.19.4", "edition": "Free"})
    return state


def refresh(root):
    try:
        result = feed.update(root, "Free")
        if result == "installed" and not sys.argv[1:]:
            try:
                from free_notice import installed_notice
                installed_notice(root)
            except Exception as error:
                LOG.info("Update notification unavailable: %s", type(error).__name__)
        LOG.info("Free v2 %s", result)
        return result
    except Exception as error:
        LOG.warning("Deferred: %s", type(error).__name__)
        return "deferred"


def first(root):
    # Keep the first installation responsive during a slow download.
    from ctypes import wintypes as wt
    ui = ctypes.WinDLL("user32", use_last_error=True)
    ui.CreateWindowExW.argtypes = (wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID)
    ui.CreateWindowExW.restype = wt.HWND
    ui.DestroyWindow.argtypes = (wt.HWND,)
    ui.IsWindow.argtypes = (wt.HWND,)
    window = ui.CreateWindowExW(0, "STATIC", "Загрузка и проверка Mogg Free…",
        0x10000000 | 0x00C00000 | 0x00080000 | 0x00000201,
        (ui.GetSystemMetrics(0)-440)//2, (ui.GetSystemMetrics(1)-126)//2, 440, 126,
        None, None, None, None)
    if not window:
        raise ctypes.WinError(ctypes.get_last_error())
    task = threading.Thread(target=refresh, args=(root,))
    task.start()
    msg = wt.MSG()
    while task.is_alive():
        while ui.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            ui.TranslateMessage(ctypes.byref(msg))
            ui.DispatchMessageW(ctypes.byref(msg))
        task.join(0.06)
    if not ui.IsWindow(window):
        return False
    ui.DestroyWindow(window)
    return True


def check(root):
    state = prepare(root)
    result = refresh(root)
    meta = json.loads(state.read_text("utf-8"))
    exe = feed.release_path(root, meta["revision"]) / feed.EXECUTABLES["Free"]
    if result not in ("installed", "current") or not exe.is_file():
        return 1
    return 0


def main():
    ctypes.windll.kernel32.SetDllDirectoryW(None)
    if sys.argv[1:] == ["--test-feed"]:
        with tempfile.TemporaryDirectory(prefix='mogg-free-v2-') as tmp:
            return check(Path(tmp).resolve())
    if sys.argv[1:]:
        return 2
    try:
        root = safe(Path(os.environ["LOCALAPPDATA"]) / "MoggFree-v2")
        logging.basicConfig(filename=root / "mogg-update.log", level=logging.INFO,
                            format="%(asctime)s %(message)s")
        state = prepare(root)
        if json.loads(state.read_text("utf-8"))["revision"] == "20261219090531":
            if not first(root):
                return 0
            if json.loads(state.read_text("utf-8"))["revision"] == "20261219090531":
                raise ValueError("Installation incomplete")
        code = feed.open_launcher(root, "Free")
        # No scheduled task or resident service. Never interrupt an active game.
        refresh(root)
        return code
    except Exception as error:
        LOG.warning("Launch failed: %s", type(error).__name__)
        ctypes.windll.user32.MessageBoxW(None, "Не удалось запустить Mogg Free. Проверь интернет, свободное место и повтори запуск.", "Mogg Free", 0x30)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
