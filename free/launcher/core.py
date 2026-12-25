"""Ядро лаунчера: скачивание версий, библиотек, ассетов, Java и запуск игры."""
import hashlib
import json
import os
import platform
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed

LAUNCHER_NAME = "MoggLauncher"
LAUNCHER_VERSION = "2.19.17"
FARM_HEAP_MB = 512

VERSION_MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
JAVA_MANIFEST = ("https://launchermeta.mojang.com/v1/products/java-runtime/"
                 "2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json")
RESOURCES_URL = "https://resources.download.minecraft.net/"
LIBRARIES_URL = "https://libraries.minecraft.net/"
FABRIC_META = "https://meta.fabricmc.net/v2"
MODRINTH_API = "https://api.modrinth.com/v2"
HEADERS = {"User-Agent": f"{LAUNCHER_NAME}/{LAUNCHER_VERSION}"}

OS_NAME = {"win32": "windows", "darwin": "osx"}.get(sys.platform, "linux")
IS_WINDOWS = OS_NAME == "windows"
_MACHINE = platform.machine().lower()
IS_ARM = _MACHINE in ("arm64", "aarch64")
IS_64 = sys.maxsize > 2 ** 32 or _MACHINE in ("amd64", "x86_64", "arm64", "aarch64")


class LauncherError(Exception):
    pass


def configured_heap_mb(default_mb, extra_jvm):
    """Account for the last explicit -Xmx in custom Java arguments."""
    try:
        args = shlex.split(extra_jvm or "", posix=not IS_WINDOWS)
    except ValueError:
        return default_mb
    for arg in reversed(args):
        match = re.fullmatch(r"-Xmx(\d+)([kmg]?)", arg, re.I)
        if match:
            amount, unit = match.groups()
            num_bytes = int(amount) * {"": 1, "k": 1024, "m": 1024**2, "g": 1024**3}[unit.lower()]
            return (num_bytes + 1024**2 - 1) // 1024**2
    return default_mb


# ---------------------------------------------------------------- сеть

# Запасные серверы: у части провайдеров основные адреса не открываются или очень медленные.
# Официальные зеркала Fabric и BMCLAPI — общеизвестное зеркало файлов Mojang и Forge.
# Файлы с известным SHA1 после скачивания всё равно проверяются (см. Task.run).
BMCL = "https://bmclapi2.bangbang93.com/"
MIRRORS = {
    "https://meta.fabricmc.net/": ["https://meta2.fabricmc.net/", BMCL + "fabric-meta/"],
    "https://maven.fabricmc.net/": ["https://maven2.fabricmc.net/"],
    "https://piston-meta.mojang.com/": [BMCL],
    "https://launchermeta.mojang.com/": [BMCL],
    "https://piston-data.mojang.com/": [BMCL],
    "https://launcher.mojang.com/": [BMCL],
    "https://resources.download.minecraft.net/": [BMCL + "assets/"],
    "https://libraries.minecraft.net/": [BMCL + "maven/"],
    "https://maven.minecraftforge.net/": [BMCL + "maven/"],
}


def mirrors_of(url):
    for base, alts in MIRRORS.items():
        if url.startswith(base):
            return [url] + [a + url[len(base):] for a in alts]
    return [url]


BYTES = [0]  # сколько всего скачано байт с запуска — для «8 МБ/с · осталось 2 мин» при загрузке


def _read_counted(resp):
    parts = []
    while True:
        chunk = resp.read(1 << 16)
        if not chunk:
            return b"".join(parts)
        parts.append(chunk)
        BYTES[0] += len(chunk)  # из разных потоков: точность до байта не важна, важна скорость


def http_get(url, timeout=30, retries=4, headers=None):
    """Скачивает url; если не выходит — по очереди пробует запасные серверы."""
    last = None
    urls = mirrors_of(url)
    hdrs = dict(HEADERS, **(headers or {}))
    for attempt in range(retries):
        for u in urls:
            try:
                req = urllib.request.Request(u, headers=hdrs)
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    return _read_counted(resp)
            except Exception as e:  # noqa: BLE001
                last = e
        if attempt + 1 < retries:
            time.sleep(1 + attempt)
    raise LauncherError(f"Не удалось скачать {url}\n{last}")


def get_json(url, timeout=30, retries=4):
    return json.loads(http_get(url, timeout, retries))


def get_json_fast(url):
    """Для списков при запуске лаунчера: недолго ждём, чтобы не держать окно загрузки."""
    return get_json(url, timeout=8, retries=2)


# снимки списков, вшитые в лаунчер: с ними он открывается сразу, даже без интернета
_BASE = getattr(sys, "_MEIPASS", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SNAPSHOT_DIR = os.path.join(_BASE, "bundled", "meta")


def read_snapshot(name):
    path = os.path.join(SNAPSHOT_DIR, name)
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return None


def sha1_of(path):
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class Task:
    __slots__ = ("url", "path", "sha1", "size")

    def __init__(self, url, path, sha1=None, size=None):
        self.url, self.path, self.sha1, self.size = url, path, sha1, size

    def needed(self):
        if not os.path.isfile(self.path):
            return True
        if self.size and os.path.getsize(self.path) != self.size:
            return True
        return False

    def run(self):
        data = http_get(self.url)
        if self.sha1 and hashlib.sha1(data).hexdigest() != self.sha1:
            data = http_get(self.url)  # одна повторная попытка
            if hashlib.sha1(data).hexdigest() != self.sha1:
                raise LauncherError(f"Повреждённый файл (не совпал SHA1): {self.url}")
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".part"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, self.path)


# ---------------------------------------------------------------- правила версий

def _rule_matches(rule, features):
    o = rule.get("os")
    if o:
        if "name" in o and o["name"] != OS_NAME:
            return False
        if "arch" in o and (o["arch"] == "x86") == IS_64:
            return False
        if "version" in o and not re.search(o["version"], platform.release()):
            return False
    for key, val in (rule.get("features") or {}).items():
        if features.get(key, False) != val:
            return False
    return True


def rules_allow(rules, features=None):
    if not rules:
        return True
    allowed = False
    for rule in rules:
        if _rule_matches(rule, features or {}):
            allowed = rule.get("action") == "allow"
    return allowed


def maven_path(name):
    parts = name.split(":")
    group, artifact, version = parts[0], parts[1], parts[2]
    classifier = parts[3] if len(parts) > 3 else None
    ext = "jar"
    if classifier and "@" in classifier:
        classifier, ext = classifier.split("@", 1)
    elif "@" in version:
        version, ext = version.split("@", 1)
    fname = f"{artifact}-{version}" + (f"-{classifier}" if classifier else "") + f".{ext}"
    return "/".join(group.split(".") + [artifact, version, fname])


def _lib_key(lib):
    parts = lib.get("name", "").split(":")
    key = parts[:2] + parts[3:4]
    # в старых версиях (до 1.19) у библиотеки есть вторая запись с тем же именем — её нативная часть.
    # Без отдельного ключа она терялась при склейке Fabric/Forge с базовой версией → «Failed to locate lwjgl.dll»
    if "natives" in lib:
        key.append("natives")
    return ":".join(key)


def _native_suffix(target):
    if target == "mac-os":
        return ""
    if IS_ARM:
        return "-arm64"
    return "" if IS_64 else "-x86"


def offline_uuid(name):
    """UUID как у оффлайн-игрока (UUID.nameUUIDFromBytes в Java)."""
    b = bytearray(hashlib.md5(f"OfflinePlayer:{name}".encode()).digest())
    b[6] = (b[6] & 0x0F) | 0x30
    b[8] = (b[8] & 0x3F) | 0x80
    return bytes(b).hex()


def java_platform(component=None):
    if IS_WINDOWS:
        return "windows-arm64" if IS_ARM else ("windows-x64" if IS_64 else "windows-x86")
    if OS_NAME == "osx":
        # У старых версий Minecraft и Java, и библиотеки LWJGL для macOS только Intel.
        if component in ("jre-legacy", "java-runtime-alpha", "java-runtime-beta"):
            return "mac-os"
        return "mac-os-arm64" if IS_ARM else "mac-os"
    if IS_ARM:
        return "linux-arm64"
    return "linux" if IS_64 else "linux-i386"


def _java_component(v):
    return (v.get("javaVersion") or {}).get("component", "jre-legacy")


def start_java(cmd, cwd, *, flags=0, env=None):
    """Запуск JVM игры и установщиков в окружении системных библиотек."""
    env = dict(os.environ) if env is None else env
    if sys.platform.startswith("linux") and getattr(sys, "frozen", False):
        original_library_path = env.pop("LD_LIBRARY_PATH_ORIG", None)
        if original_library_path is None:
            env.pop("LD_LIBRARY_PATH", None)
        else:
            env["LD_LIBRARY_PATH"] = original_library_path
    try:
        return subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, creationflags=flags, env=env)
    except OSError as error:
        if OS_NAME == "osx" and IS_ARM and error.errno == 86:  # EBADARCH
            raise LauncherError("Для этой версии Java на Apple Silicon требуется Rosetta. "
                                "Установи Rosetta и повтори запуск.") from error
        raise


class Log4jXmlParser:
    """Игра пишет лог в XML для лаунчеров — превращаем его в обычные строки."""
    _event = re.compile(r'<log4j:Event logger="([^"]*)" timestamp="(\d+)" level="(\w+)" thread="([^"]*)"')

    def __init__(self):
        self.head = ""
        self.buf = None  # накапливаем многострочный CDATA

    def feed(self, line):
        if self.buf is not None:
            end = line.find("]]>")
            if end < 0:
                self.buf.append(line)
                return []
            self.buf.append(line[:end])
            text, self.buf = "\n".join(self.buf), None
            return [self.head + text]
        m = self._event.search(line)
        if m:
            ts = time.strftime("%H:%M:%S", time.localtime(int(m.group(2)) / 1000))
            self.head = f"[{ts}] [{m.group(4)}/{m.group(3)}]: "
            return []
        start = line.find("<![CDATA[")
        if start >= 0:
            rest = line[start + 9:]
            end = rest.find("]]>")
            if end >= 0:
                return [self.head + rest[:end]]
            self.buf = [rest]
            return []
        if line.strip().startswith(("<log4j:", "</log4j:")):
            return []
        return [line]


# ---------------------------------------------------------------- лаунчер

class Launcher:
    def __init__(self, root, log=print, progress=None):
        self.root = root
        self.versions_dir = os.path.join(root, "versions")
        self.libraries_dir = os.path.join(root, "libraries")
        self.assets_dir = os.path.join(root, "assets")
        self.runtime_dir = os.path.join(root, "runtime")
        self.log = log
        self.progress = progress or (lambda stage, done, total: None)
        os.makedirs(root, exist_ok=True)

    # ---------- загрузка пачки файлов
    def download_all(self, tasks, stage, workers=16):
        todo = [t for t in tasks if t.needed()]
        total = len(todo)
        if not total:
            return
        self.log(f"{stage}: нужно скачать {total} файл(ов)")
        self.progress(stage, 0, total)
        done = 0
        errors = []
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(t.run) for t in todo]
            for fut in as_completed(futures):
                try:
                    fut.result()
                except Exception as e:  # noqa: BLE001
                    errors.append(e)
                done += 1
                self.progress(stage, done, total)
        if errors:
            raise LauncherError(f"{stage}: не скачалось {len(errors)} файл(ов).\n{errors[0]}")

    # ---------- список версий
    def version_manifest(self, offline=False, fast=False):
        """offline=True — без сети: сохранённый список или вшитый в лаунчер."""
        cache = os.path.join(self.root, "version_manifest_v2.json")
        if not offline:
            try:
                data = (get_json_fast if fast else get_json)(VERSION_MANIFEST)
                os.makedirs(self.root, exist_ok=True)
                with open(cache, "w", encoding="utf-8") as f:
                    json.dump(data, f)
                return data
            except LauncherError:
                self.log("Список версий не скачался — использую сохранённый")
        if os.path.isfile(cache):
            try:
                with open(cache, encoding="utf-8") as f:
                    return json.load(f)
            except (OSError, ValueError):
                pass
        snap = read_snapshot("version_manifest_v2.json")
        if snap:
            return snap
        raise LauncherError("Не удалось получить список версий Minecraft")

    def installed_versions(self):
        if not os.path.isdir(self.versions_dir):
            return []
        return sorted(d for d in os.listdir(self.versions_dir)
                      if os.path.isfile(os.path.join(self.versions_dir, d, d + ".json")))

    def _version_json_path(self, vid):
        return os.path.join(self.versions_dir, vid, vid + ".json")

    def is_installed(self, vid):
        return os.path.isfile(self._version_json_path(vid))

    def read_version_json(self, vid):
        self.load_version(vid)  # скачает, если нужно
        with open(self._version_json_path(vid), encoding="utf-8") as f:
            return json.load(f)

    def save_version(self, vj):
        path = self._version_json_path(vj["id"])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(vj, f, indent=2)

    def load_version(self, vid, manifest=None):
        path = self._version_json_path(vid)
        if not os.path.isfile(path):
            manifest = manifest or self.version_manifest()
            entry = next((v for v in manifest["versions"] if v["id"] == vid), None)
            if not entry:
                raise LauncherError(f"Версия {vid} не найдена")
            self.log(f"Скачиваю описание версии {vid}")
            Task(entry["url"], path, entry.get("sha1")).run()
        with open(path, encoding="utf-8") as f:
            v = json.load(f)
        parent_id = v.get("inheritsFrom")
        if parent_id:
            return self._merge(self.load_version(parent_id, manifest), v)
        v.setdefault("jar", v["id"])
        v["_parent_jar"] = v["jar"]
        v["_base_id"] = v["id"]  # чистая версия Minecraft (для Fabric/Forge — версия родителя)
        return v

    @staticmethod
    def _merge(parent, child):
        v = dict(parent)
        for k, val in child.items():
            if k not in ("libraries", "arguments", "inheritsFrom", "jar"):
                v[k] = val
        libs, seen = [], set()
        for lib in child.get("libraries", []) + parent.get("libraries", []):
            if not rules_allow(lib.get("rules")):
                continue
            key = _lib_key(lib)
            if key in seen:
                continue
            seen.add(key)
            libs.append(lib)
        v["libraries"] = libs
        pa, ca = parent.get("arguments") or {}, child.get("arguments") or {}
        if pa or ca:
            v["arguments"] = {k: pa.get(k, []) + ca.get(k, []) for k in ("game", "jvm")}
        # как официальный лаунчер: у дочерней версии своя копия client.jar (Forge на это рассчитывает)
        v["jar"] = child.get("jar") or child["id"]
        v["_parent_jar"] = parent.get("_parent_jar", parent["jar"])
        v["_base_id"] = parent.get("_base_id", parent["id"])
        return v

    # ---------- Fabric
    def install_fabric(self, mc):
        loaders = get_json(f"{FABRIC_META}/versions/loader/{urllib.parse.quote(mc)}")
        if not loaders:
            raise LauncherError(f"Fabric не поддерживает версию {mc}")
        loader = next((l for l in loaders if l["loader"].get("stable")), loaders[0])["loader"]["version"]
        vid = f"fabric-loader-{loader}-{mc}"
        path = self._version_json_path(vid)
        if not os.path.isfile(path):
            self.log(f"Устанавливаю Fabric Loader {loader} для {mc}")
            profile = get_json(f"{FABRIC_META}/versions/loader/{urllib.parse.quote(mc)}/{loader}/profile/json")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(profile, f, indent=2)
        return vid

    def install_fabric_api(self, mc, mods_dir):
        os.makedirs(mods_dir, exist_ok=True)
        if any(n.lower().startswith("fabric-api") for n in os.listdir(mods_dir)):
            return
        q = urllib.parse.urlencode({"loaders": '["fabric"]', "game_versions": f'["{mc}"]'})
        try:
            versions = get_json(f"{MODRINTH_API}/project/fabric-api/version?{q}")
        except LauncherError as e:
            self.log(f"Fabric API не скачался (не критично): {e}")
            return
        if not versions:
            self.log(f"Fabric API для {mc} не найден — пропускаю")
            return
        files = versions[0]["files"]
        f = next((x for x in files if x.get("primary")), files[0])
        self.log(f"Скачиваю Fabric API: {f['filename']}")
        Task(f["url"], os.path.join(mods_dir, f["filename"]), f.get("hashes", {}).get("sha1")).run()

    def instance_dir(self, loader=None, mc=None):
        """Одна папка игры для всех сборок: общие миры, настройки и папка модов (как в TLauncher)."""
        os.makedirs(os.path.join(self.root, "mods"), exist_ok=True)
        return self.root

    def migrate_instances(self):
        """Раньше у каждой модовой сборки была своя папка (instances/<сборка>-<версия>).
        Переносим оттуда миры, скриншоты, паки и моды игрока в общую папку — ничего не удаляя."""
        old = os.path.join(self.root, "instances")
        if not os.path.isdir(old):
            return []
        moved = []
        skip_mod = ("fabric-api", "optifine", "preview_optifine")
        for inst in os.listdir(old):
            src_root = os.path.join(old, inst)
            if not os.path.isdir(src_root):
                continue
            for sub in ("saves", "screenshots", "resourcepacks", "shaderpacks", "mods"):
                src = os.path.join(src_root, sub)
                if not os.path.isdir(src):
                    continue
                dst = os.path.join(self.root, sub)
                os.makedirs(dst, exist_ok=True)
                for name in os.listdir(src):
                    if sub == "mods" and name.lower().startswith(skip_mod):
                        continue  # их лаунчер теперь ставит сам
                    target = os.path.join(dst, name)
                    if os.path.exists(target):
                        base, ext = os.path.splitext(name) if os.path.isfile(os.path.join(src, name)) else (name, "")
                        target = os.path.join(dst, f"{base} ({inst}){ext}")
                    if not os.path.exists(target):
                        shutil.move(os.path.join(src, name), target)
                        moved.append(f"{sub}/{name}")
            opt_src, opt_dst = os.path.join(src_root, "options.txt"), os.path.join(self.root, "options.txt")
            if os.path.isfile(opt_src) and not os.path.isfile(opt_dst):
                shutil.copy2(opt_src, opt_dst)
        return moved

    def data_version(self, vid):
        """Номер формата данных (world_version) из version.json внутри client.jar — есть с 1.14."""
        try:
            v = self.load_version(vid)
            jar = os.path.join(self.versions_dir, v["_parent_jar"], v["_parent_jar"] + ".jar")
            with zipfile.ZipFile(jar) as z:
                return json.loads(z.read("version.json")).get("world_version")
        except Exception:  # noqa: BLE001
            return None

    # ---------- библиотеки
    def _libraries(self, v):
        classpath, tasks, natives = [], [], []
        native_os = "macos" if OS_NAME == "osx" else OS_NAME
        target = java_platform(_java_component(v))
        accepted_natives = {f"natives-{native_os}{_native_suffix(target)}"}
        if target == "mac-os":
            accepted_natives.update(("natives-macos-patch", "natives-osx"))
        for lib in v.get("libraries", []):
            if not rules_allow(lib.get("rules")):
                continue
            name = lib.get("name", "")
            dl = lib.get("downloads") or {}
            if "natives" in lib:  # старый формат (до 1.19)
                cls = lib["natives"].get(OS_NAME)
                if cls:
                    cls = cls.replace("${arch}", "64" if IS_64 else "32")
                    info = (dl.get("classifiers") or {}).get(cls)
                    if info:
                        p = os.path.join(self.libraries_dir, info["path"])
                        tasks.append(Task(info["url"], p, info.get("sha1"), info.get("size")))
                        natives.append((p, (lib.get("extract") or {}).get("exclude", [])))
                if not dl.get("artifact"):
                    continue
            parts = name.split(":")
            if len(parts) > 3 and parts[3].startswith("natives-") and parts[3] not in accepted_natives:
                continue  # нативки под чужую архитектуру
            art = dl.get("artifact")
            if art:
                rel = art.get("path") or maven_path(name)
                url, sha1, size = art.get("url"), art.get("sha1"), art.get("size")
            else:
                rel = maven_path(name)
                url = (lib.get("url") or LIBRARIES_URL).rstrip("/") + "/" + rel
                sha1, size = lib.get("sha1"), lib.get("size")
            p = os.path.join(self.libraries_dir, rel.replace("/", os.sep))
            if url:
                tasks.append(Task(url, p, sha1, size))
            if p not in classpath:
                classpath.append(p)
        return classpath, tasks, natives

    # ---------- ассеты
    def _assets(self, v):
        ai = v.get("assetIndex")
        if not ai:
            return None
        idx_path = os.path.join(self.assets_dir, "indexes", ai["id"] + ".json")
        t = Task(ai["url"], idx_path, ai.get("sha1"), ai.get("size"))
        if t.needed():
            t.run()
        with open(idx_path, encoding="utf-8") as f:
            idx = json.load(f)
        # Один хеш бывает у нескольких имён. Два потока не должны писать в один .part.
        tasks, objects = {}, idx.get("objects", {})
        for obj in objects.values():
            h = obj["hash"]
            p = os.path.join(self.assets_dir, "objects", h[:2], h)
            tasks[h] = Task(RESOURCES_URL + h[:2] + "/" + h, p, h, obj.get("size"))
        self.download_all(tasks.values(), "Ассеты (звуки, текстуры)")
        # очень старые версии хотят ассеты в виде обычных файлов
        legacy_dir = None
        if idx.get("map_to_resources"):
            legacy_dir = os.path.join(self.root, "resources")
        elif idx.get("virtual"):
            legacy_dir = os.path.join(self.assets_dir, "virtual", ai["id"])
        if legacy_dir:
            for name, obj in objects.items():
                dst = os.path.join(legacy_dir, name)
                if not os.path.isfile(dst):
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    h = obj["hash"]
                    shutil.copy2(os.path.join(self.assets_dir, "objects", h[:2], h), dst)
        return legacy_dir

    # ---------- Java
    def ensure_java(self, v):
        component = _java_component(v)
        target = java_platform(component)
        if OS_NAME == "osx" and IS_ARM and target == "mac-os":
            self.log("Для этой версии Minecraft нужна Java для Intel и Rosetta.")
        home = os.path.join(self.runtime_dir, component) if IS_WINDOWS else os.path.join(self.runtime_dir, target, component)
        java_home = os.path.join(home, "jre.bundle", "Contents", "Home") if OS_NAME == "osx" else home
        exe = os.path.join(java_home, "bin", "javaw.exe" if IS_WINDOWS else "java")
        marker = os.path.join(home, ".installed")
        if os.path.isfile(marker) and os.path.isfile(exe):
            if not IS_WINDOWS and not os.access(exe, os.X_OK):
                os.chmod(exe, 0o755)
            return exe
        self.log(f"Скачиваю Java ({component})")
        all_rt = get_json(JAVA_MANIFEST)
        entries = (all_rt.get(target) or {}).get(component)
        if not entries:
            raise LauncherError(f"Mojang не даёт Java {component} для {target}. "
                                f"Укажи путь к Java вручную в настройках.")
        manifest = get_json(entries[0]["manifest"]["url"])
        tasks, executables, links = [], [], []
        for rel, f in manifest["files"].items():
            p = os.path.join(home, rel.replace("/", os.sep))
            if f["type"] == "directory":
                os.makedirs(p, exist_ok=True)
            elif f["type"] == "file":
                raw = f["downloads"]["raw"]
                tasks.append(Task(raw["url"], p, raw["sha1"], raw["size"]))
                if f.get("executable"):
                    executables.append(p)
            elif f["type"] == "link" and not IS_WINDOWS:
                links.append((p, f["target"]))
        self.download_all(tasks, "Java")
        if not IS_WINDOWS:
            for p in executables:
                os.chmod(p, 0o755)
            for p, link in links:
                dest = os.path.abspath(os.path.join(os.path.dirname(p), link))
                if os.path.isabs(link) or os.path.commonpath([os.path.abspath(home), dest]) != os.path.abspath(home):
                    raise LauncherError(f"Недопустимая ссылка в манифесте Java: {p}")
                if os.path.islink(p) and os.readlink(p) == link:
                    continue
                if os.path.islink(p):
                    os.unlink(p)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                os.symlink(link, p)
        if not os.path.isfile(exe):
            raise LauncherError(f"После установки Java не найден файл запуска: {exe}")
        with open(marker, "w") as f:
            f.write(entries[0]["version"]["name"])
        return exe

    # ---------- установка версии целиком
    def install(self, vid):
        v = self.load_version(vid)
        jar, base = v["jar"], v["_parent_jar"]
        client_jar = os.path.join(self.versions_dir, jar, jar + ".jar")
        base_jar = os.path.join(self.versions_dir, base, base + ".jar")
        client = (v.get("downloads") or {}).get("client")
        tasks = []
        if client:
            tasks.append(Task(client["url"], base_jar, client.get("sha1"), client.get("size")))
        classpath, lib_tasks, natives = self._libraries(v)
        tasks += lib_tasks
        log_cfg = ((v.get("logging") or {}).get("client") or {}).get("file")
        if log_cfg:
            tasks.append(Task(log_cfg["url"], os.path.join(self.assets_dir, "log_configs", log_cfg["id"]),
                              log_cfg.get("sha1"), log_cfg.get("size")))
        self.download_all(tasks, "Игра и библиотеки")
        if client_jar != base_jar and os.path.isfile(base_jar) and (
                not os.path.isfile(client_jar) or os.path.getsize(client_jar) != os.path.getsize(base_jar)):
            os.makedirs(os.path.dirname(client_jar), exist_ok=True)
            shutil.copy2(base_jar, client_jar)
        if not os.path.isfile(client_jar):
            raise LauncherError(f"Нет файла игры {client_jar}")

        native_root = os.path.join(self.root, "natives")
        if not IS_WINDOWS:
            native_root = os.path.join(native_root, java_platform(_java_component(v)))
        natives_dir = os.path.join(native_root, v["id"])
        os.makedirs(natives_dir, exist_ok=True)
        for jar_path, exclude in natives:
            with zipfile.ZipFile(jar_path) as z:
                for name in z.namelist():
                    if name.endswith("/") or any(name.startswith(e) for e in exclude + ["META-INF/"]):
                        continue
                    dst = os.path.join(natives_dir, os.path.basename(name))
                    if not os.path.isfile(dst):
                        with z.open(name) as src, open(dst, "wb") as out:
                            shutil.copyfileobj(src, out)

        legacy_assets = self._assets(v)
        v["_classpath"] = classpath + [client_jar]
        v["_natives_dir"] = natives_dir
        v["_legacy_assets"] = legacy_assets
        return v

    # ---------- команда запуска
    def build_command(self, v, java, username, ram_mb, game_dir, extra_jvm="", server=None, jvm_extra=None,
                      auth=None, log_id=None, jvm_preset="standard", farm=False):
        auth = auth or {}
        ai = v.get("assetIndex") or {}
        tmp_dir = os.path.join(self.root, "tmp")
        os.makedirs(tmp_dir, exist_ok=True)
        variables = {
            "auth_player_name": username,
            "version_name": v["id"],
            "game_directory": game_dir,
            "assets_root": self.assets_dir,
            "game_assets": v.get("_legacy_assets") or self.assets_dir,
            "assets_index_name": ai.get("id", v.get("assets", "legacy")),
            "auth_uuid": auth.get("uuid") or offline_uuid(username),
            "auth_access_token": auth.get("access_token", "0"),
            "auth_session": "0",
            "auth_xuid": auth.get("xuid", "0"),
            "clientid": auth.get("client_id", "0"),
            "user_type": auth.get("user_type", "legacy"),
            "user_properties": "{}",
            "version_type": v.get("type", "release"),
            "natives_directory": v["_natives_dir"],
            "launcher_name": LAUNCHER_NAME,
            "launcher_version": LAUNCHER_VERSION,
            "classpath": os.pathsep.join(v["_classpath"]),
            "classpath_separator": os.pathsep,
            "library_directory": self.libraries_dir,
        }

        def sub(s):
            return re.sub(r"\$\{(\w+)\}", lambda m: variables.get(m.group(1), m.group(0)), s)

        def resolve(args):
            out = []
            for a in args:
                if isinstance(a, str):
                    out.append(a)
                elif rules_allow(a.get("rules")):
                    val = a.get("value")
                    out += val if isinstance(val, list) else [val]
            return out

        tuning = [] if farm else [
            f"-Xmx{ram_mb}M", f"-Xms{min(ram_mb, 1024)}M",
            "-XX:+UnlockExperimentalVMOptions", "-XX:+UseG1GC", "-XX:G1NewSizePercent=20",
            "-XX:G1ReservePercent=20", "-XX:MaxGCPauseMillis=100" if jvm_preset == "experimental" else "-XX:MaxGCPauseMillis=50",
            "-XX:G1HeapRegionSize=32M",
            "-XX:+ParallelRefProcEnabled", "-XX:+DisableExplicitGC",
        ]
        jvm = tuning + [
            "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8",
            f"-Djava.io.tmpdir={tmp_dir}",
            # сетевые «трубы» Java на Windows берут путь из TEMP, а там русские буквы → «Unable to establish loopback connection»
            f"-Djdk.net.unixdomain.tmpdir={tmp_dir}",
            # на некоторых Windows сломаны счётчики производительности — без таймаута игра может «зависнуть» на старте
            "-Doshi.util.wmi.timeout=2000",
            f"-Dorg.lwjgl.system.SharedLibraryExtractPath={v['_natives_dir']}",
        ]
        args = v.get("arguments")
        if args:
            jvm += resolve(args.get("jvm", []))
        else:
            jvm += ["-Djava.library.path=${natives_directory}", "-cp", "${classpath}"]
        if v.get("mainClass", "").startswith("net.minecraftforge.bootstrap") and not any("-DlibraryDirectory" in a for a in jvm):
            # в некоторых сборках Forge (например 49.0.2 для 1.20.3) этого аргумента нет в JSON — без него Forge не запускается
            jvm.append("-DlibraryDirectory=${library_directory}")
        log_client = (v.get("logging") or {}).get("client")
        if log_client and log_client.get("file"):
            cfg = os.path.join(self.assets_dir, "log_configs", log_client["file"]["id"])
            if log_id:
                tree = ET.parse(cfg)
                changed = False
                for element in tree.iter():
                    file_name = element.get("fileName", "").replace("\\", "/")
                    if file_name == "logs/latest.log":
                        element.set("fileName", f"logs/mogg-{log_id}.log")
                        pattern = element.get("filePattern")
                        if pattern:
                            folder, name = os.path.split(pattern.replace("\\", "/"))
                            element.set("filePattern", f"{folder}/mogg-{log_id}-{name}" if folder else
                                        f"mogg-{log_id}-{name}")
                        changed = True
                if changed:
                    log_dir = os.path.join(game_dir, "logs")
                    os.makedirs(log_dir, exist_ok=True)
                    cfg = os.path.join(log_dir, f"mogg-{log_id}.xml")
                    tree.write(cfg, encoding="utf-8", xml_declaration=True)
            jvm.append(log_client["argument"].replace("${path}", cfg))
        if not farm and extra_jvm.strip():
            jvm += shlex.split(extra_jvm, posix=not IS_WINDOWS)

        game = resolve(args.get("game", [])) if args else v.get("minecraftArguments", "").split()
        if server:  # сразу заходим на сервер
            host, _, port = server.rpartition(":") if re.search(r":\d+$", server) else (server, "", "25565")
            base = re.match(r"(\d+)\.(\d+)", v.get("_base_id", v["id"]))
            mc_ver = tuple(int(x) for x in base.groups()) if base else (1, 20)
            if mc_ver >= (1, 20) or mc_ver[0] > 1:
                game += ["--quickPlayMultiplayer", f"{host}:{port}"]
            else:
                game += ["--server", host, "--port", port]
        jvm = [sub(a) for a in jvm] + list(jvm_extra or [])
        if farm:
            jvm += [f"-Xmx{FARM_HEAP_MB}M", "-Xms128M", "-XX:+UseSerialGC"]
            if (v.get("javaVersion") or {}).get("majorVersion", 8) > 8:
                jvm.append("-XX:ActiveProcessorCount=2")
        return [java] + jvm + [v["mainClass"]] + [sub(a) for a in game]

    # ---------- запуск
    def launch(self, vid, username, ram_mb, java_path="", extra_jvm="", game_dir=None,
               on_output=None, on_exit=None, high_priority=False, server=None, jvm_extra=None, auth=None,
               log_id=None, jvm_preset="standard", farm=False):
        v = self.install(vid)
        java = java_path.strip() or self.ensure_java(v)
        game_dir = game_dir or self.root
        os.makedirs(game_dir, exist_ok=True)
        cmd = self.build_command(v, java, username, ram_mb, game_dir, extra_jvm, server=server, jvm_extra=jvm_extra,
                                 auth=auth, log_id=log_id, jvm_preset=jvm_preset, farm=farm)
        try:
            os.unlink(os.path.join(self.root, "last_launch_command.txt"))
        except OSError:
            pass
        self.log(f"Запускаю {vid} как {username} ({FARM_HEAP_MB if farm else ram_mb} МБ heap Java)")
        flags = subprocess.CREATE_NO_WINDOW if IS_WINDOWS else 0
        if IS_WINDOWS and farm:
            flags |= subprocess.BELOW_NORMAL_PRIORITY_CLASS
        elif IS_WINDOWS and high_priority:
            flags |= 0x00008000  # ABOVE_NORMAL_PRIORITY_CLASS: Windows отдаёт игре процессор в первую очередь
        env = dict(os.environ)
        if farm:
            for name in ("_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS"):
                env.pop(name, None)
        tmp = os.path.join(self.root, "tmp")
        if not env.get("TEMP", "").isascii():  # моды и библиотеки тоже читают TEMP — даём им путь без русских букв
            env["TEMP"] = env["TMP"] = tmp
        proc = start_java(cmd, game_dir, flags=flags, env=env)
        proc.mogg_java = os.path.abspath(shutil.which(java) or java)
        token = (auth or {}).get("access_token")
        if token and token != "0":
            proc.args = [arg.replace(token, "[скрыто]") for arg in cmd]

        def pump():
            parser = Log4jXmlParser()
            for raw in proc.stdout:
                for line in parser.feed(raw.decode("utf-8", errors="replace").rstrip("\r\n")):
                    if on_output:
                        on_output(line.replace(token, "[скрыто]") if token and token != "0" else line)
            code = proc.wait()
            if on_exit:
                on_exit(code)

        threading.Thread(target=pump, daemon=True).start()
        return proc
