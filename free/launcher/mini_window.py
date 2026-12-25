"""Resize the same application window, preserving its original placement and state."""
import sys
import threading

MINI_SIZE = (560, 690)
MINI_LIMIT = (520, 530)


def target(x, y, width, height, work):
    left, top, available_w, available_h = work
    w = min(MINI_SIZE[0], available_w)
    h = min(MINI_SIZE[1], available_h)
    return (max(left, min(x + (width - w) // 2, left + available_w - w)),
            max(top, min(y + (height - h) // 2, top + available_h - h)), w, h)


class MiniWindow:
    def __init__(self):
        self._previous = None
        self._lock = threading.Lock()

    def set(self, window, enabled):
        if type(enabled) is not bool or not window or not self._lock.acquire(False):
            return False
        try:
            if enabled == (self._previous is not None):
                return True
            if sys.platform == "win32":
                from System import Action
                form = window.native
                form.Invoke(Action(lambda: self._windows(form, enabled)))
            elif sys.platform == "darwin" or sys.platform.startswith("linux"):
                form = window.native
                done = threading.Event()
                cancelled = threading.Event()

                def resize():
                    try:
                        if not cancelled.is_set():
                            if sys.platform == "darwin":
                                self._mac(form, enabled)
                            else:
                                self._qt(form, enabled)
                    finally:
                        done.set()
                if sys.platform == "darwin":
                    from PyObjCTools import AppHelper
                    AppHelper.callAfter(resize)
                else:
                    from PySide6.QtCore import QTimer
                    QTimer.singleShot(0, form, resize)
                if not done.wait(3):
                    cancelled.set()
            return enabled == (self._previous is not None)
        except Exception:
            return False
        finally:
            self._lock.release()

    def _windows(self, form, enabled):
        from System.Drawing import Rectangle, Size
        from System.Windows.Forms import FormWindowState, Screen
        if enabled:
            previous = (form.WindowState, form.MinimumSize,
                        form.RestoreBounds if form.WindowState != FormWindowState.Normal else form.Bounds)
            work = Screen.FromControl(form).WorkingArea
            scale = form._scale
            frame = form.Bounds
            units = tuple(round(v / scale) for v in (frame.X, frame.Y, frame.Width, frame.Height,
                                                      work.X, work.Y, work.Width, work.Height))
            bounds = target(*units[:4], units[4:])
            mini = Rectangle(*(round(v * scale) for v in bounds))
            limit = Size(*(round(v * scale) for v in MINI_LIMIT))
            form.WindowState = FormWindowState.Normal
            form.MinimumSize = limit
            form.Bounds = mini
            self._previous = previous
        else:
            state, limit, bounds = self._previous
            form.WindowState = FormWindowState.Normal
            form.MinimumSize = limit
            form.Bounds = bounds
            if state == FormWindowState.Maximized:
                form.WindowState = state
            self._previous = None

    def _qt(self, form, enabled):
        if enabled:
            maximized = form.isMaximized()
            area = form.screen().availableGeometry().getRect()
            bounds = target(*form.geometry().getRect(), area)
            previous = (maximized, form.minimumSize(), form.normalGeometry() if maximized else form.geometry())
            if maximized:
                form.showNormal()
            form.setMinimumSize(*MINI_LIMIT)
            form.setGeometry(*bounds)
            self._previous = previous
        else:
            maximized, limit, bounds = self._previous
            if form.isMaximized():
                form.showNormal()
            form.setMinimumSize(limit)
            form.setGeometry(bounds)
            if maximized:
                form.showMaximized()
            self._previous = None

    def _mac(self, form, enabled):
        import AppKit
        if enabled:
            frame = form.frame()
            area = form.screen().visibleFrame()
            bounds = target(*frame.origin, *frame.size, (*area.origin, *area.size))
            previous = (form.minSize(), frame)
            form.setMinSize_(AppKit.NSMakeSize(*MINI_LIMIT))
            form.setFrame_display_(AppKit.NSMakeRect(*bounds), True)
            self._previous = previous
        else:
            limit, frame = self._previous
            form.setMinSize_(limit)
            form.setFrame_display_(frame, True)
            self._previous = None
