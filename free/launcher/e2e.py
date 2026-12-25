"""Сквозное шифрование переписки и звонков: прочитать сообщение может только компьютер собеседника.

У каждого компьютера свой ключ X25519. Закрытая половина не покидает компьютер (хранится зашифрованной
средствами Windows — DPAPI), открытая лежит на сайте, чтобы друзья могли шифровать для тебя.

Сообщение («e2e1:…»):
  • случайный ключ сообщения K → текст (и ключи к голосовому/скриншоту) шифруются AES-256-GCM;
    в «связанные данные» входит чат (личный / группа / звонок) — сервер не может перенести сообщение в другой чат;
  • K отдельно запирается для каждого компьютера получателей (и моих собственных — чтобы видеть свои сообщения):
    ключ замка = HKDF(X25519(разовый ключ, получатель) ‖ X25519(ключ отправителя, получатель)).
    Вторая часть доказывает, что писал именно владелец компьютера-отправителя: подделать сообщение «от друга»
    сервер не может.
  • Подменить сам ключ друга на сайте сервер тоже не сможет незаметно: лаунчер запоминает ключи друзей
    и предупреждает, если ключ появился новый, а «код безопасности» (цифры) у обоих собеседников должен совпадать.

Голосовые и скриншоты шифруются на компьютере своим случайным ключом (MGE1…), ключ к файлу едет внутри сообщения."""
import base64
import hashlib
import json
import os
import secrets
import threading
import time
from collections import OrderedDict

try:
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    HAVE = True
except ImportError:  # без библиотеки новые сообщения не отправляются
    HAVE = False

PFX = "e2e1:"
BLOB = b"MGE1"
KEYS_TTL = 60          # открытые ключи друзей — перепроверяем раз в минуту


def b64e(b):
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def b64d(s):
    s = str(s)
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _raw_pub(k):
    return k.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def _wrap_key(shared, info):
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"mogg-e2e1", info=info).derive(shared)


def dm_scope(a, b):
    return "dm:" + "|".join(sorted((str(a).lower(), str(b).lower())))


class E2E:
    def __init__(self, settings, save, req, protect, unprotect):
        self._s, self._save, self._req = settings, save, req
        self._protect, self._unprotect = protect, unprotect
        self._lock = threading.Lock()
        self._keys = {}              # ник (lower) → (когда получили, [{"dev","pub"}])
        self._open_cache = OrderedDict()
        self.media = OrderedDict()   # ключ голосового/скриншота на сервере → ключ расшифровки
        self.registered = None       # для какого токена ключ уже отправлен на сайт
        self._sk = None
        if HAVE:
            self._load()

    # ------------------------------------------------ ключ этого компьютера
    def _load(self):
        st = self._s.get("e2e") or {}
        if not st:
            self._new_key()
            return
        try:
            stored = base64.b64decode(st["key"], validate=True)
            device = st["dev"]
            if not isinstance(device, str) or not device:
                return
            if len(stored) == 32 and os.name == "nt":
                # Older Windows builds could save an unprotected X25519 key.
                raw = stored
                self._s["e2e"] = {**st, "key": base64.b64encode(self._protect(raw)).decode()}
                self._save()
            else:
                raw = self._unprotect(stored)
            self._sk = X25519PrivateKey.from_private_bytes(raw)
            self.dev = device
        except (KeyError, ValueError, OSError, TypeError):
            self._sk = None

    def _new_key(self):
        self._sk = None
        self.registered = None
        private = X25519PrivateKey.generate()
        raw = private.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
        try:
            key = base64.b64encode(self._protect(raw)).decode()
        except OSError:
            return False
        self.dev = secrets.token_urlsafe(12)
        self._s["e2e"] = {"dev": self.dev, "key": key}
        self._save()
        self._sk = private
        return True

    @property
    def on(self):
        return HAVE and self._sk is not None

    @property
    def pub(self):
        return b64e(_raw_pub(self._sk.public_key()))

    def register(self, token_mark):
        """Отправить свой открытый ключ на сайт (один раз за вход)."""
        if not self.on or self.registered == token_mark:
            return self.on
        r = self._req("/api/e2e/key", {"dev": self.dev, "pub": self.pub})
        if r.get("error") == "e2e_taken":  # такое имя компьютера уже занято другим ключом — заводим новый
            if not self._new_key():
                return False
            r = self._req("/api/e2e/key", {"dev": self.dev, "pub": self.pub})
        if r.get("ok"):
            self.registered = token_mark
            self._keys.clear()
        return bool(r.get("ok"))

    def forget(self):
        """Выход из аккаунта: ключ компьютера с сайта убираем, а сам ключ меняем — старые сообщения тут больше не прочитать."""
        if self.on:
            self._req("/api/e2e/key/del", {"dev": self.dev}, timeout=5)
        self._s.pop("e2e", None)
        if HAVE and not self._new_key():
            self._save()
        self._keys.clear()
        self._open_cache.clear()
        self.media.clear()

    # ------------------------------------------------ открытые ключи собеседников
    def keys(self, nicks, fresh=False):
        """{ник(lower): [{"dev","pub"}]} — с проверкой «ключ не подменили» (запоминаем, какие ключи были)."""
        nicks = [n for n in dict.fromkeys(str(x) for x in nicks if x)]
        now = time.time()
        need = [n for n in nicks if fresh or n.lower() not in self._keys or not self._keys[n.lower()][1] or now - self._keys[n.lower()][0] > KEYS_TTL]
        for offset in range(0, len(need), 12):
            batch = need[offset:offset+12]
            r = self._req("/api/e2e/keys?nicks=" + ",".join(batch), timeout=8)
            if not r.get("ok") or not isinstance(r.get("keys"), dict):
                for n in batch:
                    self._keys.pop(n.lower(), None)
                continue
            got = {k.lower(): v for k, v in r["keys"].items()}
            for n in batch:
                lst = got.get(n.lower(), [])
                if not isinstance(lst, list) or not all(isinstance(x, dict) and
                        all(isinstance(x.get(f), str) and x[f] for f in ("dev", "pub")) for x in lst):
                    lst = []
                if lst:
                    self._remember(n.lower(), lst)
                self._keys[n.lower()] = (now, lst)
        return {n.lower(): (self._keys.get(n.lower()) or (0, []))[1] for n in nicks}

    def _known(self):
        me = str(self._s.get("mogg_nick") or "").lower()
        return self._s.setdefault("e2e_known", {}).setdefault(me, {})

    def _remember(self, nick, lst):
        """Ключи, которые мы уже видели у этого игрока. Новый ключ — заметка «у друга новый компьютер»,
        другой ключ у того же компьютера — серьёзное предупреждение (так ключи не меняются)."""
        with self._lock:
            known = self._known()
            old = known.get(nick)
            cur = {x["dev"]: x["pub"] for x in lst}
            if old is None:
                known[nick] = {"k": cur, "new": [], "bad": False}
            else:
                ks = old.get("k") or {}
                new = [d for d in cur if d not in ks]
                bad = any(d in ks and ks[d] != cur[d] for d in cur)
                if not new and not bad and not old.get("bad"):
                    return  # Fresh directory checks must not rewrite settings on every message.
                if old.get("bad") and not bad:
                    old["bad"] = False
                if new or bad:
                    old["new"] = sorted(set(old.get("new") or []) | set(new))
                    old["bad"] = bool(old.get("bad") or bad)
                    old["at"] = int(time.time())
                    # Never silently replace a previously observed device identity.
                    ks.update({d: cur[d] for d in new})
                    old["k"] = ks
            self._save()

    def notice(self, nick):
        """Есть ли непросмотренное предупреждение о ключах этого игрока: None | "new" | "bad"."""
        k = self._known().get(str(nick).lower()) or {}
        return "bad" if k.get("bad") else "new" if k.get("new") else None

    def notice_seen(self, nick):
        k = self._known().get(str(nick).lower())
        if k:
            k["new"] = []
            if k.get("bad"):
                lst = (self._keys.get(str(nick).lower()) or (0, []))[1]
                k["bad"] = any(k.get("k", {}).get(x["dev"]) != x["pub"] for x in lst) or not lst
            self._save()

    def code(self, nick):
        """Код безопасности пары: одинаковый у обоих, если между вами никто не подменил ключи."""
        me = str(self._s.get("mogg_nick") or "")
        ks = self.keys([me, nick])
        lines = sorted(f"{n}:{x['dev']}:{x['pub']}" for n, lst in ks.items() for x in lst)
        if not ks.get(str(nick).lower()) or not ks.get(me.lower()):
            return None
        d = hashlib.sha256(("mogg-safety-1\n" + "\n".join(lines)).encode()).digest()
        num = int.from_bytes(d[:16], "big")
        digits = str(num % 10 ** 20).zfill(20)
        return " ".join(digits[i:i + 5] for i in range(0, 20, 5))

    # ------------------------------------------------ шифрование сообщений
    def seal(self, scope, payload, nicks):
        """Зашифровать для всех компьютеров этих игроков. None — у кого-то из них нет ключа (старый лаунчер)."""
        if not self.on:
            return None
        # Free and Invite register distinct devices. Refresh on send, not per WebRTC candidate.
        ks = self.keys(nicks, fresh=not scope.startswith("call:"))
        if not ks or any(not lst or self.notice(n) == "bad" for n, lst in ks.items()):
            return None
        me = str(self._s.get("mogg_nick") or "").lower()
        devs = {}
        for nick, devices in ks.items():
            for item in devices:
                dev, pub = item["dev"], item["pub"]
                if dev in devs or (dev == self.dev and (nick != me or pub != self.pub)):
                    return None
                devs[dev] = pub
        devs[self.dev] = self.pub
        aad = ("mogg-e2e1|" + scope).encode()
        k, n = AESGCM.generate_key(256), os.urandom(12)
        ct = AESGCM(k).encrypt(n, json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(), aad)
        eph = X25519PrivateKey.generate()
        eph_pub = _raw_pub(eph.public_key())
        wraps = {}
        for dev, pub in devs.items():
            try:
                p = X25519PublicKey.from_public_bytes(b64d(pub))
                secret = eph.exchange(p) + self._sk.exchange(p)
            except (TypeError, ValueError):
                return None
            wk = _wrap_key(secret, b"wrap|" + dev.encode() + b"|" + self.dev.encode() + b"|" + eph_pub)
            wraps[dev] = b64e(AESGCM(wk).encrypt(b"\0" * 12, k, aad))
        env = {"s": self.dev, "e": b64e(eph_pub), "n": b64e(n), "c": b64e(ct), "k": wraps}
        return PFX + b64e(json.dumps(env, separators=(",", ":")).encode())

    def open(self, scope, text, author):
        """Расшифровать сообщение автора author. None — не для этого компьютера или подделка."""
        if not self.on or not isinstance(text, str) or not text.startswith(PFX):
            return None
        ck = hashlib.sha256((scope + "|" + str(author).lower() + "|" + text).encode()).digest()
        if self.notice(author) == "bad":
            self.keys([author])
            if self.notice(author) == "bad":
                return None
        if ck in self._open_cache:
            self._open_cache.move_to_end(ck)
            return self._open_cache[ck]
        out = self._open(scope, text, author)
        if out is not None:
            self._open_cache[ck] = out
            while len(self._open_cache) > 3000:
                self._open_cache.popitem(last=False)
            for f in ("vk", "ik"):  # ключи к файлам из сообщения
                if out.get(f) and out.get(f + "id"):
                    self.media[out[f + "id"]] = out[f]
            while len(self.media) > 2000:
                self.media.popitem(last=False)
        return out

    def _open(self, scope, text, author):
        try:
            env = json.loads(b64d(text[len(PFX):]))
            sdev, eph_pub = str(env["s"]), b64d(env["e"])
            mine = env["k"].get(self.dev)
            if not mine:
                return None
            # ключ отправителя: компьютер должен принадлежать автору сообщения (или мне — свои сообщения)
            if sdev == self.dev and (not author or str(author).lower() != str(self._s.get("mogg_nick") or "").lower()):
                return None
            spub = self.pub if sdev == self.dev else None
            if spub is None:
                for fresh in (False, True):
                    lst = self.keys([author], fresh=fresh).get(str(author).lower()) or []
                    if self.notice(author) == "bad":
                        return None
                    spub = next((x["pub"] for x in lst if x["dev"] == sdev), None)
                    if spub:
                        break
            if not spub:
                return None
            aad = ("mogg-e2e1|" + scope).encode()
            sp = X25519PublicKey.from_public_bytes(b64d(spub))
            ep = X25519PublicKey.from_public_bytes(eph_pub)
            wk = _wrap_key(self._sk.exchange(ep) + self._sk.exchange(sp), b"wrap|" + self.dev.encode() + b"|" + sdev.encode() + b"|" + eph_pub)
            k = AESGCM(wk).decrypt(b"\0" * 12, b64d(mine), aad)
            out = json.loads(AESGCM(k).decrypt(b64d(env["n"]), b64d(env["c"]), aad))
            return out if isinstance(out, dict) else None
        except Exception:  # noqa: BLE001 — испорченное или чужое сообщение
            return None

    # ------------------------------------------------ файлы (голосовые, скриншоты)
    @staticmethod
    def blob_seal(raw):
        k, n = AESGCM.generate_key(256), os.urandom(12)
        return BLOB + n + AESGCM(k).encrypt(n, raw, b"mogg-e2e1-file"), b64e(k)

    @staticmethod
    def blob_open(data, key):
        if data[:4] != BLOB or not key:
            return None
        try:
            return AESGCM(b64d(key)).decrypt(data[4:16], data[16:], b"mogg-e2e1-file")
        except Exception:  # noqa: BLE001
            return None
