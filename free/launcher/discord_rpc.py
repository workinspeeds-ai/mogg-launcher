"""Статус в Discord (Rich Presence) через локальный канал Discord — без библиотек и без интернета."""
import json
import os
import struct
import sys
import threading
import time
import uuid

HANDSHAKE, FRAME, CLOSE, PING, PONG = 0, 1, 2, 3, 4


class Presence:
    def __init__(self, app_id):
        self.app_id = app_id
        self.activity = None
        self.enabled = True
        self._wake = threading.Event()
        self._pipe = None
        self.connected = False
        threading.Thread(target=self._loop, daemon=True, name="discord-rpc").start()

    # ------------------------------------------------ публичное
    def set(self, activity):
        self.activity = activity
        self._wake.set()

    def set_enabled(self, on, app_id=None):
        changed = app_id and app_id != self.app_id
        self.enabled = bool(on)
        if changed:
            self.app_id = app_id
        if changed or not on:
            self._close()
        self._wake.set()

    # ------------------------------------------------ канал
    def _open(self):
        if sys.platform != "win32":
            return None
        for i in range(10):
            try:
                return open(rf"\\.\pipe\discord-ipc-{i}", "r+b", buffering=0)
            except OSError:
                continue
        return None

    def _send(self, op, payload):
        data = json.dumps(payload).encode()
        self._pipe.write(struct.pack("<II", op, len(data)) + data)

    def _recv(self):
        head = self._pipe.read(8)
        if len(head) < 8:
            raise OSError("Discord закрыл канал")
        op, n = struct.unpack("<II", head)
        body = self._pipe.read(n)
        return op, json.loads(body or b"{}")

    def _close(self):
        p, self._pipe, self.connected = self._pipe, None, False
        if p:
            try:
                p.close()
            except OSError:
                pass

    def _loop(self):
        sent = None
        while True:
            try:
                if not self.enabled or not self.app_id:
                    self._close()
                    self._wake.wait(30)
                    self._wake.clear()
                    continue
                if not self._pipe:
                    self._pipe = self._open()
                    if not self._pipe:  # Discord не запущен — попробуем позже
                        self._wake.wait(20)
                        self._wake.clear()
                        continue
                    self._send(HANDSHAKE, {"v": 1, "client_id": str(self.app_id)})
                    op, msg = self._recv()
                    if op == CLOSE or msg.get("evt") != "READY":
                        raise OSError(f"Discord отказал: {msg}")
                    self.connected, sent = True, None
                act = self.activity
                if act != sent:
                    self._send(FRAME, {"cmd": "SET_ACTIVITY", "nonce": uuid.uuid4().hex,
                                       "args": {"pid": os.getpid(), "activity": act}})
                    while True:
                        op, msg = self._recv()
                        if op == PING:
                            self._send(PONG, msg)
                            continue
                        if op == CLOSE:
                            raise OSError("Discord закрыл канал")
                        self.last_reply = msg  # для диагностики: evt == "ERROR" — Discord не принял статус
                        break
                    sent = act
                self._wake.wait(15)
                self._wake.clear()
            except (OSError, ValueError, struct.error):
                self._close()
                time.sleep(10)
