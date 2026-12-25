"""Локальные показатели процесса Minecraft для Windows."""
import ctypes
import os
import sys
import time
from ctypes import wintypes


class MemoryCounters(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD), ("faults", wintypes.DWORD),
        ("peak_working_set", ctypes.c_size_t), ("working_set", ctypes.c_size_t),
        ("peak_paged_pool", ctypes.c_size_t), ("paged_pool", ctypes.c_size_t),
        ("peak_nonpaged_pool", ctypes.c_size_t), ("nonpaged_pool", ctypes.c_size_t),
        ("pagefile", ctypes.c_size_t), ("peak_pagefile", ctypes.c_size_t),
    ]


if sys.platform == "win32":
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel.GetProcessTimes.argtypes = (wintypes.HANDLE,) + (ctypes.POINTER(wintypes.FILETIME),) * 4
    kernel.K32GetProcessMemoryInfo.argtypes = (
        wintypes.HANDLE, ctypes.POINTER(MemoryCounters), wintypes.DWORD,
    )


def sample(process, previous):
    if sys.platform != "win32" or not process or process.poll() is not None:
        return {}, None
    handle = kernel.OpenProcess(0x1000, False, process.pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return {}, None
    try:
        values = {}
        memory = MemoryCounters()
        memory.cb = ctypes.sizeof(memory)
        if kernel.K32GetProcessMemoryInfo(handle, ctypes.byref(memory), memory.cb):
            values["ram_mb"] = round(memory.working_set / 1024 ** 2)
        stamps = [wintypes.FILETIME() for _ in range(4)]
        if not kernel.GetProcessTimes(handle, *(ctypes.byref(stamp) for stamp in stamps)):
            return values, None
        ticks = sum((stamp.dwHighDateTime << 32) | stamp.dwLowDateTime for stamp in stamps[2:])
        now = time.monotonic()
        if previous and now > previous[0]:
            fraction = (ticks - previous[1]) / ((now - previous[0]) * 10_000_000 * (os.cpu_count() or 1))
            values["cpu_pct"] = round(max(0, min(100, fraction * 100)), 1)
        return values, (now, ticks)
    finally:
        kernel.CloseHandle(handle)
