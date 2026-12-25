"""Opt-in timed lines for the active desktop track. No audio, account, cookies, or on-disk history."""
import datetime
import http.client
import json
import math
import re
import threading
import time
import unicodedata
from collections import OrderedDict
from urllib.parse import urlencode

STAMP = re.compile(r'\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]')
OFFSET = re.compile(r'(?im)^\s*\[offset:\s*([+-]?\d{1,5})\s*\]\s*$')
LIMIT = 2 * 1024 * 1024


def timeline(session, playing):
    try:
        info = session.get_timeline_properties()
        start = info.start_time.total_seconds()
        duration = info.end_time.total_seconds() - start
        position = info.position.total_seconds() - start
        if not (0 <= position <= duration <= 6 * 3600 and duration > 0):
            return None
        rate = 0.0
        if playing:
            speed = session.get_playback_info().playback_rate
            rate = 1.0 if speed is None else float(speed)
            if not math.isfinite(rate) or not 0 <= rate <= 8:
                return None
            stamp = info.last_updated_time
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=datetime.timezone.utc)
            age = time.time() - stamp.timestamp()
            if 0 < age < duration + 2:
                position += age * rate
        return dict(position=round(min(duration, position)*1000), duration=round(duration*1000),
                    rate=rate, sampled=round(time.time()*1000))
    except (AttributeError, OSError, RuntimeError, ValueError, TypeError, OverflowError):
        return None


WORD_TIME = re.compile(r'<(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?>')


def timed_words(raw, offset):
    """Preserve enhanced LRC boundaries. Fall back to the line if alignment is ambiguous."""
    cleaned = re.sub(r'[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]', ' ', raw)
    line = ' '.join(WORD_TIME.sub('', cleaned).split())[:320]
    stamps = list(WORD_TIME.finditer(cleaned))
    if not stamps or len(stamps) > 160 or cleaned[:stamps[0].start()].strip():
        return line, None
    words, times = [], []
    for i, match in enumerate(stamps):
        end = stamps[i+1].start() if i+1 < len(stamps) else len(cleaned)
        word = cleaned[match.end():end].strip()
        ms = (int(match[1])*60+int(match[2]))*1000 + int((match[3] or '').ljust(3,'0')) - offset
        if times and ms <= times[-1]:
            return line, None
        if word:
            words.append(word)
        elif i != len(stamps)-1:
            return line, None
        times.append(ms)
    if words != line.split():
        return line, None
    return line, times


def parse_lrc(value, duration):
    if not isinstance(value, str) or len(value) > 96000:
        return []
    delta = OFFSET.search(value)
    offset = int(delta[1]) if delta else 0
    cues = {}
    for raw in value.splitlines():
        raw = raw.strip()
        tags = []
        while (tag := STAMP.match(raw)) and len(tags) < 16:
            at = (int(tag[1])*60 + int(tag[2]))*1000 + int((tag[3] or '').ljust(3,'0')) - offset
            if -5000 <= at < duration:
                tags.append(max(0,at))
            raw = raw[tag.end():].lstrip()
        if not tags:
            continue
        line, marks = timed_words(raw, offset)
        for at in tags:
            if line or at not in cues:
                cues[at] = [at,line]
                if marks and len(tags)==1 and at<=marks[0] and marks[-1]<=duration:
                    cues[at].append(marks)
        if len(cues)>1200:
            return []
    return [cues[ms] for ms in sorted(cues)] if any(v[1] for v in cues.values()) else []


def norm(s):
    if not isinstance(s,str):
        return ''
    folded = unicodedata.normalize("NFKC",s).casefold().translate(str.maketrans("ё’–—", "е'--"))
    return ' '.join(folded.split())


def singers(artist):
    return [norm(part) for part in re.split(r', | & | feat\.? | ft\.? | featuring |; ',artist,flags=re.I) if norm(part)]


def credits(artist, album="", title=""):
    """Keep ordered performer credits. Album owners can differ on compilations."""
    def names(value):
        if isinstance(value, (tuple, list)):
            return [n for s in value[:32] for n in names(s)]
        if not isinstance(value, str):
            return []
        text = ' '.join(value[:512].split())
        return [s.strip() for s in re.split(r'\s*(?:;|, | • )\s*|\s+(?:feat\.?|ft\.?|featuring|&)\s+',text,flags=re.I) if norm(s)]
    people, owners = names(artist), names(album)
    if not people:
        people = owners
    elif owners and norm(people[0]) in {norm(n) for n in owners}:
        people.extend(owners)
    feature = re.search(r'(?:^|[\s(\[])(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)',title or '',re.I)
    if feature:
        people.extend(names(feature[1]))
    unique = {}
    for name in people:
        unique.setdefault(norm(name), name)
    return ', '.join(unique.values())[:512]


def extra_credits(rows, title, artist, duration):
    # Reuse an opted-in lookup only. Never guess between competing recordings.
    original = singers(artist)
    if not original or not isinstance(rows, list):
        return ""
    matches = {}
    for row in rows[:30]:
        if not isinstance(row, dict) or norm(row.get("trackName")) != norm(title):
            continue
        length = row.get("duration")
        people = credits(row.get("artistName"))
        parts = singers(people)
        if (type(length) in (float, int) and abs(length*1000-duration) <= 1200
                and len(parts) > len(original) and parts[:len(original)] == original):
            matches[tuple(parts)] = people
    return next(iter(matches.values())) if len(matches) == 1 else ""


def select(rows, title, artist, duration):
    if not isinstance(rows,list):
        return []
    choices = []
    artists = singers(artist)
    for row in rows[:30]:
        if not isinstance(row,dict) or norm(row.get('trackName')) != norm(title):
            continue
        singer = singers(row.get('artistName')) if isinstance(row.get('artistName'),str) else []
        length = row.get('duration')
        if (not singer or not artists or singer[0] != artists[0] or
                type(length) not in (int,float) or not 0 < length <= 21600):
            continue
        diff = abs(length*1000-duration)
        if diff <= 2500 and not row.get('instrumental') and row.get('syncedLyrics'):
            choices.append((singer != artists,diff,row['syncedLyrics']))
    for _,__,lrc in sorted(choices,key=lambda item:item[:2]):
        lines = parse_lrc(lrc,duration)
        if lines:
            return lines
    return []


def fetch(title, artist, duration):
    conn = http.client.HTTPSConnection('lrclib.net',timeout=5)
    try:
        # Spotify can join featured artists with commas, Yandex uses several separators.
        primary = re.split(r', | & | feat\.? | ft\.? | featuring |; ',artist,1,flags=re.I)[0]
        query = urlencode({'track_name':title,'artist_name':primary or artist})
        conn.request('GET','/api/search?'+query,
                     headers={'User-Agent':'MoggLauncher/2.19.7 (https://mogglauncher.fun)',
                              'Accept':'application/json','Accept-Encoding':'identity'})
        with conn.getresponse() as r:
            if r.status == 429:
                return 'limit', []
            if r.status != 200:
                return 'offline', []
            body = r.read(LIMIT+1)
            if len(body)>LIMIT:
                return 'missing', []
        rows = json.loads(body)
        lines = select(rows,title,artist,duration)
        return ('ok' if lines else 'missing'),lines,extra_credits(rows,title,artist,duration)
    finally:
        conn.close()


class Lyrics:
    def __init__(self):
        self.lock = threading.Lock()
        self.cache = OrderedDict()
        self.after = 0

    def lookup(self, title, artist, duration):
        if not (title and artist and duration):
            return {'status':'missing'}
        key = (title,artist,round(duration/1000))
        if not self.lock.acquire(timeout=0.15):
            return {'status':'busy'}
        try:
            now = time.monotonic()
            if key in self.cache:
                until, data = self.cache[key]
                if until>now:
                    self.cache.move_to_end(key)
                    return data
            if now < self.after:
                return {'status':'busy' if self.after-now<2 else 'limit'}
            self.after = now+1
            try:
                status, cues, *extra = fetch(title,artist,duration)
            except (OSError,ValueError,TypeError,OverflowError,http.client.HTTPException,RecursionError):
                return {'status':'offline'}
            if status=='limit':
                self.after = time.monotonic()+60
            data = {'status':status,'lines':cues}
            if extra and extra[0]:
                data["credits"] = extra[0]
            if status in ('ok','missing'):
                self.cache[key]=(now+(900 if status=='ok' else 12),data)
                if len(self.cache)>16:
                    self.cache.popitem(last=False)
            return data
        finally:
            self.lock.release()
