"""Установка модлоадеров: Fabric, Forge, OptiFine, Forge + OptiFine."""
import html
import json
import os
import re
import shutil
import subprocess
import time
import urllib.parse
import zipfile

from .core import (FABRIC_META, IS_WINDOWS, LauncherError, Task, get_json, get_json_fast, http_get, maven_path,
                   read_snapshot, start_java)

FORGE_MAVEN = "https://maven.minecraftforge.net"
FORGE_PROMOS = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json"
OPTIFINE_URL = "https://optifine.net/"

CACHE_TTL = 6 * 3600


def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _cached_json(launcher, name, fetch, offline=False):
    """Кэшируем списки загрузчиков на диск, чтобы лаунчер открывался быстро и работал без интернета.
    offline=True — сеть не трогаем: сохранённый список, а если его нет — вшитый в лаунчер снимок."""
    path = os.path.join(launcher.root, "cache", name)
    if offline:
        data = _read_json(path) if os.path.isfile(path) else None
        return data if data is not None else read_snapshot(name)
    if os.path.isfile(path) and time.time() - os.path.getmtime(path) < CACHE_TTL:
        data = _read_json(path)
        if data is not None:
            return data
    try:
        data = fetch()
    except Exception:  # noqa: BLE001
        data = (_read_json(path) if os.path.isfile(path) else None) or read_snapshot(name)
        if data is not None:
            return data
        raise
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return data


# ================================================================ списки доступных версий

def fabric_games(launcher, offline=False):
    return _cached_json(launcher, "fabric_games.json",
                        lambda: [g["version"] for g in get_json_fast(f"{FABRIC_META}/versions/game")], offline)


def forge_promos(launcher, offline=False):
    """{версия MC: версия Forge} — берём recommended, иначе latest."""
    def fetch():
        promos = get_json_fast(FORGE_PROMOS)["promos"]
        out = {}
        for key, ver in promos.items():
            mc, kind = key.rsplit("-", 1)
            if kind == "recommended" or mc not in out:
                out[mc] = ver
        return out
    return _cached_json(launcher, "forge_promos.json", fetch, offline)


def optifine_index(launcher, offline=False):
    """{версия MC: [{file, forge, preview}]} — новые сборки первыми."""
    def fetch():
        page = http_get(OPTIFINE_URL + "downloads", timeout=10, retries=2).decode("utf-8", "replace")
        out = {}
        for row in re.findall(r"<tr class='downloadLine.*?</tr>", page, re.S):
            m = re.search(r"adloadx\?f=([^\"&']+)", row)
            if not m:
                continue
            fname = html.unescape(m.group(1))
            name = fname.replace("preview_", "", 1)
            mm = re.match(r"OptiFine_(.+?)_HD_", name)
            if not mm:
                continue
            forge = re.search(r"colForge'>\s*Forge\s*([\w.\-]+)", row)
            out.setdefault(mm.group(1), []).append({
                "file": fname,
                "forge": forge.group(1) if forge else None,
                "preview": fname.startswith("preview_"),
            })
        if not out:
            raise LauncherError("Не удалось прочитать список OptiFine")
        return out
    return _cached_json(launcher, "optifine_index.json", fetch, offline)


def best_optifine(launcher, mc, index=None):
    builds = (index if index is not None else optifine_index(launcher)).get(mc) or []
    stable = [b for b in builds if not b["preview"]]
    return (stable or builds or [None])[0]


# ================================================================ Fabric

def install_fabric(launcher, mc):
    return launcher.install_fabric(mc)


# ================================================================ Forge

def _java_console(java_w):
    """Для установщиков нужен java.exe (с выводом в консоль), а не javaw.exe."""
    if IS_WINDOWS and java_w.lower().endswith("javaw.exe"):
        cand = java_w[:-9] + "java.exe"
        if os.path.isfile(cand):
            return cand
    return java_w


def _run_java(launcher, cmd, title):
    launcher.log(f"{title}…")
    flags = subprocess.CREATE_NO_WINDOW if IS_WINDOWS else 0
    proc = start_java(cmd, launcher.root, flags=flags)
    tail = []
    for raw in proc.stdout:
        line = raw.decode("utf-8", "replace").rstrip()
        if line:
            tail = (tail + [line])[-30:]
            launcher.log(line)
    if proc.wait() != 0:
        raise LauncherError(f"{title}: ошибка (код {proc.returncode}).\n" + "\n".join(tail[-6:]))


def _fix_forge_url(url):
    if not url:
        return url
    return re.sub(r"^https?://files\.minecraftforge\.net/maven/?", FORGE_MAVEN + "/", url)


def install_forge(launcher, mc, forge_ver=None):
    forge_ver = forge_ver or forge_promos(launcher).get(mc)
    if not forge_ver:
        raise LauncherError(f"Forge для {mc} не существует")
    full = f"{mc}-{forge_ver}"
    url = f"{FORGE_MAVEN}/net/minecraftforge/forge/{full}/forge-{full}-installer.jar"
    installer = os.path.join(launcher.root, "cache", "forge", f"forge-{full}-installer.jar")
    if not os.path.isfile(installer):
        launcher.progress("Скачиваю установщик Forge", 0, 1)
        Task(url, installer).run()

    with zipfile.ZipFile(installer) as z:
        profile = json.loads(z.read("install_profile.json"))
        if "versionInfo" in profile:  # старый формат (1.12.x)
            vj = profile["versionInfo"]
            vid = vj["id"]
            if launcher.is_installed(vid):
                return vid
            launcher.log(f"Устанавливаю Forge {forge_ver} (старый формат)")
            inst = profile["install"]
            dst = os.path.join(launcher.libraries_dir, maven_path(inst["path"]).replace("/", os.sep))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with z.open(inst["filePath"]) as src, open(dst, "wb") as out:
                shutil.copyfileobj(src, out)
            libs = []
            for lib in vj.get("libraries", []):
                if lib.get("clientreq") is False and lib.get("serverreq"):
                    continue  # только для сервера
                lib = {k: v for k, v in lib.items() if k not in ("checksums", "clientreq", "serverreq")}
                if lib.get("url"):
                    lib["url"] = _fix_forge_url(lib["url"])
                libs.append(lib)
            vj["libraries"] = libs
            vj.setdefault("inheritsFrom", mc)
            launcher.save_version(vj)
            return vid
        vid = json.loads(z.read("version.json"))["id"]

    if launcher.is_installed(vid):
        return vid
    # новый формат: запускаем официальный установщик в тихом режиме
    base = launcher.install(mc)
    java = _java_console(launcher.ensure_java(base))
    lp = os.path.join(launcher.root, "launcher_profiles.json")
    if not os.path.isfile(lp):
        with open(lp, "w", encoding="utf-8") as f:
            json.dump({"profiles": {}, "selectedProfile": "", "version": 3}, f)
    launcher.progress("Устанавливаю Forge (может занять пару минут)", 0, 0)
    _run_java(launcher, [java, "-jar", installer, "--installClient", launcher.root], f"Установка Forge {forge_ver}")
    if not launcher.is_installed(vid):
        raise LauncherError(f"Установщик Forge отработал, но версия {vid} не появилась")
    return vid


# ================================================================ OptiFine

def download_optifine(launcher, build):
    fname = build["file"]
    path = os.path.join(launcher.root, "cache", "optifine", fname)
    if os.path.isfile(path) and zipfile.is_zipfile(path):
        return path
    launcher.log(f"Скачиваю {fname}")
    launcher.progress("Скачиваю OptiFine", 0, 1)
    page = http_get(OPTIFINE_URL + "adloadx?f=" + urllib.parse.quote(fname)).decode("utf-8", "replace")
    m = re.search(r"downloadx\?f=[^\"'\s<>]+", page)
    if not m:
        raise LauncherError("Не удалось получить ссылку на OptiFine с optifine.net")
    Task(OPTIFINE_URL + html.unescape(m.group(0)), path).run()
    if not zipfile.is_zipfile(path):
        os.remove(path)
        raise LauncherError("optifine.net вернул не тот файл — попробуй позже")
    launcher.progress("Скачиваю OptiFine", 1, 1)
    return path


def install_optifine(launcher, mc):
    build = best_optifine(launcher, mc)
    if not build:
        raise LauncherError(f"OptiFine для {mc} нет")
    edition = build["file"].replace("preview_", "", 1)[len("OptiFine_"):-len(".jar")]  # 1.20.1_HD_U_I6
    tp = edition[len(mc) + 1:]  # HD_U_I6
    if build["preview"]:
        tp += "_preview"
    vid = f"{mc}-OptiFine_{tp}"
    if launcher.is_installed(vid):
        return vid

    of_jar = download_optifine(launcher, build)
    base = launcher.install(mc)
    java = _java_console(launcher.ensure_java(base))
    client_jar = os.path.join(launcher.versions_dir, base["jar"], base["jar"] + ".jar")

    lib_name = f"optifine:OptiFine:{mc}_{tp}"
    lib_rel = maven_path(lib_name)
    lib_path = os.path.join(launcher.libraries_dir, lib_rel.replace("/", os.sep))
    os.makedirs(os.path.dirname(lib_path), exist_ok=True)

    with zipfile.ZipFile(of_jar) as z:
        names = set(z.namelist())
        if "optifine/Patcher.class" in names:
            _run_java(launcher, [java, "-cp", of_jar, "optifine.Patcher", client_jar, of_jar, lib_path],
                      "Сборка OptiFine")
        else:
            shutil.copy2(of_jar, lib_path)

        if "launchwrapper-of.txt" in names:
            lw_ver = z.read("launchwrapper-of.txt").decode().strip()
            lw_name = f"optifine:launchwrapper-of:{lw_ver}"
            src_name = f"launchwrapper-of-{lw_ver}.jar"
        elif "launchwrapper-2.0.jar" in names:
            lw_name, src_name = "optifine:launchwrapper:2.0", "launchwrapper-2.0.jar"
        else:
            lw_name, src_name = "net.minecraft:launchwrapper:1.12", None
        lw_rel = maven_path(lw_name)
        if src_name:
            lw_path = os.path.join(launcher.libraries_dir, lw_rel.replace("/", os.sep))
            os.makedirs(os.path.dirname(lw_path), exist_ok=True)
            with z.open(src_name) as src, open(lw_path, "wb") as out:
                shutil.copyfileobj(src, out)

    local = lambda name, rel: {"name": name, "downloads": {"artifact": {"path": rel, "url": ""}}}  # noqa: E731
    libs = [local(lib_name, lib_rel)]
    libs.append(local(lw_name, lw_rel) if src_name else {"name": lw_name})
    vj = {
        "id": vid, "inheritsFrom": mc, "type": "release",
        "mainClass": "net.minecraft.launchwrapper.Launch",
        "libraries": libs,
    }
    parent_raw = launcher.read_version_json(mc)
    if "minecraftArguments" in parent_raw:
        vj["minecraftArguments"] = parent_raw["minecraftArguments"] + " --tweakClass optifine.OptiFineTweaker"
    else:
        vj["arguments"] = {"game": ["--tweakClass", "optifine.OptiFineTweaker"], "jvm": []}
    launcher.save_version(vj)
    return vid


def install_forge_optifine(launcher, mc):
    """Ставит Forge и скачивает OptiFine. Возвращает (версия Forge, путь к OptiFine.jar) —
    OptiFine лаунчер сам кладёт в папку модов на время игры."""
    build = best_optifine(launcher, mc)
    if not build:
        raise LauncherError(f"OptiFine для {mc} нет")
    promos = forge_promos(launcher)
    forge_ver = build.get("forge") if build.get("forge") and build["forge"][0].isdigit() else None
    vid = None
    if forge_ver:
        try:
            vid = install_forge(launcher, mc, forge_ver)  # версия Forge, с которой OptiFine точно дружит
        except LauncherError as e:
            launcher.log(f"Forge {forge_ver} не встал ({e}), беру рекомендованный")
    if not vid:
        if mc not in promos:
            raise LauncherError(f"Forge для {mc} не существует")
        vid = install_forge(launcher, mc)
    return vid, download_optifine(launcher, build)
