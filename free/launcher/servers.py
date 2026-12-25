"""Серверы: опрос (Server List Ping) — онлайн, пинг, версия, описание и иконка, как в меню «Сетевая игра»."""
import json
import random
import re
import socket
import struct
import time

COLORS = {"0": "#000000", "1": "#0000AA", "2": "#00AA00", "3": "#00AAAA", "4": "#AA0000", "5": "#AA00AA",
          "6": "#FFAA00", "7": "#AAAAAA", "8": "#555555", "9": "#5555FF", "a": "#55FF55", "b": "#55FFFF",
          "c": "#FF5555", "d": "#FF55FF", "e": "#FFFF55", "f": "#FFFFFF"}
HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
# иконка сервера — только настоящая PNG в base64 (ответ сервера — чужие данные, в интерфейс попадает как адрес картинки)
FAVICON_RE = re.compile(r"^data:image/png;base64,[A-Za-z0-9+/]{1,200000}={0,2}$")
NAMED = {"black": "0", "dark_blue": "1", "dark_green": "2", "dark_aqua": "3", "dark_red": "4", "dark_purple": "5",
         "gold": "6", "gray": "7", "dark_gray": "8", "blue": "9", "green": "a", "aqua": "b", "red": "c",
         "light_purple": "d", "yellow": "e", "white": "f"}


# ---------------------------------------------------------------- описание сервера (MOTD) → цветные кусочки

def _legacy(text, base=None):
    seg, cur = [], dict(base or {"color": "#AAAAAA"})
    parts = re.split(r"§([0-9a-fk-orx])", text, flags=re.I)
    buf = parts[0]
    if buf:
        seg.append({**cur, "text": buf})
    for i in range(1, len(parts), 2):
        code, txt = parts[i].lower(), parts[i + 1]
        if code in COLORS:
            cur = {"color": COLORS[code]}
        elif code == "l":
            cur["bold"] = True
        elif code == "o":
            cur["italic"] = True
        elif code == "n":
            cur["underline"] = True
        elif code == "m":
            cur["strike"] = True
        elif code == "r":
            cur = {"color": (base or {}).get("color", "#AAAAAA")}
        if txt:
            seg.append({**cur, "text": txt})
    return seg


def motd_segments(desc, inherit=None):
    """Текстовый компонент Minecraft (строка или JSON) → [{text, color, bold, ...}]."""
    inherit = inherit or {"color": "#AAAAAA"}
    if isinstance(desc, str):
        return _legacy(desc, inherit)
    if isinstance(desc, list):
        out = []
        for d in desc:
            out += motd_segments(d, inherit)
        return out
    if not isinstance(desc, dict):
        return []
    style = dict(inherit)
    c = desc.get("color")
    if isinstance(c, str) and c:  # только #RRGGBB или имя цвета Minecraft — чужой сервер не подсунет в стиль ничего лишнего
        style["color"] = c if HEX_RE.match(c) else COLORS.get(NAMED.get(c, ""), style["color"])
    for k in ("bold", "italic", "underlined", "strikethrough"):
        if k in desc:
            style[{"underlined": "underline", "strikethrough": "strike"}.get(k, k)] = bool(desc[k])
    out = _legacy(str(desc.get("text")), style) if desc.get("text") else []
    for e in desc.get("extra", []) or []:
        out += motd_segments(e, style)
    return out


# ---------------------------------------------------------------- адрес и SRV-запись

def _dns_srv(name, server="1.1.1.1", timeout=2.0):
    """Минимальный DNS-запрос SRV (_minecraft._tcp.example.com) без сторонних библиотек."""
    qid = random.randint(0, 0xFFFF)
    q = struct.pack(">HHHHHH", qid, 0x0100, 1, 0, 0, 0)
    for label in name.strip(".").split("."):
        q += bytes([len(label)]) + label.encode("idna")
    q += b"\x00" + struct.pack(">HH", 33, 1)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(timeout)
    try:
        s.sendto(q, (server, 53))
        data = s.recv(2048)
    finally:
        s.close()
    if struct.unpack(">H", data[:2])[0] != qid or struct.unpack(">H", data[6:8])[0] == 0:
        return None

    def read_name(off):
        labels, jumped, end = [], False, None
        while True:
            ln = data[off]
            if ln == 0:
                off += 1
                break
            if ln & 0xC0 == 0xC0:
                if not jumped:
                    end = off + 2
                off = ((ln & 0x3F) << 8) | data[off + 1]
                jumped = True
                continue
            labels.append(data[off + 1:off + 1 + ln].decode("ascii", "replace"))
            off += 1 + ln
        return ".".join(labels), (end if jumped else off)

    off = 12
    _, off = read_name(off)
    off += 4
    for _ in range(struct.unpack(">H", data[6:8])[0]):
        _, off = read_name(off)
        rtype, _, _, rdlen = struct.unpack(">HHIH", data[off:off + 10])
        off += 10
        if rtype == 33:
            _, _, port = struct.unpack(">HHH", data[off:off + 6])
            target, _ = read_name(off + 6)
            return target, port
        off += rdlen
    return None


def resolve(address):
    address = address.strip()
    m = re.match(r"^\[?([^\]]+?)\]?(?::(\d+))?$", address)
    host, port = (m.group(1), int(m.group(2))) if m and m.group(2) else (address, None)
    if port is None and not re.match(r"^\d+\.\d+\.\d+\.\d+$", host) and host != "localhost":
        for dns in ("1.1.1.1", "8.8.8.8"):
            try:
                srv = _dns_srv(f"_minecraft._tcp.{host}", dns)
                if srv:
                    return srv[0], srv[1], host
                break
            except OSError:
                continue
    return host, port or 25565, host


# ---------------------------------------------------------------- протокол

def _varint(n):
    out = b""
    n &= 0xFFFFFFFF
    while True:
        b = n & 0x7F
        n >>= 7
        out += bytes([b | (0x80 if n else 0)])
        if not n:
            return out


def _read_varint(sock):
    n = shift = 0
    while True:
        b = sock.recv(1)
        if not b:
            raise ConnectionError("сервер закрыл соединение")
        n |= (b[0] & 0x7F) << shift
        if not b[0] & 0x80:
            return n
        shift += 7
        if shift > 35:
            raise ValueError("битый ответ")


def _recv_exact(sock, n):
    buf = b""
    while len(buf) < n:
        part = sock.recv(n - len(buf))
        if not part:
            raise ConnectionError("сервер закрыл соединение")
        buf += part
    return buf


def ping(address, timeout=4.0):
    try:
        host, port, shown = resolve(address)
        t0 = time.time()
        with socket.create_connection((host, port), timeout=timeout) as s:
            s.settimeout(timeout)
            hs = b"\x00" + _varint(767) + _varint(len(shown.encode())) + shown.encode() + struct.pack(">H", port) + _varint(1)
            s.sendall(_varint(len(hs)) + hs + b"\x01\x00")
            _read_varint(s)
            _read_varint(s)
            n = _read_varint(s)
            if n > 2_000_000:  # ответ на опрос не бывает таким большим — не даём серверу забить память
                raise ValueError("слишком большой ответ")
            data = json.loads(_recv_exact(s, n).decode("utf-8", "replace"))
            t1 = time.time()
            s.sendall(b"\x09\x01" + struct.pack(">q", int(t1 * 1000)))
            try:
                _read_varint(s); _read_varint(s); _recv_exact(s, 8)
                latency = int((time.time() - t1) * 1000)
            except (OSError, ValueError):
                latency = int((t1 - t0) * 500)
    except (OSError, ValueError, ConnectionError) as e:
        msg = "сервер не отвечает" if isinstance(e, (socket.timeout, TimeoutError)) else \
              "адрес не найден" if isinstance(e, socket.gaierror) else "нет соединения"
        return {"online": False, "error": msg}
    # всё, что прислал сервер, — чужие данные: числа приводим к числам, строки — к строкам
    data = data if isinstance(data, dict) else {}
    players = data.get("players") if isinstance(data.get("players"), dict) else {}
    ver = data.get("version") if isinstance(data.get("version"), dict) else {}
    sample = [str(p.get("name", ""))[:40] for p in (players.get("sample") or []) if isinstance(p, dict)][:8] \
        if isinstance(players.get("sample"), list) else []
    fav = data.get("favicon")
    try:
        motd = motd_segments(data.get("description", ""))
    except (TypeError, AttributeError, RecursionError):
        motd = []
    return {
        "online": True, "ping": int(latency),
        "players": _int(players.get("online")), "max": _int(players.get("max")), "sample": sample,
        "version": re.sub(r"§.", "", str(ver.get("name", "")))[:80],
        "protocol": ver.get("protocol") if isinstance(ver.get("protocol"), int) else None,
        "motd": motd,
        "favicon": fav if isinstance(fav, str) and FAVICON_RE.match(fav) else None,
    }


def _int(v):
    try:
        return max(0, min(10 ** 9, int(v)))
    except (TypeError, ValueError):
        return 0


def suggest_version(server_version, releases):
    """Из строки версии сервера («Paper 1.21.4», «1.8.x-1.21.x») берём самую свежую подходящую релизную."""
    found = re.findall(r"\b(1\.\d+(?:\.\d+)?|2\d\.\d+(?:\.\d+)?)\b", server_version or "")
    for r in releases:  # releases — от новых к старым
        if r in found:
            return r
    # «1.21.x» → самая свежая 1.21.*
    for pref in re.findall(r"\b(1\.\d+)\.x\b", server_version or ""):
        for r in releases:
            if r == pref or r.startswith(pref + "."):
                return r
    return None
