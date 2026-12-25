'use strict';
/* Звонки друзьям: голос и демонстрация экрана (до 1920×1080, 60 кадров).
   Разговор идёт напрямую между компьютерами (WebRTC, шифрование DTLS-SRTP). Данные для соединения лаунчер
   шифрует ключами компьютеров (сквозное шифрование) — сайт их только передаёт и не может подменить.
   Окно звонка висит поверх любой страницы лаунчера; в чате с другом — полоска «Идёт звонок». */
const CALL = { cur: null };
const CI = {
  camera: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="13" height="12" rx="3"/><path d="m15 10 6-4v12l-6-4"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M5 4h3.5l1.8 4.4-2.3 1.5a11 11 0 0 0 6.1 6.1l1.5-2.3L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4Z"/></svg>',
  hang: '<svg viewBox="0 0 24 24"><path d="M3.2 13.6c4.9-4.2 12.7-4.2 17.6 0l-1.5 2.9-3.6-1.1-.4-2.7a10 10 0 0 0-6.6 0l-.4 2.7-3.6 1.1Z"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  micOff: '<svg viewBox="0 0 24 24"><path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.6 2.5M5 11a7 7 0 0 0 11.2 5.6M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/></svg>',
  screen: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  screenOff: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M9 7.5l6 5M15 7.5l-6 5"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  small: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>',
  head: '<svg viewBox="0 0 24 24"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.8"/></svg>',
  headOff: '<svg viewBox="0 0 24 24"><path d="M4 15v-3a8 8 0 0 1 12.7-6.5M20 12v3"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.8"/><path d="M3 3l18 18"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>',
};
const CALL_ERR = {
  call_offline: 'Друг сейчас не в сети — позвонить можно, когда он в лаунчере', call_busy: 'Друг сейчас разговаривает с кем-то другим',
  call_me_busy: 'Ты уже в звонке', call_old: 'У друга старая версия лаунчера — пусть обновится, и сможете созваниваться',
  e2e_off: 'Не удалось подготовить защищённое соединение — проверь интернет и попробуй ещё раз', e2e_old: 'У друга старая версия лаунчера — пусть обновится',
  update_required: 'Обнови лаунчер, чтобы звонить', call_gone: 'Звонок уже закончился',
};
/* шумоподавление: off — выкл, basic — встроенное, rnn — нейросеть RNNoise (48 кГц, по умолчанию),
   gtcrn — нейросеть GTCRN (давит шум сильнее всех, голос чуть «уже» — 16 кГц) */
const callNs = () => {
  const s = (typeof S !== 'undefined' && S.settings) || {};
  if (['off', 'basic', 'rnn', 'gtcrn'].includes(s.call_ns)) return s.call_ns;
  return s.call_noise === false ? 'off' : 'rnn';
};
/* микрофон из настроек (если его отключили — берём тот, что в Windows по умолчанию) */
const micOpts = id => {
  const s = (typeof S !== 'undefined' && S.settings) || {}, ns = callNs();
  const a = { echoCancellation: true, noiseSuppression: ns === 'basic', autoGainControl: true, channelCount: 1 };
  if (id) a.deviceId = { exact: id };
  else if (id === undefined && s.call_mic) a.deviceId = { ideal: s.call_mic };
  return { audio: a };
};
const NS = { lib: null, wasm: {} };
async function nsNode(ac, kind) {
  NS.lib = NS.lib || await import('./vendor/nsup/index.js');
  const L = NS.lib;
  if (kind === 'gtcrn') {
    NS.wasm.g = NS.wasm.g || await L.loadGtcrn({ url: 'vendor/nsup/gtcrn.wasm' });
    await ac.audioWorklet.addModule('vendor/nsup/gtcrn/workletProcessor.js');
    return new L.GtcrnWorkletNode(ac, { maxChannels: 1, wasmBinary: NS.wasm.g });
  }
  NS.wasm.r = NS.wasm.r || await L.loadRnnoise({ url: 'vendor/nsup/rnnoise.wasm', simdUrl: 'vendor/nsup/rnnoise_simd.wasm' });
  await ac.audioWorklet.addModule('vendor/nsup/rnnoise/workletProcessor.js');
  return new L.RnnoiseWorkletNode(ac, { maxChannels: 1, wasmBinary: NS.wasm.r });
}
/* поток микрофона — уже очищенный нейросетью (если она включена) */
async function micStream(id) {
  const clean = await micCleanStream(id);
  if (!window.InviteStudio) return clean;
  try { return await window.InviteStudio.mic(clean); }
  catch { micStop(clean); throw Error('Audio Studio unavailable'); }
}
async function micCleanStream(id) {
  const raw = await navigator.mediaDevices.getUserMedia(micOpts(id));
  if (window.InviteVoice) {
    const filtered = await window.InviteVoice.open(raw);
    if (filtered) return filtered;
  }
  const ns = callNs();
  if (ns !== 'rnn' && ns !== 'gtcrn') return raw;
  try {
    const ac = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const node = await nsNode(ac, ns), dst = ac.createMediaStreamDestination();
    // один канал до и после нейросети: она чистит только первый канал — иначе голос был бы слышен лишь в левом ухе
    const mono = () => { const g = ac.createGain(); g.channelCount = 1; g.channelCountMode = 'explicit'; g.channelInterpretation = 'speakers'; return g; };
    const inM = mono(), outM = mono();
    ac.createMediaStreamSource(raw).connect(inM);
    inM.connect(node);
    if (ns === 'rnn') {  // RNNoise глушит окончания слов — возвращаем «хвосты» (см. vendor/nsup/tail.js)
      try {
        await ac.audioWorklet.addModule('vendor/nsup/tail.js');
        const tail = new AudioWorkletNode(ac, 'mogg-tail', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] });
        const dly = ac.createDelay(0.1);
        dly.delayTime.value = 992 / 48000;  // столько думает нейросеть (замерено)
        node.connect(tail, 0, 0);
        inM.connect(dly).connect(tail, 0, 1);
        tail.connect(outM);
      } catch (e) { console.warn('tail', e); node.connect(outM); }
    } else node.connect(outM);
    outM.connect(dst);  // один канал → в оба уха
    const out = dst.stream;
    out._raw = raw; out._ac = ac; out._node = node;
    return out;
  } catch (e) {
    console.warn('noise suppression', e);
    return raw;  // не вышло — обычный микрофон, но разговор не ломаем
  }
}
function micStop(s) {
  if (!s) return;
  if (s._studioInput) micStop(s._studioInput);
  s.getTracks().forEach(t => t.stop());
  if (s._raw) s._raw.getTracks().forEach(t => t.stop());
  try { s._node && s._node.destroy && s._node.destroy(); } catch { }
  try { s._ac && s._ac.close(); } catch { }
}
const callOut = () => ((typeof S !== 'undefined' && S.settings) || {}).call_out || '';
const callFmt = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const callFriend = nick => (FR.data && FR.data.friends.find(f => f.nick === nick)) || null;

const callMe = () => FR.nick || (FR.data && FR.data.me && FR.data.me.nick) || 'Я';
const callTitle = c => c.gid ? (c.name || 'Группа') : c.nick;
const callPeerOf = (c, nick) => c && c.peers ? c.peers.get(nick) : null;

/* ------------------------------------------------------------------ начать / ответить
   CALL.cur — текущий звонок: личный (nick) или в группе (gid). У каждого собеседника своё соединение (peers):
   в группе каждый связан с каждым напрямую, данные соединения — со сквозным шифрованием для этого собеседника. */
async function callStart(nick) {
  if (CALL.cur) return CALL.cur.nick === nick && !CALL.cur.gid ? callDockOpen() : toast('Ты уже в звонке', 'Сначала заверши текущий разговор', 'warn');
  const mic = await callMic();
  if (!mic) return;
  CALL.cur = { nick, dir: 'out', state: 'dial', mic, at: Date.now(), peers: new Map(), early: {} };
  callRender();
  const r = await api.call_start(nick);
  const c = CALL.cur;
  if (!c || c.nick !== nick || c.dir !== 'out') {  // пока набирали, игрок уже нажал «Завершить»
    if (r && r.ok) api.call_end(r.id);
    micStop(mic);
    return;
  }
  if (!r || !r.ok) {
    callCleanup();
    return toast('Не получилось позвонить', CALL_ERR[r && r.error] || frErr(r), 'warn');
  }
  Object.assign(c, { id: r.id, ice: r.ice || [], code: r.code || null, state: 'ring' });
  callRing('out');
  callRender();
}

/* звонок в группу: вызов приходит всем участникам в сети; если звонок в группе уже идёт — просто заходим в него */
async function callStartGroup(gid) {
  const g = frGroup(gid);
  if (CALL.cur) return CALL.cur.gid === gid ? callDockOpen() : toast('Ты уже в звонке', 'Сначала заверши текущий разговор', 'warn');
  if (!api.call_group) return toast('Обнови лаунчер', 'Звонки в группы появятся после обновления', 'warn');
  const mic = await callMic();
  if (!mic) return;
  CALL.cur = { gid, name: g ? g.name : 'Группа', dir: 'out', state: 'dial', mic, at: Date.now(), peers: new Map(), early: {} };
  callRender();
  const r = await api.call_group(gid);
  const c = CALL.cur;
  if (!c || c.gid !== gid) { if (r && r.ok) api.call_end(r.id); micStop(mic); return; }
  if (!r || !r.ok) {
    callCleanup();
    return toast('Не получилось позвонить в группу', CALL_ERR[r && r.error] || frErr(r), 'warn');
  }
  Object.assign(c, { id: r.id, ice: r.ice || [], name: r.name || c.name, state: 'live', t0: Date.now() });
  const others = r.members || [];
  others.forEach(n => callAddPeer(c, n));
  if (!others.length) callRing('out'); else SFX.callJoin();  // звонок уже шёл — заходим без гудков
  callRender();
}

async function callAccept() {
  const c = CALL.cur;
  if (!c || c.dir !== 'in' || c.state !== 'ring') return;
  callRing(null);
  c.state = 'connect';
  callRender();
  const mic = await callMic();
  if (CALL.cur !== c) { micStop(mic); return; }
  if (!mic) { api.call_answer(c.id, false); return callCleanup(); }
  c.mic = mic;
  const r = await api.call_answer(c.id, true);
  if (CALL.cur !== c) return;
  if (!r || !r.ok) { callCleanup(); return toast('Звонок уже закончился', r && r.error === 'call_gone' ? 'Ответили на другом компьютере или звонящий положил трубку' : frErr(r), 'warn'); }
  c.ice = r.ice || [];
  if (c.gid) {  // в группе: соединяемся со всеми, кто уже в звонке
    Object.assign(c, { state: 'live', t0: Date.now(), name: r.name || c.name });
    (r.members || []).forEach(n => callAddPeer(c, n));
  } else {
    c.code = r.code || null;
    callAddPeer(c, c.nick, true);  // кому звонили — «вежливый»: при одновременных предложениях уступает
  }
  callRender();
}

function callDecline() {
  const c = CALL.cur;
  if (!c) return;
  if (c.dir === 'in' && c.state === 'ring') api.call_answer(c.id, false);
  else if (c.id) api.call_end(c.id);
  if (c.state === 'live') SFX.callEnd();
  callCleanup();
}

async function callMic() {
  if (!navigator.mediaDevices || !window.RTCPeerConnection) { toast('Звонки недоступны', 'Обнови лаунчер', 'warn'); return null; }
  if (!window.pywebview && !location.search.includes('mic=1')) {  // демо в обычном браузере: тишина вместо микрофона
    const ac = new AudioContext(), d = ac.createMediaStreamDestination();
    return d.stream;
  }
  try { return await micStream(); }
  catch { toast('Нет доступа к микрофону', 'Проверь, что микрофон подключён и разрешён в настройках Windows', 'warn'); return null; }
}

/* ------------------------------------------------------------------ соединения (WebRTC), по одному на собеседника */
function callAddPeer(c, nick, polite) {
  if (c.peers.has(nick)) return c.peers.get(nick);
  // кто уступает при одновременных предложениях: в личном звонке — тот, кому звонили, в группе — по нику
  if (polite === undefined) polite = callMe().toLowerCase() < String(nick).toLowerCase();
  const pc = new RTCPeerConnection({ iceServers: c.ice || [], bundlePolicy: 'max-bundle' });
  const p = { nick, pc, polite, makingOffer: false, ignoreOffer: false, audio: null, video: null, screenOn: false, muted: false, vtx: null, up: false };
  c.peers.set(nick, p);
  window.MoggLink?.join(c, p);
  if (c.mic) c.mic.getTracks().forEach(t => pc.addTrack(t, c.mic));
  if (!(c.meters && c.meters.me) && c.mic) callMeter(c, 'me', c.mic);
  if (c.screen) callShareTo(c, p).catch(() => callScreenStop(c));
  pc.onnegotiationneeded = async () => {
    try {
      p.makingOffer = true;
      await pc.setLocalDescription();
      callSend(c, p, { desc: pc.localDescription.toJSON() });
    } catch (e) { console.warn('offer', e); } finally { p.makingOffer = false; }
  };
  pc.onicecandidate = e => callSend(c, p, { ice: e.candidate ? e.candidate.toJSON() : null });
  pc.ontrack = e => callTrack(c, p, e);
  pc.onconnectionstatechange = () => {
    if (CALL.cur !== c || c.peers.get(nick) !== p) return;
    const s = pc.connectionState;
    if (s === 'connected') {
      p.lost = 0;
      if (!p.up) {
        p.up = true; SFX.callJoin(); callRing(null);
        if (c.screen) callSend(c, p, { screen: true, camera: !!c.camera });
        if (c.muted || c.deaf) callSend(c, p, { mute: !!c.muted, deaf: !!c.deaf });  // зашёл новый — пусть сразу видит мои значки
      }
      if (c.state !== 'live') { c.state = 'live'; c.t0 = Date.now(); }
      callTune(c);
      callRender();
    }
    if (s === 'disconnected') { p.lost = Date.now(); callRender(); }
    if (s === 'failed') {
      if (window.MoggLink?.recover(c, p)) return;
      if (c.gid) { try { pc.restartIce(); } catch { } }
      else { toast('Связь с другом оборвалась', 'Попробуй позвонить ещё раз', 'warn'); callDecline(); }
    }
  };
  pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') callTune(c); };
  const early = (c.early && c.early[nick]) || [];
  if (c.early) delete c.early[nick];
  early.forEach(d => callOnSignal(c, nick, d));
  callTune(c);
  return p;
}

function callDropPeer(c, nick) {
  const p = c.peers.get(nick);
  if (!p) return;
  window.MoggLink?.drop(c, p);
  try { p.pc.close(); } catch { }
  if (p.audio) p.audio.srcObject = null;
  window.InviteStudio?.detach(p);
  if (c.meters) {
    c.meters[nick]?._source?.disconnect();
    delete c.meters[nick];
  }
  c.peers.delete(nick);
  callStreamsChanged();
  if (c.focus === nick) c.focus = null;
  callTune(c);
}

function callSend(c, p, data) {
  if (!c.id || CALL.cur !== c) return;
  api.call_signal(c.id, data, c.gid ? p.nick : null).then(r => {
    if (r && !r.ok && r.error === 'call_gone' && CALL.cur === c && !c.gid) callCleanup();
  });
}
const callSendAll = (c, data) => c.peers.forEach(p => callSend(c, p, data));

async function callOnSignal(c, from, d) {
  let p = c.peers.get(from);
  if (!p) {
    if (c.gid && c.state === 'live') p = callAddPeer(c, from);  // в группе: зашедший уже прислал своё — соединяемся
    else { (c.early = c.early || {})[from] = [...(c.early[from] || []), d]; return; }
  }
  const pc = p.pc;
  try {
    if (d.link) return window.MoggLink?.signal(c, p, d.link);
    if (d.desc) {
      const collision = d.desc.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
      p.ignoreOffer = !p.polite && collision;
      if (p.ignoreOffer) return;
      await pc.setRemoteDescription(d.desc);
      if (d.desc.type === 'offer') {
        await pc.setLocalDescription();
        callSend(c, p, { desc: pc.localDescription.toJSON() });
      }
      // Independent signalling requests can deliver ICE before the SDP answer.
      // During glare discard candidates belonging to the superseded offer.
      for (const candidate of (p.earlyIce || []).splice(0)) {
        if (candidate.usernameFragment && !pc.remoteDescription.sdp.includes('a=ice-ufrag:' + candidate.usernameFragment)) continue;
        try { await pc.addIceCandidate(candidate); } catch { }
      }
    } else if ('ice' in d) {
      if (!pc.remoteDescription) {
        const queue = p.earlyIce ||= [];
        if (d.ice && queue.length < 64) queue.push(d.ice);
        return;
      }
      try { await pc.addIceCandidate(d.ice || null); } catch (e) { if (!p.ignoreOffer) console.warn('ice', e); }
    } else if ('screen' in d) {  // собеседник включил / выключил демонстрацию экрана
      p.screenOn = !!d.screen;
      p.camera = !!d.screen && !!d.camera;
      if (d.screen) { SFX.callScreen(); c.hideScreen = false; }
      callRender();
    } else if ('mute' in d) {  // собеседник выключил микрофон / наушники — значок на его аватарке
      p.muted = !!d.mute;
      p.deaf = !!d.deaf;
      callRender();
    }
  } catch (e) { console.warn('signal', e); }
}

function callStreamsChanged() {
  window.dispatchEvent(new Event('mogg-call-streams'));
}
window.MoggCallStreams = () => {
  const c = CALL.cur;
  if (!c || c.deaf) return [];
  return [...c.peers.values()].filter(p => !p.audio?.muted && p.audio?.volume !== 0 && p.playSource?.active)
    .map(p => ({ stream: p.playSource, name: p.nick }));
};
function callPlayStream(c, p, stream) {
  if (CALL.cur !== c || c.peers.get(p.nick) !== p) return;
  p.playSource = stream;
  p.audio.srcObject = stream;
  p.audio.play().catch(() => {});
  window.InviteStudio?.listen(c, p, stream);
  callStreamsChanged();
}
function callTrack(c, p, e) {
  if (CALL.cur !== c || c.peers.get(p.nick) !== p) return;
  const tr = e.track, st = e.streams[0] || new MediaStream([tr]);
  if (tr.kind === 'audio') {
    if (!p.audio) {
      p.audio = new Audio();
      p.audio.autoplay = true;
      p.audio.onvolumechange = callStreamsChanged;
    }
    p.audio.muted = !!c.deaf;  // наушники выключены — новых собеседников тоже не слышно
    if (callOut() && p.audio.setSinkId) p.audio.setSinkId(callOut()).catch(() => { });  // наушники из настроек
    callPlayStream(c, p, st);
    callMeter(c, p.nick, st);
  } else {
    p.video = new MediaStream([tr]);
    callRender();
  }
}

/* качество: голос — Opus с запасом; экран — до 8 Мбит/с, 60 кадров. Показываю нескольким сразу —
   каждому чуть меньше (всего не больше ~12 Мбит/с отдачи), чтобы хватило домашнего интернета */
async function callTune(c) {
  if (!c || !c.peers) return;
  const n = Math.max(1, c.peers.size);
  const vmax = n <= 1 ? 8_000_000 : Math.max(2_500_000, Math.round(12_000_000 / n));
  for (const p of c.peers.values()) {
    for (const s of p.pc.getSenders()) {
      if (!s.track) continue;
      try {
        const pr = s.getParameters();
        if (!pr.encodings || !pr.encodings.length) pr.encodings = [{}];
        if (s.track.kind === 'video') {
          pr.encodings[0].maxBitrate = vmax;
          pr.encodings[0].maxFramerate = 60;
          pr.encodings[0].scaleResolutionDownBy = 1;
          if (c.camera) {
            pr.encodings[0].maxFramerate = Math.min(30, pr.encodings[0].maxFramerate);
            pr.encodings[0].maxBitrate = Math.min(2_000_000, pr.encodings[0].maxBitrate);
          }
          pr.encodings[0].priority = pr.encodings[0].networkPriority = 'high';  // быстрее набирает полное качество
          pr.degradationPreference = 'maintain-framerate';
        } else {
          pr.encodings[0].maxBitrate = 64_000;
          pr.encodings[0].priority = 'high';
        }
        await s.setParameters(pr);
      } catch { /* старый движок — оставим как есть */ }
    }
  }
}

/* ------------------------------------------------------------------ микрофон и экран */
/* микрофон: выключаю — только микрофон. Если выключены наушники, нажатие на микрофон включает всё обратно */
function callMute() {
  const c = CALL.cur;
  if (!c || !c.mic) return;
  if (c.deaf) return callDeaf();
  callSetMic(c, c.muted);
  SFX.toggle(!c.muted);
  callSendAll(c, { mute: c.muted, deaf: false });
  callRender();
}
function callSetMic(c, on) {
  c.muted = !on;
  c.mic.getAudioTracks().forEach(t => { t.enabled = on; });
}
/* наушники: выключаю — не слышу никого и микрофон тоже выключается; включаю — возвращаются и звук, и микрофон */
function callDeaf() {
  const c = CALL.cur;
  if (!c || !c.mic) return;
  c.deaf = !c.deaf;
  callSetMic(c, !c.deaf);
  for (const p of c.peers.values()) if (p.audio) p.audio.muted = c.deaf;
  callStreamsChanged();
  SFX.toggle(!c.deaf);
  callSendAll(c, { mute: c.muted, deaf: c.deaf });
  callRender();
}

/* быстрые клавиши в звонке (как в Discord): Ctrl+Shift+M — микрофон, Ctrl+Shift+D — наушники */
document.addEventListener('keydown', e => {
  if (!CALL.cur || !CALL.cur.mic || !e.ctrlKey || !e.shiftKey || e.altKey || e.repeat) return;
  const k = e.code;
  if (k !== 'KeyM' && k !== 'KeyD') return;
  e.preventDefault();
  k === 'KeyM' ? callMute() : callDeaf();
});

/* своё окно выбора: мониторы и окна программ с живыми превью */
async function callPicker() {
  if (/Linux|Mac/.test(navigator.platform)) {
    if (/Mac/.test(navigator.platform) && navigator.mediaDevices?.getDisplayMedia) return callScreenGo(null);
    return toast('Демонстрация экрана недоступна', 'В этой версии можно продолжить голосовой звонок.', 'warn');
  }
  if (!api.share_sources) return callScreenGo(null);  // старый лаунчер — сразу системное окно
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${CI.screen}</div>
      <div><h2>Что показать другу</h2><p>Выбери монитор целиком или окно одной программы. Качество — HD, 60 кадров.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="sp-tabs seg" id="spTabs"><button data-t="screen" class="on" type="button">Экраны</button><button data-t="window" type="button">Окна программ</button></div>
    <div class="sp-grid" id="spGrid"><div class="fr-loading"><span class="spinner"></span>Ищу экраны и окна…</div></div>
    <div class="m-actions"><span class="muted small" id="spHint"></span><span class="flex"></span>
      <button class="btn ghost m-x2" type="button">Отмена</button><button class="btn" id="spGo" type="button" disabled>Показать</button></div>`, 'sp-modal');
  const P = { tab: 'screen', pick: null, data: null, alive: true };
  const grid = $('#spGrid', card);
  const render = () => {
    if (!P.data) return;
    const list = P.tab === 'screen' ? P.data.screens : P.data.windows;
    if (!list.length) { grid.innerHTML = `<div class="fr-chat-empty">${P.tab === 'screen' ? 'Экраны не найдены' : 'Открытых окон программ нет'}</div>`; return; }
    const keyOf = it => P.tab === 'screen' ? 's' + it.i : 'w' + it.title;
    grid.innerHTML = list.map(it => `<button type="button" class="sp-item${P.pick && P.pick.k === keyOf(it) ? ' on' : ''}" data-k="${esc(keyOf(it))}">
        <span class="sp-shot">${it.thumb ? `<img src="${it.thumb}" alt="" draggable="false">` : `<i>${it.min ? 'Окно свёрнуто' : 'Нет превью'}</i>`}</span>
        <b>${esc(P.tab === 'screen' ? it.name : it.title)}</b>
        <small>${P.tab === 'screen' ? `${it.w}×${it.h}` : esc(it.app || '')}</small></button>`).join('');
  };
  const load = async () => {
    let r;
    try { r = await api.share_sources(); } catch { r = null; }
    if (!P.alive) return;
    if (!r || !r.ok) { closeModal(); return callScreenGo(null); }  // не вышло — системное окно
    P.data = r;
    if (P.pick && !(P.pick.kind === 'screen' ? r.screens.some(s => 's' + s.i === P.pick.k) : r.windows.some(w => 'w' + w.title === P.pick.k))) P.pick = null;
    render();
    $('#spGo', card).disabled = !P.pick;
  };
  card.querySelectorAll('#spTabs button').forEach(b => b.onclick = () => {
    P.tab = b.dataset.t;
    card.querySelectorAll('#spTabs button').forEach(x => x.classList.toggle('on', x === b));
    render();
  });
  grid.onclick = e => {
    const it = e.target.closest('.sp-item');
    if (!it) return;
    const k = it.dataset.k;
    P.pick = { k, kind: k[0] === 's' ? 'screen' : 'window', key: k[0] === 's' ? +k.slice(1) : k.slice(1) };
    grid.querySelectorAll('.sp-item').forEach(x => x.classList.toggle('on', x === it));
    $('#spGo', card).disabled = false;
    $('#spHint', card).textContent = '';
  };
  grid.ondblclick = e => { if (e.target.closest('.sp-item')) $('#spGo', card).click(); };
  $('.m-x2', card).onclick = closeModal;
  $('#spGo', card).onclick = () => {
    const pick = P.pick;
    if (!pick) return;
    P.alive = false;
    // наше окно закрываем мгновенно (без анимации) и ждём, пока лаунчер перерисуется: под «стоп-кадр»
    // попадёт уже чистый лаунчер, а не закрывающееся окно
    const m = $('#modal');
    m.classList.add('instant');
    closeModal();
    const c = CALL.cur;
    if (c) { c.starting = true; callRender(); }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      callScreenGo(pick);
      setTimeout(() => m.classList.remove('instant'), 300);
    }));
  };
  const open = () => $('#modal').classList.contains('open') && card.contains(grid);
  const timer = setInterval(() => { if (!P.alive || !open()) { P.alive = false; clearInterval(timer); } else load(); }, 3000);  // превью живые
  load();
}

// One outgoing video track per peer. Older clients display a webcam as a regular share.
// Preview stays local until the user confirms the selected device.
function callCamera() {
  const c = CALL.cur;
  if (!c || c.state !== 'live' || c.starting || c.cameraDialog) return;
  if (c.camera) return callScreenStop(c);
  if (c.screen) return toast('Камера', 'Сначала останови показ экрана.', 'info');
  const card = document.createElement('dialog');
  card.id = 'moggCamera';
  card.setAttribute('aria-labelledby', 'cameraHeading');
  card.innerHTML = `<h2 id="cameraHeading">Видеозвонок</h2>
    <p class="muted small">Пока изображение видишь только ты. После включения камера будет видна всем участникам звонка.</p>
    <video muted autoplay playsinline></video>
    <label>Камера<select aria-label="Камера"></select></label>
    <p class="muted small" role="status"></p>
    <div class="m-actions"><button type="button" class="btn ghost" data-cancel>Отмена</button>
    <button type="button" class="btn" data-send disabled>Включить камеру</button></div>`;
  const video = card.querySelector('video'), select = card.querySelector('select');
  const info = card.querySelector('[role=status]'), send = card.querySelector('[data-send]');
  let preview, rev = 0;
  function stopPreview() {
    preview?.getTracks().forEach(t => t.stop());
    video.srcObject = preview = null;
    send.disabled = true;
  }
  function cancel() {
    ++rev;
    stopPreview();
    c.cameraDialog = null;
    if (card.open) card.close();
    card.remove();
  }
  async function load(id) {
    const mine = ++rev;
    stopPreview();
    info.textContent = 'Подключаю камеру…';
    select.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        deviceId: id ? {exact:id} : undefined,
        width: {ideal:1280, max:1920}, height: {ideal:720, max:1080}, frameRate: {ideal:30,max:30}
      }});
      if (mine !== rev || CALL.cur !== c) return stream.getTracks().forEach(t => t.stop());
      preview = video.srcObject = stream;
      const tr = stream.getVideoTracks()[0];
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (mine !== rev) return;
      const current = tr.getSettings().deviceId;
      const cameras = devices.filter(d => d.kind === 'videoinput');
      if (!cameras.length) cameras.push({deviceId:current,label:tr.label});
      select.replaceChildren(...cameras.map((d,i) => new Option(d.label || ('Камера ' + (i+1)), d.deviceId, false, current === d.deviceId)));
      tr.onended = () => {
        if (preview === stream) { stopPreview(); info.textContent = 'Камера отключена. Выбери другую.'; }
      };
      if (tr.readyState !== 'live') return tr.onended();
      send.disabled = false;
      info.textContent = 'Предпросмотр · микрофон остаётся в текущем режиме';
    } catch {
      if (mine !== rev) return;
      stopPreview();
      info.textContent = 'Нет доступа к камере. Проверь подключение и разрешения в системе.';
    } finally { if (mine === rev) select.disabled = false; }
  }
  select.onchange = () => load(select.value);
  send.onclick = async () => {
    const stream = preview;
    if (!stream || CALL.cur !== c || c.screen || c.starting || c.state !== 'live') return cancel();
    preview = null;
    cancel();
    await callVideoPublish(c, stream, true);
  };
  card.oncancel = e => { e.preventDefault(); cancel(); };
  card.querySelector('[data-cancel]').onclick = cancel;
  c.cameraDialog = {cancel};
  document.body.append(card);
  card.showModal();
  load();
}

async function callScreen() {
  const c = CALL.cur;
  if (!c || c.state !== 'live' || c.starting || c.cameraDialog) return;
  if (c.camera) return toast('Показ экрана', 'Сначала выключи камеру.', 'info');
  if (c.screen) return callScreenStop(c);
  callPicker();
}

async function callScreenGo(pick) {
  const c = CALL.cur;
  if (!c || c.state !== 'live' || c.screen) { if (c) { c.starting = false; callRender(); } return; }
  let s;
  c.starting = true;
  try {
    if (pick && api.share_arm) await api.share_arm(pick.kind, pick.key);  // окно выбора движка выберем сами, под «стоп-кадром»
    if (CALL.cur !== c || c.screen) return;
    s = await callCaptureScreen(c, pick);
  } catch (e) {
    if (CALL.cur === c && !['NotAllowedError', 'AbortError'].includes(e?.name))
      toast('Не удалось показать экран', 'Проверь системные разрешения. Звонок продолжится.', 'warn');
    return;
  } finally {
    c.starting = false;
    if (CALL.cur === c) callRender();
  }
  if (!s) return;
  if (api.share_bar_hide) api.share_bar_hide();  // плашку «предоставляет доступ к экрану» прячем — остановить можно в окне звонка
  if (CALL.cur !== c) { s.getTracks().forEach(t => t.stop()); return; }
  return callVideoPublish(c, s, false);
}
async function callCaptureScreen(c, pick) {
  const s = await navigator.mediaDevices.getDisplayMedia({
    video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 60, max: 60 },
      displaySurface: pick ? (pick.kind === 'screen' ? 'monitor' : 'window') : undefined },
    audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', monitorTypeSurfaces: 'include' });
  const tr = s.getVideoTracks()[0];
  if (!tr) { s.getTracks().forEach(t => t.stop()); return; }
  tr.contentHint = 'motion';  // игра и движение: держим плавность
  try { await tr.applyConstraints({ frameRate: { ideal: 60, max: 60 }, width: { max: 1920 }, height: { max: 1080 } }); } catch { }
  return s;
}
async function callVideoPublish(c, s, camera) {
  const tr = s.getVideoTracks()[0];
  if (CALL.cur !== c || c.screen || c.state !== 'live' || tr?.readyState !== 'live') {
    s.getTracks().forEach(t => t.stop());
    return;
  }
  c.camera = camera;
  c.hideScreen = false;
  c.screen = s;
  callRender();
  tr.onended = () => { if (c.screen === s) callScreenStop(c); };  // «Прекратить показ» от Windows / браузера
  try {
    await Promise.all([...c.peers.values()].map(p => callShareTo(c, p)));
  } catch {
    if (CALL.cur === c && c.screen === s) {
      await callScreenStop(c);
      toast('Не удалось передать видео', 'Голосовой звонок продолжается.', 'warn');
    }
    return;
  }
  if (CALL.cur !== c || c.screen !== s) return;
  callTune(c);
  callSendAll(c, { screen: true, camera });
  SFX.callScreen();
  callRender();
}

/* показать мой экран одному собеседнику (в его соединении) */
async function callShareTo(c, p) {
  const tr = c.screen && c.screen.getVideoTracks()[0];
  if (!tr) return;
  // собеседник уже показывал экран — используем ту же видеодорожку в обратную сторону (без лишней перестройки)
  p.vtx = p.vtx || p.pc.getTransceivers().find(t => t.mid !== null && t.receiver.track && t.receiver.track.kind === 'video' && !t.sender.track) || null;
  if (p.vtx) {
    if (p.vtx.direction !== 'sendrecv') p.vtx.direction = 'sendrecv';
    await p.vtx.sender.replaceTrack(tr);
    // Keep stream identity stable across camera ↔ screen. replaceTrack alone
    // updates the existing receiver without a second, racing SDP negotiation.
  } else {
    // Both sides can turn on video at once. A sender created with addTrack
    // can join the incoming video m-line during rollback of a colliding offer.
    // addTransceiver would leave a separate, unnegotiated outbound track.
    const sender = p.pc.addTrack(tr, c.screen);
    p.vtx = p.pc.getTransceivers().find(t => t.sender === sender);
    try {  // аппаратное кодирование (H.264 на видеокарте) — меньше нагрузка, пока идёт игра
      const caps = RTCRtpSender.getCapabilities && RTCRtpSender.getCapabilities('video');
      if (caps && p.vtx.setCodecPreferences) {
        const rank = x => /h264/i.test(x.mimeType) ? 0 : /vp9/i.test(x.mimeType) ? 1 : /vp8/i.test(x.mimeType) ? 2 : 3;
        p.vtx.setCodecPreferences([...caps.codecs].sort((a, b) => rank(a) - rank(b)));
      }
    } catch { }
  }
}

async function callScreenStop(c) {
  const s = c.screen;
  c.screen = null;
  c.camera = false;
  if (s) s.getTracks().forEach(t => t.stop());
  await Promise.allSettled([...c.peers.values()].map(p => p.vtx?.sender.replaceTrack(null)));
  if (CALL.cur !== c || c.screen) return;
  callSendAll(c, { screen: false });
  callRender();
}

/* ------------------------------------------------------------------ кто говорит (подсветка аватарки) */
function callMeter(c, who, stream) {
  try {
    c.actx = c.actx || new AudioContext();
    const src = c.actx.createMediaStreamSource(stream), an = c.actx.createAnalyser();
    c.meters?.[who]?._source?.disconnect();
    an._source = src;
    an.fftSize = 512;
    src.connect(an);
    (c.meters = c.meters || {})[who] = an;
  } catch { }
}
function callMeterTick() {
  const c = CALL.cur;
  if (!c || !c.meters) return;
  const buf = new Uint8Array(256);
  for (const [who, an] of Object.entries(c.meters)) {
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += (v - 128) * (v - 128);
    const lvl = Math.min(1, Math.sqrt(sum / buf.length) / 28);
    const p = who === 'me' ? null : c.peers.get(who), muted = who === 'me' ? c.muted : !!(p && p.muted);
    document.querySelectorAll(`.call-ava[data-who="${CSS.escape(who)}"]`).forEach(el => {
      el.style.setProperty('--lvl', muted ? 0 : lvl.toFixed(2));
      el.classList.toggle('talk', !muted && lvl > .12);
    });
  }
}

/* ------------------------------------------------------------------ звуки ожидания */
function callRing(kind) {
  clearInterval(CALL.ringT);
  CALL.ringT = null;
  if (!kind) return;
  SFX.sink(callOut());
  const play = kind === 'out' ? () => SFX.ringOut() : () => { if (!frDnd()) SFX.ringIn(); };
  play();
  CALL.ringT = setInterval(play, kind === 'out' ? 3200 : 2400);
  if (kind === 'out' && CALL.cur && CALL.cur.gid) {  // в группе гудим, пока не зайдёт первый (не дольше 35 с)
    const c = CALL.cur;
    setTimeout(() => { if (CALL.cur === c && !c.peers.size) callRing(null); }, 35000);
  }
}

function callCleanup() {
  const c = CALL.cur;
  callRing(null);
  if (c) {
    c.cameraDialog?.cancel();
    if (c.peers) for (const nick of [...c.peers.keys()]) callDropPeer(c, nick);
    micStop(c.mic);
    if (c.screen) c.screen.getTracks().forEach(t => t.stop());
    try { c.actx && c.actx.close(); } catch { }
  }
  CALL.cur = null;
  callStreamsChanged();
  CALL.badge = {};
  callRender();
  if (typeof frChatHead === 'function') frCallBar();
}

H.share_auto = d => {  // не вышло выбрать самим — открыто обычное окно Windows
  if (d && !d.ok) toast('Выбери, что показать', 'Открылось окно Windows — выбери в нём экран или окно и нажми «Поделиться»', 'info', 6000);
};

/* ------------------------------------------------------------------ события с сайта */
H.call_ring = ev => {
  if (!ev || !ev.id) return;
  if (CALL.cur) return;  // уже разговариваем — сервер ответит звонящему «занят»
  const dnd = typeof frDnd === 'function' && frDnd();
  if (dnd && callDndMode() === 'decline') {  // «Не беспокоить» + «не принимать звонки»: отклоняем сами, тихо сообщаем
    api.call_answer(ev.id, false);
    const who = ev.gid ? `${ev.nick || 'Кто-то'} звал в звонок группы «${ev.name || 'Группа'}»` : `${ev.nick} звонил`;
    toast('Пропущенный звонок', `${who} — у тебя «Не беспокоить»`, 'info', 9000,
      { label: 'Перезвонить', fn: () => ev.gid ? callStartGroup(ev.gid) : callStart(ev.nick) });
    return;
  }
  CALL.cur = { id: ev.id, nick: ev.nick, avatar: ev.avatar, gid: ev.gid || null, name: ev.name || '', dir: 'in', state: 'ring',
    at: Date.now(), peers: new Map(), early: {}, quiet: dnd };
  callRing('in');
  callRender();
};
H.call_accepted = ev => {  // личный звонок: друг взял трубку
  const c = CALL.cur;
  if (!c || c.id !== ev.id || c.dir !== 'out' || c.gid) return;
  callRing(null);
  c.state = 'connect';
  callAddPeer(c, c.nick, false);
  callRender();
};
H.call_joined = ev => {  // в группе: кто-то зашёл в звонок
  const c = CALL.cur;
  if (!c || c.id !== ev.id || !c.gid || c.state !== 'live' || !ev.nick) return;
  callRing(null);
  callAddPeer(c, ev.nick);
  callRender();
};
H.call_left = ev => {
  const c = CALL.cur;
  if (!c || c.id !== ev.id || !ev.nick || !c.peers.has(ev.nick)) return;
  callDropPeer(c, ev.nick);
  SFX.close();
  callRender();
};
H.call_signal = ev => {
  const c = CALL.cur;
  if (c && c.id === ev.id && ev.data) callOnSignal(c, ev.from || c.nick, ev.data);
};
H.call_ended = ev => {
  const c = CALL.cur;
  if (!c || c.id !== ev.id) return;
  const who = callTitle(c);
  if (c.gid) {
    if (c.state === 'live') { SFX.callEnd(); toast('Звонок в группе закончился', who, 'info', 3500); }
    else if (ev.reason === 'missed') toast(`Пропущенный звонок в группе «${who}»`, c.nick ? `звонил ${c.nick}` : '', 'info', 6000, { label: 'Зайти', fn: () => callStartGroup(c.gid) });
    return callCleanup();
  }
  const why = {
    declined: [`${who} сейчас не может ответить`, 'Звонок отклонён'], missed: [c.dir === 'in' ? `Пропущенный звонок от ${who}` : `${who} не ответил`, ''],
    cancel: [c.dir === 'in' ? `Пропущенный звонок от ${who}` : '', ''], elsewhere: ['', ''], busy: [`${who} сейчас занят`, ''] }[ev.reason];
  if (c.state === 'live' || c.state === 'connect') { SFX.callEnd(); toast('Звонок завершён', c.t0 ? `${who} · ${callFmt((Date.now() - c.t0) / 1000)}` : who, 'info', 3500); }
  else if (why && why[0]) toast(why[0], why[1], 'info', 6000, c.dir === 'in' ? { label: 'Перезвонить', fn: () => callStart(c.nick) } : null);
  callCleanup();
};

/* ------------------------------------------------------------------ окно звонка */
/* значок на аватарке: выключен микрофон или наушники */
const callState = o => o && o.deaf ? 'deaf' : o && o.muted ? 'mic' : '';
/* значок «выпрыгивает» только когда микрофон/наушники только что выключили — при перерисовке окна он стоит на месте */
CALL.badge = {};
function callBadge(st, who) {
  const prev = CALL.badge[who];
  CALL.badge[who] = st;
  if (!st) return '';
  return `<span class="call-badge ${st}${prev !== st ? ' pop' : ''}" title="${st === 'deaf' ? 'Выключены наушники и микрофон' : 'Выключен микрофон'}">${st === 'deaf' ? CI.headOff : CI.micOff}</span>`;
}
function callAvatar(nick, url, who, cls = '', st = '') {
  const f = callFriend(nick);
  const html = frAvatar(nick || '?', 'big' + (f ? frFrame(f) : ''), url !== undefined ? url : f && f.avatar);
  return `<span class="call-ava ${cls}" data-who="${esc(who)}" title="${esc(nick)}"><span class="call-wave"></span><span class="call-wave w2"></span><span class="call-wave w3"></span>${html}${callBadge(st, who)}</span>`;
}
// Смена редакции у друга не должна пересоздавать видео, аудио или панель звонка.
function callSyncPlanets() {
  for (const avatar of $$('#callDock .call-ava[data-who] > .fr-ava')) {
    const show = frInviteOnline(callFriend(avatar.parentElement.dataset.who));
    const planet = avatar.querySelector('.fr-planet');
    if (show === !!planet) continue;
    avatar.classList.toggle('invite-online', show);
    if (show) avatar.insertAdjacentHTML('beforeend', FR_PLANET);
    else planet.remove();
  }
}
function callGroupAva(c, cls = '') {
  const g = c.gid && frGroup(c.gid);
  return `<span class="call-ava ${cls}" data-who="grp">${g ? frGroupAva(g) : frAvatar(callTitle(c), 'big')}</span>`;
}

function callDockOpen() {
  const c = CALL.cur;
  if (c && c.mini) { c.mini = false; callRender(); }
  const d = $('#callDock');
  if (d) { d.classList.add('pulse'); setTimeout(() => d.classList.remove('pulse'), 600); }
}

/* демонстрации, которые сейчас идут: моя и всех, кто показывает */
function callShares(c) {
  const list = [];
  for (const p of c.peers.values()) if (p.screenOn && p.video) list.push({ k: p.nick, name: p.nick + (p.camera ? " · Камера" : ""), stream: p.video });
  if (c.screen && (list.length || c.camera)) list.unshift({ k: 'me', name: c.camera ? 'Твоя камера' : 'Твой экран', stream: c.screen });
  return list;
}

const TILE_MAX = 4;  // больше четырёх — последняя плитка «…», остальные выбираются в полоске снизу

function callRender() {
  let dock = $('#callDock');
  const c = CALL.cur;
  const here = (c && c.id) || '';  // сообщаем сайту, в каком мы звонке: «потерявшийся» звонок он завершит сам
  if (here !== CALL.here && api && api.call_here) { CALL.here = here; api.call_here(here); }
  if (!c) {
    if (dock) { dock.classList.add('bye'); setTimeout(() => dock.remove(), 260); dock.id = ''; }
    clearInterval(CALL.tick); CALL.tick = null;
    frCallBar();
    return;
  }
  if (!dock) {
    dock = document.createElement('div');
    dock.id = 'callDock';
    dock.className = 'call-dock glass';
    document.body.append(dock);
    dock.addEventListener('click', callDockClick);
  }
  const meAva = (FR.data && FR.data.me && FR.data.me.avatar) || null;
  const ringing = c.state === 'ring' || c.state === 'dial';
  const all = callShares(c);
  if (c.focus && !all.some(s => s.k === c.focus)) c.focus = null;
  const shares = c.hideScreen ? [] : all;
  let shown = c.focus ? shares.filter(s => s.k === c.focus) : shares.slice(0, TILE_MAX);
  const more = !c.focus && shares.length > TILE_MAX ? shares.length - (TILE_MAX - 1) : 0;
  if (more) shown = shares.slice(0, TILE_MAX - 1);
  const strip = shares.length > TILE_MAX || (c.focus && shares.length > 1);
  const screenOn = shown.length > 0;
  const mini = !!c.mini && !(c.dir === 'in' && ringing);  // входящий звонок не сворачиваем — его надо увидеть
  const peers = [...c.peers.values()];
  const key = [!!c.camera, c.screen?.id, !!window.MoggCaptions, window.MoggCaptions?.active(), c.state, c.dir, !!c.quiet, c.muted, c.deaf, !!c.starting, !!c.screen, c.hideScreen, mini, c.code, c.big, !!c.big && !screenOn, meAva, c.avatar, c.name,
    shown.map(s => s.k + s.stream.id + s.name).join(), more, strip && shares.map(s => s.k).join(), all.length,
    peers.map(p => p.nick + (p.muted ? 'm' : '') + (p.deaf ? 'd' : '') + (p.lost ? 'l' : '') + (p.up ? 'u' : '')).join()].join('|');
  dock.classList.toggle('in', c.dir === 'in' && ringing);
  dock.classList.toggle('quiet', !!(c.quiet && c.dir === 'in' && ringing));  // «не беспокоить»: без вибрации аватарки
  dock.classList.toggle('mini', mini);
  dock.classList.toggle('big', screenOn && !mini);
  dock.classList.toggle('dual', (shown.length + (more ? 1 : 0)) >= 2 && !mini);
  dock.classList.toggle('quad', (shown.length + (more ? 1 : 0)) >= 3 && !mini);  // сетка 2×2
  dock.classList.toggle('striped', !!strip && screenOn && !mini);
  const full = !!(c.big && !mini && !(c.dir === 'in' && ringing));
  const room = full && !screenOn;  // на весь экран без демонстраций — большие карточки участников
  dock.classList.toggle('full', full);
  dock.classList.toggle('room', room);
  dock.classList.toggle('group', !!c.gid);
  const tb = document.querySelector('.titlebar');  // во весь экран — сразу под строкой заголовка окна
  if (tb) document.documentElement.style.setProperty('--tbh', Math.round(tb.getBoundingClientRect().bottom) + 'px');
  const pb = document.querySelector('.playbar');  // окно звонка — над нижней панелью с кнопкой «Играть»
  if (pb) document.documentElement.style.setProperty('--pbh', Math.round(innerHeight - pb.getBoundingClientRect().top) + 'px');
  if (dock.dataset.k !== key) {
    dock.dataset.k = key;
    const lost = !c.gid && peers.some(p => p.lost);
    const status = c.dir === 'in' && ringing ? (c.gid ? `${c.nick || 'Тебя'} зовёт в звонок` : 'Звонит тебе') + (c.quiet ? ' · без звука' : '') : c.state === 'dial' ? 'Набираю…'
      : c.state === 'ring' ? 'Вызов…' : c.state === 'connect' ? 'Соединяю…' : lost ? 'Связь прерывается…' : '';
    const title = esc(callTitle(c));
    const hasRemote = all.some(s => s.k !== 'me');
    if (mini) {  // свёрнутый звонок: аватарка, время, микрофон, положить трубку, развернуть
      dock.innerHTML = `<div class="call-minirow">
          ${c.gid ? callGroupAva(c) : callAvatar(c.nick, c.avatar, c.nick, ringing ? 'shake' : '', callState(peers[0]))}
          <div class="call-info"><b>${title}</b><span class="call-st" id="callSt">${esc(status)}</span></div>
          ${hasRemote ? `<span class="call-live-tag" title="Входящее видео">${CI.camera}</span>` : ''}
          ${c.camera ? `<button class="call-b sm on" data-a="camera" title="Выключить камеру">${CI.camera}</button>` : ''}
          <button class="call-b sm${c.muted ? ' off' : ''}" data-a="mute" title="${c.muted ? 'Включить микрофон' : 'Выключить микрофон'} (Ctrl+Shift+M)">${c.muted ? CI.micOff : CI.mic}</button>
          <button class="call-b sm${c.deaf ? ' off' : ''}" data-a="deaf" title="${c.deaf ? 'Включить звук и микрофон' : 'Выключить звук (никого не слышно) и микрофон'} (Ctrl+Shift+D)">${c.deaf ? CI.headOff : CI.head}</button>
          <button class="call-b sm no" data-a="hang" title="${c.gid ? 'Выйти из звонка' : 'Завершить звонок'}">${CI.hang}</button>
          <button class="call-fold" data-a="unfold" title="Развернуть звонок">${CI.up}<span>Развернуть</span></button></div>`;
      if (!CALL.tick) CALL.tick = setInterval(callTickUi, 250);
      callTickUi(); frCallBar();
      return;
    }
    const tileHtml = s => `<div class="call-tile" data-a="tile" data-w="${esc(s.k)}" title="${shares.length > 1 ? (c.focus ? 'Нажми ещё раз — показать все видео' : 'Нажми — показать только это видео') : ''}">
        <video autoplay playsinline muted></video>
        <span class="call-tag"><i></i>${esc(s.name)}<em class="call-tq" data-q="${esc(s.k)}"></em></span></div>`;
    // кто в звонке: я и собеседники (в группе — все, кто зашёл)
    const avas = c.gid
      ? (ringing ? callGroupAva(c, c.dir === 'in' ? 'shake' : '')
        : `<div class="call-crowd">${callAvatar(callMe(), meAva, 'me', ringing ? 'shake' : '', callState(c))}${peers.slice(0, 7).map(p => callAvatar(p.nick, undefined, p.nick, p.up ? '' : 'wait', callState(p))).join('')}${peers.length > 7 ? `<span class="call-crowd-more">+${peers.length - 7}</span>` : ''}</div>`)
      : `<div class="call-avas${ringing ? ' ringing' : ''}">${callAvatar(callMe(), meAva, 'me', c.dir === 'out' && ringing ? 'shake' : '', callState(c))}
          <span class="call-link"><i></i><i></i><i></i></span>${callAvatar(c.nick, c.avatar, c.nick, c.dir === 'in' && ringing ? 'shake' : '', callState(peers[0]))}</div>`;
    // на весь экран без демонстраций: карточка на каждого участника (аватарка, ник, значок микрофона/наушников)
    const rtile = (nick, url, who, cls, st, note) => `<div class="call-rtile${cls ? ' ' + cls : ''}">${callAvatar(nick, url, who, cls, st)}
        <b>${esc(nick)}</b><span>${esc(note || '')}</span></div>`;  // подпись есть всегда — карточки ровные
    // показываю экран — вместо своей аватарки моя демонстрация
    const meTile = c.screen ? `<div class="call-rtile shot" data-w="me"><video autoplay playsinline muted></video>
        <span class="call-tag"><i></i>${c.camera ? "Твоя камера" : "Твой экран"}<em class="call-tq" data-q="me"></em></span>${callAvatar(callMe(), meAva, 'me', '', callState(c))}</div>`
      : rtile(callMe(), meAva, 'me', c.dir === 'out' && ringing && !c.gid ? 'shake' : '', callState(c), '');
    const roomHtml = !room ? '' : `<div class="call-room n${Math.min(9, 1 + (c.gid ? peers.length : 1))}${c.screen ? ' shot' : ''}">
        ${meTile}
        ${c.gid ? peers.map(p => rtile(p.nick, undefined, p.nick, p.up ? '' : 'wait', callState(p), p.up ? '' : 'подключается…')).join('')
          : rtile(c.nick, c.avatar, c.nick, ringing ? 'shake' : '', callState(peers[0]), ringing ? 'вызов…' : c.state === 'connect' ? 'соединяю…' : '')}
        ${c.gid && !peers.length ? '<div class="call-rtile empty"><b>Ждём остальных…</b><span>Вызов отправлен всем в сети</span></div>' : ''}</div>`;
    const sizeBtn = !screenOn && !(c.dir === 'in' && ringing)
      ? `<button class="call-fold" data-a="big" title="${c.big ? 'Обычный размер' : 'На весь экран'}">${c.big ? CI.small : CI.full}<span>${c.big ? 'Обычный размер' : 'На весь экран'}</span></button>` : '';
    dock.innerHTML = `
      <div class="call-head"><span class="call-head-t">${CI.lock}<span>${c.gid ? 'Звонок в группе' : 'Звонок'}</span></span><span class="flex"></span>
        ${sizeBtn}${c.dir === 'in' && ringing ? '' : `<button class="call-fold" data-a="fold" title="Свернуть звонок в маленькую плашку">${CI.down}<span>Свернуть</span></button>`}</div>
      ${roomHtml}
      ${screenOn ? `<div class="call-screen call-stage n${shown.length + (more ? 1 : 0)}${shares.length > 1 ? ' multi' : ''}${c.focus ? ' focused' : ''}" data-a="stage">
        ${shown.map(tileHtml).join('')}
        ${more ? `<div class="call-tile call-more" data-a="strip" title="Остальные видео — выбери в полоске снизу"><b>…</b><span>ещё ${more}</span></div>` : ''}
        <div class="call-sbar"><span class="flex"></span>
          <button class="call-fold dark" data-a="hidescreen" title="Убрать экраны (звонок продолжится)">${CI.down}<span>Свернуть видео</span></button>
          <button class="call-fold dark" data-a="big" title="${c.big ? 'Обычный размер' : 'На весь экран'}">${c.big ? CI.small : CI.full}<span>${c.big ? 'Обычный размер' : 'На весь экран'}</span></button></div></div>
        ${strip ? `<div class="call-strip">${shares.map(s => `<button type="button" class="call-chip${c.focus === s.k ? ' on' : ''}" data-a="pick" data-w="${esc(s.k)}">
            <video autoplay playsinline muted></video><span><i></i>${esc(s.name)}</span></button>`).join('')}
            ${c.focus ? '<button type="button" class="call-chip all" data-a="stage"><b>Все видео</b></button>' : ''}</div>` : ''}` : ''}
      <div class="call-top">
        ${room ? '' : avas}
        <div class="call-info">
          <b>${title}</b>
          <span class="call-st" id="callSt">${esc(status)}</span>
          ${c.gid && c.state === 'live' ? `<span class="call-st call-n">${peers.length ? `в звонке: ${peers.length + 1}` : 'ждём остальных…'}</span>` : ''}
          ${c.code ? `<button type="button" class="call-sec" data-a="code" title="Сквозное шифрование — нажми, чтобы сверить код с другом">${CI.lock}<span>Защищено · ${esc(c.code.slice(0, 5))}</span></button>`
            : c.gid ? `<span class="call-sec" title="Голос и экран идут напрямую между участниками и зашифрованы">${CI.lock}<span>Защищено</span></span>` : ''}
        </div>
      </div>
      ${c.starting && !c.screen ? `<div class="call-mine starting"><span class="spinner"></span><span>Запускаю показ экрана…</span></div>` : ''}
      ${c.screen || (all.length && c.hideScreen) ? `<div class="call-mine">${c.camera ? CI.camera : CI.screen}
        <span>${c.camera ? 'Камера включена' : c.screen ? 'Ты показываешь экран' : 'Видео скрыто'}</span>
        ${all.length && c.hideScreen ? '<button class="btn sm" data-a="showscreen">Смотреть</button>' : ''}
        ${c.screen && !c.hideScreen ? `<button class="btn ghost sm" data-a="${c.camera ? 'camera' : 'screen'}">Остановить</button>` : ''}</div>` : ''}
      <div class="call-btns">
        ${c.dir === 'in' && ringing
          ? `<button class="call-b no" data-a="decline" title="Отклонить">${CI.hang}</button><button class="call-b yes" data-a="accept" title="Ответить">${CI.phone}</button>`
          : `<button class="call-b${c.muted ? ' off' : ''}" data-a="mute" title="${c.muted ? 'Включить микрофон' : 'Выключить микрофон'} (Ctrl+Shift+M)">${c.muted ? CI.micOff : CI.mic}</button>
             <button class="call-b${c.deaf ? ' off' : ''}" data-a="deaf" title="${c.deaf ? 'Включить звук и микрофон' : 'Выключить звук (никого не слышно) и микрофон'} (Ctrl+Shift+D)">${c.deaf ? CI.headOff : CI.head}</button>
             <button class="call-b${c.camera ? ' on' : ''}" data-a="camera" title="${c.camera ? 'Выключить камеру' : 'Выбрать и включить камеру'}"${c.state !== 'live' || c.starting || (c.screen && !c.camera) ? ' disabled' : ''}>${CI.camera}</button>
             ${window.MoggCaptions && c.state === 'live' ? `<button class="call-b${window.MoggCaptions.active() ? ' on' : ''}" data-a="captions" title="Субтитры" aria-pressed="${!!window.MoggCaptions.active()}">CC</button>` : ''}
             <button class="call-b${c.screen && !c.camera ? ' on' : ''}" data-a="screen" title="${c.screen ? 'Остановить показ экрана' : 'Показать экран (монитор или окно)'}"${c.state !== 'live' || c.camera || c.starting ? ' disabled' : ''}>${c.screen && !c.camera ? CI.screenOff : CI.screen}</button>
             <button class="call-b" data-a="chat" title="Открыть чат">${CI.chat}</button>
             <button class="call-b no" data-a="hang" title="${c.gid ? 'Выйти из звонка' : 'Завершить звонок'}">${CI.hang}</button>`}
      </div>`;
    const streamOf = k => (all.find(s => s.k === k) || {}).stream || null;
    dock.querySelectorAll('.call-tile[data-w] video, .call-chip[data-w] video').forEach(v => { v.srcObject = streamOf(v.parentNode.dataset.w); });
    const myShot = dock.querySelector('.call-rtile.shot video');
    if (myShot) myShot.srcObject = c.screen;
    const qm = dock.querySelector('.call-tq[data-q="me"]'), st = c.screen && c.screen.getVideoTracks()[0] && c.screen.getVideoTracks()[0].getSettings();
    if (qm && st) qm.textContent = callQualityText(st.width, st.height, st.frameRate);
  }
  callSyncPlanets();
  if (!CALL.tick) CALL.tick = setInterval(callTickUi, 250);
  callTickUi();
  frCallBar();
}

function callTickUi() {
  const c = CALL.cur;
  if (!c) return;
  callMeterTick();
  if (c.state === 'live' && c.t0) {
    const t = callFmt((Date.now() - c.t0) / 1000), st = $('#callSt');
    if (st && st.textContent !== t && !(!c.gid && [...c.peers.values()].some(p => p.lost))) st.textContent = t;
    const bt = $('#frCallT');
    if (bt && bt.textContent !== t) bt.textContent = t;
  }
  if (c.state === 'live' && Date.now() - (c.qAt || 0) > 1000 && document.querySelector('#callDock .call-tq')) { c.qAt = Date.now(); callQuality(c); }
}

function callQualityText(width, height, fps) {
  return [width && height ? width + '×' + height : '', Number.isFinite(fps) ? Math.round(fps) + ' FPS' : ''].filter(Boolean).join(' · ');
}
async function callQuality(c) {
  for (const p of c.peers.values()) {
    const q = document.querySelector(`#callDock .call-tq[data-q="${CSS.escape(p.nick)}"]`);
    if (!q || !p.video) continue;
    try {
      const st = await p.pc.getStats();
      st.forEach(r => {
        if (r.type === 'inbound-rtp' && r.kind === 'video' && r.frameWidth) {
          const t = callQualityText(r.frameWidth, r.frameHeight, r.framesPerSecond);
          if (q.textContent !== t) q.textContent = t;
        }
      });
    } catch { }
  }
}

function callDockClick(e) {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const c = CALL.cur;
  const a = b.dataset.a;
  if (a === 'tile' || a === 'stage' || a === 'pick') {
    // несколько демонстраций: клик по одной (или по ней в полоске) — только она; ещё раз или по пустому месту — все
    if (!c || callShares(c).length < 2) return;
    c.focus = a === 'stage' ? null : c.focus === b.dataset.w && a === 'tile' ? null : b.dataset.w;
    return callRender();
  }
  ({
    accept: callAccept, decline: callDecline, hang: callDecline, mute: callMute, deaf: callDeaf, screen: callScreen,
    camera: callCamera, captions: () => window.MoggCaptions?.toggle(),
    chat: () => { if (c) { go('friends'); c.gid ? frOpenGroup(c.gid) : frOpenChat(c.nick); } },
    code: () => c && c.code && callCodeModal(c.nick, c.code),
    big: () => { if (c) { c.big = !c.big; callRender(); } },
    fold: () => { if (c) { c.mini = true; c.big = false; callRender(); } },
    unfold: () => { if (c) { c.mini = false; callRender(); } },
    hidescreen: () => { if (c) { c.hideScreen = true; c.big = false; callRender(); } },
    showscreen: () => { if (c) { c.hideScreen = false; c.mini = false; callRender(); } },
    strip: () => { const s = $('#callDock .call-strip'); if (s) { s.classList.add('pulse'); setTimeout(() => s.classList.remove('pulse'), 700); } },
  }[a] || (() => { }))();
}

/* код безопасности: одинаковые цифры у обоих — значит, между вами никого нет */
function callCodeModal(nick, code) {
  if (!code) return;
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${CI.lock}</div>
      <div><h2>Сквозное шифрование</h2><p>Переписку и звонки с ${esc(nick)} видите и слышите только вы двое: ключи шифрования
        хранятся на ваших компьютерах, сервер передаёт только шифр и прочитать его не может.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="e2e-code">${code.split(' ').map(g => `<span>${esc(g)}</span>`).join('')}</div>
    <p class="muted small e2e-hint">Сверь код с другом голосом или при встрече: если цифры у вас одинаковые — разговор никто не подслушивает.
      Код меняется, только если кто-то из вас зашёл в лаунчер на новом компьютере.</p>
    <div class="m-actions"><span class="flex"></span><button class="btn m-x2">Понятно</button></div>`);
  $('.m-x2', card).onclick = closeModal;
}

/* ------------------------------------------------------------------ настройки: микрофон и наушники */
const CS = { mic: [], out: [], test: null, raf: 0 };

async function csDevices(unlock, changed = false) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  const seq = CS.seq = (CS.seq || 0) + 1;
  let list = await navigator.mediaDevices.enumerateDevices();
  // названия устройств видны, только когда микрофон разрешён — разрешение у лаунчера есть, спрашиваем один раз
  if (unlock && list.some(d => d.kind === 'audioinput' && !d.label)) {
    try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); } catch { }
    list = await navigator.mediaDevices.enumerateDevices();
  }
  const pick = kind => {
    const all = list.filter(d => d.kind === kind);
    const def = all.find(d => d.deviceId === 'default');
    const defName = def && def.label ? def.label.replace(/^(По умолчанию|Default|За замовчуванням)\s*[-–—]\s*/i, '') : '';
    return [{ id: '', name: 'Как в Windows', sub: defName }]
      .concat(all.filter(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, name: d.label || (kind === 'audioinput' ? `Микрофон ${i + 1}` : `Устройство ${i + 1}`) })));
  };
  if (CS.seq !== seq) return;
  const before = [CS.mic, CS.out];
  CS.mic = pick('audioinput');
  CS.out = pick('audiooutput');
  const hidden = list.some(d => d.kind === 'audioinput' && !d.label) || !list.some(d => d.deviceId);
  if (!hidden || !window.pywebview?.api?.call_endpoints) {
    csNotice(before, changed, hidden);
    CS.native = null;
  } else CS.opaque = true;
  csRender();
}

function csRender() {
  const s = S.settings || {};
  csPick('#csMic', CS.mic, s.call_mic || '', id => csSelect('call_mic', id));
  csPick('#csOut', CS.out, s.call_out || '', id => csSelect('call_out', id));
  const hint = $('#csOutHint');
  if (hint) hint.textContent = HTMLMediaElement.prototype.setSinkId ? '' : 'Выбор устройства вывода появится после обновления Windows';
  const seg = $('#csNs'), ns = callNs();
  if (seg) {
    seg.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.ns === ns);
      b.onclick = () => {
        saveSetting({ call_ns: b.dataset.ns }, true);
        csRender();
        csApplyMic();
        if (CS.test) csMicTest(true);
      };
    });
    $('#csNsHint').textContent = {
      off: 'Микрофон как есть — без обработки.',
      basic: 'Встроенное шумоподавление Windows-движка: убирает ровный гул.',
      rnn: 'Нейросеть RNNoise: убирает клавиатуру, мышку, вентилятор и шум улицы, голос — в полном качестве. Рекомендуем.',
      gtcrn: 'Нейросеть GTCRN: давит шум сильнее всех, даже громкий. Голос звучит чуть «уже», как в телефоне.',
    }[ns];
  }
}

const csName = (list, id) => { const d = list.find(x => x.id === id); return d ? d.name + (d.sub ? ` (${d.sub})` : '') : ''; };

/* выпадающий список в стиле лаунчера */
function csPick(sel, list, value, onPick) {
  const box = $(sel);
  if (!box) return;
  const cur = list.find(d => d.id === value) || list[0] || { name: '—' };
  box.innerHTML = `<button type="button" class="md-pick-btn cs-btn"><b>${esc(cur.name)}${cur.sub ? `<small>${esc(cur.sub)}</small>` : ''}</b>
    <svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg></button>`;
  box.querySelector('button').onclick = e => {
    e.stopPropagation();
    const open = box.querySelector('.md-pick-menu');
    document.querySelectorAll('.cs-pick .md-pick-menu').forEach(m => m.remove());
    document.querySelectorAll('.cs-btn.on').forEach(b => b.classList.remove('on'));
    if (open) return;
    const m = document.createElement('div');
    m.className = 'md-pick-menu glass cs-menu';
    m.innerHTML = list.map(d => `<button type="button" class="md-pick-item${d.id === value ? ' on' : ''}" data-id="${esc(d.id)}">
      <span>${esc(d.name)}${d.sub ? `<small>${esc(d.sub)}</small>` : ''}</span>${d.id === value ? '<i>✓</i>' : ''}</button>`).join('');
    box.append(m);
    box.querySelector('.cs-btn').classList.add('on');
    requestAnimationFrame(() => m.classList.add('open'));
    m.onclick = ev => {
      const it = ev.target.closest('.md-pick-item');
      if (!it) return;
      m.remove();
      onPick(it.dataset.id);
      csRender();
    };
  };
}
document.addEventListener('click', e => {
  if (e.target.closest('.cs-pick')) return;
  document.querySelectorAll('.cs-pick .md-pick-menu').forEach(m => m.remove());
  document.querySelectorAll('.cs-btn.on').forEach(b => b.classList.remove('on'));
});

/* сменили микрофон во время разговора — меняем на лету, без перезвона */
let csSwitching = Promise.resolve();
function csApplyMic(id) {
  csSwitching = csSwitching.then(() => csMicSwitch(id)).catch(() => false);
  return csSwitching;
}
async function csMicSwitch(id) {
  const c = CALL.cur;
  if (!c || !c.peers || !c.mic) return true;
  let s;
  const replaced = [], prev = c.mic;
  try {
    s = await micStream(id);
    if (CALL.cur !== c || c.mic !== prev) throw Error();
    const tr = s.getAudioTracks()[0];
    tr.enabled = false;
    for (const p of c.peers.values()) {
      const sender = p.pc.getSenders().find(x => x.track && x.track.kind === 'audio');
      if (sender) {
        const old = sender.track;
        await sender.replaceTrack(tr);
        replaced.push([sender, old]);
      }
    }
    if (CALL.cur !== c || c.mic !== prev) throw Error();
    tr.enabled = !(c.muted || c.deaf);
    c.mic = s;
    micStop(prev);
    callMeter(c, 'me', s);
    return true;
  } catch {
    await Promise.allSettled(replaced.map(([sender, old]) => sender.replaceTrack(old)));
    micStop(s);
    toast('Этот микрофон недоступен', 'Выбери другой', 'warn');
    return false;
  }
}

/* проверка микрофона: полоска показывает громкость (10 секунд или до повторного нажатия) */
async function csMicTest(restart) {
  const btn = $('#csMicTest'), meter = $('#csMeter');
  if (CS.test) {
    micStop(CS.test.s);
    try { CS.test.ac.close(); } catch { }
    clearTimeout(CS.test.t); cancelAnimationFrame(CS.raf);
    CS.test = null;
    if (btn) btn.textContent = 'Проверить микрофон';
    if (meter) meter.classList.remove('on'), meter.style.setProperty('--l', 0);
    if (!restart) return;
  }
  let s;
  try { s = await micStream(); } catch { return toast('Нет доступа к микрофону', 'Проверь, что он подключён и разрешён в настройках Windows', 'warn'); }
  const ac = new AudioContext(), an = ac.createAnalyser();
  an.fftSize = 512;
  const src = ac.createMediaStreamSource(s);
  src.connect(an);
  if ($('#csSelf') && $('#csSelf').checked) {  // слышать себя: так тебя услышит друг (уже с шумоподавлением)
    try { if (ac.setSinkId && callOut()) await ac.setSinkId(callOut()); } catch { }
    src.connect(ac.destination);
  }
  CS.test = { s, ac, t: setTimeout(() => csMicTest(), 15000) };
  if (btn) btn.textContent = 'Скажи что-нибудь…';
  if (meter) meter.classList.add('on');
  const buf = new Uint8Array(256);
  const tick = () => {
    if (!CS.test) return;
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += (v - 128) * (v - 128);
    if (meter) meter.style.setProperty('--l', Math.min(1, Math.sqrt(sum / buf.length) / 30).toFixed(3));
    CS.raf = requestAnimationFrame(tick);
  };
  tick();
}

async function csSelect(key, id) {
  const mic = key === 'call_mic', list = mic ? CS.mic : CS.out;
  if (!list.some(d => d.id === id)) return false;
  if (mic) {
    if (!await csApplyMic(id)) return false;
  } else {
    const changed = [];
    try {
      for (const p of CALL.cur?.peers?.values() || []) {
        if (!p.audio) continue;
        const old = p.audio.sinkId || '';
        await p.audio.setSinkId(id);
        changed.push([p.audio, old]);
      }
      SFX.sink(id);
    } catch {
      await Promise.allSettled(changed.map(([audio, old]) => audio.setSinkId(old)));
      toast('Не удалось переключить звук', csName(list, id), 'warn');
      return false;
    }
  }
  saveSetting({ [key]: id }, true);
  if (CS.test) await csMicTest(true);
  csRender();
  return true;
}

async function csNativeWatch() {
  // WebView2 can hide all labels on a fresh localhost origin. Never open a mic to poll.
  if (CS.opaque !== true || CS.nativeBusy || !window.pywebview?.api?.call_endpoints) return;
  CS.nativeBusy = true;
  try {
    const now = await window.pywebview.api.call_endpoints();
    if (!CS.opaque || !Array.isArray(now)) return;
    if (CS.native) csNotice(CS.native, true, true, now);
    CS.native = now;
  } catch {} finally { CS.nativeBusy = false; }
}

function csNotice(before, changed, hidden, nativeList) {
  const prev = CS.opaque;
  CS.opaque = hidden;
  const rows = CS.pending ||= new Map();
  const fields = ['call_mic', 'call_out'];
  let dirty = false;
  for (const [i, list] of (nativeList || [CS.mic, CS.out]).entries()) {
    for (const [k, d] of rows) {
      if (d.key === fields[i] && !list.some(x => x.id === d.id)) { rows.delete(k); dirty = true; }
    }
    if (!nativeList && (!changed || prev !== false || hidden || !before[i].length)) continue;
    if (i && !HTMLMediaElement.prototype.setSinkId) continue;
    for (const d of list) {
      if (!d.id || before[i].some(x => x.id === d.id) || d.id === S.settings?.[fields[i]]) continue;
      rows.set(i + ':' + d.id, { ...d, key: fields[i], native: !!nativeList });
      dirty = true;
    }
  }
  if (!dirty) return;
  CS.notice?.remove();
  clearTimeout(CS.noticeTimer);
  if (!rows.size) return;
  const panel = CS.notice = document.createElement('aside');
  panel.className = 'cs-notice';
  panel.setAttribute('aria-live', 'polite');
  const labels = ({
    en: ['Switch call devices?', 'Microphone', 'Output', 'Switch', 'Keep current'],
    uk: ['Перемкнути пристрої для дзвінків?', 'Мікрофон', 'Звук', 'Перемкнути', 'Залишити як є'],
  })[document.documentElement.lang] || ['Переключить звук в звонках?', 'Микрофон', 'Звук', 'Переключить', 'Оставить как есть'];
  const heading = document.createElement('strong');
  heading.textContent = labels[0];
  panel.append(heading);
  const choices = [];
  for (const d of rows.values()) {
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = !choices.some(x => x.d.key === d.key);
    const i = fields.indexOf(d.key);
    const icon = document.createElement('span');
    icon.innerHTML = i ? CI.head : CI.mic;
    const name = document.createElement('span');
    name.textContent = d.name;
    const type = document.createElement('small');
    type.textContent = labels[i+1];
    name.prepend(type);
    label.append(check, icon, name);
    panel.append(label);
    choices.push({check, d});
    check.onchange = () => {
      if (check.checked) for (const x of choices) if (x.d.key === d.key && x.d !== d) x.check.checked = false;
      accept.disabled = !choices.some(x => x.check.checked);
    };
  }
  const accept = document.createElement('button'), skip = document.createElement('button');
  accept.type = skip.type = 'button';
  accept.textContent = labels[3];
  skip.textContent = labels[4];
  const dismiss = () => {
    if (CS.notice !== panel) return;
    clearTimeout(CS.noticeTimer);
    CS.notice = null;
    rows.clear();
    panel.remove();
  };
  skip.onclick = dismiss;
  accept.onclick = async () => {
    dismiss();
    if (choices.some(x => x.d.native)) await csDevices(true).catch(() => {});
    for (const {check, d} of choices) if (check.checked) {
      if (!d.native) { await csSelect(d.key, d.id); continue; }
      const current = d.key === 'call_mic' ? CS.mic : CS.out;
      const matches = current.filter(x => x.id && (x.name === d.name || x.name.startsWith(d.name + ' (')));
      if (matches.length === 1) await csSelect(d.key, matches[0].id);
      else toast('Выбери устройство вручную', 'Настройки → Звонки', 'warn');
    }
  };
  panel.onkeydown = e => { if (e.key === 'Escape') dismiss(); };
  panel.append(accept, skip);
  document.body.append(panel);
  CS.noticeTimer = setTimeout(dismiss, 45000);
}

function csInit() {
  if (!$('#callSet')) return;
  $('#csMicTest').onclick = () => csMicTest();
  $('#csSelf').onchange = () => { if (CS.test) csMicTest(true); };
  $('#csOutTest').onclick = () => { SFX.sink(callOut()); SFX.callJoin(); };
  if (navigator.mediaDevices) {
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => csDevices(false, true).catch(() => {}), 400);
    };
    navigator.mediaDevices.addEventListener?.('devicechange', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    csDevices(false).then(csNativeWatch).catch(() => {});
    window.addEventListener('pywebviewready', csNativeWatch, {once:true});
    if (/Win/.test(navigator.platform)) setInterval(csNativeWatch, 1600);
  }
  document.addEventListener('page', e => {
    if (e.detail === 'settings') csDevices(true).catch(() => {});
    else if (CS.test) csMicTest();
  });
  SFX.sink(callOut());
  csDndRender();
  $$('#csDnd button').forEach(b => b.onclick = () => {
    S.settings.call_dnd = b.dataset.dnd;
    api.save_settings({ call_dnd: b.dataset.dnd });
    csDndRender();
  });
}
const callDndMode = () => (S.settings && S.settings.call_dnd) === 'decline' ? 'decline' : 'quiet';
function csDndRender() {
  const m = callDndMode();
  $$('#csDnd button').forEach(b => b.classList.toggle('on', b.dataset.dnd === m));
  const h = $('#csDndHint');
  if (h) h.textContent = m === 'decline'
    ? 'Звонок сразу отклонится, а ты увидишь тихое уведомление, кто звонил. Статус меняется в «Друзьях» — нажми на свой статус.'
    : 'Звонок придёт, но без мелодии и вибрации аватарки. Статус меняется в «Друзьях» — нажми на свой статус.';
}
setTimeout(csInit, 0);

/* полоска в открытом чате с тем, с кем идёт звонок */
function frCallBar() {
  const box = document.querySelector('.fr-chatbox');
  if (!box) return;
  const c = CALL.cur, ch = FR.chat;
  const mine = c && ch && (ch.gid ? c.gid === ch.gid : !c.gid && ch.nick === c.nick);
  // в группе идёт звонок, а я не в нём — можно присоединиться
  const room = !mine && ch && ch.gid && (frGroup(ch.gid) || {}).call;
  let bar = $('#frCallBar');
  if (!mine && !room) { if (bar) bar.remove(); return; }
  const txt = room ? `Идёт звонок · в звонке: ${room.n}` : c.state === 'live' ? (c.gid ? 'Ты в звонке группы' : 'Идёт звонок')
    : c.dir === 'in' && c.state === 'ring' ? (c.gid ? `${c.nick || 'Тебя'} зовёт в звонок` : `${c.nick} звонит тебе`) : 'Вызов…';
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'frCallBar';
    bar.className = 'fr-callbar';
    box.querySelector('.fr-chat-head').after(bar);
    bar.addEventListener('click', e => {
      const a = e.target.closest('[data-a]'), cc = FR.chat;
      if (a && a.dataset.a === 'hang') callDecline();
      else if (a && a.dataset.a === 'accept') callAccept();
      else if (a && a.dataset.a === 'join' && cc && cc.gid) callStartGroup(cc.gid);
      else if (CALL.cur) callDockOpen();
    });
  }
  const k = txt + (c ? c.state : '') + (room ? 'r' : '');
  if (bar.dataset.k === k) return;
  bar.dataset.k = k;
  bar.innerHTML = `<i class="fr-callbar-dot"></i>${CI.phone}<b>${esc(txt)}</b>${room ? '' : '<span id="frCallT"></span>'}<span class="flex"></span>
    ${room ? `<button class="btn sm" data-a="join">Присоединиться</button>` : `
    ${c.dir === 'in' && c.state === 'ring' ? `<button class="btn sm" data-a="accept">Ответить</button>` : ''}
    <button class="btn danger sm" data-a="hang">${c.state === 'live' ? (c.gid ? 'Выйти' : 'Завершить') : 'Отклонить'}</button>`}`;
}
