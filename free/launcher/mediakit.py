"""«Набор для съёмки» — отдельная сборка Fabric с модами для видео и стримов (всё с Modrinth, со сверкой SHA1).

Только то, что не даёт преимущества в игре и не считается читом на серверах: запись и монтаж (Replay Mod — камера
летает только в записи, уже после игры), шейдеры, плавный зум, «живая» камера, чистый кадр без руки и интерфейса.
Freecam, Freelook и подобного здесь нет — на многих серверах за них банят."""
import json
import urllib.parse

from .core import MODRINTH_API, LauncherError, get_json

# (проект на Modrinth, что это, для чего) — порядок = порядок в списке
KIT = [
    ("replaymod", "Replay Mod", "запись игры и монтаж: полёт камеры по точкам, замедление, рендер в видео. Камера летает только в записи — на сервере ничего не меняется"),
    ("sodium", "Sodium", "больше FPS — запись не тормозит"),
    ("iris", "Iris", "шейдеры для красивой картинки"),
    ("zoomify", "Zoomify", "плавный зум для крупных планов (клавиша C)"),
    ("cameraoverhaul", "Camera Overhaul", "мягкий наклон камеры при движении — кадр «живее»"),
    ("better-f1-reborn", "Better F1 Reborn", "F1 прячет и интерфейс, и руку — чистый кадр"),
]
SHADER = ("complementary-reimagined", "Complementary Reimagined", "шейдеры: свет, тени, вода. Включаются в игре: Настройки → Графика → Шейдеры")
LOADER = "fabric"
_cache = {}


def _versions(project, mc, loader):
    q = urllib.parse.urlencode({"loaders": json.dumps([loader]), "game_versions": json.dumps([mc])})
    return get_json(f"{MODRINTH_API}/project/{urllib.parse.quote(project)}/version?{q}", timeout=20, retries=2)


def _pick(versions):
    """Свежая стабильная версия (если стабильных нет — свежая бета) и её основной файл."""
    for want in ("release", "beta", "alpha"):
        for v in versions:
            if v.get("version_type") == want:
                files = v.get("files") or []
                f = next((x for x in files if x.get("primary")), files[0] if files else None)
                if f and (f.get("hashes") or {}).get("sha1"):
                    return v, f
    return None, None


def _entry(title, v, f):
    return {"n": title, "f": f["filename"], "u": f["url"], "h": f["hashes"]["sha1"], "s": int(f.get("size") or 0), "p": v.get("project_id")}


def resolve(mc):
    """{"mods": [...для packs.install], "shader": entry|None, "list": [{n, d}], "missing": [названия]} для этой версии."""
    if mc in _cache:
        return _cache[mc]
    mods, shown, missing, seen = [], [], [], set()

    def add(project, title=None, depth=0):
        """Мод и его обязательные библиотеки (Fabric API, конфиги…). False — для этой версии мода нет."""
        try:
            v, f = _pick(_versions(project, mc, LOADER))
        except LauncherError:
            v = f = None
        if not v:
            return False
        if v["project_id"] in seen:
            return True
        seen.add(v["project_id"])
        if not title:
            title = f["filename"].rsplit(".jar", 1)[0][:60]
            try:
                title = get_json(f"{MODRINTH_API}/project/{v['project_id']}", timeout=15, retries=2).get("title") or title
            except LauncherError:
                pass
        mods.append(_entry(title, v, f))
        for dep in v.get("dependencies") or []:
            if dep.get("dependency_type") == "required" and dep.get("project_id") and depth < 4:
                add(dep["project_id"], depth=depth + 1)
        return True
    for slug, title, desc in KIT:
        if add(slug, title):
            shown.append({"n": title, "d": desc})
        else:
            missing.append(title)
    shader = None
    try:
        v, f = _pick(_versions(SHADER[0], mc, "iris"))
        if v:
            shader = _entry(SHADER[1], v, f)
            shown.append({"n": SHADER[1], "d": SHADER[2]})
    except LauncherError:
        pass
    out = {"mods": mods, "shader": shader, "list": shown, "missing": missing}
    if mods:
        _cache[mc] = out
    return out
