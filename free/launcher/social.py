"""Друзья: вход лаунчера через сайт mogglauncher.fun, заявки в друзья и статус «где играю».

Статус лаунчер шлёт раз в 15 секунд (и сразу, когда он меняется). Где игрок — понимаем по строкам игры:
Mogg Client пишет точные «MOGG-STATE menu|single|server <адрес>», а без него — по обычному логу Minecraft
(«Connecting to …», «Starting integrated minecraft server», «Stopping singleplayer server»).
"""
import base64
import ctypes
import hashlib
import html
import http.client
import http.server
import json
import os
import platform
import re
import secrets
import threading
import time
import urllib.parse

from . import e2e as E2
from . import season, chat_files, chat_desk, account_sessions
from .core import LAUNCHER_VERSION

SITE = os.environ.get("MOGG_SITE", "https://mogglauncher.fun")  # для тестов можно указать локальный сервер
UA = f"MoggLauncher/{LAUNCHER_VERSION}"
INTERVAL = 3  # раз в 3 с: друзья и счётчик «сейчас онлайн» на сайте видят тебя почти сразу
DEVICE = (platform.node() or "Компьютер")[:40]  # имя компьютера — видно в кабинете на сайте

# страница, которую лаунчер показывает в браузере после входа
PAGE = """<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Mogg Launcher</title>
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#07090d;color:#eef1f6;font:600 16px 'Segoe UI',sans-serif}}
.c{{text-align:center;max-width:420px;padding:36px 30px;border-radius:24px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12)}}
.i{{width:64px;height:64px;margin:0 auto 14px;border-radius:50%;display:grid;place-items:center;font-size:30px;font-weight:900;color:#07090d;background:{color}}}
h1{{margin:0 0 8px;font-size:24px}}p{{margin:0;color:#aab2c2;line-height:1.5}}</style></head>
<body><div class="c"><div class="i">{icon}</div><h1>{title}</h1><p>{text}</p></div></body></html>"""


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi(data, protect):
    """Шифрование Windows (DPAPI): расшифровать может только этот пользователь на этом компьютере."""
    if os.name != "nt":
        from .desktop_secrets import seal
        return seal(data, protect)
    buf = ctypes.create_string_buffer(data, len(data))
    src = _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    dst = _Blob()
    fn = ctypes.windll.crypt32.CryptProtectData if protect else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(src), None, None, None, None, 0x01, ctypes.byref(dst)):
        raise OSError("dpapi failed")
    try:
        return ctypes.string_at(dst.pbData, dst.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(dst.pbData)

# у Fabric/Vanilla строки игры приходят в XML-обёртке log4j — адрес обрываем на «]» и «<»
MOGG_STATE = re.compile(r"MOGG-STATE (menu|single|server)(?: ([^\s\]<]+))?")
CONNECTING = re.compile(r"Connecting to ([^\s,\]<]+), (\d+)")
SINGLE_START = re.compile(r"Starting integrated minecraft server")
SINGLE_STOP = re.compile(r"Stopping singleplayer server|Stopping server$")


def server_name(host, port="25565"):
    host = host.strip().rstrip(".")
    return host if str(port) in ("", "25565") else f"{host}:{port}"


def track(game, line):
    """Обновляет game["where"] по строке игры. True — место изменилось."""
    old = game.get("where")
    m = MOGG_STATE.search(line)
    c = CONNECTING.search(line)
    if c:
        game["last_connect"] = server_name(c.group(1), c.group(2))
    if m:
        game["mod_state"] = True
        state, addr = m.group(1), (m.group(2) or "")
        if state == "server" and addr in ("?", ""):
            addr = game.get("last_connect", "")  # старые версии не знают адрес при входе из лаунчера
        game["where"] = (state, addr if state == "server" else "")
    elif not game.get("mod_state"):  # без Mogg Client — догадываемся по обычному логу
        if c:
            game["where"] = ("server", game["last_connect"])
        elif SINGLE_START.search(line):
            game["where"] = ("single", "")
        elif SINGLE_STOP.search(line.strip()):
            game["where"] = ("menu", "")
    return game.get("where") != old


class _Http:
    """Постоянные соединения с сайтом. Защищённое соединение (TLS) через некоторые сети устанавливается 1–2 секунды,
    а сам ответ приходит за 0,06 с — поэтому соединение после запроса не закрываем, а берём снова.
    Соединений несколько: запросы идут из разных потоков (интерфейс, статус раз в 30 с)."""
    IDLE_MAX = 45   # дольше без дела не держим — сервер может закрыть соединение сам

    def __init__(self, site):
        u = urllib.parse.urlsplit(site)
        self._cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
        self._host, self._port = u.hostname, u.port
        self._idle = []             # [(соединение, когда освободилось)]
        self._lock = threading.Lock()

    def _take(self):
        with self._lock:
            while self._idle:
                c, at = self._idle.pop()
                if time.time() - at < self.IDLE_MAX:
                    return c
                c.close()
        return None

    def _give(self, c):
        with self._lock:
            if len(self._idle) < 4:
                self._idle.append((c, time.time()))
                return
        c.close()

    def request(self, method, path, body=None, headers=None, timeout=12, on_event=None):
        """→ (код ответа, тело). Ошибки сети — OSError / http.client.HTTPException."""
        for attempt in (0, 1):
            c = self._take()
            reused = c is not None
            if not reused:
                c = self._cls(self._host, self._port, timeout=timeout)
            try:
                if reused and c.sock:
                    c.sock.settimeout(timeout)
                c.request(method, path, body=body, headers=headers or {})
            except (OSError, http.client.HTTPException):
                c.close()
                if reused and attempt == 0:
                    continue  # старое соединение уже сломано, запрос не ушёл — повторяем на новом
                raise
            try:
                r = c.getresponse()
                if on_event and r.status == 200 and r.getheader("Content-Type","").startswith("application/x-ndjson"):
                    # A dropped stream must not send the same paid request twice.
                    reused = False
                    data = self._assistant_stream(r, on_event)
                else:
                    data = r.read()
            except (http.client.RemoteDisconnected, ConnectionResetError, ConnectionAbortedError):
                c.close()
                if reused and attempt == 0:
                    continue  # сервер закрыл старое соединение, не ответив, — запрос не обработан, повторяем
                raise
            except (OSError, http.client.HTTPException):
                c.close()
                raise
            if r.will_close:
                c.close()
            else:
                self._give(c)
            return r.status, data
        raise OSError("unreachable")

    @staticmethod
    def _assistant_stream(response, on_event):
        remaining = 128 * 1024
        deadline = time.monotonic() + 26
        final = None
        while True:
            line = response.readline(32769)
            if not line:
                if final is None:
                    raise OSError("Incomplete assistant response")
                return final
            remaining -= len(line)
            if final is not None or len(line) > 32768 or remaining < 0 or time.monotonic() > deadline:
                raise OSError("Invalid assistant stream")
            try:
                event = json.loads(line)
            except ValueError as exc:
                raise OSError("Invalid assistant message") from exc
            if not isinstance(event, dict):
                raise OSError("Invalid assistant event")
            if isinstance(event.get("ok"), bool):
                final = line
            elif isinstance(event.get("delta"), str) and len(event["delta"]) <= 1600:
                on_event(event["delta"])


AVA_URL = re.compile(r"^/api/avatar/([A-Za-z0-9_\-]{24})\.webp$")
VOICE_KEY = re.compile(r"^[A-Za-z0-9_\-]{24}$")


class Social:
    def __init__(self, settings, save, emit, games, ava_dir=None, setup=None):
        self._s = settings          # общий словарь настроек лаунчера
        self._save = save
        self._emit = emit
        self._games = games         # функция → список открытых игр
        self._wake = threading.Event()
        self._link = None           # {"server", "verifier", "state", "until"} — идёт вход через сайт
        self._last_sent = None
        self._incoming = None
        self._voices = {}  # голосовые: ключ → data:-ссылка (последние 60)
        self.coop_doors = set  # адреса «дверей» совместной игры (подставляет приложение)
        self._force = False
        self._http = _Http(SITE)
        # сквозное шифрование: ключ этого компьютера; что расшифровали (для пересылки); участники групп
        self.e2e = E2.E2E(settings, save, self._req, lambda b: _dpapi(b, True), lambda b: _dpapi(b, False))
        self._plain = {}       # (чат, id сообщения) → расшифрованное содержимое
        self._gmembers = {}    # id группы → ники участников
        # аватарки друзей храним на диске: ссылка на картинку меняется при каждой новой аватарке,
        # поэтому скачанный файл верен навсегда — второй раз не качаем, даже после перезапуска
        self._ava_dir = ava_dir or os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "MoggLauncher", "avatars")
        self.files = chat_files.Transfers(self, emit, lambda: False)
        self.desk = chat_desk.Desk(self, _dpapi)
        if setup:
            setup(self)
        threading.Thread(target=self.desk.run, daemon=True).start()
        threading.Thread(target=self._loop, daemon=True).start()

    # ------------------------------------------------ сеть
    def _req(self, path, data=None, auth=True, timeout=12, extra=None, on_event=None, expected_token=None):
        headers = {"User-Agent": UA, "Accept": "application/json", **(extra or {})}
        e2 = getattr(self, "e2e", None)
        if e2 is not None and e2.on:  # умеем сквозное шифрование; у каждого компьютера своя очередь звонков
            headers["X-Mogg-E2E"] = "1"
            headers["X-Mogg-Dev"] = e2.dev
        token = self._token() if auth else None
        if expected_token and token != expected_token:
            return {"ok": False, "error": "auth"}
        if token:
            headers["Authorization"] = "Bearer " + token
        body = None
        if data is not None:
            body = json.dumps(data, ensure_ascii=on_event is None).encode()
            headers["Content-Type"] = "application/json"
        try:
            options = {}
            if on_event:
                def deliver(delta):
                    if token and token == self._token():
                        on_event(delta)
                options["on_event"] = deliver
            status, raw = self._http.request("POST" if data is not None else "GET", path, body, headers, timeout, **options)
        except (OSError, http.client.HTTPException):
            return {"ok": False, "error": "net"}
        try:
            out = json.loads(raw.decode() or "{}")
            if not isinstance(out, dict):
                raise ValueError
        except ValueError:  # не JSON — например, 413 от веб-сервера перед сайтом
            out = {"ok": False, "error": "http%d" % status if status >= 400 else "net"}
        if auth and token and token != self._token():
            return {"ok": False, "error": "auth"}
        if auth and out.get("error") == "auth" and token:
            self._forget()  # токен отозвали (вышел на сайте / удалил аккаунт)
        return out

    # ------------------------------------------------ токен (зашифрован средствами Windows)
    def _token(self):
        if getattr(self, "_volatile_token", None):
            return self._volatile_token
        enc = self._s.get("mogg_token_enc")
        if enc:
            try:
                return _dpapi(base64.b64decode(enc), False).decode()
            except (OSError, ValueError):
                return None  # файл настроек скопировали на другой компьютер — там токен не расшифровать
        plain = self._s.get("mogg_token")  # 2.5.0 хранил токен открыто — зашифруем
        if plain:
            self._set_token(plain)
        return plain

    def _set_token(self, token):
        self._volatile_token = None
        self._s.pop("mogg_token", None)
        try:
            self._s["mogg_token_enc"] = base64.b64encode(_dpapi(token.encode(), True)).decode()
        except OSError:
            self._s.pop("mogg_token_enc", None)
            self._volatile_token = token  # Never persist an unprotected session.
        self._save()

    def _forget(self, notify=True):
        self.desk.active = None
        if getattr(self, "quick_replies", None):
            self.quick_replies.reset()
        self._volatile_token = None
        for k in ("mogg_token", "mogg_token_enc", "mogg_nick"):
            self._s.pop(k, None)
        if self.e2e.registered or self._s.get("e2e"):
            self._s.pop("e2e", None)
            self.e2e = E2.E2E(self._s, self._save, self._req, lambda b: _dpapi(b, True), lambda b: _dpapi(b, False))
        self._save()
        self._plain.clear()
        self._gmembers.clear()
        self._voices.clear()
        self.files.reset()
        self.e2e.media.clear()
        self.e2e._open_cache.clear()
        self.e2e._keys.clear()
        if notify:
            self._emit("friends_auth", {"linked": False})

    # ------------------------------------------------ вход через сайт
    # Лаунчер ждёт ответ на 127.0.0.1 (только этот компьютер) и знает секрет verifier. Сайт после «Войти в лаунчер»
    # отправляет одноразовый код в браузер → браузер на 127.0.0.1 → лаунчер меняет код+секрет на токен.
    # Чужую ссылку переслать бесполезно: код придёт в лаунчер того, кто по ней перешёл, а не того, кто её сделал.
    def status(self):
        return {"linked": bool(self._token()), "nick": self._s.get("mogg_nick"), "site": SITE}

    def link_start(self):
        self.link_cancel()
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = secrets.token_urlsafe(16)
        social = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):  # без вывода в консоль
                pass

            def do_GET(self):
                u = urllib.parse.urlparse(self.path)
                q = urllib.parse.parse_qs(u.query)
                if u.path != "/callback":
                    return self._page(404, "Не найдено", "")
                link = social._link
                if not link or link["server"] is not self.server or q.get("state", [""])[0] != link["state"]:
                    return self._page(400, "Вход не удался", "Эта ссылка не от твоего лаунчера. Нажми «Войти через сайт» в лаунчере ещё раз.")
                r = social._req("/api/launcher/token", {"code": q.get("code", [""])[0], "verifier": link["verifier"],
                                                        "device": DEVICE}, auth=False)
                if not r.get("ok"):
                    return self._page(400, "Вход не удался", "Код устарел. Нажми «Войти через сайт» в лаунчере ещё раз.")
                social._done(r)
                self._page(200, "Готово!", "Mogg Launcher вошёл как " + html.escape(r.get("nick") or "") +
                           ". Возвращайся в лаунчер — эту вкладку можно закрыть.", ok=True)

            def _page(self, code, title, text, ok=False):
                body = PAGE.format(title=title, text=text, icon="✓" if ok else "!", color="#3ddc84" if ok else "#ff5d6c").encode()
                self.send_response(code)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

        try:
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        except OSError:
            return {"ok": False, "error": "local"}
        port = server.server_address[1]
        self._link = {"server": server, "verifier": verifier, "state": state, "until": time.time() + 600}
        threading.Thread(target=server.serve_forever, daemon=True).start()
        threading.Thread(target=self._link_timeout, args=(self._link,), daemon=True).start()
        url = f"{SITE}/link?" + urllib.parse.urlencode({"port": port, "challenge": challenge, "state": state})
        return {"ok": True, "url": url}

    def _done(self, r):
        if self._s.get("mogg_nick") and str(r.get("nick")).lower() != self._s["mogg_nick"].lower():
            self._forget(notify=False)
        self._set_token(r["token"])
        self._s["mogg_nick"] = r.get("nick")
        self._save()
        self._last_sent = None
        link, self._link = self._link, None
        if link:  # закрываем приёмник чуть позже — после того как браузер получил страницу «Готово»
            threading.Timer(1.5, link["server"].shutdown).start()
        self._emit("friends_auth", {"linked": True, "nick": r.get("nick")})
        self.start()

    def _link_timeout(self, link):
        while self._link is link and time.time() < link["until"]:
            time.sleep(1)
        if self._link is link:
            self.link_cancel()
            self._emit("friends_link_expired", {})

    def link_cancel(self):
        link, self._link = self._link, None
        if link:
            threading.Thread(target=link["server"].shutdown, daemon=True).start()

    def logout(self):
        if self._token():
            self.e2e.forget()
            self._req("/api/presence/off", {})
            self._req("/api/launcher/logout", {})
        self._forget()
        return {"ok": True}

    # ------------------------------------------------ друзья
    def friends(self):
        token = self._token()
        result = self._req("/api/friends")
        if result.get("ok"):
            self.desk.authenticate((result.get("me") or {}).get("accountId"), token)
        return result

    def player_profile(self, nick=None, changes=None):
        path = "/api/friends/profile"
        if nick is not None:
            if changes is not None or not isinstance(nick, str) or not re.fullmatch(r"[a-zA-Z0-9_]{3,16}", nick):
                return {"ok": False, "error": "bad"}
            path += "?" + urllib.parse.urlencode({"nick": nick})
        return self._req(path, changes)

    def username_available(self, username):
        if not isinstance(username, str) or len(username) > 33:
            return {"ok": False, "error": "username_bad"}
        return self._req("/api/friends/profile/username?" + urllib.parse.urlencode({"username": username}))

    def search(self, query):
        if not isinstance(query, str) or len(query.strip()) > 33:
            return {"ok": False, "error": "f_nick"}
        return self._req("/api/friends/search", {"nick": query.strip()})

    def add(self, nick, expected=None):
        if not isinstance(nick, str) or len(nick.strip()) > 33:
            return {"ok": False, "error": "f_nick"}
        nick = nick.strip()
        if nick and nick.casefold() == (self._s.get("mogg_nick") or "").casefold():
            return {"ok": False, "error": "f_self"}
        data = {"nick": nick}
        if expected is not None:
            data["expected"] = expected
        return self._req("/api/friends/add", data)

    def answer(self, nick, accept):
        return self._req("/api/friends/answer", {"nick": str(nick or "")[:16], "accept": bool(accept)})

    def remove(self, nick):
        return self._req("/api/friends/remove", {"nick": str(nick or "")[:16]})

    # ------------------------------------------------ сквозное шифрование
    def _me(self):
        if not self._s.get("mogg_nick") and self._token():
            r = self._req("/api/friends")
            if r.get("ok") and (r.get("me") or {}).get("nick"):
                self._s["mogg_nick"] = r["me"]["nick"]
        return self._s.get("mogg_nick") or ""

    def _e2e_ready(self):
        token = self._token()
        if not token or not self.e2e.on:
            return False
        return self.e2e.register(hashlib.sha256(token.encode()).hexdigest()[:16])

    def _target(self, target):
        """(чат для шифрования, кому шифровать) по {"nick"} или {"gid"}."""
        t = target if isinstance(target, dict) else {}
        me = self._me()
        if t.get("gid"):
            gid = int(t["gid"])
            if gid not in self._gmembers:
                self.groups()
            return f"g:{gid}", self._gmembers.get(gid) or []
        nick = str(t.get("nick") or "")[:30]
        return (E2.dm_scope(me, nick), [me, nick]) if nick and me else (None, [])

    def _seal(self, target, payload):
        if isinstance(target, dict) and target.get("gid"):
            # Never wrap a new message for a member who has left since the last UI poll.
            gid = int(target["gid"])
            group = next((g for g in self.groups().get("groups", []) if g.get("id") == gid), None)
            if not group:
                return None
            nicks = [member["nick"] for member in group.get("members", [])]
            scope = f"g:{gid}"
        else:
            scope, nicks = self._target(target)
        if not scope or not nicks or not self._e2e_ready():
            return None
        return self.e2e.seal(scope, payload, nicks)

    def e2e_info(self, target):
        """Для шапки чата: защищена ли переписка сквозным шифрованием, у кого старый лаунчер, код безопасности."""
        scope, nicks = self._target(target)
        if not scope or not self._e2e_ready():
            return {"on": False, "old": [], "reason": "off"}
        me = self._me().lower()
        ks = self.e2e.keys(nicks)
        old = [n for n in nicks if n.lower() != me and not ks.get(n.lower())]
        out = {"on": bool(ks.get(me)) and not old, "old": old}
        if isinstance(target, dict) and target.get("nick"):
            out["code"] = self.e2e.code(target["nick"])
            out["notice"] = self.e2e.notice(target["nick"])
        else:
            out["notice"] = next((self.e2e.notice(n) for n in nicks if n.lower() != me and self.e2e.notice(n)), None)
        return out

    def e2e_seen(self, nick):
        self.e2e.notice_seen(nick)
        return True

    FAIL = "Это сообщение зашифровано для другого компьютера — здесь его прочитать нельзя"

    def _open_one(self, m, scope, author, store=True):
        """Расшифровать сообщение (и цитату в нём) прямо в ответе сервера."""
        if not isinstance(m, dict):
            return
        if E2.PFX in str(m.get("text") or "")[:5]:
            p = self.e2e.open(scope, m["text"], author) if self._e2e_ready() else None
            if p is None:
                m["text"], m["e2e"] = self.FAIL, "fail"
                m.pop("voice", None)
                m.pop("img", None)
            else:
                m["text"], m["e2e"] = str(p.get("t") or ""), True
                if "card" in p:
                    from . import chat_cards
                    m["card"] = chat_cards.unpack(p)
                if m.get("mine") and isinstance(p.get("nonce"), str):
                    m["nonce"] = p["nonce"][:32]
                if p.get("quote") and m.get("reply"):
                    m["_quote"] = p["quote"]
                # A forwarded attachment is a byte-for-byte copy with a new, chat-scoped
                # server ID. Its AES key is still inside the authenticated envelope.
                if m.get("fwd"):
                    for kind, field in (("voice", "vk"), ("img", "ik")):
                        attachment = m.get(kind)
                        key = attachment.get("key") if isinstance(attachment, dict) else None
                        secret = p.get(field)
                        if (isinstance(key, str) and VOICE_KEY.fullmatch(key)
                                and isinstance(secret, str) and re.fullmatch(r"[A-Za-z0-9_-]{43}", secret)):
                            self.e2e.media.setdefault(key, secret)
                            while len(self.e2e.media) > 2000:
                                self.e2e.media.popitem(last=False)
                if isinstance(p.get("bundle"), dict):
                    self.files.receive(m, p["bundle"])
                poll = m.get("poll")
                options = p.get("poll")
                if (isinstance(poll, dict) and isinstance(options, list)
                        and len(options) == len(poll.get("counts", []))
                        and all(isinstance(option, str) and 0 < len(option) <= 80 for option in options)):
                    poll["options"] = options
                if store and m.get("id"):
                    self._plain[(scope, m["id"])] = p
                    if len(self._plain) > 3000:
                        self._plain.pop(next(iter(self._plain)))

    def _open_list(self, r, scope, author_of):
        if not isinstance(r, dict):
            return r
        items = list(r.get("messages") or []) + list(r.get("changed") or [])
        if isinstance(r.get("message"), dict):
            items.append(r["message"])
        for m in items:
            self._open_one(m, scope, author_of(m))
            if isinstance(m.get("reply"), dict):
                self._open_one(m["reply"], scope, author_of(m["reply"]), store=False)
                chat_desk.apply_quote(m)
        if isinstance(r.get("pinned"), dict):
            self._open_one(r["pinned"], scope, author_of(r["pinned"]), store=False)
        return r

    # ------------------------------------------------ чат с другом
    def chat_get(self, nick, after=0, since=0):
        q = urllib.parse.urlencode({"nick": str(nick or "")[:30], "after": int(after or 0), "since": int(since or 0)})
        r = self._req("/api/friends/chat?" + q, timeout=8)
        if r.get("ok"):
            me = self._me()
            self._open_list(r, E2.dm_scope(me, nick), lambda m: me if m.get("mine") else nick)
        return r

    def _payload(self, text, voice, img):
        p = {"t": str(text or "")[:500]}
        if voice and voice in self.e2e.media:
            p["vk"], p["vkid"] = self.e2e.media[voice], voice
        if img and img in self.e2e.media:
            p["ik"], p["ikid"] = self.e2e.media[img], img
        return p

    def _send(self, path, d, target, text, voice, img):
        if (voice and voice not in self.e2e.media) or (img and img not in self.e2e.media):
            return {"ok": False, "error": "e2e_old"}
        env = self._seal(target, self._payload(text, voice, img))
        if not env:
            return {"ok": False, "error": "e2e_old"}
        d["text"] = env
        return self._req(path, d)

    def chat_send(self, nick, text, reply_to=None, voice=None, img=None, ttl=0):
        nick = str(nick or "")[:30]
        d = {"nick": nick, "text": str(text or "")[:600]}
        if reply_to:
            d["reply_to"] = int(reply_to)
        if voice:
            d["voice"] = str(voice)[:40]
        if img:
            d["img"] = str(img)[:40]
        if ttl:
            d["ttl"] = ttl
        r = self._send("/api/friends/chat", d, {"nick": nick}, text, voice, img)
        if r.get("ok"):
            me = self._me()
            self._open_list(r, E2.dm_scope(me, nick), lambda m: me if m.get("mine") else nick)
        return r

    def chat_edit(self, nick, mid, text):
        nick = str(nick or "")[:30]
        d = {"nick": nick, "id": int(mid), "text": str(text or "")[:600]}
        sealed = self._seal({"nick": nick}, self._payload(text, None, None))
        if not sealed:
            return {"ok": False, "error": "e2e_old"}
        d["text"] = sealed
        r = self._req("/api/friends/chat/edit", d)
        if r.get("ok"):
            me = self._me()
            self._open_list(r, E2.dm_scope(me, nick), lambda m: me if m.get("mine") else nick)
        return r

    def chat_react(self, nick, mid, emoji):
        nick = str(nick or "")[:30]
        r = self._req("/api/friends/chat/react", {"nick": nick, "id": int(mid), "emoji": str(emoji or "")})
        if r.get("ok"):
            me = self._me()
            self._open_list(r, E2.dm_scope(me, nick), lambda m: me if m.get("mine") else nick)
        return r

    def forward(self, src, dst, ids):
        """Пересылка: зашифрованные сообщения перешифровываем для нового чата сами (сервер их прочитать не может)."""
        ids = [int(i) for i in (ids or [])][:30]
        clean = lambda t: {"id": int(t["id"])} if t.get("id") else {"nick": str(t.get("nick") or "")[:30]}  # noqa: E731
        src, dst = clean(src or {}), clean(dst or {})
        sscope, _ = self._target({"gid": src["id"]} if src.get("id") else src)
        dtarget = {"gid": dst["id"]} if dst.get("id") else dst
        texts, keep = {}, []
        for i in ids:
            p = self._plain.get((sscope, i))
            if p is None or "bundle" in p:
                return {"ok": False, "error": "e2e_old"}
            env = self._seal(dtarget, p)
            if env:  # в чат без сквозного шифрования защищённое сообщение не пересылаем — оно бы легло открытым
                texts[str(i)] = env
                keep.append(i)
        if not keep or len(keep) != len(ids):
            return {"ok": False, "error": "e2e_old"}
        return self._req("/api/forward", {"from": src, "to": dst, "ids": keep, "texts": texts})

    def media_get(self, prefix, key, kind):
        """Картинка из чата как data:-ссылка (в памяти — последние 60)."""
        key = str(key or "")
        if not VOICE_KEY.match(key):
            return None
        if key in self._voices:
            return self._voices[key]
        token = self._token()
        if not token:
            return None
        try:
            status, data = self._http.request("GET", prefix + key, None, {"User-Agent": UA, "Authorization": "Bearer " + token}, 30)
        except (OSError, http.client.HTTPException):
            return None
        if status == 200 and data[:4] == E2.BLOB:  # скриншот зашифрован на компьютере отправителя
            data = self.e2e.blob_open(data, self.e2e.media.get(key)) or b""
        if status != 200 or len(data) > 2_000_000 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
            return None
        url = f"data:{kind};base64," + base64.b64encode(data).decode()
        if len(self._voices) > 60:
            self._voices.pop(next(iter(self._voices)))
        self._voices[key] = url
        return url

    # ------------------------------------------------ голосовые сообщения
    def _blob_up(self, data, target):
        """Файл для чата: если у всех собеседников новый лаунчер — шифруем на этом компьютере.
        → (base64 для сервера, ключ расшифровки или None)."""
        data = str(data or "")
        if data.startswith("data:"):
            data = data.split(",", 1)[-1]
        if target and self._seal(target, {"t": ""}):  # проверка: все получатели умеют сквозное шифрование
            try:
                blob, k = self.e2e.blob_seal(base64.b64decode(data))
            except ValueError:
                return None, None
            return base64.b64encode(blob).decode(), k
        return None, None

    def voice_upload(self, data, dur, target=None):
        if len(str(data or "")) > 590_000:
            return {"ok": False, "error": "voice_big"}
        try:
            dur = int(dur)
        except (TypeError, ValueError):
            return {"ok": False, "error": "voice_bad"}
        body, k = self._blob_up(data, target)
        if body is None:
            return {"ok": False, "error": "e2e_old"}
        r = self._req("/api/voice", {"data": body, "dur": dur}, timeout=40)
        if r.get("ok") and k:
            self.e2e.media[r["key"]] = k
        return r

    def img_upload(self, data, target=None, w=0, h=0):
        if len(str(data or "")) > 940_000:
            return {"ok": False, "error": "img_big"}
        body, k = self._blob_up(data, target)
        if body is None:
            return {"ok": False, "error": "e2e_old"}
        d = {"data": body}
        if k:
            d.update(w=int(w or 0), h=int(h or 0))
        r = self._req("/api/chatimg", d, timeout=40)
        if r.get("ok") and k:
            self.e2e.media[r["key"]] = k
        return r

    def voice_get(self, key):
        """Запись как data:-ссылка; держим в памяти, чтобы второй раз не качать."""
        key = str(key or "")
        if not VOICE_KEY.match(key):
            return None
        if key in self._voices:
            return self._voices[key]
        token = self._token()
        if not token:
            return None
        try:
            status, data = self._http.request("GET", "/api/voice/" + key, None,
                                              {"User-Agent": UA, "Authorization": "Bearer " + token}, 30)
        except (OSError, http.client.HTTPException):
            return None
        if status != 200 or len(data) > 500_000:
            return None
        if data[:4] == E2.BLOB:  # голосовое зашифровано на компьютере отправителя
            data = self.e2e.blob_open(data, self.e2e.media.get(key)) or b""
        kind = "audio/webm" if data[:4] == b"\x1a\x45\xdf\xa3" else "audio/ogg" if data[:4] == b"OggS" else None
        if not kind:
            return None
        url = f"data:{kind};base64," + base64.b64encode(data).decode()
        if len(self._voices) > 60:
            self._voices.pop(next(iter(self._voices)))
        self._voices[key] = url
        return url

    # ------------------------------------------------ сборки по коду
    def pack_share(self, pack):
        return self._req("/api/packs", pack, timeout=30)

    # свои моды для кода сборки (не с Modrinth): какие уже на сайте и загрузка файла
    def has(self, hashes):
        r = self._req("/api/packs/has", {"hashes": list(hashes)[:400]})
        return set(r.get("have") or []) if r.get("ok") else set()

    def put(self, path, sha1, size):
        token = self._token()
        if not token:
            return False
        try:
            with open(path, "rb") as f:
                data = f.read()
            status, _ = self._http.request("PUT", "/api/packs/file/" + sha1, data,
                                           {"User-Agent": UA, "Authorization": "Bearer " + token,
                                            "Content-Type": "application/java-archive", "Content-Length": str(len(data))}, 300)
        except (OSError, http.client.HTTPException):
            return False
        return status == 200

    def pack_get(self, code):
        return self._req("/api/packs/" + urllib.parse.quote(str(code)), auth=False, timeout=15)

    # ------------------------------------------------ авторы контента: раздел «Медиа» и эфир
    def media(self):
        return self._req("/api/media", auth=False, timeout=12)

    def media_me(self):
        return self._req("/api/media/me") if self._token() else {"ok": False, "error": "auth"}

    def media_live(self, on, url="", title=""):
        return self._req("/api/media/live", {"on": bool(on), "url": str(url or "")[:300], "title": str(title or "")[:100]})

    # ------------------------------------------------ групповые чаты
    def _groups_open(self, r):
        """Участники групп (кому шифровать) и расшифровка последнего сообщения для списка."""
        if not isinstance(r, dict) or not r.get("ok") or not isinstance(r.get("groups"), list):
            return r
        for g in r["groups"]:
            try:
                self._gmembers[int(g["id"])] = [m["nick"] for m in g.get("members") or []]
            except (KeyError, TypeError, ValueError):
                continue
            last = g.get("last")
            if isinstance(last, dict) and E2.PFX in str(last.get("text") or "")[:5]:
                p = self.e2e.open(f"g:{g['id']}", last["text"], last.get("nick")) if self._e2e_ready() else None
                last["text"] = (str(p.get("t") or "")[:80]) if p else "Зашифрованное сообщение"
        return r

    def groups(self):
        return self._groups_open(self._req("/api/groups"))

    def group_call(self, action, **d):
        if action not in ("create", "add", "kick", "leave", "rename", "mute", "chat/delete"):
            return {"ok": False, "error": "bad"}
        if "nicks" in d:
            d["nicks"] = [str(n)[:30] for n in (d["nicks"] or [])][:12]
        if "ids" in d:
            d["ids"] = [int(i) for i in (d["ids"] or [])][:200]
        for k in ("name", "nick"):
            if k in d:
                d[k] = str(d[k] or "")[:40]
        if "id" in d:
            d["id"] = int(d["id"] or 0)
        if "on" in d:
            d["on"] = bool(d["on"])
        return self._groups_open(self._req("/api/groups/" + action, d))

    def group_chat_get(self, gid, after=0, since=0):
        q = urllib.parse.urlencode({"id": int(gid or 0), "after": int(after or 0), "since": int(since or 0)})
        r = self._req("/api/groups/chat?" + q, timeout=8)
        if r.get("ok"):
            me = self._me()
            self._open_list(r, f"g:{int(gid or 0)}", lambda m: me if m.get("mine") else m.get("nick"))
        return r

    def group_chat_pin(self, gid, mid):
        return self._req("/api/groups/chat/pin", {"id": gid, "mid": mid})

    def group_poll_create(self, gid, question, options):
        if not isinstance(question, str) or not isinstance(options, list) or not 2 <= len(options) <= 6:
            return {"ok": False, "error": "poll_invalid"}
        question = question.strip()
        if not question or len(question) > 160 or not all(isinstance(option, str) for option in options):
            return {"ok": False, "error": "poll_invalid"}
        options = [option.strip() for option in options]
        if any(not option or len(option) > 80 for option in options) or len({o.casefold() for o in options}) != len(options):
            return {"ok": False, "error": "poll_invalid"}
        gid = int(gid)
        result = self.groups()
        if not result.get("ok"):
            return result
        group = next((group for group in result["groups"] if group["id"] == gid), None)
        if not group:
            return {"ok": False, "error": "g_none"}
        members = [member["nick"] for member in group["members"]]
        envelope = self.e2e.seal(f"g:{gid}", {"t": question, "poll": options}, members) if self._e2e_ready() else None
        if not envelope:
            return {"ok": False, "error": "poll_keys"}
        return self._req("/api/groups/poll", {"id": gid, "text": envelope, "count": len(options),
                                             "members": members})

    def group_poll_vote(self, gid, mid, choice):
        return self._req("/api/groups/poll/vote", {"id": gid, "mid": mid, "choice": choice})

    def group_chat_send(self, gid, text, reply_to=None, voice=None, img=None, mentions=None, ttl=0):
        gid = int(gid or 0)
        d = {"id": gid, "text": str(text or "")[:600]}
        if mentions:
            d["mentions"] = [str(n)[:16] for n in mentions][:10]
        if reply_to:
            d["reply_to"] = int(reply_to)
        if voice:
            d["voice"] = str(voice)[:40]
        if img:
            d["img"] = str(img)[:40]
        if ttl:
            d["ttl"] = ttl
        r = self._send("/api/groups/chat", d, {"gid": gid}, text, voice, img)
        if r.get("ok"):
            me = self._me()
            self._open_list(r, f"g:{gid}", lambda m: me if m.get("mine") else m.get("nick"))
        return r

    def group_chat_edit(self, gid, mid, text, mentions=None):
        gid = int(gid or 0)
        d = {"id": gid, "mid": int(mid), "text": str(text or "")[:600],
             "mentions": [str(n)[:16] for n in (mentions or [])][:10]}
        sealed = self._seal({"gid": gid}, self._payload(text, None, None))
        if not sealed:
            return {"ok": False, "error": "e2e_old"}
        d["text"] = sealed
        r = self._req("/api/groups/chat/edit", d)
        if r.get("ok"):
            me = self._me()
            self._open_list(r, f"g:{gid}", lambda m: me if m.get("mine") else m.get("nick"))
        return r

    def group_chat_react(self, gid, mid, emoji):
        gid = int(gid or 0)
        r = self._req("/api/groups/chat/react", {"id": gid, "mid": int(mid), "emoji": str(emoji or "")})
        if r.get("ok"):
            me = self._me()
            self._open_list(r, f"g:{gid}", lambda m: me if m.get("mine") else m.get("nick"))
        return r

    def chat_delete(self, nick, ids):
        return self._req("/api/friends/chat/delete", {"nick": str(nick or "")[:30], "ids": [int(i) for i in (ids or [])][:200]})

    def chat_clear(self, nick, both=False):
        return self._req("/api/friends/chat/clear", {"nick": str(nick or "")[:30], "both": bool(both)})

    def block(self, nick, on):
        return self._req("/api/friends/block", {"nick": str(nick or "")[:30], "on": bool(on)})

    def mute(self, nick, on):
        return self._req("/api/friends/mute", {"nick": str(nick or "")[:30], "on": bool(on)})

    def chat_pin(self, nick, mid):
        return self._req("/api/friends/chat/pin", {"nick": str(nick or "")[:30], "id": int(mid) if mid else None})

    # ------------------------------------------------ аватарка (картинку уже уменьшил интерфейс, сервер перекодирует)
    def avatar_set(self, image):
        image = str(image or "")
        if len(image) > 590_000:
            return {"ok": False, "error": "ava_big"}
        r = self._req("/api/avatar", {"image": image}, timeout=25)
        if r.get("ok") and image.startswith("data:image/webp;base64,"):
            # свою картинку уже знаем — кладём в папку сразу, чтобы она появилась без скачивания
            try:
                self._ava_save(AVA_URL.match(r["avatar"] or "").group(1), base64.b64decode(image.split(",", 1)[1]))
            except (AttributeError, ValueError, OSError):
                pass
        return r

    def avatar_set_anim(self, image, crop=None):
        image = str(image or "")
        if len(image) > 8_400_000:  # ~6 МБ файла
            return {"ok": False, "error": "ava_big"}
        c = crop if isinstance(crop, dict) else {}
        try:
            c = {k: int(c[k]) for k in ("x", "y", "side")}
        except (KeyError, TypeError, ValueError):
            c = None
        return self._req("/api/avatar/anim", {"image": image, "crop": c}, timeout=90)

    def avatar_del(self):
        return self._req("/api/avatar/delete", {})

    def _ava_save(self, key, data):
        os.makedirs(self._ava_dir, exist_ok=True)
        path = os.path.join(self._ava_dir, key + ".webp")
        tmp = path + ".part"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
        files = [os.path.join(self._ava_dir, n) for n in os.listdir(self._ava_dir) if n.endswith(".webp")]
        if len(files) > 400:  # старые картинки (давно сменённые аватарки) убираем
            for p in sorted(files, key=os.path.getmtime)[:len(files) - 300]:
                try:
                    os.remove(p)
                except OSError:
                    pass

    def avatar_get(self, url):
        """Картинка аватарки как data:-ссылка — с диска, а если её ещё нет, скачиваем один раз."""
        m = AVA_URL.match(str(url or ""))
        if not m:
            return None
        path = os.path.join(self._ava_dir, m.group(1) + ".webp")
        try:
            with open(path, "rb") as f:
                data = f.read()
        except OSError:
            try:
                status, data = self._http.request("GET", m.group(0), None, {"User-Agent": UA}, 15)
            except (OSError, http.client.HTTPException):
                return None
            if status != 200 or len(data) > 400_000 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
                return None
            try:
                self._ava_save(m.group(1), data)
            except OSError:
                pass
        return "data:image/webp;base64," + base64.b64encode(data).decode()

    # ------------------------------------------------ статус
    def where(self):
        games = sorted(self._games(), key=lambda g: g["start"])
        if not games:
            return {"state": "launcher"}
        g = games[-1]
        state, server = g.get("where") or (("server", g["server"]) if g.get("server") else ("menu", ""))
        if state == "server" and server in self.coop_doors():  # в мире друга через совместную игру — не «сервер 127.0.0.1»
            state, server = "single", ""
        return {"state": state, "server": server, "mc": g["mc"], "loader": g["loader"]}

    def changed(self):
        """Игра сообщила, что место изменилось, — отправим статус сразу, не дожидаясь 3 секунд."""
        self._wake.set()

    def _loop(self):
        last = None
        while True:
            delay = INTERVAL if last is None else max(0, last + INTERVAL - time.monotonic())
            self._wake.wait(delay)
            self._wake.clear()
            if not self._token():
                last = None
                continue
            if last is not None:
                pause = last + 1 - time.monotonic()
                if pause > 0:
                    time.sleep(pause)
            w = self.where()
            force, self._force = self._force, False
            if not force and w == self._last_sent and last is not None and time.monotonic() - last < INTERVAL:
                continue  # ничего не поменялось и рано
            owner_token = self._token()
            last = time.monotonic()
            r = self._req("/api/presence", {**w, **account_sessions.device_info(), "pulse": INTERVAL},
                          timeout=3, expected_token=owner_token)
            if owner_token and owner_token == self._token() and r.get("ok"):
                self.desk.authenticate(r.get("accountId"), owner_token)
                self._last_sent = w
                if r.get("nick") and r["nick"] != self._s.get("mogg_nick"):
                    self._s["mogg_nick"] = r["nick"]
                self._e2e_ready()  # открытый ключ этого компьютера — на сайт (друзья смогут писать и звонить)
                self.files.resume_pending()
                if isinstance(r.get("play"), int):  # наиграно по данным сайта — для окна «Как вам наш лаунчер?»
                    self._s["server_play_sec"] = r["play"]
                if "season" in r:  # сайт говорит, идёт ли сезонное событие (снег, зимний фон меню)
                    season.set_from_server(r["season"])
                inc = r.get("incoming") or []
                new = [n for n in inc if self._incoming is not None and n not in self._incoming]
                self._incoming = inc
                replies = getattr(self, "quick_replies", None)
                native = replies.update(r, owner_token) if replies else []
                self._emit("friends_ping", {"incoming": inc, "new": new, "online": r.get("online", 0),
                                            "nativeReplies": native,
                                            "unread": r.get("unread") or {}, "groups": r.get("groups") or {}})

    def start(self):
        """Отправить статус прямо сейчас (запуск лаунчера, открыли «Друзья»)."""
        self._force = True
        self._wake.set()

    def stop(self):
        if getattr(self, "quick_replies", None):
            self.quick_replies.reset()
        if self._token():
            self._req("/api/presence/off", {}, timeout=3)
