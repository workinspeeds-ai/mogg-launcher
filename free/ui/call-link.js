/* Mogg voice redundancy. Only callSend (our encrypted signaling channel) carries keys.
   WebRTC retains the primary high-quality stream, mute, output device and screen sharing. */
(() => {
  'use strict';
  const api = (action, data) => window.pywebview.api.call_link(action, data || {});
  const encoded = bytes => btoa(String.fromCharCode(...bytes));
  const size = 640;  // 40ms at 16 kHz. Independent blocks allow immediate recovery after a gap.
  const steps = [7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,
    88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,
    724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,
    4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,
    18500,20350,22385,24623,27086,29794,32767];
  const shift = [-1,-1,-1,-1,2,4,6,8];
  const sample = n => Math.max(-32768, Math.min(32767, n | 0));
  function adpcm(record, frame) {
    const b = record ? new Uint8Array(324) : Uint8Array.from(atob(frame), s => s.charCodeAt(0));
    if (b.length !== 324) throw Error('frame');
    const view = new DataView(b.buffer), pcm = record ? frame : new Float32Array(size);
    if (record && !pcm.some(Boolean)) { b[3] = 1; return encoded(b); }
    if (!record && b[3] === 1) return pcm;
    if (record) { view.setInt16(0, sample(pcm[0] * 32768)); b[2] = 38; }
    let val = view.getInt16(0), idx = Math.min(88, b[2]);
    for (let i = 0; i < size; i++) {
      const k = 4 + (i >> 1), offset = (i & 1) * 4, step = steps[idx];
      let code = (b[k] >> offset) & 15;
      if (record) {
        const d = sample(pcm[i] * 32768) - val;
        code = (d < 0 ? 8 : 0) | Math.min(7, Math.floor(4 * Math.abs(d) / step));
        b[k] |= code << offset;
      }
      const mag = code & 7;
      val = sample(val + ((code & 8) ? -1 : 1) * (((2 * mag + 1) * step) >> 3));
      idx = Math.max(0, Math.min(88, idx + shift[mag]));
      if (!record) pcm[i] = val / 32768;
    }
    return record ? encoded(b) : pcm;
  }

  class Playout {
    constructor() {
      this.frames = new Map();
      this.jitter = 0;
      this.max = this.next = this.lastAt = 0;
      this.pos = size;
    }
    add(n, audio, now) {
      if (!Number.isSafeInteger(n) || n < this.next || this.frames.has(n)) return;
      if (n > this.max) {
        if (this.lastAt) {
          const variation = Math.abs(now - this.lastAt - 40 * (n - this.max));
          this.jitter += (Math.min(120, variation) - this.jitter) / 12;
        }
        this.max = n;
        this.lastAt = now;
      }
      this.frames.set(n, adpcm(false, audio));
      for (const k of this.frames.keys()) if (k < this.max - 6) this.frames.delete(k);
    }
    read() {
      if (this.pos >= size) {
        this.pos = 0;
        const depth = 1 + Math.min(3, Math.floor(this.jitter / 16));
        if (!this.next || this.next < this.max - depth - 2) {
          if (this.frames.size <= depth) { this.pos = size; return null; }
          this.next = this.max - depth;
        }
        const block = this.frames.get(this.next);
        this.frames.delete(this.next++);
        if (block) {
          this.block = block;
          this.gaps = 0;
        } else if (this.block && !this.gaps++) {
          // Conceal a single lost 40 ms block with a soft decay.
          this.block = this.block.map((v, i) => v * (1 - i / size));
        } else {
          this.block = null;
          this.pos = size;
          this.next = 0;
          this.frames.clear();
        }
      }
      return this.block ? this.block[this.pos++] : null;
    }
  }

  const sessions = new Map();
  const valid = s => sessions.get(s.p) === s;
  function report(s, extra) {
    window.MoggLinkSettings?.report(s.p, extra);
  }
  function stop(s, notify = false) {
    if (!valid(s)) return;
    sessions.delete(s.p);
    clearInterval(s.watch);
    if (s.id) api('close', { id: s.id }).catch(() => {});
    if (s.p.audio && s.dest && (s.p.playSource || s.p.audio.srcObject) === s.dest.stream) {
      playStream(s, s.original);
    }
    if (s.silent) s.silent.srcObject = null;
    if (s.ac) s.ac.close().catch(() => {});
    if (notify && s.sent) callSend(s.c, s.p, {link: {v: 1, end: true}});
    report(s, null);
  }

  async function exchange(s, frame) {
    if (s.busy || !valid(s)) return;
    s.busy = true;
    try {
      const data = await api('exchange', {id: s.id, audio: adpcm(true, frame)});
      if (!valid(s)) return;
      if (!data?.ok || data.full) {
        stop(s, true);
        if (data?.full) window.MoggLinkSettings?.exhausted();
        return;
      }
      const now = performance.now();
      for (const [seq, block] of data.frames) s.buffer.add(seq, block, now);
      if (now - s.reported > 700) {
        s.reported = now;
        report(s, {paths: data.paths, used: data.used, receiving: now - s.buffer.lastAt < 400, backup: s.mix > .5});
      }
    } catch { stop(s, true); }
    finally { s.busy = false; }
  }

  function playStream(s, stream) {
    if (typeof callPlayStream === 'function') return callPlayStream(s.c, s.p, stream);
    s.p.audio.srcObject = stream;
    s.p.audio.play().catch(() => {});
  }
  function attach(s) {
    const {ac, c, p} = s;
    if (c.mic && s.mic !== c.mic) {
      s.source?.disconnect();
      s.mic = c.mic;
      s.source = ac.createMediaStreamSource(c.mic);
      s.source.connect(s.capture);
    }
    const source = p.playSource || p.audio?.srcObject;
    if (source && source !== s.dest.stream) {
      s.original = source;
      s.silent.srcObject = s.original;
      s.silent.play().catch(() => {});
      s.remote?.disconnect();
      s.remote = ac.createMediaStreamSource(s.original);
      s.remote.connect(s.render);
      playStream(s, s.dest.stream);
    }
  }

  async function quality(s) {
    if (!valid(s)) return;
    const {pc} = s.p;
    const now = performance.now();
    if (s.ac.state !== 'running' || now - s.lastTick > 2200 ||
        now - (s.buffer.lastAt || s.started) > 16000) return stop(s, true);
    attach(s);
    if (!s.remote || s.checking) return;
    s.checking = true;
    try {
      for (const stat of (await pc.getStats()).values()) {
        if (stat.type !== 'inbound-rtp' || stat.kind !== 'audio') continue;
        const received = stat.packetsReceived - (s.received || 0);
        const lost = stat.packetsLost - (s.lost || 0);
        s.received = stat.packetsReceived;
        s.lost = stat.packetsLost;
        if ((lost > 0 && lost / (received + lost) > .04) || stat.jitter > .075 || received === 0)
          s.degradedUntil = now + 2400;
      }
    } catch {} finally { s.checking = false; }
  }

  async function start(s) {
    const {c, p} = s;
    const args = {cid: c.id, nick: p.nick, tx: s.tx, rx: s.rx, ...s.config};
    const result = await api('open', args);
    if (!result?.ok) return stop(s, true);
    if (!valid(s)) return api('close', {id: result.id});
    s.id = result.id;
    s.tx = s.rx = null;
    const ac = s.ac = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'});
    await ac.resume();
    if (!valid(s)) return;
    s.started = s.lastTick = performance.now();
    s.buffer = new Playout();
    s.reported = s.degradedUntil = s.mix = 0;
    s.silent = new Audio();
    s.silent.muted = true;
    s.dest = ac.createMediaStreamDestination();
    // ScriptProcessor also runs in desktop WebViews without AudioWorklet on file URLs.
    s.capture = ac.createScriptProcessor(1024, 1, 1);
    let at = 0, sum = 0, samples = 0;
    const frame = new Float32Array(size);
    s.capture.onaudioprocess = e => {
      s.lastTick = performance.now();
      const input = e.inputBuffer.getChannelData(0);
      const muted = c.muted || c.deaf || !s.mic?.getAudioTracks()[0]?.enabled;
      if (muted) { frame.fill(0); sum = 0; }
      for (const v of input) {
        if (!muted) sum += v;
        if (++samples < 3) continue;
        frame[at++] = sum / 3;
        sum = samples = 0;
        if (at === size) { exchange(s, frame); at = 0; }
      }
    };
    s.capture.connect(ac.destination);  // zero-valued output, no local microphone monitor
    s.render = ac.createScriptProcessor(1024, 1, 1);
    let cursor = 0, last = 0, next = null;
    s.render.onaudioprocess = e => {
      const input = e.inputBuffer.getChannelData(0), out = e.outputBuffer.getChannelData(0);
      const backup = p.pc.connectionState !== 'connected' || performance.now() < s.degradedUntil;
      for (let i = 0; i < out.length; i++) {
        if (cursor === 0) { last = next || 0; next = s.buffer.read(); }
        const v = next === null ? null : last + (next - last) * (cursor + 1) / 3;
        cursor = (cursor + 1) % 3;
        const use = backup && v !== null;
        s.mix = Math.max(0, Math.min(1, s.mix + (use ? .002 : -.002)));
        out[i] = c.deaf || p.muted ? 0 : input[i] * (1 - s.mix) + (v || 0) * s.mix;
      }
    };
    s.render.connect(s.dest);
    attach(s);
    s.watch = setInterval(() => quality(s).catch(() => stop(s, true)), 350);
  }

  function negotiate(s) {
    if (!valid(s) || s.opening || !s.ready || (!s.config && !s.rx)) return;
    if (!s.sent) {
      s.sent = true;
      s.tx = encoded(crypto.getRandomValues(new Uint8Array(32)));
      callSend(s.c, s.p, {link: {v: 1, key: s.tx}});
    }
    if (!s.rx) return;
    s.opening = true;
    start(s).catch(() => stop(s, true));
  }
  window.MoggLink = {
    join(c, p) {
      if (!window.pywebview?.api?.call_link) return;
      const s = {c, p};
      sessions.set(p, s);
      Promise.resolve(window.MoggLinkSettings?.config(c)).catch(() => null).then(cfg => {
        s.ready = true;
        s.config = cfg;
        negotiate(s);
      });
    },
    signal(c, p, link) {
      const s = sessions.get(p);
      if (!s || s.c !== c || link?.v !== 1) return;
      if (link.end) return stop(s);
      if (!s.opening && typeof link.key === 'string' && /^[a-zA-Z0-9+/]{43}=$/.test(link.key)) {
        s.rx = link.key;
        negotiate(s);
      }
    },
    drop(c, p) {
      const s = sessions.get(p);
      if (s?.c === c) stop(s);
    },
    recover(c, p) {
      const s = sessions.get(p);
      if (!s?.buffer?.lastAt || performance.now() - s.buffer.lastAt > 800 || !s.remote) return false;
      try { p.pc.restartIce(); } catch {}
      return true;
    },
    disable() {
      for (const s of sessions.values()) if (s.config) stop(s, true);
    }
  };
})();
