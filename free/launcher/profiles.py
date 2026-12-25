"""Сборки (профили): у каждой своя версия, загрузчик и папка модов/конфигов. Миры, скриншоты и паки — общие."""
import ctypes
from contextlib import contextmanager
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import uuid

MAIN = "main"
JVM_PRESETS = ("standard", "experimental")
SHARED = ("saves", "resourcepacks", "shaderpacks", "screenshots")
ICONS = ("⚔️", "🏰", "🌲", "🧪", "🚀", "💎", "🔥", "🌊", "🐉", "⛏️", "🎮", "🌙", "🎬")


class ProfileFolderError(OSError):
    pass


@contextmanager
def _lock_profile(path):
    # Free and Invite can prepare the same profile in separate processes.
    with open(os.path.join(path, ".mogg-folders.lock"), "a+b") as lock:
        if sys.platform == "win32":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        yield


def _directory_exists(path):
    for delay in (0.0, 0.15, 0.35):
        time.sleep(delay)
        try:
            return stat.S_ISDIR(os.stat(path).st_mode)
        except FileNotFoundError:
            return False
        except PermissionError as error:
            last_error = error
    raise last_error


def _create_folder_link(link, target):
    if sys.platform == "win32":
        env = dict(os.environ, MOGG_PROFILE_LINK=link, MOGG_PROFILE_TARGET=target)
        result = subprocess.run('cmd /d /v:off /c mklink /J "%MOGG_PROFILE_LINK%" "%MOGG_PROFILE_TARGET%"',
                                env=env, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode and not _directory_exists(link):
            raise OSError(f"mklink завершился с кодом {result.returncode}")
    else:
        try:
            os.symlink(os.path.abspath(target), link)
        except FileExistsError:
            if not _directory_exists(link):
                raise
    if not _directory_exists(link):
        raise OSError("созданная ссылка недоступна")


def _ensure_shared_folder(link, target, profiles_root):
    if _directory_exists(link):
        return
    os.makedirs(target, exist_ok=True)
    if _directory_exists(link):
        return
    if not os.path.lexists(link):
        _create_folder_link(link, target)
        return
    if not _is_link(link):
        raise OSError("на месте папки находится другой файл")

    # Repair only dangling links that match this launcher’s shared folder layout.
    original = os.readlink(link)
    original = os.path.abspath(os.path.join(os.path.dirname(link), original.removeprefix("\\\\?\\")))
    current = os.path.normcase(os.path.abspath(target))
    original_root, leaf = os.path.split(os.path.normcase(original))
    if (os.path.normcase(original) != current and
            (os.path.basename(original_root) not in (".mogglauncher", "mogglauncher") or
             leaf != os.path.basename(current))):
        raise OSError("ссылка ведёт в недоступную папку вне лаунчера")
    try:
        os.stat(original)
    except FileNotFoundError:
        pass
    else:
        raise OSError("по ссылке существует недоступный путь")

    backup_dir = os.path.join(profiles_root, ".mogg-link-backups")
    os.makedirs(backup_dir, exist_ok=True)
    backup = os.path.join(backup_dir, f"{os.path.basename(link)}-{uuid.uuid4().hex}")
    os.rename(link, backup)
    try:
        _create_folder_link(link, target)
    except OSError:
        if not os.path.lexists(link):
            os.rename(backup, link)
        raise


def main_profile(settings):
    return {"id": MAIN, "name": "Основная", "icon": "🌍", "mc": settings.get("version", ""),
            "loader": settings.get("loader", "vanilla"), "main": True,
            "jvm_preset": settings.get("main_jvm_preset", "standard")}


def all_profiles(settings):
    return [main_profile(settings)] + [p for p in settings.get("profiles", []) if p.get("id") != MAIN]


def find(settings, pid):
    return next((p for p in all_profiles(settings) if p["id"] == pid), main_profile(settings))


def game_dir(root, pid):
    """Папка игры сборки. Для основной — корень, для остальных — profiles/<id> со ссылками на общие папки."""
    if not pid or pid == MAIN:
        os.makedirs(os.path.join(root, "mods"), exist_ok=True)
        return root
    profiles_root = os.path.join(root, "profiles")
    d = os.path.join(profiles_root, re.sub(r"[^\w-]", "", pid))
    os.makedirs(os.path.join(d, "mods"), exist_ok=True)
    folder = "сборки"
    try:
        with _lock_profile(d):
            for sub in SHARED:
                folder = f"«{sub}» в этой сборке"
                _ensure_shared_folder(os.path.join(d, sub), os.path.join(root, sub), profiles_root)
            folder = "настроек сборки"
            src, dst = os.path.join(root, "options.txt"), os.path.join(d, "options.txt")
            if os.path.isfile(src) and not os.path.isfile(dst):
                shutil.copy2(src, dst)  # чтобы язык, управление и звук были как в основной
    except OSError as error:
        raise ProfileFolderError(
            f"Папка {folder} недоступна. Закрой другие окна Minecraft и повтори запуск. "
            f"Если ошибка останется, отправь в поддержку сообщение: {error.strerror or str(error)}."
        ) from error
    return d


def new_profile(data):
    name = str(data.get("name") or "Новая сборка").strip()[:40] or "Новая сборка"
    icon = data.get("icon") if data.get("icon") in ICONS else ICONS[0]
    return {"id": uuid.uuid4().hex[:10], "name": name, "icon": icon, "mc": str(data.get("mc", ""))[:32],
            "loader": str(data.get("loader", "vanilla"))[:20], "created": int(time.time())}


def _is_link(path):
    if hasattr(os.path, "isjunction") and os.path.isjunction(path):
        return True
    return os.path.islink(path)


def _recycle(path):
    """В системную корзину (можно восстановить)."""
    if sys.platform != "win32":
        from send2trash import send2trash
        send2trash(path)
        return

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [("hwnd", ctypes.c_void_p), ("wFunc", ctypes.c_uint), ("pFrom", ctypes.c_wchar_p),
                    ("pTo", ctypes.c_wchar_p), ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", ctypes.c_int),
                    ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", ctypes.c_wchar_p)]
    op = SHFILEOPSTRUCTW(None, 3, os.path.abspath(path) + "\0\0", None, 0x40 | 0x10 | 0x04 | 0x400, 0, None, None)
    res = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if res != 0:
        raise OSError(f"не удалось отправить в корзину (код {res})")


def delete_dir(root, pid):
    if not pid or pid == MAIN:
        return False
    d = os.path.join(root, "profiles", re.sub(r"[^\w-]", "", pid))
    if not os.path.isdir(d):
        return True
    for sub in SHARED:  # сначала снимаем ссылки на общие папки — иначе в корзину уехали бы миры
        link = os.path.join(d, sub)
        if os.path.lexists(link):
            if _is_link(link):
                if sys.platform == "win32":
                    os.rmdir(link)  # junction
                else:
                    os.unlink(link)  # удаляем только ссылку, общие миры остаются
            else:
                raise OSError(f"«{sub}» в сборке — обычная папка, а не ссылка. Удаление отменено, чтобы ничего не потерять")
    _recycle(d)
    return True
