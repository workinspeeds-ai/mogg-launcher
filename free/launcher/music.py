"""Local media controls. Never read audio, enumerate processes or send metadata to Mogg."""
import asyncio
import base64
import io
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from .music_lyrics import Lyrics, timeline, credits

COMMANDS = ("previous", "pause", "play", "next")


def provider(app_id):
    """Match the player application, never infer a source from a song/browser tab title."""
    name = str(app_id or "").replace("\\", "/").rsplit("/", 1)[-1].casefold()
    name = name.removeprefix("org.mpris.mediaplayer2.")
    if re.fullmatch(r"(?:spotify(?:\.exe|\.client)?|com\.spotify\.(?:client|music)|spotifyab\.spotifymusic_[\w]+!spotify)", name):
        return "Spotify"
    if re.fullmatch(r"(?:(?:ru\.|com\.)?yandex[. _-]?(?:desktop[. _-]?)?music(?:\.exe)?|"
                    r"(?:[\da-z]+\.)?yandex\.?music_[\w]+!(?:app|music)|"
                    r"com\.squirrel\.yandex-music\.yandex-music|яндекс[. ]?музыка(?:\.exe)?)", name):
        return "Яндекс Музыка"
    return None


def clean(text):
    return " ".join(re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", " ", str(text or "")[:512]).split())[:160]


def cover(raw):
    """Strip ancillary metadata. Only a small raster is ever handed to the WebView."""
    if not raw or len(raw) > 1024 * 1024:
        return ""
    from PIL import Image, ImageOps
    try:
        with Image.open(io.BytesIO(raw), formats=("PNG", "JPEG", "WEBP")) as img:
            if img.width * img.height > 4_194_304 or max(img.size) > 4096:
                return ""
            img.thumbnail((640, 640), Image.Resampling.LANCZOS)
            tile = img.convert("RGB")
            out = io.BytesIO()
            tile.save(out, format="JPEG", quality=88)
            return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode("ascii")
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return ""


@dataclass
class Track:
    source: str
    title: str
    artist: str
    playing: bool
    actions: tuple
    image: str = ""
    clock: dict | None = field(default=None, compare=False)

    def view(self):
        return {"source": provider(self.source), "title": clean(self.title), "artist": clean(self.artist),
                "playing": self.playing, "actions": list(self.actions), "image": self.image, "clock": self.clock}


class WindowsPlayer:
    """SMTC events wake the worker. A slow reconciliation covers missing app events."""
    interval = 3.0

    def __init__(self):
        self.apartment = False
        self.manager = None
        self.manager_events = []
        self.session_events = []
        self.current = None
        self.watched = None
        self.cached = None
        self.image = ""

    def _listen(self, target, key, events):
        try:
            token = getattr(target, "add_" + key)(self.wake)
            events.append((target, key, token))
        except (AttributeError, OSError, RuntimeError, ValueError):
            pass

    @staticmethod
    def _remove(events):
        while events:
            target, key, token = events.pop()
            try:
                getattr(target, "remove_" + key)(token)
            except (OSError, RuntimeError, ValueError):
                pass

    async def start(self, wake):
        from winrt import runtime
        runtime.init_apartment(runtime.ApartmentType.MULTI_THREADED)
        self.apartment = True
        from winrt.windows.media.control import (
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        )
        self.wake = wake
        self.status = Status
        self._manager_type = Manager
        await self._connect()

    async def _connect(self):
        self._remove(self.session_events)
        self._remove(self.manager_events)
        self.watched = None
        self.manager = await self._manager_type.request_async()
        self._listen(self.manager, "current_session_changed", self.manager_events)
        def renewed(*args):
            self.watched = None
            self.wake()
        token = self.manager.add_sessions_changed(renewed)
        self.manager_events.append((self.manager, "sessions_changed", token))

    async def _art(self, thumb):
        if not thumb:
            return ""
        from winrt.windows.storage.streams import DataReader
        stream = await thumb.open_read_async()
        try:
            size = stream.size
            if not 0 < size <= 1024 * 1024:
                return ""
            reader = DataReader(stream)
            try:
                if await reader.load_async(size) != size:
                    return ""
                raw = bytearray(size)
                reader.read_bytes(raw)
                return cover(raw)
            finally:
                reader.close()
        finally:
            stream.close()

    def _sessions(self):
        result = []
        current = self.manager.get_current_session()
        current_id = current.source_app_user_model_id if current else None
        for session in self.manager.get_sessions():
            try:
                source = session.source_app_user_model_id
                if not provider(source):
                    continue
                info = session.get_playback_info()
                state = info.playback_status
                if state in (self.status.PLAYING, self.status.PAUSED):
                    result.append((state == self.status.PLAYING, source == current_id, source, session, info.controls))
            except (OSError, AttributeError, RuntimeError):
                continue
        return sorted(result, key=lambda x: x[:2], reverse=True)

    async def read(self, previous):
        if self.manager is None:
            await self._connect()
        sessions = self._sessions()
        # PyWinRT can wrap the same COM session in a new Python object on every read.
        watched = sorted(entry[2] for entry in sessions)
        if watched != self.watched:
            self._remove(self.session_events)
            self.watched = watched
            for _, _, _, obj, _ in sessions:
                self._listen(obj, "playback_info_changed", self.session_events)
                self._listen(obj, "media_properties_changed", self.session_events)
                self._listen(obj, "timeline_properties_changed", self.session_events)
        self.current = None
        for playing, _, source, obj, controls in sessions:
            if not playing and source != previous:
                continue
            props = await obj.try_get_media_properties_async()
            if not props or not clean(props.title):
                continue
            artist = credits(props.artist, getattr(props, "album_artist", ""), props.title)
            identity = (source, props.title, artist, bool(props.thumbnail))
            if identity != self.cached:
                try:
                    self.image = await asyncio.wait_for(self._art(props.thumbnail), 1.4)
                except (ImportError, OSError, RuntimeError, ValueError, TimeoutError):
                    self.image = ""
                self.cached = identity
            actions = tuple(k for k in COMMANDS if getattr(controls, "is_" + k + "_enabled")
                            or (k in ("play", "pause") and controls.is_play_pause_toggle_enabled))
            self.current = obj
            return Track(source, props.title, artist, playing, actions, self.image, timeline(obj, playing))
        self.cached = self.image = None

    async def control(self, action):
        obj = self.current
        if not obj:
            return False
        methods = {"previous": obj.try_skip_previous_async, "next": obj.try_skip_next_async,
                   "pause": obj.try_pause_async, "play": obj.try_play_async}
        if action in ("play", "pause"):
            info = obj.get_playback_info()
            if (info.playback_status == self.status.PLAYING) != (action == "pause"):
                return False
            if not getattr(info.controls, "is_" + action + "_enabled") and info.controls.is_play_pause_toggle_enabled:
                methods[action] = obj.try_toggle_play_pause_async
        result = await methods[action]()
        # Some Windows builds keep returning the old state from this manager
        # when the originating desktop app acknowledges a transport command.
        self.manager = None
        return result

    def close(self):
        self._remove(self.session_events)
        self._remove(self.manager_events)
        self.manager = self.current = None
        if self.apartment:
            from winrt import runtime
            runtime.uninit_apartment()
            self.apartment = False


def backend():
    if sys.platform == "win32":
        return WindowsPlayer()
    if sys.platform.startswith("linux") or sys.platform == "darwin":
        from .music_posix import LinuxPlayer, MacPlayer
        return MacPlayer() if sys.platform == "darwin" else LinuxPlayer()
    return None


class Music:
    """One bounded, lazy background worker for a window. No polling over the JS bridge."""
    def __init__(self, emit, factory=backend):
        self._emit = emit
        self._factory = factory
        self._lyrics = Lyrics()
        self._lock = threading.Lock()
        self._loop = None
        self._worker = None
        self._event = None
        self._generation = 0
        self._track = None
        self._command = None
        self._next_action = 0.0
        self._stop = False

    def watch(self):
        with self._lock:
            if not self._stop and not self._worker:
                self._worker = threading.Thread(target=self._run, daemon=True, name="Mogg music")
                self._worker.start()
            return self._snapshot()

    def _snapshot(self):
        return {"generation": self._generation, "track": self._track.view() if self._track else None}

    def _publish(self, track):
        with self._lock:
            if self._stop:
                return
            if track == self._track:
                if track is None or track.clock == self._track.clock:
                    return
                # A scrub must not invalidate a queued pause or resend the cover.
                self._track = track
                event = "music_clock"
                update = {"generation": self._generation, "clock": track.clock}
            else:
                self._track = track
                self._generation += 1
                event = "music"
                update = self._snapshot()
        self._emit(event, update)

    def lyrics(self, generation):
        with self._lock:
            t = self._track
            if (self._stop or not t or not t.clock or type(generation) is not int
                    or self._generation != generation or not provider(t.source)):
                return {"status": "stale"}
            args = clean(t.title), clean(t.artist), t.clock["duration"]
        return self._lyrics.lookup(*args)

    def _wake(self, *_):
        loop, event = self._loop, self._event
        if loop and event and not event.is_set():
            try:
                loop.call_soon_threadsafe(event.set)
            except RuntimeError:
                pass

    def command(self, generation, action):
        with self._lock:
            t = self._track
            if (self._stop or not t or self._command or type(generation) is not int
                    or self._generation != generation or action not in COMMANDS
                    or action not in t.actions or self._next_action > time.monotonic()
                    or (action in ("pause", "play") and (action == "pause") != t.playing)):
                return False
            self._command = (t, action)
            self._next_action = time.monotonic() + 0.32
        self._wake()
        return True

    def close(self):
        with self._lock:
            self._stop = True
            self._command = None
        self._wake()

    def _run(self):
        try:
            asyncio.run(self._listen())
        except Exception:
            # Media transport is optional and must never prevent startup or shutdown.
            self._publish(None)
        finally:
            self._loop = self._event = None

    async def _listen(self):
        self._loop = asyncio.get_running_loop()
        self._event = asyncio.Event()
        while not self._stop:
            player = self._factory()
            if not player:
                return
            try:
                await asyncio.wait_for(player.start(self._wake), 5)
                reconcile = 0
                while not self._stop:
                    self._event.clear()
                    with self._lock:
                        command, self._command = self._command, None
                    last = self._track.source if self._track else None
                    track = await asyncio.wait_for(player.read(last), 3)
                    if track and (not provider(track.source) or not clean(track.title) or
                                  (not track.playing and track.source != last)):
                        track = None
                    self._publish(track)
                    if command and not self._stop:
                        ok = False
                        if command[0] == track:
                            ok = await asyncio.wait_for(player.control(command[1]), 3)
                            # Spotify may acknowledge the control before Windows updates SMTC.
                            reconcile = time.monotonic() + 2.8
                        if not ok:
                            self._emit("music_error")
                    try:
                        await asyncio.wait_for(self._event.wait(), .28 if time.monotonic() < reconcile else player.interval)
                    except TimeoutError:
                        pass
                    if self._event.is_set():
                        await asyncio.sleep(.065)
            except (ImportError, NotImplementedError):
                return
            except Exception:
                self._publish(None)
                self._event.clear()
                if not self._stop:
                    try:
                        await asyncio.wait_for(self._event.wait(), 12)
                    except TimeoutError:
                        pass
            finally:
                player.close()
