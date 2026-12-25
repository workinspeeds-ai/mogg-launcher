"""Ephemeral desktop replies for unread one-to-one messages.

No WebView JS callbacks, URL handlers, persistent notification history or plaintext
fallback. The popup lives only while the launcher is running and minimized.
"""
from __future__ import annotations

import re
import secrets
import sys
import threading
import time
from dataclasses import dataclass

from . import e2e


@dataclass(frozen=True)
class Target:
    nick: str
    peer: int
    since: int
    mid: int


def _targets(ping):
    unread = ping.get("unread") or {}
    for nick, ids in (ping.get("quickReplies") or {}).items():
        if (isinstance(nick, str) and re.fullmatch(r"[a-zA-Z0-9_]{3,16}", nick)
                and unread.get(nick) and isinstance(ids, list) and len(ids) == 3
                and all(type(n) is int and 0 < n < 2**63 for n in ids)
                and ids[0] != ping["accountId"]):
            yield Target(nick, *ids)


class QuickReplies:
    def __init__(self, social, window):
        self.social, self.window = social, window
        self.lock = threading.RLock()
        self.reset()

    def reset(self):
        with self.lock:
            self.owner = self.notice = None
            self.last = {}

    def update(self, ping, token):
        """Called by the existing presence loop. Never run network I/O on the UI thread."""
        try:
            return self._update(ping, token)
        except Exception:
            # Missing/disabled desktop or a closing window must not break presence.
            return []

    def _update(self, ping, token):
        owner = (ping.get("accountId"), token)
        if not token or not ping.get("ok") or self.social.desk.active != owner or self.social._token() != token:
            return []
        now = {t.peer: t for t in _targets(ping)}
        with self.lock:
            if owner != self.owner:
                # The first snapshot is a baseline, not a barrage of old notifications.
                self.owner, self.last, self.notice = owner, now, None
                return []
            before, self.last = self.last, now
            current = self.notice
            if current and not current.active():
                self.notice = current = None
            fresh = [t for t in now.values() if t.peer not in before or t.mid > before[t.peer].mid]
            if not fresh:
                return []
            if current:
                # Never replace the recipient while the user is typing.
                return [current.target.nick] if current.target.peer in now else []
            target = max(fresh, key=lambda t: t.mid)
            notice = Notice(self, target)
            self.notice = notice
        try:
            if _present(self.window().native, notice):
                return [target.nick]
        except Exception:
            pass
        notice.close()
        return []

    def deliver(self, notice, text):
        s, t = self.social, notice.target
        with self.lock:
            if not notice.active():
                return False
            owner = self.owner

        def valid():
            return notice.active() and s._token() == owner[1]

        if not valid():
            return False
        state = s._req("/api/friends", expected_token=owner[1], timeout=8)
        me = state.get("me") or {}
        if (not valid() or not state.get("ok") or me.get("accountId") != owner[0]
                or me.get("status") == "dnd" or me.get("nick") != s._me()
                or not any(f.get("nick") == t.nick and f.get("accountId") == t.peer
                           and f.get("since") == t.since and f.get("unread")
                           and not f.get("blocked") and not f.get("muted")
                           for f in state.get("friends", []))):
            return False
        nonce = secrets.token_hex(16)
        envelope = s._seal({"nick": t.nick}, {"t": text, "nonce": nonce})
        if not isinstance(envelope, str) or not envelope.startswith(e2e.PFX) or not valid():
            return False
        result = s.desk._request(owner, {"nick": t.nick, "nonce": nonce, "text": envelope, "action": "send",
                                         "quickReply": {"owner": owner[0], "peer": t.peer,
                                                        "since": t.since, "id": t.mid}})
        return bool(result.get("ok"))


class Notice:
    def __init__(self, broker, target):
        self.broker, self.target = broker, target
        self.started = time.monotonic()
        self.submitted = False
        self.done = self.widget = None

    def active(self):
        b, t = self.broker, self.target
        with b.lock:
            other = b.last.get(t.peer)
            return (b.notice is self and b.owner is not None and b.owner == b.social.desk.active
                    and other is not None and other.nick == t.nick and other.since == t.since
                    and other.mid >= t.mid and time.monotonic() - self.started < 120)

    def close(self):
        with self.broker.lock:
            if self.broker.notice is self:
                self.broker.notice = None
        self.widget = None

    def submit(self, text):
        text = text.strip()
        with self.broker.lock:
            if self.submitted or not self.active() or not text or len(text) > 600:
                return False
            self.submitted = True

        def send():
            try:
                ok = self.broker.deliver(self, text)
            except Exception:
                ok = False
            self.done = (ok, time.monotonic())

        threading.Thread(target=send, name="quick-reply", daemon=True).start()
        return True

    def status(self, typing):
        now = time.monotonic()
        if not self.active():
            return None
        if self.done:
            ok, at = self.done
            if now - at >= (1.8 if ok else 5):
                return None
            return "Отправлено" if ok else "Отправка не подтверждена. Проверь чат."
        if self.submitted:
            return "Отправляем…"
        if not typing and now - self.started > 25:
            return None
        return "Новое сообщение · Ответить"


def _present(native, notice):
    if sys.platform == "win32":
        from System import Action
        from System.Windows.Forms import FormWindowState
        if native.IsDisposed or native.WindowState != FormWindowState.Minimized or not _allowed():
            return False

        def show():
            try:
                if notice.active() and not native.IsDisposed and native.WindowState == FormWindowState.Minimized:
                    _win_popup(native, notice)
                    return
            except Exception:
                pass
            notice.close()

        native.BeginInvoke(Action(show))
        return True
    return False


def _allowed():
    import ctypes
    import winreg
    state = ctypes.c_int()
    query = ctypes.windll.shell32.SHQueryUserNotificationState
    if query(ctypes.byref(state)) or state.value != 5:  # QUNS_ACCEPTS_NOTIFICATIONS
        return False
    try:
        path = r"Software\Microsoft\Windows\CurrentVersion\PushNotifications"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path) as key:
            return bool(winreg.QueryValueEx(key, "ToastEnabled")[0])
    except FileNotFoundError:
        return True
    except OSError:
        return False


def _show_passive(dialog):
    """Show without stealing keyboard focus. Explicit click afterwards can focus input."""
    import ctypes
    user = ctypes.windll.user32
    # Create child handles before showing. Defer topmost until after first
    # layout and do not let Form.Show activate the editor during presentation.
    handle = ctypes.c_void_p(dialog.Handle.ToInt64())
    style = user.GetWindowLongW(handle, -20)
    user.SetWindowLongW(handle, -20, style | 0x08000000 | 0x80)
    try:
        for child in dialog.Controls:
            _ = child.Handle
        user.ShowWindow(handle, 4)  # SW_SHOWNOACTIVATE
        user.SetWindowPos(handle, ctypes.c_void_p(-1), 0, 0, 0, 0, 0x13)
    finally:
        user.SetWindowLongW(handle, -20, style)


def _win_popup(native, notice):
    from System.Drawing import Color, Font, FontStyle, Point, Size
    from System.Windows import Forms as F

    form, timer = F.Form(), F.Timer()
    form.Text = "Mogg Launcher"
    form.FormBorderStyle = getattr(F.FormBorderStyle, "None")
    form.ShowInTaskbar = False
    form.StartPosition = F.FormStartPosition.Manual
    form.BackColor, form.ForeColor = Color.FromArgb(25, 26, 34), Color.White
    scale = max(1, getattr(native, "DeviceDpi", 96) / 96)
    px = lambda n: round(n * scale)
    area = F.Screen.FromControl(native).WorkingArea
    form.ClientSize = Size(px(382), px(129))
    form.Location = Point(area.Right - form.Width - px(16), area.Bottom - form.Height - px(16))
    form.Font = Font("Segoe UI", 10.0)
    accent = Color.FromArgb(136, 239, 205)

    def add(control, label, x, y, w, h):
        control.Text = label
        control.SetBounds(px(x), px(y), px(w), px(h))
        form.Controls.Add(control)
        return control

    edition = "Mogg Invite" if "Invite" in native.Text else "Mogg Launcher"
    title = add(F.Label(), edition + "   ·   " + notice.target.nick, 17, 12, 322, 25)
    title.Font = Font(form.Font, FontStyle.Bold)
    title.ForeColor = accent
    status = add(F.Label(), "Новое сообщение · Ответить", 17, 40, 350, 25)
    field = add(F.TextBox(), "", 18, 79, 231, 30)
    field.MaxLength = 600
    field.BackColor, field.ForeColor = Color.FromArgb(42, 44, 55), Color.White
    send = add(F.Button(), "Отправить", 259, 73, 106, 36)
    close = add(F.Button(), "×", 339, 7, 33, 30)
    for button in (send, close):
        button.FlatStyle = F.FlatStyle.Flat
        button.FlatAppearance.BorderSize = 0
    send.BackColor, send.ForeColor = accent, Color.Black
    form.AcceptButton, form.CancelButton = send, close

    def dismiss(*_):
        form.Close()

    def hide(*_):
        timer.Stop()
        timer.Tick -= tick
        timer.Dispose()
        close.Click -= dismiss
        send.Click -= submit
        form.FormClosed -= hide
        field.Clear()
        notice.close()

    def submit(*_):
        if native.WindowState != F.FormWindowState.Minimized or not _allowed():
            form.Close()
        elif notice.submit(field.Text):
            field.Clear()
            field.Enabled = send.Enabled = close.Enabled = False

    def tick(*_):
        label = notice.status(bool(field.Text) or field.Focused)
        if (not label or native.IsDisposed or native.WindowState != F.FormWindowState.Minimized
                or not _allowed()):
            form.Close()
        elif label != status.Text:
            status.Text = label

    close.Click += dismiss
    send.Click += submit
    form.FormClosed += hide
    timer.Interval = 400
    timer.Tick += tick
    notice.widget = (form, timer)
    _show_passive(form)
    timer.Start()
