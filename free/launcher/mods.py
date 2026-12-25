"""Общая папка модов: чтение метаданных модов, проверка совместимости с версией,
служебные моды лаунчера (Fabric API, оптимизация, OptiFine для Forge)."""
import json
import os
import re
import shutil
import time
import tomllib
import urllib.parse
import zipfile

from .core import MODRINTH_API, LauncherError, Task, get_json

MANAGED_PREFIX = "mogg-auto_"  # такие файлы лаунчер кладёт перед запуском и убирает после (без пробелов: Forge их не любит)
OLD_PREFIXES = ("~EuroLauncher~ ", "eurolauncher-auto_")
DISABLED_DIR = "mods_disabled"

# ================================================================ версии

def parse_ver(s):
    m = re.match(r"\s*v?(\d+(?:\.\d+)*)", str(s))
    return tuple(int(x) for x in m.group(1).split(".")) if m else None


def cmp(a, b):
    n = max(len(a), len(b))
    a, b = a + (0,) * (n - len(a)), b + (0,) * (n - len(b))
    return (a > b) - (a < b)


def _fabric_part(p, v):
    m = re.match(r"(>=|<=|>|<|=|~|\^)?\s*(.*)$", p)
    op, rest = m.group(1), m.group(2).strip()
    if rest in ("", "*", "x", "X"):
        return True
    if re.search(r"(^|\.)[xX*]$", rest):  # 1.20.x
        base = parse_ver(rest.rstrip("xX*").rstrip("."))
        if base is None:
            return True
        return (v + (0,) * 4)[:len(base)] == base
    t = parse_ver(rest)
    if t is None:
        return True  # не понимаем условие — не мешаем запуску
    c = cmp(v, t)
    if op in (None, "="):
        return c == 0
    if op == ">=":
        return c >= 0
    if op == "<=":
        return c <= 0
    if op == ">":
        return c > 0
    if op == "<":
        return c < 0
    if op == "~":
        return c >= 0 and (v + (0, 0))[:2] == (t + (0, 0))[:2]
    if op == "^":
        return c >= 0 and v[0] == t[0]
    return True


def fabric_match(pred, mc):
    v = parse_ver(mc)
    if v is None:
        return True
    if isinstance(pred, list):
        return not pred or any(fabric_match(p, mc) for p in pred)
    return all(_fabric_part(part, v) for part in str(pred).split())


def maven_match(rng, mc):
    rng, v = str(rng).strip(), parse_ver(mc)
    if v is None or not rng or rng[0] not in "[(":
        return True  # «мягкое» требование Forge — подходит любая версия
    for m in re.finditer(r"([\[(])([^\])]*)([\])])", rng):
        lo_inc, body, hi_inc = m.group(1) == "[", m.group(2), m.group(3) == "]"
        if "," not in body:
            t = parse_ver(body)
            if t is None or cmp(v, t) == 0:
                return True
            continue
        lo, hi = (x.strip() for x in body.split(",", 1))
        ok = True
        if lo and parse_ver(lo):
            c = cmp(v, parse_ver(lo))
            ok = c > 0 or (c == 0 and lo_inc)
        if ok and hi and parse_ver(hi):
            c = cmp(v, parse_ver(hi))
            ok = c < 0 or (c == 0 and hi_inc)
        if ok:
            return True
    return False


# ================================================================ чтение модов

def read_mod(path):
    fname = os.path.basename(path)
    info = {"file": fname, "name": None, "id": None, "loaders": [], "req": []}
    try:
        z = zipfile.ZipFile(path)
    except (OSError, zipfile.BadZipFile):
        info["broken"] = True
        info["name"] = fname
        return info
    with z:
        names = set(z.namelist())
        if "fabric.mod.json" in names:
            try:
                j = json.loads(z.read("fabric.mod.json").decode("utf-8", "replace"), strict=False)
                info["id"], info["name"] = j.get("id"), j.get("name") or j.get("id")
                dep = (j.get("depends") or {}).get("minecraft")
                if dep is not None:
                    info["req"].append(("fabric", dep))
            except ValueError:
                pass
            info["loaders"].append("fabric")
        elif "quilt.mod.json" in names:
            info["loaders"].append("quilt")
        for toml_name, loader in (("META-INF/mods.toml", "forge"), ("META-INF/neoforge.mods.toml", "neoforge")):
            if toml_name not in names:
                continue
            info["loaders"].append(loader)
            try:
                t = tomllib.loads(z.read(toml_name).decode("utf-8", "replace"))
            except Exception:  # noqa: BLE001
                continue
            mods = t.get("mods") or []
            if mods and not info["id"]:
                info["id"] = mods[0].get("modId")
                info["name"] = mods[0].get("displayName") or info["id"]
            for lst in (t.get("dependencies") or {}).values():
                for d in lst if isinstance(lst, list) else []:
                    if isinstance(d, dict) and d.get("modId") == "minecraft" and d.get("versionRange"):
                        info["req"].append((loader, d["versionRange"]))
        if "mcmod.info" in names and "forge" not in info["loaders"]:
            info["loaders"].append("forge")
            try:
                data = json.loads(z.read("mcmod.info").decode("utf-8", "replace"), strict=False)
                lst = data if isinstance(data, list) else data.get("modList", [])
                if lst:
                    info["id"] = info["id"] or lst[0].get("modid")
                    info["name"] = info["name"] or lst[0].get("name")
                    mcv = str(lst[0].get("mcversion") or "")
                    if mcv and "$" not in mcv:
                        info["req"].append(("legacy", mcv))
            except (ValueError, AttributeError):
                pass
        if any(n.startswith("optifine/") for n in names) or fname.lower().startswith(("optifine", "preview_optifine")):
            info.update(loaders=["optifine"], id="optifine", name="OptiFine", req=[])
            m = re.search(r"OptiFine_(\d+(?:\.\d+)+)_", fname)
            if m:
                info["req"].append(("exact", m.group(1)))
    info["name"] = info["name"] or os.path.splitext(fname)[0]
    return info


def user_mods(mods_dir):
    if not os.path.isdir(mods_dir):
        return []
    out = []
    for n in sorted(os.listdir(mods_dir)):
        p = os.path.join(mods_dir, n)
        if n.lower().endswith(".jar") and os.path.isfile(p) and not n.startswith((MANAGED_PREFIX,) + OLD_PREFIXES):
            out.append(read_mod(p))
    return out


# ================================================================ проверка совместимости

TARGET = {"fabric": "fabric", "forge": "forge", "forge-optifine": "forge"}
LOADER_TITLE = {"fabric": "Fabric", "forge": "Forge", "neoforge": "NeoForge", "quilt": "Quilt", "optifine": "OptiFine"}


def fits(mod, target, mc):
    """True / False — подходит ли мод к загрузчику target и версии mc."""
    if "optifine" in mod["loaders"]:
        if target != "forge":
            return False
        return all(cmp(parse_ver(v), parse_ver(mc)) == 0 for _, v in mod["req"] if parse_ver(v))
    if target not in mod["loaders"]:
        return False
    for kind, rule in mod["req"]:
        if kind == "fabric" and target == "fabric" and not fabric_match(rule, mc):
            return False
        if kind == "forge" and target == "forge" and not maven_match(rule, mc):
            return False
        if kind == "legacy" and target == "forge":
            a, b = parse_ver(rule), parse_ver(mc)
            if a and b and a[:2] != b[:2]:
                return False
    return True


def _span(versions):
    if not versions:
        return None
    if len(versions) == 1:
        return versions[0]
    return f"{versions[-1]} – {versions[0]}"  # releases идут от новых к старым


def check(mods_dir, loader, mc, releases, available):
    """Ищет моды, которые не подойдут к запуску. available(loader, mc) -> bool."""
    target = TARGET.get(loader)
    if not target:
        return None
    all_mods = [m for m in user_mods(mods_dir) if m["loaders"] or m.get("broken")]
    problems = []
    for m in all_mods:
        if m.get("broken"):
            problems.append({"file": m["file"], "name": m["name"], "kind": "broken", "need": "файл повреждён"})
            continue
        if fits(m, target, mc):
            continue
        if "optifine" in m["loaders"] and target != "forge":
            need = "OptiFine работает только с Forge" if loader == "fabric" else ""
            problems.append({"file": m["file"], "name": m["name"], "kind": "loader", "need": need or "для Forge"})
            continue
        if target not in m["loaders"]:
            lt = ", ".join(LOADER_TITLE.get(x, x) for x in m["loaders"])
            problems.append({"file": m["file"], "name": m["name"], "kind": "loader", "need": f"мод для {lt}"})
            continue
        ok_versions = [r for r in releases if fits(m, target, r)]
        span = _span(ok_versions)
        problems.append({"file": m["file"], "name": m["name"], "kind": "version",
                         "need": f"нужна {span}" if span else "другая версия игры"})
    if not problems:
        return None

    # подсказка: на какой сборке и версии заработают все моды сразу
    suggestion = None
    counts = {}
    for m in all_mods:
        for t in ("fabric", "forge"):
            if t in m["loaders"] or ("optifine" in m["loaders"] and t == "forge"):
                counts[t] = counts.get(t, 0) + 1
    for t in sorted(counts, key=lambda k: -counts[k]):
        group = [m for m in all_mods if not m.get("broken") and (t in m["loaders"] or ("optifine" in m["loaders"] and t == "forge"))]
        has_of = any("optifine" in m["loaders"] for m in group)
        want = "forge-optifine" if (t == "forge" and has_of) else t
        for r in releases:
            if all(fits(m, t, r) for m in group) and available(want if want != "forge-optifine" else "forge", r):
                if want == "forge-optifine":
                    want = "forge"  # свой OptiFine уже лежит в модах — достаточно Forge
                suggestion = {"loader": want, "version": r, "count": len(group)}
                break
        if suggestion:
            break
    if suggestion and suggestion["version"] == mc and TARGET.get(suggestion["loader"]) == target:
        suggestion = None  # уже стоит именно это — переключаться некуда, поможет только убрать моды
    return {"problems": problems, "suggestion": suggestion, "total": len(all_mods)}


def disable(mods_dir, files):
    dst = os.path.join(os.path.dirname(mods_dir.rstrip("\\/")), DISABLED_DIR)
    os.makedirs(dst, exist_ok=True)
    moved = 0
    for f in files:
        src = os.path.join(mods_dir, os.path.basename(f))
        if os.path.isfile(src):
            target = os.path.join(dst, os.path.basename(f))
            if os.path.exists(target):
                os.remove(target)
            shutil.move(src, target)
            moved += 1
    return moved


# ================================================================ служебные моды (Modrinth)

OPT_MODS = {
    "fabric": ["sodium", "lithium", "ferrite-core", "immediatelyfast", "entityculling", "modernfix",
               "dynamic-fps", "moreculling", "starlight"],
    # Embeddium не обновляется и ломается на свежем Forge — не ставим
    "forge": ["ferrite-core", "modernfix", "entityculling", "immediatelyfast"],
    "forge-optifine": ["ferrite-core", "modernfix"],  # с OptiFine совместимы только «безопасные»
}
NAMES = {"sodium": "Sodium", "lithium": "Lithium", "ferrite-core": "FerriteCore", "immediatelyfast": "ImmediatelyFast",
         "entityculling": "Entity Culling", "modernfix": "ModernFix", "dynamic-fps": "Dynamic FPS",
         "moreculling": "More Culling", "starlight": "Starlight", "embeddium": "Embeddium", "fabric-api": "Fabric API",
         "simple-voice-chat": "Simple Voice Chat"}


def resolve(launcher, loader, mc, slugs, latest=False):
    """Находит на Modrinth подходящие файлы модов (с обязательными зависимостями). Кэш — 12 часов.
    latest — брать самую свежую версию, даже если она «beta» (войсу важна одна и та же версия на всех Minecraft)."""
    mlo = "fabric" if loader == "fabric" else "forge"
    key = re.sub(r"[^\w.-]", "_", f"{mlo}-{mc}-{'+'.join(slugs)}{'-latest' if latest else ''}")
    cache = os.path.join(launcher.root, "cache", "modrinth", key + ".json")
    if os.path.isfile(cache) and time.time() - os.path.getmtime(cache) < 12 * 3600:
        with open(cache, encoding="utf-8") as f:
            return json.load(f)
    out, seen = [], set()
    q = urllib.parse.urlencode({"loaders": json.dumps([mlo]), "game_versions": json.dumps([mc])})

    def add(project, title=None):
        if project in seen:
            return
        seen.add(project)
        try:
            vers = get_json(f"{MODRINTH_API}/project/{project}/version?{q}")
        except LauncherError:
            return
        vers = [v for v in vers if v.get("version_type") in ("release", "beta")]
        if not vers:
            return
        v = vers[0] if latest else next((x for x in vers if x["version_type"] == "release"), vers[0])
        if v["project_id"] in seen and project != v["project_id"]:
            return
        seen.add(v["project_id"])
        f = next((x for x in v["files"] if x.get("primary")), v["files"][0])
        name = title or NAMES.get(project)
        if not name:
            try:
                name = get_json(f"{MODRINTH_API}/project/{v['project_id']}").get("title")
            except LauncherError:
                name = f["filename"]
        out.append({"slug": project, "name": name, "file": f["filename"], "url": f["url"],
                    "sha1": (f.get("hashes") or {}).get("sha1"), "size": f.get("size")})
        for d in v.get("dependencies") or []:
            if d.get("dependency_type") == "required" and d.get("project_id"):
                add(d["project_id"])

    for s in slugs:
        add(s)
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    with open(cache, "w", encoding="utf-8") as f:
        json.dump(out, f)
    return out


def download(launcher, entries, stage="Моды оптимизации"):
    d = os.path.join(launcher.root, "cache", "mods")
    tasks = [Task(e["url"], os.path.join(d, e["file"]), e.get("sha1"), e.get("size")) for e in entries]
    launcher.download_all(tasks, stage)
    return [os.path.join(d, e["file"]) for e in entries]


def clear_managed(mods_dir):
    if os.path.isdir(mods_dir):
        for n in os.listdir(mods_dir):
            if n.startswith((MANAGED_PREFIX,) + OLD_PREFIXES):
                try:
                    os.remove(os.path.join(mods_dir, n))
                except OSError:
                    pass


def install_managed(mods_dir, jars, log=print):
    """Кладёт служебные моды в общую папку. Если такой мод у игрока уже есть — свой не добавляем."""
    os.makedirs(mods_dir, exist_ok=True)
    have = {m["id"] for m in user_mods(mods_dir) if m.get("id")}
    added = []
    for j in jars:
        mid = read_mod(j).get("id")
        if mid and mid in have:
            log(f"{os.path.basename(j)}: такой мод уже есть в папке модов — пропускаю")
            continue
        have.add(mid)
        dst = os.path.join(mods_dir, MANAGED_PREFIX + os.path.basename(j))
        if os.path.isfile(dst) and os.path.getsize(dst) == os.path.getsize(j):
            continue  # уже лежит (например, его использует другая открытая игра)
        shutil.copy2(j, dst)
        added.append(os.path.basename(j))
    return added
