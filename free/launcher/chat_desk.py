"""Per-account local encrypted saved messages and ordered outbox."""
import hashlib
import json
from pathlib import Path
import secrets
import sqlite3
import threading
import time
from contextlib import closing

from . import e2e, chat_cards

API = "/api/chat/dispatch"
LIFETIMES = (0, 60, 3600, 86400, 604800, 2592000)


def target(d):
    if d.get("gid"):
        return {"gid": int(d["gid"])}
    return {"nick": str(d["nick"])[:30]}


def apply_quote(msg):
    quote = msg.pop("_quote", None)
    parent = msg.get("reply")
    if not isinstance(quote, dict) or not isinstance(parent, dict) or parent.get("deleted"):
        return
    text = parent.get("text") or ""
    start, end = quote.get("start"), quote.get("end")
    if type(start) is int and type(end) is int and 0 <= start < end <= len(text):
        if hashlib.sha256(text.encode()).hexdigest() == quote.get("digest"):
            parent["text"] = text[start:end]
            parent["partial"] = True


class Desk:
    def __init__(self, social, protect):
        self.social, self.protect = social, protect
        self.root = Path(social._ava_dir).parent / "chat-desk"
        self.worker = threading.Lock()
        self.wake = threading.Event()
        self.active = None

    def authenticate(self, uid, token):
        if token and token == self.social._token() and type(uid) is int and uid > 0:
            current = (uid, token)
            if current != self.active:
                self.active = current
                self.wake.set()

    def _folder(self, owner):
        path = self.root / str(owner[0])
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
        return path

    def _db(self, owner):
        c = sqlite3.connect(self._folder(owner) / "desk.sqlite", isolation_level=None, timeout=5)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA secure_delete=ON")
        c.execute("""CREATE TABLE IF NOT EXISTS items(
            id INTEGER PRIMARY KEY, ref TEXT UNIQUE, kind TEXT, data BLOB, created INTEGER, error TEXT DEFAULT '')""")
        return c

    def _encode(self, obj):
        return self.protect(json.dumps(obj, ensure_ascii=False).encode(), True)

    def _decode(self, row):
        return json.loads(self.protect(row["data"], False))

    def _request(self, owner, data):
        if self.active != owner or self.social._token() != owner[1]:
            return {"ok": False, "error": "auth"}
        r = self.social._req(API, data, expected_token=owner[1])
        if r.get("ok") and self.active == owner and data["action"] in ("list", "history"):
            me = self.social._me()
            if "gid" in data:
                self.social._open_list(r, "g:" + str(data["gid"]), lambda m: me if m["mine"] else m.get("nick"))
            else:
                self.social._open_list(r, e2e.dm_scope(me, data["nick"]), lambda m: me if m["mine"] else data["nick"])
        return r

    def _queue(self, owner, d):
        text = str(d.get("text") or "").strip()
        ttl, due = d.get("ttl", 0), int(d.get("due") or 0)
        if not 0 < len(text) <= 500 or ttl not in LIFETIMES or due < 0 or due > int(time.time()) + 365*86400:
            return {"ok": False, "error": "chat_text"}
        item = {**target(d), "text": text, "due": due, "ttl": ttl, "reply_to": d.get("reply_to"),
                "mentions": [str(n)[:16] for n in (d.get("mentions") or [])[:10]]}
        item["preview"] = d.get("preview") is True
        if item.get("gid"):
            members = self.social._gmembers.get(item["gid"])
            if not members:
                return {"ok": False, "error": "g_none"}
            item["members"] = sorted(members)
        if d.get("quote") and item["reply_to"]:
            whole, part = d.get("original", ""), d["quote"]
            if isinstance(whole, str) and isinstance(part, str) and part in whole:
                start = whole.index(part)
                item["quote"] = {"start": start, "end": start+len(part),
                                 "digest": hashlib.sha256(whole.encode()).hexdigest()}
        nonce = secrets.token_hex(16)
        with closing(self._db(owner)) as c:
            inserted = c.execute("""INSERT INTO items(ref,kind,data,created) SELECT ?,'out',?,?
                                 WHERE (SELECT COUNT(*) FROM items WHERE kind='out')<500""",
                                 (nonce, self._encode(item), int(time.time()))).rowcount
            if not inserted:
                return {"ok": False, "error": "queue_full"}
        self.wake.set()
        return {"ok": True, "queued": True, "nonce": nonce}

    def _deliver(self, owner, row, item):
        if int(time.time()) - row["created"] > 30*86400:
            return "too_old"
        address = target(item)
        payload = {"t": item["text"], "nonce": row["ref"]}
        if item.get("preview") and not item.get("ttl") and not item.get("due"):
            chat_cards.attach(payload)
        if self.active != owner or self.social._token() != owner[1]:
            return "auth"
        if item.get("quote"):
            payload["quote"] = item["quote"]
        if item.get("gid"):
            groups = self.social.groups()
            if not groups.get("ok"):
                return groups.get("error") or "net"
            group = next((g for g in groups["groups"] if g["id"] == item["gid"]), None)
            if not group or sorted(m["nick"] for m in group["members"]) != item.get("members"):
                return "members_changed"
            if not self.social._e2e_ready():
                return "keys"
            def seal():
                return self.social.e2e.seal("g:" + str(item["gid"]), payload, item["members"])
        else:
            def seal():
                return self.social._seal(address, payload)
        envelope = seal()
        if envelope and len(envelope) > 24005 and payload.pop("card", None):
            envelope = seal()
        if not envelope:
            return "keys"
        r = self._request(owner, {**address, "nonce": row["ref"], "text": envelope, "action": "send",
                                  "due": item["due"], "ttl": item["ttl"],
                                  "reply_to": item.get("reply_to"), "mentions": item["mentions"]})
        return "" if r.get("ok") else str(r.get("error") or "net")

    def drain(self, owner):
        if not self.worker.acquire(blocking=False):
            return True
        waiting = False
        try:
            blocked = set()
            with closing(self._db(owner)) as c:
                rows = c.execute("SELECT * FROM items WHERE kind='out' AND error='' ORDER BY id").fetchall()
                for row in rows:
                    if owner != self.active or self.social._token() != owner[1]:
                        break
                    try:
                        item = self._decode(row)
                    except (ValueError, OSError, RuntimeError):
                        c.execute("UPDATE items SET error='damaged' WHERE ref=?", (row["ref"],))
                        continue
                    key = (item.get("gid"), item.get("nick"))
                    if key in blocked:
                        continue
                    error = self._deliver(owner, row, item)
                    if error in ("net", "rate", "auth", "keys", "busy", "http429") or error.startswith("http5"):
                        waiting = True
                        blocked.add(key)
                        if error != "keys":
                            break
                        continue
                    if error:
                        c.execute("UPDATE items SET error=? WHERE ref=?", (error, row["ref"]))
                    else:
                        c.execute("DELETE FROM items WHERE ref=?", (row["ref"],))
                    if self.active == owner:
                        self.social._emit("chat_delivery", {"nonce": row["ref"], "error": error,
                                                            "scheduled": item["due"] > 0})
            return waiting
        finally:
            self.worker.release()

    def run(self):
        delay = None
        while True:
            if self.wake.wait(delay):
                delay = 1
            self.wake.clear()
            owner = self.active
            try:
                retry = owner and self.drain(owner)
            except Exception:
                retry = True  # preserve encrypted queue if the OS or network is temporarily unavailable
            delay = min(30, (delay or 1)*2) if retry else None

    def _save(self, owner, d):
        value = {"text": str(d.get("text") or "")[:4000], "author": str(d.get("author") or "")[:32],
                 "files": []}
        if d.get("voice"):
            value["voice"] = self.social.voice_get(d["voice"])
        if d.get("image"):
            value["image"] = self.social.media_get("/api/chatimg/", d["image"], "image/webp")
        if (d.get("voice") and not value["voice"]) or (d.get("image") and not value["image"]):
            return {"ok": False, "error": "media"}
        local = d.get("local") or []
        if not isinstance(local, list) or not all(isinstance(s, str) and len(s)==32 for s in local):
            return {"ok": False, "error": "file_bad"}
        count = len(local) or int(d.get("count") or 0)
        if not (0 <= count <= 10) or not (value["text"].strip() or count or value.get("voice") or value.get("image")):
            return {"ok": False, "error": "empty"}
        folder = self._folder(owner)
        saved = False
        try:
            for index in range(count):
                f = self.social.files.archive(secrets.token_hex(12), d.get("bundle"), index, folder,
                                              local_id=local[index] if local else None)
                if not f.get("ok"):
                    return f
                value["files"].append(f)
            if self.active != owner:
                return {"ok": False, "error": "auth"}
            with closing(self._db(owner)) as c:
                c.execute("INSERT INTO items(ref,kind,data,created) VALUES(?,'note',?,?)",
                          (secrets.token_hex(16), self._encode(value), int(time.time())))
            saved = True
            return {"ok": True}
        finally:
            if not saved:
                for f in value["files"]:
                    self.social.files.archive_delete(f["ref"], folder)

    def action(self, action, d, choose=None):
        owner = self.active
        if not owner or self.social._token() != owner[1]:
            return {"ok": False, "error": "auth"}
        result = self._action(owner, action, d, choose)
        return result if owner == self.active else {"ok": False, "error": "auth"}

    def _action(self, owner, action, d, choose):
        if action == "send":
            return self._queue(owner, d)
        if action in ("history", "list"):
            return self._request(owner, {**target(d), "action": action, "before": int(d.get("before") or 0)})
        if action == "cancel":
            return self._request(owner, {"action": "cancel", "nonce": d["nonce"]})
        if action == "save":
            return self._save(owner, d)
        with closing(self._db(owner)) as c:
            if action == "notes":
                before = int(d.get("before") or 2**63-1)
                rows = c.execute("SELECT * FROM items WHERE kind='note' AND id<? ORDER BY id DESC LIMIT 21",
                                 (before,)).fetchall()
                items = []
                for r in rows[:20]:
                    item = self._decode(r)
                    if item.pop("voice", None):
                        item["voice"] = True
                    if item.pop("image", None):
                        item["image"] = True
                    items.append(dict(item, ref=r["ref"], id=r["id"], created=r["created"]))
                return {"ok": True, "items": items, "more": len(rows)>20}
            if action == "outbox":
                items = []
                for row in c.execute("SELECT * FROM items WHERE kind='out' ORDER BY id"):
                    if row["error"] == "damaged":
                        items.append({"nonce":row["ref"], "text":"Локальное сообщение повреждено", "error":"damaged"})
                        continue
                    item = self._decode(row)
                    if target(item) == target(d):
                        items.append(dict(item, nonce=row["ref"], error=row["error"]))
                return {"ok": True, "items": items}
            if action == "retry":
                count = c.execute("UPDATE items SET error='' WHERE kind='out' AND ref=? AND error NOT IN ('members_changed','too_old','damaged')",
                                  (d["nonce"],)).rowcount
                if count:
                    self.wake.set()
                return {"ok": bool(count)}
            if action == "discard":
                if not self.worker.acquire(blocking=False):
                    return {"ok": False, "error": "busy"}
                try:
                    removed = c.execute("DELETE FROM items WHERE kind='out' AND ref=?", (d["nonce"],)).rowcount
                    return {"ok": bool(removed)}
                finally:
                    self.worker.release()
            row = c.execute("SELECT * FROM items WHERE kind='note' AND ref=?", (d.get("ref"),)).fetchone()
            if row:
                item = self._decode(row)
                folder = self._folder(owner)
                if action == "delete":
                    for f in item["files"]:
                        self.social.files.archive_delete(f["ref"], folder)
                    c.execute("DELETE FROM items WHERE id=?", (row["id"],))
                    return {"ok": True}
                if action == "media":
                    return {"ok": True, "voice": item.get("voice"), "image": item.get("image")}
                if any(f["ref"] == d.get("file") for f in item["files"]):
                    job = secrets.token_hex(12)
                    if action == "photo":
                        return self.social.files.archive_photo(job, d["file"], folder)
                    if action == "download":
                        return self.social.files.archive_save(job, d["file"], folder, choose)
        return {"ok": False, "error": "missing"}

