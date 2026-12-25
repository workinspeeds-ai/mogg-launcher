import os
import sys
from pathlib import Path


def main():
    if sys.argv[1:] == ["--self-test"]:
        import tempfile
        with tempfile.TemporaryDirectory() as temp:
            for name in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"):
                os.environ[name] = temp
            from launcher import app
            from free_anchor import FREE_V2, FINGERPRINT
            import hashlib
            if (not (Path(app.UI_DIR) / "index.html").is_file()
                    or hashlib.sha256(FREE_V2).hexdigest() != FINGERPRINT
                    or not callable(app.run)):
                return 1
        return 0
    if sys.argv[1:] or not os.environ.get("MOGG_EDITION_ROOT"):
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, "Запусти Mogg Free через MoggFree.exe.", "Mogg Free", 0x30)
        return 2
    from launcher.app import run
    if getattr(sys, "frozen", False):
        # Older installed starters cannot post the receipt when the previous client exits.
        try:
            from free_notice import installed_notice
            from launcher.core import LAUNCHER_VERSION
            installed_notice(Path(os.environ["MOGG_EDITION_ROOT"]), running=(LAUNCHER_VERSION, sys.executable))
        except Exception:
            pass  # Notification availability must never prevent startup.
    run(background_color="#020305")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
