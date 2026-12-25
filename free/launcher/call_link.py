"""Optional encrypted, interface-bound 40 ms voice redundancy. WebRTC remains live."""
import base64
import collections
import hashlib
import ipaddress
import secrets
import socket
import struct
import sys
import threading
import time
import weakref
from urllib.parse import quote, urlsplit

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag

FRAME = 324
WIRE = FRAME + 24
_LOCK = threading.RLock()
_LINKS = {}
_BUDGETS = weakref.WeakKeyDictionary()


def _interfaces():
    import psutil
    stats = psutil.net_if_stats()
    found = {}
    for name, entries in psutil.net_if_addrs().items():
        if name not in stats or not stats[name].isup:
            continue
        for item in entries:
            if item.family != socket.AF_INET:
                continue
            addr = ipaddress.ip_address(item.address)
            if not (addr.is_loopback or addr.is_link_local or addr.is_unspecified):
                found[hashlib.sha256(name.encode()).hexdigest()[:24]] = (name, item.address)
                break
    return found


def _bind(sock, name, addr):
    # Fail closed on a missing interface. Never silently reroute a metered path.
    if sys.platform == "win32":
        import ctypes
        api = ctypes.windll.iphlpapi
        luid, index = ctypes.c_uint64(), ctypes.c_uint32()
        if (api.ConvertInterfaceAliasToLuid(ctypes.c_wchar_p(name), ctypes.byref(luid)) or
                api.ConvertInterfaceLuidToIndex(ctypes.byref(luid), ctypes.byref(index))):
            raise OSError("interface")
        sock.setsockopt(socket.IPPROTO_IP, 31, struct.pack("!I", index.value))  # IP_UNICAST_IF
    elif sys.platform == "darwin":
        sock.setsockopt(socket.IPPROTO_IP, 25, socket.if_nametoindex(name))  # IP_BOUND_IF
    elif sys.platform.startswith("linux"):
        sock.setsockopt(socket.IPPROTO_IP, 50, struct.pack("!I", socket.if_nametoindex(name)))
    else:
        raise OSError("unsupported platform")
    sock.bind((addr, 0))


def _site():
    from .social import SITE
    return SITE


def _connect(iface, headers):
    from websockets.sync.client import connect
    from .social import UA
    u = urlsplit(_site())
    secure = u.scheme == "https"
    if not secure and not (u.scheme == "http" and u.hostname == "127.0.0.1"):
        raise ValueError("voice requires TLS")
    uri = ("wss://" if secure else "ws://") + u.netloc + "/api/call/link"
    port = u.port or (443 if secure else 80)
    params = dict(proxy=None, compression=None, additional_headers=headers, user_agent_header=UA, max_size=512,
                  max_queue=6, open_timeout=4, close_timeout=1, ping_interval=6, ping_timeout=6)
    if iface:
        route = _interfaces().get(iface)
        if not route:
            raise OSError("unavailable")
        _, _, _, _, dest = socket.getaddrinfo(u.hostname, port, socket.AF_INET, socket.SOCK_STREAM)[0]
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    else:
        # A supplied socket also disables websocket redirects carrying bearer headers.
        sock = socket.create_connection((u.hostname, port), timeout=4)
    try:
        if iface:
            _bind(sock, *route)
            sock.settimeout(4)
            sock.connect(dest)
        sock.settimeout(None)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        return connect(uri, sock=sock, **params)
    except Exception:
        sock.close()
        raise


class Codec:
    """Fresh, independent direction keys negotiated via authenticated call signaling."""
    def __init__(self, cid, send_key, recv_key):
        if len(send_key) != 32 or len(recv_key) != 32 or send_key == recv_key:
            raise ValueError("invalid voice keys")
        self.enc, self.dec = AESGCM(send_key), AESGCM(recv_key)
        self.aad = b"mogg/voice/1/" + cid.encode()
        self.sent, self.high, self.seen = 0, 0, 0

    def seal(self, audio):
        if len(audio) != FRAME:
            raise ValueError("frame")
        self.sent += 1
        seq = self.sent.to_bytes(8, "big")
        return seq + self.enc.encrypt(b"MOG1" + seq, audio, self.aad)

    def open(self, data):
        if len(data) != WIRE:
            return None
        seq = int.from_bytes(data[:8], "big")
        delta = self.high - seq
        if not seq or delta >= 64 or (delta >= 0 and self.seen & (1 << delta)):
            return None
        try:
            frame = self.dec.decrypt(b"MOG1" + data[:8], data[8:], self.aad)
        except InvalidTag:
            return None
        if delta < 0:
            self.seen = (self.seen << min(64, -delta)) & ((1 << 64) - 1)
            self.high = seq
        self.seen |= 1 << (self.high - seq)
        return [seq, base64.b64encode(frame).decode("ascii")]


class Budget:
    # Combined sent and received encrypted audio bytes over all extra paths in this call.
    def __init__(self, mb):
        self.lock = threading.Lock()
        self.limit = min(2048, max(1, int(mb))) * 1_000_000
        self.used, self.full = 0, False

    def take(self):
        with self.lock:
            if self.full or self.used + WIRE > self.limit:
                self.full = True
                return False
            self.used += WIRE
            return True


class Link:
    def __init__(self, calls, cid, nick, codec, budget, paths):
        self.calls, self.cid, self.nick = calls, cid, nick
        self.codec, self.budget = codec, budget
        self.lock = threading.Lock()
        self.done = threading.Event()
        self.touched = time.monotonic()
        self.routes = paths or [None]
        self.out = [collections.deque(maxlen=3) for _ in self.routes]
        self.incoming = collections.deque(maxlen=8)
        self.connected = set()
        self.token = calls._so._token()
        if not self.token:
            raise ValueError("auth")

    def start(self):
        for i, iface in enumerate(self.routes):
            threading.Thread(target=self.worker, args=(i, iface), daemon=True, name="MoggVoice").start()

    def active(self):
        return (not self.done.is_set() and not self.budget.full and self.cid in self.calls.peer
                and time.monotonic() - self.touched < 5)

    def worker(self, lane, iface):
        delay = 1
        try:
            while self.active():
                try:
                    if self.calls._so._token() != self.token:
                        break
                    with _connect(iface, {
                        "Authorization": "Bearer " + self.token,
                        "X-Mogg-Dev": self.calls._so.e2e.dev,
                        "X-Link-Call": self.cid, "X-Link-Peer": quote(self.nick, safe=""),
                        "X-Link-Role": "invite" if iface else "guest", "X-Link-Lane": str(lane),
                    }) as ws:
                        delay = 1
                        with self.lock:
                            self.connected.add(lane)
                        check = time.monotonic()
                        while self.active():
                            if time.monotonic() - check >= 3:
                                check = time.monotonic()
                                if self.calls._so._token() != self.token:
                                    self.done.set()
                                    return
                            with self.lock:
                                data = self.out[lane].popleft() if self.out[lane] else None
                            if data and self.budget.take():
                                ws.send(data)
                            try:
                                data = ws.recv(timeout=0.015)
                            except TimeoutError:
                                continue
                            if not isinstance(data, bytes) or len(data) != WIRE or not self.budget.take():
                                break
                            with self.lock:
                                audio = self.codec.open(data)
                                if audio:
                                    self.incoming.append(audio)
                except Exception as exc:
                    # An unavailable route is optional. Rejects must not trigger login retries.
                    if getattr(getattr(exc, "response", None), "status_code", None) in (400, 401, 403, 404):
                        return
                finally:
                    with self.lock:
                        self.connected.discard(lane)
                        self.out[lane].clear()
                if self.done.wait(delay):
                    break
                delay = min(delay * 2, 15)
        finally:
            with _LOCK:
                if not self.active():
                    self.done.set()
                    # The UI normally closes its handle explicitly. Also forget
                    # abandoned links when the window disappears during a call.
                    if self.cid not in self.calls.peer or time.monotonic() - self.touched >= 5:
                        for key, link in list(_LINKS.items()):
                            if link is self:
                                del _LINKS[key]

    def exchange(self, audio):
        with self.lock:
            self.touched = time.monotonic()
            if audio and self.connected:
                frame = self.codec.seal(base64.b64decode(audio, validate=True))
                for i in self.connected:
                    self.out[i].append(frame)
            received = list(self.incoming)
            self.incoming.clear()
            return dict(ok=self.active(), frames=received, paths=len(self.connected),
                        used=self.budget.used, full=self.budget.full)


def dispatch(calls, action, args=None):
    try:
        args = args or {}
        if action == "interfaces":
            return [{"id": k, "name": v[0]} for k, v in _interfaces().items()]
        if action == "open":
            cid, nick = args["cid"], args["nick"]
            peer = calls.peer.get(cid, "")
            if not peer or (not peer.startswith("g:") and peer.lower() != nick.lower()):
                return {"ok": False}
            ids = args.get("paths", [])
            if ids:
                choices = _interfaces()
                if (len(ids) != 2 or len(set(ids)) != 2 or not all(i in choices for i in ids)
                        or choices[ids[0]][1] == choices[ids[1]][1]):
                    return {"ok": False}
            codec = Codec(cid, *(base64.b64decode(args[k], validate=True) for k in ("tx", "rx")))
            with _LOCK:
                for key, link in list(_LINKS.items()):
                    if not link.active():
                        link.done.set()
                        del _LINKS[key]
                existing = [l for l in _LINKS.values() if l.calls is calls and l.cid == cid]
                if len(existing) >= 16 or any(l.nick == nick for l in existing):
                    return {"ok": False}
                # Retain this tally even if every peer leaves a running group then rejoins.
                budgets = _BUDGETS.setdefault(calls, {})
                for stale in list(budgets):
                    if stale not in calls.peer:
                        del budgets[stale]
                budget = budgets.setdefault(cid, Budget(args.get("mb", 200)))
                link = Link(calls, cid, nick, codec, budget, list(ids))
                key = secrets.token_urlsafe(16)
                _LINKS[key] = link
                link.start()
                return {"ok": True, "id": key}
        with _LOCK:
            link = _LINKS.get(args["id"])
            if link and link.calls is calls:
                if action == "close":
                    link.done.set()
                    _LINKS.pop(args["id"], None)
                    return {"ok": True}
                if action == "exchange":
                    return link.exchange(args.get("audio"))
    except (AttributeError, ValueError, KeyError, TypeError, OSError, ImportError):
        pass
    return {"ok": False}
