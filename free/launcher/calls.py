"""Звонки друзьям: события с сайта (звонят, взяли трубку, положили) и зашифрованная передача данных соединения.

Голос и экран идут напрямую между компьютерами (WebRTC в окне лаунчера, DTLS-SRTP). Данные для соединения
(описание звонка с отпечатком ключа DTLS и адреса) шифруются сквозным шифрованием ключами компьютеров —
сайт передаёт их, но не может ни прочитать, ни подменить, поэтому «встать посередине» разговора не может никто."""
import ctypes
import hashlib
import secrets
from . import e2e
import json
import sys
import threading
import time


class Calls:
    def __init__(self, social, emit, hwnd):
        self._so, self._emit, self._hwnd = social, emit, hwnd
        self._seen = {}
        self.peer = {}  # id звонка → ник собеседника
        self.here = ""  # в каком звонке сейчас окно лаунчера (сообщаем сайту: «потерявшийся» звонок он завершит сам)
        threading.Thread(target=self._loop, daemon=True).start()

    # ------------------------------------------------ события с сайта
    def _loop(self):
        while True:
            token = self._so._token()
            if not token or not self._so._e2e_ready():
                time.sleep(5)
                continue
            r = self._so._req("/api/call/wait", timeout=35, extra={"X-Mogg-Here": self.here or "-"})
            if token != self._so._token():
                continue
            if not r.get("ok"):
                time.sleep(30 if r.get("error") in ("auth", "rate") else 5)
                continue
            for ev in r.get("events") or []:
                try:
                    self._event(ev)
                except Exception:  # noqa: BLE001 — одно испорченное событие не ломает остальные
                    pass

    def _event(self, ev):
        t, cid = ev.get("t"), str(ev.get("id") or "")
        if t == "ring":
            nick = str(ev.get("from") or "")
            if ev.get("gid"):  # звонок в группе
                self.peer[cid] = "g:%d" % int(ev["gid"])
                self._emit("call_ring", {"id": cid, "nick": nick, "avatar": ev.get("avatar"), "gid": int(ev["gid"]), "name": ev.get("name") or ""})
            else:
                self.peer[cid] = nick
                self._emit("call_ring", {"id": cid, "nick": nick, "avatar": ev.get("avatar")})
            self._flash()
        elif t == "accepted":
            self._emit("call_accepted", {"id": cid})
        elif t in ("joined", "left"):
            if t == "joined" and self.peer.get(cid, "").startswith("g:") and ev.get("nick"):
                self._so.e2e.keys([ev["nick"]], fresh=True)
            self._emit("call_" + t, {"id": cid, "nick": str(ev.get("nick") or "")})
        elif t == "signal":
            # от кого: в группе сервер называет участника, в личном звонке — это собеседник
            peer = self.peer.get(cid) or ""
            nick = str(ev.get("from") or "") or (peer if not peer.startswith("g:") else "")
            if not peer or not nick or (not peer.startswith("g:") and nick.lower() != peer.lower()):
                return
            p = self._so.e2e.open("call:" + cid, str(ev.get("data") or ""), nick)
            if p is not None and isinstance(p.get("x"), dict):  # не расшифровалось — значит не от этого участника, отбрасываем
                # Deduplicate the authenticated payload, even if the relay re-serializes the envelope.
                sid = p.get("sid")
                if not sid:  # Older peers also send random, authenticated GCM nonces.
                    sid = json.loads(e2e.b64d(ev["data"][len(e2e.PFX):]))["n"]
                key = hashlib.sha256(json.dumps([cid, nick.lower(), sid], sort_keys=True).encode()).digest()
                if key in self._seen:
                    return
                self._seen[key] = None
                if len(self._seen) > 4096:
                    self._seen.pop(next(iter(self._seen)))
                self._emit("call_signal", {"id": cid, "from": nick, "data": p["x"]})
        elif t == "ended":
            self._emit("call_ended", {"id": cid, "reason": ev.get("reason")})
            self.peer.pop(cid, None)

    def _flash(self):
        """Звонят, а лаунчер свёрнут (например, идёт игра) — мигаем кнопкой на панели задач, окно не выдёргиваем."""
        if sys.platform != "win32":
            return
        try:
            class FLASHWINFO(ctypes.Structure):
                _fields_ = [("cbSize", ctypes.c_uint), ("hwnd", ctypes.c_void_p), ("dwFlags", ctypes.c_uint),
                            ("uCount", ctypes.c_uint), ("dwTimeout", ctypes.c_uint)]
            h = self._hwnd()
            if h:
                fi = FLASHWINFO(ctypes.sizeof(FLASHWINFO), h, 0x3 | 0xC, 0, 0)  # FLASHW_ALL | FLASHW_TIMERNOFG
                ctypes.windll.user32.FlashWindowEx(ctypes.byref(fi))
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------ из интерфейса
    def _with_code(self, r, nick):
        if r.get("ok"):
            r["code"] = self._so.e2e.code(nick)  # код безопасности: сверить с другом
        return r

    def start(self, nick):
        if not self._so._e2e_ready():
            return {"ok": False, "error": "e2e_off"}
        nick = str(nick or "")[:30]
        self._so.e2e.keys([self._so._me(), nick], fresh=True)
        if self._so.e2e.notice(nick) == "bad":
            return {"ok": False, "error": "e2e_old"}
        r = self._so._req("/api/call/start", {"nick": nick})
        if r.get("ok"):
            self.peer[r["id"]] = r.get("nick") or nick
        return self._with_code(r, r.get("nick") or nick)

    def start_group(self, gid):
        """Звонок в группу: вызов всем участникам в сети (или заходим в уже идущий)."""
        if not self._so._e2e_ready():
            return {"ok": False, "error": "e2e_off"}
        r = self._so._req("/api/call/start", {"gid": int(gid or 0)})
        if r.get("ok"):
            self.peer[r["id"]] = "g:%d" % int(gid)
            nicks = [n for n in (r.get("members") or []) if n]
            if nicks:
                self._so.e2e.keys(nicks, fresh=True)
        return r

    def answer(self, cid, accept):
        cid = str(cid or "")[:40]
        r = self._so._req("/api/call/answer", {"id": cid, "accept": bool(accept)})
        if not accept:
            self.peer.pop(cid, None)
            return r
        if str(self.peer.get(cid, "")).startswith("g:"):
            if r.get("members"):
                self._so.e2e.keys(r["members"], fresh=True)
            return r
        if r.get("ok") and self.peer.get(cid):
            self._so.e2e.keys([self._so._me(), self.peer[cid]], fresh=True)
        return self._with_code(r, self.peer.get(cid, ""))

    def signal(self, cid, data, to=None):
        cid = str(cid or "")[:40]
        peer = self.peer.get(cid)
        # кому: в группе — указанному участнику (шифруем только для его компьютеров), в личном — собеседнику
        nick = str(to or "")[:30] if peer and peer.startswith("g:") else peer
        if not nick or not isinstance(data, dict):
            return {"ok": False, "error": "call_gone"}
        if len(json.dumps(data)) > 14000:
            return {"ok": False, "error": "bad"}
        env = self._so.e2e.seal("call:" + cid, {"x": data, "sid": secrets.token_urlsafe(16)}, [nick])
        if not env:
            return {"ok": False, "error": "e2e_old"}
        d = {"id": cid, "data": env}
        if peer.startswith("g:"):
            d["to"] = nick
        return self._so._req("/api/call/signal", d, timeout=10)

    def set_here(self, cid):
        self.here = str(cid or "")[:40]
        return {"ok": True}

    def end(self, cid):
        cid = str(cid or "")[:40]
        self.peer.pop(cid, None)
        if self.here == cid:
            self.here = ""
        return self._so._req("/api/call/end", {"id": cid}, timeout=8)
