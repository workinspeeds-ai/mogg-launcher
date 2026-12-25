"""Sender-only HTTPS previews. The receiver never dereferences a message URL."""
import base64
import http.client
from html.parser import HTMLParser
import io
import ipaddress
import re
import socket
import ssl
import threading
import time
from urllib.parse import urljoin, urlsplit, quote

_SLOTS = threading.BoundedSemaphore(2)
_LINK = re.compile(r'https://[^\s<>"\x00-\x1f|]+', re.I)
_DOMAIN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")


def first(text):
    text = re.sub(r'\|\|.*?(?:\|\||$)', '', str(text)[:500], flags=re.S)
    match = _LINK.search(text)
    if not match:
        return None
    url = match.group().rstrip(".,!?:;)]}»*~")
    # Don't consume invitations, private downloads, password-reset links, etc.
    if re.search(r'(?:token|password|secret|signature|invite/|reset|unsubscribe|verify|logout|auth/|key=|code=)', url, re.I):
        return None
    return url


def _parse(url):
    if not isinstance(url, str) or len(url)>1800 or re.search(r'[\s\\\x00-\x1f\x7f]', url):
        raise ValueError()
    p = urlsplit(url)
    if p.scheme != "https" or not _DOMAIN.fullmatch(p.netloc.lower()) or len(p.netloc)>253:
        raise ValueError()
    return p


def _endpoint(host):
    addrs = [row[4][0] for row in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]
    for address in addrs:
        ip = ipaddress.ip_address(address)
        if (not ip.is_global or ip.is_multicast or ip.is_reserved or
                (ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo or
                 ip in ipaddress.ip_network("64:ff9b::/96")))):
            raise ValueError()
    return sorted(addrs, key=lambda a: ':' in a)[0]


def _fetch(url, picture, end):
    limit = 1024*1024 if picture else 128*1024
    for _ in range(3):
        p = _parse(url)
        address = _endpoint(p.hostname)
        remaining = end-time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        # Pin the TCP address after validation. TLS still verifies the original hostname.
        conn = http.client.HTTPSConnection(p.hostname, timeout=min(remaining, 1.6), context=ssl.create_default_context())
        conn._create_connection = lambda dest, *args, **kw: socket.create_connection((address,443), *args, **kw)
        try:
            path = quote(p.path or '/', safe="/%:@,;=+-_.!~*'()")
            if p.query:
                path += '?' + quote(p.query, safe="&=%/?+,;:@!~*'()")
            conn.request('GET', path, headers={"User-Agent":"MoggLauncher/LinkCard", "Accept-Encoding":"identity",
                                              "Accept":"image/jpeg,image/png,image/webp" if picture else "text/html"})
            with conn.getresponse() as r:
                if r.status in (301,302,303,307,308) and r.getheader("Location"):
                    url = urljoin(url, r.getheader("Location"))
                    continue
                types = ("image/jpeg","image/png","image/webp") if picture else ("text/html","application/xhtml+xml")
                if r.status != 200 or r.headers.get_content_type() not in types:
                    raise ValueError()
                data = bytearray()
                while len(data)<limit and time.monotonic()<end:
                    chunk=r.read1(min(16384,limit-len(data)))
                    if not chunk:
                        break
                    data.extend(chunk)
                    if not picture and b"</head>" in data[-len(chunk)-8:].lower():
                        break
                return url,bytes(data)
        finally:
            conn.close()
    raise ValueError()


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fields, self.in_title, self.finished = {},False,False

    def handle_starttag(self, tag, attrs):
        if tag=='body':
            self.finished=True
        if self.finished:
            return
        attrs=dict(attrs)
        if tag=='title':
            self.in_title=True
        if tag=='meta':
            field=(attrs.get('property') or attrs.get('name') or '').lower()
            if field in ('og:title','og:description','description','og:image','twitter:image') and attrs.get('content'):
                self.fields.setdefault(field,attrs['content'][:1800])

    def handle_endtag(self, tag):
        if tag=='title':
            self.in_title=False
        if tag=='head':
            self.finished=True

    def handle_data(self, data):
        if self.in_title and not self.finished:
            self.fields.setdefault('title',data[:260])


def _clean(text, size):
    return ' '.join(re.sub(r'[\x00-\x1f\u202a-\u202e\u2066-\u2069]', ' ', str(text)).split())[:size]


def _thumb(data):
    from PIL import Image
    with Image.open(io.BytesIO(data),formats=('JPEG','PNG','WEBP')) as im:
        if im.width*im.height > 5000000:
            return None
        im.thumbnail((176,108))
        rgb=im.convert('RGB')
        for q in (68,45,28):
            out=io.BytesIO()
            rgb.save(out, format="JPEG", optimize=True, quality=q)
            if out.tell()<=3100:
                return base64.b64encode(out.getvalue()).decode('ascii')
            rgb.thumbnail((128,78))
    return None


def attach(payload):
    url=first(payload.get("t"))
    if not url or not _SLOTS.acquire(blocking=False):
        return
    ready=threading.Event()
    result=[]
    end=time.monotonic()+2.6
    def load():
        try:
            final,raw=_fetch(url,False,end)
            parser=Head()
            parser.feed(raw.decode('utf-8','replace'))
            f=parser.fields
            title=_clean(f.get('og:title') or f.get('title',''),96)
            desc=_clean(f.get('og:description') or f.get('description',''),165)
            if not (title or desc):
                return
            result.append(dict(url=url,title=title,description=desc))
            picture=f.get('og:image') or f.get('twitter:image')
            if picture and time.monotonic()<end:
                image=_thumb(_fetch(urljoin(final,picture),True,end)[1])
                if image:
                    result.append(dict(result[0],image=image))
        except Exception:
            pass  # No card is preferable to a failed or blocked delivery.
        finally:
            _SLOTS.release()
            ready.set()
    threading.Thread(target=load,daemon=True).start()
    ready.wait(2.65)
    if result:
        payload['card']=result[-1]


def unpack(payload):
    d=payload.get('card')
    if not isinstance(d,dict) or not d.get('url') or d.get('url')!=first(payload.get('t')):
        return None
    card={'url':d['url'],'title':_clean(d.get('title',''),96),'description':_clean(d.get('description',''),165)}
    img=d.get('image')
    if isinstance(img,str) and len(img)<=4140 and img.startswith('/9j/') and re.fullmatch(r'[A-Za-z0-9+/]+={0,2}',img):
        card['image']=img
    return card
