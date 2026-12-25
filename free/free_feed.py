"""Windows Free v2 updater. Runs on first launch and after exit."""
import argparse
import base64
import csv
import ctypes
from datetime import datetime, timedelta
import hashlib
import http.client
import json
import logging
import ntpath
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from xml.sax.saxutils import escape
from zipfile import BadZipFile, ZipFile

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from launcher.exit_update import atomic_json, launch_gate, process_stamp, show_busy
from free_anchor import FREE_V2
PUBLIC_KEYS = {"Free": FREE_V2.hex()}

HOST = "mogglauncher.fun"
EXECUTABLES = {"Free": "MoggLauncher.exe"}
REVISION = re.compile(r"[0-9]{14}")
VERSION = re.compile(r"[0-9]{1,5}(?:\.[0-9]{1,5}){2}")
SHA256 = re.compile(r"[0-9a-f]{64}")
MAX_PACKAGE = 512 * 1024 * 1024
MAX_UNPACKED = 2 * 1024 * 1024 * 1024
CHUNK = 64 * 1024
log = logging.getLogger("mogg-update")


class Deferred(Exception):
    """The launcher or a game still holds a lease."""


def order(version):
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("Invalid release version")
    return tuple(map(int, version.split(".")))


def verify_manifest(raw, edition, keys=None):
    envelope = json.loads(raw)
    payload = base64.b64decode(envelope["manifest"], validate=True)
    signature = base64.b64decode(envelope["signature"], validate=True)
    keys = PUBLIC_KEYS if keys is None else keys
    Ed25519PublicKey.from_public_bytes(bytes.fromhex(keys[edition])).verify(signature, payload)
    release = json.loads(payload)
    if release.get("channel") != "free-v2" or release["format"] != 1 or release["edition"] != edition or not REVISION.fullmatch(release["revision"]):
        raise ValueError("Wrong update channel")
    order(release["version"])
    if (not SHA256.fullmatch(release["sha256"])
            or not 0 < release["size"] <= MAX_PACKAGE
            or not 0 < release["unpacked_size"] <= MAX_UNPACKED):
        raise ValueError("Invalid package size or hash")
    return release


def release_path(root, revision):
    if not isinstance(revision, str) or not REVISION.fullmatch(revision):
        raise ValueError("Invalid release directory")
    return root / "mogg-releases" / revision


def running_games(root):
    try:
        records = json.loads((root / "mogg-games.json").read_text("utf-8"))
        return any(stamp and process_stamp(int(pid)) == stamp for pid, stamp in records.items())
    except (OSError, ValueError, AttributeError):
        return False


def check_closed(root):
    with launch_gate(root, timeout=0) as free:
        if not free:
            raise Deferred


def _connect(host, port):
    return http.client.HTTPSConnection(host, port=port, timeout=8)


def read_manifest(edition, headers, connect):
    path = "/update/free-v2/manifest.json"
    connection = connect()
    try:
        connection.request("GET", path, headers=headers)
        with connection.getresponse() as response:
            return response.read(8193) if response.status == 200 else None
    finally:
        connection.close()


def download(root, part, release, headers, connect):
    total = release["size"]
    start = part.stat().st_size if part.exists() else 0
    if start > total:
        part.unlink()
        start = 0
    if start == total:
        return
    if shutil.disk_usage(root).free < total - start + release["unpacked_size"] + 16 * 1024 * 1024:
        raise OSError("Insufficient disk space")
    check_closed(root)
    revision = release["revision"]
    path = f"/update/free-v2/{revision}/package.zip"
    request_headers = {**headers, "Range": f"bytes={start}-"} if start else headers
    connection = connect()
    try:
        connection.request("GET", path, headers=request_headers)
        with connection.getresponse() as response:
            if response.status == 200:
                start = 0
            elif response.status != 206 or not start or response.getheader("Content-Range") != f"bytes {start}-{total-1}/{total}":
                raise OSError(f"Package unavailable (HTTP {response.status})")
            if response.length != total - start:
                raise OSError("Unexpected download length")
            with part.open("ab" if start else "wb") as stream:
                size = start
                while size < total:
                    check_closed(root)
                    block = response.read(min(CHUNK, total - size))
                    if not block:
                        raise OSError("Incomplete download")
                    check_closed(root)
                    stream.write(block)
                    size += len(block)
    finally:
        connection.close()


def unpack(part, staging, release):
    with ZipFile(part) as archive:
        files = archive.infolist()
        if not files or len(files) > 15_000 or sum(item.file_size for item in files) != release["unpacked_size"]:
            raise ValueError("Invalid update archive")
        seen = set()
        for item in files:
            names = item.filename.split("/")
            if (item.is_dir() or any(not name or name in (".", "..")
                 or any(char in name for char in "\\:*?<>|\"") or name.rstrip(". ") != name
                 or ntpath.isreserved(name) for name in names)
                    or stat.S_ISLNK(item.external_attr >> 16) or item.filename.casefold() in seen):
                raise ValueError("Invalid update path")
            seen.add(item.filename.casefold())
            target = staging.joinpath(*names)
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(item) as source, target.open("xb") as destination:
                shutil.copyfileobj(source, destination)
    entry = staging / EXECUTABLES[release["edition"]]
    if not entry.is_file():
        raise ValueError("Missing launcher")


def update(root, edition, *, connect=None, keys=None):
    connect = connect or (lambda: _connect(HOST, 443))
    state_path = root / "mogg-current.json"
    with launch_gate(root / "worker", timeout=0) as own_worker:
        if not own_worker:
            return "busy"
        state = json.loads(state_path.read_text("utf-8"))
        if state["edition"] != edition:
            raise ValueError("Installation edition mismatch")
        headers = {"User-Agent": f"MoggLauncher/{state['version']}", "X-Mogg-Update": "1"}
        raw = read_manifest(edition, headers, connect)
        if raw is None:
            return "unavailable"
        if len(raw) > 8192:
            raise ValueError("Update manifest too large")
        release = verify_manifest(raw, edition, keys)
        if (release["revision"] <= max(state["revision"], state.get("failed", ""))
                or order(release["version"]) <= order(state["version"])):
            return "current"

        package_dir = root / "mogg-download"
        package_dir.mkdir(exist_ok=True)
        part = package_dir / (release["sha256"] + ".part")
        for stale in package_dir.glob("*.part"):
            if stale != part and SHA256.fullmatch(stale.stem) and not stale.is_symlink() and stale.is_file():
                stale.unlink()
        download(root, part, release, headers, connect)
        check_closed(root)
        if running_games(root):
            raise Deferred
        with part.open("rb") as source:
            valid = hashlib.file_digest(source, "sha256").hexdigest() == release["sha256"]
        if not valid:
            part.unlink()
            raise ValueError("Package checksum mismatch")

        target = release_path(root, release["revision"])
        target.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target.parent, prefix="mogg-stage-") as staged:
            staging = Path(staged) / "release"
            staging.mkdir()
            if shutil.disk_usage(root).free < release["unpacked_size"] + 16 * 1024 * 1024:
                raise OSError("Insufficient disk space")
            unpack(part, staging, release)
            test = subprocess.run([str(staging / EXECUTABLES[edition]), "--self-test"], cwd=staging,
                                  env=dict(os.environ, PYINSTALLER_RESET_ENVIRONMENT="1"), timeout=90)
            if test.returncode:
                raise ValueError("Client failed its self-test")
            with launch_gate(root, timeout=0) as free:
                if not free or running_games(root):
                    raise Deferred

                if target.is_symlink() or target.is_junction():
                    raise ValueError("Linked release")
                if target.exists():


                    target = release_path(root, release["revision"])
                    abandoned = Path(staged) / "abandoned"
                    target.rename(abandoned)
                staging.rename(target)
                next_state = {"edition": edition, "version": release["version"], "revision": release["revision"],
                              "previous": ({"version": state["version"], "revision": state["revision"]} if state["revision"] != "20261219090531" else None)}
                atomic_json(state_path, next_state)
                older = state.get("previous")

                if older and older["revision"] not in (state["revision"], release["revision"]):
                    old_path = release_path(root, older["revision"])
                    if old_path.is_dir() and old_path.resolve().parent == target.parent.resolve():
                        try:
                            shutil.rmtree(old_path)
                        except OSError:
                            pass
        part.unlink(missing_ok=True)
        return "installed"


def open_launcher(root, edition):
    state_path = root / "mogg-current.json"
    with launch_gate(root) as free:
        if not free:
            show_busy("Mogg " + edition)
            return 0
        state = json.loads(state_path.read_text("utf-8"))
        if state["edition"] != edition:
            raise ValueError("Installation edition mismatch")

        def launch(release):
            code = release_path(root, release["revision"])
            started = time.monotonic()
            env = {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1", "MOGG_EDITION_ROOT": str(root)}
            try:
                result = subprocess.run([str(code / EXECUTABLES[edition])], cwd=code, env=env).returncode
            except OSError:
                result = 1
            return result, time.monotonic() - started

        result, elapsed = launch(state)
        previous = state.get("previous")
        if result and elapsed < 30 and previous:
            restored = {**previous, "edition": edition, "failed": state["revision"]}
            if (release_path(root, previous["revision"]) / EXECUTABLES[edition]).is_file():
                atomic_json(state_path, restored)
                result, _ = launch(restored)
    return result


