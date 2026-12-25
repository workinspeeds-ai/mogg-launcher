"""Поделиться сборкой по коду. Лаунчер узнаёт моды сборки на Modrinth по SHA1 файла, на сайт уходит только список
(название, файл, ссылка на cdn.modrinth.com, SHA1). Друг вводит код — лаунчер создаёт такую же сборку и качает
те же файлы с Modrinth, сверяя SHA1. Свои/неизвестные моды в код не попадают (их нет на Modrinth)."""
import json
import os
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

from . import mods
from .core import HEADERS, MODRINTH_API, LauncherError, Task, get_json, sha1_of

URL_RE = re.compile(r"^https://cdn\.modrinth\.com/data/[A-Za-z0-9]{8}/versions/[A-Za-z0-9]{8}/[^\s/?#\\]{1,200}$")
FILE_RE = re.compile(r"^[^\\/:*?\"<>|\x00-\x1f]{1,150}\.jar$")
CODE_RE = re.compile(r"^[A-Za-z2-9]{6}$")
MAX_MODS = 300


def _post_json(url, data, timeout=30):
    req = urllib.request.Request(url, data=json.dumps(data).encode(),
                                 headers=dict(HEADERS, **{"Content-Type": "application/json"}))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def user_jars(mods_dir):
    """Моды игрока в папке сборки (без служебных, которые лаунчер ставит сам)."""
    if not os.path.isdir(mods_dir):
        return []
    out = []
    for n in sorted(os.listdir(mods_dir), key=str.lower):
        p = os.path.join(mods_dir, n)
        if n.lower().endswith(".jar") and os.path.isfile(p) and not n.startswith((mods.MANAGED_PREFIX,) + mods.OLD_PREFIXES):
            out.append(p)
    return out


MODFILE_MAX = 100 * 1024 * 1024
SITE = "https://mogglauncher.fun"


def scan(mods_dir, uploader=None, progress=lambda done, total, name: None):
    """(моды для кода; имена файлов, которые не получилось передать).
    Моды с Modrinth друг скачает оттуда (тот же файл, сверяется SHA1), остальные — наши «свои»:
    uploader загружает их на сайт (тоже со сверкой SHA1), и друг получает файл байт в байт."""
    found, missing = _scan_modrinth(mods_dir)
    if not uploader or not missing:
        return found, missing
    paths = {os.path.basename(p): p for p in user_jars(mods_dir)}
    todo = [(n, paths[n]) for n in missing if n in paths]
    hashes = {n: sha1_of(p) for n, p in todo}
    have = uploader.has(list(hashes.values()))
    left, total = [], len(todo)
    for i, (name, path) in enumerate(todo, 1):
        progress(i - 1, total, name)
        size = os.path.getsize(path)
        h = hashes[name]
        if size > MODFILE_MAX or not FILE_RE.match(name):
            left.append(name)
            continue
        if h not in have and not uploader.put(path, h, size):
            left.append(name)
            continue
        try:
            title = str(mods.read_mod(path).get("name") or name)[:80]  # название из самого мода
        except Exception:  # noqa: BLE001
            title = name
        found.append({"n": title, "f": name, "h": h, "s": size, "x": 1})
    progress(total, total, "")
    return found, left


def _scan_modrinth(mods_dir):
    """(моды, найденные на Modrinth; имена файлов, которых там нет)."""
    jars = [(os.path.basename(p), sha1_of(p)) for p in user_jars(mods_dir)]
    if not jars:
        return [], []
    if len(jars) > MAX_MODS:
        raise LauncherError("too_many")
    found = {}
    for i in range(0, len(jars), 100):
        try:
            found.update(_post_json(f"{MODRINTH_API}/version_files",
                                    {"hashes": [h for _, h in jars[i:i + 100]], "algorithm": "sha1"}))
        except Exception as e:  # noqa: BLE001
            raise LauncherError("modrinth") from e
    ids = sorted({v.get("project_id") for v in found.values() if v.get("project_id")})
    titles = {}
    for i in range(0, len(ids), 100):
        try:
            for p in get_json(f"{MODRINTH_API}/projects?ids=" + urllib.parse.quote(json.dumps(ids[i:i + 100])), retries=2):
                titles[p["id"]] = p.get("title")
        except (LauncherError, KeyError, TypeError):
            pass  # без красивых названий — покажем имя файла
    out, missing, seen = [], [], set()
    for name, h in jars:
        if h in seen:
            continue  # один и тот же файл под двумя именами
        seen.add(h)
        v = found.get(h)
        f = v and next((x for x in v.get("files") or [] if (x.get("hashes") or {}).get("sha1") == h), None)
        if not f or not URL_RE.match(f.get("url") or "") or not FILE_RE.match(f.get("filename") or ""):
            missing.append(name)
            continue
        out.append({"n": (titles.get(v["project_id"]) or f["filename"])[:80], "f": f["filename"], "u": f["url"], "h": h,
                    "s": int(f.get("size") or 0), "p": v["project_id"]})
    return out, missing


def install(mods_dir, entries, progress=lambda done, total, name: None, site=SITE):
    """Скачивает моды сборки в mods_dir. Возвращает имена модов, которые не скачались."""
    os.makedirs(mods_dir, exist_ok=True)
    tasks = []
    for e in entries[:MAX_MODS]:
        u, f, h = str(e.get("u") or ""), str(e.get("f") or ""), str(e.get("h") or "").lower()
        if e.get("x") and re.fullmatch(r"[0-9a-f]{40}", h):
            u = f"{site}/api/packs/file/{h}"  # свой мод автора кода — с нашего сайта
        elif not URL_RE.match(u):
            continue
        if not FILE_RE.match(f) or f in (".", "..") or not re.fullmatch(r"[0-9a-f]{40}", h):
            continue  # только файлы с Modrinth и только с проверкой SHA1
        tasks.append((e.get("n") or f, Task(u, os.path.join(mods_dir, f), h, int(e.get("s") or 0) or None)))
    failed, done = [], 0
    progress(0, len(tasks), "")
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(t.run): name for name, t in tasks if t.needed() or sha1_of(t.path) != t.sha1}
        done = len(tasks) - len(futs)
        for fut in as_completed(futs):
            try:
                fut.result()
            except Exception:  # noqa: BLE001
                failed.append(futs[fut])
            done += 1
            progress(done, len(tasks), futs[fut])
    return failed
