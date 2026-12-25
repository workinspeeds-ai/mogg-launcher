"""Демонстрация экрана: своё окно выбора в стиле лаунчера.

Окно выбора WebView2 (движок окна лаунчера) изменить нельзя, поэтому:
  • список мониторов и окон с превью собираем сами (WinAPI) — их показывает интерфейс лаунчера;
  • когда игрок выбрал, интерфейс вызывает getDisplayMedia, а мы открывшееся системное окно сразу уводим за край
    экрана и сами выбираем в нём то же самое (UI Automation) — кодирует видео по-прежнему движок окна,
    то есть видеокарта, без лишней нагрузки на процессор;
  • если что-то пошло не так — системное окно возвращается на место, и игрок выбирает в нём как раньше;
  • плашку «… предоставляет доступ к вашему экрану» прячем (остановить показ можно кнопкой в окне звонка)."""
import base64
import ctypes
import ctypes.wintypes as wt
import os
import re
import struct
import sys
import threading
import time
import zlib

WIN = sys.platform == "win32"
if WIN:
    # СВОИ копии библиотек Windows: описания типов ниже не должны касаться остального лаунчера
    # (общий ctypes.windll меняли раньше — и перестало перетаскиваться окно: pywebview зовёт те же функции со своими типами)
    user32, gdi32, kernel32, dwmapi = (ctypes.WinDLL(n, use_last_error=True) for n in ("user32", "gdi32", "kernel32", "dwmapi"))
    # 64-битные «ручки» окон и рисования — без описания типов ctypes обрезает их до 32 бит
    def _sig(fn, res, *args):
        fn.restype, fn.argtypes = res, list(args)
    H, HDC, GO, I, U = wt.HWND, wt.HDC, wt.HGDIOBJ, ctypes.c_int, wt.UINT
    _sig(user32.GetDC, HDC, H)
    _sig(user32.ReleaseDC, I, H, HDC)
    _sig(user32.GetWindowLongPtrW, ctypes.c_ssize_t, H, I)
    _sig(user32.GetWindow, H, H, U)
    _sig(user32.IsWindowVisible, wt.BOOL, H)
    _sig(user32.IsWindow, wt.BOOL, H)
    _sig(user32.IsIconic, wt.BOOL, H)
    _sig(user32.GetWindowRect, wt.BOOL, H, ctypes.POINTER(wt.RECT))
    _sig(user32.GetWindowTextLengthW, I, H)
    _sig(user32.GetWindowTextW, I, H, wt.LPWSTR, I)
    _sig(user32.GetWindowThreadProcessId, wt.DWORD, H, ctypes.POINTER(wt.DWORD))
    _sig(user32.SetWindowPos, wt.BOOL, H, H, I, I, I, I, U)
    _sig(user32.ShowWindow, wt.BOOL, H, I)
    _sig(user32.SetForegroundWindow, wt.BOOL, H)
    _sig(user32.PrintWindow, wt.BOOL, H, HDC, U)
    _sig(dwmapi.DwmGetWindowAttribute, ctypes.c_long, H, wt.DWORD, ctypes.c_void_p, wt.DWORD)
    _sig(gdi32.CreateCompatibleDC, HDC, HDC)
    _sig(gdi32.CreateDIBSection, wt.HBITMAP, HDC, ctypes.c_void_p, U, ctypes.POINTER(ctypes.c_void_p), wt.HANDLE, wt.DWORD)
    _sig(gdi32.SelectObject, GO, HDC, GO)
    _sig(gdi32.DeleteObject, wt.BOOL, GO)
    _sig(gdi32.DeleteDC, wt.BOOL, HDC)
    _sig(gdi32.SetStretchBltMode, I, HDC, I)
    _sig(gdi32.SetBrushOrgEx, wt.BOOL, HDC, I, I, ctypes.c_void_p)
    _sig(gdi32.StretchBlt, wt.BOOL, HDC, I, I, I, I, HDC, I, I, I, I, wt.DWORD)
    _sig(kernel32.CreateToolhelp32Snapshot, wt.HANDLE, wt.DWORD, wt.DWORD)
    _sig(kernel32.Process32FirstW, wt.BOOL, wt.HANDLE, ctypes.c_void_p)
    _sig(kernel32.Process32NextW, wt.BOOL, wt.HANDLE, ctypes.c_void_p)
    _sig(kernel32.OpenProcess, wt.HANDLE, wt.DWORD, wt.BOOL, wt.DWORD)
    _sig(kernel32.QueryFullProcessImageNameW, wt.BOOL, wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD))
    _sig(kernel32.CloseHandle, wt.BOOL, wt.HANDLE)
    _sig(user32.GetClassNameW, I, H, wt.LPWSTR, I)
    _sig(user32.GetParent, H, H)

TW, TH = 384, 216          # размер превью
LOG = []                   # что происходило при последнем выборе (для отладки)


def _log(*a):
    LOG.append(" ".join(str(x) for x in a))
    del LOG[:-200]


# ------------------------------------------------------------------ превью (PNG без сторонних библиотек)
def _png(w, h, bgra):
    rgb = bytearray(w * h * 3)
    rgb[0::3], rgb[1::3], rgb[2::3] = bgra[2::4], bgra[1::4], bgra[0::4]
    raw = b"".join(b"\x00" + bytes(rgb[y * w * 3:(y + 1) * w * 3]) for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + \
        chunk(b"IDAT", zlib.compress(raw, 3)) + chunk(b"IEND", b"")


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wt.DWORD), ("biWidth", wt.LONG), ("biHeight", wt.LONG), ("biPlanes", wt.WORD), ("biBitCount", wt.WORD),
                ("biCompression", wt.DWORD), ("biSizeImage", wt.DWORD), ("biXPelsPerMeter", wt.LONG), ("biYPelsPerMeter", wt.LONG),
                ("biClrUsed", wt.DWORD), ("biClrImportant", wt.DWORD)]


def _dib(dc, w, h):
    bi = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)  # сверху вниз
    bits = ctypes.c_void_p()
    bmp = gdi32.CreateDIBSection(dc, ctypes.byref(bi), 0, ctypes.byref(bits), None, 0)
    return bmp, bits


def _thumb_from(src_dc, x, y, w, h):
    """Кусок src_dc → превью TW×TH (с сохранением пропорций, по краям — тёмные поля)."""
    k = min(TW / max(w, 1), TH / max(h, 1))
    tw, th = max(1, int(w * k)), max(1, int(h * k))
    mem = gdi32.CreateCompatibleDC(src_dc)
    bmp, bits = _dib(src_dc, tw, th)
    old = gdi32.SelectObject(mem, bmp)
    gdi32.SetStretchBltMode(mem, 4)  # HALFTONE — плавное уменьшение
    gdi32.SetBrushOrgEx(mem, 0, 0, None)
    gdi32.StretchBlt(mem, 0, 0, tw, th, src_dc, x, y, w, h, 0x00CC0020 | 0x40000000)  # SRCCOPY | CAPTUREBLT
    data = ctypes.string_at(bits, tw * th * 4)
    gdi32.SelectObject(mem, old)
    gdi32.DeleteObject(bmp)
    gdi32.DeleteDC(mem)
    return "data:image/png;base64," + base64.b64encode(_png(tw, th, data)).decode()


# ------------------------------------------------------------------ мониторы и окна
class MONITORINFOEX(ctypes.Structure):
    _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD), ("szDevice", wt.WCHAR * 32)]


class DISPLAY_DEVICEW(ctypes.Structure):
    _fields_ = [("cb", wt.DWORD), ("DeviceName", wt.WCHAR * 32), ("DeviceString", wt.WCHAR * 128), ("StateFlags", wt.DWORD),
                ("DeviceID", wt.WCHAR * 128), ("DeviceKey", wt.WCHAR * 128)]


def _device_order():
    """Порядок экранов, как их нумерует окно выбора движка («Экран 1», «Экран 2»…): по списку устройств Windows."""
    order, i = [], 0
    while i < 32:
        d = DISPLAY_DEVICEW()
        d.cb = ctypes.sizeof(d)
        if not user32.EnumDisplayDevicesW(None, i, ctypes.byref(d), 0):
            break
        if d.StateFlags & 0x1:  # DISPLAY_DEVICE_ATTACHED_TO_DESKTOP
            order.append(d.DeviceName)
        i += 1
    return order


def monitors():
    out = []
    PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HMONITOR, wt.HDC, ctypes.POINTER(wt.RECT), wt.LPARAM)

    def cb(hm, hdc, rc, lp):
        mi = MONITORINFOEX()
        mi.cbSize = ctypes.sizeof(MONITORINFOEX)
        user32.GetMonitorInfoW(hm, ctypes.byref(mi))
        r = mi.rcMonitor
        out.append({"x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top, "primary": bool(mi.dwFlags & 1), "dev": mi.szDevice})
        return True
    user32.EnumDisplayMonitors(None, None, PROC(cb), 0)
    order = _device_order()
    out.sort(key=lambda m: order.index(m["dev"]) if m["dev"] in order else 99)
    return out


def _title(h):
    n = user32.GetWindowTextLengthW(h)
    if n <= 0:
        return ""
    b = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(h, b, n + 1)
    return b.value


def _pid(h):
    p = wt.DWORD()
    user32.GetWindowThreadProcessId(h, ctypes.byref(p))
    return p.value


def _exe(pid):
    h = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        b = ctypes.create_unicode_buffer(520)
        n = wt.DWORD(520)
        if kernel32.QueryFullProcessImageNameW(h, 0, b, ctypes.byref(n)):
            return os.path.basename(b.value)
    finally:
        kernel32.CloseHandle(h)
    return ""


def _cloaked(h):
    v = ctypes.c_int(0)
    dwmapi.DwmGetWindowAttribute(h, 14, ctypes.byref(v), ctypes.sizeof(v))  # DWMWA_CLOAKED
    return v.value != 0


MAIN = {"hwnd": 0}         # окно лаунчера (подставляет приложение)


def _own_pids():
    """Наш процесс и процессы движка окна (msedgewebview2). Движок запускается не нашим «ребёнком»,
    поэтому берём процессы дочерних окон окна лаунчера."""
    mine = _tree_pids()
    h = MAIN["hwnd"]
    if h:
        PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

        def cb(c, lp):
            mine.add(_pid(c))
            return True
        user32.EnumChildWindows(wt.HWND(int(h)), PROC(cb), 0)
    return mine


def _tree_pids():
    """Наш процесс и все его дочерние."""
    class PE(ctypes.Structure):
        _fields_ = [("dwSize", wt.DWORD), ("cntUsage", wt.DWORD), ("th32ProcessID", wt.DWORD), ("th32DefaultHeapID", ctypes.c_size_t),
                    ("th32ModuleID", wt.DWORD), ("cntThreads", wt.DWORD), ("th32ParentProcessID", wt.DWORD), ("pcPriClassBase", wt.LONG),
                    ("dwFlags", wt.DWORD), ("szExeFile", wt.WCHAR * 260)]
    snap = kernel32.CreateToolhelp32Snapshot(2, 0)
    par = {}
    e = PE()
    e.dwSize = ctypes.sizeof(PE)
    ok = kernel32.Process32FirstW(snap, ctypes.byref(e))
    while ok:
        par[e.th32ProcessID] = e.th32ParentProcessID
        ok = kernel32.Process32NextW(snap, ctypes.byref(e))
    kernel32.CloseHandle(snap)
    mine = {os.getpid()}
    for _ in range(4):
        mine |= {p for p, pp in par.items() if pp in mine}
    return mine


def _top_windows():
    out = []
    PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def cb(h, lp):
        out.append(h)
        return True
    user32.EnumWindows(PROC(cb), 0)
    return out


def windows():
    """Окна программ — как их видит системное окно выбора: видимые, с заголовком, не служебные, не наши."""
    mine, out = _own_pids(), []
    for h in _top_windows():
        if not user32.IsWindowVisible(h) or _cloaked(h):
            continue
        ex = user32.GetWindowLongPtrW(h, -20)
        if ex & 0x80:  # WS_EX_TOOLWINDOW
            continue
        if user32.GetWindow(h, 4):  # есть владелец — это диалог/всплывашка
            continue
        t = _title(h).strip()
        if not t or t in ("Program Manager", "Windows Input Experience", "Ввод Windows"):
            continue
        pid = _pid(h)
        if pid in mine:
            continue
        if user32.IsIconic(h):  # свёрнутые окна движок показывать не даёт (их нет и в его списке) — не предлагаем
            continue
        r = wt.RECT()
        user32.GetWindowRect(h, ctypes.byref(r))
        out.append({"hwnd": int(h), "title": t, "app": _exe(pid).rsplit(".", 1)[0], "min": bool(user32.IsIconic(h)),
                    "w": r.right - r.left, "h": r.bottom - r.top})
    return out


def _win_thumb(h, w, h_):
    dc = user32.GetDC(None)
    try:
        full = gdi32.CreateCompatibleDC(dc)
        bmp, _ = _dib(dc, w, h_)
        old = gdi32.SelectObject(full, bmp)
        ok = user32.PrintWindow(wt.HWND(h), full, 2)  # PW_RENDERFULLCONTENT — и для программ на DirectX
        url = _thumb_from(full, 0, 0, w, h_) if ok else None
        gdi32.SelectObject(full, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(full)
        return url
    finally:
        user32.ReleaseDC(None, dc)


def sources(thumbs=True):
    """{"screens": [...], "windows": [...]} — для окна выбора в лаунчере."""
    if not WIN:
        return {"screens": [], "windows": []}
    scr = monitors()  # в том же порядке, что и в окне выбора движка — «Экран 1» у нас = «Экран 1» там
    dc = user32.GetDC(None)
    try:
        for i, m in enumerate(scr):
            m["i"] = i
            m.pop("dev", None)
            m["name"] = f"Экран {i + 1}" + (" (основной)" if m["primary"] and len(scr) > 1 else "")
            if thumbs:
                m["thumb"] = _thumb_from(dc, m["x"], m["y"], m["w"], m["h"])
    finally:
        user32.ReleaseDC(None, dc)
    wins = windows()
    if thumbs:
        for w in wins:
            if not w["min"] and 0 < w["w"] < 8000 and 0 < w["h"] < 8000:
                try:
                    w["thumb"] = _win_thumb(w["hwnd"], w["w"], w["h"])
                except Exception:  # noqa: BLE001
                    w["thumb"] = None
    return {"screens": scr, "windows": wins}


# ------------------------------------------------------------------ системное окно выбора: прячем и выбираем сами
_UIA = None


def _uia():
    global _UIA
    if _UIA is None:
        import clr  # pythonnet — уже загружен движком окна
        for name in ("UIAutomationTypes", "UIAutomationClient"):  # из .NET Framework (GAC) — только по полному имени
            clr.AddReference(f"{name}, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35")
        import System.Windows.Automation as A  # noqa: N812
        from System import IntPtr
        _UIA = (A, IntPtr)
    return _UIA


def _children(h):
    """Все вложенные окна окна лаунчера (движок может создать окно выбора внутри него, а не отдельным окном)."""
    out = []
    if not h:
        return out
    PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def cb(c, lp):
        out.append(c)
        return True
    user32.EnumChildWindows(wt.HWND(int(h)), PROC(cb), 0)
    return out


def _cls(h):
    b = ctypes.create_unicode_buffer(128)
    user32.GetClassNameW(h, b, 128)
    return b.value


def _snapshot():
    return set(_top_windows()) | set(_children(MAIN["hwnd"]))


def _new_dialogs(before, mine, seen_log=None):
    """Новые видимые окна движка окна лаунчера (окно выбора, плашка «доступ к экрану») —
    и отдельные, и вложенные в окно лаунчера."""
    out = []
    kids = set(_children(MAIN["hwnd"]))
    for h in list(_top_windows()) + list(kids):
        if h in before or not user32.IsWindowVisible(h):
            continue
        child = h in kids
        if not child and _pid(h) not in mine:
            continue
        r = wt.RECT()
        user32.GetWindowRect(h, ctypes.byref(r))
        item = (h, r.right - r.left, r.bottom - r.top, _title(h), child)
        if seen_log is not None and h not in seen_log:
            seen_log.add(h)
            _log("новое окно:", "вложенное" if child else "отдельное", _cls(h), repr(_title(h)), item[1], "×", item[2])
        out.append(item)
    return out


def _all(el, A):
    return list(el.FindAll(A.TreeScope.Descendants, A.Condition.TrueCondition))



def _webview_hwnd():
    """Окно движка внутри окна лаунчера — в нём же движок рисует своё окно выбора (это не отдельное окно Windows)."""
    for c in _children(MAIN["hwnd"]):
        if _cls(c) == "Chrome_WidgetWin_1":
            return c
    return 0


def _find_picker(A, IntPtr, web):
    """Окно выбора движка: элемент «Window» прямо внутри окна движка, в нём — DesktopMediaPickerDialogView.
    Пока движок дорисовывает окно, Windows может ответить ошибкой — тогда просто «ещё нет», ищем снова."""
    try:
        root = A.AutomationElement.FromHandle(IntPtr(int(web)))
    except Exception:  # noqa: BLE001
        return None
    stack = [(root, 0)]
    while stack:  # обходим только «рамку» движка, не заходя в саму страницу (Document) — так быстро
        el, depth = stack.pop()
        try:
            kids = list(el.FindAll(A.TreeScope.Children, A.Condition.TrueCondition))
        except Exception:  # noqa: BLE001
            continue
        for k in kids:
            try:
                cur = k.Current
                if cur.ControlType == A.ControlType.Window and cur.ClassName == "RootView":
                    inner = k.FindFirst(A.TreeScope.Descendants, A.PropertyCondition(A.AutomationElement.ClassNameProperty, "DesktopMediaPickerDialogView"))
                    if inner is not None:
                        return k
                if cur.ControlType != A.ControlType.Document and depth < 4:
                    stack.append((k, depth + 1))
            except Exception:  # noqa: BLE001 — элемент исчез или ещё строится
                continue
    return None


def _act(el, A):
    """Нажать / выбрать элемент любым доступным способом (если один способ отказал — пробуем следующий)."""
    for name, pat, call in (("select", A.SelectionItemPattern.Pattern, lambda p: p.Select()), ("invoke", A.InvokePattern.Pattern, lambda p: p.Invoke()),
                            ("toggle", A.TogglePattern.Pattern, lambda p: p.Toggle())):
        try:
            ok, p = el.TryGetCurrentPattern(pat, None)
            if ok:
                call(p)
                return True
        except Exception as e:  # noqa: BLE001
            _log("не вышло", name, "для", repr(el.Current.Name)[:60], "—", type(e).__name__)
    return False


def _selected(el, A):
    try:
        ok, p = el.TryGetCurrentPattern(A.SelectionItemPattern.Pattern, None)
        return bool(ok and p.Current.IsSelected)
    except Exception:  # noqa: BLE001
        return False


SHARE = ("поделиться", "предоставить доступ", "share", "поділитися", "надати доступ", "открыть доступ")
SCREEN_RE = re.compile(r"(экран|screen|екран|монитор|display)", re.I)


def _drive(A, picker, kind, key):
    """В окне выбора движка: вкладка («Весь экран» / «Окно») → нужный экран или окно → «Поделиться»."""
    by_cls = lambda c: list(picker.FindAll(A.TreeScope.Descendants, A.PropertyCondition(A.AutomationElement.ClassNameProperty, c)))  # noqa: E731
    tabs = list(picker.FindAll(A.TreeScope.Descendants, A.PropertyCondition(A.AutomationElement.ControlTypeProperty, A.ControlType.TabItem)))
    _log("вкладки:", [t.Current.Name for t in tabs])
    if tabs:
        want_screen = kind == "screen"
        tab = next((t for t in tabs if bool(SCREEN_RE.search(t.Current.Name)) == want_screen), None) or (tabs[-1] if want_screen else tabs[0])
        if not _selected(tab, A):  # уже открыта — не трогаем (повторный выбор движок отклоняет)
            _act(tab, A)
            time.sleep(0.05)
    pick, names = None, []
    for _ in range(40):  # плитки появляются не сразу
        items = by_cls("DesktopMediaSourceView")
        names = [i.Current.Name for i in items]
        if kind == "screen":
            screens = [i for i in items if SCREEN_RE.search(i.Current.Name)] or (items if len(items) == 1 else [])
            screens.sort(key=lambda i: int((re.findall(r"\d+", i.Current.Name) or ["0"])[0]))
            if screens:
                pick = screens[min(int(key or 0), len(screens) - 1)]
        else:
            pick = next((i for i in items if i.Current.Name == key), None) or next((i for i in items if key and key in i.Current.Name), None)
        if pick is not None:
            break
        time.sleep(0.05)
    if pick is None:
        _log("не нашёл, что выбрать:", kind, key, names[:30])
        return False
    _log("выбираю:", pick.Current.Name)
    if not _act(pick, A):
        return False
    for _ in range(40):
        share = next((b for b in by_cls("MdTextButton") if b.Current.IsEnabled and any(s in b.Current.Name.lower() for s in SHARE)), None)
        if share is not None:
            _log("нажимаю:", share.Current.Name)
            return _act(share, A)
        time.sleep(0.05)
    _log("кнопка «Поделиться» не включилась")
    return False


# ------------------------------------------------------------------ «стоп-кадр» поверх лаунчера, пока выбираем в окне движка
class _Cover:
    """Своё окно поверх окна лаунчера с его же снимком: окно выбора движка под ним не видно, пока лаунчер жмёт кнопки."""
    _wndproc = None
    _registered = False

    def __init__(self, main, center=None):
        """center=(ширина, высота): закрыть только середину окна (там движок рисует окно выбора), остальное — живое."""
        self.hwnd = 0
        self.ready = threading.Event()
        r = wt.RECT()
        user32.GetWindowRect(wt.HWND(int(main)), ctypes.byref(r))
        self.wx, self.wy, self.ww, self.wh = r.left, r.top, r.right - r.left, r.bottom - r.top
        if self.ww <= 0 or self.wh <= 0:
            return
        self.x, self.y, self.w, self.h = self.wx, self.wy, self.ww, self.wh
        if center:  # движок ставит своё окно выбора вверху по центру окна
            cw, ch = min(self.ww, center[0]), min(self.wh, center[1])
            self.x, self.y, self.w, self.h = self.wx + (self.ww - cw) // 2, self.wy, cw, ch
        self.wx, self.wy = self.x, self.y  # рисуем свою карточку — снимок лаунчера больше не нужен
        sdc = user32.GetDC(None)
        self.mem = gdi32.CreateCompatibleDC(sdc)
        self.bmp, bits = _dib(sdc, self.w, self.h)
        self.old = gdi32.SelectObject(self.mem, self.bmp)
        user32.ReleaseDC(None, sdc)
        self._card(bits, (user32.GetDpiForWindow(wt.HWND(int(main))) or 96) / 96)
        threading.Thread(target=self._run, daemon=True).start()
        self.ready.wait(1.0)

    def _card(self, bits, s):
        """Карточка в стиле лаунчера (тёмная, скруглённая, с рамкой и надписью) — закрывает окно выбора движка.
        Вокруг неё — полностью прозрачно, лаунчер видно как есть."""
        import math
        w, h = self.w, self.h
        r = max(8, int(22 * s))
        bg = bytes((0x1d, 0x17, 0x12, 0xff))      # #12171d
        line = bytes((0x40, 0x36, 0x2c, 0xff))    # рамка #2c3640
        buf = bytearray(w * h * 4)

        def span(y, inset):
            """Отрезок строки y внутри скруглённого прямоугольника (с отступом inset)."""
            top, bot, rr = inset, h - 1 - inset, r - inset
            if y < top or y > bot:
                return None
            dy = 0
            if y < top + rr:
                dy = top + rr - y - 0.5
            elif y > bot - rr:
                dy = y - (bot - rr) - 0.5
            dx = rr - math.sqrt(max(0.0, rr * rr - dy * dy)) if dy > 0 else 0
            x0, x1 = inset + int(math.ceil(dx)), w - inset - int(math.ceil(dx))
            return (x0, x1) if x1 > x0 else None

        rows = []
        for y in range(h):
            o = span(y, 0)
            rows.append(o)
            if o:
                buf[(y * w + o[0]) * 4:(y * w + o[1]) * 4] = line * (o[1] - o[0])
                i = span(y, 1)
                if i:
                    buf[(y * w + i[0]) * 4:(y * w + i[1]) * 4] = bg * (i[1] - i[0])
        ctypes.memmove(bits, bytes(buf), len(buf))
        # надпись (GDI) — по центру карточки
        gdi32.SetBkMode(self.mem, 1)  # TRANSPARENT
        for text, size, color, dy in (("Запускаю показ экрана…", 22, 0x00F6F1EE, -12), ("одна секунда", 14, 0x00A8958D, 20)):
            font = gdi32.CreateFontW(-int(size * s), 0, 0, 0, 800 if size > 16 else 600, 0, 0, 0, 1, 0, 0, 5, 0, "Manrope")
            old = gdi32.SelectObject(self.mem, font)
            gdi32.SetTextColor(self.mem, color)
            rc = wt.RECT(0, h // 2 + int(dy * s) - int(20 * s), w, h // 2 + int(dy * s) + int(20 * s))
            user32.DrawTextW(self.mem, text, -1, ctypes.byref(rc), 0x25)  # DT_CENTER | DT_VCENTER | DT_SINGLELINE
            gdi32.SelectObject(self.mem, old)
            gdi32.DeleteObject(font)
        # GDI обнуляет прозрачность там, где рисовал текст, — внутри карточки делаем всё непрозрачным
        data = bytearray(ctypes.string_at(bits, len(buf)))
        for y, o in enumerate(rows):
            if o:
                a, b = (y * w + o[0]) * 4 + 3, (y * w + o[1]) * 4
                data[a:b:4] = b"\xff" * (o[1] - o[0])
        ctypes.memmove(bits, bytes(data), len(data))

    def _run(self):
        hinst = kernel32.GetModuleHandleW(None)
        if not _Cover._registered:
            _Cover._wndproc = WNDPROC(lambda h, m, w, l: user32.DefWindowProcW(h, m, w, l))
            wc = WNDCLASSW(0, _Cover._wndproc, 0, 0, hinst, None, None, None, None, "MoggShareCover")
            user32.RegisterClassW(ctypes.byref(wc))
            _Cover._registered = True
        # поверх всех, без фокуса, мимо мыши, без кнопки на панели задач
        ex = 0x00080000 | 0x00000008 | 0x00000080 | 0x08000000 | 0x00000020
        self.hwnd = user32.CreateWindowExW(ex, "MoggShareCover", "", 0x80000000, self.x, self.y, self.w, self.h, None, None, hinst, None)
        if self.hwnd:
            sdc = user32.GetDC(None)
            pt, size, src = wt.POINT(self.x, self.y), SIZE(self.w, self.h), wt.POINT(self.x - self.wx, self.y - self.wy)
            blend = BLENDFUNCTION(0, 0, 255, 1)  # AC_SRC_ALPHA: вокруг карточки — прозрачно
            user32.UpdateLayeredWindow(self.hwnd, sdc, ctypes.byref(pt), ctypes.byref(size), self.mem, ctypes.byref(src), 0, ctypes.byref(blend), 0x2)
            user32.ReleaseDC(None, sdc)
            user32.ShowWindow(self.hwnd, 4)  # SW_SHOWNOACTIVATE
        self.ready.set()
        msg = wt.MSG()
        while self.hwnd and user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            if msg.message == 0x0400 + 77:  # «убрать стоп-кадр»
                break
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
        if self.hwnd:
            user32.DestroyWindow(self.hwnd)
        gdi32.SelectObject(self.mem, self.old)
        gdi32.DeleteObject(self.bmp)
        gdi32.DeleteDC(self.mem)

    def close(self):
        if self.hwnd:
            user32.PostMessageW(self.hwnd, 0x0400 + 77, 0, 0)


if WIN:
    LRESULT = ctypes.c_ssize_t
    WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [("style", wt.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                    ("hInstance", wt.HINSTANCE), ("hIcon", wt.HICON), ("hCursor", wt.HANDLE), ("hbrBackground", wt.HBRUSH),
                    ("lpszMenuName", wt.LPCWSTR), ("lpszClassName", wt.LPCWSTR)]

    class SIZE(ctypes.Structure):
        _fields_ = [("cx", wt.LONG), ("cy", wt.LONG)]

    class BLENDFUNCTION(ctypes.Structure):
        _fields_ = [("BlendOp", ctypes.c_ubyte), ("BlendFlags", ctypes.c_ubyte), ("SourceConstantAlpha", ctypes.c_ubyte), ("AlphaFormat", ctypes.c_ubyte)]

    _sig(user32.DefWindowProcW, LRESULT, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
    _sig(user32.RegisterClassW, wt.ATOM, ctypes.c_void_p)
    _sig(user32.CreateWindowExW, wt.HWND, wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
         wt.HWND, wt.HMENU, wt.HINSTANCE, ctypes.c_void_p)
    _sig(user32.UpdateLayeredWindow, wt.BOOL, wt.HWND, wt.HDC, ctypes.c_void_p, ctypes.c_void_p, wt.HDC, ctypes.c_void_p, wt.DWORD, ctypes.c_void_p, wt.DWORD)
    _sig(user32.GetMessageW, wt.BOOL, ctypes.c_void_p, wt.HWND, wt.UINT, wt.UINT)
    _sig(user32.TranslateMessage, wt.BOOL, ctypes.c_void_p)
    _sig(user32.DispatchMessageW, LRESULT, ctypes.c_void_p)
    _sig(user32.DestroyWindow, wt.BOOL, wt.HWND)
    _sig(user32.PostMessageW, wt.BOOL, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
    _sig(user32.EnumDisplayDevicesW, wt.BOOL, wt.LPCWSTR, wt.DWORD, ctypes.c_void_p, wt.DWORD)
    _sig(kernel32.GetModuleHandleW, wt.HMODULE, wt.LPCWSTR)
    _sig(user32.GetDpiForWindow, wt.UINT, wt.HWND)
    _sig(gdi32.SetBkMode, ctypes.c_int, wt.HDC, ctypes.c_int)
    _sig(gdi32.SetTextColor, wt.DWORD, wt.HDC, wt.DWORD)
    _sig(gdi32.CreateFontW, wt.HFONT, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.DWORD, wt.DWORD, wt.DWORD,
         wt.DWORD, wt.DWORD, wt.DWORD, wt.DWORD, wt.DWORD, wt.LPCWSTR)
    _sig(user32.DrawTextW, ctypes.c_int, wt.HDC, wt.LPCWSTR, ctypes.c_int, ctypes.POINTER(wt.RECT), wt.UINT)


LOG_FILE = {"path": None}  # журнал последнего выбора (подставляет приложение) — чтобы разобраться, если не сработало


def _save_log():
    """Журнал: последние попытки (новая сверху), чтобы было видно и удачные, и неудачные."""
    p = LOG_FILE["path"]
    if not p:
        return
    try:
        old = open(p, encoding="utf-8").read().split("\n=====\n") if os.path.exists(p) else []
    except OSError:
        old = []
    entry = time.strftime("%Y-%m-%d %H:%M:%S") + "\n" + "\n".join(LOG)
    if old and old[0].startswith(LOG_STAMP[0]):
        old = old[1:]  # та же попытка — переписываем её
    try:
        with open(p, "w", encoding="utf-8") as f:
            f.write("\n=====\n".join([entry] + old[:7]) + "\n")
    except OSError:
        pass


LOG_STAMP = [""]


def arm(kind, key, main_hwnd=0, dump=True, on_done=None, cover=True):
    """Сейчас интерфейс вызовет getDisplayMedia: окно выбора движка появится ВНУТРИ окна лаунчера.
    Накрываем лаунчер его же снимком, находим окно выбора, выбираем то же, что игрок выбрал у нас, жмём «Поделиться».
    Не вышло за 5 с — убираем снимок: игрок выберет в окне движка сам.
    kind: "screen" (key — номер экрана, как в нашем окне выбора) | "window" (key — заголовок окна)."""
    if not WIN:
        return False
    if main_hwnd:
        MAIN["hwnd"] = main_hwnd
    LOG.clear()
    LOG_STAMP[0] = time.strftime("%Y-%m-%d %H:%M:%S")
    _log("выбор:", kind, repr(key))
    mine, before = _own_pids(), _snapshot()
    web = _webview_hwnd()
    _log("окно лаунчера:", MAIN["hwnd"], "движок:", web)
    # плашку «… предоставляет доступ к экрану» ловим с самого начала — чтобы спрятать её до того, как она мелькнёт
    threading.Thread(target=lambda: hide_bar(before, mine, 10.0) and _save_log(), daemon=True).start()
    cov = None
    if cover and MAIN["hwnd"]:
        try:
            # окно выбора движка 608×448 при 100 % масштаба Windows, вверху по центру — закрываем это место с запасом,
            # остальной лаунчер остаётся живым
            s = (user32.GetDpiForWindow(wt.HWND(int(MAIN["hwnd"]))) or 96) / 96
            cov = _Cover(MAIN["hwnd"], center=(int(680 * s), int(500 * s)))
        except Exception as e:  # noqa: BLE001
            _log("стоп-кадр не вышел:", repr(e))

    def work():
        ok = False
        t0 = time.time()
        try:
            A, IntPtr = _uia()
            picker = None
            while time.time() - t0 < 5 and picker is None and web:
                picker = _find_picker(A, IntPtr, web)
                if picker is None:
                    time.sleep(0.03)
            if picker is None:
                _log("окно выбора не нашлось")
            else:
                _log("окно выбора нашлось за %.2f с" % (time.time() - t0))
                try:
                    b = picker.Current.BoundingRectangle
                    inside = cov is None or (b.Left >= cov.x and b.Top >= cov.y and b.Right <= cov.x + cov.w and b.Bottom <= cov.y + cov.h)
                    _log("окно выбора: %dx%d, под стоп-кадром целиком: %s · окно выбора x=%d y=%d · стоп-кадр x=%s y=%s %sx%s · окно лаунчера x=%s y=%s %sx%s" % (
                        b.Width, b.Height, inside, b.Left, b.Top, cov and cov.x, cov and cov.y, cov and cov.w, cov and cov.h,
                        cov and cov.wx, cov and cov.wy, cov and cov.ww, cov and cov.wh))
                except Exception:  # noqa: BLE001
                    pass
                for attempt in range(4):  # окно ещё дорисовывается — Windows может ответить ошибкой: пробуем снова
                    try:
                        ok = _drive(A, picker, kind, key)
                        break
                    except Exception as e:  # noqa: BLE001
                        _log("попытка %d: %s" % (attempt + 1, type(e).__name__))
                        time.sleep(0.08)
                        picker = _find_picker(A, IntPtr, web) or picker
        except Exception as e:  # noqa: BLE001
            _log("ошибка:", repr(e))
        finally:
            if cov:
                time.sleep(0.15 if ok else 0)  # дать окну выбора закрыться под снимком
                cov.close()
        _log("итог:", "выбрано само за %.2f с" % (time.time() - t0) if ok else "показано окно движка")
        _save_log()
        if on_done:
            on_done(ok)
        if ok:
            _save_log()
    threading.Thread(target=work, daemon=True).start()
    return True


def hide_bar(before=None, mine=None, wait=4.0):
    """Плашка «… предоставляет доступ к вашему экрану» — прячем (остановить показ можно в окне звонка)."""
    if not WIN:
        return False
    mine = mine or _own_pids()
    before = before or set()
    end = time.time() + wait
    while time.time() < end:  # плашка — отдельное низкое окно движка; смотрим только окна верхнего уровня — это быстро
        for h in _top_windows():
            if h in before or not user32.IsWindowVisible(h) or _pid(h) not in mine:
                continue
            r = wt.RECT()
            user32.GetWindowRect(h, ctypes.byref(r))
            if r.bottom - r.top < 120 and r.right - r.left > 200:
                user32.ShowWindow(h, 0)  # SW_HIDE — до того, как Windows успеет её нарисовать
                _log("спрятал плашку:", _title(h))
                return True
        time.sleep(0.003)
    return False
