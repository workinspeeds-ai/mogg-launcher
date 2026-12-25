"""Windows update receipts. Shared by the Free worker and both desktop clients."""
import ctypes
import os
import re
import winreg
from contextlib import ExitStack
from uuid import UUID


def show_toast(app_id, revision, xml, *, quiet=False):
    """Use the Windows Runtime directly, including in the dependency-light updater."""
    c = ctypes
    api = c.WinDLL("combase.dll", winmode=0x800)
    ptr = c.c_void_p

    def checked(hr):
        if hr < 0:
            raise OSError("Windows toast HRESULT %08X" % (hr & 0xffffffff))

    def slot(obj, index, *types):
        table = c.cast(obj, c.POINTER(c.POINTER(ptr))).contents
        return c.WINFUNCTYPE(c.c_long, ptr, *types)(table[index])

    def iid(value):
        return c.create_string_buffer(UUID(value).bytes_le)

    with ExitStack() as cleanup:
        hr = api.RoInitialize(1)
        if hr != -2147417850:  # RPC_E_CHANGED_MODE: the UI thread already owns an STA.
            checked(hr)
            cleanup.callback(api.RoUninitialize)

        def string(value):
            result = ptr()
            checked(api.WindowsCreateString(c.c_wchar_p(value), len(value.encode('utf-16-le')) // 2,
                                            c.byref(result)))
            cleanup.callback(api.WindowsDeleteString, result)
            return result

        def acquire(method, *args):
            result = ptr()
            checked(method(*args, c.byref(result)))
            if not result:
                raise OSError("Windows notification interface unavailable")
            cleanup.callback(slot(result, 2), result)  # IUnknown.Release
            return result

        def factory(name, guid):
            return acquire(api.RoGetActivationFactory, string("Windows.UI.Notifications." + name), iid(guid))

        def interface(obj, guid):
            return acquire(slot(obj, 0, ptr, ptr), obj, iid(guid))

        manager = factory("ToastNotificationManager", "50ac103f-d235-4598-bbef-98fe4d1a3ad4")
        notifier = acquire(slot(manager, 7, ptr, ptr), manager, string(app_id))
        doc = acquire(api.RoActivateInstance, string("Windows.Data.Xml.Dom.XmlDocument"))
        io = interface(doc, "6cd0e74e-ee65-4489-9ebf-ca43e87ba637")
        checked(slot(io, 6, ptr)(io, string(xml)))
        creator = factory("ToastNotification", "04124b20-82c6-4229-b109-fd9ed4662b53")
        toast = acquire(slot(creator, 6, ptr, ptr), creator, doc)
        options = interface(toast, "9dfb9fd1-143a-490e-90bf-b9fba7132de7")
        checked(slot(options, 6, ptr)(options, string(revision)))  # Tag
        checked(slot(options, 8, ptr)(options, string("updates")))  # Group
        if quiet:
            checked(slot(options, 10, c.c_ubyte)(options, 1))
        checked(slot(notifier, 6, ptr)(notifier, toast))
        return True


def notification_xml(edition, version):
    language = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 1023
    if language == 25:
        heading, body = "обновлён", f"Версия {version} успешно установлена."
    elif language == 34:
        heading, body = "оновлено", f"Версію {version} успішно встановлено."
    else:
        heading, body = "updated", f"Version {version} installed successfully."
    return ('<toast><visual><binding template="ToastGeneric">'
            f'<text>Mogg {edition} {heading}</text><text>{body}</text>'
            '</binding></visual><audio silent="true"/></toast>')


def notify_update(edition, version, revision):
    if (edition not in ("Free", "Invite") or not re.fullmatch(r"[0-9]{14}", revision)
            or not re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6}){2}", version)):
        return
    app_id = "Mogg.Launcher." + edition + ".Updates"
    # Serialize the old-worker fallback and the post-install callback per session.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.restype = ctypes.c_void_p
    handle = ctypes.c_void_p(kernel.CreateMutexW(None, False, "Local\\" + app_id))
    if not handle:
        return
    with ExitStack() as cleanup:
        cleanup.callback(kernel.CloseHandle, handle)
        if kernel.WaitForSingleObject(handle, 0) not in (0, 128):
            return
        cleanup.callback(kernel.ReleaseMutex, handle)
        key = cleanup.enter_context(winreg.CreateKeyEx(
            winreg.HKEY_CURRENT_USER, "Software\\Classes\\AppUserModelId\\" + app_id, 0,
            winreg.KEY_QUERY_VALUE | winreg.KEY_SET_VALUE))
        try:
            last = winreg.QueryValueEx(key, "LastNotifiedRevision")[0]
        except FileNotFoundError:
            last = ""
        if isinstance(last, str) and last >= revision:
            return
        winreg.SetValueEx(key, "DisplayName", 0, winreg.REG_SZ, "Mogg " + edition)
        winreg.SetValueEx(key, "ShowInSettings", 0, winreg.REG_DWORD, 1)
        show_toast(app_id, revision, notification_xml(edition, version))
        # Also consume a disabled notification so re-enabling won't surface stale updates.
        winreg.SetValueEx(key, "LastNotifiedRevision", 0, winreg.REG_SZ, revision)
