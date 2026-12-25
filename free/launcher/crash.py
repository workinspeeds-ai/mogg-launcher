"""Помощник при вылетах: читает лог и отчёт о вылете, объясняет причину по-русски и предлагает исправление."""
import glob
import os
import re
import time
import urllib.parse
import zipfile

from . import mods

CRASH_MARKERS = ("---- Minecraft Crash Report ----", "#@!@# Game crashed!", "Game crashed!", "A fatal error has been detected",
                 "Exception in thread \"main\"", "Exception in thread \"Render thread\"", "[FATAL]", "/FATAL]",
                 "Incompatible mods found!", "Mod resolution failed", "Missing or unsupported mandatory dependencies")


def _modrinth(q):
    return "https://modrinth.com/mods?q=" + urllib.parse.quote(q)


def _driver_url(gpu):
    g = (gpu or "").lower()
    if "nvidia" in g or "geforce" in g or "rtx" in g or "gtx" in g:
        return "https://www.nvidia.com/ru-ru/drivers/"
    if "amd" in g or "radeon" in g:
        return "https://www.amd.com/ru/support/download/drivers.html"
    if "intel" in g:
        return "https://www.intel.ru/content/www/ru/ru/support/detect.html"
    return "https://www.google.com/search?q=" + urllib.parse.quote(f"драйвер {gpu or 'видеокарты'} скачать")


def _find_mod_file(mods_dir, mod_id=None, mixin_cfg=None):
    """Ищет jar мода по id или по имени mixin-конфига внутри."""
    if not os.path.isdir(mods_dir):
        return None
    for name in os.listdir(mods_dir):
        if not name.lower().endswith(".jar"):
            continue
        path = os.path.join(mods_dir, name)
        if mod_id:
            info = mods.read_mod(path)
            if info.get("id") == mod_id:
                return info
        if mixin_cfg:
            try:
                with zipfile.ZipFile(path) as z:
                    if any(n.endswith(mixin_cfg) for n in z.namelist()):
                        return mods.read_mod(path)
            except (OSError, zipfile.BadZipFile):
                pass
    return None


SKIP_PKG = ("net.minecraft.", "com.mojang.", "java.", "javax.", "jdk.", "sun.", "net.fabricmc.", "org.spongepowered.",
            "cpw.mods.", "net.minecraftforge.", "net.neoforged.", "org.lwjgl.", "com.google.", "it.unimi.", "io.netty.",
            "org.apache.", "org.slf4j.", "com.llamalad7.", "org.objectweb.", "MC-BOOTSTRAP", "knot//net.minecraft")


def _mod_from_stack(text, mods_dir):
    """Первая строка стека, которая не из игры/Java/загрузчика → ищем jar, где лежит этот класс."""
    if not os.path.isdir(mods_dir):
        return None
    frames = re.findall(r"^\s*at (?:[\w.\-@/]+//)?([a-zA-Z_][\w$]*(?:\.[\w$]+)+)\.[\w$<>]+\(", text[:60000], re.M)
    jars = [os.path.join(mods_dir, n) for n in os.listdir(mods_dir) if n.lower().endswith(".jar")]
    for cls in frames:
        if cls.startswith(SKIP_PKG) or "." not in cls:
            continue
        entry = cls.split("$")[0].replace(".", "/") + ".class"
        for j in jars:
            try:
                with zipfile.ZipFile(j) as z:
                    z.getinfo(entry)
                return mods.read_mod(j), cls
            except (KeyError, OSError, zipfile.BadZipFile):
                continue
        return None  # первый «чужой» класс не нашёлся в модах — не гадаем
    return None


def _crash_report(game_dir, since, pid=None, shared_directory=False, log=""):
    reports = glob.glob(os.path.join(game_dir, "crash-reports", "*.txt"))
    if shared_directory:
        announced = set(re.findall(r"crash-[\w.-]+\.txt", log))
        reports = [path for path in reports if os.path.basename(path) in announced]
    hs_err = f"hs_err_pid{pid}.log" if pid else "hs_err_pid*.log"
    files = [f for f in reports + glob.glob(os.path.join(game_dir, hs_err)) if os.path.getmtime(f) >= since - 2]
    if not files:
        return None, ""
    path = max(files, key=os.path.getmtime)
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return path, f.read(200_000)
    except OSError:
        return path, ""


def _disable_action(info, managed_prefix=mods.MANAGED_PREFIX):
    if not info:
        return None
    if info["file"].startswith(managed_prefix):  # служебный мод лаунчера (оптимизация)
        return {"id": "optimize_off", "label": "Выключить оптимизацию", "primary": True}
    return {"id": "disable_mod", "label": f"Отключить «{info['name']}»", "primary": True, "file": info["file"]}


def analyze(code, lines, game_dir, since, settings, ram_total, gpu="", pid=None, shared_directory=False):
    """Возвращает описание вылета для окна в лаунчере или None, если игра просто закрылась."""
    log = "\n".join(lines)
    report_path, report = _crash_report(game_dir, since, pid, shared_directory, log)
    text = log + "\n" + report
    crashed = code not in (0,) or report_path or any(m in log[-20000:] for m in CRASH_MARKERS)
    if not crashed:
        return None
    mods_dir = os.path.join(game_dir, "mods")
    ram = int(settings.get("ram_mb") or 4096)
    actions, details = [], []

    def key_lines(patterns, limit=8):
        out = []
        for raw in lines[-400:] + report.splitlines()[:200]:
            ln = raw.split("\n")[0].strip()
            if any(p in ln for p in patterns) and ln not in out:
                out.append(ln[:300])
        return out[:limit]

    def result(title, explain, kind="error"):
        if report_path:
            actions.append({"id": "open_file", "label": "Открыть отчёт о вылете", "path": report_path})
        return {"title": title, "text": explain, "kind": kind, "actions": actions, "details": details,
                "code": code, "report": report_path}

    if re.search(r"FileAlreadyExistsException:\s*[^\r\n]*[/\\]saves\b", text, re.I):
        details.extend(key_lines(["FileAlreadyExistsException"]))
        return result("Minecraft не смог открыть папку миров",
                      "Закрой другие окна Minecraft и повтори запуск этой сборки. Если ошибка останется, "
                      "отправь подробности в поддержку. Не удаляй папку saves: в ней могут быть миры.")

    if re.search(r"FileAlreadyExistsException:\s*[^\r\n]*[/\\]latest\.log\b|"
                 r"latest\.log[^\r\n]*used by another process|used by another process[^\r\n]*latest\.log",
                 text, re.I):
        details.extend(key_lines(["latest.log", "FileAlreadyExistsException", "used by another process"]))
        return result("Журнал игры занят другой программой",
                      "Minecraft не смог открыть свой журнал. Закрой другую игру с этой сборкой и попробуй снова. "
                      "Если игра не открыта, проверь программы, которые удерживают файл logs/latest.log.")

    # 1. не хватило памяти
    if "java.lang.OutOfMemoryError" in text:
        new = min(ram + 2048, max(2048, ram_total - 2048))
        details.extend(key_lines(["OutOfMemoryError"]))
        if new > ram:
            actions.append({"id": "set_ram", "label": f"Дать игре {new / 1024:.1f} ГБ", "primary": True, "value": new})
            return result("Игре не хватило памяти",
                          f"Сейчас игре выделено {ram / 1024:.1f} ГБ, а ей нужно больше — особенно с модами и шейдерами.")
        actions.append({"id": "optimize_on", "label": "Включить оптимизацию", "primary": True})
        return result("Игре не хватило памяти",
                      "Больше памяти дать нельзя — на компьютере её мало. Включи оптимизацию и убери тяжёлые моды и шейдеры.")

    # 2. Java не смогла выделить память
    if re.search(r"Could not reserve enough space|Invalid maximum heap size|Initial heap size set to a larger value", text):
        safe = max(1536, min(ram - 1024, ram_total - 3072))
        actions.append({"id": "set_ram", "label": f"Уменьшить до {safe / 1024:.1f} ГБ", "primary": True, "value": safe})
        details.extend(key_lines(["heap", "reserve"]))
        return result("Java не смогла выделить память",
                      f"Игре выделено {ram / 1024:.1f} ГБ, но столько свободной памяти сейчас нет. Закрой лишние программы или уменьши объём.")

    # 3. не та Java
    m = re.search(r"has been compiled by a more recent version of the Java Runtime \(class file version ([\d.]+)\)", text)
    if m or "UnsupportedClassVersionError" in text:
        details.extend(key_lines(["UnsupportedClassVersionError", "more recent version"]))
        if settings.get("java_path"):
            actions.append({"id": "reset_java", "label": "Вернуть автоматическую Java", "primary": True})
            return result("Выбрана слишком старая Java",
                          "В настройках указан свой путь к Java, и она не подходит этой версии игры. Лаунчер сам скачает нужную.")
        return result("Мод требует более новую Java",
                      "Какой-то мод собран под новую версию Java и не подходит к этой версии игры. Проверь, что моды для твоей версии Minecraft.")

    # 4. одинаковые моды
    dup = re.findall(r"Mod ID:? '?([\w-]+)'? (?:from|in) mod files?:? ([^\n]+)", text)
    if dup or re.search(r"Duplicate mods? found|DuplicateModsFoundException|found multiple times", text, re.I):
        details.extend(key_lines(["Duplicate", "Mod ID", "mod files", "multiple"]))
        for mid, files in dup[:3]:
            parts = [f.strip(" ,") for f in re.split(r",\s*", files) if f.strip().endswith(".jar")]
            if len(parts) > 1:
                actions.append({"id": "disable_mod", "label": f"Отключить {os.path.basename(parts[-1])}", "primary": not actions,
                                "file": os.path.basename(parts[-1])})
        return result("В папке модов есть одинаковые моды",
                      "Один и тот же мод лежит в двух экземплярах (часто разные версии). Оставь только один.")

    # 5. Fabric: не хватает зависимостей / несовместимые моды
    if re.search(r"Incompatible mods? found|Mod resolution (?:failed|encountered)|requires (?:any )?version", text):
        bullets = [ln.strip(" \t-") for ln in lines if re.match(r"^\s*-\s+(Mod|Install|Replace|Remove)", ln)]
        details.extend(bullets[:8] or key_lines(["requires", "Install", "Replace"]))
        for ln in bullets:
            mm = re.search(r"Install (?:mod )?'?([\w\- ]+?)'?,? (?:any|version)", ln) or \
                 re.search(r"requires (?:any version|version [^ ]+) of '?([^'(]+)'? \(([\w-]+)\), which is missing", ln)
            if mm:
                name = mm.group(1).strip()
                actions.append({"id": "open_url", "label": f"Найти «{name}» на Modrinth", "primary": not actions, "url": _modrinth(name)})
                if len(actions) >= 3:
                    break
        return result("Модам чего-то не хватает",
                      "Некоторым модам нужны другие моды или другие их версии. Ниже — что именно просит игра.")

    # 6. Forge: не хватает обязательных модов
    if "Missing or unsupported mandatory dependencies" in text:
        miss = re.findall(r"Mod ID: '([\w-]+)', Requested by: '([\w-]+)', Expected range: '([^']*)', Actual version: '([^']*)'", text)
        for mid, by, rng, actual in miss[:6]:
            details.append(f"Мод «{by}» требует «{mid}» {rng} (сейчас: {actual})")
        for mid, *_ in miss[:3]:
            actions.append({"id": "open_url", "label": f"Найти «{mid}» на Modrinth", "primary": not actions, "url": _modrinth(mid)})
        return result("Модам не хватает других модов",
                      "Forge нашёл моды, которым нужны другие моды (или их другие версии). Скачай недостающие — список ниже.")

    # 7. Mixin — мод несовместим
    mm = re.search(r"Mixin apply(?: for mod ([\w-]+))? failed ([\w.\-]+\.json)", text) or \
         re.search(r"MixinApplyError|InvalidInjectionException|MixinTransformerError", text)
    if mm:
        info = None
        if mm.lastindex:
            info = _find_mod_file(mods_dir, mod_id=mm.group(1)) if mm.group(1) else None
            info = info or _find_mod_file(mods_dir, mixin_cfg=mm.group(2))
        details.extend(key_lines(["Mixin apply", "InvalidInjection", "MixinApplyError", "mixins.json"]))
        a = _disable_action(info)
        if a:
            actions.append(a)
        name = f"«{info['name']}» " if info else ""
        return result(f"Мод {name}несовместим",
                      "Этот мод не подходит к этой версии игры или конфликтует с другим модом. "
                      "Отключи его или скачай версию, сделанную для твоей версии Minecraft.")

    # 8. видеокарта / драйвер (только настоящие ошибки, а не строки «OpenGL 3.2» из обычного лога)
    native_gpu = "EXCEPTION_ACCESS_VIOLATION" in text and re.search(r"nvoglv|atio6axx|atioglxx|ig\d+icd|igxelpicd", text)
    if native_gpu or re.search(r"GLFW error 6554[2-3]|WGL: The driver does not appear to support OpenGL|"
                               r"Pixel format not accelerated|Failed to create OpenGL context|"
                               r"OpenGL 3\.2 (?:is )?not supported|Couldn't set pixel format", text):
        details.extend(key_lines(["GLFW", "OpenGL", "WGL", "Pixel format", "nvoglv", "atio", "icd"]))
        actions.append({"id": "open_url", "label": "Скачать драйвер видеокарты", "primary": True, "url": _driver_url(gpu)})
        return result("Проблема с драйвером видеокарты",
                      "Minecraft не смог запустить графику. Почти всегда помогает установка свежего драйвера видеокарты.")

    # 9. Forge/NeoForge назвали виновника
    sm = re.search(r"^\s*Suspected Mods?:[ \t]*([^\r\n]*)", report, re.I | re.M)
    suspect = sm.group(1).strip() if sm else ""
    if suspect.casefold() not in {"", "none", "unknown", "n/a", "null", "no mods suspected", "-"}:
        idm = re.search(r"\(([\w-]+)\)", suspect)
        info = _find_mod_file(mods_dir, mod_id=idm.group(1)) if idm else None
        details.append("Подозреваемый мод: " + suspect)
        a = _disable_action(info)
        if a:
            actions.append(a)
        desc = re.search(r"Description: ([^\n]+)", report)
        if desc:
            details.append("Описание: " + desc.group(1))
        return result(f"Отчёт указывает на мод {suspect}",
                      "Проверь, совместима ли версия этого мода с Minecraft и загрузчиком.")

    # 10. ищем мод по стеку вызовов (Fabric не пишет «Suspected Mods»)
    culprit = _mod_from_stack(report or log, mods_dir)
    if culprit:
        info, frame = culprit
        details.append("Ошибка внутри мода: " + frame)
        desc = re.search(r"Description: ([^\n]+)", report)
        if desc:
            details.append("Описание: " + desc.group(1))
        cause = re.findall(r"Caused by: ([^\n]+)", report)
        if cause:
            details.append("Причина: " + cause[-1].strip()[:250])
        a = _disable_action(info)
        if a:
            actions.append(a)
        return result(f"Вылет случился в моде «{info['name']}»",
                      "Игра упала внутри этого мода. Попробуй обновить его, скачать версию для своей версии Minecraft или отключить.")

    # 11. всё остальное
    desc = re.search(r"Description: ([^\n]+)", report)
    if desc:
        details.append("Описание: " + desc.group(1))
    exc = next((ln.strip() for ln in (report.splitlines() + lines[::-1])
                if re.match(r"^\s*(java|net|com|org|cpw|io)\.[\w.$]+(Exception|Error)\b", ln)), None)
    if exc:
        details.append(exc[:300])
    details.extend(key_lines(["FATAL", "ERROR"], 5))
    return result("Игра вылетела",
                  "Точную причину определить не получилось. Если вылет повторится, отправь подробности ниже или отчёт о вылете "
                  "в поддержку.", kind="unknown")
