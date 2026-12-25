"""Optional desktop integrations. Never start a player or fetch remote artwork."""
import asyncio
import json
import os

from .music import Track, clean, provider

_MPRIS = "org.mpris.MediaPlayer2."
_PLAYER = _MPRIS + "Player"
_PATH = "/org/mpris/MediaPlayer2"
_SPOTIFY = "com.spotify.client"


async def _run(*args):
    # No shell, no custom commands, no stdin. Drop the packaged launcher's library path.
    env = {k: v for k, v in os.environ.items() if k not in ("LD_LIBRARY_PATH", "LD_PRELOAD", "PYTHONPATH")}
    p = await asyncio.create_subprocess_exec(*args, stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=env, limit=65536)
    try:
        async with asyncio.timeout(1.3):
            parts = bytearray()
            while chunk := await p.stdout.read(8192):
                parts.extend(chunk)
                if len(parts) > 262144:
                    return None
            return parts.decode("utf8", "replace") if await p.wait() == 0 else None
    except TimeoutError:
        return None
    finally:
        if p.returncode is None:
            try:
                p.kill()
            except ProcessLookupError:
                pass
            await p.communicate()


def _value(field):
    while isinstance(field, dict) and "type" in field and "data" in field:
        field = field["data"]
    if isinstance(field, list) and len(field) == 1 and isinstance(field[0], dict):
        return field[0]
    return field


class LinuxPlayer:
    """MPRIS via the system busctl client. Only read registered Spotify/Yandex players."""
    interval = 2.0
    _bus = ("/usr/bin/busctl", "--user", "--no-pager", "--auto-start=no", "--timeout=1s")
    _commands = {"previous":"Previous", "next":"Next", "pause":"Pause", "play":"Play"}

    async def start(self, wake):
        if not os.path.isfile(self._bus[0]):
            raise NotImplementedError
        self.current = None

    @staticmethod
    def parse(name, payload):
        if not name.startswith(_MPRIS) or not provider(name):
            return
        try:
            props = _value(json.loads(payload))
            state = _value(props.get("PlaybackStatus"))
            meta = _value(props.get("Metadata"))
            title = clean(_value(meta.get("xesam:title")))
            artist = _value(meta.get("xesam:artist"))
            if state not in ("Playing", "Paused") or not title:
                return
            can = _value(props.get("CanControl")) is not False
            flags = {"next":"CanGoNext", "previous":"CanGoPrevious", "play":"CanPlay", "pause":"CanPause"}
            actions = tuple(k for k, flag in flags.items() if can and _value(props.get(flag)) is True)
            return Track(name, title, clean(", ".join(artist) if isinstance(artist,list) else artist),
                         state == "Playing", actions)
        except (TypeError, AttributeError, ValueError, RecursionError):
            return

    async def read(self, previous):
        self.current = None
        listing = await _run(*self._bus, "--no-legend", "--acquired", "list") or ""
        names = [s.split()[0] for s in listing.splitlines() if s.startswith(_MPRIS)]
        names = [n for n in names if "/" not in n and provider(n)][:4]
        async def inspect(n):
            data = await _run(*self._bus, "--json=short", "call", n, _PATH,
                              "org.freedesktop.DBus.Properties", "GetAll", "s", _PLAYER)
            return self.parse(n, data)
        tracks = await asyncio.gather(*(inspect(n) for n in names))
        chosen = max((t for t in tracks if t and (t.playing or t.source == previous)),
                     key=lambda t: (t.playing, t.source == previous), default=None)
        if chosen:
            self.current = chosen.source
        self.interval = 1.5 if chosen else 4
        return chosen

    async def control(self, action):
        if not self.current or action not in self._commands:
            return False
        # A successful MPRIS method can return an empty reply.
        reply = await _run(*self._bus, "--json=short", "call", self.current, _PATH,
                           _PLAYER, self._commands[action])
        return reply is not None

    def close(self):
        self.current = None


class MacPlayer:
    """Observe Spotify broadcasts without requesting automation on launcher startup."""
    interval = 3
    _commands = {"previous":"previous track", "next":"next track", "pause":"pause", "play":"play"}

    def __init__(self):
        self.center = self.observer = self.track = None

    async def start(self, wake):
        from Foundation import NSDistributedNotificationCenter, NSOperationQueue
        from AppKit import NSRunningApplication
        self.running = NSRunningApplication.runningApplicationsWithBundleIdentifier_
        def changed(note):
            data = note.userInfo() or {}
            state = data.get("Player State")
            title = clean(data.get("Name"))
            self.track = (Track(_SPOTIFY, title, clean(data.get("Artist")), state == "Playing",
                                tuple(self._commands)) if title and state in ("Playing", "Paused") else None)
            wake()
        self.center = NSDistributedNotificationCenter.defaultCenter()
        self.observer = self.center.addObserverForName_object_queue_usingBlock_(
            "com.spotify.client.PlaybackStateChanged", None, NSOperationQueue.mainQueue(), changed)

    async def read(self, previous):
        if self.track and not self.running(_SPOTIFY):
            self.track = None
        return self.track

    async def control(self, action):
        if action not in self._commands or not self.track or not self.running(_SPOTIFY):
            return False
        # Only a click can request macOS automation. No track text is interpolated.
        script = ('if application id "com.spotify.client" is running then\n'
                  'tell application id "com.spotify.client" to ' + self._commands[action] +
                  '\nreturn "ok"\nend if')
        return (await _run("/usr/bin/osascript", "-e", script) or "").strip() == "ok"

    def close(self):
        if self.observer is not None:
            self.center.removeObserver_(self.observer)
        self.center = self.observer = self.track = None
