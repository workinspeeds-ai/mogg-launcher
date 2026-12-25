"""Оптимизация для слабых ПК: оценка железа и бережная настройка options.txt.
Меняем только то, что сильно нагружает ПК и почти не влияет на вид игры. Прежние значения запоминаем,
чтобы при выключении оптимизации всё вернулось как было."""
import ctypes
import json
import os
import re
import subprocess
import sys

from .mods import cmp, parse_ver

_INFO = None


def memory_mb():
    """Return total and available RAM in MiB, using None for unavailable data."""
    mib = 1024 * 1024
    if sys.platform.startswith("linux"):
        try:
            with open("/proc/meminfo", encoding="ascii") as stream:
                values = dict(re.findall(r"^(MemTotal|MemAvailable):\s+(\d+)\s+kB$", stream.read(), re.M))
            return tuple(int(values[key]) // 1024 if key in values else None
                         for key in ("MemTotal", "MemAvailable"))
        except OSError:
            return None, None
    if sys.platform == "darwin":
        try:
            total = int(subprocess.check_output(["/usr/sbin/sysctl", "-n", "hw.memsize"], timeout=2)) // mib
        except (OSError, ValueError, subprocess.SubprocessError):
            total = None
        try:
            stats = subprocess.check_output(["/usr/bin/vm_stat"], text=True, timeout=2)
            page_size = re.search(r"page size of (\d+) bytes", stats)
            pages = re.findall(r"^Pages (?:free|inactive|speculative):\s+(\d+)\.$", stats, re.M)
            if page_size and len(pages) == 3:
                return total, sum(map(int, pages)) * int(page_size.group(1)) // mib
        except (OSError, subprocess.SubprocessError):
            pass
        return total, None
    if sys.platform != "win32":
        return None, None
    try:
        class MemStatus(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
        st = MemStatus()
        st.dwLength = ctypes.sizeof(MemStatus)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            return st.ullTotalPhys // mib, st.ullAvailPhys // mib
    except OSError:
        pass
    return None, None


def total_ram_mb():
    total, _ = memory_mb()
    return total or 8192


def launch_memory_warning(heap):
    _, available = memory_mb()
    # Java also needs memory outside its configured heap (threads, natives, GPU staging).
    if available is not None and available < heap + 512:
        suggested = max(0, (available - 512) // 256 * 256)
        return {"available": available, "heap": heap, "suggested": suggested if suggested >= 1024 else None}
    return None


INTEGRATED = re.compile(r"intel|uhd|iris|vega|radeon\(tm\) graphics|radeon graphics|microsoft basic|basic render", re.I)
DISCRETE = re.compile(r"geforce|rtx|gtx|quadro|radeon rx|radeon pro|arc a\d", re.I)


def system_info():
    global _INFO
    if _INFO:
        return _INFO
    ram, cores = total_ram_mb(), os.cpu_count() or 4
    cpu, gpus = "", []
    if sys.platform == "win32":
        ps = ("$c=Get-CimInstance Win32_Processor|Select-Object -First 1 Name,NumberOfCores;"
              "$g=@(Get-CimInstance Win32_VideoController|ForEach-Object{$_.Name});"
              "@{cpu=$c.Name;cores=$c.NumberOfCores;gpus=$g}|ConvertTo-Json -Compress")
        try:
            r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True,
                               timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
            d = json.loads(r.stdout or "{}")
            cpu = (d.get("cpu") or "").strip()
            cores = int(d.get("cores") or cores)
            g = d.get("gpus") or []
            gpus = [g] if isinstance(g, str) else [x for x in g if x]
        except Exception:  # noqa: BLE001
            pass
    discrete = any(DISCRETE.search(g) for g in gpus)
    integrated_only = bool(gpus) and not discrete and any(INTEGRATED.search(g) for g in gpus)
    points = 0
    reasons = []
    if ram <= 4096:
        points += 2; reasons.append("мало оперативной памяти")
    elif ram <= 8192:
        points += 1; reasons.append("8 ГБ памяти или меньше")
    if cores <= 2:
        points += 2; reasons.append("слабый процессор")
    elif cores <= 4:
        points += 1; reasons.append("4 ядра или меньше")
    if integrated_only:
        points += 2; reasons.append("встроенная видеокарта")
    level = "very_weak" if points >= 4 else "weak" if points >= 2 else "ok"
    gpu = next((g for g in gpus if DISCRETE.search(g)), gpus[0] if gpus else "")
    _INFO = {"ram": ram, "cores": cores, "cpu": cpu, "gpu": gpu, "integrated": integrated_only,
             "level": level, "reasons": reasons}
    return _INFO


def recommended_ram(ram_total):
    """Сколько памяти отдать игре, чтобы Windows не начала тормозить."""
    if ram_total <= 4096:
        return 1536
    if ram_total <= 6144:
        return 2560
    if ram_total <= 8192:
        return 3072
    return 4096


# ---------------------------------------------------------------- options.txt

def _plan(mc, level):
    """(ключ, значение, режим): max — уменьшаем, если сейчас больше; min — увеличиваем; set — ставим."""
    very = level == "very_weak"
    v = parse_ver(mc) or (1, 20)
    old = cmp(v, (1, 13)) < 0
    p = [
        ("renderDistance", 6 if very else 8, "max"),          # дальность прорисовки — главный пожиратель FPS
        ("particles", 1, "min"),                              # частицы: «уменьшенные»
        ("entityShadows", "false", "set"),                    # круглые тени под мобами
        ("mipmapLevels", 2, "max"),                           # мипмапы 4 -> 2: лишние копии текстур
        ("enableVsync", "false", "set"),                      # V-Sync даёт рывки на слабых видеокартах
        ("renderClouds", "fast", "set"),                      # плоские облака вместо объёмных
    ]
    if old:
        p += [("useVbo", "true", "set")]
        if very:
            p += [("fancyGraphics", "false", "set")]
    else:
        p += [("simulationDistance", 5 if very else 6, "max"),
              ("biomeBlendRadius", 1, "max"),                 # сглаживание цвета травы между биомами
              ("entityDistanceScaling", 0.75, "max")]         # мобов вдалеке видно чуть ближе
        if very:
            p += [("graphicsMode", 0, "max")]                 # «быстрая» графика (непрозрачная листва)
    return p


def _farm_plan(mc):
    settings = [
        ("maxFps", 15, "max"),
        ("enableVsync", "false", "set"),
        ("renderDistance", 3, "max"),
        ("particles", 2, "set"),
        ("entityShadows", "false", "set"),
        ("mipmapLevels", 0, "set"),
        ("renderClouds", "false", "set"),
    ]
    v = parse_ver(mc) or (1, 20)
    if cmp(v, (1, 16)) < 0:
        settings.append(("fancyGraphics", "false", "set"))
    else:
        settings.extend([("graphicsMode", 0, "max"), ("biomeBlendRadius", 0, "set"),
                         ("entityDistanceScaling", 0.5, "max")])
    if cmp(v, (1, 18)) >= 0:
        settings.append(("simulationDistance", 5, "max"))
    return settings


OF_PLAN = [("ofFastRender", "true"), ("ofFastMath", "true"), ("ofSmartAnimations", "true"),
           ("ofRenderRegions", "true"), ("ofSmoothFps", "false"), ("ofChunkUpdates", "1"),
           ("ofLazyChunkLoading", "true")]


LABELS = {
    "renderDistance": "Дальность прорисовки — не больше {v} чанков",
    "simulationDistance": "Дальность симуляции — не больше {v} чанков",
    "particles": "Частицы — «уменьшенные» вместо «всех»",
    "entityShadows": "Без круглых теней под мобами",
    "mipmapLevels": "Мипмапы 2 вместо 4 — меньше лишних копий текстур",
    "enableVsync": "V-Sync выключен — нет рывков и задержки",
    "renderClouds": "Облака — плоские вместо объёмных",
    "biomeBlendRadius": "Смешивание цвета травы — 3×3 вместо 5×5",
    "entityDistanceScaling": "Мобы вдалеке отрисовываются на 75% дальности",
    "graphicsMode": "Графика «Быстрая» (только для очень слабых ПК)",
    "fancyGraphics": "Графика «Быстрая» (только для очень слабых ПК)",
    "useVbo": "Ускоренная отрисовка чанков (VBO)",
}


def describe(mc, level, loader):
    lines = [LABELS[k].format(v=v) for k, v, _ in _plan(mc, level) if k in LABELS]
    lines = list(dict.fromkeys(lines))
    if loader in ("optifine", "forge-optifine"):
        lines += ["OptiFine: умные анимации — анимируются только видимые текстуры",
                  "OptiFine: быстрый рендер и быстрая математика"]
    return lines


def _read(path):
    data, order = {}, []
    if os.path.isfile(path):
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.rstrip("\r\n")
                if ":" in line:
                    k, v = line.split(":", 1)
                    data[k] = v
                    order.append(k)
    return data, order


def _write(path, data, order):
    with open(path, "w", encoding="utf-8") as f:
        for k in order:
            f.write(f"{k}:{data[k]}\n")


def _fmt(cur, val, mc):
    """В 1.19+ строковые значения хранятся в кавычках."""
    if isinstance(val, str) and val not in ("true", "false"):
        quoted = cur.startswith('"') if cur is not None else cmp(parse_ver(mc) or (1, 20), (1, 19)) >= 0
        return f'"{val}"' if quoted else val
    if isinstance(val, float):
        return repr(val)
    return str(val)


def _num(s):
    try:
        return float(str(s).strip('"'))
    except ValueError:
        return None


def _backup_path(game_dir, farm=False):
    if farm:
        return os.path.join(game_dir, "mogg_farm_options_backup.json")
    path = os.path.join(game_dir, "mogg_options_backup.json")
    old = os.path.join(game_dir, "eurolauncher_options_backup.json")  # имя из старой версии лаунчера
    if os.path.isfile(old) and not os.path.isfile(path):
        os.replace(old, path)
    return path


def apply(game_dir, mc, loader, level, data_version=None, *, plan=None, farm=False):
    """Применяет настройки. Возвращает список изменений для лога.
    data_version — номер формата из client.jar: нужен, если options.txt ещё нет (первый запуск)."""
    backup_path = _backup_path(game_dir, farm)
    try:
        with open(backup_path, encoding="utf-8") as f:
            backup = json.load(f)
    except (OSError, ValueError):
        backup = {}
    changes = []

    path = os.path.join(game_dir, "options.txt")
    data, order = _read(path)
    if not order and data_version:
        data["version"] = str(data_version)  # иначе игра решит, что файл от древней версии
        order.append("version")
    plan = plan if plan is not None else _farm_plan(mc) if farm else _plan(mc, level)
    for key, val, mode in plan:
        cur = data.get(key)
        new = _fmt(cur, val, mc)
        if key == "renderClouds" and val == "false" and (cur or "").startswith('"'):
            new = '"false"'
        if cur is not None and mode in ("max", "min"):
            a, b = _num(cur), _num(new)
            if a is None or b is None or (mode == "max" and a <= b) or (mode == "min" and a >= b):
                continue
        if cur == new:
            continue
        if key not in backup or backup[key]["new"] != cur:
            backup[key] = {"old": cur, "new": new}
        else:
            backup[key]["new"] = new
        data[key] = new
        if key not in order:
            order.append(key)
        changes.append(f"{key}: {cur if cur is not None else '—'} → {new}")
    if changes:
        if not os.path.isfile(path) and not data.get("version") and cmp(parse_ver(mc) or (1, 20), (1, 13)) >= 0:
            changes = []  # не знаем формат нового файла — не рискуем, применим после первого запуска
        else:
            _write(path, data, order)

    if not farm and loader in ("optifine", "forge-optifine"):
        ofp = os.path.join(game_dir, "optionsof.txt")
        of, oforder = _read(ofp)
        ofb = backup.setdefault("__optifine__", {})
        touched = False
        for key, val in OF_PLAN:
            if of.get(key) != val:
                ofb.setdefault(key, {"old": of.get(key), "new": val})
                of[key] = val
                if key not in oforder:
                    oforder.append(key)
                touched = True
                changes.append(f"OptiFine {key} → {val}")
        if touched:
            _write(ofp, of, oforder)

    with open(backup_path, "w", encoding="utf-8") as f:
        json.dump(backup, f, ensure_ascii=False, indent=1)
    return changes


def restore(game_dir, *, farm=False):
    """Возвращает настройки, которые меняла оптимизация (если игрок их потом не трогал сам)."""
    backup_path = _backup_path(game_dir, farm)
    try:
        with open(backup_path, encoding="utf-8") as f:
            backup = json.load(f)
    except (OSError, ValueError):
        return 0
    n = 0
    for fname, section in (("options.txt", {k: v for k, v in backup.items() if not k.startswith("__")}),
                           ("optionsof.txt", backup.get("__optifine__", {}))):
        path = os.path.join(game_dir, fname)
        data, order = _read(path)
        dirty = False
        for key, rec in section.items():
            if data.get(key) == rec["new"]:
                if rec["old"] is None:
                    data.pop(key, None)
                    order = [k for k in order if k != key]
                else:
                    data[key] = rec["old"]
                dirty = True
                n += 1
        if dirty:
            _write(path, data, order)
    os.remove(backup_path)
    return n
