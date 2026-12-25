"""Only signed Windows Free v2 metadata can trigger an update."""
import os
from .core import LAUNCHER_VERSION
from free_feed import HOST, read_manifest, verify_manifest, order, _connect


def cleanup_old():
    pass


def check():
    current = {"available": False, "current": LAUNCHER_VERSION}
    if not os.environ.get("MOGG_EDITION_ROOT"):
        return current
    try:
        raw = read_manifest("Free", {"X-Mogg-Update": "1", "User-Agent": "MoggLauncher/" + LAUNCHER_VERSION}, lambda: _connect(HOST, 443))
        if not raw or len(raw) > 8192:
            return current
        release = verify_manifest(raw, "Free")
        if order(release["version"]) > order(LAUNCHER_VERSION):
            return dict(current, available=True, version=release["version"], package_available=True,
                        can_install=False, notes="", url="", size=release["size"])
    except Exception:
        pass
    return current
