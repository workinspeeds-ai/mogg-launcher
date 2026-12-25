"""Скины без лицензии: локальный Yggdrasil-сервер (на 127.0.0.1) + authlib-injector.
Игра спрашивает скин не у Mojang, а у лаунчера — и показывает твой скин."""
import base64
import hashlib
import json
import os
import random
import struct
import threading
import time
import urllib.parse
import uuid as uuidlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import re

from .core import LauncherError, get_json, http_get, offline_uuid

NICK_OK = re.compile(r"^[A-Za-z0-9_]{1,30}$")

AUTHLIB_META = ("https://authlib-injector.yushi.moe/artifact/latest.json",
                "https://bmclapi2.bangbang93.com/mirrors/authlib-injector/artifact/latest.json")


# ================================================================ PNG

def png_size(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", data[16:24])


def validate_skin(data):
    size = png_size(data)
    if not size:
        raise LauncherError("Это не PNG-картинка")
    if size not in ((64, 64), (64, 32)):
        raise LauncherError(f"Скин должен быть 64×64 (или старый 64×32), а у картинки {size[0]}×{size[1]}")


# ================================================================ RSA (подпись текстур, как у Mojang)

def _probably_prime(n, rounds=24):
    if n < 4:
        return n in (2, 3)
    for p in (3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % p == 0:
            return n == p
    d, r = n - 1, 0
    while d % 2 == 0:
        d //= 2
        r += 1
    for _ in range(rounds):
        x = pow(random.randrange(2, n - 2), d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits, e):
    while True:
        c = random.getrandbits(bits) | (1 << (bits - 1)) | (1 << (bits - 2)) | 1
        if c % e != 1 and _probably_prime(c):
            return c


def gen_key(bits=2048):
    e = 65537
    while True:
        p, q = _prime(bits // 2, e), _prime(bits // 2, e)
        if p != q:
            break
    n, phi = p * q, (p - 1) * (q - 1)
    return {"n": n, "e": e, "d": pow(e, -1, phi)}


def _der_len(n):
    if n < 128:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def _der(tag, body):
    return bytes([tag]) + _der_len(len(body)) + body


def _der_int(v):
    b = v.to_bytes((v.bit_length() + 8) // 8, "big")  # +лишний байт, чтобы число не стало отрицательным
    return _der(0x02, b)


def public_pem(key):
    rsa = _der(0x30, _der_int(key["n"]) + _der_int(key["e"]))
    alg = _der(0x30, _der(0x06, bytes.fromhex("2a864886f70d010101")) + b"\x05\x00")
    spki = _der(0x30, alg + _der(0x03, b"\x00" + rsa))
    b64 = base64.b64encode(spki).decode()
    return "-----BEGIN PUBLIC KEY-----\n" + "\n".join(b64[i:i + 64] for i in range(0, len(b64), 64)) + "\n-----END PUBLIC KEY-----\n"


def sign(key, data):
    """SHA1withRSA (PKCS#1 v1.5) — так подписаны текстуры у Mojang."""
    k = (key["n"].bit_length() + 7) // 8
    t = bytes.fromhex("3021300906052b0e03021a05000414") + hashlib.sha1(data).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    s = pow(int.from_bytes(em, "big"), key["d"], key["n"])
    return base64.b64encode(s.to_bytes(k, "big")).decode()


def load_key(path):
    try:
        with open(path, encoding="utf-8") as f:
            k = json.load(f)
        return {x: int(k[x], 16) for x in ("n", "e", "d")}
    except (OSError, ValueError, KeyError):
        key = gen_key()
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump({x: format(key[x], "x") for x in key}, f)
        return key


# ================================================================ хранилище скина

class SkinStore:
    def __init__(self, settings_dir):
        self.dir = os.path.join(settings_dir, "skins")
        os.makedirs(self.dir, exist_ok=True)

    def path(self, name):
        return os.path.join(self.dir, os.path.basename(name or ""))

    def save(self, data):
        validate_skin(data)
        h = hashlib.sha256(data).hexdigest()
        p = os.path.join(self.dir, h + ".png")
        if not os.path.isfile(p):
            with open(p, "wb") as f:
                f.write(data)
        return h + ".png"

    def data_url(self, name):
        p = self.path(name)
        if not name or not os.path.isfile(p):
            return None
        with open(p, "rb") as f:
            return "data:image/png;base64," + base64.b64encode(f.read()).decode()


def mojang_skin(nick):
    """Скин лицензионного игрока по нику (с серверов Mojang)."""
    q = urllib.parse.quote(nick.strip())
    try:
        prof = get_json(f"https://api.mojang.com/users/profiles/minecraft/{q}")
    except LauncherError:
        raise LauncherError(f"Игрок «{nick}» не найден среди лицензионных аккаунтов")
    if not prof or "id" not in prof:
        raise LauncherError(f"Игрок «{nick}» не найден среди лицензионных аккаунтов")
    sess = get_json(f"https://sessionserver.mojang.com/session/minecraft/profile/{prof['id']}")
    tex = next((p for p in sess.get("properties", []) if p.get("name") == "textures"), None)
    if not tex:
        raise LauncherError("У этого игрока нет скина")
    info = json.loads(base64.b64decode(tex["value"]))
    skin = (info.get("textures") or {}).get("SKIN")
    if not skin:
        raise LauncherError("У этого игрока стандартный скин")
    model = "slim" if (skin.get("metadata") or {}).get("model") == "slim" else "classic"
    return http_get(skin["url"]), model, prof.get("name", nick)


# ================================================================ authlib-injector

def cached_authlib(cache_dir):
    """Уже скачанный authlib-injector (самый новый) или None — без обращения к сети."""
    try:
        have = sorted(f for f in os.listdir(cache_dir) if f.startswith("authlib-injector-") and f.endswith(".jar"))
    except OSError:
        return None
    return os.path.join(cache_dir, have[-1]) if have else None


def authlib_jar(cache_dir):
    os.makedirs(cache_dir, exist_ok=True)
    have = sorted(f for f in os.listdir(cache_dir) if f.startswith("authlib-injector-") and f.endswith(".jar"))
    for url in AUTHLIB_META:
        try:
            meta = get_json(url)
            name = f"authlib-injector-{meta['version']}.jar"
            path = os.path.join(cache_dir, name)
            if not os.path.isfile(path):
                data = http_get(meta["download_url"])
                if hashlib.sha256(data).hexdigest() != meta["checksums"]["sha256"]:
                    raise LauncherError("authlib-injector скачался повреждённым")
                with open(path + ".part", "wb") as f:
                    f.write(data)
                os.replace(path + ".part", path)
            return path
        except (LauncherError, KeyError, OSError):
            continue
    if have:  # нет интернета — берём уже скачанный
        return os.path.join(cache_dir, have[-1])
    raise LauncherError("Не удалось скачать authlib-injector (нужен для скинов)")


# ================================================================ локальный сервер скинов

class SkinServer:
    def __init__(self, key, store):
        self.key, self.store = key, store
        self.players = {}  # uuid -> {"name", "uuid", "skin", "model"} — у каждого открытого Minecraft свой ник
        self.httpd = None

    @property
    def root(self):
        return f"http://127.0.0.1:{self.httpd.server_address[1]}/"

    def meta(self):
        return {"meta": {"serverName": "Mogg Launcher", "implementationName": "MoggLauncher", "implementationVersion": "1",
                         "feature.non_email_login": True, "feature.no_mojang_namespace": False},
                "skinDomains": ["127.0.0.1", "localhost"], "signaturePublickey": public_pem(self.key)}

    @staticmethod
    def guest(name):
        """Игрок с другого компьютера (зашёл в мой мир): обычный «пиратский» UUID по нику, без скина."""
        return {"name": name, "uuid": offline_uuid(name), "skin": None}

    def find(self, uuid=None, name=None):
        if uuid:
            return self.players.get(uuid.replace("-", ""))
        return next((p for p in self.players.values() if p["name"].lower() == (name or "").lower()), None)

    def profile(self, p, signed=True):
        textures = {}
        if p.get("skin") and os.path.isfile(self.store.path(p["skin"])):
            sk = {"url": f"{self.root}textures/{p['skin'][:-4]}"}
            if p.get("model") == "slim":
                sk["metadata"] = {"model": "slim"}
            textures["SKIN"] = sk
        value = base64.b64encode(json.dumps({"timestamp": int(time.time() * 1000), "profileId": p["uuid"],
                                             "profileName": p["name"], "textures": textures}).encode()).decode()
        prop = {"name": "textures", "value": value}
        if signed:
            prop["signature"] = sign(self.key, value.encode())
        return {"id": p["uuid"], "name": p["name"], "properties": [prop]}

    def start(self):
        if self.httpd:
            return self.root
        srv = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, code, body=None, ctype="application/json"):
                data = b"" if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
                self.send_response(code)
                if data:
                    self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                u = urllib.parse.urlparse(self.path)
                path, q = u.path.rstrip("/"), urllib.parse.parse_qs(u.query)
                if path == "":
                    return self._send(200, srv.meta())
                if path.startswith("/textures/"):
                    f = srv.store.path(path.rsplit("/", 1)[1] + ".png")
                    if os.path.isfile(f):
                        with open(f, "rb") as fh:
                            return self._send(200, fh.read(), "image/png")
                    return self._send(404)
                if path.startswith("/sessionserver/session/minecraft/profile/"):
                    p = srv.find(uuid=path.rsplit("/", 1)[1])
                    return self._send(200, srv.profile(p, q.get("unsigned", ["false"])[0] != "true")) if p else self._send(204)
                if path == "/sessionserver/session/minecraft/hasJoined":
                    # мир «по сети» на этом компьютере проверяет зашедшего: пускаем любой ник (как сервер без лицензии) —
                    # кто может зайти, решают друзья в лаунчере и пропуск ретранслятора совместной игры
                    name = q.get("username", [""])[0]
                    p = srv.find(name=name) or (srv.guest(name) if NICK_OK.match(name) else None)
                    return self._send(200, srv.profile(p)) if p else self._send(204)
                if path.startswith("/api/users/profiles/minecraft/"):
                    p = srv.find(name=urllib.parse.unquote(path.rsplit("/", 1)[1]))
                    return self._send(200, {"id": p["uuid"], "name": p["name"]}) if p else self._send(204)
                if path == "/minecraftservices/player/attributes":
                    return self._send(200, {"privileges": {k: {"enabled": True} for k in
                                                           ("onlineChat", "multiplayerServer", "multiplayerRealms", "telemetry")},
                                            "profanityFilterPreferences": {"profanityFilterOn": False}})
                if path == "/minecraftservices/privacy/blocklist":
                    return self._send(200, {"blockedProfiles": []})
                return self._send(404)

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(n) if n else b""
                path = urllib.parse.urlparse(self.path).path.rstrip("/")
                if path == "/sessionserver/session/minecraft/join":
                    return self._send(204)
                if path in ("/api/profiles/minecraft", "/api/minecraft/profile/lookup/bulk/byname"):
                    try:
                        names = [x.lower() for x in json.loads(body or b"[]")]
                    except ValueError:
                        names = []
                    return self._send(200, [{"id": p["uuid"], "name": p["name"]} for p in srv.players.values()
                                            if p["name"].lower() in names])
                return self._send(404)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        return self.root

    def jvm_args(self, jar):
        meta = base64.b64encode(json.dumps(self.meta()).encode()).decode()
        return [f"-javaagent:{jar}={self.root}", f"-Dauthlibinjector.yggdrasil.prefetched={meta}",
                "-Dauthlibinjector.noShowServerName"]


def new_access_token():
    return uuidlib.uuid4().hex
