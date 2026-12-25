"""Сезонные события лаунчера. Сейчас одно — Новый год: с 20 декабря по 10 января.

Во время события лаунчер показывает снег, а мод фонов меню — зимний фон «Зима» (лаунчер передаёт -Dmoggmenu.season).
Решение «идёт ли событие» — за сайтом (/api/season): владелец может включить его раньше или выключить.
Нет связи с сайтом — считаем по дате на компьютере. MOGG_SEASON=newyear|off — включить/выключить вручную (для проверки).
"""
import json
import os
import threading
import time
import urllib.request

from .core import LAUNCHER_VERSION

SITE = os.environ.get("MOGG_SITE", "https://mogglauncher.fun")
_server = {"value": None, "at": 0.0}  # None — ещё не спрашивали / нет связи; {} — сайт сказал «события нет»


def by_date(t=None):
    lt = time.localtime(t or time.time())
    if (lt.tm_mon == 12 and lt.tm_mday >= 20) or (lt.tm_mon == 1 and lt.tm_mday <= 10):
        return "newyear"
    return None


def current():
    """id идущего события («newyear») или None."""
    force = os.environ.get("MOGG_SEASON", "")
    if force == "off":
        return None
    if force:
        return force
    v = _server["value"]
    if v is not None:
        return v.get("id") or None
    return by_date()


def set_from_server(season):
    """Ответ сайта (из /api/season или из отметки присутствия): {"id": …} или None."""
    _server.update(value=season if isinstance(season, dict) else {}, at=time.time())


def refresh_async():
    """Спросить сайт в фоне — лаунчер не ждёт ответа."""
    def run():
        try:
            req = urllib.request.Request(SITE + "/api/season", headers={"User-Agent": f"MoggLauncher/{LAUNCHER_VERSION}"})
            with urllib.request.urlopen(req, timeout=8) as r:
                set_from_server(json.load(r).get("season"))
        except Exception:  # noqa: BLE001 — нет сети: остаётся расчёт по дате
            pass
    threading.Thread(target=run, daemon=True, name="season").start()


def jvm_args():
    s = current()
    return [f"-Dmoggmenu.season={s}"] if s else []
