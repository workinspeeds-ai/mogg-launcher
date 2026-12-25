"""Совместная игра без своего сервера. Хозяин открывает мир «по сети» (Open to LAN) — лаунчер видит в журнале игры
«Started serving on <порт>» и подключается к ретранслятору mogglauncher.fun. Друг нажимает «Зайти в мир»: его лаунчер
получает на сайте пропуск (только если хозяин пускает этого друга), открывает вход на 127.0.0.1 и запускает игру с
подключением туда. Байты игры идут: игра друга ⇄ лаунчер друга ⇄ ретранслятор ⇄ лаунчер хозяина ⇄ мир хозяина."""
import os
import re
import socket
import threading
import time

RELAY = os.environ.get("MOGG_RELAY", "mogglauncher.fun:25600")
LAN_RE = re.compile(r"Started (?:serving )?on (\d{2,5})")
WORLD_STOP = re.compile(r"Stopping singleplayer server|Stopping server\b")


# ---- самый быстрый путь до ретранслятора. VPN на компьютере игрока часто гонит трафик кругом (у владельца:
# 576 мс через VPN против 48 мс напрямую). Меряем путь «как обычно» и через каждую сетевую карту — берём быстрый.
# Через выбранную карту идут только соединения совместной игры; сайты и всё остальное — как настроил игрок.
_route = {"src": None, "at": 0, "relay": None, "ms": None}
_route_lock = threading.Lock()


def _local_ips():
    try:
        ips = {a[4][0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
    except OSError:
        return []
    return sorted(ip for ip in ips if not ip.startswith(("127.", "169.254.")))


def _open(relay, src, timeout):
    host, port = relay.rsplit(":", 1)
    return socket.create_connection((host, int(port)), timeout=timeout, source_address=(src, 0) if src else None)


def _ping_via(relay, src, timeout=3):
    try:
        s = _open(relay, src, timeout)
        s.settimeout(timeout)
        t0 = time.monotonic()
        s.sendall(b"MOGG-PING\n")
        ok = _readline(s) == "PONG"
        ms = (time.monotonic() - t0) * 1000
        _close(s)
        return ms if ok else None
    except OSError:
        return None


def best_route(relay, force=False):
    """(адрес карты или None — «как обычно», задержка в мс). Запоминаем на 5 минут."""
    with _route_lock:
        if not force and _route["relay"] == relay and time.time() - _route["at"] < 300:
            return _route["src"], _route["ms"]
        best_src, best_ms = None, None
        for src in [None] + _local_ips():
            ms = min([m for m in (_ping_via(relay, src), _ping_via(relay, src)) if m is not None], default=None)
            if ms is not None and (best_ms is None or ms < best_ms * 0.8):  # другой путь — только если заметно быстрее
                best_src, best_ms = src, ms
        _route.update(src=best_src, ms=None if best_ms is None else round(best_ms), at=time.time(), relay=relay)
        return _route["src"], _route["ms"]


def _connect(relay, line, timeout=10):
    src, _ = best_route(relay)
    try:
        s = _open(relay, src, timeout)
    except OSError:
        if not src:
            raise
        s = _open(relay, None, timeout)  # быстрый путь пропал (сменилась сеть) — как обычно
        _route["at"] = 0
    s.sendall(line.encode() + b"\n")
    return s


def _readline(s, limit=200):
    buf = b""
    while not buf.endswith(b"\n"):
        c = s.recv(1)
        if not c:
            raise OSError("closed")
        buf += c
        if len(buf) > limit:
            raise OSError("too long")
    return buf.decode("ascii", "replace").strip()


def _close(*socks):
    for s in socks:
        if s is None:
            continue
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            s.close()
        except OSError:
            pass


def _pipe(a, b):
    try:
        while True:
            d = a.recv(65536)
            if not d:
                break
            b.sendall(d)
    except OSError:
        pass
    finally:
        _close(a, b)


def _bridge(a, b):
    for s in (a, b):
        s.settimeout(None)
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    threading.Thread(target=_pipe, args=(a, b), daemon=True).start()
    _pipe(b, a)


class Host:
    """Мой мир для друзей: канал управления с ретранслятором и по соединению на каждого зашедшего друга."""

    def __init__(self, req, log, emit, pack_fn=None):
        self._req, self._log, self._emit = req, log, emit
        self._pack_fn = pack_fn  # → код сборки хозяина (если в ней моды) — друг поставит такую же
        self.state = None   # {"lan", "mc", "loader", "mode", "nicks", "token", "relay", "online", "guests"}
        self._ctrl = None
        self._gen = 0

    def start(self, lan, mc, loader, mode, nicks):
        self.stop(quiet=True)
        self._gen += 1
        gen = self._gen
        self.state = {"lan": int(lan), "mc": mc, "loader": loader, "mode": mode, "nicks": list(nicks or []), "online": False, "guests": 0,
                      "pack": None, "pack_pending": self._pack_fn is not None}
        threading.Thread(target=self._prepare, args=(gen, self.state), daemon=True).start()

    def _prepare(self, gen, st):
        """Публикуем мир после подготовки кода, чтобы первые гости тоже получили сборку."""
        try:
            code = self._pack_fn() if self._pack_fn else None
        except Exception as exc:  # noqa: BLE001
            if gen == self._gen:
                st.update(pack_pending=False, error="coop_pack")
                self._log(f"Не удалось подготовить сборку для гостей: {exc}")
                self._emit("coop_state", self.public())
            return
        if gen != self._gen:
            return
        st.update(pack=code, pack_pending=False)
        self._loop(gen)

    def _open(self):
        st = self.state
        r = self._req("/api/coop/open", {"mode": st["mode"], "nicks": st["nicks"], "mc": st["mc"], "loader": st["loader"],
                                         "pack": st["pack"]})
        if r.get("ok"):
            st.update(token=r["token"], relay=r["relay"])
        return r

    def _loop(self, gen):
        backoff, fails = 1, 0
        while gen == self._gen and self.state:
            st = self.state
            if not st.get("token"):
                r = self._open()
                if not r.get("ok"):
                    self._emit("coop_state", {"open": False, "error": r.get("error") or "net"})
                    if r.get("error") in ("auth", "coop_bad"):
                        self.state = None
                        return
                    time.sleep(min(30, backoff))
                    backoff = min(backoff * 2, 30)
                    continue
            try:
                s = _connect(st["relay"], f"MOGG-HOST {st['token']}")
                if _readline(s) != "OK":  # сайт перезапускался и забыл сессию — откроем заново
                    _close(s)
                    st.pop("token", None)
                    fails += 1
                    if fails > 3:
                        time.sleep(5)
                    continue
                self._ctrl, fails, backoff = s, 0, 1
                s.settimeout(70)  # ретранслятор пишет PING раз в 25 с — тишина дольше значит, что связь пропала
                st["online"] = True
                self._log(f"Совместная игра: мир открыт для друзей (порт игры {st['lan']})")
                self._emit("coop_state", self.public())
                while gen == self._gen:
                    line = _readline(s)
                    if line.startswith("CONN "):
                        threading.Thread(target=self._serve, args=(st, line[5:].strip()), daemon=True).start()
                    elif line == "PING":
                        s.sendall(b"PONG\n")
            except OSError:
                pass
            if gen != self._gen:
                return
            st["online"] = False
            self._emit("coop_state", self.public())
            time.sleep(backoff)
            backoff = min(backoff * 2, 15)

    def _serve(self, st, cid):
        if not re.fullmatch(r"\d{1,12}", cid):
            return
        try:
            game = socket.create_connection(("127.0.0.1", st["lan"]), timeout=5)
        except OSError:
            return self._log("Совместная игра: друг стучится, но мир уже закрыт")
        try:
            relay = _connect(st["relay"], f"MOGG-DATA {st['token']} {cid}")
        except OSError:
            return _close(game)
        st["guests"] = st.get("guests", 0) + 1
        self._emit("coop_state", self.public())
        try:
            _bridge(game, relay)
        finally:
            st["guests"] = max(0, st.get("guests", 1) - 1)
            if self.state is st:
                self._emit("coop_state", self.public())

    def allow(self, mode, nicks):
        if not self.state:
            return {"ok": True}
        self.state.update(mode=mode, nicks=list(nicks or []))
        if not self.state.get("token"):
            return {"ok": True}
        return self._req("/api/coop/allow", {"mode": mode, "nicks": list(nicks or [])})

    def stop(self, quiet=False):
        had = self.state is not None
        self._gen += 1
        st, self.state = self.state, None
        if self._ctrl:
            _close(self._ctrl)
            self._ctrl = None
        if had:
            threading.Thread(target=self._req, args=("/api/coop/close", {}), daemon=True).start()
            if not quiet:
                self._log("Совместная игра: мир закрыт для друзей")
                self._emit("coop_state", {"open": False})

    def public(self):
        st = self.state
        if not st:
            return {"open": False}
        return {"open": True, "online": st.get("online", False), "mode": st["mode"], "nicks": st["nicks"],
                "guests": st.get("guests", 0), "mc": st["mc"],
                "pack_pending": st.get("pack_pending", False), "error": st.get("error")}


    def invite(self, nick):
        st = self.state
        if st and (st.get("pack_pending") or st.get("error")):
            return {"ok": False, "error": st.get("error") or "coop_pack_pending"}
        if not st or not st.get("online"):
            return {"ok": False, "error": "coop_closed"}
        r = self._req("/api/coop/invite", {"nick": str(nick or "")[:30]})
        if r.get("ok") and self.state is st and nick not in st["nicks"] and st["mode"] == "list":
            st["nicks"].append(nick)
        return r


def relay_ping(relay, tries=3):
    """Задержка до ретранслятора по самому быстрому пути, мс, или None."""
    src, _ = best_route(relay, force=True)
    best = min([m for m in (_ping_via(relay, src, 4) for _ in range(tries)) if m is not None], default=None)
    return None if best is None else round(best)


class Invites:
    """Приглашения в миры друзей: держим запрос к сайту (он отвечает, как только кто-то позвал)."""

    def __init__(self, req, emit, linked):
        self._req, self._emit, self._linked = req, emit, linked
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            if not self._linked():
                time.sleep(10)
                continue
            r = self._req("/api/coop/wait", timeout=35)
            if r.get("ok"):
                for inv in r.get("invites") or []:
                    self._emit("coop_invite", inv)
                time.sleep(0.5)
            else:
                time.sleep(60 if r.get("error") in ("auth", "rate") else 10)


class Guest:
    """Вход в мир друга: на 127.0.0.1 открывается «дверь», игра подключается к ней, лаунчер ведёт её к ретранслятору."""

    def __init__(self, req, log):
        self._req, self._log = req, log
        self.doors = {}  # ник хозяина → {"srv", "port", "ticket", "relay"}

    def join(self, nick):
        r = self._req("/api/coop/join", {"nick": str(nick or "")[:30]})
        if not r.get("ok"):
            return r
        return self.open_door(nick, r)

    def open_door(self, nick, access, refresh=None):
        r = access
        threading.Thread(target=best_route, args=(r["relay"],), daemon=True).start()  # пока грузится игра — ищем быстрый путь
        host = nick if refresh else r.get("nick") or nick
        door = self.doors.get(host.lower())
        if door:
            door.update(ticket=r.get("ticket"), relay=r["relay"], refresh=refresh)
        else:
            srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            srv.bind(("127.0.0.1", 0))
            srv.listen(8)
            door = {"srv": srv, "port": srv.getsockname()[1], "ticket": r.get("ticket"), "relay": r["relay"],
                    "refresh": refresh}
            self.doors[host.lower()] = door
            threading.Thread(target=self._accept, args=(door, host), daemon=True).start()
        return {"ok": True, "address": f"127.0.0.1:{door['port']}", "mc": r.get("mc"),
                "loader": r.get("loader"), "nick": host, "pack": r.get("pack")}

    def _accept(self, door, host):
        while True:
            try:
                c, _ = door["srv"].accept()
            except OSError:
                return
            threading.Thread(target=self._one, args=(door, c, host), daemon=True).start()

    def _one(self, door, c, host):
        relay = None
        try:
            refresh = door.get("refresh")
            if refresh:
                c.settimeout(6)
                first = c.recv(1024, socket.MSG_PEEK)
                if not first:
                    return _close(c)
            access = refresh() if refresh else door
            ticket = access.get("ticket")
            if not ticket:
                self._log(f"Совместная игра: вход в мир {host} недоступен")
                return _close(c)
            command = "MOGG-WORLD" if refresh else "MOGG-JOIN"
            relay = _connect(access["relay"], f"{command} {ticket}", timeout=20)
            relay.settimeout(20)
            ans = _readline(relay)
        except OSError:
            self._log(f"Совместная игра: нет связи с ретранслятором (мир {host})")
            return _close(c, relay)
        if ans != "OK":
            self._log(f"Совместная игра: {host} закрыл мир или не пускает ({ans})")
            return _close(c, relay)
        _bridge(c, relay)

    def local_addresses(self):
        return {f"127.0.0.1:{d['port']}" for d in self.doors.values()}
