"""Галерея скриншотов. Картинки отдаёт маленький сервер только на 127.0.0.1 со случайным токеном в адресе —
открыть их может лишь сам лаунчер, и только файлы из папки screenshots (без подпапок и чужих путей)."""
import http.server
import os
import re
import secrets
import subprocess
import sys
import threading
import urllib.parse

from .profiles import _recycle

EXT = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
NAME_RE = re.compile(r"^[^\\/:*?\"<>|\x00-\x1f]{1,200}$")


class Gallery:
    def __init__(self, folder_fn):
        self._folder = folder_fn  # папка скриншотов может смениться вместе с папкой игры
        self._srv = None
        self._token = secrets.token_urlsafe(18)

    def folder(self):
        d = self._folder()
        os.makedirs(d, exist_ok=True)
        return d

    def path_of(self, name):
        """Полный путь к скриншоту или None, если имя не из этой папки."""
        name = str(name or "")
        if not NAME_RE.match(name) or name in (".", "..") or os.path.splitext(name)[1].lower() not in EXT:
            return None
        p = os.path.join(self.folder(), name)
        return p if os.path.isfile(p) else None

    def _start(self):
        if self._srv:
            return self._srv.server_address[1]
        gal = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                parts = urllib.parse.urlparse(self.path).path.split("/")
                if len(parts) != 4 or parts[1] != "s" or not secrets.compare_digest(parts[2], gal._token):
                    return self.send_error(404)
                p = gal.path_of(urllib.parse.unquote(parts[3]))
                if not p:
                    return self.send_error(404)
                try:
                    with open(p, "rb") as f:
                        data = f.read()
                except OSError:
                    return self.send_error(404)
                self.send_response(200)
                self.send_header("Content-Type", EXT[os.path.splitext(p)[1].lower()])
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "private, max-age=600")
                self.send_header("Access-Control-Allow-Origin", "*")  # копирование картинки в буфер из интерфейса
                self.end_headers()
                self.wfile.write(data)

        self._srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self._srv.daemon_threads = True
        threading.Thread(target=self._srv.serve_forever, daemon=True).start()
        return self._srv.server_address[1]

    def list(self):
        d = self.folder()
        items = []
        try:
            with os.scandir(d) as it:
                for e in it:
                    if e.is_file() and os.path.splitext(e.name)[1].lower() in EXT:
                        st = e.stat()
                        items.append({"name": e.name, "size": st.st_size, "at": int(st.st_mtime)})
        except OSError:
            pass
        items.sort(key=lambda x: -x["at"])
        port = self._start()
        return {"ok": True, "base": f"http://127.0.0.1:{port}/s/{self._token}/", "items": items[:3000], "total": len(items)}

    def delete(self, names):
        """В корзину Windows — можно восстановить."""
        n = 0
        for name in list(names or [])[:500]:
            p = self.path_of(name)
            if p:
                try:
                    _recycle(p)
                    n += 1
                except OSError:
                    pass
        return {"ok": True, "deleted": n}

    def open(self, name):
        p = self.path_of(name)
        if not p:
            return {"ok": False}
        if sys.platform == "win32":
            os.startfile(p)  # noqa: S606 — открыть в программе просмотра Windows
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", p])
        return {"ok": True}

    def reveal(self, name):
        p = self.path_of(name)
        if p and sys.platform == "win32":
            subprocess.Popen(["explorer", "/select,", p])
        elif not p and sys.platform == "win32":
            os.startfile(self.folder())  # noqa: S606
        elif sys.platform == "darwin" and p:
            subprocess.Popen(["open", "-R", p])
        elif sys.platform != "win32":
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", self.folder()])
        return {"ok": True}
