"""Microsoft/Xbox login for a registered desktop application."""

import base64
import hashlib
import http.server
import json
import os
import re
import secrets
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from pathlib import Path

from .social import _dpapi


IDENTITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0/"
MINECRAFT = "https://api.minecraftservices.com"
SCOPE = "XboxLive.signin offline_access"
PENDING = "Подтверди вход Microsoft в браузере."


class AccountError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _request(url, data=None, token=None, form=False, failure="Сервис входа временно недоступен."):
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
        data = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        request = urllib.request.Request(url, data=data, headers=headers)
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=15) as result:
            answer = json.loads(result.read(256 * 1024))
        if not isinstance(answer, dict):
            raise ValueError
        return answer
    except urllib.error.HTTPError as error:
        if url.endswith("/minecraft/profile") and error.code == 404:
            raise AccountError("У этого аккаунта нет доступного профиля Minecraft: Java Edition.") from None
        if url.endswith("/login_with_xbox") and error.code in (401, 403):
            raise AccountError("Minecraft отклонил вход. Проверь разрешение приложения Mogg и профиль Xbox.") from None
        raise AccountError(failure) from None
    except (OSError, ValueError):
        raise AccountError(failure) from None


def _exchange(identity, client_id):
    try:
        user = _request("https://user.auth.xboxlive.com/user/authenticate", {
            "Properties": {"AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com",
                           "RpsTicket": "d=" + identity["access_token"]},
            "RelyingParty": "http://auth.xboxlive.com", "TokenType": "JWT",
        }, failure="Не удалось войти в Xbox. Проверь профиль Xbox своего аккаунта.")
        xsts = _request("https://xsts.auth.xboxlive.com/xsts/authorize", {
            "Properties": {"SandboxId": "RETAIL", "UserTokens": [user["Token"]]},
            "RelyingParty": "rp://api.minecraftservices.com/", "TokenType": "JWT",
        }, failure="Xbox ограничил вход. Проверь семейные настройки и доступ Xbox.")
        claim = xsts["DisplayClaims"]["xui"][0]
        game = _request(MINECRAFT + "/authentication/login_with_xbox",
                        {"identityToken": f"XBL3.0 x={claim['uhs']};{xsts['Token']}"})
        token = game["access_token"]
        ownership = _request(MINECRAFT + "/entitlements/mcstore", token=token)
        if not any(item.get("name") in {"game_minecraft", "product_minecraft"}
                   for item in ownership.get("items", ()) if isinstance(item, dict)):
            raise AccountError("Minecraft не подтвердил лицензию Java Edition у этого аккаунта.")
        profile = _request(MINECRAFT + "/minecraft/profile", token=token)
        name, player_id = profile["name"], uuid.UUID(profile["id"]).hex
        if not re.fullmatch(r"[A-Za-z0-9_]{3,16}", name):
            raise ValueError
        return {"name": name, "uuid": player_id, "access_token": token,
                "user_type": "msa", "xuid": str(claim.get("xid", "0")),
                "client_id": client_id, "expires": time.monotonic() + min(int(game["expires_in"]), 86400)}
    except (KeyError, TypeError, IndexError, ValueError):
        raise AccountError("Сервисы входа вернули неполные данные.") from None


class CallbackServer(http.server.HTTPServer):
    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(3)
        return connection, address


def _browser_code(cancel, client_id):
    result = {}
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

    class Callback(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            response = urllib.parse.urlsplit(self.path)
            parameters = urllib.parse.parse_qs(response.query)
            if (response.path != "/" or len(parameters.get("state", [])) != 1
                    or not secrets.compare_digest(parameters["state"][0].encode(), state.encode())):
                self.send_error(404)
                return
            code = parameters.get("code", [""])[0]
            result.update(code=code[:4096], failed=not bool(code) or "error" in parameters)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write("Вернись в Mogg Launcher.".encode())

    try:
        with CallbackServer(("127.0.0.1", 0), Callback) as server:
            server.timeout = 0.4
            redirect = f"http://localhost:{server.server_port}"
            url = IDENTITY + "authorize?" + urllib.parse.urlencode({
                "client_id": client_id, "redirect_uri": redirect, "response_type": "code",
                "response_mode": "query", "scope": SCOPE, "state": state,
                "code_challenge": challenge, "code_challenge_method": "S256", "prompt": "select_account",
            })
            if not webbrowser.open(url):
                raise AccountError("Не удалось открыть браузер для входа Microsoft.")
            deadline = time.monotonic() + 180
            while not result and not cancel.is_set() and time.monotonic() < deadline:
                server.handle_request()
    except OSError:
        raise AccountError("Не удалось принять ответ Microsoft на этом компьютере.") from None
    if not result or result["failed"] or cancel.is_set():
        raise AccountError("Вход Microsoft отменён или время ожидания вышло.")
    return {"grant_type": "authorization_code", "code": result["code"],
            "code_verifier": verifier, "redirect_uri": redirect}


class Account:
    def __init__(self, path, client):
        self.path = Path(path)
        self.client_id = str(uuid.UUID(client)) if client else ""
        self._lock = threading.Lock()
        self._cancel = None
        self._session = None
        self._saved = self._load()
        self._message = ""

    def _load(self):
        if not self.client_id:
            return {}
        try:
            data = json.loads(_dpapi(self.path.read_bytes(), False))
            return data if data.get("client") == self.client_id else {}
        except (OSError, ValueError, AttributeError):
            return {}

    def _redeem(self, fields):
        identity = _request(IDENTITY + "token", {"client_id": self.client_id, "scope": SCOPE, **fields},
                            form=True, failure="Срок входа истёк или Microsoft отклонил запрос. Войди снова.")
        return identity, _exchange(identity, self.client_id)

    def _save(self, game, refresh):
        if not isinstance(refresh, str) or not refresh:
            raise AccountError("Microsoft не выдал разрешение на сохранение сеанса.")
        data = {"client": self.client_id, "refresh": refresh, "name": game["name"]}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="msa-", dir=self.path.parent) as temp:
            draft = Path(temp, "account.dpapi")
            draft.write_bytes(_dpapi(json.dumps(data).encode(), True))
            os.replace(draft, self.path)
        self._saved = data
        self._session = game

    def status(self):
        with self._lock:
            return {"available": bool(self.client_id), "busy": self._cancel is not None,
                    "name": self._saved.get("name", ""), "message": self._message}

    def start(self):
        with self._lock:
            if not self.client_id or self._cancel is not None:
                return
            cancel = self._cancel = threading.Event()
            self._message = PENDING

        def run():
            try:
                identity, game = self._redeem(_browser_code(cancel, self.client_id))
                with self._lock:
                    if not cancel.is_set():
                        self._save(game, identity.get("refresh_token"))
                        self._message = ""
            except (AccountError, OSError) as exc:
                with self._lock:
                    if not cancel.is_set():
                        self._message = str(exc) if isinstance(exc, AccountError) else "Не удалось сохранить вход Microsoft."
            finally:
                with self._lock:
                    self._cancel = None

        threading.Thread(target=run, daemon=True).start()

    def cancel(self):
        with self._lock:
            if self._cancel is not None:
                self._cancel.set()
            self._message = ""

    def disconnect(self):
        with self._lock:
            if self._cancel is not None:
                self._cancel.set()
            self.path.unlink(missing_ok=True)
            self._session = None
            self._saved = {}
            self._message = ""

    def credentials(self):
        with self._lock:
            if self._session and self._session["expires"] > time.monotonic() + 120:
                return self._session.copy()
            if not self._saved:
                raise AccountError("Подключи аккаунт Microsoft в настройках.")
            refresh = self._saved["refresh"]
        identity, game = self._redeem({"grant_type": "refresh_token", "refresh_token": refresh})
        with self._lock:
            if self._saved.get("refresh") != refresh:
                raise AccountError("Аккаунт Microsoft изменился. Запусти игру снова.")
            try:
                self._save(game, identity.get("refresh_token") or refresh)
            except OSError:
                raise AccountError("Не удалось обновить сохранённый вход Microsoft.") from None
            return game.copy()
