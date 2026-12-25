"""Read the committed selection, never the download or staging folder."""
import json
from pathlib import Path
import re


def installed_notice(root, *, running=None):
    from update_notice import notify_update

    state = json.loads((root / "mogg-current.json").read_text("utf-8"))
    previous = state.get("previous")
    if state.get("edition") != "Free" or not previous or state.get("failed"):
        return
    version, revision = state["version"], state["revision"]
    if (not re.fullmatch(r"[0-9]{14}", revision)
            or not re.fullmatch(r"[0-9]{14}", previous["revision"])
            or previous["revision"] >= revision):
        return
    exe = root / "mogg-releases" / revision / "MoggLauncher.exe"
    if not exe.is_file() or (running and (version != running[0] or exe != Path(running[1]))):
        return
    notify_update("Free", version, revision)
