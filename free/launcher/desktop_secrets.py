"""Local Free edition secrets on Linux and macOS.

The key is outside shared game profiles. This protects copied settings, not
compromise of the user account or of its entire home directory.
"""
import os
import secrets
import stat
import sys
import tempfile
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def _device_key(create):
    home = Path.home()
    base = home / "Library/Application Support" if sys.platform == "darwin" else home / ".local/share"
    folder = base / "MoggLauncher"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    meta = folder.lstat()
    if not stat.S_ISDIR(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
        raise OSError("Private storage unavailable")
    path = folder / "desktop.key"
    if create and not path.exists():
        # A concurrent start can win. Never overwrite the existing key or read a partial one.
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as temp:
            temp.write(secrets.token_bytes(32))
            temp.flush()
            os.fsync(temp.fileno())
        try:
            os.link(temp.name, path)
        except FileExistsError:
            pass
        finally:
            os.unlink(temp.name)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as source:
        meta = os.fstat(source.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
            raise OSError("Expected a private user key")
        data = source.read(33)
        if len(data) != 32:
            raise OSError("Invalid user key")
        return data


def seal(data, protect):
    cipher = AESGCM(_device_key(protect))
    aad = b"MoggLauncher-Free-v1"
    if protect:
        nonce = secrets.token_bytes(12)
        return nonce + cipher.encrypt(nonce, data, aad)
    try:
        return cipher.decrypt(data[:12], data[12:], aad)
    except (ValueError, InvalidTag) as error:
        raise OSError("Settings belong to another device or are corrupt") from error
