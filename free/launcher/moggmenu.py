"""Mogg Menu — фоны главного меню Minecraft (красивые кадры мира с медленным движением и частицами,
квадратики выбора под кнопками). Ставится на любую версию с модами: Fabric, Forge, Forge + OptiFine.

Одна сборка мода подходит к нескольким соседним версиям игры. Какая к какой — в bundled/moggmenu/versions.json:
туда попадают только пары, проверенные запуском в настоящей игре (сценарий сам жмёт квадратики и делает снимки).
Картинки фонов лежат в лаунчере (bundled/menu) и копируются в папку игры <корень>/moggmenu — мод находит их по -Dmoggmenu.dir.
"""
import json
import os
import shutil
import sys

# внутри собранного .exe файлы лежат во временной папке sys._MEIPASS
BASE = getattr(sys, "_MEIPASS", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLED = os.path.join(BASE, "bundled")
JARS = os.path.join(BUNDLED, "moggmenu")
IMAGES = os.path.join(BUNDLED, "menu")
_table = None


def _versions():
    """{"fabric": {версия игры: сборка}, "forge": {...}} — только проверенные пары."""
    global _table
    if _table is None:
        try:
            with open(os.path.join(JARS, "versions.json"), encoding="utf-8") as f:
                _table = json.load(f)
        except (OSError, ValueError):
            _table = {}
    return _table


def jar_for(mc, kind):
    """kind: fabric или forge. Путь к подходящей сборке или None (для этой версии фонов нет)."""
    node = _versions().get(kind, {}).get(mc)
    if not node:
        return None
    p = os.path.join(JARS, f"MoggMenu-{node}-{kind}.jar")
    return p if os.path.isfile(p) else None


def images_dir(root):
    """Копирует картинки фонов в <корень игры>/moggmenu (только новые/изменённые) и возвращает путь."""
    dst = os.path.join(root, "moggmenu")
    if not os.path.isdir(IMAGES):
        return None
    os.makedirs(dst, exist_ok=True)
    for n in os.listdir(IMAGES):
        src, out = os.path.join(IMAGES, n), os.path.join(dst, n)
        if not os.path.isfile(src):
            continue
        same = os.path.isfile(out) and os.path.getsize(out) == os.path.getsize(src) and int(os.path.getmtime(out)) == int(os.path.getmtime(src))
        if not same:
            shutil.copy2(src, out)
    return dst


def jvm_args(root):
    d = images_dir(root)
    return [f"-Dmoggmenu.dir={d}"] if d else []
