"""Launcher-only session controls. No bearer credentials enter the webview."""
from datetime import datetime
import re
import sys

PATH = "/api/launcher/devices"
_OS = {"win32": "Windows", "darwin": "macOS", "linux": "Linux"}.get(sys.platform)


def device_info():
    """Only platform and current UTC offset. Neither identifies a physical location."""
    data = {"platform": _OS} if _OS else {}
    try:
        minutes = int(datetime.now().astimezone().utcoffset().total_seconds() // 60)
        if -720 <= minutes <= 840 and minutes % 15 == 0:
            data["utcOffset"] = minutes
    except (OSError, OverflowError, ValueError):
        pass
    return data


def manage(social, session_id=None):
    token = social._token()
    if not token:
        return {"ok": False, "error": "auth"}
    if session_id is None:
        return social._req(PATH, expected_token=token)
    if not isinstance(session_id, str) or not re.fullmatch(r"[a-f0-9]{32}", session_id):
        return {"ok": False, "error": "bad"}
    return social._req(PATH + "/revoke", {"id": session_id}, expected_token=token)
