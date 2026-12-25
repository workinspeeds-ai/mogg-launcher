'use strict';
/* Галерея скриншотов: сетка по дням, просмотр на весь экран (← → и Esc), копирование, удаление в корзину.
   Картинки отдаёт локальный сервер лаунчера (только 127.0.0.1, со случайным токеном). */
const SH = { base: '', items: [], sig: '', view: -1, sel: new Set(), timer: null };
const SH_ICON = {
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-4 16-4-7-8-1Z"/></svg>',
};

/* отправить снимок другу или в группу: выбираем, куда, — открываем этот чат и отправляем */
function shSendTo(it) {
  if (!it) return;
  if (!FR.linked || !FR.data) { go('friends'); return toast('Нужен вход', 'Войди в аккаунт на странице «Друзья», чтобы отправлять скриншоты', 'warn'); }
  const friends = FR.data.friends.filter(f => !f.blocked), groups = FR.groups || [];
  if (!friends.length && !groups.length) return toast('Пока нет друзей', 'Добавь друга по нику на странице «Друзья»', 'info');
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${SH_ICON.send}</div>
      <div><h2>Кому отправить?</h2><p>Скриншот уйдёт в чат — его увидят только участники переписки.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="fr-pick">${groups.map(g => `<button type="button" class="fr-pick-row" data-g="${g.id}">${frGroupAva(g, 'mini')}<span>${esc(g.name)}</span><span class="muted small">${frMembers(g.members.length)}</span></button>`).join('')}
      ${friends.map(f => `<button type="button" class="fr-pick-row" data-n="${esc(f.nick)}">${frAvatar(f.nick, (f.online ? 'on' : 'off') + ' mini', f.avatar)}<span>${frNick(f)}</span></button>`).join('')}</div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  card.querySelectorAll('.fr-pick-row').forEach(b => b.onclick = () => {
    closeModal(); shClose(); go('friends');
    if (b.dataset.g) frOpenGroup(+b.dataset.g); else frOpenChat(b.dataset.n);
    setTimeout(() => FR.chat && frImgSend(FR.chat, shUrl(it)), 400);
  });
}
const shPageOn = () => $('#page-shots').classList.contains('active');
const shUrl = it => SH.base + encodeURIComponent(it.name) + '?t=' + it.at;

function shDay(ts) {
  const d = new Date(ts * 1000), t = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(t) - day(d)) / 86400000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  return d.toLocaleDateString(({ en: 'en-GB', uk: 'uk-UA' })[I18N.lang] || 'ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
}
const shSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
function shWord(n) {
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? 'скриншот' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'скриншота' : 'скриншотов'}`;
}

async function shLoad() {
  let r;
  try { r = await api.shots_list(); } catch { return; }
  if (!r || !r.ok) return;
  SH.base = r.base;
  const sig = I18N.lang + '|' + r.items.map(i => i.name + i.at).join('|');  // язык — чтобы даты перерисовались
  if (sig === SH.sig) return;  // ничего не поменялось — не трогаем страницу
  SH.sig = sig;
  SH.items = r.items;
  for (const n of [...SH.sel]) if (!r.items.some(i => i.name === n)) SH.sel.delete(n);
  shRender();
}

function shRender() {
  const box = $('#shBody');
  $('#shSub').textContent = SH.items.length ? `${shWord(SH.items.length)} · клавиша F2 в игре. Общие для всех сборок.` : 'Снимки из игры — клавиша F2. Общие для всех сборок.';
  if (!SH.items.length) {
    box.innerHTML = `<div class="sh-empty glass"><div class="sh-empty-ico">📸</div><h2>Пока нет скриншотов</h2>
      <p class="muted">Нажми <b class="kbd">F2</b> в игре — снимок сразу появится здесь.</p></div>`;
    return;
  }
  const groups = [];
  for (const [i, it] of SH.items.entries()) {
    const day = shDay(it.at);
    if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, list: [] });
    groups[groups.length - 1].list.push(i);
  }
  box.innerHTML = `<div class="sh-bar" id="shSelBar" hidden><b id="shSelN"></b><span class="flex"></span>
      <button class="btn ghost sm" id="shSelAll">Выбрать все</button>
      <button class="btn danger sm" id="shSelDel">${SH_ICON.del}<span>В корзину</span></button>
      <button class="icon-btn" id="shSelX" title="Отменить выделение">${FR_ICON.x}</button></div>` +
    groups.map(g => `<div class="sh-sec"><h3>${esc(g.day)} <span class="fr-n">${g.list.length}</span></h3><div class="sh-grid">${g.list.map(i => {
      const it = SH.items[i];
      return `<button class="sh-item${SH.sel.has(it.name) ? ' sel' : ''}" data-i="${i}" title="${esc(it.name)}">
        <img src="${shUrl(it)}" alt="" loading="lazy" decoding="async" draggable="false" onload="this.parentNode.classList.add('ok')">
        <i class="sh-check"></i><span class="sh-time">${new Date(it.at * 1000).toLocaleTimeString(({ en: 'en-GB', uk: 'uk-UA' })[I18N.lang] || 'ru-RU', { hour: '2-digit', minute: '2-digit' })}</span></button>`;
    }).join('')}</div></div>`).join('');
  $('#shSelAll').onclick = () => { SH.items.forEach(i => SH.sel.add(i.name)); shSelUi(); };
  $('#shSelDel').onclick = () => shDeleteAsk([...SH.sel]);
  $('#shSelX').onclick = () => { SH.sel.clear(); shSelUi(); };
  shSelUi();
}

function shSelUi() {
  $$('#shBody .sh-item').forEach(el => el.classList.toggle('sel', SH.sel.has(SH.items[+el.dataset.i]?.name)));
  const bar = $('#shSelBar');
  if (!bar) return;
  bar.hidden = !SH.sel.size;
  $('#shBody').classList.toggle('selecting', SH.sel.size > 0);
  $('#shSelN').textContent = `Выбрано: ${SH.sel.size}`;
}

/* ---------- просмотр на весь экран */
function shView(i) {
  if (i < 0 || i >= SH.items.length) return;
  SH.view = i;
  let lb = $('#shLight');
  if (!lb) {
    lb = document.createElement('div');
    lb.id = 'shLight';
    lb.className = 'sh-light';
    lb.innerHTML = `<div class="sh-l-top"><div class="sh-l-info"><b id="shLName"></b><span id="shLMeta"></span></div><span class="flex"></span>
        <button class="btn sm" id="shLSend">${SH_ICON.send}<span>Отправить другу</span></button>
        <button class="btn ghost sm" id="shLCopy">${SH_ICON.copy}<span>Копировать</span></button>
        <button class="btn ghost sm" id="shLOpen">${SH_ICON.open}<span>Открыть</span></button>
        <button class="btn ghost sm" id="shLReveal">${SH_ICON.folder}<span>В папке</span></button>
        <button class="btn danger sm" id="shLDel">${SH_ICON.del}<span>Удалить</span></button>
        <button class="icon-btn sh-l-x" id="shLX" title="Закрыть (Esc)">${X_ICON}</button></div>
      <button class="sh-l-nav prev" id="shLPrev" title="Предыдущий (←)">${SH_ICON.prev}</button>
      <div class="sh-l-img"><img id="shLImg" alt="" draggable="false"></div>
      <button class="sh-l-nav next" id="shLNext" title="Следующий (→)">${SH_ICON.next}</button>`;
    document.body.append(lb);
    $('#shLX').onclick = shClose;
    $('#shLPrev').onclick = () => shView(SH.view - 1);
    $('#shLNext').onclick = () => shView(SH.view + 1);
    $('#shLCopy').onclick = () => shCopy(SH.items[SH.view]);
    $('#shLSend').onclick = () => shSendTo(SH.items[SH.view]);
    $('#shLOpen').onclick = () => api.shots_open(SH.items[SH.view].name);
    $('#shLReveal').onclick = () => api.shots_reveal(SH.items[SH.view].name);
    $('#shLDel').onclick = () => shDeleteAsk([SH.items[SH.view].name]);
    lb.addEventListener('click', e => { if (e.target === lb || e.target.classList.contains('sh-l-img')) shClose(); });
    requestAnimationFrame(() => lb.classList.add('show'));
    SFX.open();
  }
  const it = SH.items[i];
  $('#shLImg').src = shUrl(it);
  $('#shLName').textContent = it.name;
  $('#shLMeta').textContent = `${shDay(it.at)}, ${new Date(it.at * 1000).toLocaleTimeString(({ en: 'en-GB', uk: 'uk-UA' })[I18N.lang] || 'ru-RU', { hour: '2-digit', minute: '2-digit' })} · ${shSize(it.size)} · ${i + 1} из ${SH.items.length}`;
  $('#shLPrev').disabled = i === 0;
  $('#shLNext').disabled = i === SH.items.length - 1;
  // соседние — заранее, чтобы листалось без задержки
  for (const j of [i - 1, i + 1]) if (SH.items[j]) new Image().src = shUrl(SH.items[j]);
}

function shClose() {
  const lb = $('#shLight');
  SH.view = -1;
  if (!lb) return;
  lb.classList.remove('show');
  setTimeout(() => lb.remove(), 220);
}

async function shCopy(it) {
  try {
    const blob = await (await fetch(shUrl(it))).blob();
    // в буфер обмена картинки кладутся только как PNG
    const png = blob.type === 'image/png' ? blob : await new Promise(res => {
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); c.toBlob(res, 'image/png'); };
      img.onerror = () => res(null);
      img.src = URL.createObjectURL(blob);
    });
    if (!png) throw new Error('img');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    SFX.success();
    toast('Скриншот скопирован', 'Вставь его в Discord или Telegram — Ctrl+V', 'ok', 2500);
  } catch {
    toast('Не удалось скопировать', 'Открой скриншот и скопируй оттуда', 'warn');
  }
}

function shDeleteAsk(names) {
  if (!names.length) return;
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${SH_ICON.del}</div>
      <div><h2>${names.length > 1 ? `Удалить ${shWord(names.length)}?` : 'Удалить скриншот?'}</h2><p>Файлы уйдут в <b>корзину Windows</b> — оттуда их можно вернуть.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="shDelOk">В корзину</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#shDelOk', card).onclick = async () => {
    closeModal();
    const r = await api.shots_delete(names);
    if (!r || !r.ok) return toast('Не получилось удалить', '', 'warn');
    const at = SH.view;
    names.forEach(n => SH.sel.delete(n));
    SH.sig = '';
    await shLoad();
    toast(r.deleted > 1 ? `Удалено: ${r.deleted}` : 'Скриншот удалён', 'Он в корзине Windows', 'info', 2500);
    if (at >= 0) SH.items.length ? shView(Math.min(at, SH.items.length - 1)) : shClose();
    else shSelUi();
  };
}

/* меню по правому клику на снимке */
function shMenu(it, x, y) {
  frMenu([
    ['photo', 'Отправить другу', () => shSendTo(it)],
    ['copy', 'Копировать', () => shCopy(it)],
    ['photo', 'Открыть', () => api.shots_open(it.name)],
    ['select', SH.sel.has(it.name) ? 'Снять выделение' : 'Выделить', () => { SH.sel.has(it.name) ? SH.sel.delete(it.name) : SH.sel.add(it.name); shSelUi(); }],
    ['del', 'Удалить', () => shDeleteAsk([it.name]), 'danger'],
  ], x, y);
}

$('#shBody').addEventListener('click', e => {
  const el = e.target.closest('.sh-item');
  if (!el) return;
  const it = SH.items[+el.dataset.i];
  if (!it) return;
  if (SH.sel.size || e.ctrlKey) {  // режим выделения: клик отмечает
    SH.sel.has(it.name) ? SH.sel.delete(it.name) : SH.sel.add(it.name);
    return shSelUi();
  }
  shView(+el.dataset.i);
});
$('#shBody').addEventListener('contextmenu', e => {
  const el = e.target.closest('.sh-item');
  if (!el) return;
  e.preventDefault();
  shMenu(SH.items[+el.dataset.i], e.clientX, e.clientY);
});
document.addEventListener('keydown', e => {
  if (SH.view < 0 || document.querySelector('.modal.open')) return;  // поверх открыто окно (например, «Удалить?»)
  if (e.key === 'Escape') { e.stopPropagation(); shClose(); }
  else if (e.key === 'ArrowLeft') shView(SH.view - 1);
  else if (e.key === 'ArrowRight') shView(SH.view + 1);
  else if (e.key === 'Delete') shDeleteAsk([SH.items[SH.view].name]);
  else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') shCopy(SH.items[SH.view]);
}, true);
$('#shFolder').onclick = () => api.shots_reveal(null);

/* пока страница открыта — раз в 3 секунды проверяем новые снимки (нажал F2 в игре) */
document.addEventListener('page', e => {
  clearInterval(SH.timer);
  if (e.detail !== 'shots') { shClose(); return; }
  if (!SH.items.length && !SH.sig) $('#shBody').innerHTML = '<div class="fr-loading"><span class="spinner"></span>Загружаю скриншоты…</div>';
  shLoad();
  SH.timer = setInterval(() => { if (!document.hidden && shPageOn()) shLoad(); }, 3000);
});
