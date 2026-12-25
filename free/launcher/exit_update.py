"""Shared Windows installation coordination for the launcher and its updater."""
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile


def _mutex_name(directory):
    path = os.path.normcase(os.path.realpath(directory))
    return "Local\\Mogg.Update." + hashlib.sha256(os.fsencode(path)).hexdigest()


@contextmanager
def launch_gate(directory, timeout=15_000):
    """Hold the same lock that the updater needs before touching an installation."""
    if sys.platform != "win32" or not directory:
        yield True
        return
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    kernel.ReleaseMutex.argtypes = kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    handle = kernel.CreateMutexW(None, False, _mutex_name(directory))
    if not handle:
        yield False
        return
    locked = kernel.WaitForSingleObject(handle, timeout) in (0, 0x80)
    try:
        yield locked
    finally:
        if locked:
            kernel.ReleaseMutex(handle)
        kernel.CloseHandle(handle)


def show_busy(title):
    ctypes.windll.user32.MessageBoxW(
        None, "Лаунчер уже открыт или обновляется. Попробуй запустить его чуть позже.", title, 0x40)



def atomic_json(path, data):
    path = Path(path)
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".mogg-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(data, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def process_stamp(pid):
    if sys.platform != "win32":
        return None
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel.GetProcessTimes.argtypes = (wintypes.HANDLE,) + (ctypes.POINTER(wintypes.FILETIME),) * 4
    process = kernel.OpenProcess(0x1000, False, pid)
    if not process:
        return None
    try:
        times = [wintypes.FILETIME() for _ in range(4)]
        if kernel.GetProcessTimes(process, *(ctypes.byref(value) for value in times)):
            if not (times[1].dwHighDateTime or times[1].dwLowDateTime):
                return (times[0].dwHighDateTime << 32) | times[0].dwLowDateTime
        return None
    finally:
        kernel.CloseHandle(process)


def remember_games(processes):
    root = os.environ.get("MOGG_EDITION_ROOT")
    if not root or sys.platform != "win32":
        return
    path = Path(root) / "mogg-games.json"
    try:
        try:
            prior = json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            prior = {}
        alive = {str(pid): stamp for pid, stamp in prior.items() if process_stamp(int(pid)) == stamp}
        for process in processes:
            stamp = process_stamp(process.pid)
            if stamp:
                alive[str(process.pid)] = stamp
        atomic_json(path, alive)
    except (OSError, ValueError, AttributeError):
        pass
