'use strict';
/* Страница «Серверы»: список, опрос (онлайн/пинг/описание), добавление и вход в один клик. */
const SRV = { cache: {}, timer: null };
const SRV_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#1f2430"/><path d="M32 14 16 23v18l16 9 16-9V23z" fill="none" stroke="#6b7280" stroke-width="3"/><path d="m16 23 16 9 16-9M32 32v18" fill="none" stroke="#6b7280" stroke-width="3"/></svg>');
const TRASH = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

function motdHtml(segs) {
  if (!segs || !segs.length) return '<span style="color:#888">—</span>';
  return segs.map(s => `<span class="${s.bold ? 'b ' : ''}${s.italic ? 'i ' : ''}${s.underline ? 'u ' : ''}${s.strike ? 's' : ''}" style="color:${/^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#AAAAAA'}">${esc(s.text)}</span>`).join('');
}
/* ответ сервера — чужие данные: иконка только PNG, числа только числа (иначе сервер мог бы вставить свой код в лаунчер) */
const srvIcon = r => r && typeof r.favicon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(r.favicon) ? r.favicon : SRV_ICON;
const srvNum = v => Math.max(0, Math.floor(Number(v) || 0));
const pingQ = ms => ms < 60 ? 5 : ms < 120 ? 4 : ms < 220 ? 3 : ms < 450 ? 2 : 1;

function suggestVersion(serverVersion) {
  const rel = S.data.versions.filter(v => v.type === 'release').map(v => v.id);
  const found = (serverVersion || '').match(/\b(1\.\d+(?:\.\d+)?|2\d\.\d+(?:\.\d+)?)\b/g) || [];
  const exact = rel.find(r => found.includes(r));
  if (exact) return exact;
  for (const m of (serverVersion || '').matchAll(/\b(1\.\d+)\.x\b/g)) {
    const r = rel.find(x => x === m[1] || x.startsWith(m[1] + '.'));
    if (r) return r;
  }
  return null;
}

function renderServers() {
  const list = $('#srvList'), items = S.settings.servers || [];
  if (!items.length) {
    setHTML(list, `<div class="srv-empty"><div class="big">🌍</div><h3>Пока ни одного сервера</h3>
      <p>Добавь любимые серверы — лаунчер покажет онлайн и пинг, а заходить можно будет в один клик.</p>
      <button class="btn" style="margin-top:16px" onclick="addServerModal()">+ Добавить сервер</button></div>`);
    return;
  }
  const cards = items.map((s, i) => {
    const r = SRV.cache[s.address];
    const st = !r ? 'loading' : r.online ? '' : 'off';
    return `<div class="srv-card glass ${st}" style="animation-delay:${i * .05}s" data-i="${i}">
      <img class="srv-icon" src="${esc(srvIcon(r))}" alt="">
      <div class="srv-main">
        <div class="srv-top"><b>${esc(s.name)}</b><span class="srv-addr">${esc(s.address)}</span>
          ${r && r.online && r.version ? `<span class="srv-ver" title="${esc(r.version)}">${esc(r.version)}</span>` : ''}</div>
        <div class="srv-motd">${!r ? 'Опрашиваю сервер…' : r.online ? motdHtml(r.motd) : `<span style="color:#f87171">${esc(r.error || 'офлайн')}</span>`}</div>
      </div>
      <div class="srv-side">
        <div class="srv-online" title="${r && r.sample ? esc(r.sample.map(n => n.replace(/§./g, '')).join('\n')) : ''}"><i></i>${r && r.online ? `${srvNum(r.players).toLocaleString('ru')} / ${srvNum(r.max).toLocaleString('ru')}` : r ? 'офлайн' : '…'}</div>
        <div class="srv-ping">${r && r.online ? `<span class="bars q${pingQ(srvNum(r.ping))}"><i></i><i></i><i></i><i></i><i></i></span>${srvNum(r.ping)} мс` : ''}</div>
      </div>
      <div class="srv-actions"><button class="btn srv-play">Играть</button><button class="icon-btn srv-del" title="Удалить">${TRASH}</button></div>
    </div>`;
  });
  // тот же список серверов — обновляем только карточки, где что-то поменялось (пинг, онлайн), остальные не трогаем
  const old = [...list.children];
  if (old.length === cards.length && old.every((c, i) => c.dataset.i === String(i) && c.__html !== undefined)) {
    cards.forEach((h, i) => {
      if (old[i].__html === h) return;
      const t = document.createElement('template'); t.innerHTML = h.trim();
      const card = t.content.firstElementChild; card.__html = h;
      old[i].replaceWith(card);
    });
    list.__html = undefined;
    return;
  }
  list.innerHTML = cards.join('');
  list.__html = undefined;
  [...list.children].forEach((c, i) => { c.__html = cards[i]; });
}
// один обработчик на весь список: карточки перерисовываются после опроса, а клик не теряется
$('#srvList').addEventListener('click', e => {
  const card = e.target.closest('.srv-card[data-i]');
  if (!card) return;
  const items = S.settings.servers || [], s = items[+card.dataset.i];
  if (!s) return;
  if (e.target.closest('.srv-play')) playOnServer(s);
  else if (e.target.closest('.srv-del')) {
    api.servers_set(items.filter(x => x !== s)).then(v => { S.settings.servers = v; renderServers(); });
    toast('Сервер удалён', s.name, 'info', 2500);
  }
});

async function pingAll() {
  const items = S.settings.servers || [];
  await Promise.all(items.map(async s => {
    try { SRV.cache[s.address] = await api.server_ping(s.address); } catch { SRV.cache[s.address] = { online: false, error: 'ошибка' }; }
  }));
  if ($('#page-servers').classList.contains('active')) renderServers();
}

function addServerModal() {
  const card = openModal(`
    <div class="m-head"><div class="m-icon ok"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/></svg></div>
      <div><h2>Новый сервер</h2><p>Вставь адрес сервера — например <b>mc.example.ru</b> или <b>123.45.67.89:25565</b>.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-form">
      <label>Адрес<input id="nsAddr" placeholder="play.server.ru" spellcheck="false"></label>
      <label>Название<input id="nsName" placeholder="Как подписать сервер" spellcheck="false"></label>
      <div class="m-preview" id="nsPrev"></div>
    </div>
    <div class="m-actions"><button class="btn ghost" id="nsTest">Проверить</button><span class="flex"></span>
      <button class="btn ghost m-x2">Отмена</button><button class="btn" id="nsOk">Добавить</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  const test = async () => {
    const a = $('#nsAddr').value.trim(); if (!a) return;
    $('#nsPrev').innerHTML = '<div class="muted"><span class="spinner"></span>Опрашиваю сервер…</div>';
    const r = await api.server_ping(a); SRV.cache[a] = r;
    $('#nsPrev').innerHTML = r.online
      ? `<div class="srv-card glass" style="animation:none"><img class="srv-icon" src="${esc(srvIcon(r))}"><div class="srv-main"><div class="srv-motd">${motdHtml(r.motd)}</div></div>
         <div class="srv-side"><div class="srv-online"><i></i>${srvNum(r.players)} / ${srvNum(r.max)}</div><div class="srv-ping"><span class="bars q${pingQ(srvNum(r.ping))}"><i></i><i></i><i></i><i></i><i></i></span>${srvNum(r.ping)} мс</div></div></div>`
      : `<div class="m-note" style="border-color:rgba(248,113,113,.35);background:rgba(248,113,113,.08)"><div>Сервер не ответил: ${esc(r.error)}. Проверь адрес.</div></div>`;
    if (r.online && !$('#nsName').value.trim()) $('#nsName').value = a.replace(/^(play|mc|join)\./, '').replace(/:\d+$/, '');
  };
  $('#nsTest', card).onclick = test;
  $('#nsAddr').onkeydown = e => { if (e.key === 'Enter') test(); };
  $('#nsOk', card).onclick = async () => {
    const a = $('#nsAddr').value.trim();
    if (!a) { $('#nsAddr').focus(); return; }
    const items = [...(S.settings.servers || []), { name: $('#nsName').value.trim() || a, address: a }];
    S.settings.servers = await api.servers_set(items);
    closeModal(); renderServers(); pingAll();
    toast('Сервер добавлен', a, 'ok', 2500);
  };
  setTimeout(() => $('#nsAddr').focus(), 80);
}

async function playOnServer(s) {
  if (S.state !== 'idle') return toast('Подожди', 'Игра уже запускается или запущена', 'warn');
  const nick = gameNickname();
  if (!NICK_RE.test(nick)) return toast('Неверный ник', 'Сначала введи ник внизу', 'error');
  longNickWarn(nick);
  const r = SRV.cache[s.address];
  const want = r && r.online ? suggestVersion(r.version) : null;
  if (want && want !== S.version) {
    const card = openModal(`
      <div class="m-head"><div class="m-icon ok"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg></div>
        <div><h2>Сервер на другой версии</h2><p><b>${esc(s.name)}</b> работает на <b>${esc(r.version)}</b>, а у тебя выбрана <b>${esc(S.version)}</b>.</p></div>
        <button class="m-x">${X_ICON}</button></div>
      <div class="m-actions"><span class="flex"></span>
        <button class="btn ghost" id="svKeep">Играть на ${esc(S.version)}</button>
        <button class="btn" id="svSwitch">Играть на ${esc(want)}</button></div>`);
    $('#svKeep', card).onclick = () => { closeModal(); go('home'); startGame(nick, false, s.address); };
    $('#svSwitch', card).onclick = () => {
      closeModal(); selectVersion(want, true); go('home');
      setTimeout(() => startGame(nick, false, s.address), 300);
    };
    return;
  }
  go('home');
  startGame(nick, false, s.address);
}

document.addEventListener('page', e => {
  clearInterval(SRV.timer);
  if (e.detail === 'servers') {
    renderServers(); pingAll();
    SRV.timer = setInterval(pingAll, 30000);
  }
});
$('#srvAdd').onclick = addServerModal;
$('#srvRefresh').onclick = () => { SRV.cache = {}; renderServers(); pingAll(); };
