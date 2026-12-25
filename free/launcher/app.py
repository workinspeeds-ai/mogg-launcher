"""Окно лаунчера: HTML-интерфейс (папка ui/) + мост в Python через pywebview."""
import base64
import collections
import glob
import ctypes
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
import zipfile

import webview

from . import calls, coop, crash, discord_rpc, exit_update, gallery, loaders, mediakit, moggmenu, mods, optimize, packs, profiles, season, servers, skins, social, updater
from . import core as _core
from . import game_metrics
from . import microsoft_account
from .core import LAUNCHER_NAME, LAUNCHER_VERSION, Launcher, LauncherError, Task, offline_uuid
from .optimize import total_ram_mb

# внутри собранного .exe файлы лежат во временной папке sys._MEIPASS
UI_DIR = os.path.join(getattr(sys, "_MEIPASS", os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "ui")
SETTINGS_DIR = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), LAUNCHER_NAME)
SETTINGS_FILE = os.path.join(SETTINGS_DIR, "settings.json")
MIN_VERSION = "1.12.1"
LOADERS = ("vanilla", "fabric", "forge", "optifine", "forge-optifine")
DISCORD_APP_ID = "1556040307437609000"  # своё приложение можно указать в настройках
ICON_URL = "https://mogglauncher.fun/img/icon-512.png"  # значок для статуса в Discord — с нашего сайта
REVIEW_AFTER = 5 * 3600  # «Как вам наш лаунчер?» — после 5 часов в лаунчере
LOADER_NAMES = {"vanilla": "Vanilla", "fabric": "Fabric", "forge": "Forge", "optifine": "OptiFine",
                "forge-optifine": "Forge + OptiFine"}


def default_game_dir():
    d = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), ".mogglauncher")
    # Java и LWJGL плохо дружат с русскими буквами в пути — уводим игру в ASCII-папку
    return d if sys.platform != "win32" or d.isascii() else "C:\\MoggLauncher"


DEFAULTS = {
    "nickname": "Player",
    "microsoft_mode": False,
    "version": "",
    "loader": "vanilla",
    "ram_mb": 4096,
    "game_dir": default_game_dir(),
    "show_snapshots": False,
    "fabric_api": True,
    "hide_on_launch": True,
    "season_fx": True,  # снег в лаунчере во время новогоднего события
    "streamer": False,  # режим стримера: адреса серверов, переписка и консоль скрыты, в Discord без сервера
    "call_mic": "",       # звонки: микрофон (пусто — как в Windows)
    "call_out": "",       # звонки: наушники / динамики (пусто — как в Windows)
    "call_noise": True,   # звонки: шумоподавление (старая настройка, теперь call_ns)
    "call_ns": "rnn",     # звонки: шумоподавление off | basic | rnn (нейросеть RNNoise) | gtcrn (нейросеть GTCRN)
    "call_dnd": "quiet",  # статус «Не беспокоить»: quiet — звонят без звука, decline — звонки сразу отклоняются
    "java_path": "",
    "jvm_args": "",
    "optimize": None,  # None — ещё не решил, True/False — выбор игрока
    "farm": False,
    "servers": [],  # [{name, address}]
    "skin": None,  # {"file": "<sha256>.png", "model": "classic"|"slim"}
    "profiles": [],  # сборки, кроме «Основной»
    "active_profile": "main",
    "theme": "auto",
    "lang": "ru",
    "discord_app_id": "",  # пусто — встроенное приложение (статус в Discord включён всегда, выключить нельзя)
    "sounds": True,
    "sound_volume": 50,
}


LAUNCHER_TITLE = "Mogg Launcher"
APPDATA = os.environ.get("APPDATA", os.path.expanduser("~"))
OLD_SETTINGS_DIR = os.path.join(APPDATA, "EuroLauncher")  # лаунчер раньше назывался EuroLauncher
OLD_GAME_DIRS = {
    os.path.normcase("C:\\EuroLauncher"): "C:\\MoggLauncher",
    os.path.normcase(os.path.join(APPDATA, ".eurolauncher")): os.path.join(APPDATA, ".mogglauncher"),
}


def migrate_old_name():
    """Переезд со старого названия: папка настроек и папка игры переименовываются, ничего не теряется."""
    if os.path.isdir(OLD_SETTINGS_DIR) and not os.path.exists(SETTINGS_DIR):
        try:
            os.rename(OLD_SETTINGS_DIR, SETTINGS_DIR)
        except OSError:  # старый лаунчер ещё открыт — переносим хотя бы настройки
            old_file = os.path.join(OLD_SETTINGS_DIR, "settings.json")
            if os.path.isfile(old_file):
                os.makedirs(SETTINGS_DIR, exist_ok=True)
                shutil.copy2(old_file, SETTINGS_FILE)
    try:
        with open(SETTINGS_FILE, encoding="utf-8") as f:
            s = json.load(f)
    except (OSError, ValueError):
        s = {}
    old = s.get("game_dir") or next((d for d in ("C:\\EuroLauncher",) if os.path.isdir(d)), None)
    new = OLD_GAME_DIRS.get(os.path.normcase(old or ""))
    if not new:
        return
    if os.path.isdir(old) and not os.path.exists(new):
        try:
            os.rename(old, new)  # тот же диск — мгновенно, файлы не копируются
        except OSError:
            return  # папка занята (например, игра запущена) — остаёмся на старой, попробуем в следующий раз
    if os.path.isdir(new):
        s["game_dir"] = new
        os.makedirs(SETTINGS_DIR, exist_ok=True)
        with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(s, f, ensure_ascii=False, indent=2)


def system_lang():
    """Язык Windows: украинский → uk, русский / белорусский / казахский → ru, остальные → en."""
    try:
        if sys.platform != "win32":
            import locale
            lang = (locale.getlocale()[0] or os.environ.get("LANG", "en"))[:2].lower()
            return "uk" if lang == "uk" else "ru" if lang in ("ru", "be", "kk") else "en"
        lid = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF  # основной язык из LANGID
    except (AttributeError, OSError):
        return "ru"
    return {0x22: "uk", 0x19: "ru", 0x23: "ru", 0x3F: "ru"}.get(lid, "en")


def load_settings():
    try:
        migrate_old_name()
    except Exception:  # noqa: BLE001 — переезд не должен ломать запуск
        pass
    s = dict(DEFAULTS)
    try:
        with open(SETTINGS_FILE, encoding="utf-8") as f:
            s.update(json.load(f))
    except (OSError, ValueError):
        s["lang"] = system_lang()  # первый запуск — язык как у Windows (у старых игроков выбор не трогаем)
    s["loader"] = str(s.get("loader", "vanilla")).lower()
    if s["loader"] not in LOADERS:
        s["loader"] = "vanilla"
    return s


def open_path(path):
    os.makedirs(path, exist_ok=True)
    if sys.platform == "win32":
        os.startfile(path)
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", path])


class Api:
    """Всё, что тут без подчёркивания, доступно из JavaScript как pywebview.api.<имя>()."""

    def __init__(self):
        self._window = None
        from .music import Music
        from .mini_window import MiniWindow
        self._music = Music(self._emit)
        self._mini_window = MiniWindow()
        self._s = load_settings()
        self._microsoft = self._microsoft_account()
        self._busy = False   # идёт подготовка к запуску
        self._games = {}     # открытые Minecraft: gid -> данные
        self._crash_reports = collections.OrderedDict()
        self._started = int(time.time())
        self._presence = discord_rpc.Presence(self._s.get("discord_app_id") or DISCORD_APP_ID)
        self._presence.enabled = True  # статус в Discord — всегда (старая настройка discord_rpc больше не действует)
        self._presence_update()
        self._buf = []
        self._lock = threading.Lock()
        self._last_progress = 0.0
        threading.Thread(target=self._flush_loop, daemon=True).start()
        # друзья: вход через сайт, заявки, статус «где играю»
        self._social = social.Social(self._s, self._save, self._emit, lambda: list(self._games.values()),
                                     ava_dir=os.path.join(SETTINGS_DIR, "avatars"), setup=getattr(self, "_setup_social", None))
        if sys.platform == "win32":
            from .quick_reply import QuickReplies
            self._social.quick_replies = QuickReplies(self._social, lambda: self._window)
        # совместная игра: мой мир для друзей и «двери» в миры друзей
        self._coop_host = coop.Host(self._social._req, self._log, self._emit, pack_fn=self._coop_pack)
        self._coop_guest = coop.Guest(self._social._req, self._log)
        self._coop_gid = None
        self._coop_invites = coop.Invites(self._social._req, self._emit, lambda: self._social.status()["linked"])
        # звонки друзьям (голос и демонстрация экрана) — со сквозным шифрованием данных соединения
        self._calls = calls.Calls(self._social, self._emit, _hwnd)
        self._ping = {"at": 0, "ms": None}
        self._social.coop_doors = self._coop_guest.local_addresses
        threading.Thread(target=self._prefetch_authlib, daemon=True).start()
        # отзыв: после 5 часов в лаунчере (с игрой или без, онлайн или офлайн) — спросим при следующем запуске
        rv = self._s.setdefault("review", {})
        if not self._s.get("device_id"):
            self._s["device_id"] = secrets.token_urlsafe(24)
        self._review_ask = rv.get("state") not in ("done", "never") and self._s.get("usage_sec", 0) >= rv.get("next_at", REVIEW_AFTER)
        threading.Thread(target=self._usage_loop, daemon=True).start()
        if not self._s.get("usage_seeded"):
            threading.Thread(target=self._usage_seed, daemon=True).start()

    LOG_TIME = re.compile(rb"^\[(?:[^\]]*?\s)?(\d{1,2}):(\d{2}):(\d{2})")
    LOG_NAME = re.compile(r"^(latest\.log|\d{4}-\d{2}-\d{2}-\d+\.log\.gz)$")

    def _played_from_logs(self):
        """Сколько уже наиграно до появления счётчика (лаунчеры до 2.12 время не считали): по журналам игры —
        в каждом время первой и последней строки. Все сборки; одна игра — не больше 12 часов."""
        import gzip
        root = Launcher(self._s["game_dir"]).root
        dirs = [os.path.join(root, "logs")]
        pdir = os.path.join(root, "profiles")
        if os.path.isdir(pdir):
            dirs += [os.path.join(pdir, p, "logs") for p in os.listdir(pdir)]
        total = 0
        for d in dirs:
            try:
                names = [n for n in os.listdir(d) if self.LOG_NAME.match(n)][:3000]
            except OSError:
                continue
            for n in names:
                try:
                    opener = gzip.open if n.endswith(".gz") else open
                    with opener(os.path.join(d, n), "rb") as f:
                        lines = f.read(30_000_000).splitlines()
                except (OSError, EOFError):
                    continue
                first = next((m for m in (self.LOG_TIME.match(x) for x in lines[:50]) if m), None)
                last = next((m for m in (self.LOG_TIME.match(x) for x in reversed(lines)) if m), None)
                if not first or not last:
                    continue
                sec = lambda m: int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))  # noqa: E731
                dur = sec(last) - sec(first)
                if dur < 0:
                    dur += 86400  # игра шла через полночь
                total += min(dur, 12 * 3600)
        return total

    def _usage_seed(self):
        """Один раз: время из старых версий (журналы игры) — чтобы после обновления счётчик не начинался с нуля."""
        try:
            played = self._played_from_logs()
        except Exception:  # noqa: BLE001
            played = 0
        self._s["usage_sec"] = max(self._s.get("usage_sec", 0), played)
        self._s["usage_seeded"] = True
        self._save()
        self._log(f"Время в лаунчере: {self._s['usage_sec'] // 60} мин (по журналам игры — {played // 60} мин)")
        self._review_recheck()

    def _review_recheck(self):
        """Набралось 5 часов (журналы, время с сайта) — спросим про отзыв уже в этот запуск."""
        rv = self._s.get("review") or {}
        if not self._review_ask and rv.get("state") not in ("done", "never") and \
                self._s.get("usage_sec", 0) >= rv.get("next_at", REVIEW_AFTER) and not rv.get("asked_now"):
            self._review_ask = True
            self._emit("review_ask", {})

    def _usage_loop(self):
        """Сколько лаунчер открыт (вместе с игрой) — для вопроса «Как вам наш лаунчер?». И досылаем отзыв, если не ушёл."""
        n = 0
        while True:
            time.sleep(60)
            # наиграно по данным сайта (для вошедших в аккаунт) — тоже не теряем
            self._s["usage_sec"] = max(self._s.get("usage_sec", 0) + 60, int(self._s.get("server_play_sec") or 0))
            n += 1
            if n % 5 == 0:
                self._review_recheck()
            if n % 5 == 0:
                self._save()
            pend = (self._s.get("review") or {}).get("pending")
            if pend and n % 10 == 1:
                self._review_post(pend)

    def _prefetch_authlib(self):
        """authlib-injector нужен для совместной игры — скачиваем заранее, в фоне (если его ещё нет)."""
        time.sleep(20)
        try:
            cache = os.path.join(Launcher(self._s["game_dir"]).root, "cache")
            if not skins.cached_authlib(cache):
                skins.authlib_jar(cache)
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------ события в JS
    def _emit(self, kind, data=None):
        if self._window:
            try:
                self._window.evaluate_js(f"window.__ev && window.__ev({json.dumps({'type': kind, 'data': data})})")
            except Exception:  # noqa: BLE001
                pass

    def _log(self, line, src="launcher"):
        with self._lock:
            self._buf.append([src, line])

    def _flush_loop(self):
        while True:
            time.sleep(0.2)
            with self._lock:
                buf, self._buf = self._buf[-1500:], []
            if buf:
                self._emit("log", buf)

    def _progress(self, stage, done, total):
        now = time.time()
        if done in (0, total) or now - self._last_progress > 0.06:
            self._last_progress = now
            self._emit("progress", {"stage": stage, "done": done, "total": total, "bytes": _core.BYTES[0]})

    def _launcher(self):
        return Launcher(self._s["game_dir"], log=self._log, progress=self._progress)

    # ------------------------------------------------ окно
    def music_lyrics(self, generation):
        return self._music.lyrics(generation)

    def music_watch(self):
        return self._music.watch()

    def music_control(self, generation, action):
        return self._music.command(generation, action)

    def mini_mode(self, enabled):
        return self._mini_window.set(self._window, enabled)

    def minimize(self):
        self._window.minimize()

    def toggle_maximize(self):
        w = self._window
        if sys.platform != "win32":
            if getattr(self, "_maximized", False):
                w.restore()
                self._maximized = False
            else:
                w.maximize()
                self._maximized = True
            return
        if _is_zoomed():
            w.restore()
        else:
            w.maximize()

    def close(self):
        self._music.close()
        if self._microsoft:
            self._microsoft.cancel()
        self._social.files.reset()
        self._save()
        for cid in list(self._calls.peer):  # закрыли лаунчер во время звонка — кладём трубку сразу
            try:
                self._calls.end(cid)
            except Exception:  # noqa: BLE001
                pass
        try:
            self._social.stop()  # друзья сразу увидят «не в сети»
        except Exception:  # noqa: BLE001
            pass
        self._window.destroy()

    def open_url(self, url):
        if re.match(r"^https://[\w.-]+(/.*)?$", url):
            webbrowser.open(url)

    # ------------------------------------------------ данные
    def _microsoft_account(self):
        client = os.environ.get("MOGG_MICROSOFT_CLIENT_ID")
        if not client:
            config = os.path.join(os.path.dirname(UI_DIR), "microsoft-client.json")
            try:
                with open(config, encoding="utf-8-sig") as file:
                    client = json.load(file).get("client_id")
            except (OSError, ValueError, AttributeError):
                client = None
        try:
            return microsoft_account.Account(os.path.join(SETTINGS_DIR, "microsoft.dpapi"),
                                             client)
        except (ValueError, AttributeError):
            return microsoft_account.Account(os.path.join(SETTINGS_DIR, "microsoft.dpapi"), None)

    def microsoft_status(self):
        if not self._microsoft:
            return {"available": False}
        return {**self._microsoft.status(), "active": self._s.get("microsoft_mode") is True}

    def microsoft_sign_in(self):
        if self._microsoft and not self._busy:
            self._microsoft.start()
        return self.microsoft_status()

    def microsoft_cancel(self):
        if self._microsoft:
            self._microsoft.cancel()
        return self.microsoft_status()

    def microsoft_use(self, active):
        if self._microsoft and not self._busy:
            self._s["microsoft_mode"] = active is True and bool(self._microsoft.status()["name"])
            self._save()
        return self.microsoft_status()

    def microsoft_disconnect(self):
        if self._microsoft and not self._busy:
            try:
                self._microsoft.disconnect()
            except OSError:
                return {**self.microsoft_status(), "message": "Не удалось удалить сохранённый вход Microsoft."}
            return self.microsoft_use(False)
        return self.microsoft_status()

    def init(self):
        total = total_ram_mb()
        # первый запуск после установщика — один раз подскажем, откуда теперь запускать лаунчер
        first_install = _installed() and not self._s.get("install_hint_shown")
        if first_install:
            self._s["install_hint_shown"] = True
            self._save()
        season.refresh_async()  # идёт ли сезонное событие — спросим сайт в фоне (UI переспросит через season())
        # «Что нового»: лаунчер обновился с прошлого запуска — покажем, что изменилось (самый первый запуск — нет)
        prev = self._s.get("seen_version")
        if prev != LAUNCHER_VERSION:
            if prev and _vkey(prev) < _vkey(LAUNCHER_VERSION):
                self._s.setdefault("news_pending", prev)
            elif not prev and (self._s.get("usage_sec") or 0) > 600:  # обновился со старой версии, где этого ещё не было
                self._s["news_pending"] = ""
            self._s["seen_version"] = LAUNCHER_VERSION
            self._save()
        return {"settings": self._s, "ram_total": total, "ram_max": max(2048, total - 1024),
                "version": LAUNCHER_VERSION, "first_install": first_install, "season": season.current(),
                "news_from": self._s.get("news_pending")}

    def news_seen(self, version):
        if version == LAUNCHER_VERSION and "news_pending" in self._s:
            del self._s["news_pending"]
            self._save()

    def whats_new(self, since=None, limit=3):
        """Записи «Что нового» с сайта (те же, что на странице «Обновления»): новее since, не новее этой версии."""
        try:
            st, raw = self._social._http.request("GET", "/updates.json", None, {"User-Agent": social.UA}, 8)
            items = json.loads(raw.decode()) if st == 200 else []
        except Exception:  # noqa: BLE001
            items = []
        return self._news_items(items, since, limit)

    def _news_items(self, items, since, limit):
        if not isinstance(items, list):
            items = []
        try:
            with open(os.path.join(os.path.dirname(UI_DIR), "release-notes.json"), encoding="utf-8-sig") as source:
                local = json.load(source)
        except (OSError, ValueError):
            local = None
        if isinstance(local, dict) and not any(isinstance(item, dict) and item.get("version") == local.get("version") for item in items):
            items = [local, *items]
        fallback = [{'version': '2.19.17', 'date': '2026-12-23', 'title': {'ru': 'Плавная прокрутка, фоны и уведомления', 'uk': 'Плавне гортання, фони та сповіщення', 'en': 'Smoother scrolling, backgrounds and notifications'}, 'items': [{'id': 'free-21917-versions', 't': 'better', 'ru': 'Быстрая прокрутка списка версий стала плавнее. Строки больше не анимируются по отдельности.', 'uk': 'Швидке гортання списку версій стало плавнішим. Рядки більше не анімуються окремо.', 'en': 'Fast scrolling in the version list is smoother. Rows no longer animate individually.'}, {'id': 'free-21917-menus', 't': 'fix', 'ru': 'В Minecraft 26.4.1 с Fabric можно менять фон главного меню нажатием на миниатюру. Игра запомнит выбор.', 'uk': 'У Minecraft 26.4.1 з Fabric натисни на мініатюру, щоб змінити тло головного меню. Гра запам’ятає вибір.', 'en': 'Click a thumbnail to change the title screen background in Minecraft 26.4.1 with Fabric. Your choice is saved.'}, {'id': 'free-21917-receipt', 't': 'new', 'ru': 'После успешного автообновления Windows покажет уведомление с установленной версией.', 'uk': 'Після успішного автооновлення Windows покаже сповіщення з установленою версією.', 'en': 'Windows shows a notification with the installed version after a successful automatic update.'}]}, {'date': '2026-12-20', 'version': '2.19.16', 'title': {'ru': 'Друзья в сети', 'uk': 'Друзі в мережі', 'en': 'Friends online'}, 'items': [{'id': 'free-pulse-21916', 't': 'fix', 'ru': 'Лаунчер проверяет статус друзей каждые 3 секунды, в том числе во время звонка. Статус на сайте работает отдельно.', 'uk': 'Лаунчер перевіряє статус друзів кожні 3 секунди, зокрема під час дзвінка. Статус на сайті працює окремо.', 'en': 'The launcher checks friend status every 3 seconds, including during calls. Website presence is separate.'}, {'id': 'free-profiles-21916', 't': 'new', 'ru': 'На сайте открой профиль друга, чтобы увидеть дату регистрации и последний визит. Нажми на свою аватарку, чтобы выбрать новое фото.', 'uk': 'На сайті відкрий профіль друга, щоб побачити дату реєстрації й останній візит. Натисни на власну аватарку, щоб вибрати нове фото.', 'en': 'Open a friend’s profile on the website to see when they joined and last visited. Click your avatar to choose a new photo.'}]}, {'date': '2026-12-20', 'version': '2.19.15', 'title': {'ru': 'Курсор в плеере', 'uk': 'Курсор у плеєрі', 'en': 'Player cursor'}, 'items': [{'id': 'free-player-hover-21915', 't': 'fix', 'ru': 'При наведении на плеер курсор остаётся обычной стрелкой. Всплывающая подпись с названием трека больше не закрывает текст песни и шкалу времени.', 'uk': 'Коли наводиш курсор на плеєр, він залишається звичайною стрілкою. Спливна підказка з назвою треку більше не закриває текст пісні та шкалу часу.', 'en': 'The player now uses the standard arrow cursor. The track tooltip no longer covers the lyrics or the progress bar.'}]}, {'date': '2026-12-20', 'version': '2.19.14', 'title': {'ru': 'Друзья на сайте и управление музыкой', 'uk': 'Друзі на сайті та керування музикою', 'en': 'Friends on the website and playback controls'}, 'items': [{'id': 'free-friends-web-21914', 't': 'new', 'ru': 'Во вкладке «Друзья» в личном кабинете на сайте можно искать игроков с первой буквы или цифры ника, отправлять и принимать заявки. Список друзей общий с лаунчером.', 'uk': 'На вкладці «Друзі» в особистому кабінеті на сайті можна шукати гравців з першої літери або цифри ніка, надсилати та приймати заявки. Список друзів спільний із лаунчером.', 'en': 'Open Friends in your account on the website to search by the first letter or digit of a nickname and send or accept requests. Your friends list is shared with the launcher.'}, {'id': 'free-music-buttons-21914', 't': 'better', 'ru': 'Переключайте треки, ставьте музыку на паузу и продолжайте воспроизведение прямо в раскрытой карточке плеера.', 'uk': 'Перемикайте треки, ставте музику на паузу й продовжуйте відтворення в розгорнутій картці плеєра.', 'en': 'Skip tracks, pause and resume playback directly in the expanded player.'}]}, {'date': '2026-12-20', 'version': '2.19.13', 'title': {'ru': 'Карточка трека', 'uk': 'Картка треку', 'en': 'Now playing card'}, 'items': [{'id': 'free-music-card-21913', 't': 'new', 'ru': 'Дважды нажмите на плеер, чтобы раскрыть карточку трека. Фон подстраивается под обложку. Повторный двойной клик или Esc свернёт карточку.', 'uk': 'Двічі натисніть на плеєр, щоб розгорнути картку треку. Фон підлаштовується під обкладинку. Ще один подвійний клік або Esc згорне картку.', 'en': 'Double-click the player to expand the track card. The background adapts to the cover art. Double-click again or press Esc to collapse it.'}, {'id': 'free-music-artists-21913', 't': 'fix', 'ru': 'Плеер показывает всех исполнителей, которых передаёт музыкальное приложение. Длинный список сокращается многоточием.', 'uk': 'Плеєр показує всіх виконавців, яких передає музичний застосунок. Довгий список скорочується трикрапкою.', 'en': 'The player shows all artists reported by the music app. Long lists end with an ellipsis.'}]}, {'date': '2026-12-20', 'version': '2.19.12', 'title': {'ru': 'Единая линия под текстом песни', 'uk': 'Суцільна лінія під текстом пісні', 'en': 'Continuous lyrics progress'}, 'items': [{'id': 'free-lyrics-line-21912', 't': 'better', 'ru': 'Линия плавно тянется от начала строки до текущего слова, проходя и через пробелы. При переносе текста пройденная часть остаётся подсвеченной.', 'uk': 'Лінія плавно тягнеться від початку рядка до поточного слова, проходячи й через пробіли. Після переносу тексту пройдена частина залишається підсвіченою.', 'en': 'The line now follows the lyrics smoothly across words and spaces. When the text wraps, the completed part stays highlighted.'}]}, {'date': '2026-12-20', 'version': '2.19.11', 'title': {'ru': 'Что нового после обновления', 'uk': 'Що нового після оновлення', 'en': 'What’s new after updating'}, 'items': [{'id': 'free-news-21911', 't': 'fix', 'ru': 'Вернули список пропущенных обновлений. Если сайт недоступен, лаунчер покажет сохранённые описания из сборки.', 'uk': 'Повернули список пропущених оновлень. Якщо сайт недоступний, лаунчер покаже описи зі збірки.', 'en': 'Restored the list of missed releases. When the website is unavailable, the launcher shows the bundled notes.'}, {'id': 'free-setup-21911', 't': 'better', 'ru': 'В установщиках Free и Invite для Windows кнопки и надписи плавно увеличиваются при наведении и сохраняют свой цвет.', 'uk': 'В інсталяторах Free та Invite для Windows кнопки й написи плавно збільшуються при наведенні та зберігають свій колір.', 'en': 'In the Free and Invite Windows installers, buttons and labels grow smoothly on hover without changing color.'}]}, {'date': '2026-12-20', 'version': '2.19.10', 'title': {'ru': 'Уведомление об обновлении', 'uk': 'Сповіщення про оновлення', 'en': 'Update notification'}, 'items': [{'id': 'free-21910-01', 't': 'new', 'ru': 'Пока лаунчер открыт, он проверяет обновления раз в минуту. Нажми на плашку внизу, чтобы узнать, как установить новую версию.', 'uk': 'Поки лаунчер відкритий, він перевіряє оновлення щохвилини. Натисни на сповіщення внизу, щоб дізнатися, як встановити нову версію.', 'en': 'The launcher checks for updates every minute while open. Click the banner at the bottom for installation instructions.'}]}, {'date': '2026-12-20', 'version': '2.19.9', 'title': {'ru': 'Подсветка слов в плеере', 'uk': 'Підсвічування слів у плеєрі', 'en': 'Karaoke in the player'}, 'items': [{'id': 'free-2199-01', 't': 'new', 'ru': 'Нажми на обложку, чтобы увидеть текст без лишних вопросов. Линия движется вместе со словами. Если в песне размечены только строки, время каждого слова рассчитывается приблизительно.', 'uk': 'Натисни на обкладинку, щоб побачити текст без зайвих запитань. Лінія рухається разом зі словами. Якщо в пісні позначено лише рядки, час кожного слова розраховується приблизно.', 'en': 'Click the cover to show lyrics in one step. The line follows the words. When only line timestamps are available, word timing is estimated.'}]}, {'date': '2026-12-20', 'version': '2.19.7', 'title': {'ru': 'Текст песни', 'uk': 'Текст пісні', 'en': 'Synced lyrics'}, 'items': [{'id': 'free-2197-01', 't': 'new', 'ru': 'В плеере появился текст текущей песни. Для поиска в LRCLIB используются название и исполнитель.', 'uk': 'У плеєрі з’явився текст поточної пісні. Для пошуку в LRCLIB використовуються назва та виконавець.', 'en': 'See lyrics in the media player. Lookup uses the track title and artist on LRCLIB.'}]}, {'date': '2026-12-20', 'version': '2.19.6', 'title': {'ru': 'Проверка обновлений', 'uk': 'Перевірка оновлень', 'en': 'Update verification'}, 'items': [{'id': 'free-2196-01', 't': 'better', 'ru': 'Новая версия для Windows проверяет подпись пакета перед установкой обновления.', 'uk': 'Нова версія для Windows перевіряє підпис пакета перед встановленням оновлення.', 'en': 'The new Windows launcher verifies the package signature before updating.'}]}, {'date': '2026-12-19', 'version': '2.19.4', 'title': {'ru': 'Плавное открытие списка игр', 'uk': 'Плавне відкриття списку ігор', 'en': 'Smoother running game panel'}, 'items': [{'id': 'free-panel-2194', 't': 'fix', 'ru': 'При запуске и закрытии Minecraft панель открытых игр плавно сдвигает чат и остальные блоки. Убрали резкий скачок в начале анимации.', 'uk': 'Під час запуску й закриття Minecraft панель відкритих ігор плавно зсуває чат та інші блоки. Прибрали різкий стрибок на початку анімації.', 'en': 'The running game panel now moves the chat and other sections smoothly when Minecraft starts or closes. Fixed the sudden jump at the start of the animation.'}, {'id': 'free-counter-2194', 't': 'better', 'ru': 'Счётчик открытых окон обновляется только при изменении их числа. Во время анимации лаунчер реже пересчитывает расположение элементов.', 'uk': 'Лічильник відкритих вікон оновлюється лише при зміні їх кількості. Під час анімації лаунчер рідше перераховує розташування елементів.', 'en': 'The open window counter updates only when the count changes. The launcher recalculates the page layout less often during the animation.'}]}, {'date': '2026-12-19', 'version': '2.19.2', 'title': {'ru': 'Плавность интерфейса и мини-режим', 'uk': 'Плавність інтерфейсу та міні-режим', 'en': 'Smoother animation and mini mode'}, 'items': [{'id': 'free-motion-0-2192', 't': 'fix', 'ru': 'Дракон и частицы теперь следуют частоте обновления экрана. Убрали неравномерный пропуск кадров на мониторах 144 и 165 Гц.', 'uk': 'Дракон і частинки тепер рухаються в ритмі оновлення екрана. Усунули нерівномірний пропуск кадрів на моніторах 144 і 165 Гц.', 'en': 'The dragon and particles follow the display refresh cycle, removing uneven frame skips on 144 Hz and 165 Hz monitors.'}, {'id': 'free-motion-1-2192', 't': 'better', 'ru': 'Вверху справа появилась подпись «Мини-режим». Нажми, чтобы открыть компактное окно с друзьями и помощником. Кнопка «Обычное окно» вернёт прежний размер.', 'uk': 'Угорі праворуч тепер видно «Міні-режим». Відкрий компактне вікно з друзями й помічником. «Звичайне вікно» поверне попередній розмір.', 'en': 'Use Mini mode in the top right for a compact window with friends and the assistant. Full window restores your previous size.'}, {'id': 'free-motion-2-2192', 't': 'better', 'ru': 'Скрытые рамки карточек и индикаторы больше не тратят ресурсы на анимацию.', 'uk': 'Приховані рамки карток та індикатори більше не витрачають ресурси на анімацію.', 'en': 'Hidden card borders and indicators no longer animate in the background.'}, {'id': 'free-scroll-2192', 't': 'better', 'ru': 'Упростили отрисовку при быстрой прокрутке главной и других вкладок. Пока читаешь «Что нового», фон ставится на паузу.', 'uk': 'Полегшили відображення під час швидкого прокручування головної та інших вкладок. Поки читаєш «Що нового», фон зупиняється.', 'en': 'Reduced rendering work when scrolling the home screen and other tabs. Background effects pause while you read What’s New.'}]}, {'date': '2026-12-19', 'version': '2.19.1', 'title': {'ru': 'Профили игроков в друзьях и чатах', 'uk': 'Профілі гравців у друзях і чатах', 'en': 'Player profiles in Friends and chats'}, 'items': [{'id': 'free-profile-0-2191', 't': 'new', 'ru': 'Нажми «Посмотреть профиль» рядом с ником в друзьях, заявках или поиске. Глазок в личном чате открывает карточку по центру. Черновик сообщения сохраняется.', 'uk': 'Натисни «Переглянути профіль» біля ніка у друзях, заявках або пошуку. Значок ока в особистому чаті відкриває картку по центру. Чернетка зберігається.', 'en': 'Select View profile beside a name in Friends, requests or search. The eye in a direct chat opens the profile in the center without losing your draft.'}, {'id': 'free-profile-1-2191', 't': 'new', 'ru': 'В «Моём профиле» можно открыть полную карточку для поиска. По умолчанию подробности видны только друзьям. Переписка доступна после принятия заявки.', 'uk': 'У своєму профілі можна відкрити повну картку для пошуку. За замовчуванням подробиці бачать лише друзі. Листування доступне після прийняття заявки.', 'en': 'You can now share full profile details in search from My profile. Details stay friends-only by default. Messaging opens after the friend request is accepted.'}, {'id': 'free-profile-2-2191', 't': 'better', 'ru': 'На Linux и macOS теперь доступны общие профили Free и Invite, поиск по нику и @имени и перевод чатов с подтверждением. Управление Spotify и Яндекс Музыкой доступно на Windows.', 'uk': 'У Linux і macOS тепер доступні спільні профілі Free та Invite, пошук за ніком і @іменем та переклад чатів із підтвердженням. Керування Spotify і Яндекс Музикою доступне у Windows.', 'en': 'Linux and macOS now include shared Free and Invite profiles, nickname and @username search and chat translation with confirmation. Spotify and Yandex Music controls are available on Windows.'}, {'id': 'free-profile-3-2191', 't': 'better', 'ru': 'Дракон и частицы фона обновляются до 120 кадров/с. Видимое окно лаунчера сохраняет анимацию, даже если ты переключился в игру на другом мониторе.', 'uk': 'Дракон і частинки тла оновлюються до 120 кадрів/с. Анімація у видимому вікні триває, навіть коли гра на іншому моніторі у фокусі.', 'en': 'The dragon and background particles now animate at up to 120 FPS. A visible launcher keeps animating while you play on another display.'}]}, {'date': '2026-12-18', 'version': '2.19.0', 'title': {'ru': 'Профили, музыка и мини-режим', 'uk': 'Профілі, музика та міні-режим', 'en': 'Profiles, music and mini mode'}, 'items': [{'t': 'new', 'id': 'free-profile-2190', 'ru': 'Общие профили Free и Invite. Во вкладке «Друзья» настрой аватар, обложку, описание, оформление и видимость профиля. Одно @имя принадлежит только одному аккаунту.', 'uk': 'Спільні профілі Free та Invite. У вкладці «Друзі» налаштуй аватар, обкладинку, опис, оформлення та видимість профілю. Одне @ім’я належить лише одному акаунту.', 'en': 'Free and Invite share profiles. In Friends, customize your avatar, cover, bio, theme and visibility. Each @username belongs to one account.'}, {'t': 'new', 'id': 'free-lookup-2190', 'ru': 'В «Друзьях» введи ник с сайта или @юзернейм. Перед отправкой заявки проверь найденного игрока.', 'uk': 'У «Друзях» введи нік із сайту або @ім’я. Перед надсиланням запиту перевір знайденого гравця.', 'en': 'Find friends by their website nickname or @username and check the match before sending a request.'}, {'t': 'new', 'id': 'free-music-2190', 'ru': 'На Windows при воспроизведении в приложении Spotify или Яндекс Музыки рядом с кнопкой «Играть» появится плеер. Переключай треки и ставь музыку на паузу прямо в Mogg.', 'uk': 'У Windows під час відтворення в застосунку Spotify або Яндекс Музики біля кнопки «Грати» з’явиться плеєр. Перемикай треки й став музику на паузу в Mogg.', 'en': 'On Windows, a player appears next to Play when the Spotify or Yandex Music desktop app plays music. Pause, resume and skip tracks in Mogg.'}, {'t': 'new', 'id': 'free-translate-2190', 'ru': 'Переводи отдельные сообщения или загруженную переписку на язык системы. Текст отправляется в Gemini только после подтверждения. Оригиналы остаются в чате.', 'uk': 'Перекладай окремі повідомлення чи завантажене листування мовою системи. Текст надсилається до Gemini лише після підтвердження. Оригінали залишаються в чаті.', 'en': 'Translate one message or the loaded conversation into your system language. Only confirmed translations send text to Gemini. Original messages stay in the chat.'}, {'t': 'new', 'id': 'free-youtube-2190', 'ru': 'Открывай видео YouTube прямо в чате. Если автор ограничил просмотр, можно перейти на YouTube.', 'uk': 'Відкривай відео YouTube просто в чаті. Якщо автор обмежив перегляд, можна перейти на YouTube.', 'en': 'Play YouTube videos inside the chat. Open them on YouTube if embedding is restricted.'}, {'t': 'new', 'id': 'free-mini-2190', 'ru': 'Нажми значок окна рядом с кнопкой сворачивания. В мини-режиме доступны друзья, переписка, помощник и запуск игры. Повторное нажатие вернёт прежний размер окна.', 'uk': 'Натисни значок вікна біля кнопки згортання. У міні-режимі доступні друзі, листування, помічник і запуск гри. Повторне натискання поверне попередній розмір вікна.', 'en': 'Click the window icon next to Minimize to switch to a compact view with friends, chats, the assistant and Play. Click again to restore your window.'}]}, {'date': '2026-12-16', 'version': '2.18.0', 'title': {'ru': 'Карточки ссылок, форматирование и быстрые ответы', 'uk': 'Картки посилань, форматування й швидкі відповіді', 'en': 'Link previews, formatting and quick replies'}, 'items': [{'t': 'new', 'id': 'free-link-2180', 'ru': 'Отправляй HTTPS-ссылки с карточкой сайта. Заголовок, описание и миниатюра загружаются у отправителя, если сайт их предоставляет. Перед отправкой карточку можно отключить.', 'uk': 'Надсилай HTTPS-посилання з карткою сайту. Заголовок, опис і мініатюра завантажуються у відправника, якщо сайт їх надає. Перед надсиланням картку можна вимкнути.', 'en': 'Share HTTPS links with a site card. The sender loads the title, description and thumbnail when available. You can turn the preview off before sending.'}, {'t': 'new', 'id': 'free-format-2180', 'ru': 'Выдели текст и нажми Tt в чате. Доступны жирный текст, курсив, зачёркивание, списки, цитаты, ссылки, код и скрытый текст. Shift+Enter добавляет строку.', 'uk': 'Виділи текст і натисни Tt у чаті. Доступні жирний текст, курсив, закреслення, списки, цитати, посилання, код і прихований текст. Shift+Enter додає рядок.', 'en': 'Select text and click Tt in chat for bold, italics, strikethrough, lists, quotes, links, code and spoilers. Shift+Enter adds a line.'}, {'t': 'new', 'id': 'free-reply-2180', 'ru': 'На Windows можно ответить другу прямо из всплывающего уведомления, пока лаунчер свёрнут. Ответ защищён сквозным шифрованием.', 'uk': 'У Windows можна відповісти другу прямо зі сповіщення, поки лаунчер згорнутий. Відповідь захищена наскрізним шифруванням.', 'en': 'On Windows, reply to a friend from the notification while the launcher is minimized. Replies use end-to-end encryption.'}, {'t': 'new', 'id': 'free-sessions-2180', 'ru': 'В разделе «Друзья» открой «Сеансы лаунчера». Посмотри устройства, время входа и последнюю активность. Заверши незнакомый сеанс, сохранив вход на этом компьютере.', 'uk': 'У розділі «Друзі» відкрий сеанси лаунчера. Переглядай пристрої, час входу й останню активність. Заверши незнайомий сеанс, залишаючись на цьому комп’ютері.', 'en': 'Open launcher sessions under Friends to see devices, sign-in times and recent activity. Sign out another computer without leaving your current session.'}]}, {'date': '2026-12-16', 'version': '2.17.0', 'title': {'ru': 'Видеозвонки, избранное и таймеры', 'uk': 'Відеодзвінки, обране й таймери', 'en': 'Video calls, favorites and timers'}, 'items': [{'t': 'new', 'id': 'free-saved-2170', 'ru': 'Сохраняй сообщения, фотографии и файлы в «Избранном». Заметки и файлы зашифрованы на этом ПК и доступны текущему аккаунту.', 'uk': 'Зберігай повідомлення, фотографії та файли в «Обраному». Нотатки й файли зашифровані на цьому ПК і доступні поточному акаунту.', 'en': 'Save messages, photos and files to Favorites. Notes and files are encrypted on this PC for the current account.'}, {'t': 'new', 'id': 'free-search-2170', 'ru': 'Ищи сообщения в чате по словам и дате. Поиск по старой переписке идёт на устройстве.', 'uk': 'Шукай повідомлення в чаті за словами й датою. Пошук у давньому листуванні відбувається на пристрої.', 'en': 'Search chat history by keyword or date. The search runs on your device.'}, {'t': 'new', 'id': 'free-schedule-2170', 'ru': 'Набери текст и нажми на часы, чтобы выбрать дату и время отправки. После подтверждения сервера лаунчер можно закрыть.', 'uk': 'Введи текст і натисни на годинник, щоб вибрати дату й час надсилання. Після підтвердження сервера лаунчер можна закрити.', 'en': 'Type a message and use the clock to schedule it. Once the server confirms, you can close Mogg.'}, {'t': 'new', 'id': 'free-video-2170', 'ru': 'Во время звонка можно выбрать камеру, проверить изображение и включить видео. Камера и демонстрация экрана работают по очереди.', 'uk': 'Під час дзвінка можна вибрати камеру, перевірити зображення й увімкнути відео. Камера й показ екрана працюють по черзі.', 'en': 'Choose a camera, preview it and enable video during a call. Switch between your camera and screen sharing.'}, {'t': 'better', 'id': 'free-outbox-2170', 'ru': 'При потере связи текстовые сообщения остаются в зашифрованной очереди. После подключения Mogg повторяет отправку по порядку.', 'uk': 'У разі втрати зв’язку текстові повідомлення залишаються в зашифрованій черзі. Після підключення Mogg повторює надсилання за порядком.', 'en': 'When offline, texts stay in an encrypted queue. Mogg sends them in order after reconnecting.'}, {'t': 'new', 'id': 'free-vanish-2170', 'ru': 'Выбирай срок от минуты до 30 дней для одного сообщения или своих следующих сообщений в чате.', 'uk': 'Вибирай термін від хвилини до 30 днів для одного повідомлення або своїх наступних повідомлень у чаті.', 'en': 'Set a lifetime of one minute to 30 days for one message or all your new messages in a chat.'}, {'t': 'new', 'id': 'free-quote-2170', 'ru': 'Выдели фразу и нажми правой кнопкой мыши, чтобы ответить на неё.', 'uk': 'Виділи фразу й натисни правою кнопкою миші, щоб відповісти на неї.', 'en': 'Select a phrase and right-click to quote it in your reply.'}, {'t': 'better', 'id': 'free-resume-2170', 'ru': 'Скачивание вложений продолжается с последнего полного блока после обрыва связи или повторного запуска лаунчера.', 'uk': 'Завантаження вкладень продовжується з останнього повного блоку після розриву зв’язку або перезапуску лаунчера.', 'en': 'Attachment downloads resume at the last complete chunk after a network interruption or launcher restart.'}]}, {'date': '2026-12-14', 'version': '2.16.15', 'title': {'ru': 'Переключение гарнитуры и общение с ИИ', 'uk': 'Перемикання гарнітури й спілкування з ШІ', 'en': 'Headset switching and AI conversations'}, 'items': [{'t': 'new', 'id': 'free-devices-21615', 'ru': 'Подключи микрофон или наушники, пока открыт лаунчер. Выбери, что переключить, или оставь всё как есть. В звонке не придётся перезванивать, выключенный микрофон останется выключенным.', 'uk': 'Під’єднай мікрофон або навушники, поки відкритий лаунчер. Вибери, що перемкнути, або залиш усе як є. Дзвінок продовжиться, вимкнений мікрофон залишиться вимкненим.', 'en': 'Connect a microphone or headphones while the launcher is open. Switch either device or keep your current setup without leaving a call. Muted microphones stay muted.'}, {'t': 'better', 'id': 'free-link-21615', 'ru': 'Во время разговора с другом, который включил резервную связь в обновлённой Invite, Free может восстановить пропуски звука через зашифрованный канал. Это расходует дополнительный трафик.', 'uk': 'Під час розмови з другом, який увімкнув резервний зв’язок в оновленій Invite, Free може відновити пропуски звуку через зашифрований канал. Це витрачає додатковий трафік.', 'en': 'When a friend enables backup audio in updated Invite, Free can fill gaps in the call using an encrypted channel. This uses additional data.'}, {'t': 'fix', 'id': 'free-ai-21615', 'ru': 'Помощник лучше различает вопросы о Mogg и других проектах. Если автор неизвестен, он может попросить ссылку или уточнение.', 'uk': 'Помічник краще розрізняє запитання про Mogg та інші проєкти. Якщо автор невідомий, він може попросити посилання або уточнення.', 'en': 'The assistant better distinguishes Mogg questions from questions about unrelated projects. When authorship is uncertain, it can ask for a link or clarification.'}]}, {'date': '2026-12-13', 'version': '2.16.14', 'title': {'ru': 'Фотоальбомы, файлы и звонки между Free и Invite', 'uk': 'Фотоальбоми, файли та дзвінки між Free й Invite', 'en': 'Photo albums, files and calls across Free and Invite'}, 'items': [{'t': 'new', 'id': 'free-files-21614', 'ru': 'В личных и групповых чатах можно отправлять до 10 вложений общим размером до 1 ГБ. Выбирай файлы и видео через скрепку. Оригиналы доступны 7 дней.', 'uk': 'В особистих і групових чатах можна надсилати до 10 вкладень загальним розміром до 1 ГБ. Вибирай файли та відео через скріпку. Оригінали доступні 7 днів.', 'en': 'Share up to 10 attachments totalling 1 GB per direct or group message. Use the paperclip for files and videos. Originals are available for 7 days.'}, {'t': 'new', 'id': 'free-albums-21614', 'ru': 'Вставляй фото через Ctrl+V. Несколько снимков в одном сообщении образуют альбом. Открой его прямо в чате, листай стрелками и закрой клавишей Esc.', 'uk': 'Вставляй фото через Ctrl+V. Кілька знімків в одному повідомленні утворюють альбом. Відкрий його в чаті, гортай стрілками й закрий клавішею Esc.', 'en': 'Paste photos with Ctrl+V. Photos sent together form an album. Open it in chat, browse with the arrow keys and press Esc to close.'}, {'t': 'better', 'id': 'free-friends-21614', 'ru': 'Друзья из Free и Invite могут переписываться и созваниваться друг с другом. Планета у аватарки показывает, кто сейчас в Invite.', 'uk': 'Друзі з Free й Invite можуть листуватися та телефонувати одне одному. Планета біля аватарки показує, хто зараз в Invite.', 'en': 'Friends on Free and Invite can chat and call each other. A planet next to an avatar shows who is online in Invite.'}, {'t': 'better', 'id': 'free-privacy-21614', 'ru': 'Лаунчер обновляет ключи собеседников перед отправкой, шифрует вложения и отклоняет повторные сигналы звонка.', 'uk': 'Лаунчер оновлює ключі співрозмовників перед надсиланням, шифрує вкладення та відхиляє повторні сигнали дзвінка.', 'en': 'The launcher refreshes recipient keys before sending, encrypts attachments and rejects duplicate call signals.'}, {'t': 'new', 'id': 'free-assistant-21614', 'ru': 'Чат с ИИ на главной можно плавно развернуть и свернуть обратно. Переписка и черновик сохраняются.', 'uk': 'Чат із ШІ на головній можна плавно розгорнути й згорнути. Листування та чернетка зберігаються.', 'en': 'Expand and collapse the AI chat on the home screen without losing your conversation or draft.'}]}, {'date': '2026-12-13', 'version': '2.16.13', 'title': {'ru': 'Mogg Free для Linux и macOS, запуск и темы', 'uk': 'Mogg Free для Linux і macOS, запуск і теми', 'en': 'Mogg Free for Linux and macOS, startup and themes'}, 'items': [{'t': 'new', 'id': 'free-desktop-picker-21613', 'ru': 'Сайт. Нажми «Скачать лаунчер» и выбери свою систему. Для Windows остался привычный установщик. Mogg Invite пока доступен только на Windows.', 'uk': 'Сайт. Натисни «Завантажити лаунчер» і вибери свою систему. Для Windows залишився звичний інсталятор. Mogg Invite поки доступний лише на Windows.', 'en': 'Website. Click Download Launcher and choose your system. Windows keeps its usual installer. Mogg Invite is still Windows-only.'}, {'t': 'new', 'id': 'free-linux-21613', 'ru': 'Mogg Free для Linux x86_64 вышел в бета-версии. Распакуй архив и запусти MoggLauncher. Проверили запуск Minecraft 1.21.4 без модов и с Fabric на Debian 13 с X11.', 'uk': 'Mogg Free для Linux x86_64 вийшов у бета-версії. Розпакуй архів і запусти MoggLauncher. Перевірили запуск Minecraft 1.21.4 без модів і з Fabric на Debian 13 з X11.', 'en': 'Mogg Free beta for Linux x86_64. Extract the archive and run MoggLauncher. We tested Minecraft 1.21.4 with vanilla and Fabric on Debian 13 with X11.'}, {'t': 'new', 'id': 'free-mac-21613', 'ru': 'Экспериментальная сборка Mogg Free для macOS 13+ рассчитана на Intel и Apple Silicon. Запуск на Mac ещё не проверен. Без подписи Apple Developer ID система может заблокировать приложение. Не отключай защиту.', 'uk': 'Експериментальна збірка Mogg Free для macOS 13+ розрахована на Intel та Apple Silicon. Запуск на Mac ще не перевіряли. Без підпису Apple Developer ID система може заблокувати програму. Не вимикай захист.', 'en': 'Experimental Mogg Free for macOS 13+ targets Intel and Apple Silicon. It has not yet been tested on a Mac. macOS may block the app without an Apple Developer ID signature. Keep security protections enabled.'}, {'t': 'better', 'id': 'free-classic-startup-21613', 'ru': 'Mogg Free. Вернули обычный экран запуска с логотипом и полосой загрузки. Убрали анимацию сборки планеты.', 'uk': 'Mogg Free. Повернули звичайний екран запуску з логотипом і смугою завантаження. Прибрали анімацію збирання планети.', 'en': 'Mogg Free. Restored the classic startup screen with the logo and loading bar and removed the planet assembly animation.'}, {'t': 'fix', 'id': 'free-appearance-backdrop-21613', 'ru': 'Mogg Free. Фон и частицы снова видны и меняются вместе с темой в настройках оформления.', 'uk': 'Mogg Free. Тло й частинки знову видимі та змінюються разом із темою в налаштуваннях оформлення.', 'en': 'Mogg Free. Backgrounds and particles are visible again and follow the theme selected in Appearance settings.'}, {'t': 'fix', 'id': 'free-picker-snow-21613', 'ru': 'Сайт. При открытии и закрытии меню скачивания снег больше не ускоряется и не превращается в полосы.', 'uk': 'Сайт. Під час відкриття й закриття меню завантаження сніг більше не прискорюється й не перетворюється на смуги.', 'en': 'Website. Snowflakes keep their speed and shape when the download menu opens or closes.'}, {'t': 'fix', 'id': 'advent-kit-web-session-21613', 'ru': 'Сайт. Наборы из адвент-календаря теперь скачиваются через обычный вход на сайт. Уже полученный набор можно снова скачать в инвентаре.', 'uk': 'Сайт. Набори з адвент-календаря тепер завантажуються після звичайного входу на сайт. Уже отриманий набір можна знову завантажити в інвентарі.', 'en': 'Website. Advent calendar kits now download with your website sign-in. You can download a claimed kit again from your inventory.'}]}, {'date': '2026-12-09', 'version': '2.16.12', 'title': {'ru': 'Чат с ИИ, темы переписки и новогодний адвент', 'uk': 'Чат зі ШІ, теми листування та новорічний адвент', 'en': 'AI chat, conversation themes and the winter Advent calendar'}, 'items': [{'t': 'new', 'id': 'free-ai-chat-21612', 'ru': 'Mogg Free. На главной лаунчера появился отдельный чат с ИИ. С ним можно поговорить или спросить, почему Minecraft не запускается. Ответ появляется прямо в чате.', 'uk': 'Mogg Free. На головній лаунчера з’явився окремий чат зі ШІ. З ним можна поговорити або запитати, чому Minecraft не запускається. Відповідь з’являється в чаті.', 'en': 'Mogg Free. The launcher home now has a dedicated AI chat for conversation and Minecraft troubleshooting.'}, {'t': 'new', 'id': 'free-chat-themes-21612', 'ru': 'Mogg Free. Добавили пять тем оформления. Выбранная тема сохраняется отдельно для каждого личного и группового чата.', 'uk': 'Mogg Free. Додали п’ять тем оформлення. Вибрана тема зберігається окремо для кожного особистого та групового чату.', 'en': 'Mogg Free. Five conversation themes can be saved separately for each direct or group chat.'}, {'t': 'new', 'id': 'free-group-tools-21612', 'ru': 'Mogg Free. В групповых чатах можно создавать опросы и закреплять сообщения.', 'uk': 'Mogg Free. У групових чатах можна створювати опитування та закріплювати повідомлення.', 'en': 'Mogg Free. Group chats now support polls and pinned messages.'}, {'t': 'new', 'id': 'site-winter-advent-21612', 'ru': 'Сайт. На главной появился новогодний адвент с вращающейся 3D-ёлкой. Новый день открывается в 15:00 МСК. Каждый подарок привязан к аккаунту, его можно забрать сразу или открыть позже в инвентаре личного кабинета.', 'uk': 'Сайт. На головній з’явився новорічний адвент із 3D-ялинкою, що обертається. Новий день відкривається о 15:00 за Москвою. Кожен подарунок прив’язаний до акаунта: його можна забрати одразу або відкрити пізніше в інвентарі.', 'en': 'Website. The homepage Advent calendar features a rotating 3D tree. A new date unlocks at 15:00 Moscow time. Gifts belong to your account and can be claimed now or opened later in your inventory.'}, {'t': 'new', 'id': 'site-advent-personal-promo-21612', 'ru': 'Сайт. В адвенте можно выиграть наборы для Minecraft и личные скидки. Промокод действует бессрочно для аккаунта победителя и расходуется только после подтверждённой оплаты.', 'uk': 'Сайт. В адвенті можна виграти набори для Minecraft та особисті знижки. Промокод діє безстроково для акаунта переможця та витрачається лише після підтвердженої оплати.', 'en': 'Website. Advent rewards include Minecraft kits and personal discounts. Each code has no expiry, belongs to its winner and is consumed only after a confirmed payment.'}]}, {'date': '2026-12-04', 'version': '2.16.11', 'title': {'ru': 'Плавнее переключение оформления в Mogg Free', 'uk': 'Плавніше перемикання оформлення в Mogg Free', 'en': 'Smoother theme switching in Mogg Free'}, 'items': [{'t': 'fix', 'id': 'free-theme-switch-fps-21611', 'ru': 'Mogg Free. Уменьшили просадки FPS при выборе темы и смене загрузчика в режиме «Авто». Цвета применяются сразу, а частицы и свечение фона требуют меньше отрисовки.', 'uk': 'Mogg Free. Зменшили просідання FPS під час вибору теми та зміни завантажувача в режимі «Авто». Кольори застосовуються одразу, а частинки й сяйво фону потребують менше відмальовування.', 'en': 'Mogg Free. Reduced frame drops when changing themes or switching mod loaders in Auto mode. Colors apply immediately, and background particles and glows take less work to render.'}]}, {'date': '2026-12-02', 'version': '2.16.10', 'title': {'ru': 'Пересылка, обычный запуск и отчёты о вылетах', 'uk': 'Пересилання, звичайний запуск і звіти про збої', 'en': 'Forwarding, regular launch, and crash reports'}, 'items': [{'t': 'new', 'id': 'free-farm-regular-launch-21610', 'ru': 'Mogg Free. При включённом фарме можно один раз запустить игру с обычными параметрами.', 'uk': 'Mogg Free. З увімкненим фармом гру можна один раз запустити зі звичайними параметрами.', 'en': 'Mogg Free. You can launch one game with regular settings while farm mode is enabled.'}, {'t': 'better', 'id': 'free-forward-preview-21610', 'ru': 'Mogg Free. Перед пересылкой видно сообщения, выбранные чаты и их количество.', 'uk': 'Mogg Free. Перед пересиланням видно повідомлення, вибрані чати та їхню кількість.', 'en': 'Mogg Free. Preview messages, selected chats, and the recipient count before forwarding.'}, {'t': 'better', 'id': 'free-profile-and-friend-hints-21610', 'ru': 'Mogg Free. Появились подсказки при совпадении названий сборок и попытке добавить свой ник в друзья.', 'uk': 'Mogg Free. З’явилися підказки для однакових назв збірок і спроби додати власний нік у друзі.', 'en': 'Mogg Free. The launcher warns about duplicate build names and explains what happens when you enter your own nickname in the friends form.'}, {'t': 'fix', 'id': 'free-multiple-crash-reports-21610', 'ru': 'Mogg Free. При вылете нескольких окон Minecraft можно открыть каждый отчёт и отдельно скопировать лог нужного окна.', 'uk': 'Mogg Free. Якщо завершилися з помилкою кілька вікон Minecraft, можна відкрити кожен звіт і окремо скопіювати журнал потрібного вікна.', 'en': 'Mogg Free. If multiple Minecraft windows crash, open each report and copy its own log.'}, {'t': 'better', 'id': 'site-invite-expiry-time-21610', 'ru': 'Сайт. В личном кабинете и после активации ключа видно точное время окончания Mogg Invite по Москве.', 'uk': 'Сайт. В особистому кабінеті й після активації ключа видно точний час завершення Mogg Invite за Москвою.', 'en': 'Website. The account page and key redemption confirmation show the exact Mogg Invite expiry time in Moscow time.'}]}, {'date': '2026-12-01', 'version': '2.16.9', 'title': {'ru': 'Плавнее интерфейс Mogg Free при нескольких запущенных играх', 'uk': 'Плавніший інтерфейс Mogg Free під час запуску кількох ігор', 'en': 'Smoother Mogg Free interface while running multiple games'}, 'items': [{'t': 'fix', 'id': 'free-fps-game-panel-2169', 'ru': 'Mogg Free. После закрытия последнего Minecraft больше не обновляются таймеры скрытой панели игр. Закрытое 3D-превью скина прекращает отрисовку.', 'uk': 'Mogg Free. Після закриття останнього Minecraft таймери прихованої панелі ігор більше не оновлюються. Закритий 3D-перегляд скіна припиняє відмальовування.', 'en': 'Mogg Free. Hidden game timers stop after the last Minecraft window closes. The 3D skin preview stops rendering when closed.'}, {'t': 'better', 'id': 'free-render-and-console-2169', 'ru': 'Mogg Free. Скрытая консоль хранит строки в памяти и выводит их при открытии. Дракон и частицы рисуются примерно до 60 кадров/с, чтобы снизить нагрузку на интерфейс.', 'uk': 'Mogg Free. Прихована консоль зберігає рядки в пам’яті й показує їх після відкриття. Дракон і частинки відмальовуються з частотою до приблизно 60 кадрів/с, щоб зменшити навантаження на інтерфейс.', 'en': 'Mogg Free. The hidden console keeps log lines in memory and displays them when opened. The dragon and particles render at around 60 FPS or less to reduce load on the interface.'}, {'t': 'new', 'id': 'site-invite-discount-promos-20261201', 'ru': 'Сайт. Для Mogg Invite доступны временные скидки и промокоды. При активной акции на карточках тарифов видны зачёркнутая базовая цена, процент скидки и новая сумма.', 'uk': 'Сайт. Для Mogg Invite доступні тимчасові знижки й промокоди. Під час акції на картках тарифів видно закреслену базову ціну, відсоток знижки й нову суму.', 'en': 'Website. Mogg Invite supports timed discounts and promo codes. During a sale, plan cards show the crossed-out base price, the discount percentage, and the new price.'}]}, {'date': '2026-11-30', 'version': '2.16.8', 'title': {'ru': 'Обязательное обновление Mogg Free и Invite до 2.16.8', 'uk': 'Обов’язкове оновлення Mogg Free та Invite до 2.16.8', 'en': 'Required Mogg Free and Invite update to 2.16.8'}, 'items': [{'t': 'new', 'id': 'required-windows-launcher-2168', 'ru': 'Обязательное обновление для Windows. Для сетевых функций Mogg Free и Mogg Invite нужна версия 2.16.8 или новее. Если у тебя 2.16.7 или старее, закрой лаунчер и один раз установи свежую версию с mogglauncher.fun. Установщик Invite можно скачать в профиле Invite. Миры, моды и настройки сохранятся. Следующие версии будут устанавливаться автоматически.', 'uk': 'Обов’язкове оновлення для Windows. Для мережевих функцій Mogg Free та Mogg Invite потрібна версія 2.16.8 або новіша. Якщо в тебе 2.16.7 або старіша, закрий лаунчер і один раз установи нову версію з mogglauncher.fun. Інсталятор Invite можна завантажити в профілі Invite. Світи, моди й налаштування збережуться. Наступні версії встановлюватимуться автоматично.', 'en': 'Required Windows update. Mogg Free and Mogg Invite online features now require version 2.16.8 or later. If you are on 2.16.7 or earlier, close the launcher and install the new version once from mogglauncher.fun. The Invite installer is available in your Invite profile. Your worlds, mods, and settings stay in place. Future versions will install automatically.'}, {'t': 'new', 'id': 'free-exit-auto-update-2168', 'ru': 'Mogg Free сам скачивает и устанавливает новые версии после закрытия лаунчера. При следующем запуске появляется «Что нового». Для перехода со старой версии установи этот выпуск один раз.', 'uk': 'Mogg Free сам завантажує й установлює нові версії після закриття лаунчера. Під час наступного запуску з’являється «Що нового». Для переходу зі старої версії встанови цей випуск один раз.', 'en': "Mogg Free downloads and installs new releases after you close the launcher. What's New appears the next time you open it. Install this release once to upgrade from an older version."}]}, {'date': '2026-11-29', 'version': '2.16.7', 'title': {'ru': 'Защита аккаунтов и поддержка на сайте', 'uk': 'Захист акаунтів і підтримка на сайті', 'en': 'Website account security and support'}, 'items': [{'t': 'new', 'id': 'invite-access-codes-20261129', 'ru': 'В обычном личном кабинете можно активировать одноразовый ключ Mogg Invite. Подписка включается сразу, а при активной подписке дни добавляются к её сроку.', 'uk': 'У звичайному кабінеті можна активувати одноразовий ключ Mogg Invite. Підписка вмикається одразу, а за активної підписки дні додаються до її строку.', 'en': 'You can redeem a single-use Mogg Invite key in your regular account. Access starts immediately or extends your current subscription.'}, {'t': 'better', 'id': 'website-sessions-20261129', 'ru': 'Усилили защиту входа, смены пароля и завершения сеансов.', 'uk': 'Посилили захист входу, зміни пароля й завершення сеансів.', 'en': 'Strengthened sign-in, password changes, and session management.'}, {'t': 'fix', 'id': 'website-support-20261129', 'ru': 'Уточнили права на личные данные и вложения. Подписчики Invite могут создавать тикеты в поддержке Invite.', 'uk': 'Уточнили права доступу до особистих даних і вкладень. Передплатники Invite можуть створювати звернення в підтримці Invite.', 'en': 'Tightened access to personal data and attachments. Invite subscribers can open tickets in Invite support.'}, {'t': 'better', 'id': 'website-linking-and-uploads-20261129', 'ru': 'Обновили проверку привязки Telegram и пользовательских файлов сборок.', 'uk': 'Оновили перевірку прив’язки Telegram і файлів користувацьких збірок.', 'en': 'Improved validation for Telegram linking and custom pack files.'}]}, {'date': '2026-11-26', 'version': '2.16.7', 'title': {'ru': 'Оплата Mogg Invite через Platega', 'uk': 'Оплата Mogg Invite через Platega', 'en': 'Mogg Invite checkout with Platega'}, 'items': [{'t': 'new', 'id': 'invite-platega-checkout-20261126', 'ru': 'На сайте можно оплатить Mogg Invite через Platega. Подписка на 1 месяц, 3 месяца или год активируется в аккаунте после подтверждения платежа.', 'uk': 'На сайті можна оплатити Mogg Invite через Platega. Підписка на 1 місяць, 3 місяці або рік активується в акаунті після підтвердження платежу.', 'en': 'You can pay for Mogg Invite on the website with Platega. Your 1-month, 3-month or 1-year subscription activates in your account after payment is confirmed.'}]}, {'date': '2026-11-24', 'version': '2.16.7', 'title': {'ru': 'Проверка папок сборки и ответы поддержки', 'uk': 'Перевірка папок збірки й відповіді підтримки', 'en': 'Build folder checks and clearer support replies'}, 'items': [{'t': 'fix', 'id': 'profile-shared-folders-2167', 'ru': 'Лаунчер проверяет папки сборки перед запуском и восстанавливает недоступные ссылки на общие папки при переносе из стандартной папки Mogg. Сохранённые миры остаются на месте.', 'uk': 'Лаунчер перевіряє папки збірки перед запуском і відновлює недоступні посилання на спільні папки після перенесення зі стандартної папки Mogg. Збережені світи залишаються на місці.', 'en': 'The launcher checks build folders before starting and repairs broken shared-folder links after a move from a standard Mogg directory. Saved worlds stay in place.'}, {'t': 'fix', 'id': 'forge-no-suspect-2167', 'ru': 'Окно вылета больше не показывает NONE из отчёта Forge как имя мода. Ошибка доступа к папке миров выводится отдельно.', 'uk': 'Вікно збою більше не показує NONE зі звіту Forge як назву мода. Помилка доступу до папки світів показується окремо.', 'en': 'The crash window no longer treats Forge’s NONE marker as a mod name. Failures accessing the saves folder get their own message.'}, {'t': 'better', 'id': 'support-ticket-context-2167', 'ru': 'Помощник Mogg учитывает версию, загрузчик и другие детали из переписки. Он отвечает на вопросы о версиях и функциях лаунчера и при вылете уточняет только то, чего ещё не хватает.', 'uk': 'Помічник Mogg враховує версію, завантажувач та інші відомості з листування. Він відповідає на запитання про версії й функції лаунчера та уточнює лише відсутні відомості про збій.', 'en': 'Mogg Assistant uses the version, loader, and other details already shared in the ticket. It answers questions about supported versions and features, and asks only for missing crash details.'}, {'t': 'better', 'id': 'support-idea-intake-2167', 'ru': 'Помощник уточняет непонятные ответы в тикетах о багах. В разделе «Идеи» он уточняет описание функции и передаёт предложение команде на рассмотрение.', 'uk': 'Помічник уточнює незрозумілі відповіді в тікетах про помилки. У розділі «Ідеї» він уточнює опис функції й передає пропозицію команді на розгляд.', 'en': 'The assistant clarifies unclear bug report replies. In Ideas, it asks for feature details and sends the proposal to the team for review.'}, {'t': 'better', 'id': 'support-natural-replies-2167', 'ru': 'В разделе «Идеи» помощник сверяется с перепиской. Если из предложения о новом фоне не ясно, где он нужен, помощник уточняет это и передаёт команде идею вместе с ответом игрока.', 'uk': 'У розділі «Ідеї» помічник враховує листування. Якщо з пропозиції нового фону незрозуміло, де він потрібен, помічник уточнює це й передає команді ідею разом із відповіддю гравця.', 'en': 'In Ideas, the assistant follows the conversation. If a background suggestion leaves its location unclear, it asks where the player wants it and forwards the idea with their answer.'}, {'t': 'fix', 'id': 'site-nav-menu-animation-2167', 'ru': 'Меню в шапке плавно открывается и закрывается на всех страницах, где есть кнопка с тремя полосками.', 'uk': 'Меню в шапці плавно відкривається й закривається на всіх сторінках, де є кнопка з трьома смужками.', 'en': 'The header menu opens and closes smoothly on every page with a hamburger button.'}, {'t': 'fix', 'id': 'support-live-replies-2167', 'ru': 'Ответ из Telegram появляется в открытом тикете сразу после сохранения. Страницу обновлять не нужно.', 'uk': 'Відповідь із Telegram з’являється у відкритому тікеті одразу після збереження. Оновлювати сторінку не потрібно.', 'en': 'Telegram replies appear in open support threads as soon as they are saved. The page updates automatically.'}, {'t': 'new', 'id': 'telegram-profile-link-2167', 'ru': 'В кабинете можно привязать Telegram. В профиле бота видны ник, почта, номер игрока, роль на сайте, дата регистрации и статус Mogg Invite. Кнопка «Оплатить» в общем меню бота ведёт к тарифам и открывает регистрацию, если на сайте нет активного входа. Каждый Telegram можно привязать к одному аккаунту Mogg.', 'uk': 'В особистому кабінеті можна прив’язати Telegram. У профілі бота видно нік, пошту, номер гравця, роль на сайті, дату реєстрації та стан Mogg Invite. Кнопка «Оплатити» в головному меню бота веде до тарифів і відкриває реєстрацію, якщо на сайті немає активного входу. До кожного Telegram можна прив’язати один акаунт Mogg.', 'en': 'Link Telegram from your account to view your nickname, email, player number, website role, registration date, and Mogg Invite status. The Pay button in the bot’s main menu opens the plans and offers signup if you’re signed out. Each Telegram account can be linked to one Mogg account.'}, {'t': 'better', 'id': 'invite-plan-details-2167', 'ru': 'Карточки тарифов Mogg Invite показывают доступные функции, полную цену и стоимость в пересчёте на месяц.', 'uk': 'Картки тарифів Mogg Invite показують доступні функції, повну ціну й вартість у перерахунку на місяць.', 'en': 'The Mogg Invite plan cards show the included features, total price, and monthly equivalent.'}]}, {'date': '2026-11-24', 'version': '2.16.6', 'title': {'ru': 'Помощник Mogg в поддержке', 'uk': 'Помічник Mogg у підтримці', 'en': 'Mogg Assistant in Support'}, 'items': [{'t': 'new', 'id': 'ticket-mogg-assistant-20261124', 'ru': 'В новых тикетах поддержки появляется Помощник Mogg. Он отвечает по инструкциям, а если нужна команда, передаёт ей обращение. Ответ команды появится в том же чате.', 'uk': 'У нових зверненнях до підтримки з’являється Помічник Mogg. Він відповідає за інструкціями, а за потреби передає звернення команді. Відповідь команди з’явиться в тому самому чаті.', 'en': 'The Mogg Assistant greets users in new support tickets, answers from our guides, and hands off questions that need the team. The team replies in the same chat.'}, {'t': 'better', 'id': 'ticket-diagnostics-20261124', 'ru': 'Помощник Mogg разбирает типичные вылеты, ошибки Java, конфликты модов и вопросы по Invite. При неполных данных он просит уточнить ошибку, а вопросы, требующие команды, передаёт в поддержку.', 'uk': 'Помічник Mogg розбирає типові збої, помилки Java, конфлікти модів і питання щодо Invite. Якщо даних бракує, він просить уточнити помилку, а питання, що потребують команди, передає до підтримки.', 'en': 'Mogg Assistant now handles common crashes, Java errors, mod conflicts and Invite questions. It asks for details when needed and hands cases requiring the team to support.'}]}, {'date': '2026-11-24', 'version': '2.16.6', 'title': {'ru': 'Усилена защита сайта', 'uk': 'Посилено захист сайту', 'en': 'Website security improvements'}, 'items': [{'t': 'better', 'id': 'site-upload-hardening-20261124', 'ru': 'Усилили защиту сервера при загрузке модов и обработке анимированных аватарок. Обновили серверные библиотеки.', 'uk': 'Посилили захист сервера під час завантаження модів й обробки анімованих аватарів. Оновили серверні бібліотеки.', 'en': 'Hardened mod uploads and animated avatar processing. Updated server libraries.'}]}, {'date': '2026-11-23', 'version': '2.16.6', 'title': {'ru': 'Документы и оформление Mogg Invite', 'en': 'Mogg Invite terms and checkout', 'uk': 'Документи й оформлення Mogg Invite'}, 'items': [{'id': 'legal-pages-20261123', 't': 'better', 'ru': 'Переписали политику конфиденциальности и пользовательское соглашение. Уточнили условия подписки и обработку данных.', 'en': 'Rewrote the Privacy Policy and Terms of Use to clarify subscription terms and data handling.', 'uk': 'Переписали політику конфіденційності й угоду користувача. Уточнили умови підписки й обробку даних.'}, {'id': 'invite-checkout-auth-20261123', 't': 'fix', 'ru': 'Если гость выбирает тариф Mogg Invite, сначала открывается регистрация. После входа сайт возвращает к выбранному тарифу. Оплата пока недоступна.', 'en': 'Guests who choose a Mogg Invite plan now see registration first. Signing in returns them to their selected plan. Payments remain unavailable.', 'uk': 'Якщо гість вибирає тариф Mogg Invite, спочатку відкривається реєстрація. Після входу сайт повертає до вибраного тарифу. Оплата поки недоступна.'}, {'t': 'fix', 'id': 'invite-checkout-auth-animation-20261123', 'ru': 'В пользовательском соглашении теперь 10 разделов. Форма регистрации при выборе тарифа плавно открывается без перезагрузки. После закрытия её можно открыть снова.', 'uk': 'В угоді користувача тепер 10 розділів. Форма реєстрації під час вибору тарифу плавно відкривається без перезавантаження. Після закриття її можна відкрити знову.', 'en': 'The Terms of Use now have 10 sections. Choosing a plan opens registration smoothly without reloading the page. After closing the form, you can open it again.'}, {'t': 'fix', 'id': 'auth-scroll-20261123', 'ru': 'Убрали скачок страницы и шапки при открытии и закрытии входа и регистрации. Ссылка «Забыли пароль?» открывает Discord.', 'uk': 'Прибрали стрибок сторінки й шапки під час відкриття та закриття входу й реєстрації. Посилання «Забули пароль?» відкриває Discord.', 'en': 'Fixed page and header jumps when opening and closing sign-in or registration. The password recovery link now opens Discord.'}, {'t': 'better', 'id': 'site-copy-20261123', 'ru': 'На страницах сайта отключили обычное копирование содержимого.', 'uk': 'На сторінках сайту вимкнули звичайне копіювання вмісту.', 'en': 'Disabled ordinary copying of website content.'}, {'t': 'fix', 'id': 'auth-hero-background-20261123', 'ru': 'При открытии входа или регистрации пейзаж на главной темнеет на месте, без смещения изображения.', 'uk': 'Під час відкриття входу або реєстрації пейзаж на головній темніє на місці, без зміщення зображення.', 'en': 'Opening sign-in or registration dims the homepage landscape without moving it.'}, {'t': 'better', 'id': 'auth-close-fade-20261123', 'ru': 'Форма входа и регистрации теперь плавно закрывается. Пейзаж остаётся на месте.', 'uk': 'Форма входу й реєстрації тепер плавно закривається. Пейзаж залишається на місці.', 'en': 'Sign-in and registration now fade out smoothly while the background stays in place.'}]}, {'date': '2026-11-21', 'version': '2.16.6', 'title': {'ru': 'Новое приглашение в Discord', 'uk': 'Нове запрошення до Discord', 'en': 'New Discord invitation'}, 'items': [{'t': 'fix', 'id': 'discord-vanity-invite-20261121', 'ru': 'Обновили приглашения в Discord на сайте, в боте и интерфейсе лаунчера. Новый установщик доступен для скачивания.', 'uk': 'Оновили запрошення до Discord на сайті, у боті та інтерфейсі лаунчера. Новий інсталятор доступний для завантаження.', 'en': 'Updated Discord invitations on the website, in the bot and in the launcher interface. The updated installer is available to download.', 'link': {'href': 'https://discord.gg/Mogglauncher', 'ru': 'Перейти в Discord', 'uk': 'Перейти в Discord', 'en': 'Join our Discord'}}]}, {'date': '2026-11-19', 'version': '2.16.6', 'title': {'ru': 'Доставка обновлений в Telegram', 'uk': 'Доставка оновлень у Telegram', 'en': 'Telegram update delivery'}, 'items': [{'t': 'fix', 'id': 'telegram-site-news-items-20261119', 'ru': 'Telegram-бот теперь замечает новые записи на сайте, даже если номер версии лаунчера не изменился. Рассылка в Telegram и Discord проверяется каждый день в 22:00 по Москве; без новых записей сообщения не отправляются.', 'uk': 'Telegram-бот тепер помічає нові записи на сайті, навіть якщо номер версії лаунчера не змінився. Розсилка в Telegram і Discord перевіряється щодня о 22:00 за Москвою; без нових записів повідомлення не надсилаються.', 'en': 'The Telegram bot now detects new website entries even when the launcher version stays the same. Telegram and Discord announcements are checked daily at 22:00 Moscow time; no message is sent when there are no new entries.'}, {'t': 'better', 'id': 'telegram-durable-delivery-20261119', 'ru': 'Сообщения Telegram сохраняются в очереди до подтверждения доставки. Временные ошибки соединения вызывают повторную попытку; успешно отправленные части учитываются.', 'uk': 'Повідомлення Telegram зберігаються в черзі до підтвердження доставки. Тимчасові помилки з’єднання спричиняють повторну спробу; успішно надіслані частини враховуються.', 'en': 'Telegram messages remain queued until delivery is confirmed. Temporary connection errors trigger another attempt, and successfully sent parts are tracked.'}]}, {'date': '2026-11-18', 'version': '2.16.6', 'title': {'ru': 'Тарифы Mogg Invite на сайте', 'uk': 'Тарифи Mogg Invite на сайті', 'en': 'Mogg Invite plans on the website'}, 'items': [{'t': 'new', 'id': 'site-invite-pricing-20261118', 'ru': 'Сайт. Между поддержкой и установкой добавили тарифы Mogg Invite: месяц — 350 ₽, 3 месяца — 500 ₽, год — 700 ₽. Выбор тарифа открывает окно с итоговой суммой. Оплата пока недоступна.', 'uk': 'Сайт. Між підтримкою та встановленням додали тарифи Mogg Invite: місяць — 350 ₽, 3 місяці — 500 ₽, рік — 700 ₽. Вибір тарифу відкриває вікно з підсумковою сумою. Оплата поки недоступна.', 'en': 'Website. Added Mogg Invite plans between support and installation: 1 month for RUB 350, 3 months for RUB 500, or 1 year for RUB 700. Choosing a plan opens a checkout window showing the total. Payments are currently unavailable.'}]}, {'date': '2026-11-16', 'version': '2.16.6', 'title': {'ru': 'Проверка памяти перед запуском Minecraft', 'uk': 'Перевірка пам’яті перед запуском Minecraft', 'en': 'Memory check before launching Minecraft'}, 'items': [{'t': 'new', 'id': 'launch-memory-warning-2166', 'ru': 'Лаунчер предупреждает перед запуском Minecraft, если свободной оперативной памяти мало. Показывает, сколько памяти доступно и сколько запрашивает Java, предлагает подходящий лимит, когда это возможно, и даёт выбор: открыть настройки, отменить запуск или продолжить.', 'uk': 'Лаунчер попереджає перед запуском Minecraft, якщо вільної оперативної пам’яті мало. Показує, скільки пам’яті доступно і скільки запитує Java, за можливості пропонує відповідний ліміт і дає вибір: відкрити налаштування, скасувати запуск або продовжити.', 'en': 'The launcher warns you before starting Minecraft when available RAM is low. It shows how much memory is available and how much Java requests, suggests a heap limit when possible, and lets you open settings, cancel, or launch anyway.'}]}, {'date': '2026-11-16', 'version': '2.16.5', 'title': {'ru': 'Умная — фарм и приглашения в мир', 'uk': 'Розумна — фарм і запрошення у світ', 'en': 'Smart farming and world invitations'}, 'items': [{'t': 'new', 'id': 'discord-redesign-20261116-r2', 'ru': 'Полностью переделали наш Discord-сервер.', 'uk': 'Повністю оновили наш Discord-сервер.', 'en': 'We completely revamped our Discord server.', 'link': {'href': 'https://discord.gg/Mogglauncher', 'ru': 'Перейти в Discord', 'uk': 'Перейти в Discord', 'en': 'Join our Discord'}}, {'t': 'new', 'ru': 'Лаунчер. На главной появился режим «Умная — фарм» для нескольких окон Minecraft. Для каждого нового окна он ограничивает кучу Java до 512 МБ, FPS до 15 и дальность прорисовки до 3 чанков, облегчает графику и снижает приоритет процесса Windows. Дополнительные моды режим не устанавливает.', 'uk': 'Лаунчер. На головній з’явився режим «Розумна — фарм» для кількох вікон Minecraft. Для кожного нового вікна він обмежує купу Java до 512 МБ, FPS до 15 і дальність промальовування до 3 чанків, спрощує графіку й знижує пріоритет процесу Windows. Додаткові моди режим не встановлює.', 'en': 'Launcher. Smart farming is now available on the home screen for multiple Minecraft windows. For each new window, it caps the Java heap at 512 MB, frame rate at 15 FPS and render distance at 3 chunks, reduces graphics settings and lowers Windows process priority. The mode installs no additional mods.'}, {'t': 'better', 'ru': 'Установщик. Кнопки стали закруглёнными. При наведении увеличиваются и кнопка, и текст. То же оформление применяется в окне подтверждения выхода.', 'uk': 'Інсталятор. Кнопки стали заокругленими. При наведенні збільшуються і кнопка, і текст. Таке саме оформлення має вікно підтвердження виходу.', 'en': 'Installer. The buttons have rounded corners, and both the button and its label grow on hover. The exit confirmation uses the same design.'}, {'t': 'better', 'ru': 'Сайт. Пейзаж на главной постепенно темнеет при прокрутке вниз и светлеет при возвращении наверх.', 'uk': 'Сайт. Краєвид на головній поступово темнішає під час прокручування вниз і світлішає при поверненні нагору.', 'en': 'Website. The homepage landscape gradually darkens as you scroll down and brightens as you return to the top.'}, {'t': 'fix', 'ru': 'Лаунчер. Приглашение в одиночный мир передаёт код сборки друга. Лаунчер проверяет установленные моды, предлагает установить совпадающую сборку и запускает вход после полной загрузки.', 'uk': 'Лаунчер. Запрошення в одиночний світ передає код збірки друга. Лаунчер перевіряє встановлені моди, пропонує встановити відповідну збірку й запускає вхід після повного завантаження.', 'en': 'Launcher. Single-player world invitations include the host’s profile code. The launcher checks installed mods, offers to install the matching profile and joins once the download is complete.'}, {'t': 'fix', 'ru': 'Сайт. Закрытые карточки FAQ выровнены. При раскрытии ответа карточки в соседней колонке остаются на месте.', 'uk': 'Сайт. Закриті картки FAQ вирівняно. Під час розгортання відповіді картки в сусідній колонці залишаються на місці.', 'en': 'Website. Closed FAQ cards are aligned. Expanding an answer leaves cards in the other column in place.'}, {'t': 'fix', 'ru': 'Сайт. Счётчик на главной синхронизируется между посетителями и сохраняет текущее показание при перезагрузке. Запущенный Minecraft добавляет единицу на аккаунт, даже если открыто несколько окон.', 'uk': 'Сайт. Лічильник на головній синхронізується між відвідувачами та зберігає поточне значення після перезавантаження. Запущений Minecraft додає одиницю на акаунт, навіть якщо відкрито кілька вікон.', 'en': 'Website. The homepage counter is synchronized across visitors and keeps its current value on reload. Running Minecraft adds one per account, even if several windows are open.'}]}, {'date': '2026-11-15', 'version': '2.16.4', 'title': {'ru': 'Защита ключей переписки и автообновления', 'uk': 'Захист ключів листування й автооновлення', 'en': 'Chat key and automatic update protection'}, 'items': [{'t': 'new', 'id': 'site-redesign-20261115', 'ru': 'ПЕРЕПИСАН ПОЛНОСТЬЮ САЙТ mogglauncher.fun', 'uk': 'ПОВНІСТЮ ПЕРЕПИСАНО САЙТ mogglauncher.fun', 'en': 'THE mogglauncher.fun WEBSITE HAS BEEN COMPLETELY REBUILT'}, {'t': 'better', 'ru': 'Ключ переписки хранится с защитой Windows DPAPI. Ранее сохранённый открытый ключ при доступности DPAPI переносится в защищённое хранилище с сохранением доступа к переписке.', 'uk': 'Ключ листування зберігається із захистом Windows DPAPI. Раніше збережений відкритий ключ за доступності DPAPI переноситься до захищеного сховища зі збереженням доступу до листування.', 'en': 'Chat keys are stored using Windows DPAPI. When DPAPI is available, previously unprotected private keys are migrated to protected storage while preserving access to chat history.'}, {'t': 'better', 'ru': 'Лаунчер устанавливает автообновление только после проверки версии и контрольной суммы SHA-256.', 'uk': 'Лаунчер встановлює автооновлення лише після перевірки версії та контрольної суми SHA-256.', 'en': 'The launcher installs automatic updates only after verifying the version and SHA-256 checksum.'}, {'t': 'better', 'ru': 'Сервер требует ключ шифрования базы при запуске. Усилена блокировка повторных попыток взлома SSH.', 'uk': 'Сервер вимагає ключ шифрування бази під час запуску. Посилено блокування повторних спроб злому SSH.', 'en': 'The server now requires its database encryption key at startup. Repeat SSH intrusion attempts are blocked more effectively.'}, {'t': 'fix', 'ru': 'Если запуск новой версии после автообновления завершается ошибкой, лаунчер восстанавливает предыдущий файл программы.', 'uk': 'Якщо запуск нової версії після автооновлення завершується помилкою, лаунчер відновлює попередній файл програми.', 'en': 'If launching the new version after an automatic update fails, the launcher restores the previous executable.'}, {'t': 'fix', 'ru': 'Полная команда запуска Minecraft с токеном игры больше не записывается в диагностический файл.', 'uk': 'Повна команда запуску Minecraft із токеном гри більше не записується в діагностичний файл.', 'en': 'The diagnostic file no longer records the full Minecraft launch command containing the game token.'}, {'t': 'fix', 'ru': 'Ссылки в шапке главной страницы выровнены. В обновлённом кабинете есть приветствие с твоим ником, боковая навигация и компактная карточка «Безопасность».', 'uk': 'Посилання в шапці головної сторінки вирівняно. В оновленому кабінеті є привітання з твоїм ніком, бічна навігація та компактна картка «Безпека».', 'en': 'The homepage navigation is aligned. The redesigned account page greets you by nickname and has sidebar navigation and a compact Security card.'}]}, {'date': '2026-11-13', 'version': '2.16.3', 'title': {'ru': 'Главный экран после закрытия Minecraft', 'uk': 'Головний екран після закриття Minecraft', 'en': 'Home screen after closing Minecraft'}, 'items': [{'t': 'fix', 'ru': 'После закрытия последнего окна Minecraft панель открытых игр плавно сворачивается. Оптимизация и разделы ниже поднимаются без пустого пространства.', 'uk': 'Після закриття останнього вікна Minecraft панель відкритих ігор плавно згортається. Оптимізація та розділи нижче піднімаються без порожнього простору.', 'en': 'After the last Minecraft window closes, the running games panel smoothly collapses. Optimization and the sections below move up without leaving an empty gap.'}]}, {'date': '2026-11-12', 'version': '2.16.2', 'title': {'ru': 'Два Minecraft из одной сборки без конфликта журналов', 'uk': 'Два Minecraft з однієї збірки без конфлікту журналів', 'en': 'Two Minecraft windows from one profile without log conflicts'}, 'items': [{'t': 'fix', 'ru': 'Два окна Minecraft по-прежнему можно запускать из одной сборки с теми же модами; теперь у каждого окна свой журнал, чтобы игра не вылетала из-за занятого latest.log', 'uk': 'Два вікна Minecraft й надалі можна запускати з однієї збірки з тими самими модами; тепер кожне вікно має власний журнал, щоб гра не вилітала через зайнятий latest.log', 'en': 'You can still open two Minecraft windows from one profile with the same mods; each now gets its own log to avoid a locked latest.log crash'}, {'t': 'better', 'ru': 'Лаунчер сохраняет журнал последней игры для поддержки и точнее объясняет ошибки доступа к нему', 'uk': 'Лаунчер зберігає журнал останньої гри для підтримки та точніше пояснює помилки доступу до нього', 'en': 'The launcher keeps the latest game log for support and gives a clearer explanation if another program locks it'}]}, {'date': '2026-11-12', 'version': '2.16.1', 'title': {'ru': 'Подсказки для упоминаний в группах', 'uk': 'Підказки для згадок у групах', 'en': 'Group mention suggestions'}, 'items': [{'t': 'new', 'ru': 'Набери @ в групповом чате — появится список участников, которых можно упомянуть', 'uk': 'Набери @ у груповому чаті — з’явиться список учасників, яких можна згадати', 'en': 'Type @ in a group chat to see members you can mention'}, {'t': 'better', 'ru': 'Фильтруй список по нику и выбирай участника мышью, стрелками, Enter или Tab', 'uk': 'Фільтруй список за ніком і вибирай учасника мишею, стрілками, Enter або Tab', 'en': 'Filter by nickname and choose a member with the mouse, arrow keys, Enter or Tab'}]}, {'date': '2026-11-12', 'version': '2.16.0', 'title': {'ru': 'Реакции, редактирование сообщений и упоминания', 'uk': 'Реакції, редагування повідомлень і згадки', 'en': 'Reactions, message editing and mentions'}, 'items': [{'t': 'new', 'ru': 'Ставь реакции на сообщения в личных и групповых чатах — и убирай их повторным нажатием', 'uk': 'Став реакції на повідомлення в особистих і групових чатах — і прибирай їх повторним натисканням', 'en': 'React to messages in direct and group chats, and tap again to remove your reaction'}, {'t': 'new', 'ru': 'Свои текстовые сообщения теперь можно изменить: нажми на сообщение правой кнопкой мыши и выбери «Изменить»', 'uk': 'Власні текстові повідомлення тепер можна змінити: натисни на повідомлення правою кнопкою миші та вибери «Змінити»', 'en': 'Edit your text messages: right-click a message and choose Edit'}, {'t': 'new', 'ru': 'Напиши @ник в группе, чтобы упомянуть участника: он получит уведомление в лаунчере', 'uk': 'Напиши @нік у групі, щоб згадати учасника: він отримає сповіщення в лаунчері', 'en': 'Type @name in a group to mention a member; they will get a launcher notification'}, {'t': 'better', 'ru': 'Время «был в сети» у друзей стало точнее; статус обновляется каждые 15 секунд', 'uk': 'Час «був у мережі» для друзів став точнішим; статус оновлюється кожні 15 секунд', 'en': "Friends' last seen time is more accurate; presence updates every 15 seconds"}]}, {'date': '2026-11-09', 'version': '2.15.1', 'title': {'ru': 'Черновики, «Не беспокоить» для звонков и скорость загрузки', 'uk': 'Чернетки, «Не турбувати» для дзвінків і швидкість завантаження', 'en': 'Drafts, Do not disturb for calls and download speed'}, 'items': [{'t': 'new', 'ru': 'Черновики: недописанное сообщение остаётся в поле, даже если ушёл в другой чат или закрыл лаунчер', 'uk': 'Чернетки: недописане повідомлення лишається в полі, навіть якщо пішов в інший чат або закрив лаунчер', 'en': 'Drafts: an unfinished message stays in the box even if you switch chats or close the launcher'}, {'t': 'new', 'ru': '«Не беспокоить» для звонков: в настройках можно выбрать — звонить без звука или не принимать звонки вовсе', 'uk': '«Не турбувати» для дзвінків: у налаштуваннях можна обрати — дзвонити без звуку або не приймати дзвінки взагалі', 'en': 'Do not disturb for calls: choose in settings — ring silently or don’t accept calls at all'}, {'t': 'better', 'ru': 'При скачивании видно скорость и сколько примерно осталось: «8,4 МБ/с · ещё ~2 мин»', 'uk': 'Під час завантаження видно швидкість і скільки приблизно лишилося: «8,4 МБ/с · ще ~2 хв»', 'en': 'Downloads show speed and time left: “8.4 MB/s · ~2 min left”'}]}, {'date': '2026-11-09', 'version': '2.15.0', 'title': {'ru': '«Что нового» и советы дня', 'uk': '«Що нового» й поради дня', 'en': 'What’s new and tips of the day'}, 'items': [{'t': 'new', 'ru': 'После обновления лаунчер сам показывает, что изменилось, — больше не нужно гадать, что нового', 'uk': 'Після оновлення лаунчер сам показує, що змінилося, — більше не треба гадати, що нового', 'en': 'After an update the launcher shows what changed — no more guessing what’s new'}, {'t': 'new', 'ru': 'Совет дня на главной: полезные фишки лаунчера, о которых легко не знать', 'uk': 'Порада дня на головній: корисні фішки лаунчера, про які легко не знати', 'en': 'Tip of the day on the home page: handy launcher features that are easy to miss'}, {'t': 'better', 'ru': 'Кнопка «Что нового» в разделе «О лаунчере» — история последних обновлений в любой момент', 'uk': 'Кнопка «Що нового» в розділі «Про лаунчер» — історія останніх оновлень будь-коли', 'en': 'A “What’s new” button in “About” — recent update history any time'}]}, {'date': '2026-11-09', 'version': '2.14.2', 'title': {'ru': 'Быстрые клавиши в звонках', 'uk': 'Швидкі клавіші в дзвінках', 'en': 'Call hotkeys'}, 'items': [{'t': 'new', 'ru': 'Ctrl+Shift+M — выключить или включить микрофон в звонке прямо с клавиатуры, когда открыт лаунчер', 'uk': 'Ctrl+Shift+M — вимкнути або увімкнути мікрофон у дзвінку просто з клавіатури, коли відкрито лаунчер', 'en': 'Ctrl+Shift+M mutes or unmutes your microphone during a call while the launcher is open'}, {'t': 'new', 'ru': 'Ctrl+Shift+D — выключить или включить наушники (звук и микрофон сразу)', 'uk': 'Ctrl+Shift+D — вимкнути або увімкнути навушники (звук і мікрофон одразу)', 'en': 'Ctrl+Shift+D turns headphones (sound and microphone) off or on'}, {'t': 'better', 'ru': 'Подсказки с клавишами на кнопках звонка и понятное сообщение, если версия лаунчера устарела', 'uk': 'Підказки з клавішами на кнопках дзвінка й зрозуміле повідомлення, якщо версія лаунчера застаріла', 'en': 'Hotkey hints on call buttons and a clear message when your launcher version is outdated'}]}, {'date': '2026-11-08', 'version': '2.14.1', 'title': {'ru': 'Важное обновление безопасности', 'uk': 'Важливе оновлення безпеки', 'en': 'Important security update'}, 'items': [{'t': 'fix', 'ru': 'Закрыта уязвимость в разделе «Серверы»: специально подготовленный сервер мог навредить лаунчеру. Обновитесь, пожалуйста', 'uk': 'Закрито вразливість у розділі «Сервери»: спеціально підготовлений сервер міг нашкодити лаунчеру. Будь ласка, оновіться', 'en': 'Fixed a vulnerability in the “Servers” section: a specially crafted server could harm the launcher. Please update'}, {'t': 'fix', 'ru': 'В группах новый участник больше не видит цитаты сообщений, написанных до его входа', 'uk': 'У групах новий учасник більше не бачить цитат повідомлень, написаних до його входу', 'en': 'In groups, a new member no longer sees quotes of messages written before they joined'}, {'t': 'better', 'ru': 'Вход в лаунчере на компьютере, где им полгода не пользовались, сбрасывается сам — для безопасности', 'uk': 'Вхід у лаунчері на комп’ютері, де ним пів року не користувалися, скидається сам — для безпеки', 'en': 'Launcher sign-in on a computer unused for six months is reset automatically — for security'}]}, {'date': '2026-11-08', 'version': '2.14.0', 'title': {'ru': 'Голосовые звонки и демонстрация экрана', 'uk': 'Голосові дзвінки й демонстрація екрана', 'en': 'Voice calls and screen sharing'}, 'items': [{'t': 'new', 'ru': 'Голосовые звонки друзьям прямо из лаунчера: кнопка рядом с чатом на карточке друга, приятный звук вызова, звонок виден в чате', 'uk': 'Голосові дзвінки друзям просто з лаунчера: кнопка поруч із чатом на картці друга, приємний звук виклику, дзвінок видно в чаті', 'en': 'Voice calls to friends right from the launcher: a button next to the chat on a friend’s card, a pleasant ringtone, calls show up in the chat'}, {'t': 'new', 'ru': 'Звонки в группах: вызов приходит всем, кто в сети, а опоздавшие заходят в уже идущий разговор', 'uk': 'Дзвінки в групах: виклик приходить усім, хто в мережі, а ті, хто запізнився, заходять у вже наявну розмову', 'en': 'Group calls: everyone online gets the call, and latecomers join the ongoing conversation'}, {'t': 'new', 'ru': 'Демонстрация экрана в HD и 60 кадров: целый монитор или окно одной программы, до четырёх экранов сразу, режим «на весь экран»', 'uk': 'Демонстрація екрана в HD і 60 кадрів: цілий монітор або вікно однієї програми, до чотирьох екранів одразу, режим «на весь екран»', 'en': 'Screen sharing in HD at 60 fps: a whole monitor or a single app window, up to four screens at once, full-screen mode'}, {'t': 'new', 'ru': 'Сквозное шифрование звонков, переписки, голосовых и скриншотов: ключи только на ваших компьютерах, даже сервер не может прочитать или подслушать', 'uk': 'Наскрізне шифрування дзвінків, листування, голосових і скриншотів: ключі лише на ваших комп’ютерах, навіть сервер не може прочитати чи підслухати', 'en': 'End-to-end encryption for calls, chats, voice notes and screenshots: keys stay on your computers, even the server can’t read or listen in'}, {'t': 'better', 'ru': 'Шумоподавление на нейросети: убирает клавиатуру, мышку и вентилятор, голос остаётся чистым', 'uk': 'Шумозаглушення на нейромережі: прибирає клавіатуру, мишку й вентилятор, голос лишається чистим', 'en': 'Neural noise suppression: removes keyboard, mouse and fan noise while your voice stays clear'}, {'t': 'better', 'ru': 'Кнопки микрофона и наушников в звонке, значки на аватарках; в настройках — выбор микрофона и устройства вывода, проверка звука', 'uk': 'Кнопки мікрофона й навушників у дзвінку, значки на аватарках; у налаштуваннях — вибір мікрофона й пристрою виводу, перевірка звуку', 'en': 'Microphone and headphone buttons in calls with badges on avatars; settings let you pick the microphone and output device and test the sound'}]}, {'date': '2026-11-06', 'version': '2.13.2', 'title': {'ru': 'Свои шрифты и плавные мелочи', 'uk': 'Свої шрифти й плавні дрібниці', 'en': 'Own fonts and smooth details'}, 'items': [{'t': 'fix', 'ru': 'Сайт и лаунчер больше не берут шрифты с Google: текст сразу рисуется правильным шрифтом и не «перезагружается» при переходе между страницами', 'uk': 'Сайт і лаунчер більше не беруть шрифти з Google: текст одразу малюється правильним шрифтом і не «перезавантажується» під час переходу між сторінками', 'en': 'The site and the launcher no longer load fonts from Google: text is drawn in the right font right away and doesn’t “reload” when you switch pages'}, {'t': 'better', 'ru': 'Выбор версии в «Наборе для съёмки» — новый список в стиле лаунчера, версии сгруппированы', 'uk': 'Вибір версії в «Наборі для зйомки» — новий список у стилі лаунчера, версії згруповано', 'en': 'Version choice in the “Recording kit” is a new launcher-style list with grouped versions'}, {'t': 'fix', 'ru': 'Ответы в «Частых вопросах» на сайте раскрываются и закрываются плавно — без рывка в начале и в конце', 'uk': 'Відповіді в «Частих питаннях» на сайті розкриваються й закриваються плавно — без ривка на початку й у кінці', 'en': 'Answers in the site FAQ open and close smoothly — no jerk at the start or end'}]}, {'date': '2026-11-06', 'version': '2.13.1', 'title': {'ru': 'Вкладки и страницы без прыжков', 'uk': 'Вкладки й сторінки без стрибків', 'en': 'Tabs and pages without jumps'}, 'items': [{'t': 'fix', 'ru': 'При входе во вкладку лаунчера текст больше не подпрыгивает: страница не пересобирается, если ничего не поменялось, а карточки не «всплывают» заново', 'uk': 'Під час входу у вкладку лаунчера текст більше не підстрибує: сторінка не перезбирається, якщо нічого не змінилося, а картки не «спливають» заново', 'en': 'Opening a launcher tab no longer makes the text jump: the page isn’t rebuilt when nothing changed, and cards don’t pop in again'}, {'t': 'fix', 'ru': '«Серверы»: после опроса обновляется только карточка, у которой сменился пинг или онлайн, а не весь список', 'uk': '«Сервери»: після опитування оновлюється тільки картка, у якої змінився пінг або онлайн, а не весь список', 'en': '“Servers”: after a ping only the card whose ping or online count changed is updated, not the whole list'}, {'t': 'fix', 'ru': 'Сайт: твой ник в шапке виден сразу (раньше сначала мелькало «Войти»), а в кабинете больше не мелькает «Войди в аккаунт»', 'uk': 'Сайт: твій нік у шапці видно одразу (раніше спершу миготіло «Увійти»), а в кабінеті більше не миготить «Увійди в акаунт»', 'en': 'Site: your nickname shows in the header right away (before, “Log in” flashed first), and the account page no longer flashes “Log in to your account”'}]}, {'date': '2026-11-06', 'version': '2.13.0', 'title': {'ru': 'Для авторов: «Медиа», эфиры и набор для съёмки', 'uk': 'Для авторів: «Медіа», ефіри й набір для зйомки', 'en': 'For creators: Media, live streams and a recording kit'}, 'items': [{'t': 'new', 'ru': 'Раздел «Медиа» на сайте и в лаунчере: кто из авторов сейчас в эфире, свежие видео про Minecraft и топ авторов месяца', 'uk': 'Розділ «Медіа» на сайті й у лаунчері: хто з авторів зараз в ефірі, свіжі відео про Minecraft і топ авторів місяця', 'en': '“Media” on the site and in the launcher: which authors are live, fresh Minecraft videos and the top authors of the month'}, {'t': 'new', 'ru': '«Набор для съёмки» — отдельная сборка в один клик: Replay Mod (запись и монтаж с полётом камеры), шейдеры, плавный зум, «живая» камера и чистый кадр. Без Freecam — за него банят на серверах', 'uk': '«Набір для зйомки» — окрема збірка в один клік: Replay Mod (запис і монтаж із польотом камери), шейдери, плавний зум, «жива» камера й чистий кадр. Без Freecam — за нього банять на серверах', 'en': '“Recording kit” — a separate one-click profile: Replay Mod (recording and editing with camera paths), shaders, smooth zoom, a living camera and a clean shot. No Freecam — servers ban for it'}, {'t': 'new', 'ru': 'Стань автором Mogg: заявка на роль YouTube/Media прямо в личном кабинете. Авторам — своя страница mogglauncher.fun/@ник и ссылка со статистикой: переходы, регистрации, скачивания', 'uk': 'Стань автором Mogg: заявка на роль YouTube/Media прямо в особистому кабінеті. Авторам — своя сторінка mogglauncher.fun/@нік і посилання зі статистикою: переходи, реєстрації, завантаження', 'en': 'Become a Mogg author: apply for the YouTube/Media role in your account. Authors get a page mogglauncher.fun/@nick and a link with stats: visits, sign-ups, downloads'}, {'t': 'new', 'ru': 'Кнопка «🔴 Я в эфире» в лаунчере и на сайте — авторов в эфире видно наверху «Медиа», а на кнопке меню горит счётчик', 'uk': 'Кнопка «🔴 Я в ефірі» в лаунчері й на сайті — авторів в ефірі видно вгорі «Медіа», а на кнопці меню горить лічильник', 'en': '“🔴 I’m live” in the launcher and on the site — live authors are shown at the top of “Media” with a counter on the menu button'}, {'t': 'better', 'ru': 'На невысоком окне кнопки меню слева чуть меньше — все помещаются; на телефоне сайт больше не вылезает за край экрана', 'uk': 'У невисокому вікні кнопки меню ліворуч трохи менші — усі вміщаються; на телефоні сайт більше не вилазить за край екрана', 'en': 'On a short window the left menu buttons are a bit smaller so all fit; on phones the site no longer overflows the screen'}]}, {'date': '2026-11-05', 'version': '2.12.2', 'title': {'ru': 'У нас появился Discord-сервер', 'uk': 'У нас з’явився Discord-сервер', 'en': 'We now have a Discord server'}, 'items': [{'t': 'new', 'ru': 'Наш Discord-сервер: новости, помощь и с кем поиграть. Ссылка — в «О лаунчере», на сайте и в боте', 'uk': 'Наш Discord-сервер: новини, допомога й з ким пограти. Посилання — у «Про лаунчер», на сайті й у боті', 'en': 'Our Discord server: news, help and people to play with. The link is in “About”, on the site and in the bot'}, {'t': 'new', 'ru': 'В «О лаунчере» появился блок «Сообщество»: Discord, Telegram-канал и официальный бот', 'uk': 'У «Про лаунчер» з’явився блок «Спільнота»: Discord, Telegram-канал і офіційний бот', 'en': '“About” now has a “Community” block: Discord, the Telegram channel and the official bot'}, {'t': 'better', 'ru': 'Нет друзей в сети или пока нет друзей — в «Друзьях» подскажем, где найти напарника', 'uk': 'Немає друзів у мережі чи поки немає друзів — у «Друзях» підкажемо, де знайти напарника', 'en': 'No friends online or no friends yet — “Friends” now shows where to find someone to play with'}]}, {'date': '2026-11-05', 'version': '2.12.1', 'title': {'ru': 'Время в лаунчере не теряется после обновления', 'uk': 'Час у лаунчері не губиться після оновлення', 'en': 'Launcher time isn’t lost after updating'}, 'items': [{'t': 'new', 'ru': 'Официальный Telegram-бот @Mogglauncher_bot: твой профиль и кто из друзей в сети, уведомления, когда лаунчер закрыт (заявки в друзья, приглашения в мир, сообщения, ответы поддержки), новости и гайды. Вход на сайт через Telegram теперь тоже через него', 'uk': 'Офіційний Telegram-бот @Mogglauncher_bot: твій профіль і хто з друзів у мережі, сповіщення, коли лаунчер закритий (заявки в друзі, запрошення у світ, повідомлення, відповіді підтримки), новини й гайди. Вхід на сайт через Telegram тепер теж через нього', 'en': 'Official Telegram bot @Mogglauncher_bot: your profile and which friends are online, notifications while the launcher is closed (friend requests, world invites, messages, support replies), news and guides. Signing in to the site with Telegram now goes through it too'}, {'t': 'new', 'ru': 'Бот теперь говорит на русском, украинском и английском: при первом запуске выбираешь язык одной кнопкой, потом его можно сменить в «⚙️ Настройки»', 'uk': 'Бот тепер говорить українською, російською й англійською: під час першого запуску обираєш мову однією кнопкою, потім її можна змінити в «⚙️ Налаштування»', 'en': 'The bot now speaks Russian, Ukrainian and English: pick your language with one tap on first start, change it later in “⚙️ Settings”'}, {'t': 'new', 'ru': 'Кнопка «🤝 Пригласить друга» в боте: твоя ссылка, кнопка «Поделиться» и сколько друзей осталось до следующей награды', 'uk': 'Кнопка «🤝 Запросити друга» в боті: твоє посилання, кнопка «Поділитися» й скільки друзів лишилося до наступної нагороди', 'en': '“🤝 Invite a friend” in the bot: your link, a “Share” button and how many friends are left until the next reward'}, {'t': 'new', 'ru': 'Бот сообщит, когда выйдет новая версия лаунчера: коротко что нового и кнопка «Скачать». Не нужно — выключи в «⚙️ Настройки»', 'uk': 'Бот повідомить, коли вийде нова версія лаунчера: коротко що нового й кнопка «Завантажити». Не потрібно — вимкни в «⚙️ Налаштування»', 'en': 'The bot tells you when a new launcher version is out: a short “what’s new” and a “Download” button. Don’t want it? Turn it off in “⚙️ Settings”'}, {'t': 'better', 'ru': 'Лаунчер учитывает время, сыгранное в прошлых версиях: по журналам игры на компьютере и по данным сайта (если ты вошёл в аккаунт). Обновился — счётчик не начинается с нуля', 'uk': 'Лаунчер враховує час, зіграний у минулих версіях: за журналами гри на комп’ютері й за даними сайту (якщо ти увійшов в акаунт). Оновився — лічильник не починається з нуля', 'en': 'The launcher now counts time played in earlier versions — from the game logs on your PC and from the site (if you’re signed in). Updating no longer resets the counter'}]}, {'date': '2026-11-04', 'version': '2.12.0', 'title': {'ru': 'Отзывы прямо из лаунчера', 'uk': 'Відгуки прямо з лаунчера', 'en': 'Reviews right from the launcher'}, 'items': [{'t': 'new', 'ru': 'После 5 часов в лаунчере он спросит «Как вам наш лаунчер?» — поставь от 1 до 5 звёзд и, если хочешь, напиши пару слов. Можно нажать «Позже» или «Не спрашивать»', 'uk': 'Після 5 годин у лаунчері він спитає «Як вам наш лаунчер?» — постав від 1 до 5 зірок і, якщо хочеш, напиши кілька слів. Можна натиснути «Пізніше» або «Не питати»', 'en': 'After 5 hours in the launcher it asks “How do you like our launcher?” — give 1 to 5 stars and add a few words if you like. You can press “Later” or “Don’t ask again”'}, {'t': 'new', 'ru': 'На сайте появились «Отзывы»: средняя оценка и честные отзывы игроков — на главной и на отдельной странице', 'uk': 'На сайті з’явилися «Відгуки»: середня оцінка й чесні відгуки гравців — на головній і на окремій сторінці', 'en': 'The site now has “Reviews”: the average rating and honest player reviews — on the home page and on their own page'}, {'t': 'better', 'ru': 'Нет интернета — отзыв сохранится и отправится сам, когда связь появится. Изменить оценку можно в «О лаунчере» → «Оценить лаунчер»', 'uk': 'Немає інтернету — відгук збережеться й надішлеться сам, коли з’явиться зв’язок. Змінити оцінку можна в «Про лаунчер» → «Оцінити лаунчер»', 'en': 'No internet — the review is saved and sent once you’re back online. Change your rating any time in “About” → “Rate the launcher”'}]}, {'date': '2026-11-04', 'version': '2.11.0', 'title': {'ru': 'Змейка, пересылка и «Сообщить о проблеме»', 'uk': 'Змійка, пересилання й «Повідомити про проблему»', 'en': 'Snake, forwarding and “Report a problem”'}, 'items': [{'t': 'new', 'ru': 'Змейка прямо в лаунчере: собирай яблочки и расти, пока не займёшь всё поле. Пока качается новая версия, лаунчер сам предложит поиграть', 'uk': 'Змійка прямо в лаунчері: збирай яблучка й рости, доки не займеш усе поле. Поки завантажується нова версія, лаунчер сам запропонує пограти', 'en': 'Snake right in the launcher: collect apples and grow until you fill the whole board. While a new version downloads, the launcher offers a game'}, {'t': 'new', 'ru': '«Сообщить о проблеме»: обращение в поддержку прямо из лаунчера — логи игры и данные о ПК прикладываются сами. Кнопка в консоли, в «О лаунчере» и в окне вылета', 'uk': '«Повідомити про проблему»: звернення в підтримку прямо з лаунчера — логи гри й дані про ПК додаються самі. Кнопка в консолі, у «Про лаунчер» і у вікні вильоту', 'en': '“Report a problem”: contact support right from the launcher — game logs and PC info are attached automatically. The button is in the console, “About” and the crash window'}, {'t': 'new', 'ru': 'Пересылка сообщений: в другой чат или группу, по одному или сразу несколько — с подписью «Переслано от …». Голосовые и скриншоты тоже пересылаются', 'uk': 'Пересилання повідомлень: в інший чат або групу, по одному чи одразу кілька — з підписом «Переслано від …». Голосові й скриншоти теж пересилаються', 'en': 'Forward messages to another chat or group, one or several at once, with “Forwarded from …”. Voice messages and screenshots too'}, {'t': 'new', 'ru': '«Печатает…» — видно, когда друг набирает сообщение, в личке и в группах', 'uk': '«Друкує…» — видно, коли друг набирає повідомлення, в особистих і в групах', 'en': '“Typing…” — see when a friend is writing, in private chats and groups'}, {'t': 'new', 'ru': 'Режим стримера в «Настройках»: адреса серверов, переписка и консоль размыты (наведи — покажется), а в Discord не видно адреса сервера', 'uk': 'Режим стрімера в «Налаштуваннях»: адреси серверів, листування й консоль розмиті (наведи — покажеться), а в Discord не видно адреси сервера', 'en': 'Streamer mode in Settings: server addresses, chats and the console are blurred (hover to reveal), and Discord doesn’t show the server address'}]}, {'date': '2026-11-03', 'version': '2.10.2', 'title': {'ru': 'Совместная игра без лагов из-за VPN', 'uk': 'Спільна гра без лагів через VPN', 'en': 'Co-op without VPN lag'}, 'items': [{'t': 'fix', 'ru': 'Если на компьютере включён VPN, в мире друга мог быть пинг 500–600 мс: VPN гнал игру кружным путём. Теперь лаунчер сам проверяет пути до нашего сервера и выбирает самый быстрый — у нас было 600 → 47 мс', 'uk': 'Якщо на комп’ютері ввімкнено VPN, у світі друга міг бути пінг 500–600 мс: VPN гнав гру кружним шляхом. Тепер лаунчер сам перевіряє шляхи до нашого сервера й обирає найшвидший — у нас було 600 → 47 мс', 'en': 'With a VPN on your PC, a friend’s world could have 500–600 ms ping because the VPN routed the game the long way. The launcher now checks the paths to our server and picks the fastest — in our test 600 → 47 ms'}, {'t': 'better', 'ru': 'Мимо VPN идёт только совместная игра — сайты и всё остальное работают как раньше. Если напрямую до сервера не достучаться, лаунчер пойдёт через VPN', 'uk': 'Повз VPN іде тільки спільна гра — сайти й усе інше працюють як раніше. Якщо напряму до сервера не достукатися, лаунчер піде через VPN', 'en': 'Only co-op bypasses the VPN — websites and everything else work as before. If our server can’t be reached directly, the launcher goes through the VPN'}]}, {'date': '2026-11-03', 'version': '2.10.1', 'title': {'ru': 'Код сборки копирует все моды точь-в-точь', 'uk': 'Код збірки копіює всі моди один в один', 'en': 'Build codes copy all mods exactly'}, 'items': [{'t': 'better', 'ru': 'Код сборки теперь передаёт всю папку модов: у друга окажутся точно такие же файлы — даже свои моды и скачанные не с Modrinth', 'uk': 'Код збірки тепер передає всю папку модів: у друга опиняться точно такі самі файли — навіть свої моди й завантажені не з Modrinth', 'en': 'A build code now carries the whole mods folder: your friend gets exactly the same files — even your own mods and ones not from Modrinth'}, {'t': 'better', 'ru': 'Моды с Modrinth друг скачает оттуда, остальные лаунчер загрузит на наш сайт (до 100 МБ на мод). Каждый файл сверяется по контрольной сумме', 'uk': 'Моди з Modrinth друг завантажить звідти, решту лаунчер вивантажить на наш сайт (до 100 МБ на мод). Кожен файл звіряється за контрольною сумою', 'en': 'Modrinth mods download from there, the rest are uploaded to our site (up to 100 MB per mod). Every file is checked by its checksum'}, {'t': 'better', 'ru': 'В мире с модами друг тоже получает полную копию сборки хозяина', 'uk': 'У світі з модами друг теж отримує повну копію збірки господаря', 'en': 'Joining a modded world also gives your friend a full copy of the host’s build'}, {'t': 'better', 'ru': 'Если в коде есть моды не с Modrinth, лаунчер честно предупредит: ставь только от того, кому доверяешь', 'uk': 'Якщо в коді є моди не з Modrinth, лаунчер чесно попередить: став тільки від того, кому довіряєш', 'en': 'If a code has mods not from Modrinth, the launcher warns you honestly: install only from someone you trust'}]}, {'date': '2026-11-03', 'version': '2.10.0', 'title': {'ru': 'Позвать в мир, статусы и скриншоты в чате', 'uk': 'Покликати у світ, статуси й скриншоти в чаті', 'en': 'Invite to your world, statuses and screenshots in chat'}, 'items': [{'t': 'new', 'ru': 'Кнопка «Позвать» на карточке друга: у него сразу всплывёт «Вася зовёт тебя в свой мир» с кнопкой «Зайти»', 'uk': 'Кнопка «Покликати» на картці друга: у нього одразу спливе «Вася кличе тебе у свій світ» з кнопкою «Зайти»', 'en': 'An “Invite” button on a friend’s card: they instantly get “Vasya invites you to their world” with a “Join” button'}, {'t': 'new', 'ru': 'Если в мире хозяина моды, лаунчер друга сам предложит поставить такую же сборку и сразу зайдёт в мир', 'uk': 'Якщо у світі господаря моди, лаунчер друга сам запропонує поставити таку саму збірку й одразу зайде у світ', 'en': 'If the host’s world has mods, your friend’s launcher offers to install the same build and joins right after'}, {'t': 'new', 'ru': 'Пинг до мира друга прямо на кнопке «Зайти в мир» — зелёный, жёлтый или красный', 'uk': 'Пінг до світу друга прямо на кнопці «Зайти у світ» — зелений, жовтий або червоний', 'en': 'Ping to a friend’s world right on the “Join world” button — green, yellow or red'}, {'t': 'new', 'ru': 'Статусы: «Ищу с кем поиграть», «Не беспокоить» (без звуков и всплывашек) и «Невидимка» — нажми на статус под своим ником', 'uk': 'Статуси: «Шукаю, з ким пограти», «Не турбувати» (без звуків і спливашок) і «Невидимка» — натисни на статус під своїм ніком', 'en': 'Statuses: “Looking for someone to play with”, “Do not disturb” (no sounds or pop-ups) and “Invisible” — click the status under your nickname'}, {'t': 'new', 'ru': 'Скриншоты в чате: кнопка 🖼 рядом с микрофоном и «Отправить другу» в галерее — в личку или в группу, с подписью', 'uk': 'Скриншоти в чаті: кнопка 🖼 поруч із мікрофоном і «Надіслати другові» в галереї — в особисті або в групу, з підписом', 'en': 'Screenshots in chat: the 🖼 button next to the mic and “Send to a friend” in the gallery — to a private chat or a group, with a caption'}, {'t': 'new', 'ru': 'На сайте появились «Гайды»: как поиграть с другом без сервера, поделиться сборкой, поставить моды и другое', 'uk': 'На сайті з’явилися «Гайди»: як пограти з другом без сервера, поділитися збіркою, поставити моди й інше', 'en': 'The site now has “Guides”: how to play with a friend without a server, share a build, install mods and more'}, {'t': 'fix', 'ru': 'Повторная отправка голосового, которое не ушло из-за связи, теперь работает', 'uk': 'Повторне надсилання голосового, яке не пішло через зв’язок, тепер працює', 'en': 'Re-sending a voice message that failed because of the connection now works'}]}, {'date': '2026-11-03', 'version': '2.9.0', 'title': {'ru': 'Совместная игра, группы и голосовые', 'uk': 'Спільна гра, групи й голосові', 'en': 'Co-op, group chats and voice messages'}, 'items': [{'t': 'new', 'ru': 'Совместная игра без своего сервера: открой мир «для сети» (Esc → «Открыть для сети») — друзья увидят кнопку «Зайти в мир» и зайдут к тебе через наш сервер, даже без лицензии', 'uk': 'Спільна гра без свого сервера: відкрий світ «для мережі» (Esc → «Відкрити для мережі») — друзі побачать кнопку «Зайти у світ» і зайдуть до тебе через наш сервер, навіть без ліцензії', 'en': 'Co-op without your own server: open your world to LAN (Esc → “Open to LAN”) — friends will see a “Join world” button and join you through our relay, even without a licence'}, {'t': 'new', 'ru': 'Сам выбираешь, кого пускать в мир: всех друзей, только отмеченных или никого. Остальные даже не видят, что мир открыт', 'uk': 'Сам обираєш, кого пускати у світ: усіх друзів, тільки позначених або нікого. Решта навіть не бачить, що світ відкрито', 'en': 'You choose who can join: all friends, only the ones you pick, or nobody. Others don’t even see that the world is open'}, {'t': 'new', 'ru': 'Групповые чаты: собери от 3 до 10 друзей в одну беседу. Создатель может добавлять и удалять участников и переименовывать группу', 'uk': 'Групові чати: збери від 3 до 10 друзів в одну розмову. Творець може додавати й видаляти учасників і перейменовувати групу', 'en': 'Group chats: bring 3 to 10 friends into one conversation. The creator can add and remove members and rename the group'}, {'t': 'new', 'ru': 'Голосовые сообщения до минуты — в личных и групповых чатах. Нажми микрофон, скажи и отправь', 'uk': 'Голосові повідомлення до хвилини — в особистих і групових чатах. Натисни мікрофон, скажи й надішли', 'en': 'Voice messages up to a minute — in private and group chats. Tap the mic, speak and send'}, {'t': 'new', 'ru': 'Поделиться сборкой по коду: друг вводит 6 символов — и у него появляется такая же сборка, а моды сами скачиваются с Modrinth', 'uk': 'Поділитися збіркою за кодом: друг вводить 6 символів — і в нього з’являється така сама збірка, а моди самі завантажуються з Modrinth', 'en': 'Share a build with a code: your friend enters 6 characters and gets the same build, with mods downloaded from Modrinth automatically'}, {'t': 'new', 'ru': 'Галерея скриншотов прямо в лаунчере: снимки по дням, просмотр на весь экран, копирование в один клик (удобно вставлять в Discord и Telegram)', 'uk': 'Галерея скриншотів прямо в лаунчері: знімки по днях, перегляд на весь екран, копіювання в один клік (зручно вставляти в Discord і Telegram)', 'en': 'Screenshot gallery right in the launcher: shots by day, full-screen viewer, one-click copy (handy for Discord and Telegram)'}, {'t': 'new', 'ru': 'Вход на сайт через Telegram без пароля — привяжи Telegram в личном кабинете', 'uk': 'Вхід на сайт через Telegram без пароля — прив’яжи Telegram в особистому кабінеті', 'en': 'Sign in to the site with Telegram, no password — link Telegram in your account'}]}, {'date': '2026-11-03', 'version': '2.8.0', 'title': {'ru': 'Лаунчер на украинском и английском', 'uk': 'Лаунчер українською й англійською', 'en': 'Launcher in Ukrainian and English'}, 'items': [{'t': 'new', 'ru': 'Лаунчер теперь полностью на трёх языках: русском, украинском и английском. Язык меняется в «Настройках»', 'uk': 'Лаунчер тепер повністю трьома мовами: українською, російською й англійською. Мова змінюється в «Налаштуваннях»', 'en': 'The launcher is now fully available in three languages: Russian, Ukrainian and English. Change it in Settings'}, {'t': 'better', 'ru': 'При первом запуске лаунчер сам выбирает язык по языку Windows', 'uk': 'Під час першого запуску лаунчер сам обирає мову за мовою Windows', 'en': 'On first launch the launcher picks the language from your Windows language'}, {'t': 'better', 'ru': 'Статус в Discord тоже на выбранном языке', 'uk': 'Статус у Discord теж обраною мовою', 'en': 'Your Discord status follows the chosen language too'}, {'t': 'new', 'ru': 'Живые фоны главного меню заработали на Forge 1.20.6 — теперь на Forge их 32 версии', 'uk': 'Живі фони головного меню запрацювали на Forge 1.20.6 — тепер на Forge їх 32 версії', 'en': 'Live main menu backgrounds now work on Forge 1.20.6 — 32 Forge versions in total'}]}, {'date': '2026-11-02', 'version': '2.7.9', 'title': {'ru': 'Анимированные аватарки', 'uk': 'Анімовані аватарки', 'en': 'Animated avatars'}, 'items': [{'t': 'new', 'ru': 'Победители розыгрышей в нашем Telegram-канале получают анимированную аватарку: GIF оживает у всех в друзьях и в чате', 'uk': 'Переможці розіграшів у нашому Telegram-каналі отримують анімовану аватарку: GIF оживає в усіх у друзях і в чаті', 'en': 'Giveaway winners in our Telegram channel get an animated avatar: their GIF comes alive for everyone in friends and chat'}]}, {'date': '2026-11-02', 'version': '2.7.8', 'title': {'ru': 'Мелкие исправления', 'uk': 'Дрібні виправлення', 'en': 'Small fixes'}, 'items': [{'t': 'fix', 'ru': 'Плашка «Доступно обновление» больше не закрывает список версий и окна — пока они открыты, она прячется', 'uk': 'Плашка «Доступне оновлення» більше не закриває список версій і вікна — поки вони відкриті, вона ховається', 'en': 'The “Update available” pill no longer covers the version list and dialogs — it hides while they are open'}, {'t': 'fix', 'ru': 'На сайте поправлен значок Telegram', 'uk': 'На сайті виправлено значок Telegram', 'en': 'Fixed the Telegram icon on the site'}]}, {'date': '2026-11-02', 'version': '2.7.7', 'title': {'ru': 'Пригласи друга', 'uk': 'Запроси друга', 'en': 'Invite a friend'}, 'items': [{'t': 'new', 'ru': 'Приглашения: в кабинете на сайте есть твоя ссылка. Друг засчитывается, когда зарегистрируется по ней и наиграет 2 часа', 'uk': 'Запрошення: у кабінеті на сайті є твоє посилання. Друг зараховується, коли зареєструється за ним і награє 2 години', 'en': 'Invites: your link is in your account on the site. A friend counts once they sign up with it and play 2 hours'}, {'t': 'new', 'ru': 'Награды за друзей: рамка аватарки «Изумруд», светящийся ник, значок «Друг Mogg» и анимированная золотая рамка — их видят все в друзьях и чате', 'uk': 'Нагороди за друзів: рамка аватарки «Смарагд», нік, що світиться, значок «Друг Mogg» і анімована золота рамка — їх бачать усі в друзях і чаті', 'en': 'Rewards for friends: the Emerald avatar frame, a glowing nickname, the “Mogg Friend” badge and an animated gold frame — everyone sees them in friends and chat'}, {'t': 'new', 'ru': 'Кнопка «Пригласить» в разделе «Друзья» — со счётчиком засчитанных друзей', 'uk': 'Кнопка «Запросити» в розділі «Друзі» — з лічильником зарахованих друзів', 'en': 'An “Invite” button in Friends — with a counter of friends who counted'}, {'t': 'new', 'ru': 'Готовим Новый год: с 20 декабря по 10 января в лаунчере пойдёт снег, в игре появится фон меню «Зима», а все, кто зайдёт, получат новогоднюю рамку', 'uk': 'Готуємо Новий рік: з 20 грудня до 10 січня в лаунчері падатиме сніг, у грі з’явиться фон меню «Зима», а всі, хто зайде, отримають новорічну рамку', 'en': 'Getting ready for New Year: from December 20 to January 10 it will snow in the launcher, a “Winter” menu background appears in game, and everyone who logs in gets a New Year frame'}]}, {'date': '2026-11-02', 'version': '2.7.6', 'title': {'ru': 'Чище и легче', 'uk': 'Чистіше й легше', 'en': 'Cleaner and lighter'}, 'items': [{'t': 'better', 'ru': 'Лаунчер больше не добавляет в игру свой мод с функциями. Обычная игра и OptiFine запускаются как есть, без лишних модов', 'uk': 'Лаунчер більше не додає в гру свій мод з функціями. Звичайна гра й OptiFine запускаються як є, без зайвих модів', 'en': 'The launcher no longer adds its own in-game features mod. Vanilla and OptiFine launch as they are, without extra mods'}, {'t': 'better', 'ru': 'Живые фоны главного меню остаются — на Fabric, Forge и Forge + OptiFine', 'uk': 'Живі фони головного меню залишаються — на Fabric, Forge і Forge + OptiFine', 'en': 'Live main menu backgrounds stay — on Fabric, Forge and Forge + OptiFine'}]}, {'date': '2026-11-02', 'version': '2.7.5', 'title': {'ru': 'Исправления Forge', 'uk': 'Виправлення Forge', 'en': 'Forge fixes'}, 'items': [{'t': 'fix', 'ru': 'Forge 1.20.3 снова запускается', 'uk': 'Forge 1.20.3 знову запускається', 'en': 'Forge 1.20.3 launches again'}, {'t': 'better', 'ru': 'Живые фоны главного меню заработали на Forge 1.20.3, 1.21.9 и 1.21.10', 'uk': 'Живі фони головного меню запрацювали на Forge 1.20.3, 1.21.9 і 1.21.10', 'en': 'Live main menu backgrounds now work on Forge 1.20.3, 1.21.9 and 1.21.10'}]}, {'date': '2026-11-02', 'version': '2.7.4', 'title': {'ru': 'Фоны меню на Forge', 'uk': 'Фони меню на Forge', 'en': 'Menu backgrounds on Forge'}, 'items': [{'t': 'better', 'ru': 'Живые фоны главного меню теперь работают на Forge почти на всех версиях — от 1.16.5 до 26.3', 'uk': 'Живі фони головного меню тепер працюють на Forge майже на всіх версіях — від 1.16.5 до 26.3', 'en': 'Live main menu backgrounds now work on Forge on almost every version — from 1.16.5 to 26.3'}]}, {'date': '2026-11-01', 'version': '2.7.3', 'title': {'ru': 'Фоны меню на всех версиях', 'uk': 'Фони меню на всіх версіях', 'en': 'Menu backgrounds on every version'}, 'items': [{'t': 'better', 'ru': 'Живые фоны главного меню теперь работают ещё на 11 версиях: 1.15, 1.15.1, 1.16, 1.16.1, 1.19, 1.20.5, 1.20.6 и 26.1–26.2', 'uk': 'Живі фони головного меню тепер працюють ще на 11 версіях: 1.15, 1.15.1, 1.16, 1.16.1, 1.19, 1.20.5, 1.20.6 і 26.1–26.2', 'en': 'Live main menu backgrounds now also work on 11 more versions: 1.15, 1.15.1, 1.16, 1.16.1, 1.19, 1.20.5, 1.20.6 and 26.1–26.2'}, {'t': 'fix', 'ru': 'На 1.14–1.15 фон меню больше не затянут светлой дымкой', 'uk': 'На 1.14–1.15 фон меню більше не затягнутий світлим серпанком', 'en': 'On 1.14–1.15 the menu background is no longer covered by a light haze'}, {'t': 'fix', 'ru': 'Если под кнопками меню мало места, квадратики выбора фона встают справа и не налезают на надписи', 'uk': 'Якщо під кнопками меню мало місця, квадратики вибору фону стають праворуч і не налазять на написи', 'en': "When there's little room under the menu buttons, the background swatches move to the right instead of covering the text"}]}, {'date': '2026-10-31', 'version': '2.7.2', 'title': {'ru': 'Живые фоны главного меню', 'uk': 'Живі фони головного меню', 'en': 'Live main menu backgrounds'}, 'items': [{'t': 'new', 'ru': 'В главном меню Minecraft под кнопками появились квадратики выбора фона — работает на Fabric, Forge и OptiFine от 1.14 до 26.3', 'uk': 'У головному меню Minecraft під кнопками з’явилися квадратики вибору фону — працює на Fabric, Forge і OptiFine від 1.14 до 26.3', 'en': 'Background swatches under the buttons in the Minecraft main menu — works on Fabric, Forge and OptiFine from 1.14 to 26.3'}, {'t': 'new', 'ru': 'Четыре живых фона: Сакура с падающими лепестками, Закат, Джунгли со светлячками и Пещера', 'uk': 'Чотири живі фони: Сакура з пелюстками, що падають, Захід сонця, Джунглі зі світлячками й Печера', 'en': 'Four live backgrounds: Cherry with falling petals, Sunset, Jungle with fireflies, and Cave'}, {'t': 'new', 'ru': 'В Пещере у костра сидит Стив с псом: он оглядывается и моргает, а от огня и лавы летят искры', 'uk': 'У Печері біля вогнища сидить Стів із собакою: він озирається й кліпає, а від вогню й лави летять іскри', 'en': 'In the Cave, Steve sits by the campfire with his dog: he looks around and blinks while sparks rise from the fire and lava'}, {'t': 'better', 'ru': 'Фон медленно «дышит» камерой и плавно сменяется — глазам приятно', 'uk': 'Фон повільно «дихає» камерою й плавно змінюється — очам приємно', 'en': 'The background slowly drifts like a camera and crossfades smoothly — easy on the eyes'}]}, {'date': '2026-10-30', 'version': '2.7.1', 'title': {'ru': 'Твоя роль в лаунчере', 'uk': 'Твоя роль у лаунчері', 'en': 'Your role in the launcher'}, 'items': [{'t': 'new', 'ru': 'В «Друзьях» рядом с твоим ником теперь видно твою роль на сайте', 'uk': 'У «Друзях» поруч із твоїм ніком тепер видно твою роль на сайті', 'en': 'Your site role is now shown next to your nickname in “Friends”'}, {'t': 'new', 'ru': 'На сайте у всех без своей аватарки стоит логотип Mogg', 'uk': 'На сайті в усіх без своєї аватарки стоїть логотип Mogg', 'en': 'Everyone without their own avatar now gets the Mogg logo on the site'}]}, {'date': '2026-10-30', 'version': '2.7.0', 'title': {'ru': 'Роли для авторов', 'uk': 'Ролі для авторів', 'en': 'Creator roles'}, 'items': [{'t': 'new', 'ru': 'Новые роли для авторов контента: Media, Media+, YouTube и YouTube+ — со своими значками', 'uk': 'Нові ролі для авторів контенту: Media, Media+, YouTube і YouTube+ — зі своїми значками', 'en': 'New roles for content creators: Media, Media+, YouTube and YouTube+ — each with its own badge'}, {'t': 'new', 'ru': 'Войти на сайт теперь можно и по нику, а не только по почте', 'uk': 'Увійти на сайт тепер можна й за ніком, а не тільки за поштою', 'en': 'You can now log in to the site with your nickname, not only your email'}]}, {'date': '2026-10-30', 'version': '2.6.9', 'title': {'ru': 'Роли и быстрые аватарки', 'uk': 'Ролі й швидкі аватарки', 'en': 'Roles and fast avatars'}, 'items': [{'t': 'new', 'ru': 'Роли на сайте: Пользователь, Support, Moderator и Admin — роль видно в личном кабинете', 'uk': 'Ролі на сайті: Користувач, Support, Moderator і Admin — роль видно в особистому кабінеті', 'en': 'Site roles: User, Support, Moderator and Admin — shown on your account page'}, {'t': 'new', 'ru': 'Значок команды сайта рядом с ником друга в лаунчере', 'uk': 'Значок команди сайту поруч із ніком друга в лаунчері', 'en': "A team badge next to a friend's nickname in the launcher"}, {'t': 'better', 'ru': 'Аватарки появляются сразу и не качаются заново после перезапуска', 'uk': 'Аватарки з’являються одразу й не завантажуються заново після перезапуску', 'en': "Avatars show up instantly and aren't downloaded again after a restart"}, {'t': 'better', 'ru': 'Друзья и чат отвечают быстрее — лаунчер держит постоянное соединение с сайтом', 'uk': 'Друзі й чат відповідають швидше — лаунчер тримає постійне з’єднання із сайтом', 'en': 'Friends and chat respond faster — the launcher keeps one connection to the site'}, {'t': 'better', 'ru': 'Ники вроде Admin, Moderator или Support больше нельзя занять — никто не выдаст себя за команду', 'uk': 'Ніки на кшталт Admin, Moderator чи Support більше не можна зайняти — ніхто не видасть себе за команду', 'en': "Nicknames like Admin, Moderator or Support can't be taken anymore — nobody can pretend to be the team"}]}, {'date': '2026-10-30', 'version': '2.6.8', 'title': {'ru': 'Любые картинки на аватарку', 'uk': 'Будь-які картинки на аватарку', 'en': 'Any picture as an avatar'}, 'items': [{'t': 'fix', 'ru': 'Аватарки с Pinterest (JFIF) и большие фото теперь загружаются без ошибок', 'uk': 'Аватарки з Pinterest (JFIF) і великі фото тепер завантажуються без помилок', 'en': 'Pinterest pictures (JFIF) and big photos now upload without errors'}, {'t': 'better', 'ru': 'Подходят любые картинки: JPG, PNG, WEBP, GIF, BMP, AVIF — до 30 МБ', 'uk': 'Підходять будь-які картинки: JPG, PNG, WEBP, GIF, BMP, AVIF — до 30 МБ', 'en': 'Any picture works: JPG, PNG, WEBP, GIF, BMP, AVIF — up to 30 MB'}]}, {'date': '2026-10-30', 'version': '2.6.7', 'title': {'ru': 'Аватарки', 'uk': 'Аватарки', 'en': 'Avatars'}, 'items': [{'t': 'new', 'ru': 'Теперь можно поставить свою аватарку: нажми на свою картинку в «Друзьях» и выбери фото', 'uk': 'Тепер можна поставити свою аватарку: натисни на свою картинку в «Друзях» і обери фото', 'en': 'Set your own avatar: click your picture in “Friends” and pick a photo'}, {'t': 'new', 'ru': 'Перед сохранением фото можно подвинуть и приблизить', 'uk': 'Перед збереженням фото можна посунути й наблизити', 'en': 'Move and zoom the photo before saving'}, {'t': 'new', 'ru': 'Аватарки друзей видно в списке, в заявках и в чате', 'uk': 'Аватарки друзів видно в списку, у заявках і в чаті', 'en': "Friends' avatars show up in the list, in requests and in chat"}]}, {'date': '2026-10-30', 'version': '2.6.6', 'title': {'ru': 'Галочки в чате', 'uk': 'Галочки в чаті', 'en': 'Read receipts'}, 'items': [{'t': 'new', 'ru': 'Галочки как в Telegram: одна — сообщение дошло, две — друг прочитал', 'uk': 'Галочки як у Telegram: одна — повідомлення дійшло, дві — друг прочитав', 'en': 'Ticks like in Telegram: one — delivered, two — your friend has read it'}, {'t': 'new', 'ru': 'Пока сообщение отправляется, рядом крутятся часики', 'uk': 'Поки повідомлення надсилається, поруч крутиться годинник', 'en': 'A small clock spins while a message is being sent'}]}, {'date': '2026-10-30', 'version': '2.6.5', 'title': {'ru': 'Чат стал быстрее', 'uk': 'Чат став швидшим', 'en': 'Faster chat'}, 'items': [{'t': 'better', 'ru': 'Сообщения улетают сразу — можно писать подряд, ничего не склеивается и не теряется', 'uk': 'Повідомлення летять одразу — можна писати поспіль, нічого не склеюється й не губиться', 'en': 'Messages are sent instantly — type as fast as you want, nothing merges or gets lost'}, {'t': 'new', 'ru': 'Если пропал интернет, сообщение подсветится красным — нажми, чтобы отправить ещё раз', 'uk': 'Якщо зник інтернет, повідомлення підсвітиться червоним — натисни, щоб надіслати ще раз', 'en': 'If the internet drops, the message turns red — click it to resend'}, {'t': 'fix', 'ru': 'Меню сообщения больше не закрывается само, когда друг что-то пишет', 'uk': 'Меню повідомлення більше не закривається саме, коли друг щось пише', 'en': 'The message menu no longer closes by itself when your friend writes'}]}, {'date': '2026-10-30', 'version': '2.6.3', 'title': {'ru': 'Меню сообщений и настройки чата', 'uk': 'Меню повідомлень і налаштування чату', 'en': 'Message menu and chat settings'}, 'items': [{'t': 'new', 'ru': 'Правый клик по сообщению: ответить, закрепить, скопировать, удалить, выделить несколько', 'uk': 'Правий клік по повідомленню: відповісти, закріпити, скопіювати, видалити, виділити кілька', 'en': 'Right-click a message: reply, pin, copy, delete, select several'}, {'t': 'new', 'ru': 'Можно очистить историю, заблокировать друга или выключить от него уведомления', 'uk': 'Можна очистити історію, заблокувати друга або вимкнути від нього сповіщення', 'en': 'Clear the history, block a friend or mute their notifications'}, {'t': 'new', 'ru': 'Приятные звуки при отправке и получении сообщений', 'uk': 'Приємні звуки під час надсилання й отримання повідомлень', 'en': 'Nice sounds when sending and receiving messages'}]}, {'date': '2026-10-30', 'version': '2.6.1', 'title': {'ru': 'Чат с друзьями', 'uk': 'Чат із друзями', 'en': 'Chat with friends'}, 'items': [{'t': 'new', 'ru': 'У каждого друга появилась кнопка чата — переписывайтесь прямо в лаунчере', 'uk': 'У кожного друга з’явилася кнопка чату — листуйтеся прямо в лаунчері', 'en': 'Every friend now has a chat button — talk right in the launcher'}, {'t': 'better', 'ru': 'Страница друзей обновляется сама каждую секунду и больше не дёргается', 'uk': 'Сторінка друзів оновлюється сама щосекунди й більше не смикається', 'en': 'The friends page refreshes every second by itself and no longer jumps'}, {'t': 'fix', 'ru': 'После обновления лаунчер иногда показывал старый интерфейс — исправили', 'uk': 'Після оновлення лаунчер іноді показував старий інтерфейс — виправили', 'en': 'Fixed the launcher sometimes showing the old interface after an update'}]}, {'date': '2026-10-30', 'version': '2.5.5', 'title': {'ru': 'Мелкие улучшения', 'uk': 'Дрібні покращення', 'en': 'Small improvements'}, 'items': [{'t': 'better', 'ru': 'Ник в лаунчере — до 30 символов', 'uk': 'Нік у лаунчері — до 30 символів', 'en': 'Launcher nickname — up to 30 characters'}, {'t': 'better', 'ru': 'Статус игры в Discord теперь всегда включён', 'uk': 'Статус гри в Discord тепер завжди ввімкнений', 'en': 'Discord game status is now always on'}]}, {'date': '2026-10-29', 'version': '2.5.1', 'title': {'ru': 'Друзья', 'uk': 'Друзі', 'en': 'Friends'}, 'items': [{'t': 'new', 'ru': 'Раздел «Друзья»: добавляй по нику и смотри, кто в сети и на каком сервере играет', 'uk': 'Розділ «Друзі»: додавай за ніком і дивись, хто в мережі й на якому сервері грає', 'en': "“Friends” section: add people by nickname and see who's online and on which server"}, {'t': 'new', 'ru': 'Кнопка «Зайти к другу» — на тот же сервер в один клик', 'uk': 'Кнопка «Зайти до друга» — на той самий сервер в один клік', 'en': '“Join friend” button — the same server in one click'}, {'t': 'new', 'ru': 'Вход через сайт без пароля в лаунчере. Список лаунчеров, где ты вошёл, — в личном кабинете', 'uk': 'Вхід через сайт без пароля в лаунчері. Список лаунчерів, де ти увійшов, — в особистому кабінеті', 'en': "Sign in through the site, no password in the launcher. See where you're signed in from your account page"}, {'t': 'new', 'ru': 'Сайт: красивая страница 404, картинки сайта больше нельзя утащить на рабочий стол', 'uk': 'Сайт: гарна сторінка 404, картинки сайту більше не можна перетягнути на робочий стіл', 'en': 'Site: a nice 404 page, site images can no longer be dragged to the desktop'}]}, {'date': '2026-10-25', 'version': '2.4.9', 'title': {'ru': 'Установщик и поддержка', 'uk': 'Інсталятор і підтримка', 'en': 'Installer and support'}, 'items': [{'t': 'new', 'ru': 'Лаунчер ставится через установщик: ярлыки на рабочем столе и в «Пуске», старые версии удаляются сами', 'uk': 'Лаунчер ставиться через інсталятор: ярлики на робочому столі й у «Пуску», старі версії видаляються самі', 'en': 'The launcher now comes with an installer: desktop and Start menu shortcuts, old versions are removed automatically'}, {'t': 'fix', 'ru': 'Лаунчер пересобрали по-новому — антивирусы ругаются на него гораздо реже', 'uk': 'Лаунчер перезібрали по-новому — антивіруси сваряться на нього значно рідше', 'en': 'The launcher is built a new way — antiviruses flag it much less often'}, {'t': 'new', 'ru': 'Сайт: поддержка — пиши идею или баг, ответ придёт прямо на сайт', 'uk': 'Сайт: підтримка — пиши ідею або баг, відповідь прийде прямо на сайт', 'en': 'Site: support — send an idea or a bug report and get the answer right on the site'}, {'t': 'new', 'ru': 'Наш Telegram-канал с новостями', 'uk': 'Наш Telegram-канал з новинами', 'en': 'Our Telegram channel with news'}]}, {'date': '2026-10-24', 'version': '2.4.4', 'title': {'ru': 'Запуск сайта', 'uk': 'Запуск сайту', 'en': 'Site launch'}, 'items': [{'t': 'new', 'ru': 'Открылся сайт mogglauncher.fun: аккаунты, личный кабинет, русский и английский', 'uk': 'Відкрився сайт mogglauncher.fun: акаунти, особистий кабінет, російська й англійська', 'en': 'mogglauncher.fun is live: accounts, a personal page, Russian and English'}, {'t': 'better', 'ru': 'Обновления лаунчера теперь приходят с нашего сайта', 'uk': 'Оновлення лаунчера тепер приходять з нашого сайту', 'en': 'Launcher updates now come from our site'}, {'t': 'better', 'ru': 'Пока ты играешь, лаунчер ставит анимации на паузу и не отнимает FPS', 'uk': 'Поки ти граєш, лаунчер ставить анімації на паузу й не забирає FPS', 'en': "While you play, the launcher pauses its animations so it doesn't eat your FPS"}]}, {'date': '2026-10-23', 'version': '2.4', 'title': {'ru': 'Больше FPS', 'uk': 'Більше FPS', 'en': 'More FPS'}, 'items': [{'t': 'better', 'ru': 'Лаунчер открывается быстрее, даже если интернет медленный', 'uk': 'Лаунчер відкривається швидше, навіть якщо інтернет повільний', 'en': 'The launcher opens faster even on slow internet'}]}, {'date': '2026-10-22', 'version': '2.3', 'title': {'ru': 'Серверы, сборки и скины', 'uk': 'Сервери, збірки й скіни', 'en': 'Servers, profiles and skins'}, 'items': [{'t': 'new', 'ru': 'Список серверов с пингом и онлайном — заходи в один клик', 'uk': 'Список серверів з пінгом і онлайном — заходь в один клік', 'en': 'Server list with ping and players online — join in one click'}, {'t': 'new', 'ru': 'Сборки: у каждой свои моды, а миры общие', 'uk': 'Збірки: у кожної свої моди, а світи спільні', 'en': 'Profiles: each has its own mods, worlds are shared'}, {'t': 'new', 'ru': 'Свой скин прямо в игре', 'uk': 'Свій скін прямо в грі', 'en': 'Your own skin right in the game'}, {'t': 'new', 'ru': 'Темы, звуки, английский язык и статус в Discord', 'uk': 'Теми, звуки, англійська мова й статус у Discord', 'en': 'Themes, sounds, English language and Discord status'}, {'t': 'new', 'ru': 'Можно запустить несколько игр сразу', 'uk': 'Можна запустити кілька ігор одразу', 'en': 'Run several games at once'}, {'t': 'new', 'ru': 'Помощник при вылетах находит мод-виновника', 'uk': 'Помічник при вильотах знаходить мод-винуватця', 'en': 'The crash helper finds the mod that caused the crash'}]}]
        available = {u.get("version") for u in items if isinstance(u,dict) and isinstance(u.get("version"),str) and u.get("items")}
        items = [u for u in items if isinstance(u,dict) and u.get("items")] + [u for u in fallback if u["version"] not in available]
        out = [u for u in items if isinstance(u, dict) and u.get("version") and _vkey(u["version"]) <= _vkey(LAUNCHER_VERSION)
               and (not since or _vkey(u["version"]) > _vkey(since))]
        out.sort(key=lambda u: _vkey(u["version"]), reverse=True)
        return {"ok": True, "items": out if since else out[:max(1, min(10, int(limit or 3)))], "version": LAUNCHER_VERSION}

    def season(self):
        """Идущее событие (сейчас — «newyear») или None: снег в лаунчере и зимний фон меню в игре."""
        return season.current()

    def load_data(self):
        threading.Thread(target=self._load_data, daemon=True).start()

    def _load_data(self):
        l = self._launcher()
        try:
            for item in l.migrate_instances():
                self._log(f"Перенёс в общую папку игры: {item}")
        except Exception as e:  # noqa: BLE001
            self._log(f"Не удалось перенести старые папки сборок: {e}")
        # 1) сразу — по сохранённым (или вшитым в лаунчер) спискам, без сети: окно открывается за секунду
        first = self._collect(l, offline=True)
        shown = bool(first["versions"])
        if shown:
            first["errors"] = []
            self._publish(first)
        # 2) свежие списки — все четыре параллельно, с короткими ожиданиями и запасными серверами
        fresh = self._collect(l, offline=False)
        if not shown or self._summary(fresh) != self._summary(first):
            self._publish(fresh)
        elif fresh["errors"]:
            self._log("Часть списков не обновилась, использую сохранённые: " + "; ".join(fresh["errors"]))

    @staticmethod
    def _summary(d):
        return (len(d["versions"]), d["latest"].get("release"), len(d["fabric"]), len(d["forge"]), len(d["optifine"]))

    def _publish(self, out):
        out["installed"] = self._launcher().installed_versions()
        self._releases = [v["id"] for v in out["versions"] if v["type"] == "release"]
        self._avail = {"fabric": set(out["fabric"]), "forge": set(out["forge"]), "optifine": set(out["optifine"])}
        self._emit("data", out)

    def _collect(self, l, offline):
        out = {"versions": [], "latest": {}, "fabric": [], "forge": {}, "optifine": {}, "errors": []}
        res = {}

        def job(key, fn):
            try:
                res[key] = fn()
            except Exception as e:  # noqa: BLE001
                res[key] = None
                if not offline:
                    out["errors"].append(f"{key}: {e}")

        jobs = {"manifest": lambda: l.version_manifest(offline=offline, fast=True),
                "fabric": lambda: loaders.fabric_games(l, offline),
                "forge": lambda: loaders.forge_promos(l, offline),
                "optifine": lambda: loaders.optifine_index(l, offline)}
        threads = [threading.Thread(target=job, args=(k, f), daemon=True) for k, f in jobs.items()]
        for t in threads:
            t.start()
        deadline = time.time() + 45  # даже при совсем плохой сети окно не ждёт дольше
        for t in threads:
            t.join(max(0.0, deadline - time.time()))
        m = res.get("manifest")
        if m:
            out["latest"] = m["latest"]
            floor = next((v["releaseTime"] for v in m["versions"] if v["id"] == MIN_VERSION), "")
            out["versions"] = [{"id": v["id"], "type": v["type"], "date": v["releaseTime"][:10]}
                               for v in m["versions"]
                               if v["releaseTime"] >= floor and v["type"] in ("release", "snapshot")]
        elif "manifest" not in res:
            out["errors"].append("Список версий: сервер не ответил")
        fabric = set(res.get("fabric") or [])
        # Fabric поддерживает все релизы начиная с 1.14 — если список с его сайта не пришёл или устарел,
        # не прячем Fabric для новых версий: установка сама возьмёт данные с основного или запасного сервера
        if m:
            f114 = next((v["releaseTime"] for v in m["versions"] if v["id"] == "1.14"), None)
            newest = max((v["releaseTime"] for v in m["versions"] if v["id"] in fabric), default="")
            for v in m["versions"]:
                if v["type"] == "release" and f114 and v["releaseTime"] >= f114 and (not fabric or v["releaseTime"] > newest):
                    fabric.add(v["id"])
        out["fabric"] = sorted(fabric)
        out["forge"] = res.get("forge") or {}
        idx = res.get("optifine") or {}
        for mc in idx:
            best = loaders.best_optifine(l, mc, idx)
            if best:
                out["optifine"][mc] = {"name": best["file"].replace("preview_", "").replace(".jar", ""),
                                       "preview": best["preview"], "forge": best["forge"]}
        return out

    def _available(self, loader, mc):
        a = getattr(self, "_avail", {})
        if loader == "vanilla":
            return True
        if loader == "forge-optifine":
            return mc in a.get("forge", ()) and mc in a.get("optifine", ())
        return mc in a.get(loader, ())

    # ------------------------------------------------ оптимизация
    def system_info(self):
        info = dict(optimize.system_info())
        info["ram_recommended"] = optimize.recommended_ram(info["ram"])
        return info

    def optimization_plan(self, loader, mc):
        info = optimize.system_info()
        out = {"mods": [], "settings": optimize.describe(mc, info["level"], loader), "error": None,
               "ram_cap": max(1536, info["ram"] - 2048)}
        if loader in mods.OPT_MODS:
            try:
                out["mods"] = [{"name": e["name"], "slug": e["slug"]}
                               for e in mods.resolve(self._launcher(), loader, mc, mods.OPT_MODS[loader])]
            except Exception as e:  # noqa: BLE001
                out["error"] = str(e)
        return out

    def disable_mods(self, files):
        n = mods.disable(os.path.join(self._gd(), "mods"), files or [])
        return {"moved": n, "folder": mods.DISABLED_DIR}

    def dragon_textures(self):
        """Текстуры Края-дракона берём прямо из client.jar, скачанного с серверов Mojang."""
        if getattr(self, "_dragon", None):
            return self._dragon
        l = Launcher(self._s["game_dir"])
        names = ("dragon.png", "dragon_eyes.png")
        prefix = "assets/minecraft/textures/entity/enderdragon/"

        def from_jar(path):
            try:
                with zipfile.ZipFile(path) as z:
                    return {n: "data:image/png;base64," + base64.b64encode(z.read(prefix + n)).decode()
                            for n in names}
            except (OSError, KeyError, zipfile.BadZipFile):
                return None

        jars = []
        for vid in reversed(l.installed_versions()):
            p = os.path.join(l.versions_dir, vid, vid + ".jar")
            if os.path.isfile(p):
                jars.append(p)
        for p in jars:
            tex = from_jar(p)
            if tex:
                self._dragon = tex
                return tex
        try:  # ни одной версии ещё нет — скачиваем client.jar последнего релиза (всё равно пригодится)
            m = l.version_manifest()
            v = l.load_version(m["latest"]["release"], m)
            c = v["downloads"]["client"]
            path = os.path.join(l.versions_dir, v["id"], v["id"] + ".jar")
            Task(c["url"], path, c.get("sha1"), c.get("size")).run()
            self._dragon = from_jar(path)
        except Exception as e:  # noqa: BLE001
            self._log(f"Не удалось получить текстуру дракона: {e}")
            self._dragon = None
        return self._dragon

    def save_settings(self, patch):
        for k, v in (patch or {}).items():
            if k in DEFAULTS and k != "microsoft_mode":
                self._s[k] = v
        self._save()
        if {"discord_app_id", "lang", "streamer"} & set(patch or {}):
            app_id = "".join(ch for ch in str(self._s.get("discord_app_id", "")) if ch.isdigit())
            self._presence.set_enabled(True, app_id or DISCORD_APP_ID)
            self._presence_update()
        return self._s

    def _save(self):
        try:
            os.makedirs(SETTINGS_DIR, exist_ok=True)
            with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
                json.dump(self._s, f, ensure_ascii=False, indent=2)
        except OSError:
            pass

    def pick_dir(self):
        res = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=self._s["game_dir"])
        return res[0] if res else None

    def pick_java(self):
        filters = ("Java (java.exe;javaw.exe)", "Все файлы (*.*)") if sys.platform == "win32" else ()
        res = self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=filters)
        return res[0] if res else None

    def open_folder(self, what, mc="", loader="vanilla"):
        l = Launcher(self._s["game_dir"])
        if what == "root":
            return open_path(l.root)
        base = self._gd() if what in ("mods", "config", "game", "logs", "crash-reports") else l.root
        open_path(os.path.join(base, what) if what != "game" else base)

    # ------------------------------------------------ игра
    # ------------------------------------------------ обновления
    def update_check(self):
        def run():
            updater.cleanup_old()
            time.sleep(4)
            info = updater.check()
            if info.get("available"):
                info["auto_on_exit"] = bool(os.environ.get("MOGG_EDITION_ROOT")) and info.pop("package_available", False)
                self._emit("update", info)
        threading.Thread(target=run, daemon=True).start()

    def update_install(self, url):
        return {"ok": False, "error": "Free обновляется автоматически после выхода."}

    def _store(self):
        if not getattr(self, "_skin_store", None):
            self._skin_store = skins.SkinStore(SETTINGS_DIR)
        return self._skin_store

    def skin_get(self):
        sk = self._s.get("skin") or {}
        url = self._store().data_url(sk.get("file"))
        return {"url": url, "model": sk.get("model", "classic")} if url else None

    def _set_skin(self, data, model):
        name = self._store().save(data)
        self._s["skin"] = {"file": name, "model": "slim" if model == "slim" else "classic"}
        self._save()
        return {"ok": True, **self.skin_get()}

    def skin_upload(self):
        res = self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=("Скин Minecraft (*.png)",))
        if not res:
            return {"ok": False, "cancel": True}
        try:
            with open(res[0], "rb") as f:
                data = f.read(2_000_000)
            size = skins.png_size(data)
            model = (self._s.get("skin") or {}).get("model", "classic")
            if size == (64, 32):
                model = "classic"
            return self._set_skin(data, model)
        except (LauncherError, OSError) as e:
            return {"ok": False, "error": str(e)}

    def skin_from_nick(self, nick):
        try:
            data, model, real = skins.mojang_skin(str(nick)[:16])
            return {**self._set_skin(data, model), "name": real}
        except LauncherError as e:
            return {"ok": False, "error": str(e)}

    def skin_set_model(self, model):
        if self._s.get("skin"):
            self._s["skin"]["model"] = "slim" if model == "slim" else "classic"
            self._save()
        return self.skin_get()

    def skin_reset(self):
        self._s["skin"] = None
        self._save()
        return None

    @staticmethod
    def _quiet(fn, *a):
        try:
            fn(*a)
        except Exception:  # noqa: BLE001 — фоновая подготовка, ошибка не важна
            pass

    def _skin_launch_args(self, l, nick):
        """Поднимаем локальный сервер скинов и подключаем authlib-injector: со своим скином — чтобы его было видно,
        без скина — для совместной игры (мир «по сети» пускает друзей без лицензии, см. skins.SkinServer)."""
        sk = self._s.get("skin")
        cache = os.path.join(l.root, "cache")
        has_skin = bool(sk) and os.path.isfile(self._store().path(sk.get("file")))
        if not has_skin:
            sk = {"file": None}
            if self._s.get("coop_auth") is False:  # можно выключить в настройках файла, если вдруг мешает
                return None, None
            if not skins.cached_authlib(cache):
                # без своего скина игру не задерживаем: authlib-injector скачается в фоне и включится со следующего запуска
                threading.Thread(target=lambda: self._quiet(skins.authlib_jar, cache), daemon=True).start()
                return None, None
        try:
            jar = skins.authlib_jar(cache) if has_skin else skins.cached_authlib(cache)
            if not getattr(self, "_skin_srv", None):
                self._skin_srv = skins.SkinServer(skins.load_key(os.path.join(SETTINGS_DIR, "skin_key.json")), self._store())
            self._skin_srv.start()
            uid = offline_uuid(nick)
            self._skin_srv.players[uid] = {"name": nick, "uuid": uid, "skin": sk["file"], "model": sk.get("model")}
            self._log("Свой скин: подключаю authlib-injector и локальный сервер скинов" if has_skin
                      else "Совместная игра: подключаю authlib-injector (друзья смогут зайти в мир «по сети»)")
            return self._skin_srv.jvm_args(jar), {"user_type": "mojang", "access_token": skins.new_access_token()}
        except Exception as e:  # noqa: BLE001 — без скина игра всё равно должна запуститься
            self._log(f"Скин не подключился (игра запустится со стандартным): {e}")
            return None, None

    # ------------------------------------------------ сборки
    def _gd(self):
        return profiles.game_dir(Launcher(self._s["game_dir"]).root, self._s.get("active_profile", profiles.MAIN))

    def _remember_selection(self, mc, loader):
        """Версия и загрузчик сохраняются в активную сборку (для «Основной» — в общие настройки)."""
        pid = self._s.get("active_profile", profiles.MAIN)
        if pid == profiles.MAIN:
            self._s.update({"version": mc, "loader": loader})
        else:
            for p in self._s.get("profiles", []):
                if p["id"] == pid:
                    p.update(mc=mc, loader=loader)
        self._save()

    def profiles_get(self):
        return {"list": profiles.all_profiles(self._s), "active": self._s.get("active_profile", profiles.MAIN),
                "icons": list(profiles.ICONS)}

    def profile_select(self, mc, loader):
        if mc and loader in LOADERS:
            self._remember_selection(str(mc)[:32], loader)
        return True

    def profile_save(self, data):
        data = data or {}
        if data.get("id") and data["id"] != profiles.MAIN:
            for p in self._s.get("profiles", []):
                if p["id"] == data["id"]:
                    p["name"] = str(data.get("name") or p["name"]).strip()[:40] or p["name"]
                    if data.get("icon") in profiles.ICONS:
                        p["icon"] = data["icon"]
                    if data.get("mc"):
                        p["mc"] = str(data["mc"])[:32]
                    if data.get("loader") in LOADERS:
                        p["loader"] = data["loader"]
        else:
            p = profiles.new_profile(data)
            self._s.setdefault("profiles", []).append(p)
            profiles.game_dir(Launcher(self._s["game_dir"]).root, p["id"])
            self._s["active_profile"] = p["id"]
        self._save()
        return self.profiles_get()

    def profile_activate(self, pid):
        if any(p["id"] == pid for p in profiles.all_profiles(self._s)):
            self._s["active_profile"] = pid
            self._save()
        return self.profiles_get()

    def profile_jvm_preset(self, pid, preset):
        if preset in profiles.JVM_PRESETS:
            if pid == profiles.MAIN:
                self._s["main_jvm_preset"] = preset
            else:
                for profile in self._s.get("profiles", []):
                    if profile["id"] == pid:
                        profile["jvm_preset"] = preset
                        break
            self._save()
        return self.profiles_get()

    def profile_delete(self, pid):
        if pid == profiles.MAIN or self._busy or any(g["gd"] == profiles.game_dir(Launcher(self._s["game_dir"]).root, pid) for g in self._games.values()):
            return {"ok": False, "error": "Эту сборку удалить нельзя" if pid == profiles.MAIN else "Сначала закрой игру"}
        try:
            profiles.delete_dir(Launcher(self._s["game_dir"]).root, pid)
        except OSError as e:
            return {"ok": False, "error": str(e)}
        self._s["profiles"] = [p for p in self._s.get("profiles", []) if p["id"] != pid]
        if self._s.get("active_profile") == pid:
            self._s["active_profile"] = profiles.MAIN
        self._save()
        return {"ok": True, **self.profiles_get()}

    # ------------------------------------------------ галерея скриншотов (общая папка screenshots)
    def _gal(self):
        if not getattr(self, "_gallery", None):
            self._gallery = gallery.Gallery(lambda: os.path.join(Launcher(self._s["game_dir"]).root, "screenshots"))
        return self._gallery

    def shots_list(self):
        return self._gal().list()

    def shots_delete(self, names):
        return self._gal().delete(names)

    def shots_open(self, name):
        return self._gal().open(name)

    def shots_reveal(self, name=None):
        return self._gal().reveal(name)

    # ------------------------------------------------ поделиться сборкой по коду
    def pack_share(self, pid):
        """Список модов сборки → Modrinth → код на сайте. Вход в аккаунт нужен (коды привязаны к автору)."""
        p = next((x for x in profiles.all_profiles(self._s) if x["id"] == pid), None)
        if not p:
            return {"ok": False, "error": "pack_none"}
        if not self._social.status()["linked"]:
            return {"ok": False, "error": "need_login"}
        mods_dir = os.path.join(profiles.game_dir(Launcher(self._s["game_dir"]).root, pid), "mods")
        try:
            found, missing = packs.scan(mods_dir, self._social,
                                        lambda d, t, n: self._emit("pack_up", {"done": d, "total": t, "name": n}))
        except LauncherError as e:
            return {"ok": False, "error": "pack_many" if str(e) == "too_many" else "modrinth"}
        except OSError:
            return {"ok": False, "error": "pack_read"}
        if not found and p.get("loader", "vanilla") != "vanilla":
            return {"ok": False, "error": "pack_empty", "missing": missing}
        r = self._social.pack_share({"name": p["name"], "icon": p.get("icon"), "mc": p.get("mc") or "", "loader": p.get("loader") or "vanilla",
                                     "mods": found})
        if r.get("ok"):
            r["missing"] = missing
            self._log(f"Сборка «{p['name']}» — код {r['code']}: модов {len(found)}, не с Modrinth: {len(missing)}")
        return r

    def pack_get(self, code):
        code = str(code or "").strip().upper()
        if not packs.CODE_RE.match(code):
            return {"ok": False, "error": "pack_code"}
        return self._social.pack_get(code)

    def pack_install(self, code):
        """Создаёт сборку из кода и качает её моды в фоне (события pack_progress / pack_done)."""
        r = self.pack_get(code)
        if not r.get("ok"):
            return r
        pk = r["pack"]
        if getattr(self, "_pack_busy", False):
            return {"ok": False, "error": "pack_busy"}
        p = profiles.new_profile({"name": pk.get("name"), "icon": pk.get("icon") if pk.get("icon") in profiles.ICONS else "🎮",
                                  "mc": pk.get("mc"), "loader": pk.get("loader")})
        if p["icon"] not in profiles.ICONS:
            p["icon"] = profiles.ICONS[0]
        self._s.setdefault("profiles", []).append(p)
        self._save()
        mods_dir = os.path.join(profiles.game_dir(Launcher(self._s["game_dir"]).root, p["id"]), "mods")
        self._pack_busy = True

        def work():
            try:
                failed = packs.install(mods_dir, pk.get("mods") or [],
                                       lambda d, t, n: self._emit("pack_progress", {"done": d, "total": t, "name": n, "pid": p["id"]}),
                                       site=social.SITE)
            except Exception as e:  # noqa: BLE001
                self._log(f"Сборка по коду {code}: {e}")
                failed = [m.get("n") for m in pk.get("mods") or []]
            finally:
                self._pack_busy = False
            if not failed:
                p["pack"] = pk.get("code")  # только полностью скачанную сборку переиспользуем для входа
                self._save()
            self._log(f"Сборка «{p['name']}» по коду {pk.get('code')}: скачано {len(pk.get('mods') or []) - len(failed)}, ошибок {len(failed)}")
            self._emit("pack_done", {"pid": p["id"], "name": p["name"], "failed": failed[:20], "nfailed": len(failed)})
        threading.Thread(target=work, daemon=True).start()
        return {"ok": True, "pid": p["id"], "total": len(pk.get("mods") or []), **self.profiles_get()}

    # ------------------------------------------------ «Медиа»: авторы, эфиры, набор для съёмки
    def media_get(self):
        """Раздел «Медиа» с сайта + свой статус автора (если лаунчер вошёл в аккаунт)."""
        pub = self._social.media()
        me = self._social.media_me() if self._social.status()["linked"] else {"ok": False}
        return {"ok": bool(pub.get("ok")), "pub": pub, "me": me if me.get("ok") else None, "site": social.SITE}

    def media_live(self, on, url="", title=""):
        return self._social.media_live(on, url, title)

    def media_kit_info(self, mc):
        mc = str(mc or "")[:32]
        try:
            r = mediakit.resolve(mc)
        except Exception as e:  # noqa: BLE001
            self._log(f"Набор для съёмки {mc}: {e}")
            return {"ok": False, "error": "modrinth"}
        if not r["mods"]:
            return {"ok": False, "error": "kit_none"}
        return {"ok": True, "mc": mc, "list": r["list"], "missing": r["missing"], "count": len(r["mods"]) + (1 if r["shader"] else 0)}

    def media_kit_install(self, mc):
        """Новая сборка «🎬 Съёмка» (Fabric) и моды набора — в фоне, с теми же событиями, что у сборки по коду."""
        mc = str(mc or "")[:32]
        if getattr(self, "_pack_busy", False):
            return {"ok": False, "error": "pack_busy"}
        try:
            r = mediakit.resolve(mc)
        except Exception:  # noqa: BLE001
            return {"ok": False, "error": "modrinth"}
        if not r["mods"]:
            return {"ok": False, "error": "kit_none"}
        p = profiles.new_profile({"name": f"Съёмка {mc}", "icon": "🎬", "mc": mc, "loader": mediakit.LOADER})
        p["kit"] = "media"
        self._s.setdefault("profiles", []).append(p)
        self._save()
        root = Launcher(self._s["game_dir"]).root
        mods_dir = os.path.join(profiles.game_dir(root, p["id"]), "mods")
        total = len(r["mods"]) + (1 if r["shader"] else 0)
        self._pack_busy = True

        def work():
            failed = []
            try:
                failed = packs.install(mods_dir, r["mods"],
                                       lambda d, t, n: self._emit("pack_progress", {"done": d, "total": total, "name": n, "pid": p["id"]}))
                sh = r["shader"]
                if sh:  # шейдерпак — в общую папку shaderpacks (она одна на все сборки)
                    try:
                        os.makedirs(os.path.join(root, "shaderpacks"), exist_ok=True)
                        t = Task(sh["u"], os.path.join(root, "shaderpacks", sh["f"]), sh["h"], sh["s"] or None)
                        if t.needed():
                            t.run()
                    except Exception:  # noqa: BLE001
                        failed.append(sh["n"])
                    self._emit("pack_progress", {"done": total, "total": total, "name": sh["n"], "pid": p["id"]})
            except Exception as e:  # noqa: BLE001
                self._log(f"Набор для съёмки {mc}: {e}")
                failed = [m["n"] for m in r["mods"]]
            finally:
                self._pack_busy = False
            self._log(f"Набор для съёмки {mc}: скачано {total - len(failed)} из {total}")
            self._emit("pack_done", {"pid": p["id"], "name": p["name"], "failed": failed[:20], "nfailed": len(failed), "kit": True})
        threading.Thread(target=work, daemon=True).start()
        return {"ok": True, "pid": p["id"], "total": total, **self.profiles_get()}

    # ------------------------------------------------ серверы
    def server_ping(self, address):
        return servers.ping(str(address or "")[:255])

    def servers_set(self, items):
        clean = []
        for it in (items or [])[:100]:
            addr = str(it.get("address", "")).strip()[:255]
            if addr:
                clean.append({"name": str(it.get("name") or addr).strip()[:64], "address": addr})
        self._s["servers"] = clean
        self._save()
        return clean

    def play(self, nick, mc, loader, force=False, server=None, ignore_memory=False, normal_once=False):
        server = str(server).strip()[:255] if server else None
        if self._busy:
            return {"ok": False, "error": "Уже запускается"}
        microsoft = self.microsoft_status()
        licensed = bool(microsoft.get("available") and microsoft.get("active"))
        if licensed and not microsoft.get("name"):
            return {"ok": False, "error": "Заново подключи аккаунт Microsoft в настройках или выбери запуск по нику."}
        if not licensed and not re.fullmatch(r"[A-Za-z0-9_]{3,30}", nick or ""):
            return {"ok": False, "error": "Ник: 3–30 символов, латиница, цифры и _"}
        if loader not in LOADERS:
            return {"ok": False, "error": "Неизвестная сборка"}
        profile = profiles.find(self._s, self._s.get("active_profile", profiles.MAIN))
        try:
            gd = profiles.game_dir(self._launcher().root, profile["id"])
        except profiles.ProfileFolderError as e:
            self._log(f"ОШИБКА: {e}")
            return {"ok": False, "error": str(e)}
        if normal_once is True and any(g["gd"] == gd and g.get("farm") for g in self._games.copy().values()):
            return {"ok": False, "need_profile": True,
                    "error": "Для обычной игры выбери другую сборку или закрой фарм-окна этой сборки. У них общие настройки графики."}
        # в одной папке игры две разные версии с модами одновременно не уживутся — служебные моды перемешаются
        if loader in mods.TARGET:
            for g in self._games.values():
                if g["gd"] == gd and g["loader"] in mods.TARGET and (g["loader"], g["mc"]) != (loader, mc):
                    return {"ok": False, "error": f"В этой сборке уже открыт Minecraft {g['mc']} ({g['loader_name']}). "
                                                  f"Две разные версии с модами одновременно могут работать только в разных сборках — "
                                                  f"создай ещё одну на странице «Сборки».", "need_profile": True}
        if not force and loader in mods.TARGET:
            try:
                conflict = mods.check(os.path.join(gd, "mods"), loader, mc,
                                      getattr(self, "_releases", []), self._available)
            except Exception:  # noqa: BLE001 — проверка не должна мешать игре
                self._log(traceback.format_exc())
                conflict = None
            if conflict:
                return {"ok": False, "conflict": conflict}
        farm = self._s.get("farm") is True and normal_once is not True
        if not ignore_memory:
            heap = _core.FARM_HEAP_MB if farm else int(self._s["ram_mb"])
            if not farm and self._optimization_enabled():
                heap = min(heap, max(1536, optimize.system_info()["ram"] - 2048))
            configured = heap if farm else _core.configured_heap_mb(heap, self._s.get("jvm_args", ""))
            warning = optimize.launch_memory_warning(configured)
            if warning:
                warning["custom"] = configured != heap
                return {"ok": False, "memory_warning": warning}
        if not licensed:
            self._s["nickname"] = nick
        self._remember_selection(mc, loader)
        self._save()
        self._busy = True
        threading.Thread(target=self._play, args=(nick, mc, loader, server, gd, dict(profile), farm, licensed), daemon=True).start()
        return {"ok": True}

    def _presence_update(self):
        """Статус в Discord: в лаунчере / в игре / сколько окон Minecraft открыто."""
        if not getattr(self, "_presence", None):
            return
        lang = self._s.get("lang")
        pick = lambda ru, en, uk: en if lang == "en" else uk if lang == "uk" else ru  # noqa: E731
        games = sorted(self._games.values(), key=lambda g: g["start"])
        act = {"name": "Mogg Launcher", "type": 0, "instance": False,
               "assets": {"large_image": ICON_URL, "large_text": "Mogg Launcher"},
               "buttons": [
                   {"label": "Telegram", "url": "https://t.me/MoggLauncher"},
                   {"label": pick("Сайт", "Website", "Сайт"), "url": "https://mogglauncher.fun"},
               ]}
        if not games:
            act.update(details=pick("В лаунчере", "In the launcher", "У лаунчері"),
                       state=pick("Выбирает, во что играть", "Choosing what to play", "Обирає, у що грати"),
                       timestamps={"start": self._started})
        else:
            g = games[-1]
            n = len(games)
            if n > 1:
                state = pick(f"Открыто Minecraft: {n}", f"Minecraft windows open: {n}", f"Відкрито Minecraft: {n}")
            elif g.get("server") and self._s.get("streamer"):  # режим стримера — адрес сервера не показываем
                state = pick("Играет на сервере", "Playing on a server", "Грає на сервері")
            elif g.get("server"):
                state = pick(f"На сервере {g['server']}", f"On server {g['server']}", f"На сервері {g['server']}")[:120]
            else:
                state = pick("Играет", "Playing", "Грає")
            act.update(details=f"Minecraft {g['mc']} · {g['loader_name']}", state=state,
                       timestamps={"start": games[0]["start"]})
        self._presence.set(act)

    def discord_status(self):
        return {"connected": self._presence.connected, "enabled": self._presence.enabled}

    def games_list(self):
        return [{**{k: g[k] for k in ("gid", "mc", "loader", "loader_name", "nick", "profile", "icon", "start", "server")},
                 "farm": g.get("farm", False)}
                for g in sorted(self._games.copy().values(), key=lambda g: g["start"])]

    def games_metrics(self):
        values = {}
        for game in list(self._games.values()):
            metrics, game["metrics_sample"] = game_metrics.sample(game["proc"], game.get("metrics_sample"))
            values[game["gid"]] = metrics
        return values

    def _emit_games(self):
        self._emit("games", self.games_list())
        self._presence_update()

    def _play(self, nick, mc, loader, server, gd, prof, farm=False, licensed=False):
        s = self._s
        try:
            auth = self._microsoft.credentials() if licensed else None
            if auth:
                nick = auth["name"]
            l = self._launcher()
            mods_dir = os.path.join(gd, "mods")
            same_dir = [g for g in self._games.copy().values() if g["gd"] == gd]
            if not same_dir:
                mods.clear_managed(mods_dir)  # убираем служебные моды от прошлого запуска
            managed = []
            mogg_jvm = []
            self._emit("status", "Подготовка…")
            run_loader = loader
            # от старого Mogg Client (до 2.7.6) могла остаться отдельная папка модов «ванилы» — она больше не нужна
            shutil.rmtree(os.path.join(gd, ".mogg-client"), ignore_errors=True)
            if loader == "vanilla":
                vid = mc
            elif loader == "fabric":
                self._emit("status", "Устанавливаю Fabric…")
                vid = l.install_fabric(mc)
            elif loader == "forge":
                self._emit("status", "Устанавливаю Forge…")
                vid = loaders.install_forge(l, mc)
            elif run_loader == "optifine":
                self._emit("status", "Устанавливаю OptiFine…")
                vid = loaders.install_optifine(l, mc)
            else:
                self._emit("status", "Устанавливаю Forge + OptiFine…")
                try:
                    vid, of_jar = loaders.install_forge_optifine(l, mc)
                    managed.append(of_jar)
                except LauncherError as e:
                    if loader != "optifine":
                        raise
                    vid = loaders.install_optifine(l, mc)

            opt = not farm and self._optimization_enabled()
            slugs = (["fabric-api"] if not farm and loader == "fabric" and s.get("fabric_api") else []) + \
                    (mods.OPT_MODS.get(loader, []) if opt else [])
            if slugs:
                self._emit("status", "Подбираю моды оптимизации…" if opt else "Скачиваю Fabric API…")
                try:
                    managed += mods.download(l, mods.resolve(l, loader, mc, slugs))
                except LauncherError as e:
                    self._log(f"Моды оптимизации не скачались — игра запустится без них. {e}")
            # Mogg Menu — фоны главного меню на любой версии с модами (Fabric, Forge, Forge + OptiFine)
            menu_kind = "fabric" if loader == "fabric" else "forge" if run_loader in ("forge", "forge-optifine") else None
            try:
                menu_jar = moggmenu.jar_for(mc, menu_kind) if menu_kind and not farm else None
                if menu_jar:
                    managed.append(menu_jar)
                    mogg_jvm += moggmenu.jvm_args(s["game_dir"]) + season.jvm_args()  # на Новый год — фон «Зима»
            except OSError as e:
                self._log(f"Фоны меню не подготовились — будет обычный фон. {e}")
            managed.extend(self._extra_managed_mods(mc, loader, server, farm))
            if managed:
                added = mods.install_managed(mods_dir, managed, self._log)
                if added:
                    self._log("Служебные моды на эту игру: " + ", ".join(added))

            self._emit("status", "Проверяю файлы игры…")
            l.install(vid)
            ram = _core.FARM_HEAP_MB if farm else int(s["ram_mb"])
            if farm:
                self._log("Умная — фарм: 512 МБ heap Java, облегчённый сборщик мусора и пониженный приоритет.")
                if not same_dir:
                    optimize.restore(gd)
                    for change in optimize.apply(gd, mc, loader, None, l.data_version(vid), farm=True):
                        self._log("Умная — фарм: " + change)
                elif not any(game.get("farm") for game in same_dir):
                    self._log("Графика общая с открытым окном. Для пресета фарма перезапусти все окна этой сборки.")
            elif not same_dir:
                optimize.restore(gd, farm=True)
            if opt:
                info = optimize.system_info()
                if not any(game.get("farm") for game in same_dir):
                    for c in self._apply_optimization(gd, mc, loader, info["level"], l.data_version(vid)):
                        self._log("Оптимизация: " + c)
                cap = max(1536, info["ram"] - 2048)
                if ram > cap:
                    self._log(f"Оптимизация: памяти игре {ram} → {cap} МБ, чтобы системе хватало памяти")
                    ram = cap
            elif not farm and not same_dir:
                n = optimize.restore(gd)
                if n:
                    self._log(f"Оптимизация выключена — вернул {n} настроек игры как были")

            self._gid = getattr(self, "_gid", 0) + 1
            gid = self._gid
            log_id = secrets.token_hex(6)
            for other in same_dir:
                other["shared_crash_dir"] = True
            game = {"gid": gid, "mc": mc, "loader": loader, "loader_name": LOADER_NAMES.get(loader, loader), "nick": nick,
                    "shared_crash_dir": bool(same_dir),
                    "profile": prof["name"], "icon": prof["icon"], "start": int(time.time()), "server": server,
                    "gd": gd, "mods_dir": mods_dir, "farm": farm, "tail": collections.deque(maxlen=800), "user_stop": False, "proc": None,
                    "heap_mb": ram if farm else _core.configured_heap_mb(ram, s.get("jvm_args", "")),
                    "log_file": os.path.join(gd, "logs", f"mogg-{log_id}.log"),
                    "where": ("server", social.server_name(*server.rsplit(":", 1)) if ":" in server else server)
                    if server else ("menu", "")}

            def out(line, g=game):
                g["tail"].append(line)
                self._log(line, "game")
                if social.track(g, line):  # зашёл на сервер / в одиночный мир / вышел в меню
                    self._social.changed()
                self._coop_line(g, line)
            skin_jvm = None
            if not auth:
                skin_jvm, auth = self._skin_launch_args(l, nick)
            profiles.game_dir(l.root, prof["id"])
            game["proc"] = l.launch(vid, nick, ram, s.get("java_path", ""), s.get("jvm_args", ""),
                                    game_dir=gd, on_output=out, on_exit=lambda code, gid=gid: self._on_exit(gid, code),
                                    high_priority=opt, server=server, jvm_extra=list(skin_jvm or []) + mogg_jvm, auth=auth,
                                    log_id=log_id, jvm_preset=prof.get("jvm_preset", "standard"), farm=farm)
            self._games[gid] = game
            exit_update.remember_games([game["proc"]])
            self._busy = False
            self._emit("started", {"vid": vid, "gid": gid, "count": len(self._games)})
            self._emit_games()
            self._emit("installed", Launcher(s["game_dir"]).installed_versions())
            if s.get("hide_on_launch") and len(self._games) == 1:
                time.sleep(1.5)
                self._window.minimize()
        except (LauncherError, profiles.ProfileFolderError, microsoft_account.AccountError) as e:
            self._busy = False
            self._log(f"ОШИБКА: {e}")
            self._emit("error", str(e))
        except Exception as e:  # noqa: BLE001
            self._busy = False
            self._log(traceback.format_exc())
            self._emit("error", f"{type(e).__name__}: {e}")

    def _optimization_enabled(self):
        return bool(self._s.get("optimize"))

    def _extra_managed_mods(self, mc, loader, server, farm):
        return ()

    def _apply_optimization(self, gd, mc, loader, level, data_version):
        return optimize.apply(gd, mc, loader, level, data_version)

    def _record_crash(self, game, code, diagnosis):
        pass

    def _analyze_crash(self, game, code):
        return crash.analyze(code, list(game["tail"]), game["gd"], game["start"], self._s,
                             total_ram_mb(), optimize.system_info().get("gpu", ""),
                             getattr(game.get("proc"), "pid", None), game.get("shared_crash_dir", False))

    def _on_exit(self, gid, code):
        time.sleep(0.3)  # on_exit может прийти раньше, чем игра попала в список
        g = self._games.pop(gid, None)
        if not g:
            return
        if self._coop_gid == gid:  # мир был открыт для друзей — закрываем вход
            self._coop_gid = None
            self._coop_host.stop()
        self._log(f"Игра завершилась с кодом {code}")
        time.sleep(0.5)  # дать Java отпустить файлы
        diag = None
        if not g["user_stop"]:
            try:
                diag = self._analyze_crash(g, code)
                if diag:
                    self._record_crash(g, code, diag)
            except Exception:  # noqa: BLE001
                self._log("Помощник при вылетах сломался: " + traceback.format_exc())
        if not any(x["gd"] == g["gd"] for x in self._games.values()):
            mods.clear_managed(g["mods_dir"])
            if os.path.isfile(g["log_file"]):
                try:
                    shutil.copy2(g["log_file"], os.path.join(g["gd"], "logs", "latest.log"))
                except OSError:
                    pass  # старый запущенный клиент или другая программа ещё держит latest.log
        if self._s.get("hide_on_launch") and not self._games:
            try:
                self._window.restore()
            except Exception:  # noqa: BLE001
                pass
        self._social.changed()
        if diag:
            with self._lock:
                self._crash_reports[gid] = (g["gd"], tuple(diag.get("actions", ())),
                                            "\n".join(list(g["tail"])[-120:])[-24000:])
                while len(self._crash_reports) > 100:
                    self._crash_reports.popitem(last=False)
        self._emit("exited", {"code": code, "crash": diag, "gid": gid, "count": len(self._games),
                              "mc": g["mc"], "loader_name": g["loader_name"], "profile": g["profile"]})
        self._emit_games()

    # ------------------------------------------------ совместная игра (мир «по сети» через ретранслятор)
    def _coop_line(self, g, line):
        m = coop.LAN_RE.search(line)
        if m and ("Server thread" in line or "Started serving on" in line):  # игрок нажал «Открыть для сети»
            port = int(m.group(1))
            cfg = self._coop_cfg()
            if cfg["mode"] == "off" or not self._social.status()["linked"]:
                return
            self._coop_gid = g["gid"]
            self._coop_game = g
            self._coop_host.start(port, g["mc"], g["loader"], cfg["mode"], cfg["nicks"])
        elif self._coop_gid == g["gid"] and coop.WORLD_STOP.search(line):
            self._coop_gid = None
            self._coop_host.stop()

    def _coop_cfg(self):
        c = self._s.get("coop") or {}
        return {"mode": c.get("mode") if c.get("mode") in ("off", "all", "list") else "all",
                "nicks": [str(n)[:30] for n in (c.get("nicks") or [])][:50]}

    def coop_get(self):
        return {**self._coop_cfg(), "state": self._coop_host.public()}

    def coop_set(self, mode, nicks=None):
        """Кого пускать в мой мир: off — никого, all — всех друзей, list — только отмеченных."""
        if mode not in ("off", "all", "list"):
            return self.coop_get()
        self._s["coop"] = {"mode": mode, "nicks": [str(n)[:30] for n in (nicks or [])][:50]}
        self._save()
        if mode == "off":
            self._coop_gid = None
            self._coop_host.stop()
        else:
            self._coop_host.allow(mode, self._s["coop"]["nicks"])
        return self.coop_get()

    def coop_join(self, nick):
        """Пропуск в мир друга и адрес «двери» на этом компьютере — к нему и подключится игра."""
        r = self._coop_guest.join(nick)
        if r.get("ok") and r.get("pack"):  # у хозяина моды: есть ли у меня уже такая сборка
            p = next((x for x in self._s.get("profiles", []) if x.get("pack") == r["pack"]), None)
            r["have_pack"] = None
            if p and (p.get("mc"), p.get("loader")) == (r.get("mc"), r.get("loader")):
                manifest = self.pack_get(r["pack"])
                if manifest.get("ok"):
                    expected = {mod["h"].lower() for mod in manifest["pack"]["mods"]}
                    directory = profiles.game_dir(self._launcher().root, p["id"])
                    try:
                        actual = {_core.sha1_of(path) for path in packs.user_jars(os.path.join(directory, "mods"))}
                    except OSError:
                        actual = None
                    if actual == expected:
                        r["have_pack"] = p["id"]
        return r

    def coop_invite(self, nick):
        return self._coop_host.invite(nick)

    def coop_ping(self):
        """Моя задержка до ретранслятора (раз в 30 с, иначе из памяти)."""
        if time.time() - self._ping["at"] > 30:
            self._ping = {"at": time.time(), "ms": coop.relay_ping(coop.RELAY)}
        return self._ping["ms"]

    def _coop_pack(self):
        """Код сборки с модами хозяина. Пока файлы те же, переиспользуем манифест."""
        g = getattr(self, "_coop_game", None)
        if not g or g["loader"] not in mods.TARGET:
            return None
        jars = packs.user_jars(g["mods_dir"])
        if not jars:
            return None
        sig = hashlib.sha1(json.dumps([(os.path.basename(p), _core.sha1_of(p)) for p in jars]
                                      + [g["mc"], g["loader"]]).encode()).hexdigest()
        cache = self._s.setdefault("coop_packs", {})
        if sig in cache:
            return cache[sig]
        found, missing = packs.scan(g["mods_dir"], self._social)
        if missing or not found:
            raise LauncherError("Не удалось передать моды: " + ", ".join(missing[:5] or ["пустой список"]))
        r = self._social.pack_share({"name": f"Мир {self._social.status().get('nick') or ''}".strip(), "icon": "🌍",
                                     "mc": g["mc"], "loader": g["loader"], "mods": found})
        if r.get("ok"):
            self._s["coop_packs"] = {sig: r["code"]}  # храним только последний
            self._save()
            return r["code"]
        raise LauncherError("Сайт не сохранил сборку: " + str(r.get("error") or "net"))

    # ---- отзыв о лаунчере («Как вам наш лаунчер?»)
    def review_state(self):
        rv = self._s.get("review") or {}
        return {"ask": bool(getattr(self, "_review_ask", False)), "mine": rv.get("mine"), "hours": round(self._s.get("usage_sec", 0) / 3600, 1)}

    def _review_post(self, d):
        r = self._social._req("/api/reviews", {**d, "device": self._s["device_id"], "nick": self._s.get("nickname"), "lang": self._s.get("lang")})
        rv = self._s.setdefault("review", {})
        if r.get("ok"):
            rv.pop("pending", None)
        elif r.get("error") in ("net", "rate") or str(r.get("error", "")).startswith("http5"):
            rv["pending"] = d  # нет интернета — отправим сами, когда появится
        self._save()
        return r

    def review_send(self, stars, text=""):
        try:
            stars = max(1, min(5, int(stars)))
        except (TypeError, ValueError):
            return {"ok": False, "error": "rv_bad"}
        d = {"stars": stars, "text": str(text or "").strip()[:500]}
        rv = self._s.setdefault("review", {})
        rv.update(state="done", mine=d)
        self._review_ask = False
        r = self._review_post(d)
        if not r.get("ok") and rv.get("pending"):
            return {"ok": True, "queued": True}  # уйдёт позже — для игрока всё готово
        return r

    def review_later(self):
        rv = self._s.setdefault("review", {})
        rv.update(state="later", next_at=self._s.get("usage_sec", 0) + REVIEW_AFTER)
        self._review_ask = False
        self._save()
        return True

    def review_never(self):
        self._s.setdefault("review", {})["state"] = "never"
        self._review_ask = False
        self._save()
        return True

    # ---- «печатает…» и пересылка
    def chat_typing(self, nick=None, gid=None):
        return self._social._req("/api/typing", {"id": int(gid)} if gid else {"nick": str(nick or "")[:30]}, timeout=5)

    def chat_forward(self, src, dst, ids):
        return self._social.forward(src, dst, ids)

    # ---- сквозное шифрование и звонки
    def e2e_info(self, target):
        return self._social.e2e_info(target)

    def e2e_seen(self, nick):
        return self._social.e2e_seen(nick)

    def call_start(self, nick):
        return self._calls.start(nick)

    def call_answer(self, cid, accept):
        return self._calls.answer(cid, accept)

    def call_signal(self, cid, data, to=None):
        return self._calls.signal(cid, data, to)

    def call_link(self, action, args=None):
        from .call_link import dispatch
        return dispatch(self._calls, action, args)

    def call_endpoints(self):
        """Read active endpoint names without capturing audio before WebView grants labels."""
        if sys.platform != "win32":
            return None
        import winreg
        result = [[], []]
        for rows, kind in zip(result, ("Capture", "Render")):
            path = r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio" + "\\" + kind
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, path) as root:
                    for i in range(winreg.QueryInfoKey(root)[0]):
                        key = winreg.EnumKey(root, i)
                        with winreg.OpenKey(root, key) as endpoint:
                            if winreg.QueryValueEx(endpoint, "DeviceState")[0] != 1:
                                continue
                            with winreg.OpenKey(endpoint, "Properties") as props:
                                def field(name):
                                    try:
                                        return str(winreg.QueryValueEx(props, name)[0])[:160]
                                    except FileNotFoundError:
                                        return ""
                                label = field("{a45c254e-df1c-4efd-8020-67d146a850e0},2")
                                driver = field("{b3f8fa53-0004-438e-9003-51a46e139bfc},6")
                                if label:
                                    rows.append({"id": key, "name": label + (f" ({driver})" if driver else "")})
            except OSError:
                return None
        return result

    def call_group(self, gid):
        return self._calls.start_group(gid)

    def call_end(self, cid):
        return self._calls.end(cid)

    def call_here(self, cid):
        return self._calls.set_here(cid)

    # ---- демонстрация экрана: своё окно выбора (мониторы и окна с превью)
    # Модуль screenshare в сборке лежит исходником (компилятор Nuitka собирал его с ошибкой — лаунчер падал при запуске),
    # поэтому подключаем его по пути к файлу и только когда он нужен.
    _ss_mod = None

    @classmethod
    def _ss(cls):
        if cls._ss_mod is None:
            try:
                from . import screenshare as m
            except ImportError:
                import importlib.util
                p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "screenshare.py")
                spec = importlib.util.spec_from_file_location("launcher.screenshare", p)
                m = importlib.util.module_from_spec(spec)
                sys.modules["launcher.screenshare"] = m
                spec.loader.exec_module(m)
            cls._ss_mod = m
        return cls._ss_mod

    def share_sources(self):
        screenshare = self._ss()
        screenshare.MAIN["hwnd"] = _hwnd()
        try:
            return {"ok": True, **screenshare.sources()}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": repr(e)[:200]}

    def share_arm(self, kind, key):
        """Сейчас интерфейс откроет показ экрана — системное окно выбора спрячем и выберем в нём сами."""
        screenshare = self._ss()
        screenshare.LOG_FILE["path"] = os.path.join(SETTINGS_DIR, "screenshare.log")
        return screenshare.arm("screen" if kind == "screen" else "window", key if kind == "window" else int(key or 0),
                               main_hwnd=_hwnd(), on_done=lambda ok: self._emit("share_auto", {"ok": ok}))

    def share_bar_hide(self):
        """Плашку «… предоставляет доступ к вашему экрану» прячем (если выбирали в системном окне)."""
        screenshare = self._ss()
        screenshare.MAIN["hwnd"] = _hwnd()
        threading.Thread(target=screenshare.hide_bar, daemon=True).start()
        return True

    # ---- «Сообщить о проблеме»: тикет в поддержку с логами и данными о ПК
    def _diag(self):
        """Что приложим к тикету. Имя пользователя Windows в путях заменяем на %USERPROFILE%."""
        home = os.path.expanduser("~")
        nick_os = os.path.basename(home)
        lines = [f"Mogg Launcher {LAUNCHER_VERSION}"]
        try:
            info = optimize.system_info()
            import platform
            lines.append(f"ПК: {info.get('cpu', '?')} · {info.get('cores', '?')} ядер · ОЗУ {info.get('ram', total_ram_mb())} МБ · "
                         f"видеокарта {info.get('gpu', '?')} · {platform.platform()}")
        except Exception:  # noqa: BLE001
            pass
        lines.append(f"Выбрано: Minecraft {self._s.get('version')} · {self._s.get('loader')} · память игре {self._s.get('ram_mb')} МБ · "
                     f"сборка {self._s.get('active_profile', 'main')}")
        try:
            jars = sorted(os.path.basename(p) for p in packs.user_jars(os.path.join(self._gd(), "mods")))
            lines.append(f"Моды ({len(jars)}): " + (", ".join(jars[:120]) or "нет"))
        except Exception:  # noqa: BLE001
            pass
        games = list(self._games.values())
        tail = list(games[-1]["tail"])[-150:] if games else []
        if not tail:  # игра уже закрылась — берём последний журнал игры с диска
            try:
                logs = os.path.join(self._gd(), "logs")
                paths = glob.glob(os.path.join(logs, "mogg-*.log")) + glob.glob(os.path.join(logs, "latest.log"))
                with open(max(paths, key=os.path.getmtime), encoding="utf-8", errors="replace") as f:
                    tail = f.read().splitlines()[-150:]
            except (OSError, ValueError):
                tail = []
        with self._lock:
            launcher_log = [x[1] for x in list(self._buf) if x[0] == "launcher"][-60:]
        text = "\n".join(lines) + "\n\n=== Лаунчер (последние строки) ===\n" + "\n".join(launcher_log) \
            + "\n\n=== Игра (последние строки) ===\n" + "\n".join(tail)
        text = text.replace(home, "%USERPROFILE%")
        if len(nick_os) > 2:
            text = text.replace("\\" + nick_os + "\\", "\\%USERNAME%\\")
        text = re.sub(r"(--accessToken|accessToken[=: ]+)\s*\S+", r"\1 ***", text)
        return text[:58000]

    def report_preview(self):
        d = self._diag()
        return {"size": len(d), "head": d.split("\n\n=== ")[0][:1500], "linked": self._social.status()["linked"]}

    def report_send(self, title, text, attach=True):
        if not self._social.status()["linked"]:
            return {"ok": False, "error": "need_login"}
        return self._social._req("/api/launcher/ticket", {"title": str(title or "")[:100], "text": str(text or "")[:3000],
                                                          "diag": self._diag() if attach else ""}, timeout=30)

    # ---- статус и картинки в чатах
    def status_set(self, status):
        return self._social._req("/api/status", {"status": str(status)})

    def chat_files_pick(self):
        paths = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True)
        return self._social.files.select(paths=paths or [])

    def chat_files_paste(self, data):
        return self._social.files.select(paste=data)

    def chat_files_paste_chunk(self, index, offset, total, data):
        return self._social.files.paste_chunk(index, offset, total, data)

    def chat_files_release(self, ids):
        return self._social.files.release(ids)

    def chat_files_send(self, job, target, ids, text, reply_to=None, ttl=0):
        return self._social.files.send(job, target, ids, text, reply_to, ttl)

    def chat_files_photo(self, job, bundle, index):
        return self._social.files.photo(job, bundle, index)

    def chat_files_save(self, job, bundle, index):
        def choose(name):
            paths = self._window.create_file_dialog(webview.FileDialog.SAVE, save_filename=name)
            return paths if isinstance(paths, str) else paths[0] if paths else None
        return self._social.files.save(job, bundle, index, choose)

    def chat_files_cancel(self, job):
        return self._social.files.cancel(job)

    def img_upload(self, data, target=None, w=0, h=0):
        return self._social.img_upload(data, target, w, h)

    def img_get(self, key):
        return self._social.media_get("/api/chatimg/", key, "image/webp")

    # ------------------------------------------------ друзья
    def friends_status(self):
        self._social.start()
        return self._social.status()

    def chat_language(self):
        """Use the Windows user's UI preference, independent of the launcher language."""
        if sys.platform == "win32":
            try:
                kernel = ctypes.windll.kernel32
                name = ctypes.create_unicode_buffer(85)
                if (kernel.LCIDToLocaleName(kernel.GetUserDefaultUILanguage(), name, len(name), 0)
                        or kernel.GetUserDefaultLocaleName(name, len(name))):
                    return name.value
            except (OSError, AttributeError):
                pass
        return ""  # other platforms use the WebView's preferred language

    def chat_translate(self, target, texts, confirmed=False):
        # Only send an explicitly selected batch. No chat identifiers, history or metadata.
        if (confirmed is not True or not isinstance(target, str) or not re.fullmatch(r"[a-z]{2,3}", target)
                or not isinstance(texts, list) or not 1 <= len(texts) <= 20
                or any(not isinstance(t, str) or not 1 <= len(t) <= 500 for t in texts)
                or sum(map(len, texts)) > 2400):
            return {"ok": False, "error": "translation_input"}
        token = self._social._token()
        if not token:
            return {"ok": False, "error": "auth"}
        return self._social._req("/api/launcher/translate", {"target": target, "texts": texts, "confirmed": True},
                                 timeout=22, expected_token=token)

    def assistant_chat(self, messages, request_id=None):
        if not isinstance(messages, list) or not 1 <= len(messages) <= 9:
            return {"ok": False, "error": "assistant_input"}
        if request_id is None:
            return self._social._req("/api/launcher/assistant", {"messages": messages}, timeout=24)
        if not isinstance(request_id, str) or not re.fullmatch(r"[a-zA-Z0-9-]{1,64}", request_id):
            return {"ok": False, "error": "assistant_input"}
        def partial(delta):
            self._emit("assistant_delta", {"id": request_id, "delta": delta})
        return self._social._req("/api/launcher/assistant",
                                 {"messages": messages, "stream": True},
                                 timeout=26, on_event=partial)

    def friends_link_start(self):
        r = self._social.link_start()
        if r.get("ok"):
            webbrowser.open(r["url"])
        return r

    def friends_link_cancel(self):
        self._social.link_cancel()

    def friends_get(self):
        return self._social.friends()

    def friends_search(self, query):
        return self._social.search(query)

    def friends_add(self, nick, expected=None):
        return self._social.add(nick, expected)

    def player_profile(self, nick=None, changes=None):
        return self._social.player_profile(nick, changes)

    def player_username_available(self, username):
        return self._social.username_available(username)

    def friends_answer(self, nick, accept):
        return self._social.answer(nick, accept)

    def friends_remove(self, nick):
        return self._social.remove(nick)

    def friends_logout(self):
        return self._social.logout()

    def account_sessions(self, session_id=None):
        from .account_sessions import manage
        return manage(self._social, session_id)

    def chat_desk(self, action, data):
        def choose(name):
            paths = self._window.create_file_dialog(webview.FileDialog.SAVE, save_filename=name)
            return paths if isinstance(paths, str) else paths[0] if paths else None
        return self._social.desk.action(action, data, choose)

    def friends_chat_get(self, nick, after=0, since=0):
        return self._social.chat_get(nick, after, since)

    def friends_chat_send(self, nick, text, reply_to=None, voice=None, img=None, ttl=0):
        return self._social.chat_send(nick, text, reply_to, voice, img, ttl)

    def friends_chat_edit(self, nick, mid, text):
        return self._social.chat_edit(nick, mid, text)

    def friends_chat_react(self, nick, mid, emoji):
        return self._social.chat_react(nick, mid, emoji)

    # ---- голосовые сообщения и групповые чаты
    def voice_upload(self, data, dur, target=None):
        return self._social.voice_upload(data, dur, target)

    def voice_get(self, key):
        return self._social.voice_get(key)

    def groups_get(self):
        return self._social.groups()

    def groups_create(self, name, nicks):
        return self._social.group_call("create", name=name, nicks=nicks)

    def groups_add(self, gid, nicks):
        return self._social.group_call("add", id=gid, nicks=nicks)

    def groups_kick(self, gid, nick):
        return self._social.group_call("kick", id=gid, nick=nick)

    def groups_leave(self, gid):
        return self._social.group_call("leave", id=gid)

    def groups_rename(self, gid, name):
        return self._social.group_call("rename", id=gid, name=name)

    def groups_mute(self, gid, on):
        return self._social.group_call("mute", id=gid, on=on)

    def groups_chat_get(self, gid, after=0, since=0):
        return self._social.group_chat_get(gid, after, since)

    def groups_chat_pin(self, gid, mid=None):
        return self._social.group_chat_pin(gid, mid)

    def groups_poll_create(self, gid, question, options):
        return self._social.group_poll_create(gid, question, options)

    def groups_poll_vote(self, gid, mid, choice):
        return self._social.group_poll_vote(gid, mid, choice)

    def groups_chat_send(self, gid, text, reply_to=None, voice=None, img=None, mentions=None, ttl=0):
        return self._social.group_chat_send(gid, text, reply_to, voice, img, mentions, ttl)

    def groups_chat_edit(self, gid, mid, text, mentions=None):
        return self._social.group_chat_edit(gid, mid, text, mentions)

    def groups_chat_react(self, gid, mid, emoji):
        return self._social.group_chat_react(gid, mid, emoji)

    def groups_chat_delete(self, gid, ids):
        return self._social.group_call("chat/delete", id=gid, ids=ids)

    def friends_chat_delete(self, nick, ids):
        return self._social.chat_delete(nick, ids)

    def friends_chat_pin(self, nick, mid=None):
        return self._social.chat_pin(nick, mid)

    def friends_chat_clear(self, nick, both=False):
        return self._social.chat_clear(nick, both)

    def friends_block(self, nick, on):
        return self._social.block(nick, on)

    def friends_mute(self, nick, on):
        return self._social.mute(nick, on)

    def friends_avatar_set(self, image):
        return self._social.avatar_set(image)

    def friends_avatar_set_anim(self, image, crop=None):
        """Анимированная аватарка (приз розыгрыша): исходный GIF/WEBP и квадрат обрезки — обрежет и сожмёт сервер."""
        return self._social.avatar_set_anim(image, crop)

    def friends_avatar_del(self):
        return self._social.avatar_del()

    def friends_avatar(self, url):
        return self._social.avatar_get(url)

    def stop_game(self, gid=None):
        for g in list(self._games.values()):
            if gid in (None, g["gid"]) and g["proc"] and g["proc"].poll() is None:
                g["user_stop"] = True
                g["proc"].kill()

    def crash_log(self, gid):
        report = self._crash_reports.get(gid)
        return report[2] if report else ""

    def crash_action(self, gid, index):
        """Кнопки в окне вылета."""
        report = self._crash_reports.get(gid)
        if not report or type(index) is not int or not 0 <= index < len(report[1]):
            return {"ok": False, "msg": "Этот отчёт больше недоступен"}
        gd, actions, _ = report
        a = actions[index]
        kind = a.get("id")
        if kind == "set_ram":
            self._s["ram_mb"] = int(a["value"]); self._save()
            return {"ok": True, "msg": f"Теперь игре выделено {int(a['value']) / 1024:.1f} ГБ", "settings": self._s}
        if kind == "reset_java":
            self._s["java_path"] = ""; self._save()
            return {"ok": True, "msg": "Лаунчер сам подберёт нужную Java", "settings": self._s}
        if kind == "optimize_on":
            self._s["optimize"] = True; self._save()
            return {"ok": True, "msg": "Оптимизация включена", "settings": self._s}
        if kind == "optimize_off":
            self._s["optimize"] = False; self._save()
            return {"ok": True, "msg": "Оптимизация выключена — запусти игру снова", "settings": self._s}
        if kind == "disable_mod":
            n = mods.disable(os.path.join(gd, "mods"), [a.get("file", "")])
            return {"ok": bool(n), "msg": f"Мод перенесён в папку «{mods.DISABLED_DIR}»" if n else "Мод не найден"}
        if kind == "open_url":
            self.open_url(a.get("url", ""))
            return {"ok": True}
        if kind == "open_file":
            p = os.path.abspath(a.get("path", ""))
            root = os.path.normcase(os.path.realpath(gd))
            target = os.path.normcase(os.path.realpath(p))
            if target.startswith(root + os.sep) and os.path.isfile(p):
                if sys.platform == "win32":
                    os.startfile(p)
                else:
                    subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", p])
            return {"ok": True}
        return {"ok": False, "msg": "Неизвестное действие"}


ICON = os.path.join(UI_DIR, "icon.ico")


def _set_window_icon(title):
    """Свой значок в заголовке и панели задач (иначе Windows показывает значок Python)."""
    if sys.platform != "win32" or not os.path.isfile(ICON):
        return
    u32 = ctypes.windll.user32
    u32.LoadImageW.restype = ctypes.c_void_p
    u32.SendMessageW.argtypes = (ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p)
    for _ in range(50):
        hwnd = u32.FindWindowW(None, title)
        if hwnd:
            break
        time.sleep(0.1)
    else:
        return
    for which, size in ((1, 256), (0, 32)):  # ICON_BIG, ICON_SMALL
        hicon = u32.LoadImageW(None, ICON, 1, size, size, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
        if hicon:
            u32.SendMessageW(hwnd, 0x80, which, hicon)  # WM_SETICON


def _hwnd():
    """Окно именно этого лаунчера (а не другого открытого экземпляра)."""
    if sys.platform != "win32":
        return 0
    try:
        from webview.platforms.winforms import BrowserView
        for form in BrowserView.instances.values():
            return int(form.Handle.ToInt64())
    except Exception:  # noqa: BLE001
        pass
    return ctypes.windll.user32.FindWindowW(None, LAUNCHER_TITLE)


def _is_zoomed():
    h = _hwnd()
    return bool(h and ctypes.windll.user32.IsZoomed(h))


def _patch_mic():
    """Голосовые сообщения в чате: микрофон разрешаем только самой странице лаунчера (локальный адрес) —
    без окна-вопроса WebView2 при каждом запуске (адрес страницы меняется). Запись идёт, только пока
    игрок держит кнопку микрофона в чате."""
    if sys.platform != "win32":
        return
    try:
        from webview.platforms import edgechromium as ec
        from Microsoft.Web.WebView2.Core import CoreWebView2PermissionKind, CoreWebView2PermissionState
    except Exception:  # noqa: BLE001 — другой движок окна: будет обычный вопрос браузера
        return
    orig = ec.EdgeChrome.on_webview_ready

    def on_perm(sender, args):
        try:
            if args.PermissionKind == CoreWebView2PermissionKind.Microphone and \
                    str(args.Uri).startswith(("http://127.0.0.1:", "http://localhost:")):
                args.State = CoreWebView2PermissionState.Allow
        except Exception:  # noqa: BLE001
            pass

    def ready(self, sender, args):
        orig(self, sender, args)
        try:
            if args.IsSuccess:
                sender.CoreWebView2.PermissionRequested += on_perm
                # строка с адресом внизу окна (как в браузере при наведении на ссылку) — в лаунчере не нужна
                sender.CoreWebView2.Settings.IsStatusBarEnabled = False
        except Exception:  # noqa: BLE001
            pass
    ec.EdgeChrome.on_webview_ready = ready


def _patch_drag(window):
    """Перетаскивание развёрнутого окна — как в Windows: сначала окно возвращается к обычному размеру
    под курсором, потом едет. Раньше развёрнутое окно переезжало на другой монитор, продолжая считать себя
    развёрнутым на старом, — и встроенный браузер переставал рисовать (серое пустое окно)."""
    if sys.platform != "win32":
        return
    import ctypes.wintypes as wt
    orig_move = window.move
    state = {"dx": 0, "dy": 0, "last": 0.0}

    def move(x, y):
        now = time.time()
        if now - state["last"] > 0.4:  # новое перетаскивание
            state["dx"] = state["dy"] = 0
        state["last"] = now
        h = _hwnd()
        u32 = ctypes.windll.user32
        if h and u32.IsZoomed(h):
            pt = wt.POINT()
            u32.GetCursorPos(ctypes.byref(pt))
            r = wt.RECT()
            u32.GetWindowRect(h, ctypes.byref(r))
            full_w = max(1, r.right - r.left)
            grab_x, grab_y = pt.x - r.left, pt.y - r.top  # где схватили развёрнутое окно
            window.restore()
            time.sleep(0.05)
            u32.GetWindowRect(h, ctypes.byref(r))
            new_w = r.right - r.left
            # под курсором — та же доля ширины, что и у развёрнутого окна
            new_grab_x = int(grab_x * new_w / full_w)
            state["dx"] = (pt.x - new_grab_x) - x
            state["dy"] = (pt.y - min(grab_y, 40)) - y
        orig_move(x + state["dx"], y + state["dy"])

    window.move = move


INSTALL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # папка программы (или распаковки)
COMPILED = "__compiled__" in globals()  # собран Nuitka (а не запущен из исходников)


def _cleanup_old_unpacked():
    """Одиночный exe (2.4.8) распаковывался в %LOCALAPPDATA%\\MoggLauncher\\<версия> (около 40 МБ).
    Эти папки больше не нужны — удаляем все, кроме той, из которой запущены сейчас (если запущены из неё)."""
    if not COMPILED:
        return
    try:
        local = os.environ.get("LOCALAPPDATA", "")
        root = os.path.join(local, LAUNCHER_NAME)
        if not local or not os.path.isdir(root):
            return
        here = os.path.normcase(INSTALL_DIR)
        for name in os.listdir(root):
            path = os.path.join(root, name)
            if (re.fullmatch(r"\d+(\.\d+){1,3}", name) and os.path.isdir(path)
                    and os.path.normcase(os.path.abspath(path)) != here):
                shutil.rmtree(path, ignore_errors=True)
    except Exception:  # noqa: BLE001
        pass


def _clear_ui_cache():
    """Интерфейс всегда открывается по одному адресу (127.0.0.1:42001), и встроенный браузер кэширует index.html —
    после обновления лаунчера оставалась старая страница со старыми скриптами. Файлы интерфейса лежат рядом,
    поэтому кэш страниц просто чистим при каждом запуске (вход, настройки и localStorage не трогаем)."""
    base = os.path.join(SETTINGS_DIR, "webview", "EBWebView", "Default")
    for name in ("Cache", "Code Cache"):
        shutil.rmtree(os.path.join(base, name), ignore_errors=True)


def _vkey(v):
    """«2.14.2» → (2, 14, 2) для сравнения версий; непонятное — (0,)."""
    try:
        return tuple(int(x) for x in str(v).split("."))
    except ValueError:
        return (0,)


def _installed():
    """Запущены ли из установленной версии (установщик кладёт лаунчер в ...\\Programs\\Mogg Launcher)."""
    return COMPILED and os.path.isfile(os.path.join(INSTALL_DIR, "unins000.exe"))


def run(api_class=Api, app_id="MoggLauncher.Minecraft", on_closed=None, background_color="#07090d"):
    if sys.platform == "win32":
        try:  # отдельная «личность» в панели задач, а не группа python.exe
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(app_id)
        except Exception:  # noqa: BLE001
            pass
    # Встроенный браузер (WebView2) по умолчанию «экономит» на окнах, которые считает невидимыми:
    # перекрыто игрой, переезжает на другой монитор → перестаёт рисовать (пустое окно, дракон замирает).
    # После пары сбоев видеоконтекста он ещё и запрещает 3D на странице — дракон пропадал навсегда.
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = os.environ.get("MOGG_WV2_ARGS") or " ".join([
        "--disable-features=ElasticOverscroll,CalculateNativeWinOcclusion",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-background-timer-throttling",
        "--disable-domain-blocking-for-3d-apis",
    ])
    if sys.platform == "win32":
        threading.Thread(target=_cleanup_old_unpacked, daemon=True).start()
        _clear_ui_cache()
    else:
        os.makedirs(SETTINGS_DIR, mode=0o700, exist_ok=True)
        os.umask(0o077)
    api = api_class()
    _patch_mic()
    window = webview.create_window(
        LAUNCHER_TITLE, os.path.join(UI_DIR, "index.html"), js_api=api,
        width=1200, height=740, min_size=(1000, 640), frameless=True, easy_drag=False,
        background_color=background_color,
    )
    api._window = window
    _patch_drag(window)
    window.events.shown += lambda: _set_window_icon(LAUNCHER_TITLE)
    port = os.environ.get("MOGG_UI_PORT", "")  # для тестов: второй лаунчер на своём адресе, не мешая открытому
    backend = {"gui": "qt"} if sys.platform.startswith("linux") else {}
    try:
        webview.start(private_mode=False, storage_path=os.path.join(SETTINGS_DIR, "webview"),
                      **backend,
                      **({"http_port": int(port)} if port.isdigit() else {}))
    finally:
        api._music.close()
        if on_closed:
            on_closed(api)
