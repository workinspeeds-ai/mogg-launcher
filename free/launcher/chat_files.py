"""Per-message file bundles. Plaintext paths and keys stay outside the WebView."""
import base64
import hashlib
import http.client
import io
import json
import os
import re
import secrets
import stat
import tempfile
import threading
import time
from contextlib import contextmanager, suppress
from pathlib import Path

from . import e2e

CHUNK = 4 * 1024**2
GIB = 1024**3
BASE = "/api/chat-files/"
BUNDLE = re.compile("[0-9a-f]{32}")
ERRORS = {
    "file_bad": "Проверь размер и формат вложений.",
    "file_too_big": "Вложения превышают лимит редакции.",
    "file_quota": "Недостаточно места для вложений. Попробуй позже.",
    "file_missing": "Файл недоступен или срок хранения истёк.",
    "file_order": "Загрузка прервалась. Отправь файлы ещё раз.",
    "auth": "Войди в Mogg заново.",
    "subscription": "Проверь подписку Invite.",
    "rate": "Слишком много запросов. Попробуй чуть позже.",
    "e2e_old": "Не удалось получить ключи шифрования.",
}


def check(response):
    if not response.get("ok"):
        raise ValueError(ERRORS.get(response.get("error"), "Не удалось передать файлы. Повтори попытку."))
    return response


def safe_name(name):
    name = re.sub(r'[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]', "_", name).strip(" .")
    if not name or re.match(r"^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)", name, re.I):
        name = "Mogg-" + (name or "file")
    return name if len(name) <= 100 else name[:78] + "_" + name[-20:]


def thumbnail(source, pixels, budget, quality=68, dimensions=None):
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return None
    try:
        with Image.open(source, formats=("JPEG", "PNG", "WEBP", "GIF", "BMP")) as im:
            if im.width * im.height > 32_000_000:
                return None
            im.thumbnail((pixels, pixels))
            image = ImageOps.exif_transpose(im).convert("RGB")
            if dimensions is not None:
                dimensions["ratio"] = round(image.width/image.height, 4)
            # Downsize detailed photos until the encrypted message budget is met.
            while True:
                out = io.BytesIO()
                image.save(out, "WEBP", quality=quality)
                if out.tell() <= budget:
                    return "data:image/webp;base64," + base64.b64encode(out.getvalue()).decode()
                if max(image.size) <= 16:
                    return None
                side = max(16, int(max(image.size) * min(.8, (budget/out.tell()) ** .5)))
                image.thumbnail((side, side))
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError, KeyError, RuntimeError):
        return None


def chunks(sources):
    """Files share the last chunk of the previous file. No padding or compression."""
    buf = bytearray()
    for item in sources:
        path = item.get("path")
        with (path.open("rb") if path else io.BytesIO(item["data"])) as stream:
            if path and stamp(os.fstat(stream.fileno())) != item["stamp"]:
                raise ValueError("Файл изменился. Прикрепи его заново.")
            remaining = item["size"]
            while remaining:
                data = stream.read(min(CHUNK - len(buf), remaining))
                if not data:
                    raise ValueError("Файл изменился во время отправки.")
                buf.extend(data)
                remaining -= len(data)
                if len(buf) == CHUNK:
                    yield bytes(buf)
                    buf.clear()
            if path and stamp(os.fstat(stream.fileno())) != item["stamp"]:
                raise ValueError("Файл изменился во время отправки.")
    if buf:
        yield bytes(buf)


def stamp(st):
    return st.st_size, st.st_mtime_ns, st.st_dev, st.st_ino


def nonce(index):
    # Fresh 256-bit key per upload. An index is never encrypted twice with that key.
    return index.to_bytes(12, "big")


def aad(bundle, total):
    return f"MoggFiles/1/{bundle}/{total}".encode("ascii")


class Disconnected(Exception):
    """Only transport errors are eligible for automatic download retries."""


class Interrupted(ValueError):
    """A shutdown suspends transfers. A user's cancel discards the partial file."""


@contextmanager
def locked(path, create):
    """One writer across editions, including two clients sharing a data folder."""
    flags = os.O_RDWR | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    if path.is_symlink():
        raise ValueError("Недоступная папка загрузки.")
    fd = os.open(path, flags | (os.O_CREAT if create else 0), 0o600)
    with os.fdopen(fd, "r+b") as f:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("Повреждён файл загрузки.")
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError("Файл уже загружается.") from None
        yield f


def write_header(f, metadata):
    from .social import _dpapi
    data = _dpapi(json.dumps(metadata, ensure_ascii=False).encode(), True)
    if len(data) > 65536:
        raise ValueError("Слишком длинный путь.")
    f.write(len(data).to_bytes(4, "big") + data)
    f.flush()


def read_header(f, purpose, owner):
    from .social import _dpapi
    length = int.from_bytes(f.read(4), "big")
    if not 0 < length <= 65536:
        raise ValueError("Повреждён файл загрузки.")
    try:
        meta = json.loads(_dpapi(f.read(length), False))
    except (OSError, ValueError):
        raise ValueError("Не удалось открыть сохранённый файл.") from None
    if not isinstance(meta, dict) or meta.get("purpose") != purpose or meta.get("owner") != owner:
        raise ValueError("Этот файл недоступен.")
    return meta


def destination_stamp(dest):
    if dest.is_symlink():
        raise ValueError("Выбери обычный файл.")
    parent = dest.parent.stat()
    before = [parent.st_dev, parent.st_ino]
    if dest.exists():
        info = dest.stat()
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Выбери обычный файл.")
        before.extend(stamp(info))
    return before


@contextmanager
def output_file(dest, before):
    """Publish only a complete authenticated download to the chosen destination."""
    def unchanged():
        if destination_stamp(dest) != before:
            raise ValueError("Место сохранения изменилось. Выбери файл заново.")
    unchanged()
    fd, tmp = tempfile.mkstemp(dir=dest.parent, suffix=".part")
    try:
        with os.fdopen(fd, "wb") as stream:
            yield stream
        if os.name == "nt" and dest.drive and not str(dest).startswith("\\\\"):
            with open(tmp + ":Zone.Identifier", "w", encoding="ascii") as zone:
                zone.write("[ZoneTransfer]\r\nZoneId=3\r\n")
        unchanged()
        if len(before) == 2 and os.name != "nt":
            os.link(tmp, dest)
        elif len(before) == 2:
            os.rename(tmp, dest)
        else:
            os.replace(tmp, dest)
    finally:
        Path(tmp).unlink(missing_ok=True)


class Transfers:
    def __init__(self, social, emit, premium):
        self.social, self.emit, self.premium = social, emit, premium
        self.lock = threading.RLock()
        self.pending, self.jobs, self.received, self.pasting = {}, {}, {}, {}
        self.expiry, self.discard = {}, set()
        self._scan_after, self._scanning = 0, False

    def reset(self):
        with self.lock:
            for event in self.jobs.values():
                event.set()
            self.release(list(self.pending) + list(self.pasting))
            self.received.clear()
            self.expiry.clear()
            self._scan_after = 0

    def cancel(self, job):
        with self.lock:
            if isinstance(job, str) and job in self.jobs:
                self.discard.add(job)
                self.jobs[job].set()
        return {"ok": True}

    def release(self, ids):
        with self.lock:
            if isinstance(ids, list):
                for key in ids:
                    if isinstance(key, str):
                        item = self.pending.pop(key, None) or self.pasting.pop(key, None)
                        if item and item.get("temp"):
                            item["temp"].close()
                            try:
                                item["path"].unlink(missing_ok=True)
                            except OSError:
                                pass
        return {"ok": True}

    def paste_chunk(self, index, offset, total, data):
        if not isinstance(index, str) or not re.fullmatch(r"[\w.-]{12,64}", index):
            return dict(ok=False, error="Неверный идентификатор фото.")
        try:
            token = self.social._token()
            limit = GIB * (3 if self.premium() else 1)
            if (not token or type(offset) is not int or type(total) is not int or not 0 <= offset < total <= limit
                    or not isinstance(data, str) or len(data) > 1024**2):
                raise ValueError
            match = re.match(r"^data:image/(png|jpeg|webp|gif|bmp);base64,", data)
            if not match:
                raise ValueError
            piece = base64.b64decode(data[match.end():], validate=True)
            if not piece or offset + len(piece) > total:
                raise ValueError
            with self.lock:
                if index in self.pending:
                    return dict(ok=False, error="Фото уже прикреплено.")
                if not offset:
                    allocated = sum(f["size"] for f in [*self.pasting.values(), *self.pending.values()] if f.get("temp"))
                    if len(self.pasting) >= 2 or index in self.pasting or allocated+total > limit:
                        raise ValueError
                    tmp = tempfile.NamedTemporaryFile(prefix="mogg-photo-", suffix=".tmp", delete=False)
                    self.pasting[index] = dict(temp=tmp, owner=token, path=Path(tmp.name), size=total,
                                               name="Фото-" + secrets.token_hex(4) + "." + match[1])
                item = self.pasting[index]
                tmp = item["temp"]
                if item["owner"] != token or tmp.tell() != offset or total != item["size"]:
                    raise ValueError
                tmp.write(piece)
                if tmp.tell() < total:
                    return {"ok": True}
                tmp.close()
                item["stamp"] = stamp(item["path"].stat())
                preview = item["preview"] = thumbnail(item["path"], 360, 48000)
                self.pending[index] = self.pasting.pop(index)
                return dict(ok=True, files=[dict(id=index, name=item["name"], size=total, preview=preview)], limit=limit)
        except (ValueError, KeyError, OSError):
            self.release([index])
            return dict(ok=False, error="Не удалось прикрепить фото. Попробуй выбрать файл через скрепку.")

    def select(self, paths=None, paste=None):
        try:
            token = self.social._token()
            if not token:
                return check({"error": "auth"})
            limit = GIB * (3 if self.premium() else 1)
            picked = {}
            if paste is not None:
                if not isinstance(paste, str) or len(paste) > 16*1024**2+64:
                    raise ValueError("Сохрани фото на диск и прикрепи через скрепку.")
                match = re.match(r"^data:image/(png|jpeg|webp|gif|bmp);base64,", paste)
                if not match:
                    raise ValueError("В буфере нет подходящего изображения.")
                data = base64.b64decode(paste[match.end():], validate=True)
                name = "Фото-" + secrets.token_hex(4) + "." + match[1]
                picked[secrets.token_hex(16)] = dict(data=data, name=name, size=len(data))
            elif paths:
                if len(paths) > 10:
                    raise ValueError("Прикрепи до 10 файлов за раз.")
                for path in map(Path, paths):
                    st = path.stat()
                    if not stat.S_ISREG(st.st_mode):
                        raise ValueError("Выбери обычный файл.")
                    picked[secrets.token_hex(16)] = dict(path=path, name=safe_name(path.name), size=st.st_size, stamp=stamp(st))
            if any(not x["size"] for x in picked.values()) or sum(x["size"] for x in picked.values()) > limit:
                raise ValueError(f"Файлы должны быть непустыми, суммарно до {limit // GIB} ГБ.")
            files = []
            for key, item in picked.items():
                item["owner"] = token
                preview = item["preview"] = thumbnail(item.get("path") or io.BytesIO(item["data"]), 360, 48000)
                files.append(dict(id=key, name=item["name"], size=item["size"], preview=preview))
            with self.lock:
                if len(self.pending) + len(picked) > 40 or sum(len(x.get("data", b"")) for x in self.pending.values()) + sum(len(x.get("data", b"")) for x in picked.values()) > 128*1024**2:
                    raise ValueError("Сначала отправь вложения в других чатах.")
                self.pending.update(picked)
            return dict(ok=True, files=files, limit=limit)
        except (ValueError, OSError, TypeError, OverflowError) as exc:
            return dict(ok=False, error=str(exc) if isinstance(exc, ValueError) else "Не удалось прочитать файл.")

    def receive(self, message, meta):
        try:
            key = e2e.b64d(meta["key"])
            bundle = meta["id"]
            items = meta["files"]
            if not BUNDLE.fullmatch(bundle) or len(key) != 32 or not isinstance(items, list) or not 1 <= len(items) <= 10:
                return
            files = []
            for item in items:
                size, name = item["size"], item["name"]
                if type(size) is not int or size < 1 or not isinstance(name, str):
                    return
                preview = item.get("preview")
                if not isinstance(preview, str) or not re.fullmatch(r"data:image/webp;base64,[a-zA-Z0-9+/=]{1,9000}", preview):
                    preview = None
                files.append(dict(name=safe_name(name), size=size, preview=preview, photo=bool(preview or item.get("photo") is True)))
                if type(item.get("ratio")) in (float, int) and 0 < item["ratio"] < 100:
                    files[-1]["ratio"] = item["ratio"]
            if sum(item["size"] for item in files) > 3*GIB:
                return
            expires = int(message.get("at") or 0) + max(0, min(int(meta["ttl"]), 365*86400))
            if message.get("vanishAt"):
                expires = min(expires, int(message["vanishAt"]))
            with self.lock:
                self.received[bundle] = (key, files)
                self.expiry[bundle] = expires
                if len(self.received) > 1500:
                    old = next(iter(self.received))
                    self.received.pop(old)
                    self.expiry.pop(old, None)
            message.update(bundle=bundle, files=files, expiresAt=expires)
        except (KeyError, TypeError, ValueError, OverflowError):
            return

    def _run(self, job, operation):
        if not isinstance(job, str) or not re.fullmatch(r"[\w.-]{12,50}", job):
            return dict(ok=False, error="Не удалось начать передачу.")
        with self.lock:
            if job in self.jobs or len(self.jobs) >= 2:
                return dict(ok=False, error="Дождись завершения текущей передачи.")
            event = self.jobs[job] = threading.Event()
        try:
            token = self.social._token()
            last = 0

            def progress(done=0, total=0):
                nonlocal last
                if event.is_set() or not token or token != self.social._token():
                    raise Interrupted("Передача отменена.")
                if total and (done == total or time.monotonic() - last > .15):
                    last = time.monotonic()
                    self.emit("files_progress", dict(job=job, done=done, total=total))

            progress()
            return operation(token, progress)
        except ValueError as exc:
            return dict(ok=False, error=str(exc) or "Не удалось проверить файл.")
        except (OSError, http.client.HTTPException, TypeError, KeyError, IndexError, OverflowError):
            return dict(ok=False, error="Передача не завершена. Проверь подключение и доступ к файлу.")
        finally:
            with self.lock:
                self.jobs.pop(job, None)
                self.discard.discard(job)

    def _part(self, token, bundle, index=None, data=None):
        from .social import UA
        method = "DELETE" if index is None else "GET" if data is None else "PUT"
        path = BASE + bundle + ("" if index is None else "/" + str(index))
        headers = {"User-Agent": UA, "Authorization": "Bearer " + token, "Content-Type": "application/octet-stream"}
        for attempt in range(3):
            try:
                status, raw = self.social._http.request(method, path, data, headers, timeout=60)
                if 200 <= status < 300:
                    return raw
                if (status < 500 and status not in (408, 429)) or status == 507:
                    return check(json.loads(raw))
            except (OSError, http.client.HTTPException):
                if attempt == 2:
                    raise
            time.sleep(.4 * (attempt + 1))
        raise OSError("transfer error")

    def send(self, job, target, ids, text, reply_to=None, ttl=0):
        def operation(token, progress):
            so = self.social
            if (not isinstance(ids, list) or not 1 <= len(ids) <= 10 or len(set(ids)) != len(ids)
                    or not isinstance(target, dict) or set(target) not in ({"nick"}, {"gid"})):
                raise ValueError("Проверь получателя и список файлов.")
            with self.lock:
                items = [self.pending[k] for k in ids]
            sizes = [item["size"] for item in items]
            total = sum(sizes)
            if any(item["owner"] != token for item in items) or total > GIB * (3 if self.premium() else 1):
                raise ValueError("Проверь аккаунт и общий размер вложений.")
            gid = int(target.get("gid") or 0)
            if not so._seal(target, {"t": ""}):
                return check({"error": "e2e_old"})
            progress()
            start = check(so._req(BASE + "start", dict(target, sizes=sizes)))
            bundle = start["id"]
            if not BUNDLE.fullmatch(bundle):
                raise ValueError("Не удалось начать передачу.")
            key = e2e.AESGCM.generate_key(256)
            cipher = e2e.AESGCM(key)
            files = []
            sent = False
            try:
                budget = 6300 // max(1, sum(bool(i["preview"]) for i in items))
                for item in items:
                    preview = None
                    dimensions = {}
                    if item["preview"]:
                        preview = thumbnail(io.BytesIO(base64.b64decode(item["preview"].split(",")[1])), 320, budget, 54, dimensions)
                    files.append(dict(name=item["name"], size=item["size"], preview=preview, photo=bool(item["preview"]), **dimensions))
                done = 0
                for index, chunk in enumerate(chunks(items)):
                    progress()
                    self._part(token, bundle, index, cipher.encrypt(nonce(index), chunk, aad(bundle, total)))
                    done += len(chunk)
                    progress(done, total)
                check(so._req(BASE + bundle + "/finish", {}))
                storage = start.get("ttlSeconds", 604800)
                meta = dict(id=bundle, key=e2e.b64e(key), files=files, ttl=min(storage, ttl or storage))
                payload = {"t": str(text or "")[:500], "bundle": meta}
                env = so._seal(target, payload)
                if env and len(env) > 24000:
                    for f in files:
                        f.pop("preview", None)
                    env = so._seal(target, payload)
                if not env or len(env) > 24000:
                    return check({"error": "e2e_old"})
                progress()
                request = {"id": gid} if gid else {"nick": target["nick"]}
                if reply_to:
                    request["reply_to"] = int(reply_to)
                if ttl:
                    request["ttl"] = ttl
                path = "/api/groups/chat" if gid else "/api/friends/chat"
                response = check(so._req(path, dict(request, text=env, bundle=bundle)))
                sent = True
                self.release(ids)
                scope = so._target(target)[0]
                so._open_list(response, scope, lambda msg: so._me() if msg.get("mine") else msg.get("nick") or target.get("nick"))
                return response
            finally:
                if not sent:
                    try:
                        self._part(token, bundle)
                    except (ValueError, OSError, http.client.HTTPException, TypeError):
                        pass
        return self._run(job, operation)

    def _read_file(self, token, progress, bundle, index, stream):
        from cryptography.exceptions import InvalidTag
        with self.lock:
            key, files = self.received[bundle]
        offset = sum(f["size"] for f in files[:index])
        size = files[index]["size"]
        cipher = e2e.AESGCM(key)
        context = aad(bundle, sum(f["size"] for f in files))
        written = 0
        for n in range(offset//CHUNK, (offset+size-1)//CHUNK+1):
            progress()
            raw = self._part(token, bundle, n)
            try:
                chunk = cipher.decrypt(nonce(n), raw, context)
            except InvalidTag:
                raise ValueError("Файл повреждён. Передача отменена.") from None
            start = max(0, offset - n*CHUNK)
            written += stream.write(chunk[start:start+size-written])
            progress(written, size)
        if written != size:
            raise ValueError("Файл передан не полностью.")

    def photo(self, job, bundle, index):
        def operation(token, progress):
            with self.lock:
                files = self.received[bundle][1]
                if type(index) is not int or not 0 <= index < len(files) or not files[index]["photo"]:
                    raise ValueError("Выбери фото.")
                if files[index]["size"] > 40 * 1024**2:
                    raise ValueError("Для просмотра большого фото скачай оригинал.")
            buf = io.BytesIO()
            self._read_file(token, progress, bundle, index, buf)
            buf.seek(0)
            image = thumbnail(buf, 2560, 3 * 1024**2, 88)
            progress()
            if not image:
                raise ValueError("Не удалось открыть фото.")
            return dict(ok=True, image=image)
        return self._run(job, operation)

    def _owner(self):
        nick = self.social._me().lower()
        if not nick:
            raise ValueError(ERRORS["auth"])
        return hashlib.sha256(nick.encode()).hexdigest()

    def _folder(self, owner):
        return Path(self.social._ava_dir).parent / "chat-downloads" / owner

    @staticmethod
    def _ticket(folder, bundle, index):
        name = hashlib.sha256(f"{bundle}:{index}".encode("ascii")).hexdigest()
        return folder / (name + ".download")

    def _download(self, token, progress, f, info):
        """Keep only complete authenticated encrypted chunks across sessions.

        Fetch the last chunk online *every* time, even after a crash right
        before publication. This checks access, message visibility and TTL
        on the server before writing any plaintext to the chosen folder.
        """
        from cryptography.exceptions import InvalidTag
        bundle, size = info["bundle"], info["size"]
        offset, total = info["offset"], info["total"]
        cipher = e2e.AESGCM(e2e.b64d(info["key"]))
        context = aad(bundle, total)
        first, last = offset // CHUNK, (offset + size - 1) // CHUNK
        head = f.tell()
        packet = CHUNK + 16
        complete = (f.seek(0, os.SEEK_END) - head) // packet
        if not 0 <= complete <= last - first:
            raise ValueError("Повреждён файл загрузки.")
        f.truncate(head + complete * packet)
        f.seek(0, os.SEEK_END)

        def decrypt(n, raw):
            if len(raw) != min(CHUNK, total - n * CHUNK) + 16:
                raise ValueError("Файл передан не полностью.")
            try:
                return cipher.decrypt(nonce(n), raw, context)
            except InvalidTag:
                raise ValueError("Файл повреждён. Передача отменена.") from None

        def check_live():
            progress()
            if time.time() >= info["expires"]:
                raise ValueError(ERRORS["file_missing"])

        if complete:
            progress((first + complete) * CHUNK - offset, size)
        for n in range(first + complete, last + 1):
            check_live()
            try:
                raw = self._part(token, bundle, n)
            except (OSError, http.client.HTTPException):
                check_live()
                raise Disconnected from None
            check_live()
            final = decrypt(n, raw)
            if n < last:
                f.write(raw)
                f.flush()
                progress((n + 1) * CHUNK - offset, size)

        check_live()
        f.seek(head)
        written = 0
        with output_file(Path(info["dest"]), info["before"]) as stream:
            for n in range(first, last + 1):
                check_live()
                plain = final if n == last else decrypt(n, f.read(packet))
                start = max(0, offset - n * CHUNK)
                written += stream.write(plain[start:start + size - written])
            if written != size:
                raise ValueError("Файл передан не полностью.")
            check_live()
        progress(size, size)

    def _continue(self, job, token, progress, path, owner, initial=None):
        remove = False
        try:
            with locked(path, create=initial is not None) as f:
                remove = True
                if initial is None:
                    info = read_header(f, "download-1", owner)
                    if self._ticket(path.parent, info["bundle"], info["index"]) != path:
                        raise ValueError("Повреждён файл загрузки.")
                    self.emit("files_progress", dict(job=job, resuming=info["name"]))
                else:
                    info = initial
                    if f.seek(0, os.SEEK_END):
                        f.seek(0)
                        try:
                            previous = read_header(f, "download-1", owner)
                        except ValueError:
                            previous = None
                        if info != previous:
                            f.seek(0)
                            f.truncate()
                    if not f.tell():
                        write_header(f, info)
                if destination_stamp(Path(info["dest"])) != info["before"]:
                    raise ValueError("Место сохранения изменилось. Выбери файл заново.")
                try:
                    self._download(token, progress, f, info)
                except Disconnected:
                    remove = job in self.discard
                    if not remove:
                        self._scan_after = time.monotonic() + 2
                        return dict(ok=False, paused=True, error="Связь прервалась. Продолжу загрузку автоматически.")
                    raise Interrupted("Передача отменена.") from None
                except Interrupted:
                    remove = job in self.discard
                    raise
                return dict(ok=True, name=info["name"])
        finally:
            if remove:
                with suppress(OSError):
                    path.unlink()

    def save(self, job, bundle, index, choose):
        def operation(token, progress):
            with self.lock:
                key, files = self.received[bundle]
                expires = self.expiry[bundle]
            if type(index) is not int or not 0 <= index < len(files):
                raise ValueError("Выбери файл.")
            item = files[index]
            dest = choose(item["name"])
            if not dest:
                return dict(ok=False, cancelled=True, error="Сохранение отменено.")
            progress()
            dest = Path(dest).absolute()
            owner = self._owner()
            folder = self._folder(owner)
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            path = self._ticket(folder, bundle, index)
            if folder in dest.resolve().parents:
                raise ValueError("Выбери другую папку для сохранения.")
            if not path.exists() and len(list(folder.glob("*.download"))) >= 6:
                raise ValueError("Дождись завершения предыдущих загрузок.")
            info = dict(purpose="download-1", owner=owner, bundle=bundle, key=e2e.b64e(key),
                        index=index, offset=sum(i["size"] for i in files[:index]),
                        total=sum(i["size"] for i in files), size=item["size"],
                        name=item["name"], expires=expires, dest=str(dest), before=destination_stamp(dest))
            return self._continue(job, token, progress, path, owner, info)
        return self._run(job, operation)

    def resume_pending(self):
        """Run off the presence thread only on a successful authenticated ping."""
        with self.lock:
            if self._scanning or self.jobs or self._scan_after > time.monotonic():
                return
            # A normal launch has no transfers. Don't start a scanner on every chat ping.
            self._scan_after = time.monotonic() + 300
            self._scanning = True

        def worker():
            try:
                session = self.social._token()
                if not session:
                    return
                owner = self._owner()
                for path in self._folder(owner).glob("*.download"):
                    if not re.fullmatch(r"[a-f0-9]{64}\.download", path.name):
                        continue
                    self._scan_after = time.monotonic() + 10
                    if session != self.social._token() or self.jobs:
                        return
                    job = secrets.token_hex(16)

                    def operation(token, progress):
                        if session != token or owner != self._owner():
                            raise Interrupted("Передача отменена.")
                        return self._continue(job, token, progress, path, owner)

                    result = self._run(job, operation)
                    if session != self.social._token():
                        result = dict(ok=False, cancelled=True)
                    self.emit("files_progress", dict(job=job, resumed=result))
                    if result.get("paused"):
                        return
            finally:
                with self.lock:
                    self._scanning = False

        threading.Thread(target=worker, daemon=True, name="MoggDownloadResume").start()

    @staticmethod
    def _archive_path(folder, ref):
        if not isinstance(ref, str) or not BUNDLE.fullmatch(ref):
            raise ValueError("Файл не найден.")
        return Path(folder) / (ref + ".moggfile")

    def archive(self, job, bundle, index, folder, *, local_id=None):
        """Store only the selected file. Re-encrypt sliced shared chunks under a local key."""
        def operation(token, progress):
            with self.lock:
                if local_id is not None:
                    source = self.pending[local_id]
                    if source["owner"] != token:
                        raise ValueError("Войди в аккаунт заново.")
                    item = dict(source, photo=bool(source.get("preview")))
                else:
                    files = self.received[bundle][1]
                    if type(index) is not int or not 0 <= index < len(files):
                        raise ValueError("Выбери файл.")
                    item = files[index]
            ref = secrets.token_hex(16)
            dest = self._archive_path(folder, ref)
            dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            result = dict(ref=ref, name=item["name"], size=item["size"], photo=item["photo"])
            key = e2e.AESGCM.generate_key(256)
            cipher = e2e.AESGCM(key)
            context = aad(ref, item["size"])
            with output_file(dest, destination_stamp(dest)) as stream:
                write_header(stream, dict(result, key=e2e.b64e(key), purpose="saved-1", owner=self._owner()))

                class Writer:
                    seq = 0

                    def write(sink, data):
                        raw = cipher.encrypt(nonce(sink.seq), data, context)
                        stream.write(len(raw).to_bytes(4, "big") + raw)
                        sink.seq += 1
                        return len(data)

                if local_id is None:
                    self._read_file(token, progress, bundle, index, Writer())
                else:
                    writer = Writer()
                    done = 0
                    for block in chunks([item]):
                        done += writer.write(block)
                        progress(done, item["size"])
                progress()
            return dict(ok=True, **result)
        return self._run(job, operation)

    def _archive_read(self, job, ref, folder, choose):
        from cryptography.exceptions import InvalidTag

        def operation(token, progress):
            with self._archive_path(folder, ref).open("rb") as f:
                meta = read_header(f, "saved-1", self._owner())
                if meta["ref"] != ref:
                    raise ValueError("Повреждён файл.")
                size = meta["size"]
                cipher = e2e.AESGCM(e2e.b64d(meta["key"]))
                context = aad(ref, size)

                def restore(stream):
                    written, seq = 0, 0
                    while written < size:
                        progress()
                        count = int.from_bytes(f.read(4), "big")
                        if not 16 < count <= CHUNK + 16:
                            raise ValueError("Повреждён файл.")
                        try:
                            data = cipher.decrypt(nonce(seq), f.read(count), context)
                        except InvalidTag:
                            raise ValueError("Повреждён файл.") from None
                        written += stream.write(data)
                        seq += 1
                        progress(written, size)
                    if written != size or f.read(1):
                        raise ValueError("Повреждён файл.")

                if choose is None:
                    if not meta["photo"] or size > 40 * 1024**2:
                        raise ValueError("Для просмотра скачай оригинал.")
                    buf = io.BytesIO()
                    restore(buf)
                    buf.seek(0)
                    image = thumbnail(buf, 2560, 3 * 1024**2, 88)
                    if not image:
                        raise ValueError("Не удалось открыть фото.")
                    return dict(ok=True, image=image)
                dest = choose(meta["name"])
                if not dest:
                    return dict(ok=False, cancelled=True, error="Сохранение отменено.")
                dest = Path(dest)
                if Path(folder).resolve() in dest.resolve().parents:
                    raise ValueError("Выбери другую папку для сохранения.")
                with output_file(dest, destination_stamp(dest)) as stream:
                    restore(stream)
                return dict(ok=True)
        return self._run(job, operation)

    def archive_save(self, job, ref, folder, choose):
        return self._archive_read(job, ref, folder, choose)

    def archive_photo(self, job, ref, folder):
        return self._archive_read(job, ref, folder, None)

    def archive_delete(self, ref, folder):
        try:
            self._archive_path(folder, ref).unlink(missing_ok=True)
            return {"ok": True}
        except (ValueError, OSError):
            return dict(ok=False, error="Не удалось удалить файл.")
