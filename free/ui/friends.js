'use strict';
/* Страница «Друзья»: вход через сайт, заявки по нику, кто где играет, «зайти к другу» и чат с каждым другом.
   Обновляется сама раз в секунду. Чтобы ничего не прыгало, шапку не пересоздаём, а списки перерисовываем
   только когда что-то реально поменялось — и уже без анимации появления. */
const FR = { linked: false, nick: '', data: null, timer: null, link: null, busy: false, mode: '', listsHtml: '',
  animated: false, unread: {}, mentionUnread: {}, chat: null, site: 'https://mogglauncher.fun', groups: null, gmax: 10, gnames: {} };
const FR_ICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  join: '<svg viewBox="0 0 24 24"><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M9 17l-5-5 5-5"/><path d="M4 12h11"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-4 16-4-7-8-1Z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7Z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  group: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 13.9c2.4.2 4 1.8 4.5 4.6"/></svg>',
  crown: '<svg viewBox="0 0 24 24"><path d="M4 18h16l1-10-5 4-4-7-4 7-5-4Z"/></svg>',
};
const FR_ERR = {
  f_none: 'Игрок не найден. Проверь ник или @юзернейм.', f_self: 'Это твой аккаунт', f_nick: 'Ник: 3–16 символов, латиница, цифры и _',
  f_username: 'Укажи @юзернейм латиницей, без пробелов.',
  f_already: 'Вы уже друзья', f_pending: 'Заявка уже отправлена — ждём ответа', f_limit: 'Слишком много друзей',
  f_no_request: 'Заявка уже не актуальна', local: 'Не получилось начать вход — перезапусти лаунчер', rate: 'Слишком часто, подожди немного', net: 'Нет связи с сайтом — проверь интернет',
  auth: 'Нужно войти заново', update_required: 'Эта версия лаунчера устарела — обнови его, чтобы друзья и чат снова работали',
f_not_friend: 'Вы больше не друзья', chat_text: 'Сообщение пустое или длиннее 500 символов',
  chat_blocked: 'Этот игрок не принимает от тебя сообщения', chat_you_blocked: 'Ты заблокировал этого игрока — разблокируй, чтобы писать',
  f_blocked: 'Этот игрок не принимает от тебя заявки', f_you_blocked: 'Ты заблокировал этого игрока — сначала разблокируй',
  ava_bad: 'Эта картинка не подходит — попробуй другую', ava_big: 'Картинка слишком большая — попробуй другую', http413: 'Картинка слишком большая — попробуй другую',
  g_none: 'Ты больше не в этой группе', g_owner: 'Это может только создатель группы', g_name: 'Название группы: от 1 до 32 символов',
  g_size: 'В группе от 3 до 10 человек вместе с тобой', g_limit: 'Слишком много групп — выйди из ненужных', g_none_new: 'Эти друзья уже в группе',
  poll_invalid: 'Проверь вопрос и варианты ответа или обнови чат',
  poll_keys: 'Для опроса у всех участников должны быть ключи шифрования Mogg',
  poll_members: 'Состав группы изменился. Попробуй отправить опрос ещё раз',
  e2e_old: 'Не удалось проверить ключи шифрования. Сообщение не отправлено. Проверь подключение и повтори попытку.',
  g_not_friend: 'В группу можно позвать только своих друзей', voice_bad: 'Голосовое не получилось — запиши ещё раз', voice_big: 'Голосовое слишком длинное',
  chat_edit: 'Можно редактировать только свои текстовые сообщения', chat_none: 'Сообщение уже недоступно',
};
const frErr = r => FR_ERR[r && r.error] || 'Что-то пошло не так, попробуй ещё раз';
const frPageOn = () => $('#page-friends').classList.contains('active');

/* цвет аватарки по нику — у каждого друга свой, но всегда одинаковый */
function frHue(nick) { let h = 0; for (const c of nick.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
/* картинки аватарок: лаунчер хранит их на диске и отдаёт сюда, а мы держим готовые ссылки в памяти —
   поэтому они показываются сразу и не качаются заново при каждом обновлении списка или после перезапуска */
FR.ava = new Map();      // адрес аватарки → blob:-ссылка ('' — не вышло, попробуем позже)
FR.avaWait = new Set();
function frAvaSrc(url) {
  if (!url || !/^\/api\/avatar\/[\w-]{24}\.webp$/.test(url)) return '';
  const v = FR.ava.get(url);
  if (v === undefined) frAvaLoad(url);
  return v || '';
}
async function frAvaLoad(url) {
  if (FR.avaWait.has(url)) return;
  FR.avaWait.add(url);
  let src = '';
  try {
    const d = await api.friends_avatar(url);
    if (typeof d === 'string' && d.startsWith('data:image/')) src = URL.createObjectURL(await (await fetch(d)).blob());
  } catch { /* нет связи — останется буква */ }
  FR.avaWait.delete(url);
  FR.ava.set(url, src);
  if (!src) setTimeout(() => FR.ava.delete(url), 60000);
  if (frPageOn()) frRender();
}
function frAvaPut(url, dataUrl) {  // своя новая аватарка — показываем сразу, не дожидаясь сервера
  return fetch(dataUrl).then(r => r.blob()).then(b => { FR.ava.set(url, URL.createObjectURL(b)); }).catch(() => { });
}

const FR_PLANET = '<span class="fr-planet" role="img" aria-label="В сети через Mogg Invite" title="В сети через Mogg Invite"></span>';
const frInviteOnline = f => !!(f?.online && f.inviteOnline && !f.blocked);
/* своя картинка поверх буквы: пока не загрузилась — видна буква */
function frAvatar(nick, cls = '', url = null) {
  const h = frHue(nick), src = frAvaSrc(url);
  const planet = cls.split(' ').includes('invite-online') ? FR_PLANET : '';
  const img = src ? `<img src="${src}" alt="" draggable="false" onerror="this.parentNode.classList.remove('has-img');this.remove()">` : '';
  return `<span class="fr-ava ${cls}${img ? ' has-img' : ''}" style="--h1:${h};--h2:${(h + 50) % 360}">${esc(nick[0].toUpperCase())}${img}<i></i>${planet}</span>`;
}
function frAgo(ts) {
  if (!ts) return 'давно не заходил';
  const s = Date.now() / 1000 - ts;
  if (s < 90) return 'был только что';
  if (s < 3600) return `был ${Math.round(s / 60)} мин назад`;
  if (s < 86400) return `был ${Math.round(s / 3600)} ч назад`;
  if (s < 172800) return 'был вчера';
  return `был ${Math.round(s / 86400)} дн назад`;
}
function frFor(ts) {
  const m = Math.max(1, Math.round((Date.now() / 1000 - ts) / 60));
  return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`;
}

/* где сейчас друг: значок, главная строка, подстрока */
function frWhere(f) {
  if (!f.online) return { cls: 'off', dot: 'off', title: 'Не в сети', sub: frAgo(f.lastSeen) };
  const ver = f.mc ? `${f.mc}${f.loader && f.loader !== 'vanilla' ? ' · ' + (LNAME[f.loader] || f.loader) : ''}` : '';
  switch (f.state) {
    case 'server': return { cls: 'server', dot: 'server', title: 'Играет на сервере', srv: f.server || 'сервер', ver, sub: `уже ${frFor(f.stateSince)}` };
    case 'single': return { cls: 'single', dot: 'single', title: 'В одиночном мире', ver, sub: `строит что-то своё · ${frFor(f.stateSince)}` };
    case 'menu': return { cls: 'menu', dot: 'menu', title: 'В Minecraft, в главном меню', ver, sub: 'выбирает, куда пойти' };
    default: return { cls: 'launcher', dot: 'launcher', title: 'В лаунчере', sub: 'собирается играть' };
  }
}

/* ------------------------------------------------------------------ отрисовка */
function frRender() {
  const box = $('#frBody');
  if (!FR.linked) { FR.mode = 'guest'; return frRenderGuest(box); }
  if (!FR.data) { FR.mode = 'loading'; box.innerHTML = '<div class="fr-loading"><span class="spinner"></span>Загружаю друзей…</div>'; return; }
  if (FR.chat) return frRenderChat(box);
  if (FR.mode !== 'list') {
    // шапка рисуется один раз — поле ника и фокус не сбрасываются при обновлениях
    FR.mode = 'list'; FR.listsHtml = ''; FR.animated = false;
    box.innerHTML = `
      <div class="fr-top glass">
        <div class="fr-me"><button type="button" class="fr-me-ava" id="frMeAva" title="Сменить аватарку"></button><div><b><span id="frMe"></span><span id="frMeRole"></span></b><small class="fr-username" id="frMeUsername" hidden></small><button type="button" class="fr-me-st" id="frMeSt" title="Сменить статус"></button></div></div>
        <button class="btn ghost sm" type="button" id="frMyProfile">Мой профиль</button>
        <form class="fr-add" id="frAdd" autocomplete="off">
          <input id="frNick" maxlength="64" spellcheck="false" placeholder="Ник на сайте или @юзернейм" aria-label="Ник на сайте или @юзернейм">
          <button class="btn" type="submit"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><span>Найти</span></button>
        </form>
        <button class="btn ghost fr-invite" id="frInvite" type="button"><span>🤝 Пригласить</span><b id="frInviteN"></b></button>
        <button class="icon-btn fr-logout" id="frLogout" title="Выйти из аккаунта в лаунчере">${FR_ICON.out}</button>
      </div>
      <div class="fr-found glass" id="frFound" role="status" hidden></div>
      <div class="fr-coop glass" id="frCoop"></div>
      <div id="frLists"></div>`;
    window.ChatPlus?.home(box);
    window.MoggSessions?.mount(box);
    FR.coopKey = '';
    frCoopRender();
    $('#frInvite').onclick = () => api.open_url('https://mogglauncher.fun/account#invite');
    frMountSearch();
    $('#frMyProfile').onclick = () => openPlayerProfile();
    $('#frLogout').onclick = frLogoutModal;
    $('#frMeAva').onclick = e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); frAvaMenu(r.left, r.bottom + 6); };
    $('#frMeSt').onclick = e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); frStatusMenu(r.left, r.bottom + 6); };
  }
  const myStatus = (FR.data.me || {}).status || 'online';
  if ($('#frMeSt').dataset.s !== myStatus) {
    $('#frMeSt').dataset.s = myStatus;
    $('#frMeSt').className = 'fr-me-st s-' + myStatus;
    $('#frMeSt').innerHTML = `<i></i><span>${FR_STATUS[myStatus][1]}</span><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>`;
  }
  if ($('#frMe').textContent !== (FR.nick || '')) $('#frMe').textContent = FR.nick || '';
  // твоя роль на сайте — у всех, в том числе «Пользователь»
  const me = FR.data.me || {}, myRole = me.role || 'user';
  $('#frMe').classList.toggle('nick-glow', !!me.glow);
  $('#frMeUsername').hidden = !me.username;
  $('#frMeUsername').textContent = me.username ? '@' + me.username : '';
  const roleHtml = (myRole === 'user' ? ' <span class="fr-role r-user">Пользователь</span>' : frRole(myRole, me.roleName)) + frFriendTag(me);
  if ($('#frMeRole').dataset.v !== roleHtml) { $('#frMeRole').dataset.v = roleHtml; $('#frMeRole').innerHTML = roleHtml; }
  const ref = me.ref || {};
  $('#frInviteN').textContent = ref.counted ? String(ref.counted) : '';
  $('#frInvite').title = `Пригласить друга: твоя ссылка и награды — на сайте. Засчитано друзей: ${ref.counted || 0}`
    + (ref.joined > (ref.counted || 0) ? ` (ещё ${ref.joined - ref.counted} пока не наиграли 2 часа)` : '');
  const meAva = $('#frMeAva'), mine = (FR.data.me && FR.data.me.avatar) || '';
  const meKey = FR.nick + '|' + mine + '|' + (FR.ava.get(mine) || '') + '|' + frFrame(me);
  if (meAva.dataset.u !== meKey) {  // перерисовываем, только если сменилась картинка или рамка
    meAva.dataset.u = meKey;
    meAva.innerHTML = frAvatar(FR.nick || '?', 'me on' + frFrame(me), mine) + `<span class="fr-cam">${FR_ICON.cam}</span>`;
  }
  const html = frListsHtml(FR.data);
  if (html === FR.listsHtml) return;  // ничего не поменялось — не трогаем страницу
  FR.listsHtml = html;
  const lists = $('#frLists');
  lists.classList.toggle('fr-live', FR.animated);  // анимация появления — только в первый раз
  lists.innerHTML = html;
  FR.animated = true;
}

function frListsHtml(d) {
  const on = d.friends.filter(f => f.online), off = d.friends.filter(f => !f.online);
  return `
    ${d.incoming.length ? `<div class="fr-sec"><h3>Заявки в друзья <span class="fr-n hot">${d.incoming.length}</span></h3>
      <div class="fr-list">${d.incoming.map((r, i) => `
        <div class="fr-card req glass" style="animation-delay:${i * .05}s" data-nick="${esc(r.nick)}">
          ${frAvatar(r.nick, '', r.avatar)}<div class="fr-main"><div class="fr-profile-line"><b>${esc(r.nick)}</b>${frProfileButton()}</div><span class="fr-sub">хочет добавить тебя в друзья</span></div>
          <div class="fr-acts"><button class="btn fr-yes">${FR_ICON.check}<span>Принять</span></button>
          <button class="btn ghost fr-no">Отклонить</button></div></div>`).join('')}</div></div>` : ''}
    ${frGroupsHtml(d)}
    <div class="fr-sec"><h3>В сети <span class="fr-n">${on.length}</span></h3>
      ${on.length ? `<div class="fr-list">${on.map(frCard).join('')}</div>`
        : `<div class="fr-empty">${d.friends.length ? 'Сейчас никого из друзей нет в сети 🌙' : 'Пока нет друзей — добавь первого по нику сверху 👆'}<button class="btn ghost fr-dc" data-url="https://discord.gg/Mogglauncher">💬 Найти, с кем поиграть, — в нашем Discord</button></div>`}</div>
    ${off.length ? `<div class="fr-sec"><h3>Не в сети <span class="fr-n">${off.length}</span></h3><div class="fr-list">${off.map(frCard).join('')}</div></div>` : ''}
    ${d.outgoing.length ? `<div class="fr-sec"><h3>Ждут ответа <span class="fr-n">${d.outgoing.length}</span></h3>
      <div class="fr-list">${d.outgoing.map(r => `<div class="fr-card out glass" data-nick="${esc(r.nick)}">${frAvatar(r.nick)}
        <div class="fr-main"><div class="fr-profile-line"><b>${esc(r.nick)}</b>${frProfileButton()}</div><span class="fr-sub">заявка отправлена — придёт ему в лаунчер</span></div>
        <div class="fr-acts"><button class="btn ghost fr-cancel">Отменить</button></div></div>`).join('')}</div></div>` : ''}`;
}

/* ------------------------------------------------------------------ мой статус */
const FR_STATUS = {
  online: ['🟢', 'в сети · друзья видят тебя', 'В сети'],
  lfg: ['🎮', 'ищу с кем поиграть', 'Ищу с кем поиграть'],
  dnd: ['🌙', 'не беспокоить · без уведомлений', 'Не беспокоить'],
  invisible: ['👻', 'невидимка · друзья видят тебя не в сети', 'Невидимка'],
};
const frDnd = () => ((FR.data && FR.data.me) || {}).status === 'dnd';
function frStatusMenu(x, y) {
  frCtxClose();
  const menu = document.createElement('div');
  menu.id = 'frCtx';
  menu.className = 'fr-ctx fr-st-menu';
  for (const [k, [ico, , label]] of Object.entries(FR_STATUS)) {
    const b = document.createElement('button');
    b.type = 'button';
    if (((FR.data && FR.data.me) || {}).status === k || (!FR.data?.me?.status && k === 'online')) b.className = 'on';
    b.innerHTML = `<span class="fr-st-ico">${ico}</span><span>${label}</span>`;
    b.onclick = ev => { ev.stopPropagation(); frCtxClose(); frStatusSet(k); };
    menu.append(b);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  SFX.open();
}
async function frStatusSet(st) {
  const r = await api.status_set(st);
  if (!r || !r.ok) return toast('Не получилось', frErr(r), 'warn');
  if (FR.data) FR.data.me.status = st;
  frRender();
  toast(FR_STATUS[st][2], { online: 'Друзья видят, что ты в сети', lfg: 'Друзья увидят, что ты ищешь компанию', dnd: 'Сообщения и приглашения придут без звука и всплывашек',
    invisible: 'Друзья видят тебя не в сети, но писать тебе всё равно могут' }[st], 'ok', 3000);
}

/* ------------------------------------------------------------------ группы (3–10 друзей) */
/* аватарка группы — до трёх лиц участников стопкой */
function frGroupAva(g, cls = '') {
  const faces = g.members.filter(m => !m.me).slice(0, 3);
  return `<span class="fr-gava ${cls}">${faces.map(m => frAvatar(m.nick, '', m.avatar)).join('')}</span>`;
}
function frGroupLast(g) {
  const dr = frDraftOf({ gid: g.id });
  if (dr) return 'Черновик: ' + dr;
  const l = g.last;
  if (!l) return 'Пока нет сообщений';
  if (l.sys) return 'Изменения в группе';
  const who = l.mine ? 'Ты' : l.nick;
  return `${who}: ${l.voice ? '🎤 Голосовое сообщение' : l.img && !l.text ? '🖼 Скриншот' : l.text}`;
}
function frGroupsHtml(d) {
  const gs = FR.groups || [];
  const canNew = d.friends.length >= 2;
  if (!gs.length && !canNew) return '';
  return `<div class="fr-sec"><h3>Группы <span class="fr-n">${gs.length}</span>
      ${canNew ? `<button class="btn ghost sm fr-gnew" type="button">${FR_ICON.plus}<span>Создать группу</span></button>` : ''}</h3>
    ${gs.length ? `<div class="fr-list">${gs.map(g => {
      const on = g.members.filter(m => m.online && !m.me).length;
      return `<div class="fr-card fr-gcard glass" data-gid="${g.id}">
        ${frGroupAva(g)}
        <div class="fr-main"><b>${esc(g.name)}${g.muted ? ` <span class="fr-mute-ico" title="Уведомления выключены">${CTX_ICON.bellOff}</span>` : ''}</b>
          <span class="fr-st"><span>${frMembers(g.members.length)}${on ? ` · <span class="fr-on">${on} в сети</span>` : ''}</span>${g.call ? ` <span class="fr-gcall-tag">${CI.phone}идёт звонок · ${g.call.n}</span>` : ''}</span>
          <span class="fr-sub"><span>${esc(frGroupLast(g))}</span></span></div>
        <div class="fr-acts"><button class="icon-btn fr-call fr-gcall${(CALL.cur && CALL.cur.gid === g.id) || g.call ? ' live' : ''}" title="${g.call ? 'Присоединиться к звонку' : 'Позвонить в группу — вызов придёт всем, кто в сети'}">${CI.phone}</button>
          <button class="icon-btn fr-chat fr-gchat${g.unread ? ' has' : ''}${g.muted ? ' muted' : ''}" title="Чат группы">${FR_ICON.chat}${g.unread ? `<b>${g.unread > 99 ? '99+' : g.unread}</b>` : ''}</button></div></div>`;
    }).join('')}</div>` : '<div class="fr-empty">Собери друзей в одну беседу — от 3 до 10 человек 👥</div>'}</div>`;
}
function frMembers(n) {
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? 'участник' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'участника' : 'участников'}`;
}

/* окно выбора друзей: создать группу или добавить в существующую */
function frGroupPick(g) {
  const have = new Set(g ? g.members.map(m => m.nick) : []);
  const room = FR.gmax - (g ? g.members.length : 1);
  const list = (FR.data ? FR.data.friends : []).filter(f => !have.has(f.nick) && !f.blocked);
  if (!list.length) return toast('Некого добавить', 'Все твои друзья уже в группе', 'info');
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${FR_ICON.group}</div>
      <div><h2>${g ? 'Добавить в группу' : 'Новая группа'}</h2><p>${g ? `Отметь друзей — они появятся в «${esc(g.name)}» и увидят переписку с этого момента.` : 'Дай группе название и отметь от 2 до 9 друзей.'}</p></div>
      <button class="m-x">${X_ICON}</button></div>
    ${g ? '' : '<input class="fr-gname" id="frGName" maxlength="32" spellcheck="false" placeholder="Название группы">'}
    <div class="fr-pick" id="frPick">${list.map(f => `<label class="fr-pick-row"><input type="checkbox" value="${esc(f.nick)}"><i></i>
      ${frAvatar(f.nick, f.online ? 'on mini' : 'off mini', f.avatar)}<span>${frNick(f)}</span></label>`).join('')}</div>
    <div class="m-actions"><span class="muted small" id="frPickN"></span><span class="flex"></span><button class="btn ghost m-x2">Отмена</button>
      <button class="btn" id="frPickOk" disabled>${g ? 'Добавить' : 'Создать'}</button></div>`);
  const upd = () => {
    const sel = [...card.querySelectorAll('#frPick input:checked')];
    card.querySelectorAll('#frPick input:not(:checked)').forEach(i => { i.disabled = sel.length >= room; });
    $('#frPickN', card).textContent = `Выбрано: ${sel.length} из ${room}`;
    const name = g ? 'x' : $('#frGName', card).value.trim();
    $('#frPickOk', card).disabled = !name || sel.length < (g ? 1 : 2);
  };
  card.addEventListener('input', upd);
  upd();
  if (!g) setTimeout(() => $('#frGName', card)?.focus(), 60);
  $('.m-x2', card).onclick = closeModal;
  $('#frPickOk', card).onclick = async () => {
    const nicks = [...card.querySelectorAll('#frPick input:checked')].map(i => i.value);
    const r = g ? await api.groups_add(g.id, nicks) : await api.groups_create($('#frGName', card).value.trim(), nicks);
    if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
    closeModal();
    frGroupsSet(r);
    if (g) { toast('Друзья добавлены', nicks.join(', '), 'ok', 2500); if (FR.chat) frChatPoll(); }
    else { SFX.success(); toast('Группа создана 🎉', 'Друзья увидят её в своих лаунчерах', 'ok'); frOpenGroup(r.id); }
  };
}

function frGroupsSet(r) {
  if (!r || !r.ok) return;
  FR.groups = r.groups;
  if (r.max) FR.gmax = r.max;
  for (const g of r.groups) FR.gnames[g.id] = g.name;
  if (FR.chat && FR.chat.gid && !r.groups.some(g => g.id === FR.chat.gid)) {
    toast('Чат закрыт', FR_ERR.g_none, 'warn');
    return frCloseChat();
  }
  if (FR.chat && FR.chat.gid) { frChatHead(); frMentionSuggest(); } else if (frPageOn()) frRender();
}
const frGroup = id => (FR.groups || []).find(g => g.id === id);

/* меню группы: участники, название, уведомления, выход */
function frGroupMenu(gid, x, y) {
  const g = frGroup(gid);
  if (!g) return;
  frMenu([
    ['group', 'Участники', () => frGroupMembers(gid)],
    ...(window.MoggChatTools?.chatMenu({gid}) || []),
    ['plus', 'Создать опрос', () => frPollModal(gid)],
    ...(g.mine ? [['plus', 'Добавить друзей', () => frGroupPick(g)], ['edit', 'Переименовать', () => frGroupRename(g)]] : []),
    g.muted ? ['bell', 'Включить уведомления', () => frGroupMute(gid, false)] : ['bellOff', 'Выключить уведомления', () => frGroupMute(gid, true)],
    ['out', 'Выйти из группы', () => frGroupLeaveAsk(g), 'danger'],
  ], x, y);
}

function frGroupMembers(gid) {
  const g = frGroup(gid);
  if (!g) return;
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${FR_ICON.group}</div>
      <div><h2>${esc(g.name)}</h2><p>${frMembers(g.members.length)} · создатель — ${esc(g.owner || '')}</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="fr-pick">${g.members.map(m => `<div class="fr-pick-row">${frAvatar(m.nick, (m.online ? 'on' : 'off') + ' mini', m.avatar)}
      <span>${esc(m.nick)}${m.me ? ' <span class="muted">(ты)</span>' : ''}</span>${m.owner ? `<span class="fr-crown" title="Создатель группы">${FR_ICON.crown}</span>` : ''}
      <span class="flex"></span>${g.mine && !m.me ? `<button class="btn ghost sm fr-kick" data-nick="${esc(m.nick)}">Удалить</button>` : ''}</div>`).join('')}</div>
    <div class="m-actions">${g.mine && g.members.length < FR.gmax ? `<button class="btn ghost fr-gadd" id="frGAdd">${FR_ICON.plus}<span>Добавить друзей</span></button>` : ''}<span class="flex"></span><button class="btn ghost m-x2">Закрыть</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  if ($('#frGAdd', card)) $('#frGAdd', card).onclick = () => { closeModal(); frGroupPick(g); };
  card.querySelectorAll('.fr-kick').forEach(b => b.onclick = async () => {
    const r = await api.groups_kick(gid, b.dataset.nick);
    if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
    closeModal(); frGroupsSet(r);
    toast(`${b.dataset.nick} удалён из группы`, '', 'ok', 2500);
    if (FR.chat) frChatPoll();
  });
}

function frGroupRename(g) {
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${CTX_ICON.edit}</div>
      <div><h2>Название группы</h2><p>Его увидят все участники.</p></div><button class="m-x">${X_ICON}</button></div>
    <input class="fr-gname" id="frGName" maxlength="32" spellcheck="false">
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn" id="frGNameOk">Сохранить</button></div>`);
  const inp = $('#frGName', card);
  inp.value = g.name;
  setTimeout(() => { inp.focus(); inp.select(); }, 60);
  $('.m-x2', card).onclick = closeModal;
  const save = async () => {
    const r = await api.groups_rename(g.id, inp.value.trim());
    if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
    closeModal(); frGroupsSet(r);
    if (FR.chat) frChatPoll();
  };
  $('#frGNameOk', card).onclick = save;
  inp.onkeydown = e => { if (e.key === 'Enter') save(); };
}

async function frGroupMute(gid, on) {
  const r = await api.groups_mute(gid, on);
  if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
  frGroupsSet(r);
  toast(on ? 'Уведомления группы выключены' : 'Уведомления группы включены', '', 'ok', 2200);
}

function frGroupLeaveAsk(g) {
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${FR_ICON.out}</div>
      <div><h2>Выйти из «${esc(g.name)}»?</h2><p>${g.mine && g.members.length > 1 ? 'Ты создатель — группа перейдёт к другому участнику. ' : ''}Вернуться можно, только если тебя снова добавят.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="frGLeaveOk">Выйти</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#frGLeaveOk', card).onclick = async () => {
    closeModal();
    const r = await api.groups_leave(g.id);
    if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
    if (FR.chat && FR.chat.gid === g.id) { frFilesLeave(); FR.chat = null; FR.mode = ''; }
    frGroupsSet(r);
    toast('Ты вышел из группы', g.name, 'ok', 2500);
  };
}

/* служебная строка в чате группы */
function frSysText(i) {
  const who = (i.who || []).join(', ');
  switch (i.t) {
    case 'create': return `${i.by} создал группу «${i.name}»`;
    case 'add': return `${i.by} добавил: ${who}`;
    case 'kick': return `${i.by} удалил из группы: ${who}`;
    case 'leave': return `${who} вышел из группы` + (i.owner ? `. Теперь создатель — ${i.owner}` : '');
    case 'name': return `${i.by} переименовал группу в «${i.name}»`;
    case 'call': return `Звонок в группе · ${callFmt(i.dur || 0)}` + (i.n ? ` · участников: ${i.n}` : '');
    default: return '';
  }
}

/* значок рядом с ником: команда сайта (Support / Moderator / Admin) и авторы (Media / YouTube).
   Название приходит с сервера — новые роли появятся без обновления лаунчера */
const FR_ROLE = { media: 'Media', media_plus: 'Media+', youtube: 'YouTube', youtube_plus: 'YouTube+', support: 'Support', moderator: 'Moderator', admin: 'Admin' };
const frRole = (r, name) => {
  const label = name || FR_ROLE[r];
  return r && r !== 'user' && label ? ` <span class="fr-role r-${String(r).replace(/[^\w]/g, '')}">${esc(label)}</span>` : '';
};
/* награды за приглашённых друзей (видят все): рамка аватарки, светящийся ник, значок «Друг Mogg» */
const frFrame = f => (f && /^frame_\w+$/.test(f.frame || '') ? ' fr ' + f.frame.replace('_', '-') : '')
  + (frInviteOnline(f) ? ' invite-online' : '');
const frNick = f => `<span class="${f && f.glow ? 'nick-glow' : ''}">${esc((f && f.nick) || '')}</span>`;
const frFriendTag = f => f && f.badge === 'friend' ? ' <span class="fr-role r-friend">Друг Mogg</span>' : '';

function frProfileButton(compact = false) {
  return `<button type="button" class="fr-view-profile${compact ? ' fr-profile-eye' : ''}" aria-haspopup="dialog"
    title="Посмотреть профиль" aria-label="Посмотреть профиль">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3.1"/></svg>
    ${compact ? '' : '<span>Посмотреть профиль</span>'}</button>`;
}

function frCard(f, i) {
  const w = frWhere(f);
  if (f.coop) Object.assign(w, { title: 'Открыл мир для друзей', srv: '', sub: `можно зайти${f.coop.guests ? ` · уже играют: ${f.coop.guests}` : ''}` });
  return `<div class="fr-card glass ${w.cls}${f.coop ? ' coop' : ''}" style="animation-delay:${i * .04}s" data-nick="${esc(f.nick)}">
    ${frAvatar(f.nick, w.dot + frFrame(f), f.avatar)}
    <div class="fr-main"><div class="fr-profile-line"><b>${frNick(f)}</b>${f.blocked ? '' : frProfileButton()}${frRole(f.role, f.roleName)}${frFriendTag(f)}${f.status === 'lfg' ? ' <span class="fr-stag lfg">🎮 ищет компанию</span>' : f.status === 'dnd' ? ' <span class="fr-stag dnd">🌙 не беспокоить</span>' : ''}${f.muted ? ` <span class="fr-mute-ico" title="Уведомления выключены">${CTX_ICON.bellOff}</span>` : ''}${f.blocked ? ' <span class="fr-tag-block">заблокирован</span>' : ''}</div>
      ${f.username ? `<small class="fr-username">@${esc(f.username)}</small>` : ''}
      <span class="fr-st"><i class="fr-dot ${w.dot}"></i><span>${w.title}</span>${w.srv ? ` <span class="fr-srv">${esc(w.srv)}</span>` : ''}${frDraftOf({ nick: f.nick }) ? ' <span class="fr-draft">черновик</span>' : ''}</span>
      <span class="fr-sub">${w.ver ? `<span class="fr-ver">${esc(w.ver)}</span>` : ''}<span>${w.sub}</span></span></div>
    <div class="fr-acts">
      ${f.coop ? `<button class="btn fr-cjoin">${FR_ICON.join}<span>Зайти в мир</span>${frPingTag(f.coop)}</button>` : ''}
      ${!f.coop && f.online && FR.coop.state && FR.coop.state.open && FR.coop.state.online
        ? `<button class="btn ghost fr-cinv" title="Позвать в мой мир">🌍<span>Позвать</span></button>` : ''}
      ${w.srv ? `<button class="icon-btn fr-copy" title="Скопировать адрес сервера">${FR_ICON.copy}</button>
        <button class="btn fr-join">${FR_ICON.join}<span>Зайти к другу</span></button>` : ''}
      ${!f.blocked ? `<button class="icon-btn fr-call${CALL.cur && CALL.cur.nick === f.nick ? ' live' : ''}${f.online ? '' : ' off'}" title="${f.online ? 'Позвонить' : 'Друг не в сети — позвонить можно, когда он в лаунчере'}">${CI.phone}</button>` : ''}
      <button class="icon-btn fr-chat${f.unread ? ' has' : ''}${f.muted || f.blocked ? ' muted' : ''}" title="Чат с другом">${FR_ICON.chat}${f.unread ? `<b>${f.unread > 99 ? '99+' : f.unread}</b>` : ''}</button>
      <button class="icon-btn fr-del" title="Удалить из друзей">${FR_ICON.x}</button></div></div>`;
}

function frRenderGuest(box) {
  if (FR.link) {
    box.innerHTML = `<div class="fr-hero glass link">
      <div class="fr-art" aria-hidden="true"><span class="fr-step">🌐</span><span class="fr-dots"><i></i><i></i><i></i></span><span class="fr-step">🖥️</span></div>
      <h2>Подтверди вход в браузере</h2>
      <p class="muted">Мы открыли mogglauncher.fun. Войди в свой аккаунт и нажми «Войти в лаунчер» — лаунчер на этом компьютере войдёт сам. Ссылка работает 10 минут.</p>
      <div class="fr-wait"><span class="spinner"></span>Жду подтверждения…</div>
      <div class="row gap fr-hero-btns"><button class="btn ghost" id="frReopen">Открыть сайт ещё раз</button><button class="btn ghost" id="frCancel">Отмена</button></div></div>`;
    $('#frReopen').onclick = () => api.open_url(FR.link.url);
    $('#frCancel').onclick = () => { api.friends_link_cancel(); FR.link = null; frRender(); };
    return;
  }
  box.innerHTML = `<div class="fr-hero glass">
    <div class="fr-art" aria-hidden="true">${frAvatar('Steve', 'server big')}${frAvatar('Alex', 'single big')}${frAvatar('Mogg', 'launcher big')}</div>
    <h2>Играй вместе с друзьями</h2>
    <ul class="fr-perks">
      <li><b>👋</b>Добавляй друзей по нику — заявка придёт им прямо в лаунчер</li>
      <li><b>🟢</b>Видно, кто сейчас в сети и на каком сервере играет</li>
      <li><b>💬</b>Переписывайся с друзьями прямо в лаунчере</li>
    </ul>
    <button class="btn big-btn" id="frLogin">Войти через сайт</button>
    <p class="muted small">Нужен аккаунт на mogglauncher.fun — тот же, с которого скачивал лаунчер. Пароль в лаунчер вводить не нужно.</p></div>`;
  $('#frLogin').onclick = frLogin;
}

/* ------------------------------------------------------------------ чат с другом */
const frTime = ts => new Date(ts * 1000).toLocaleTimeString(({ en: 'en-GB', uk: 'uk-UA' })[I18N.lang] || 'ru-RU', { hour: '2-digit', minute: '2-digit' });
const CTX_ICON = {
  reply: '<svg viewBox="0 0 24 24"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11Z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M15 4.5 19.5 9l-3 1.5-3.5 3.5.5 4-1.5 1.5-3.5-3.5L4 20.5M8.5 15.5 5 12l1.5-1.5 4 .5L14 7.5Z"/></svg>',
  unpin: '<svg viewBox="0 0 24 24"><path d="M15 4.5 19.5 9l-3 1.5-3.5 3.5.5 4-1.5 1.5-3.5-3.5L4 20.5M8.5 15.5 5 12l1.5-1.5 4 .5L14 7.5Z"/><path d="M3 3l18 18"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  select: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 21h4"/></svg>',
  bellOff: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l1.5 2H8"/><path d="M10 21h4M3 3l18 18"/></svg>',
  clear: '<svg viewBox="0 0 24 24"><path d="M14 4l6 6M4 20l6-1 9-9-5-5-9 9Z"/><path d="M9 15l-1-1"/></svg>',
  block: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
  unblock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>',
  photo: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/></svg>',
  fwd: '<svg viewBox="0 0 24 24"><path d="M14 5v4c-6 0-9.5 2.5-11 9 2.5-3.5 6-5 11-5v4l7-6Z"/></svg>',
  group: FR_ICON.group, plus: FR_ICON.plus, out: FR_ICON.out,
};

/* черновики: недописанное сообщение остаётся в поле, даже если ушёл в другой чат или закрыл лаунчер */
const frDraftKey = c => c ? (c.gid ? 'g:' + c.gid : 'dm:' + String(c.nick || '').toLowerCase()) : '';
function frDrafts() {
  if (!FR.drafts) { try { FR.drafts = JSON.parse(localStorage.getItem('mogg_drafts:' + (FR.nick || '')) || '{}') || {}; } catch { FR.drafts = {}; } }
  return FR.drafts;
}
function frDraftSet(c, text) {
  const d = frDrafts(), k = frDraftKey(c);
  if (!k) return;
  const was = !!d[k];
  if (text && text.trim()) d[k] = text.slice(0, 500); else delete d[k];
  try { localStorage.setItem('mogg_drafts:' + (FR.nick || ''), JSON.stringify(d)); } catch { }
  return was !== !!d[k];  // появился или пропал — список друзей стоит перерисовать
}
const frDraftOf = c => frDrafts()[frDraftKey(c)] || '';

function frOpenChat(nick) {
  frFilesLeave();
  FR.chat = { nick, inviteUnread: FR.data?.friends?.find(f=>f.nick === nick)?.unread || FR.unread[nick] || 0, last: 0, since: 0, loading: false, ready: false, msgs: new Map(), reply: null, select: false, selected: new Set(), pinned: null };
  FR.mode = 'chat';
  frRender();
  frChatPoll();
}

function frOpenGroup(gid) {
  frFilesLeave();
  const g = frGroup(gid);
  FR.chat = { gid, inviteUnread: g?.unread || FR.unread['g:' + gid] || 0, nick: g ? g.name : '', last: 0, since: 0, loading: false, ready: false, msgs: new Map(), reply: null, select: false, selected: new Set(), pinned: null };
  FR.mode = 'chat';
  frRender();
  frChatPoll();
}

/* личный чат и чат группы ходят на сервер по разным адресам — остальное у них общее */
const frApi = {
  get: c => c.gid ? api.groups_chat_get(c.gid, c.last, c.since) : api.friends_chat_get(c.nick, c.last, c.since),
  send: (c, text, reply, voice, img, ttl) => c.gid ? api.groups_chat_send(c.gid, text, reply, voice, img, frMentionNicks(c, text), ttl || 0) : api.friends_chat_send(c.nick, text, reply, voice, img, ttl || 0),
  del: (c, ids) => c.gid ? api.groups_chat_delete(c.gid, ids) : api.friends_chat_delete(c.nick, ids),
  edit: (c, mid, text) => c.gid ? api.groups_chat_edit(c.gid, mid, text, frMentionNicks(c, text)) : api.friends_chat_edit(c.nick, mid, text),
  react: (c, mid, emoji) => c.gid ? api.groups_chat_react(c.gid, mid, emoji) : api.friends_chat_react(c.nick, mid, emoji),
};
const frWho = m => m.mine ? 'Ты' : (m.nick || FR.chat.nick);
const FR_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '👎', '🔥', '🎉'];

function frMentionNicks(c, text) {
  if (!c.gid) return [];
  const g = frGroup(c.gid), members = (g && g.members) || [];
  const allowed = new Map(members.map(m => [m.nick.toLowerCase(), m.nick]));
  return [...new Set([...String(text || '').matchAll(/(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{3,16})\b/g)]
    .map(m => allowed.get(m[1].toLowerCase())).filter(n => n && n.toLowerCase() !== FR.nick.toLowerCase()))].slice(0, 10);
}

function frMentionAt(inp) {
  const before = inp.value.slice(0, inp.selectionStart ?? inp.value.length);
  const m = /(^|[^A-Za-z0-9_@])@([A-Za-z0-9_]*)$/.exec(before);
  if (!m) return null;
  let end = before.length;
  while (end < inp.value.length && /[A-Za-z0-9_]/.test(inp.value[end])) end++;
  return { start: before.length - m[2].length - 1, end, query: m[2].toLowerCase() };
}

function frMentionHide() {
  const list = $('#frMentionList');
  if (!list) return;
  list.hidden = true;
  list._members = [];
}

function frMentionActive(index) {
  const list = $('#frMentionList');
  if (!list || !list._members?.length) return;
  list._active = (index + list._members.length) % list._members.length;
  list.querySelectorAll('[role="option"]').forEach((row, i) => {
    row.classList.toggle('active', i === list._active);
    row.setAttribute('aria-selected', i === list._active ? 'true' : 'false');
  });
  list.querySelectorAll('[role="option"]')[list._active]?.scrollIntoView({ block: 'nearest' });
}

function frMentionSuggest() {
  const c = FR.chat, inp = $('#frChatIn'), list = $('#frMentionList');
  if (!c?.gid || !inp || !list || document.activeElement !== inp) return frMentionHide();
  const at = frMentionAt(inp);
  if (!at) return frMentionHide();
  const members = (frGroup(c.gid)?.members || []).filter(m => !m.me && m.nick.toLowerCase().startsWith(at.query));
  list._members = members;
  list._at = at;
  list._active = 0;
  list.innerHTML = members.length
    ? members.map((m, i) => `<button type="button" class="fr-mention-option${i ? '' : ' active'}" role="option" aria-selected="${i ? 'false' : 'true'}" data-index="${i}">
        ${frAvatar(m.nick, m.online ? 'on mini' : 'off mini', m.avatar)}<span>@${esc(m.nick)}</span>${m.online ? '<small>в сети</small>' : ''}</button>`).join('')
    : '<div class="fr-mention-empty">Участник не найден</div>';
  list.hidden = false;
}

function frMentionPick(index) {
  const inp = $('#frChatIn'), list = $('#frMentionList');
  const member = list?._members?.[index], at = list?._at;
  if (!inp || !member || !at) return;
  const before = inp.value.slice(0, at.start), after = inp.value.slice(at.end);
  const insert = '@' + member.nick + (after.startsWith(' ') ? '' : ' ');
  if (before.length + insert.length + after.length > inp.maxLength) return;
  inp.value = before + insert + after;
  inp.focus();
  inp.setSelectionRange(before.length + insert.length, before.length + insert.length);
  frMentionHide();
  inp.dispatchEvent(new Event('input', { bubbles: true }));
}

function frMentionKey(e) {
  const list = $('#frMentionList');
  if (!list || list.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); frMentionHide(); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list._members?.length) {
    e.preventDefault(); frMentionActive(list._active + (e.key === 'ArrowDown' ? 1 : -1));
  } else if ((e.key === 'Enter' || e.key === 'Tab') && list._members?.length) {
    e.preventDefault(); frMentionPick(list._active);
  }
}

function frCloseChat() {
  window.MoggChatTools?.dispose();
  frFilesLeave();
  frCtxClose();
  frRecStop(false);
  frVoiceStop();
  FR.chat = null; FR.mode = '';
  frRender();
  frLoad();
}

const FR_CHAT_THEMES = {
  mint: 'Мятный космос', ice: 'Лунный иней', violet: 'Лиловая ночь',
  amber: 'Янтарный вечер', graphite: 'Графит',
};

function frChatThemeKey(chat) {
  const peer = chat.gid ? 'group:' + chat.gid : 'friend:' + chat.nick.toLowerCase();
  return 'mogg-chat-theme:' + (FR.nick || '').toLowerCase() + ':' + peer;
}

function frChatTheme(chat) {
  const saved = localStorage.getItem(frChatThemeKey(chat));
  return Object.hasOwn(FR_CHAT_THEMES, saved) ? saved : 'mint';
}

function frChatThemeModal(chat, box) {
  const current = frChatTheme(chat);
  const card = openModal(`<div class="m-head"><div><h2>Оформление чата</h2><p>Выбери тему для этого чата.</p></div>
    <button class="m-x" aria-label="Закрыть">${FR_ICON.x}</button></div>
    <div class="fr-theme-grid">${Object.entries(FR_CHAT_THEMES).map(([id, name]) =>
      `<button class="fr-theme-option" type="button" data-chat-theme="${id}" aria-pressed="${id === current}">
        <span class="fr-theme-preview" aria-hidden="true"><i></i><i></i></span><b>${name}</b>
      </button>`).join('')}</div>`);
  for (const option of card.querySelectorAll('.fr-theme-option')) {
    option.addEventListener('click', () => {
      const theme = option.dataset.chatTheme;
      if (!Object.hasOwn(FR_CHAT_THEMES, theme)) return;
      localStorage.setItem(frChatThemeKey(chat), theme);
      if (FR.chat === chat) box.querySelector('.fr-chatbox').dataset.chatTheme = theme;
      closeModal();
    });
  }
}

function frRenderChat(box) {
  const c = FR.chat;
  if (FR.mode !== 'chat-open') {
    FR.mode = 'chat-open';
    const fr0 = !c.gid && FR.data && FR.data.friends.find(z => z.nick === c.nick);
    const g0 = c.gid && frGroup(c.gid);
    const head = c.gid
      ? `${g0 ? frGroupAva(g0) : ''}<div class="fr-main"><b><span id="frGTitle">${esc(c.nick)}</span> <span class="fr-mute-ico" id="frMuteIco" title="Уведомления выключены" hidden>${CTX_ICON.bellOff}</span></b><span class="fr-st fr-gst" id="frChatSt"></span></div>`
      : `${frAvatar(c.nick, 'off' + frFrame(fr0))}<div class="fr-main"><div class="fr-profile-line"><b>${fr0 ? frNick(fr0) : esc(c.nick)}</b>${frProfileButton(true)}${frRole(fr0 && fr0.role, fr0 && fr0.roleName)}${frFriendTag(fr0)} <span class="fr-mute-ico" id="frMuteIco" title="Уведомления выключены" hidden>${CTX_ICON.bellOff}</span></div><span class="fr-st" id="frChatSt"></span></div>`;
    box.innerHTML = `<div class="fr-chatbox glass${c.gid ? ' group' : ''}" data-chat-theme="${frChatTheme(c)}">
      <div class="fr-chat-head">
        <button class="icon-btn fr-back" id="frBack" title="К списку друзей">${FR_ICON.back}</button>
        ${head}
        <button class="icon-btn fr-e2e" id="frE2e" title="Сквозное шифрование" hidden>${CI.lock}</button>
        <button class="icon-btn fr-hcall" id="frHCall" title="${c.gid ? 'Позвонить в группу — вызов придёт всем, кто в сети' : 'Позвонить'}">${CI.phone}</button>
        <button class="linkbtn fr-theme-trigger" type="button" id="frTheme" title="Оформление чата">Тема</button>
        <button class="icon-btn fr-more" id="frMore" title="Ещё">${CTX_ICON.dots}</button>
      </div>
      <div class="fr-e2e-note" id="frE2eNote" hidden></div>
      <div class="fr-pin" id="frPin" hidden>${CTX_ICON.pin}<div class="fr-pin-txt"><b>Закреплённое сообщение</b><span id="frPinText"></span></div>
        <button class="icon-btn" id="frUnpin" title="Открепить">${FR_ICON.x}</button></div>
      <div class="fr-selbar" id="frSelBar" hidden><b id="frSelN"></b><span class="flex"></span>
        <button class="btn ghost sm" id="frSelFwd">${CTX_ICON.fwd}<span>Переслать</span></button>
        <button class="btn ghost sm" id="frSelCopy">${CTX_ICON.copy}<span>Копировать</span></button>
        <button class="btn danger sm" id="frSelDel">${CTX_ICON.del}<span>Удалить</span></button>
        <button class="icon-btn" id="frSelX" title="Отменить выделение">${FR_ICON.x}</button></div>
      <div class="fr-msgs" id="frMsgs"><div class="fr-loading"><span class="spinner"></span>Загружаю переписку…</div></div>
      <div class="fr-reply" id="frReply" hidden>${CTX_ICON.reply}<div class="fr-reply-txt"><b id="frReplyWho"></b><span id="frReplyText"></span></div>
        <button class="icon-btn" id="frReplyX" title="Не отвечать">${FR_ICON.x}</button></div>
      <div class="fr-reply fr-editbar" id="frEditBar" hidden><span>✏️</span><div class="fr-reply-txt"><b>Редактирование сообщения</b><span>Изменения увидят участники чата</span></div>
        <button class="icon-btn" id="frEditX" title="Отменить редактирование">${FR_ICON.x}</button></div>
      <div class="fr-blocked" id="frBlocked" hidden>${CTX_ICON.block}<span>Ты заблокировал ${esc(c.nick)} — вы не можете писать друг другу</span>
        <button class="btn ghost sm" id="frUnblockBtn">Разблокировать</button></div>
      <div class="fr-typing" id="frTyping" hidden><i></i><i></i><i></i><span></span></div>
      <section id="frFiles" aria-label="Вложения" hidden></section>
      <form class="fr-chat-form" id="frChatForm" autocomplete="off">
        <button class="icon-btn fr-mic" type="button" id="frAttach" aria-label="Прикрепить файлы">
          <svg viewBox="0 0 24 24"><path d="M21 11 12 20A6 6 0 0 1 3.5 11.5l9-9A4 4 0 0 1 18 8L9 17a2 2 0 1 1-3-3l8-8"/></svg>
        </button>
        <div class="fr-chat-entry">
          ${c.gid ? '<div class="fr-mention-list" id="frMentionList" role="listbox" hidden></div>' : ''}
          <textarea id="frChatIn" rows="1" maxlength="500" spellcheck="false" placeholder="${c.gid ? 'Напиши в группу… @ник — упомянуть' : 'Напиши сообщение…'}"${c.gid ? ' aria-autocomplete="list" aria-controls="frMentionList"' : ''}></textarea>
        </div>
        <button class="icon-btn fr-mic" type="button" id="frShot" title="Отправить скриншот">${CTX_ICON.photo}</button>
        <button class="icon-btn fr-mic" type="button" id="frMic" title="Записать голосовое (до 60 секунд)">${FR_ICON.mic}</button>
        <button class="btn" type="submit" title="Отправить">${FR_ICON.send}</button>
      </form>
      <div class="fr-rec" id="frRec" hidden><i class="fr-rec-dot"></i><b id="frRecT">0:00</b><span class="fr-rec-bars" id="frRecBars">${'<i></i>'.repeat(28)}</span>
        <span class="muted small">до 1:00</span>
        <button class="icon-btn" type="button" id="frRecX" title="Отменить запись">${FR_ICON.x}</button>
        <button class="btn" type="button" id="frRecOk" title="Отправить голосовое">${FR_ICON.send}</button></div></div>`;
    $('#frBack').onclick = frCloseChat;
    if (!c.gid) $('.fr-profile-eye').onclick = () => {
      if (FR.chat === c && !c.blocked) openPlayerProfile(c.nick);
    };
    $('#frTheme').onclick = () => frChatThemeModal(c, box);
    if ($('#frHCall')) $('#frHCall').onclick = () => c.gid ? callStartGroup(c.gid) : callStart(c.nick);
    $('#frE2e').onclick = () => frE2eModal();
    frE2eLoad(true);
    $('#frMore').onclick = e => {
      e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect();
      if (c.gid) frGroupMenu(c.gid, r.right - 220, r.bottom + 6); else frFriendMenu(c.nick, r.right - 220, r.bottom + 6);
    };
    $('#frUnblockBtn').onclick = () => frBlock(c.nick, false);
    const f0 = c.gid ? frGroup(c.gid) : FR.data && FR.data.friends.find(z => z.nick === c.nick);
    frChatFlags(!c.gid && !!(f0 && f0.blocked), !!(f0 && f0.muted));
    $('#frChatForm').onsubmit = e => { e.preventDefault(); frChatSend(); };
    $('#frAttach').onclick = () => frFilesPick(c);
    $('#frChatIn').addEventListener('paste', e => frFilesPaste(c, e));
    frFilesTray(c);
    $('#frMic').onclick = frRecStart;
    $('#frShot').onclick = frImgPick;
    const draft = frDraftOf(c);
    if (draft) { const inp = $('#frChatIn'); inp.value = draft; setTimeout(() => { inp.focus(); inp.setSelectionRange(draft.length, draft.length); frMentionSuggest(); }, 50); }
    $('#frChatIn').addEventListener('input', () => { if (FR.chat && !FR.chat.edit) frDraftSet(FR.chat, $('#frChatIn').value); });
    if (c.gid) {
      const inp = $('#frChatIn'), list = $('#frMentionList');
      inp.addEventListener('input', frMentionSuggest);
      inp.addEventListener('click', frMentionSuggest);
      inp.addEventListener('keyup', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') frMentionSuggest(); });
      inp.addEventListener('keydown', frMentionKey);
      inp.addEventListener('blur', frMentionHide);
      list.addEventListener('mousedown', e => e.preventDefault());
      list.addEventListener('mouseover', e => { const row = e.target.closest('[data-index]'); if (row) frMentionActive(+row.dataset.index); });
      list.addEventListener('click', e => { const row = e.target.closest('[data-index]'); if (row) frMentionPick(+row.dataset.index); });
    }
    $('#frChatIn').addEventListener('input', () => {  // «печатает…» — не чаще раза в 3 секунды
      const cc = FR.chat;
      if (!cc || !$('#frChatIn').value.trim() || Date.now() - (cc.typedAt || 0) < 3000) return;
      cc.typedAt = Date.now();
      (cc.gid ? api.chat_typing(null, cc.gid) : api.chat_typing(cc.nick, null)).catch?.(() => { });
    });
    $('#frRecX').onclick = () => frRecStop(false);
    $('#frRecOk').onclick = () => frRecStop(true);
    $('#frReplyX').onclick = () => frSetReply(null);
    $('#frEditX').onclick = frEditCancel;
    $('#frUnpin').onclick = () => frPin(null);
    $('#frPin').onclick = e => { if (!e.target.closest('#frUnpin') && FR.chat.pinned) frOpenPin(); };
    $('#frSelX').onclick = () => frSelect(false);
    $('#frSelCopy').onclick = () => frCopy([...FR.chat.selected]);
    $('#frSelFwd').onclick = () => frForwardAsk([...FR.chat.selected]);
    $('#frSelDel').onclick = () => frDeleteAsk([...FR.chat.selected]);
    const box2 = $('#frMsgs');
    box2.addEventListener('contextmenu', frCtxOpen);
    // меню закрываем, только когда игрок сам листает чат (колёсиком) — а не когда чат сам
    // прокрутился вниз из‑за нового сообщения от друга
    box2.addEventListener('wheel', frCtxClose, { passive: true });
    box2.addEventListener('click', e => {
      const vote = e.target.closest('.fr-poll-vote');
      if (vote) return frVote(vote);
      const react = e.target.closest('.fr-react');
      if (react) return frReact(+react.closest('.fr-msg').dataset.id, react.dataset.emoji);
      if (e.target.closest('[data-recall]')) return callStart(FR.chat.nick);
      const v = e.target.closest('.fr-voice');
      if (v && !(FR.chat.select && v.closest('.fr-msg[data-id]'))) return frVoiceClick(v, e);
      const im = e.target.closest('.fr-img.ok img');
      if (im && !FR.chat.select) return frImgView(im.src);
      const q = e.target.closest('.fr-quote');
      if (q) return frJump(+q.dataset.jump);
      const m = e.target.closest('.fr-msg');
      if (m && m.classList.contains('failed')) return frRetry(m);
      if (m && FR.chat.select && m.dataset.id) frToggleSel(+m.dataset.id);
    });
    setTimeout(() => $('#frChatIn')?.focus(), 60);
    frCallBar();
    window.ChatPlus?.mount(c);
    window.MoggFormat?.mount(c);
    window.MoggChatTools?.mount(c);
    window.MoggSpeech?.mount(c);
  }
  frChatHead();
  if (Date.now() - (c.e2eAt || 0) > 20000) frE2eLoad();
}

/* ------------------------------------------------------------------ сквозное шифрование в чате */
async function frE2eLoad(first) {
  const c = FR.chat;
  if (!c) return;
  c.e2eAt = Date.now();
  let r;
  try { r = await api.e2e_info(c.gid ? { gid: c.gid } : { nick: c.nick }); } catch { r = null; }
  if (FR.chat !== c || !r) return;
  c.e2e = r;
  const btn = $('#frE2e'), note = $('#frE2eNote');
  if (!btn || !note) return;
  btn.hidden = !r.on;
  btn.classList.toggle('on', !!r.on);
  let html = '';
  if (!r.on) {
    html = CI.lock + '<span>Ждём ключи шифрования. Пока отправка недоступна. Проверь подключение и попроси друга открыть последнюю версию Mogg.</span>';
    note.className = 'fr-e2e-note old';
  } else if (r.on && r.notice) {
    const who = c.gid ? 'У одного из участников' : `У ${esc(c.nick)}`;
    html = `${CI.lock}<span>${r.notice === 'bad'
      ? `${who} неожиданно сменился ключ шифрования. Отправка приостановлена. Сверьте код безопасности. Если ключ не восстановится, другу нужно переподключить аккаунт.`
      : `${who} новый ключ шифрования — он зашёл в лаунчер на другом компьютере или переустановил его.`}</span>
      ${c.gid ? '' : '<button class="btn ghost sm" data-e="code">Сверить код</button>'}<button class="btn ghost sm" data-e="ok">Понятно</button>`;
    note.className = 'fr-e2e-note' + (r.notice === 'bad' ? ' bad' : '');
  }
  note.hidden = !html;
  if (note.dataset.h !== html) {
    note.dataset.h = html;
    note.innerHTML = html;
    note.onclick = e => {
      const b = e.target.closest('[data-e]');
      if (!b) return;
      if (b.dataset.e === 'code') frE2eModal();
      if (b.dataset.e === 'ok') { api.e2e_seen(c.gid ? '' : c.nick); note.hidden = true; if (c.e2e) c.e2e.notice = null; }
    };
  }
}

function frE2eModal() {
  const c = FR.chat;
  if (!c || !c.e2e) return;
  if (c.gid || !c.e2e.code) {
    const card = openModal(`<div class="m-head"><div class="m-icon ok">${CI.lock}</div>
        <div><h2>Сквозное шифрование</h2><p>Сообщения, голосовые и скриншоты в этой группе шифруются на компьютере отправителя.
          Прочитать их могут только участники группы — сервер хранит лишь шифр.</p></div>
        <button class="m-x">${X_ICON}</button></div>
      <div class="m-actions"><span class="flex"></span><button class="btn m-x2">Понятно</button></div>`);
    $('.m-x2', card).onclick = closeModal;
    return;
  }
  callCodeModal(c.nick, c.e2e.code);
}

/* звонок в истории переписки — строка посередине */
function frCallMsg(m) {
  const el = document.createElement('div');
  const s = m.call.s, mine = m.mine;  // mine — звонил я
  const miss = !mine && (s === 'missed' || s === 'cancel');
  el.className = 'fr-callmsg' + (miss ? ' miss' : '') + (mine ? ' me' : '');
  if (m.id) el.dataset.id = m.id;
  const label = s === 'ok' ? (mine ? 'Исходящий звонок' : 'Входящий звонок')
    : s === 'missed' ? (mine ? 'Нет ответа' : 'Пропущенный звонок')
      : s === 'declined' ? (mine ? 'Звонок отклонён' : 'Ты отклонил звонок')
        : s === 'cancel' ? (mine ? 'Отменённый звонок' : 'Пропущенный звонок')
          : s === 'busy' ? (mine ? 'Друг был занят' : 'Звонок, пока ты разговаривал') : 'Звонок';
  el.innerHTML = `<span class="fr-callmsg-ico">${s === 'ok' ? CI.phone : CI.hang}</span>
    <span class="fr-callmsg-t"><b></b><small></small></span>
    <button type="button" class="icon-btn" data-recall title="Позвонить">${CI.phone}</button>`;
  $('b', el).textContent = label;
  $('small', el).textContent = (s === 'ok' && m.call.dur ? callFmt(m.call.dur) + ' · ' : '') + frTime(m.at);
  return el;
}

/* статус друга в шапке чата — обновляется вместе со списком */
function frChatHead() {
  const c = FR.chat, st = $('#frChatSt');
  if (!c || !st) return;
  if (c.gid) {  // группа: название, сколько участников и кто в сети
    const g = frGroup(c.gid);
    if (!g) return;
    c.nick = g.name;
    const on = g.members.filter(m => m.online && !m.me).map(m => m.nick);
    const text = frMembers(g.members.length) + (on.length ? ` · в сети: ${on.join(', ')}` : '');
    if (st.dataset.v !== text) { st.dataset.v = text; st.textContent = text; }
    const t = $('#frGTitle');
    if (t && t.textContent !== g.name) t.textContent = g.name;
    const mute = $('#frMuteIco');
    if (mute) mute.hidden = !g.muted;
    const ava = $('.fr-chat-head .fr-gava'), key = g.members.map(m => m.nick + (m.avatar || '') + (FR.ava.get(m.avatar) || '')).join('|');
    if (ava && ava.dataset.k !== key) ava.outerHTML = frGroupAva(g).replace('<span ', `<span data-k="${esc(key)}" `);
    frCallBar();  // в группе мог начаться или закончиться звонок
    return;
  }
  const f = FR.data && FR.data.friends.find(x => x.nick === c.nick);
  const w = f ? frWhere(f) : { dot: 'off', title: 'Не в сети' };
  const text = w.title + (w.srv ? ' ' + w.srv : '');
  if (st.dataset.v !== text) {
    st.dataset.v = text;
    st.innerHTML = `<i class="fr-dot ${w.dot}"></i><span>${esc(w.title)}</span>${w.srv ? ` <span class="fr-srv">${esc(w.srv)}</span>` : ''}`;
  }
  const fav = (f && f.avatar) || '', ava = $('.fr-chat-head .fr-ava'), key = w.dot + '|' + fav + '|' + (FR.ava.get(fav) || '') + frFrame(f);
  if (ava && ava.dataset.k !== key) {  // статус, картинка или рамка друга поменялись
    ava.outerHTML = frAvatar(c.nick, w.dot + frFrame(f), f && f.avatar).replace('<span ', `<span data-k="${esc(key)}" `);
  }
}

function frQuote(q) {
  const el = document.createElement('div');
  el.className = 'fr-quote';
  el.dataset.jump = q.id;
  const who = document.createElement('b'); who.textContent = frWho(q);
  const tx = document.createElement('span'); tx.textContent = q.deleted ? 'Сообщение удалено' : q.voice ? '🎤 Голосовое сообщение' : q.img && !q.text ? '🖼 Скриншот' : q.text;
  if (q.partial) tx.textContent = '«' + tx.textContent + '»';
  if (q.deleted) tx.classList.add('gone');
  el.append(who, tx);
  return el;
}

function frText(el, text, card) {
  if (window.MoggFormat) return MoggFormat.render(el, text, card, !!FR.chat?.gid);
  el.replaceChildren();
  const s = String(text || '');
  if (!(FR.chat && FR.chat.gid)) { el.textContent = s; return; }
  const re = /@([A-Za-z0-9_]{3,16})\b/g;
  let at = 0, match;
  while ((match = re.exec(s))) {
    el.append(document.createTextNode(s.slice(at, match.index)));
    const mark = document.createElement('span');
    mark.className = 'fr-mention'; mark.textContent = match[0];
    el.append(mark); at = re.lastIndex;
  }
  el.append(document.createTextNode(s.slice(at)));
}

function frReactionRow(m) {
  const row = document.createElement('div');
  row.className = 'fr-reactions';
  for (const r of m.reactions || []) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'fr-react' + (r.mine ? ' mine' : '');
    b.dataset.emoji = r.emoji; b.textContent = `${r.emoji} ${r.count}`;
    b.title = r.mine ? 'Убрать реакцию' : 'Поставить реакцию';
    row.append(b);
  }
  return row;
}

function frApplyChanged(m) {
  const c = FR.chat;
  if (!c || !c.msgs.has(m.id)) return;
  c.msgs.set(m.id, m);
  const el = document.querySelector(`#frMsgs .fr-msg[data-id="${m.id}"]`);
  if (!el) return;
  const tx = el.querySelector('.fr-msg-t');
  if (tx) { frText(tx, m.text, m.card); tx.hidden = !m.text; }
  window.MoggChatTools?.updated(c, m, el);
  const poll = el.querySelector('.fr-poll');
  if (poll && m.poll) poll.replaceWith(frPollOptions(m.poll));
  let row = el.querySelector('.fr-reactions');
  const replacement = frReactionRow(m);
  if (row) row.replaceWith(replacement); else el.insertBefore(replacement, el.querySelector('small'));
  row = replacement; row.hidden = !row.childElementCount;
  let edited = el.querySelector('.fr-edited');
  if (m.edited && !edited) {
    edited = document.createElement('span'); edited.className = 'fr-edited';
    el.querySelector('small')?.prepend(edited);
  }
  if (edited) edited.textContent = 'изменено · ';
  document.querySelectorAll(`#frMsgs .fr-quote[data-jump="${m.id}"] span`).forEach(s => { s.textContent = m.text; });
  if (c.pinned && c.pinned.id === m.id) { c.pinned.text = m.text; $('#frPinText').textContent = m.text; }
}

function frAppendMsgs(list, localFile = false) {
  const box = $('#frMsgs');
  if (!box) return;
  if (!FR.chat.ready) {
    box.innerHTML = '';
    FR.chat.ready = true;
  }
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  for (const m of list) {
    if (m.id <= FR.chat.last) continue;
    // Ответ на загрузку может опередить опрос и пропустить входящее сообщение.
    // До следующего опроса показываем файл, не сдвигая курсор истории.
    if (!localFile) FR.chat.last = m.id;
    if (FR.chat.msgs.has(m.id)) {
      const local = box.querySelector('.fr-file-local[data-id="' + Number(m.id) + '"]');
      if (local) local.classList.remove('fr-file-local');
      continue;
    }
    // своё сообщение уже показано заранее (ещё летело на сервер) — просто «оживляем» тот же пузырь
    const pending = m.mine && !m.sys && !m.poll && !m.bundle && [...box.querySelectorAll('.fr-msg.pending')].find(e =>
      m.voice ? e.dataset.voice === m.voice.key : m.img ? e.dataset.img === m.img.key
        : !e.dataset.voice && !e.dataset.img && (m.nonce && e.dataset.nonce ? m.nonce === e.dataset.nonce : e.dataset.text === m.text));
    if (pending) { frConfirm(pending, m); continue; }
    FR.chat.msgs.set(m.id, m);
    const el = frBubble(m);
    if (localFile) el.classList.add('fr-file-local');
    const firstPending = box.querySelector('.fr-msg.pending, .fr-file-local');
    if (firstPending && !m.mine) box.insertBefore(el, firstPending); else box.append(el);  // ещё не ушедшие — внизу
  }
  frEmpty();
  if (nearBottom || list.some(m => m.mine)) box.scrollTop = box.scrollHeight;
}

function frBubble(m) {
  if (m.call && !(FR.chat && FR.chat.gid)) return frCallMsg(m);
  const el = document.createElement('div');
  if (m.sys) {  // «Alex добавил: Bob» — строка посередине, без пузыря
    el.className = 'fr-sys';
    el.textContent = frSysText(m.info || {});
    return el;
  }
  el.className = 'fr-msg ' + (m.mine ? 'me' : 'them');
  if (m.id) el.dataset.id = m.id;
  if (FR.chat && FR.chat.gid && !m.mine) {  // в группе — кто написал
    const a = document.createElement('b');
    a.className = 'fr-author';
    a.style.setProperty('--h', frHue(m.nick || '?'));
    a.textContent = m.nick || '?';
    el.append(a);
  }
  if (m.fwd) {  // «Переслано от Васи» — подпись ставит сервер
    const f = document.createElement('span');
    f.className = 'fr-fwd';
    f.innerHTML = CTX_ICON.fwd;
    f.append(document.createTextNode(`Переслано от ${m.fwd}`));
    el.append(f);
  }
  if (m.reply) el.append(frQuote(m.reply));
  if (m.img) { el.append(frImgEl(m.img)); el.classList.add('has-img'); }
  if (m.bundle && Array.isArray(m.files)) el.append(frFilesReceived(m));
  const t = m.voice ? frVoiceEl(m.voice) : document.createElement('span');
  if (!m.voice) { t.className = 'fr-msg-t'; frText(t, m.text, m.card); if (!m.text) t.hidden = true; }
  const tm = document.createElement('small'); tm.textContent = frTime(m.at);
  if (m.edited) {
    const edited = document.createElement('span'); edited.className = 'fr-edited'; edited.textContent = 'изменено · ';
    tm.prepend(edited);
  }
  if (m.mine) {
    // галочки как в Telegram: часики — летит, одна — отправлено, две — прочитано
    const tk = document.createElement('span');
    tk.className = 'fr-ticks' + (m.read || (m.id && m.id <= (FR.chat.readUpTo || 0)) ? ' read' : '');
    tk.innerHTML = '<svg viewBox="0 0 20 12"><path class="p1" d="M1.5 6.5 5 10l7-8"/><path class="p2" d="M9.5 9.2l.8.8 7.2-8"/></svg>';
    tm.append(tk);
  }
  const reactions = frReactionRow(m);
  reactions.hidden = !reactions.childElementCount;
  el.append(t);
  if (m.voice) window.MoggSpeech?.voice(t);
  window.ChatPlus?.stamp(el, m);
  if (m.poll) el.append(frPollOptions(m.poll));
  el.append(reactions, tm);
  return el;
}

/* друг прочитал — две галочки у всех моих сообщений до этого номера */
function frMarkRead(upTo) {
  if (!upTo || upTo <= (FR.chat.readUpTo || 0)) return;
  FR.chat.readUpTo = upTo;
  document.querySelectorAll('#frMsgs .fr-msg.me[data-id] .fr-ticks:not(.read)').forEach(tk => {
    if (+tk.closest('.fr-msg').dataset.id <= upTo) tk.classList.add('read');
  });
}

/* пузырь, показанный сразу при отправке, получил настоящий номер с сервера */
function frConfirm(el, m) {
  const textBox = el.querySelector('.fr-msg-t');
  if (textBox && m.card) frText(textBox, m.text, m.card);
  el.classList.remove('pending', 'failed');
  el.dataset.id = m.id;
  delete el.dataset.text;
  el.title = '';
  FR.chat.msgs.set(m.id, m);
  window.ChatPlus?.stamp(el, m);
  window.MoggChatTools?.updated(FR.chat, m, el);
  // Only polling advances the cursor, so a concurrent incoming message cannot be skipped.
  if (m.read || m.id <= (FR.chat.readUpTo || 0)) el.querySelector('.fr-ticks')?.classList.add('read');
}

function frEmpty() {
  const box = $('#frMsgs');
  if (!box || !FR.chat.ready) return;
  const has = box.querySelector('.fr-msg, .fr-sys, .fr-callmsg');
  const empty = box.querySelector('.fr-chat-empty');
  if (!has && !empty) box.insertAdjacentHTML('beforeend', '<div class="fr-chat-empty">Тут пока пусто. Напиши первым — например, позови на сервер 🙂</div>');
  if (has && empty) empty.remove();
}

function frRemoveMsgs(ids) {
  for (const id of ids) {
    FR.chat.msgs.delete(id);
    FR.chat.selected.delete(id);
    const el = $(`#frMsgs .fr-msg[data-id="${id}"]`);
    if (el) { el.classList.add('gone'); setTimeout(() => el.remove(), 250); }
    // цитаты удалённого сообщения
    document.querySelectorAll(`#frMsgs .fr-quote[data-jump="${id}"] span`).forEach(s => { s.textContent = 'Сообщение удалено'; s.classList.add('gone'); });
    if (FR.chat.reply && FR.chat.reply.id === id) frSetReply(null);
    if (FR.chat.pinned?.id === id) frShowPin(null);
  }
  setTimeout(frEmpty, 260);
  frSelBar();
}

function frShowPin(p) {
  FR.chat.pinned = p;
  const bar = $('#frPin');
  if (!bar) return;
  bar.hidden = !p;
  if (p) $('#frPinText').textContent = p.text || (p.voice ? 'Голосовое сообщение' : p.img ? 'Скриншот' : 'Сообщение');
  $('#frUnpin').hidden = !!FR.chat.gid && !FR.chat.mine;
}

async function frChatPoll() {
  const c = FR.chat;
  if (!c || c.loading) return;
  for (const group of $$('#frMsgs .fr-file-group[data-expires]')) {
    if (+group.dataset.expires <= Date.now()) frFilesExpire(group);
  }
  c.loading = true;
  const r = await frApi.get(c).catch(() => ({ ok: false, error: 'net' }));
  c.loading = false;
  if (FR.chat !== c) return;  // пока ждали — закрыли чат
  if (!r.ok) {
    if (r.error === 'f_not_friend') { toast('Чат закрыт', 'Вы больше не друзья', 'warn'); frCloseChat(); }
    if (r.error === 'g_none') { toast('Чат закрыт', FR_ERR.g_none, 'warn'); frCloseChat(); }
    return;
  }
  const before = c.last;
  window.ChatPlus?.synced(c, r);
  if (c.gid) {
    c.mine = !!r.mine;  // создатель группы может удалять любые сообщения
    if (r.messages.some(m => m.sys)) frGroupsLoad();  // поменялся состав или название
  }
  frAppendMsgs(r.messages);
  for (const m of r.changed || []) frApplyChanged(m);
  if ((r.removed || []).length) frRemoveMsgs(r.removed.filter(id => c.msgs.has(id)));
  frShowPin(r.pinned || null);
  if (r.readUpTo) frMarkRead(r.readUpTo);
  frTypingShow(c.gid ? (r.typing || []) : (r.typing ? [c.nick] : []));
  if ('blocked' in r && (r.blocked !== c.blocked || r.muted !== c.muted)) frChatFlags(!!r.blocked, !!r.muted);
  if (r.now) c.since = r.now;
  if (before && !c.muted && r.messages.some(m => !m.mine && !m.sys && m.id > before)) SFX.receive();
}

/* Отправка без ожидания: сообщение сразу появляется в чате, поле очищается — можно печатать дальше.
   На сервер сообщения уходят по очереди (порядок не путается); не ушедшее подсвечивается — клик отправит заново. */
function frChatSend() {
  const c = FR.chat, inp = $('#frChatIn');
  const text = inp.value.trim();
  if (!c || c.blocked || c.filePicking || c.fileSending) return;
  if (c.files?.length) return frFilesSend(c, text);
  if (!text) return;
  frMentionHide();
  if (c.edit) { frSubmitEdit(c, text); return; }
  const preview=!!c.cardAllowed?.();
  inp.value = '';
  frDraftSet(c, '');
  const reply = c.reply;
  frSetReply(null);
  const box = $('#frMsgs');
  if (!c.ready) { box.innerHTML = ''; c.ready = true; }
  const el = frBubble({ mine: true, text, at: Date.now() / 1000, reply: reply ? { id: reply.id, mine: reply.mine, text: reply.text, nick: reply.nick, voice: reply.voice } : null });
  el.classList.add('pending');
  el.dataset.text = text;
  box.append(el);
  frEmpty();
  box.scrollTop = box.scrollHeight;
  SFX.send();
  c.queue = c.queue || [];
  c.queue.push({ el, text, preview, reply: reply ? reply.id : null, quote: reply?.quote, original: reply?.original, ttl: window.ChatPlus?.ttl(c) || 0 });
  window.ChatPlus?.consume(c);
  frSendQueue(c);
}

async function frSendQueue(c) {
  if (c.sendingQueue) return;
  c.sendingQueue = true;
  while (c.queue.length) {  // даже если чат закрыли — уже набранное всё равно уходит
    const item = c.queue[0];
    let r;
    item.el._delivery = {ttl:item.ttl, quote:item.quote, original:item.original};
    if (item.blob && !item.key) {  // голосовое: сначала загружаем запись, потом отправляем сообщением
      r = await api.voice_upload(await frBlobUrl(item.blob), item.dur, c.gid ? { gid: c.gid } : { nick: c.nick });
      if (r.ok) { item.key = r.key; item.el.dataset.voice = r.key; }
    }
    if (item.imgData && !item.imgKey) {  // скриншот: сначала картинка, потом сообщение с ней
      r = await api.img_upload(item.imgData, c.gid ? { gid: c.gid } : { nick: c.nick }, item.w || 0, item.h || 0);
      if (r.ok) { item.imgKey = r.key; item.el.dataset.img = r.key; }
    }
    if (!item.blob && !item.imgData && window.ChatPlus && api.chat_desk) {
      r = await ChatPlus.enqueue(c, item);
      if (r.ok) { c.queue.shift(); continue; }
    } else if (!r || r.ok) r = await frApi.send(c, item.text, item.reply, item.key || null, item.imgKey || null, item.ttl);
    c.queue.shift();
    if (r.ok) {
      if (FR.chat === c && !c.msgs.has(r.message.id) && item.el.classList.contains('pending')) frConfirm(item.el, r.message);
      else if (c.msgs.has(r.message.id) && item.el.isConnected && item.el.classList.contains('pending')) item.el.remove();  // уже показал опрос
    } else {
      item.el.classList.remove('pending');
      item.el.classList.add('failed');
      item.el.title = frErr(r) + ' — нажми, чтобы отправить ещё раз';
      if (r.error !== 'net') toast('Не отправилось', frErr(r), 'warn');
    }
  }
  c.sendingQueue = false;
}

/* повторить не ушедшее сообщение (клик по красному пузырю) */
function frRetry(el) {
  const c = FR.chat;
  if (!c || !el.classList.contains('failed')) return;
  if (el.dataset.nonce && window.ChatPlus) return ChatPlus.retry(el);
  el.classList.remove('failed');
  el.classList.add('pending');
  el.title = '';
  const quote = el.querySelector('.fr-quote');
  c.queue = c.queue || [];
  const v = el._voice, im = el._img;  // голосовое / скриншот ещё в памяти — отправляем их же
  const reply = quote ? +quote.dataset.jump : null;
  c.queue.push(v ? { el, text: '', reply, blob: v.blob, dur: v.dur, key: el.dataset.voice !== 'local' ? el.dataset.voice : null }
    : im ? { el, text: im.text, reply, imgData: im.data, w: im.w, h: im.h, imgKey: el.dataset.img !== 'local' ? el.dataset.img : null }
      : { el, text: el.dataset.text, reply });
  Object.assign(c.queue.at(-1),el._delivery||{});
  frSendQueue(c);
}

/* ------------------------------------------------------------------ «печатает…» */
function frTypingShow(who) {
  const el = $('#frTyping');
  if (!el) return;
  el.hidden = !who.length;
  if (!who.length) return;
  const t = who.length === 1 ? `${who[0]} печатает…` : who.length === 2 ? `${who[0]} и ${who[1]} печатают…` : `${who.length} человека печатают…`;
  if (el.lastChild.textContent !== t) el.lastChild.textContent = t;
}

/* ------------------------------------------------------------------ пересылка */
function frForwardAsk(ids, previous = []) {
  if (FR.forwarding) return toast('Пересылка уже идёт', '', 'info');
  const c = FR.chat;
  if (!c) return;
  if (ids.some(id => c.msgs.get(id)?.bundle)) return toast('Вложения', 'Чтобы переслать файл, сначала сохрани его.', 'info');
  const list = [...new Set(ids)].map(id => c.msgs.get(id)).filter(m => m && !m.sys && !m.poll);
  if (!list.length) return;
  const friends = (FR.data ? FR.data.friends : []).filter(f => !f.blocked), groups = FR.groups || [];
  const destinations = new Map([
    ...groups.map(g => ['g:' + g.id, { target: { id: g.id }, title: g.name,
      avatar: frGroupAva(g, 'mini'), note: frMembers(g.members.length) }]),
    ...friends.map(f => ['f:' + f.nick, { target: { nick: f.nick }, title: f.nick,
      avatar: frAvatar(f.nick, (f.online ? 'on' : 'off') + ' mini', f.avatar), note: '' }]),
  ]);
  const selected = new Set(previous.filter(key => destinations.has(key)));
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${CTX_ICON.fwd}</div>
      <div><h2>Переслать сообщения</h2><p>Выбери чаты и проверь сообщения перед отправкой.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="fr-pick">${[...destinations].map(([key, dst]) => `<label class="fr-pick-row fr-forward-row">
      <input type="checkbox" value="${esc(key)}"${selected.has(key) ? ' checked' : ''}><i aria-hidden="true"></i>${dst.avatar}<span>${esc(dst.title)}</span><span class="muted small">${esc(dst.note)}</span></label>`).join('') || '<p>Нет доступных чатов.</p>'}</div>
    <p id="frForwardCount" role="status"></p>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button>
      <button class="btn" id="frForwardReview" disabled>Проверить отправку</button></div>`);
  const count = $('#frForwardCount', card), review = $('#frForwardReview', card);
  function showCount() {
    count.textContent = `Чатов выбрано: ${selected.size}. Сообщений: ${list.length}.`;
    review.disabled = !selected.size;
  }
  showCount();
  $('.m-x2', card).onclick = closeModal;
  $$('input[type="checkbox"]', card).forEach(input => input.onchange = () => {
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    showCount();
  });
  review.onclick = () => {
    const chosen = Array.from(selected, key => destinations.get(key));
    const preview = openModal(`<div class="m-head"><div><h2>Подтвердить пересылку</h2>
      <p>${list.length} ${frMsgWord(list.length)} · чатов: ${chosen.length}</p></div><button class="m-x">${X_ICON}</button></div>
      <p>${chosen.map(dst => esc(dst.title)).join(', ')}</p>
      <ol class="fr-pick">${list.map(m => `<li>${esc([m.voice && 'Голосовое сообщение', m.img && 'Изображение', m.text,
        m.call && 'Звонок'].filter(Boolean).join(' · ') || 'Сообщение')}</li>`).join('')}</ol>
      <div class="m-actions"><button class="btn ghost" id="frForwardBack">Назад</button>
      <button class="btn" id="frForwardSend">Переслать</button></div>`);
    $('#frForwardBack', preview).onclick = () => frForwardAsk(ids, [...selected]);
    const send = $('#frForwardSend', preview);
    send.onclick = async () => {
      if (FR.forwarding) return;
      FR.forwarding = true;
      send.disabled = true;
      $('#frForwardBack', preview).disabled = true;
      const source = c.gid ? { id: c.gid } : { nick: c.nick };
      let delivered = 0;
      const failed = [];
      for (const dst of chosen) {
        try {
          const result = await api.chat_forward(source, dst.target, list.map(m => m.id));
          if (result?.ok && result.sent === list.length) { delivered++; continue; }
        } catch { }
        failed.push(dst.title);
      }
      FR.forwarding = false;
      if (send.isConnected) closeModal();
      if (FR.chat === c && c.select && !failed.length) frSelect(false);
      if (delivered) SFX.send();
      toast(`Доставлено в чаты: ${delivered} из ${chosen.length}`,
        failed.length ? 'Проверь доставку в чатах: ' + failed.join(', ') : '', failed.length ? 'warn' : 'ok', 6000);
    };
  };
}

/* Вложения. Большие файлы остаются в Python. В WebView попадают только ID и миниатюры. */
const FR_FILES = new Map();
const frFilesJobId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
const frFilesLimit = () => (document.body.classList.contains('invite-edition') ? 3 : 1) * 1024 ** 3;
const frFilesTotal = files => files.reduce((total, file) => total + file.size, 0);
function frFilesSize(n) {
  const i = n >= 1024 ** 3 ? 3 : n >= 1024 ** 2 ? 2 : n >= 1024 ? 1 : 0;
  return (n / 1024 ** i).toLocaleString('ru-RU', {maximumFractionDigits: 2}) + [' Б', ' КБ', ' МБ', ' ГБ'][i];
}
function frFilesRelease(files) {
  if (files?.length) api.chat_files_release(files.map(file => file.id)).catch(() => {});
}
function frFilesLeave() {
  FR.closeAlbum?.();
  const c = FR.chat;
  if (!c) return;
  c.photoObserver?.disconnect();
  c.photoQueue?.clear();
  if (c.photoJob) api.chat_files_cancel(c.photoJob).catch(() => {});
  c.photoObserver = null;
  for (const transfer of FR_FILES.values()) if (transfer.chat === c) transfer.cancel();
  if (!c.fileSending) frFilesRelease(c.files);
  c.files = [];
  if ($('#frFiles')) frFilesTray(c);
}

window.addEventListener('mogg-files-progress', event => {
  const {job, done, total, resuming, resumed} = event.detail || {};
  if (resuming && !FR_FILES.has(job)) {
    const panel = document.createElement('div');
    panel.className = 'toast info';
    const content = document.createElement('div');
    content.style.cssText = 'min-width:0;width:100%;overflow-wrap:anywhere';
    const title = document.createElement('h5');
    title.textContent = resuming;
    content.append(title);
    panel.append(content);
    $('#toasts').append(panel);
    frFilesTransfer(null, content, 'Докачка', null, () =>
      new Promise(resolve => { FR_FILES.get(job).finish = resolve; }), job)
      .then(result => { if (result?.ok) toast('Файл сохранён', result.name, 'ok'); })
      .finally(() => panel.remove());
    return;
  }
  const task = FR_FILES.get(job);
  if (resumed) return task?.finish?.(resumed);
  if (task && Number.isFinite(done) && Number.isFinite(total) && total > 0) task.progress(done, total);
});

async function frFilesTransfer(chat, mount, label, size, run, job = frFilesJobId()) {
  const row = document.createElement('div');
  row.className = 'fr-file-transfer';
  row.innerHTML = '<span role="status"></span><progress max="100"></progress><button type="button" class="linkbtn">Отменить</button>';
  mount.append(row);
  const status = $('span', row), bar = $('progress', row), cancel = $('button', row);
  status.textContent = size ? label + ' · ' + frFilesSize(size) : label;
  cancel.onclick = () => {
    if (cancel.disabled) return;
    cancel.disabled = true;
    status.textContent = 'Отменяем…';
    api.chat_files_cancel(job).catch(() => { cancel.disabled = false; });
  };
  FR_FILES.set(job, {chat, cancel: cancel.onclick, progress(done, total) {
    if (cancel.disabled) return;
    bar.value = Math.max(0, Math.min(100, Math.floor(done / total * 100)));
    status.textContent = label + ' · ' + bar.value + '%';
  }});
  try {
    const result = await run(job);
    if (result?.ok) return result;
    if (!cancel.disabled && !result?.cancelled && result?.error && (FR.chat === chat || !chat) && (chat || !result.paused))
      toast('Вложения', String(result.error), result.paused ? 'info' : 'warn');
  } catch {
    if (!cancel.disabled && FR.chat === chat) toast('Вложения', 'Не удалось передать файл. Попробуй ещё раз.', 'warn');
  } finally {
    row.remove();
    FR_FILES.delete(job);
  }
}

function frPhotoSource(file) {
  const src = file.preview;
  return typeof src === 'string' && src.length < 1024 ** 2 &&
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/i.test(src) ? src : '';
}

// Indices always refer to the original bundle, including any non-image files.
function frPhotoIndices(files) {
  return files.flatMap((f, i) => f.photo || frPhotoSource(f) ? [i] : []);
}

// Keep only visible messages decoded at high resolution. The small encrypted
// thumbnail reserves the layout while Python authenticates the image.
function frPhotoWatch(button, message, index) {
  const c = FR.chat;
  if (!c || !api.chat_files_photo || message.files[index].size > 40 * 1024**2) return;
  if (!c.photoObserver) {
    c.photoQueue = new Set();
    c.photoObserver = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (isIntersecting) c.photoQueue.add(target);
        else {
          c.photoQueue.delete(target);
          if (target.dataset.hd) {
            delete target.dataset.hd;
            const img = $('img', target);
            if (img && target._photo.preview) img.src = target._photo.preview;
            else target.textContent = 'Фото';
          }
        }
      }
      frPhotoLoad(c);
    }, {root: $('#frMsgs'), rootMargin: '100px 0px'});
  }
  button._photo = {bundle:message.bundle, index, preview:frPhotoSource(message.files[index]), expiry:message.expiresAt};
  c.photoObserver.observe(button);
}

async function frPhotoLoad(c) {
  if (c.photoJob || FR.chat !== c || !c.photoObserver) return;
  for (const button of c.photoQueue) {
    const {bundle,index,expiry} = button._photo;
    if (!button.isConnected || button.dataset.hd || expiry * 1000 <= Date.now()) {
      c.photoQueue.delete(button);
      continue;
    }
    const job = c.photoJob = frFilesJobId();
    try {
      const r = await api.chat_files_photo(job, bundle, index);
      if (FR.chat !== c || !c.photoObserver) return;
      if (r?.ok && r.image?.startsWith('data:image/webp;base64,') &&
          button.isConnected && c.photoQueue.has(button) && !(expiry * 1000 <= Date.now())) {
        const img = new Image();
        img.alt = 'Фото';
        img.draggable = false;
        img.src = r.image;
        await img.decode();
        if (c.photoQueue.has(button) && FR.chat === c && button.isConnected && !(expiry * 1000 <= Date.now())) {
          button.replaceChildren(img);
          button.dataset.hd = '1';
        }
      }
    } catch { /* Leave the encrypted preview available when offline. */ }
    finally { c.photoJob = null; c.photoQueue.delete(button); }
  }
}

function frPhotoButton(file, open) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'fr-photo';
  button.setAttribute('aria-label', 'Открыть фото ' + file.name);
  const src = frPhotoSource(file);
  if (src) {
    const img = document.createElement('img');
    img.alt = 'Фото';
    img.draggable = false;
    img.src = src;
    button.append(img);
  } else button.textContent = 'Фото';
  button.onclick = () => { if (!FR.chat?.select) open(); };
  return button;
}

function frPhotoView(files, start, message, box) {
  FR.closeAlbum?.();
  const indices = frPhotoIndices(files);
  let pos = indices.indexOf(start), active = null;
  if (pos < 0) return;
  const viewer = document.createElement('dialog');
  viewer.className = 'sh-light fr-photo-view';
  viewer.setAttribute('aria-label', 'Просмотр фотографий');
  viewer.innerHTML = '<div class="sh-l-top"><div class="sh-l-info"><b></b><span role="status"></span></div>' +
    '<span class="flex"></span><button class="btn ghost fr-photo-download">Скачать</button>' +
    '<button autofocus class="icon-btn sh-l-x" aria-label="Закрыть" title="Закрыть (Esc)">' + X_ICON + '</button></div>' +
    '<button class="sh-l-nav" aria-label="Предыдущее фото"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    '<div class="sh-l-img"><img draggable="false" alt=""></div>' +
    '<button class="sh-l-nav" aria-label="Следующее фото"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>';
  const [prev,next] = $$('.sh-l-nav', viewer), img = $('img', viewer);
  const status = $('[role=status]', viewer), download = $('.fr-photo-download', viewer);
  const cancel = () => {
    if (active) api.chat_files_cancel(active).catch(() => {});
    active = null;
  };
  const close = FR.closeAlbum = () => {
    cancel();
    box?.removeEventListener('expired', expire);
    document.removeEventListener('keydown', keys, true);
    FR.closeAlbum = null;
    viewer.close();
    viewer.remove();
  };
  function expire() {
    cancel();
    download.hidden = true;
    img.classList.remove('loading');
    status.textContent = 'Срок скачивания истёк';
  }
  box?.addEventListener('expired', expire);
  async function show(i) {
    if (i < 0 || i >= indices.length) return;
    cancel();
    pos = i;
    const index = indices[pos], file = files[index];
    const ready = box?.querySelector('.fr-photo[data-index="' + index + '"][data-hd] img')?.src;
    const preview = ready || frPhotoSource(file);
    const expired = message && message.expiresAt > 0 && message.expiresAt * 1000 <= Date.now();
    $('.sh-l-info b', viewer).textContent = 'Фото ' + (pos+1) + ' из ' + indices.length;
    status.textContent = expired ? 'Срок скачивания истёк' : frFilesSize(file.size);
    prev.disabled = !pos;
    next.disabled = pos === indices.length-1;
    download.hidden = !message || !!expired;
    if (preview) img.src = preview;
    else img.removeAttribute('src');
    img.classList.toggle('loading', !!message && !expired && !ready);
    if (!message || expired || ready) return;
    const job = active = frFilesJobId();
    status.textContent = 'Загружаем фото…';
    try {
      const result = await api.chat_files_photo(job, message.bundle, index);
      if (active !== job) return;
      if (result?.ok && result.image?.startsWith('data:image/webp;base64,')) {
        img.src = result.image;
        status.textContent = frFilesSize(file.size);
      } else status.textContent = result?.error || 'Не удалось загрузить фото';
    } catch {
      if (active === job) status.textContent = 'Не удалось загрузить фото';
    } finally {
      if (active === job) {
        active = null;
        img.classList.remove('loading');
      }
    }
  }
  function keys(e) {
    if (!['Escape','ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === 'Escape') close();
    else show(pos + (e.key === 'ArrowLeft' ? -1 : 1));
  }
  prev.onclick = () => show(pos-1);
  next.onclick = () => show(pos+1);
  if (indices.length === 1) prev.hidden = next.hidden = true;
  download.onclick = () => {
    const button = box.querySelector('.fr-file-save[data-file="' + indices[pos] + '"]');
    close();
    button?.click();
  };
  $('.sh-l-x', viewer).onclick = close;
  viewer.onclick = e => { if (e.target === viewer || e.target.matches('.sh-l-img')) close(); };
  viewer.oncancel = e => { e.preventDefault(); close(); };
  document.addEventListener('keydown', keys, true);
  document.body.append(viewer);
  viewer.showModal();
  show(pos);
  requestAnimationFrame(() => viewer.classList.add('show'));
}

function frFileTile(file) {
  const tile = document.createElement('div');
  tile.className = 'fr-file-tile';
  const name = String(file.name || 'Файл').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '');
  const icon = document.createElement('span');
  icon.className = 'fr-file-icon';
  if (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(name)) icon.innerHTML = FR_ICON.play;
  else icon.textContent = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'FILE').toUpperCase();
  tile.append(icon);
  const meta = document.createElement('span');
  meta.className = 'fr-file-meta';
  const title = document.createElement('b');
  title.textContent = title.title = name;
  meta.append(title, document.createTextNode(frFilesSize(file.size)));
  tile.append(meta);
  return tile;
}

function frFilesTray(c) {
  if (FR.chat !== c) return;
  const tray = $('#frFiles'), files = c.files || [], busy = c.fileSending || c.filePicking;
  if (!tray) return;
  const limit = c.fileLimit || frFilesLimit();
  $('#frAttach').title = 'Прикрепить до 10 файлов · всего до ' + frFilesSize(limit) + ' · фото можно вставить через Ctrl+V';
  $('#frAttach').disabled = !!(busy || c.edit || files.length >= 10);
  $('#frChatIn').readOnly = !!c.fileSending;
  $('#frChatForm button[type=submit]').disabled = !!busy;
  $('#frMic').disabled = $('#frShot').disabled = !!(busy || files.length);
  $('#frReplyX').disabled = !!c.fileSending;
  tray.hidden = (!files.length && !c.filePaste) || c.blocked;
  tray.replaceChildren();
  if (tray.hidden) return;
  const list = document.createElement('div');
  list.className = 'fr-file-strip';
  for (const [index,file] of files.entries()) {
    const photo = frPhotoSource(file);
    const tile = photo ? document.createElement('div') : frFileTile(file);
    if (photo) {
      tile.className = 'fr-file-tile fr-photo-draft';
      tile.append(frPhotoButton(file, () => frPhotoView(files, index)));
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.title = 'Убрать ' + file.name;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = FR_ICON.x;
    remove.disabled = !!busy;
    remove.onclick = () => {
      if (FR.chat !== c || c.fileSending) return;
      c.files = files.filter(other => other !== file);
      frFilesRelease([file]);
      frFilesTray(c);
    };
    tile.append(remove);
    list.append(tile);
  }
  const count = document.createElement('div');
  count.className = 'fr-file-summary';
  count.textContent = c.filePaste || (files.length + ' из 10 · ' + frFilesSize(frFilesTotal(files)) + ' из ' + frFilesSize(limit) + ' · На скачивание — 7 дней');
  tray.append(list, count);
  list.scrollLeft = list.scrollWidth;
}

function frFilesPaste(c, event) {
  const photos = Array.from(event.clipboardData?.files || []).filter(file => file.type.startsWith('image/'));
  if (!photos.length) return;
  event.preventDefault();
  const current = c.files || [], limit = c.fileLimit || frFilesLimit();
  if (photos.length + current.length > 10 || frFilesTotal(current) + frFilesTotal(photos) > limit)
    return toast('Вложения', 'Можно прикрепить до 10 файлов общим размером до ' + frFilesSize(limit) + '.', 'warn');
  frFilesPick(c, photos);
}

async function frFilesClipboard(c, photos) {
  const input = $('#frChatIn'), files = [];
  let stopped = false, pending = null, complete = false, limit = frFilesLimit();
  const valid = () => !stopped && FR.chat === c && !c.blocked && frPageOn() && !document.hidden;
  const stop = () => { stopped = true; };
  input.addEventListener('blur', stop);
  window.addEventListener('blur', stop);
  try {
    for (const [i, photo] of photos.entries()) {
      if (!valid()) return;
      c.filePaste = 'Вставляем фото ' + (i + 1) + ' из ' + photos.length + '…';
      frFilesTray(c);
      let r;
      if (photo.size <= 12 * 1024 ** 2) {
        const data = await frBlobUrl(photo);
        if (!valid()) return;
        r = await api.chat_files_paste(data);
      } else {
        pending = frFilesJobId();
        const step = 512 * 1024;
        for (let offset = 0; offset < photo.size; offset += step) {
          if (!valid()) return;
          const chunk = await frBlobUrl(photo.slice(offset, offset + step, photo.type));
          if (!valid()) return;
          r = await api.chat_files_paste_chunk(pending, offset, photo.size, chunk);
          if (!r?.ok) break;
        }
      }
      if (!r?.ok || r.files?.length !== 1) return {ok:false, error:r?.error || 'Не удалось вставить фото.'};
      pending = null;
      files.push(r.files[0]);
      limit = Math.min(limit, r.limit || limit);
    }
    if (!valid()) return;
    complete = true;
    return {ok:true, files, limit};
  } finally {
    input.removeEventListener('blur', stop);
    window.removeEventListener('blur', stop);
    c.filePaste = '';
    if (!complete) frFilesRelease(pending ? files.concat({id:pending}) : files);
  }
}

async function frFilesPick(c, photos) {
  if (FR.chat !== c || c.fileSending || c.filePicking || c.edit || c.blocked) return;
  if (c.files?.length >= 10) return toast('Вложения', 'В сообщении может быть до 10 файлов.', 'warn');
  c.filePicking = true;
  frFilesTray(c);
  try {
    const result = photos ? await frFilesClipboard(c, photos) : await api.chat_files_pick();
    if (FR.chat !== c || c.blocked) return frFilesRelease(result?.files);
    if (!result?.ok) {
      if (result?.error) toast('Вложения', String(result.error), 'warn');
      return;
    }
    if (!result.files?.length) return;
    c.fileLimit = Math.min(frFilesLimit(), result.limit || frFilesLimit());
    const files = [...(c.files || []), ...result.files];
    if (files.length > 10 || frFilesTotal(files) > c.fileLimit) {
      frFilesRelease(result.files);
      return toast('Вложения', 'Можно прикрепить до 10 файлов общим размером до ' + frFilesSize(c.fileLimit) + '.', 'warn');
    }
    c.files = files;
  } catch {
    if (FR.chat === c) toast('Вложения', 'Не удалось добавить файл.', 'warn');
  } finally {
    c.filePicking = false;
    frFilesTray(c);
    if (!photos && FR.chat === c && frPageOn()) $('#frChatIn')?.focus();
  }
}

async function frFilesSend(c, text) {
  const files = c.files;
  const target = c.gid ? {gid: c.gid} : {nick: c.nick};
  c.fileSending = true;
  frMentionHide();
  frFilesTray(c);
  const r = await frFilesTransfer(c, $('#frFiles'), 'Отправка', frFilesTotal(files),
    job => api.chat_files_send(job, target, files.map(file => file.id), text, c.reply?.id ?? null,
      typeof ChatPlus !== 'undefined' ? ChatPlus.ttl(c) : 0));
  c.fileSending = false;
  if (r?.ok || FR.chat !== c || c.blocked) {
    if (!r?.ok) frFilesRelease(files);  // при успехе Python уже освободил вложения
    c.files = [];
  }
  if (FR.chat !== c) return;
  frFilesTray(c);
  if (!r?.ok) return;
  window.ChatPlus?.consume(c);
  $('#frChatIn').value = '';
  frDraftSet(c, '');
  frSetReply(null);
  SFX.send();
  if (r.message && !c.msgs.has(r.message.id)) frAppendMsgs([r.message], true);
  else if (!r.message) frChatPoll();
}

function frFilesReceived(m) {
  const box = document.createElement('div');
  box.className = 'fr-file-group';
  if (!/^[a-f0-9]{32}$/i.test(m.bundle)) return box;
  const expiry = Number(m.expiresAt) * 1000;
  const note = document.createElement('span');
  note.className = 'fr-file-summary';
  if (Number.isFinite(expiry) && expiry > 0) {
    box.dataset.expires = expiry;
    note.textContent = 'Скачать до ' + new Date(expiry).toLocaleString('ru-RU', {day:'numeric', month:'long', hour:'2-digit', minute:'2-digit'});
  }
  const files = m.files.slice(0,10), photos = frPhotoIndices(files);
  const album = document.createElement('div');
  if (photos.length) {
    album.className = 'fr-album' + (photos.length === 1 ? ' single' : '');
    const count = photos.length;
    const columns = count === 10 ? 5 : count === 7 || count === 8 ? 4 : count === 4 ? 2 : Math.min(count, 3);
    album.style.setProperty('--cols', columns);
    box.append(album);
  }
  files.forEach((file, index) => {
    const photo = photos.includes(index);
    const tile = photo ? document.createElement('div') : frFileTile(file);
    if (photo) {
      tile.className = 'fr-photo-cell';
      if (photos.length === 1 && file.ratio > 0 && Number.isFinite(file.ratio))
        tile.style.setProperty('--ratio', file.ratio);
      const open = frPhotoButton(file, () => frPhotoView(files, index, m, box));
      open.dataset.index = index;
      tile.append(open);
      frPhotoWatch(open, m, index);
    }
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'icon-btn fr-file-save';
    save.dataset.file = index;
    save.title = 'Скачать ' + file.name;
    save.setAttribute('aria-label', save.title);
    save.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';
    save.onclick = async () => {
      const c = FR.chat;
      if (!c || c.select || save.disabled) return;
      if (expiry > 0 && expiry <= Date.now()) return frFilesExpire(box);
      save.disabled = true;
      const result = await frFilesTransfer(c, photo ? box : tile, 'Загрузка', file.size,
        job => api.chat_files_save(job, m.bundle, index));
      save.disabled = box.classList.contains('expired');
      if (result?.ok && FR.chat === c) toast('Файл сохранён', file.name, 'ok');
    };
    tile.append(save);
    (photo ? album : box).append(tile);
  });
  box.append(note);
  if (expiry > 0 && expiry <= Date.now()) frFilesExpire(box);
  return box;
}

function frFilesExpire(box) {
  box.classList.add('expired');
  box.dispatchEvent(new Event('expired'));
  delete box.dataset.expires;
  $('.fr-file-summary', box).textContent = 'Срок скачивания истёк';
  for (const button of $$('.fr-file-save', box)) button.disabled = true;
}

/* ------------------------------------------------------------------ скриншоты в чате */
FR.iurl = new Map();  // ключ картинки → blob:-ссылка
function frImgEl(im) {
  const w = Math.min(320, im.w || 320), h = im.w && im.h ? Math.round(w * im.h / im.w) : 180;
  const box = document.createElement('div');
  box.className = 'fr-img';
  box.style.width = w + 'px';
  box.style.height = Math.min(h, 360) + 'px';
  const img = document.createElement('img');
  img.alt = ''; img.draggable = false;
  img.onload = () => box.classList.add('ok');
  box.append(img);
  const src = im.src || FR.iurl.get(im.key);
  if (src) img.src = src;
  else api.img_get(im.key).then(async d => {
    if (typeof d !== 'string' || !d.startsWith('data:image/')) return box.classList.add('fail');
    const u = URL.createObjectURL(await (await fetch(d)).blob());
    FR.iurl.set(im.key, u); img.src = u;
  });
  return box;
}

/* просмотр картинки на весь экран: клик или Esc — закрыть */
function frImgView(src) {
  if (!src) return;
  const lb = document.createElement('div');
  lb.className = 'sh-light fr-img-view';
  lb.innerHTML = `<div class="sh-l-top"><span class="flex"></span><button class="icon-btn sh-l-x" title="Закрыть (Esc)">${X_ICON}</button></div>
    <span></span><div class="sh-l-img"><img alt="" draggable="false"></div><span></span>`;
  $('img', lb).src = src;
  const close = () => { lb.classList.remove('show'); setTimeout(() => lb.remove(), 220); document.removeEventListener('keydown', esc, true); };
  const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  lb.onclick = close;
  document.addEventListener('keydown', esc, true);
  document.body.append(lb);
  requestAnimationFrame(() => lb.classList.add('show'));
}

/* картинку уменьшаем у себя (до 1600 px, WEBP) — быстро уходит, сервер всё равно пересохранит */
function frShrink(url) {
  return new Promise(res => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let q = 0.85, data = c.toDataURL('image/webp', q);
      while (data.length > 900000 && q > 0.4) { q -= 0.15; data = c.toDataURL('image/webp', q); }
      res({ data, w: c.width, h: c.height });
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}

async function frImgSend(c, url, text = '') {
  const s = await frShrink(url);
  if (!s) return toast('Не получилось открыть скриншот', '', 'warn');
  if (FR.chat !== c) return;
  const reply = c.reply;
  frSetReply(null);
  const box = $('#frMsgs');
  if (!c.ready) { box.innerHTML = ''; c.ready = true; }
  const el = frBubble({ mine: true, text, img: { src: s.data, w: s.w, h: s.h }, at: Date.now() / 1000,
    reply: reply ? { id: reply.id, mine: reply.mine, text: reply.text, nick: reply.nick, voice: reply.voice, img: reply.img } : null });
  el.classList.add('pending');
  el.dataset.img = 'local';
  el._img = { data: s.data, text, w: s.w, h: s.h };
  box.append(el);
  frEmpty();
  setTimeout(() => { box.scrollTop = box.scrollHeight; }, 50);
  SFX.send();
  c.queue = c.queue || [];
  c.queue.push({ el, text, reply: reply ? reply.id : null, imgData: s.data, w: s.w, h: s.h, ttl: window.ChatPlus?.ttl(c) || 0 });
  window.ChatPlus?.consume(c);
  frSendQueue(c);
}

/* кнопка 🖼 в чате: последние скриншоты — выбери и отправь */
async function frImgPick() {
  const c = FR.chat;
  if (!c) return;
  let r;
  try { r = await api.shots_list(); } catch { r = null; }
  const items = r && r.ok ? r.items.slice(0, 30) : [];
  if (!items.length) return toast('Пока нет скриншотов', 'Нажми F2 в игре — снимок появится здесь', 'info');
  const url = it => r.base + encodeURIComponent(it.name) + '?t=' + it.at;
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${CTX_ICON.photo}</div>
      <div><h2>Отправить скриншот</h2><p>Выбери снимок — он уйдёт в чат${c.gid ? ' группы' : ''} «${esc(c.nick)}».</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="fr-shot-pick">${items.map((it, i) => `<button type="button" data-i="${i}"><img src="${url(it)}" loading="lazy" alt=""></button>`).join('')}</div>
    <input class="fr-gname" id="frShotCap" maxlength="500" placeholder="Подпись (можно без неё)">
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn" id="frShotOk" disabled>Отправить</button></div>`);
  let pick = -1;
  card.querySelectorAll('.fr-shot-pick button').forEach(b => b.onclick = () => {
    pick = +b.dataset.i;
    card.querySelectorAll('.fr-shot-pick button').forEach(x => x.classList.toggle('on', x === b));
    $('#frShotOk', card).disabled = false;
  });
  $('.m-x2', card).onclick = closeModal;
  $('#frShotOk', card).onclick = () => {
    const cap = $('#frShotCap', card).value.trim();
    closeModal();
    frImgSend(c, url(items[pick]), cap);
  };
}

/* ------------------------------------------------------------------ голосовые сообщения */
const frBlobUrl = blob => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(''); fr.readAsDataURL(blob); });
const frDur = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
FR.vurl = new Map();  // ключ записи → blob:-ссылка (скачанные голосовые)

/* пузырь голосового: кнопка, «волна» (своя для каждой записи) и длительность */
function frVoiceEl(v) {
  const el = document.createElement('div');
  el.className = 'fr-voice';
  if (v.key) el.dataset.key = v.key;
  if (v.src) el.dataset.src = v.src;
  el.dataset.dur = v.dur || 0;
  let h = 7;
  for (const ch of String(v.key || v.src || 'x')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const bars = Array.from({ length: 32 }, (_, i) => { h = (h * 1103515245 + 12345) >>> 0; return 22 + ((h >>> 16) % 70) * (0.55 + 0.45 * Math.sin(i / 4)); });
  el.innerHTML = `<button type="button" class="fr-vplay" title="Слушать">${FR_ICON.play}</button>
    <span class="fr-vwave">${bars.map(b => `<i style="height:${Math.max(18, Math.min(100, b)).toFixed(0)}%"></i>`).join('')}</span>
    <span class="fr-vdur">${frDur(v.dur || 0)}</span>`;
  return el;
}

function frVoiceStop() {
  const p = FR.play;
  if (!p) return;
  p.audio.pause();
  cancelAnimationFrame(p.raf);
  p.el.classList.remove('playing');
  p.el.querySelector('.fr-vplay').innerHTML = FR_ICON.play;
  p.el.querySelectorAll('.fr-vwave i').forEach(i => i.classList.remove('on'));
  p.el.querySelector('.fr-vdur').textContent = frDur(+p.el.dataset.dur);
  FR.play = null;
}

async function frVoiceClick(el, e) {
  const wave = e.target.closest('.fr-vwave');
  if (FR.play && FR.play.el === el) {
    if (wave) {  // клик по «волне» — перемотка
      const r = wave.getBoundingClientRect();
      FR.play.audio.currentTime = Math.max(0, (e.clientX - r.left) / r.width) * (+el.dataset.dur || 1);
      return;
    }
    return frVoiceStop();
  }
  frVoiceStop();
  let src = el.dataset.src || FR.vurl.get(el.dataset.key);
  if (!src) {
    el.classList.add('loading');
    const d = await api.voice_get(el.dataset.key);
    el.classList.remove('loading');
    if (typeof d !== 'string' || !d.startsWith('data:audio/')) return toast('Не получилось загрузить голосовое', 'Проверь интернет и попробуй ещё раз', 'warn');
    src = URL.createObjectURL(await (await fetch(d)).blob());
    FR.vurl.set(el.dataset.key, src);
  }
  const audio = new Audio(src), dur = +el.dataset.dur || 1, bars = [...el.querySelectorAll('.fr-vwave i')];
  const p = FR.play = { el, audio, raf: 0 };
  el.classList.add('playing');
  el.querySelector('.fr-vplay').innerHTML = FR_ICON.pause;
  const tick = () => {
    const k = Math.min(1, audio.currentTime / dur);
    bars.forEach((b, i) => b.classList.toggle('on', i / bars.length < k));
    el.querySelector('.fr-vdur').textContent = frDur(audio.currentTime);
    p.raf = requestAnimationFrame(tick);
  };
  audio.onended = () => { if (FR.play === p) frVoiceStop(); };
  audio.play().then(tick, () => { if (FR.play === p) frVoiceStop(); toast('Не получилось воспроизвести', '', 'warn'); });
}

/* запись: нажал микрофон — пошла запись (до 60 с), ✕ — отмена, ➤ — отправить */
async function frRecStart() {
  if (FR.rec || !FR.chat) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Запись недоступна', 'Обнови лаунчер', 'warn');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    return toast('Нет доступа к микрофону', err && err.name === 'NotFoundError' ? 'Микрофон не найден — подключи его и попробуй снова'
      : 'Разреши приложениям доступ к микрофону: Параметры Windows → Конфиденциальность → Микрофон', 'warn', 9000);
  }
  if (!FR.chat) { stream.getTracks().forEach(t => t.stop()); return; }
  const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
  let rec;
  try { rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 }); }
  catch { stream.getTracks().forEach(t => t.stop()); return toast('Запись недоступна', '', 'warn'); }
  const r = FR.rec = { rec, stream, chunks: [], start: Date.now(), send: false, chat: FR.chat, reply: FR.chat.reply };
  rec.ondataavailable = e => { if (e.data && e.data.size) r.chunks.push(e.data); };
  rec.onstop = () => {
    stream.getTracks().forEach(t => t.stop());
    clearInterval(r.timer); cancelAnimationFrame(r.raf);
    try { r.ctx && r.ctx.close(); } catch { }
    if (FR.rec === r) FR.rec = null;
    frRecUi(false);
    const dur = Math.min(60, Math.round((Date.now() - r.start) / 1000));
    if (!r.send) return;
    if (dur < 1) return toast('Слишком короткое', 'Говори хотя бы секунду', 'info', 2500);
    frVoiceSend(r.chat, new Blob(r.chunks, { type: rec.mimeType || 'audio/webm' }), dur, r.reply);
  };
  // живая «волна» громкости, пока идёт запись
  try {
    r.ctx = new AudioContext();
    const an = r.ctx.createAnalyser(); an.fftSize = 64;
    r.ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.frequencyBinCount), bars = [...document.querySelectorAll('#frRecBars i')], hist = new Array(bars.length).fill(0);
    const draw = () => {
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      hist.push(Math.min(1, peak / 60)); hist.shift();
      bars.forEach((b, i) => { b.style.height = (14 + hist[i] * 86).toFixed(0) + '%'; });
      r.raf = requestAnimationFrame(draw);
    };
    draw();
  } catch { /* без волны — тоже работает */ }
  rec.start(250);
  frRecUi(true);
  SFX.open();
  r.timer = setInterval(() => {
    const s = (Date.now() - r.start) / 1000;
    const t = $('#frRecT'); if (t) t.textContent = frDur(s);
    if (s >= 60) frRecStop(true);  // минута — отправляем сами
  }, 200);
}

function frRecStop(send) {
  const r = FR.rec;
  if (!r) return;
  r.send = send;
  try { r.rec.state !== 'inactive' ? r.rec.stop() : r.rec.onstop(); } catch { r.rec.onstop(); }
}

function frRecUi(on) {
  const form = $('#frChatForm'), bar = $('#frRec');
  if (!bar) return;
  bar.hidden = !on;
  if (form) form.classList.toggle('rec-hide', on);
  if (on) $('#frRecT').textContent = '0:00';
}

function frVoiceSend(c, blob, dur, reply) {
  if (FR.chat !== c) return toast('Голосовое не отправлено', 'Чат закрыли во время записи', 'info');
  if (reply) frSetReply(null);
  const box = $('#frMsgs');
  if (!c.ready) { box.innerHTML = ''; c.ready = true; }
  const src = URL.createObjectURL(blob);
  const el = frBubble({ mine: true, text: '', voice: { src, dur }, at: Date.now() / 1000, reply: reply ? { id: reply.id, mine: reply.mine, text: reply.text, nick: reply.nick } : null });
  el.classList.add('pending');
  el.dataset.voice = 'local';
  el._voice = { blob, dur };
  box.append(el);
  frEmpty();
  box.scrollTop = box.scrollHeight;
  SFX.send();
  c.queue = c.queue || [];
  c.queue.push({ el, text: '', reply: reply ? reply.id : null, blob, dur, ttl: window.ChatPlus?.ttl(c) || 0 });
  window.ChatPlus?.consume(c);
  frSendQueue(c);
}

/* ---------- ответ, закреп, копирование, удаление, выделение */
function frSetReply(m) {
  if (FR.chat.fileSending && m) return;
  FR.chat.reply = m ? { id: m.id, mine: m.mine, text: m.text || (m.bundle ? 'Вложения' : ''), nick: m.nick, voice: !!m.voice, img: !!m.img } : null;
  const bar = $('#frReply');
  bar.hidden = !m;
  if (m) {
    $('#frReplyWho').textContent = m.mine ? 'Ответ себе' : 'Ответ ' + frWho(m);
    $('#frReplyText').textContent = m.voice ? '🎤 Голосовое сообщение' : m.img && !m.text ? '🖼 Скриншот' : FR.chat.reply.text;
    $('#frChatIn').focus();
  }
}

function frEditStart(m) {
  const c = FR.chat, inp = $('#frChatIn');
  if (!c || !m.mine || !m.text || m.voice || m.img || m.call || m.fwd || m.bundle || c.files?.length || c.filePicking) return;
  if (!c.edit) c.editDraft = inp.value;
  frSetReply(null);
  c.edit = m.id;
  frFilesTray(c);
  $('#frEditBar').hidden = false;
  inp.value = m.text;
  c.resizeComposer?.();
  inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
  frMentionSuggest();
}

function frEditCancel() {
  const c = FR.chat, inp = $('#frChatIn');
  if (!c || !c.edit) return;
  c.edit = null;
  frFilesTray(c);
  $('#frEditBar').hidden = true;
  inp.value = c.editDraft || '';
  c.resizeComposer?.();
  c.editDraft = '';
  frDraftSet(c, inp.value);
  inp.focus();
  frMentionSuggest();
}

async function frSubmitEdit(c, text) {
  if (c.editBusy) return;
  c.editBusy = true;
  const mid = c.edit;
  const r = await frApi.edit(c, mid, text).catch(() => ({ ok: false, error: 'net' }));
  c.editBusy = false;
  if (FR.chat !== c) return;
  if (!r.ok) return toast('Не получилось изменить сообщение', frErr(r), 'warn');
  frApplyChanged(r.message);
  frEditCancel();
}

async function frReact(mid, emoji) {
  const c = FR.chat;
  if (!c || !FR_REACTIONS.includes(emoji)) return;
  const r = await frApi.react(c, mid, emoji).catch(() => ({ ok: false, error: 'net' }));
  if (FR.chat !== c) return;
  if (!r.ok) return toast('Не получилось поставить реакцию', frErr(r), 'warn');
  frApplyChanged(r.message);
}

function frReactMenu(m, x, y) {
  frMenu(FR_REACTIONS.map(emoji => [emoji, (m.reactions || []).some(r => r.emoji === emoji && r.mine) ? 'Убрать' : 'Поставить',
    () => frReact(m.id, emoji)]), x, y);
}

function frJump(id) {
  const el = $(`#frMsgs .fr-msg[data-id="${id}"]`);
  if (!el) return toast('Сообщение далеко в истории', 'Оно старше последних 100 сообщений', 'info', 3000);
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

function frOpenPin() {
  const p = FR.chat.pinned;
  if ($(`#frMsgs .fr-msg[data-id="${p.id}"]`) || !FR.chat.gid) return frJump(p.id);
  const card = openModal(`<div class="m-head"><div><h2>Закреплённое сообщение</h2><p>${esc(p.nick || frWho(p))}</p></div>
    <button class="m-x" title="Закрыть">${X_ICON}</button></div>
    <div class="m-form"><p>${esc(p.text || $('#frPinText').textContent)}</p><div id="frPinContent"></div></div>`);
  const content = $('#frPinContent', card);
  if (p.voice?.key) {
    const voice = frVoiceEl(p.voice);
    voice.addEventListener('click', e => frVoiceClick(voice, e));
    content.append(voice);
  }
  if (p.img?.key) {
    const image = frImgEl(p.img);
    image.addEventListener('click', () => frImgView($('img', image).src));
    content.append(image);
  }
  if (p.poll?.options) {
    const options = frPollOptions(p.poll);
    options.addEventListener('click', async e => {
      const button = e.target.closest('.fr-poll-vote');
      if (button && await frVote(button, p.id) && options.isConnected && FR.chat?.pinned?.id === p.id) frOpenPin();
    });
    content.append(options);
  }
}

async function frPin(id) {
  const c = FR.chat;
  if (!c) return;
  const r = await (c.gid ? api.groups_chat_pin(c.gid, id) : api.friends_chat_pin(c.nick, id))
    .catch(() => ({ ok: false, error: 'net' }));
  if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
  if (FR.chat !== c) return;
  if (c.gid) {
    frShowPin(id ? c.msgs.get(id) || null : null);
    frChatPoll();
  } else frShowPin(r.pinned);
  toast(id ? 'Сообщение закреплено' : 'Сообщение откреплено', '', 'ok', 2000);
}

function frPollOptions(poll) {
  const box = document.createElement('div');
  box.className = 'fr-poll';
  (poll.options || []).forEach((option, choice) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fr-poll-vote btn ghost sm';
    button.dataset.choice = choice;
    button.setAttribute('aria-pressed', String(poll.mine === choice));
    const label = document.createElement('span');
    label.textContent = option;
    const count = document.createElement('b');
    count.textContent = poll.counts[choice];
    button.append(label, count);
    box.append(button);
  });
  return box;
}

async function frVote(button, id = Number(button.closest('.fr-msg')?.dataset.id)) {
  const c = FR.chat;
  if (!c?.gid || !id || c.voting) return;
  c.voting = true;
  button.disabled = true;
  try {
    const r = await api.groups_poll_vote(c.gid, id, Number(button.dataset.choice));
    if (!r.ok) toast('Не удалось проголосовать', frErr(r), 'warn');
    else if (FR.chat === c) {
      await frChatPoll();
      return true;
    }
  } catch {
    toast('Не удалось проголосовать', FR_ERR.net, 'warn');
  } finally {
    c.voting = false;
    button.disabled = false;
  }
}

function frPollModal(gid) {
  const card = openModal(`<div class="m-head"><div><h2>Новый опрос</h2><p>Один голос на участника. Выбор можно изменить.</p></div>
    <button class="m-x" title="Закрыть">${X_ICON}</button></div>
    <form id="frPollForm"><div class="m-form">
      <label>Вопрос<input name="question" required maxlength="160"></label>
      ${Array.from({ length: 6 }, (_, i) => `<label>Вариант ${i + 1}<input name="option" maxlength="80"${i < 2 ? ' required' : ''}></label>`).join('')}
    </div><div class="m-actions"><span class="flex"></span><button class="btn" type="submit">Отправить</button></div></form>`);
  const form = $('#frPollForm', card);
  form.onsubmit = async e => {
    e.preventDefault();
    const data = new FormData(form);
    const options = data.getAll('option').map(o => o.trim()).filter(Boolean);
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const r = await api.groups_poll_create(gid, data.get('question'), options);
      if (!r.ok) return toast('Не удалось создать опрос', frErr(r), 'warn');
      if (form.isConnected) closeModal();
      if (FR.chat?.gid === gid) frChatPoll();
    } catch {
      toast('Не удалось создать опрос', FR_ERR.net, 'warn');
    } finally { submit.disabled = false; }
  };
  form.elements.question.focus();
}

function frCopy(ids) {
  const text = ids.map(id => FR.chat.msgs.get(id)).filter(m => m && !m.voice && !m.sys && m.text).sort((a, b) => a.id - b.id)
    .map(m => FR.chat.gid && ids.length > 1 ? `${frWho(m)}: ${m.text}` : m.text).join('\n');
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => toast('Скопировано', ids.length > 1 ? `Сообщений: ${ids.length}` : '', 'ok', 1800),
    () => toast('Не удалось скопировать', '', 'error'));
  if (FR.chat.select) frSelect(false);
}

function frMsgWord(n) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return 'сообщение';
  return a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'сообщения' : 'сообщений';
}

function frDeleteAsk(ids) {
  const c = FR.chat;
  // в группе удаляются у всех: свои — любым участником, чужие — только создателем
  const list = ids.map(id => c.msgs.get(id)).filter(m => m && !m.sys && (!c.gid || m.mine || c.mine));
  if (!list.length) return toast('Нечего удалять', 'Чужие сообщения в группе удаляет только её создатель', 'info');
  const mine = list.filter(m => m.mine).length, theirs = list.length - mine;
  const lines = [];
  if (c.gid) lines.push(list.length > 1 ? 'Сообщения удалятся у всех участников группы.' : 'Сообщение удалится у всех участников группы.');
  else {
    if (mine) lines.push(mine > 1 ? `Твои сообщения (${mine}) удалятся у тебя и у ${esc(c.nick)}.` : `Твоё сообщение удалится у тебя и у ${esc(c.nick)}.`);
    if (theirs) lines.push(theirs > 1 ? `Сообщения друга (${theirs}) удалятся только у тебя.` : 'Сообщение друга удалится только у тебя.');
  }
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${CTX_ICON.del}</div>
      <div><h2>${list.length > 1 ? `Удалить ${list.length} ${frMsgWord(list.length)}?` : 'Удалить сообщение?'}</h2><p>${lines.join('<br>')}</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="frMsgDelOk">Удалить</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#frMsgDelOk', card).onclick = async () => {
    closeModal();
    const r = await frApi.del(c, list.map(m => m.id));
    if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
    frRemoveMsgs(list.map(m => m.id));
    if (FR.chat.select) frSelect(false);
  };
}

function frSelect(on, firstId) {
  const c = FR.chat;
  c.select = on;
  c.selected.clear();
  document.querySelectorAll('#frMsgs .fr-msg.sel').forEach(e => e.classList.remove('sel'));
  $('#frMsgs').classList.toggle('selecting', on);
  if (on && firstId) frToggleSel(firstId);
  frSelBar();
}

function frToggleSel(id) {
  const c = FR.chat, el = $(`#frMsgs .fr-msg[data-id="${id}"]`);
  if (!el) return;
  if (c.selected.has(id)) c.selected.delete(id); else c.selected.add(id);
  el.classList.toggle('sel', c.selected.has(id));
  if (!c.selected.size) return frSelect(false);
  frSelBar();
}

function frSelBar() {
  const c = FR.chat, bar = $('#frSelBar');
  if (!c || !bar) return;
  bar.hidden = !c.select;
  $('#frSelN').textContent = `Выбрано: ${c.selected.size}`;
  $('#frSelFwd').disabled = [...c.selected].some(id => c.msgs.get(id)?.bundle) || ![...c.selected].some(id => !c.msgs.get(id)?.poll);
}

/* ---------- меню по правому клику */
function frCtxClose() { document.getElementById('frCtx')?.remove(); }

function frCtxOpen(e) {
  const el = e.target.closest('.fr-msg');
  if (!el) return;
  e.preventDefault();
  const m = FR.chat.msgs.get(+el.dataset.id);
  if (!m) return;
  const c = FR.chat, pinned = c.pinned && c.pinned.id === m.id;
  frMenu([
    ['reply', 'Ответить', () => frSetReply(m)],
    ...(window.ChatPlus?.menu(m, el) || []),
    ...(window.MoggChatTools?.messageMenu(m, el) || []),
    ...(!m.poll ? [['👍', 'Реакция', () => frReactMenu(m, e.clientX, e.clientY)]] : []),
    ...(!m.poll && !m.bundle ? [['fwd', 'Переслать', () => frForwardAsk([m.id])]] : []),
    ...(m.mine && m.text && !m.poll && !m.voice && !m.img && !m.call && !m.fwd && !m.bundle && !c.files?.length && !c.filePicking ? [['✏️', 'Изменить', () => frEditStart(m)]] : []),
    ...(!c.gid || c.mine ? [pinned ? ['unpin', 'Открепить', () => frPin(null)] : ['pin', 'Закрепить', () => frPin(m.id)]] : []),
    ...(m.voice || !m.text ? [] : [['copy', 'Копировать текст', () => frCopy([m.id])]]),
    ...(!c.gid || m.mine || c.mine ? [['del', 'Удалить', () => frDeleteAsk([m.id]), 'danger']] : []),
    ['select', 'Выделить', () => frSelect(true, m.id)],
  ], e.clientX, e.clientY);
}

/* меню друга: уведомления, очистка истории, блокировка (из «⋮» в чате и правым кликом по карточке) */
function frFriendMenu(nick, x, y) {
  const f = FR.data && FR.data.friends.find(z => z.nick === nick);
  if (!f) return;
  frMenu([
    ...(!f.blocked ? [['✦', 'Игровой профиль', () => openPlayerProfile(nick)]] : []),
    f.muted ? ['bell', 'Включить уведомления', () => frMute(nick, false)] : ['bellOff', 'Выключить уведомления', () => frMute(nick, true)],
    ...(window.MoggChatTools?.chatMenu({nick}) || []),
    ['clear', 'Очистить историю', () => frClearAsk(nick), 'danger'],
    f.blocked ? ['unblock', 'Разблокировать', () => frBlock(nick, false)] : ['block', 'Заблокировать', () => frBlockAsk(nick), 'danger'],
  ], x, y);
}

function frMenu(items, x, y) {
  frCtxClose();
  const menu = document.createElement('div');
  menu.id = 'frCtx';
  menu.className = 'fr-ctx';
  for (const [ico, label, fn, cls] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    if (cls) b.className = cls;
    b.innerHTML = (CTX_ICON[ico] || ico) + `<span>${label}</span>`;
    b.onclick = ev => { ev.stopPropagation(); frCtxClose(); fn(); };
    menu.append(b);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  SFX.open();
}

/* ---------- уведомления, очистка, блокировка */
async function frMute(nick, on) {
  const r = await api.friends_mute(nick, on);
  if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
  FR.data = r; frBadge(); frRefreshFlags();
  toast(on ? `Уведомления от ${nick} выключены` : `Уведомления от ${nick} включены`, on ? 'Сообщения будут приходить без звука и всплывающих окон' : '', 'ok', 2500);
}

function frClearAsk(nick) {
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${CTX_ICON.clear}</div>
      <div><h2>Очистить историю?</h2><p>Вся переписка с <b>${esc(nick)}</b> пропадёт у тебя.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <label class="switch fr-clear-both"><input type="checkbox" id="frClearBoth"><i></i><span>Также удалить у ${esc(nick)}</span></label>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="frClearOk">Очистить</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#frClearOk', card).onclick = async () => {
    const both = $('#frClearBoth').checked;
    closeModal();
    const r = await api.friends_chat_clear(nick, both);
    if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
    if (FR.chat && FR.chat.nick === nick) {
      FR.chat.msgs.clear(); FR.chat.selected.clear();
      $('#frMsgs').querySelectorAll('.fr-msg').forEach(el => el.remove());
      frEmpty(); frSetReply(null);
      if (both) frShowPin(null);
    }
    toast('История очищена', both ? `Переписка удалена у тебя и у ${nick}` : 'Переписка удалена у тебя', 'ok', 2500);
    frLoad();
  };
}

function frBlockAsk(nick) {
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${CTX_ICON.block}</div>
      <div><h2>Заблокировать ${esc(nick)}?</h2><p>Он не сможет писать тебе и не увидит, в сети ли ты и где играешь. Ты тоже не сможешь ему писать, пока не разблокируешь.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="frBlockOk">Заблокировать</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#frBlockOk', card).onclick = () => { closeModal(); frBlock(nick, true); };
}

async function frBlock(nick, on) {
  const r = await api.friends_block(nick, on);
  if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
  FR.data = r; frBadge(); frRefreshFlags();
  toast(on ? `${nick} заблокирован` : `${nick} разблокирован`, '', 'ok', 2500);
}

/* метки «без звука» / «заблокирован» в чате и в списке */
function frRefreshFlags() {
  if (FR.chat && FR.chat.gid) return;
  if (FR.chat) {
    const f = FR.data && FR.data.friends.find(z => z.nick === FR.chat.nick);
    frChatFlags(!!(f && f.blocked), !!(f && f.muted));
    frChatHead();
  } else if (frPageOn()) frRender();
}

function frChatFlags(blocked, muted) {
  const c = FR.chat;
  if (!c) return;
  c.blocked = blocked; c.muted = muted;
  if (blocked) frFilesLeave();
  const form = $('#frChatForm'), bar = $('#frBlocked'), mute = $('#frMuteIco');
  const eye = $('.fr-chat-head .fr-profile-eye');
  if (eye) eye.hidden = blocked;
  if (form) form.hidden = blocked;
  if (bar) bar.hidden = !blocked;
  if (mute) mute.hidden = !muted;
}
document.addEventListener('mousedown', e => { if (!e.target.closest('#frCtx')) frCtxClose(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  frCtxClose();
  if (FR.rec) frRecStop(false);
  else if (FR.chat && FR.chat.select) frSelect(false);
  else if (FR.chat && FR.chat.edit) frEditCancel();
  else if (FR.chat && FR.chat.reply) frSetReply(null);
});
addEventListener('blur', frCtxClose);

/* ------------------------------------------------------------------ действия */
async function frLogin() {
  const r = await api.friends_link_start();
  if (!r.ok) return toast('Не получилось', frErr(r), 'error');
  FR.link = { url: r.url };
  frRender();
}

async function frLoad(forCall = false) {
  if (!FR.linked || FR.busy) return;
  FR.busy = true;
  let r;
  try { r = await api.friends_get(); } finally { FR.busy = false; }
  if (!r || !r.ok) return;
  if (forCall && (!FR.linked || FR.nick !== r.me.nick)) return;
  FR.data = r; FR.nick = r.me.nick;
  if (forCall && !frPageOn()) return callSyncPlanets();
  if (!FR.groups || Date.now() - (FR.gAt || 0) > 3000) await frGroupsLoad(true);
  // уведомления и общий значок — только от друзей и групп без «тишины» и блокировки
  frUnread(Object.assign(Object.fromEntries(r.friends.filter(f => f.unread && !f.muted && !f.blocked).map(f => [f.nick, f.unread])),
    Object.fromEntries((FR.groups || []).filter(g => g.unread && !g.muted).map(g => ['g:' + g.id, g.unread]))),
    Object.fromEntries((FR.groups || []).filter(g => !g.muted).map(g => ['g:' + g.id, g.mentions || 0])));
  frBadge();
  if (!frPageOn()) return;
  if (FR.chat) frChatHead(); else frRender();
}

async function frGroupsLoad(quiet) {
  FR.gAt = Date.now();
  const r = await api.groups_get().catch(() => null);
  if (!r || !r.ok) return;
  if (quiet) {  // при обычном обновлении — без перерисовки (её сделает frLoad)
    FR.groups = r.groups; if (r.max) FR.gmax = r.max;
    for (const g of r.groups) FR.gnames[g.id] = g.name;
    if (FR.chat && FR.chat.gid && !r.groups.some(g => g.id === FR.chat.gid)) { toast('Чат закрыт', FR_ERR.g_none, 'warn'); frCloseChat(); }
  } else frGroupsSet(r);
}

/* новые сообщения: уведомление, если этот чат сейчас не открыт (ключ «g:id» — группа) */
function frUnread(map, mentions = {}, native = []) {
  for (const [key, n] of Object.entries(map)) {
    const was = FR.unread[key] || 0;
    const wasMentioned = FR.mentionUnread[key] || 0;
    const gid = key.startsWith('g:') ? +key.slice(2) : 0;
    if (!gid && native.includes(key)) continue;
    const open = frPageOn() && FR.chat && (gid ? FR.chat.gid === gid : !FR.chat.gid && FR.chat.nick === key);
    if (n > was && !open && !frDnd()) {  // «не беспокоить» — без звука и всплывашек (значок на кнопке остаётся)
      SFX.notify();
      const named = gid && (mentions[key] || 0) > wasMentioned;
      toast((named ? '@ ' : '💬 ') + (gid ? (FR.gnames[gid] || 'Группа') : key),
        named ? 'Тебя упомянули в группе — открой «Друзья»' : gid ? 'Новое сообщение в группе — открой «Друзья»' : 'Новое сообщение — открой «Друзья»', 'info', 6000);
    }
  }
  FR.unread = map;
  FR.mentionUnread = mentions;
}

function frMountSearch() {
  const form = $('#frAdd'), input = $('#frNick'), out = $('#frFound');
  let seq = 0;
  const clear = () => { seq++; out.hidden = true; out.replaceChildren(); };
  input.oninput = clear;
  form.onsubmit = async e => {
    e.preventDefault();
    clear();
    const query = input.value.trim(), byUser = query.startsWith('@');
    const request = seq, actor = FR.data?.me?.nick;
    const current = () => request === seq && out.isConnected && actor === FR.data?.me?.nick;
    out.hidden = false;
    if (!(byUser ? /^@[A-Za-z_][A-Za-z0-9_]{0,31}$/ : /^[A-Za-z0-9_]{3,16}$/).test(query)) {
      out.textContent = byUser ? FR_ERR.f_username : FR_ERR.f_nick;
      return;
    }
    out.textContent = 'Ищем игрока…';
    const match = await api.friends_search(query).catch(() => null);
    if (!current()) return;
    if (!match?.ok) { out.textContent = frErr(match || {}); return; }
    const labels = {new: 'Добавить', outgoing: 'Заявка отправлена', incoming: 'Принять', friend: 'Открыть чат'};
    out.innerHTML = `<b>${esc(match.nick)}</b>${frProfileButton()}${byUser ? `<span>${esc(query)}</span>` : ''}
      ${match.state === 'friend' ? '' : `<button class="icon-btn fr-preview-chat" type="button" aria-label="Открыть чат" title="Открыть чат">${FR_ICON.chat}</button>`}
      <button class="btn sm fr-result-action" type="button"></button>`;
    const showProfile = () => {
      if (current()) openPlayerProfile(match.nick, byUser ? query : '');
    };
    out.querySelector('.fr-view-profile').onclick = showProfile;
    const action = out.querySelector('.fr-result-action');
    // Keep unaccepted chats outside FR.chat. They must never poll messages, mark reads or start calls.
    const preview = out.querySelector('.fr-preview-chat');
    if (preview) preview.onclick = () => {
      if (!current()) return;
      if (FR.data.friends.some(f => f.nick === match.nick && !f.blocked)) return frOpenChat(match.nick);
      const row = Array.from(out.children);
      out.innerHTML = `<div class="fr-search-chat">
        <div class="fr-chat-head">
          <button type="button" class="icon-btn fr-back" aria-label="Назад">${FR_ICON.back}</button>
          ${frAvatar(match.nick, 'off')}
          <div class="fr-main"><div class="fr-profile-line"><b>${esc(match.nick)}</b>${frProfileButton(true)}</div>
            ${byUser ? `<small class="fr-username">${esc(query)}</small>` : ''}</div>
        </div>
        <div class="fr-search-invite"><p>Переписка откроется, когда вы станете друзьями.</p></div>
      </div>`;
      out.querySelector('.fr-search-invite').append(action);
      const eye = out.querySelector('.fr-profile-eye');
      eye.onclick = showProfile;
      out.querySelector('.fr-back').onclick = () => {
        if (!current()) return;
        out.replaceChildren(...row);
        preview.focus({preventScroll:true});
      };
      eye.focus({preventScroll:true});
    };
    action.textContent = labels[match.state];
    action.disabled = match.state === 'outgoing';
    action.onclick = async () => {
      if (!current() || action.disabled) return;
      if (match.state === 'friend') { frOpenChat(match.nick); return; }
      action.disabled = true;
      const r = await api.friends_add(query, match.nick).catch(() => null);
      if (!current()) return;
      if (!r?.ok) { out.textContent = frErr(r || {}); return; }
      FR.data = r; input.value = ''; clear(); frBadge();
      if (r.result === 'accepted') { SFX.success(); toast('Теперь вы друзья! 🎉', r.nick, 'ok'); }
      else toast('Заявка отправлена', `${r.nick} увидит её в своём лаунчере`, 'ok');
      frRender();
    };
  };
}

async function frAnswer(nick, accept) {
  const r = await api.friends_answer(nick, accept);
  if (!r.ok) return toast('Не получилось', frErr(r), 'warn');
  FR.data = r; frBadge();
  if (accept) { SFX.success(); toast('Теперь вы друзья! 🎉', nick, 'ok'); }
  frRender();
}

async function frRemove(nick) {
  const r = await api.friends_remove(nick);
  if (r.ok) { FR.data = r; frRender(); }
  else toast('Не получилось', frErr(r), 'warn');
}

function frRemoveModal(nick) {
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${FR_ICON.x}</div>
      <div><h2>Удалить из друзей?</h2><p><b>${esc(nick)}</b> пропадёт из списка, и вы перестанете видеть, где играет каждый из вас.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="frDelOk">Удалить</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#frDelOk', card).onclick = () => { closeModal(); frRemove(nick); };
}

function frLogoutModal() {
  const card = openModal(`<div class="m-head"><div class="m-icon warn">${FR_ICON.out}</div>
      <div><h2>Выйти из аккаунта?</h2><p>Друзья перестанут видеть тебя в сети. Войти обратно можно в любой момент — через сайт.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn danger" id="frOutOk">Выйти</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#frOutOk', card).onclick = async () => { closeModal(); await api.friends_logout(); };
}

/* ------------------------------------------------------------------ своя аватарка */
function frAvaMenu(x, y) {
  const has = !!(FR.data && FR.data.me && FR.data.me.avatar);
  const anim = !!(FR.data && FR.data.me && FR.data.me.animAva);  // приз розыгрыша
  frMenu([
    ['photo', has ? 'Сменить аватарку' : 'Загрузить аватарку', () => frAvaPick(false)],
    ...(anim ? [['photo', '🏆 Анимированная аватарка (GIF)', () => frAvaPick(true)]] : []),
    ...(has ? [['del', 'Удалить аватарку', frAvaDel, 'danger']] : []),
  ], x, y);
}

function frAvaPick(anim) {
  const inp = document.createElement('input');
  inp.type = 'file';
  // любые картинки: JFIF с Pinterest, JPG, PNG, WEBP, GIF, BMP, AVIF, ICO… Формат не проверяем по названию —
  // просто пробуем открыть; на сервер всё равно уходит уже наша пересжатая WEBP 256×256.
  // Анимированная (приз розыгрыша) — GIF / WEBP / APNG целиком: обрежет и сожмёт сервер, анимация сохранится
  inp.accept = anim ? 'image/gif,image/webp,image/png,.gif,.webp,.png,.apng'
    : 'image/*,.jfif,.pjpeg,.pjp,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif,.ico';
  inp.onchange = () => {
    const file = inp.files && inp.files[0];
    if (!file) return;
    if (anim && file.size > 6 * 1024 * 1024) return toast('Слишком большой файл', 'Анимированная аватарка — до 6 МБ. Сожми GIF или выбери покороче', 'warn');
    if (file.size > 30 * 1024 * 1024) return toast('Слишком большой файл', 'Выбери картинку до 30 МБ', 'warn');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (w < 16 || h < 16) { URL.revokeObjectURL(url); return toast('Слишком маленькая картинка', '', 'warn'); }
      frAvaEditor(img, url, anim ? file : null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      toast('Не получилось открыть картинку', /\.hei[cf]$/i.test(file.name) ? 'Фото с iPhone (HEIC) не поддерживаются — сохрани его как JPG' : 'Этот файл не картинка или формат не поддерживается — попробуй JPG или PNG', 'error');
    };
    img.src = url;
  };
  inp.click();
}

/* окно обрезки: картинку можно двигать мышкой и приближать колёсиком или ползунком */
function frAvaEditor(img, url, animFile = null) {
  const V = 240, OUT = 256;
  const base = Math.max(V / img.naturalWidth, V / img.naturalHeight);  // «заполнить круг»
  const st = { z: 1, x: 0, y: 0 };
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${FR_ICON.cam}</div>
      <div><h2>Твоя аватарка</h2><p>Её увидят друзья — в списке и в чате. Двигай картинку мышкой, колёсиком — ближе или дальше.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="fr-crop"><canvas id="frCrop" width="${V}" height="${V}"></canvas><div class="fr-crop-ring"></div></div>
    <div class="fr-crop-zoom"><span>−</span><input type="range" id="frCropZ" min="1" max="4" step="0.01" value="1"><span>+</span></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn" id="frCropOk">Сохранить</button></div>`);
  const cv = $('#frCrop', card), ctx = cv.getContext('2d'), zr = $('#frCropZ', card);
  const clamp = () => {  // картинка всегда закрывает весь круг — без пустых краёв
    const w = img.naturalWidth * base * st.z, h = img.naturalHeight * base * st.z;
    st.x = Math.min((w - V) / 2, Math.max(-(w - V) / 2, st.x));
    st.y = Math.min((h - V) / 2, Math.max(-(h - V) / 2, st.y));
  };
  const draw = (c, size) => {
    const k = size / V, s = base * st.z * k;
    c.clearRect(0, 0, size, size);
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, size / 2 + st.x * k - img.naturalWidth * s / 2, size / 2 + st.y * k - img.naturalHeight * s / 2,
      img.naturalWidth * s, img.naturalHeight * s);
  };
  const redraw = () => { clamp(); draw(ctx, V); };
  const zoom = z => {
    st.z = Math.min(4, Math.max(1, z)); zr.value = st.z;
    zr.style.setProperty('--p', (st.z - 1) / 3 * 100 + '%');  // заливка ползунка
    redraw();
  };
  zr.style.setProperty('--p', '0%');
  redraw();
  zr.oninput = () => zoom(+zr.value);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoom(st.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId);
    const sx = e.clientX - st.x, sy = e.clientY - st.y;
    cv.classList.add('drag');
    cv.onpointermove = ev => { st.x = ev.clientX - sx; st.y = ev.clientY - sy; redraw(); };
    cv.onpointerup = () => { cv.onpointermove = null; cv.classList.remove('drag'); };
  });
  const done = () => URL.revokeObjectURL(url);
  $('.m-x2', card).onclick = () => { closeModal(); done(); };
  $('#frCropOk', card).onclick = async e => {
    const btn = e.currentTarget;
    if (animFile) return frAvaSaveAnim(btn, img, animFile, base, st, V, done);
    const out = document.createElement('canvas');
    out.width = out.height = OUT;
    draw(out.getContext('2d'), OUT);
    let data = out.toDataURL('image/webp', 0.9);
    if (!data.startsWith('data:image/webp')) data = out.toDataURL('image/png');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Сохраняю…';
    const r = await api.friends_avatar_set(data);
    btn.disabled = false; btn.textContent = 'Сохранить';
    if (!r || !r.ok) return toast('Не получилось сохранить', frErr(r), 'error');
    closeModal(); done();
    if (r.avatar) await frAvaPut(r.avatar, data);
    if (FR.data) { FR.data.me.avatar = r.avatar; frRender(); }
    SFX.success();
    toast('Аватарка обновлена', 'Друзья уже видят новую картинку', 'ok');
  };
}

/* анимированная: отправляем исходный файл и квадрат обрезки в пикселях картинки — сервер обрежет все кадры так же */
async function frAvaSaveAnim(btn, img, file, base, st, V, done) {
  const s = base * st.z;  // экранных точек на пиксель картинки
  const side = Math.round(V / s);
  const crop = { side, x: Math.round(img.naturalWidth / 2 - st.x / s - side / 2), y: Math.round(img.naturalHeight / 2 - st.y / s - side / 2) };
  const data = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(file); });
  if (!data) return toast('Не получилось прочитать файл', '', 'error');
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Сохраняю анимацию…';
  const r = await api.friends_avatar_set_anim(data, crop);
  btn.disabled = false; btn.textContent = 'Сохранить';
  if (!r || !r.ok) {
    const why = { ava_not_anim: 'В этом файле нет анимации — выбери GIF или анимированный WEBP', ava_big: 'Анимация слишком большая — выбери GIF покороче или поменьше',
      not_owned: 'Анимированная аватарка — приз розыгрыша', ava_bad: 'Не получилось открыть картинку' }[r && r.error];
    return toast('Не получилось сохранить', why || frErr(r), 'error');
  }
  closeModal(); done();
  if (FR.data) { FR.data.me.avatar = r.avatar; frRender(); }
  SFX.success();
  toast('Анимированная аватарка готова', 'Друзья видят её в списке и в чате', 'ok');
}

async function frAvaDel() {
  const r = await api.friends_avatar_del();
  if (!r || !r.ok) return toast('Не получилось', frErr(r), 'warn');
  if (FR.data) { FR.data.me.avatar = null; frRender(); }
  toast('Аватарка удалена', 'Вместо неё снова буква ника', 'ok');
}

/* зайти к другу на тот же сервер — с его версией и загрузчиком, если они есть */
function frJoin(f) {
  if (S.state !== 'idle') return toast('Подожди', 'Игра уже запускается', 'warn');
  const nick = $('#nick').value.trim();
  if (!NICK_RE.test(nick)) { go('home'); return toast('Неверный ник', 'Сначала введи ник внизу', 'error'); }
  longNickWarn(nick);
  const hasVer = f.mc && S.data && S.data.versions.some(v => v.id === f.mc);
  const loader = f.loader && hasVer && avail(f.loader, f.mc) ? f.loader : 'vanilla';
  const same = !hasVer || (f.mc === S.version && loader === S.loader);
  const run = (switchTo) => {
    closeModal();
    if (switchTo) { selectVersion(f.mc, true); selectLoader(loader, true); }
    go('home');
    setTimeout(() => startGame(nick, false, f.server), switchTo ? 300 : 0);
  };
  if (same) return run(false);
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${FR_ICON.join}</div>
      <div><h2>Зайти к ${esc(f.nick)}</h2><p>Сервер <b>${esc(f.server)}</b>. ${esc(f.nick)} играет на <b>${esc(f.mc)} · ${esc(LNAME[loader])}</b>, а у тебя выбрана <b>${esc(S.version)} · ${esc(LNAME[S.loader])}</b>.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span>
      <button class="btn ghost" id="frJoinMine">Моя версия</button>
      <button class="btn" id="frJoinTheir">Как у друга: ${esc(f.mc)}</button></div>`);
  $('#frJoinMine', card).onclick = () => run(false);
  $('#frJoinTheir', card).onclick = () => run(true);
}

/* ------------------------------------------------------------------ совместная игра */
FR.coop = { mode: 'all', nicks: [], state: { open: false } };
FR.ping = null;   // моя задержка до ретранслятора, мс

/* пинг до мира друга = я ⇄ ретранслятор + ретранслятор ⇄ друг */
function frPingTag(c) {
  if (FR.ping == null || c.rtt == null) { frPingLoad(); return ''; }
  const ms = FR.ping + c.rtt, cls = ms < 90 ? 'good' : ms < 160 ? 'mid' : 'bad';
  return `<i class="fr-ping ${cls}" title="Задержка до мира друга">~${ms} мс</i>`;
}
async function frPingLoad() {
  if (FR.pingBusy || (FR.pingAt && Date.now() - FR.pingAt < 30000)) return;
  FR.pingBusy = true;
  try { FR.ping = await api.coop_ping(); } catch { FR.ping = null; }
  FR.pingBusy = false; FR.pingAt = Date.now();
  if (frPageOn() && !FR.chat) { FR.listsHtml = ''; frRender(); }
}

async function frCoopInvite(nick) {
  const r = await api.coop_invite(nick);
  if (!r || !r.ok) return toast('Не получилось позвать', {
    coop_closed: 'Сначала открой мир для сети в игре',
    coop_pack_pending: 'Сборка ещё готовится. Позови друга, когда мир откроется.',
    coop_pack: 'Не удалось подготовить сборку. Проверь журнал и открой мир для сети ещё раз.',
    rate: 'Ты уже звал его только что',
  }[r && r.error] || frErr(r), 'warn');
  SFX.success();
  toast(`${nick} получил приглашение`, 'Как только он нажмёт «Зайти», окажется в твоём мире', 'ok', 3500);
}

/* меня позвали в мир */
H.coop_invite = inv => {
  if (!inv || !inv.from) return;
  if (!frDnd()) SFX.notify();
  toast(`🌍 ${inv.from} зовёт тебя в свой мир`, `Minecraft ${inv.mc || ''}${inv.loader && inv.loader !== 'vanilla' ? ' · ' + (LNAME[inv.loader] || inv.loader) : ''}`, 'info', 20000,
    { label: 'Зайти', fn: () => { go('friends'); frCoopJoin({ nick: inv.from }); } });
};
async function frCoopLoad() {
  try { const r = await api.coop_get(); if (r) { FR.coop = r; frCoopRender(); } } catch { /* старый Python */ }
}

/* карточка «Мой мир для друзей»: кого пускать и открыт ли мир сейчас */
function frCoopRender() {
  const box = $('#frCoop');
  if (!box) return;
  const c = FR.coop, st = c.state || {};
  const key = JSON.stringify([c.mode, c.nicks, st]);
  if (FR.coopKey === key) return;
  FR.coopKey = key;
  const who = c.mode === 'off' ? 'никого' : c.mode === 'all' ? 'всех друзей' : (c.nicks.length ? c.nicks.join(', ') : 'никого (никто не отмечен)');
  const status = !st.open
    ? `Открой мир в игре: <b>Esc → «Открыть для сети»</b> — друзья увидят кнопку «Зайти в мир»`
    : st.online ? `🌍 Мир открыт · Minecraft ${esc(st.mc || '')}${st.guests ? ` · играют: ${st.guests}` : ''}` : 'Подключаю мир к друзьям…';
  box.classList.toggle('live', !!(st.open && st.online));
  box.innerHTML = `<div class="fr-coop-ico">${st.open && st.online ? '🌍' : '🏡'}</div>
    <div class="fr-main"><b>Мой мир для друзей <button type="button" class="fr-help" id="frCoopHelp">Как это работает?</button></b><span class="fr-sub"><span>${status}</span></span>
      <span class="fr-sub"><span>Пускаю: ${esc(who)}</span></span></div>
    <div class="fr-seg" id="frCoopSeg">
      <button data-m="off" class="${c.mode === 'off' ? 'on' : ''}">Никого</button>
      <button data-m="all" class="${c.mode === 'all' ? 'on' : ''}">Все друзья</button>
      <button data-m="list" class="${c.mode === 'list' ? 'on' : ''}">Выбранные</button></div>`;
  $('#frCoopHelp', box).onclick = () => api.open_url('https://mogglauncher.fun/guides?g=play-with-friend');
  box.querySelectorAll('#frCoopSeg button').forEach(b => b.onclick = () => {
    if (b.dataset.m === 'list') return frCoopPick();
    frCoopSet(b.dataset.m, c.nicks);
  });
}

async function frCoopSet(mode, nicks) {
  const r = await api.coop_set(mode, nicks);
  if (!r) return;
  FR.coop = r; frCoopRender();
  toast(mode === 'off' ? 'Твой мир закрыт для друзей' : mode === 'all' ? 'В твой мир могут зайти все друзья' : `В твой мир могут зайти: ${nicks.join(', ')}`, '', 'ok', 2500);
}

/* «Выбранные»: отметить, кого из друзей пускать */
function frCoopPick() {
  const list = (FR.data ? FR.data.friends : []).filter(f => !f.blocked);
  if (!list.length) return toast('Пока нет друзей', 'Добавь друга по нику сверху', 'info');
  const have = new Set(FR.coop.nicks);
  const card = openModal(`<div class="m-head"><div class="m-icon ok">🏡</div>
      <div><h2>Кого пускать в мой мир</h2><p>Зайти смогут только отмеченные друзья — остальные даже не увидят, что мир открыт.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="fr-pick" id="frPick">${list.map(f => `<label class="fr-pick-row"><input type="checkbox" value="${esc(f.nick)}"${have.has(f.nick) ? ' checked' : ''}><i></i>
      ${frAvatar(f.nick, f.online ? 'on mini' : 'off mini', f.avatar)}<span>${frNick(f)}</span></label>`).join('')}</div>
    <div class="m-actions"><span class="muted small" id="frPickN"></span><span class="flex"></span><button class="btn ghost m-x2">Отмена</button>
      <button class="btn" id="frPickOk">Сохранить</button></div>`);
  const upd = () => {
    const n = card.querySelectorAll('#frPick input:checked').length;
    $('#frPickN', card).textContent = `Выбрано: ${n}`;
    $('#frPickOk', card).disabled = !n;
  };
  card.addEventListener('input', upd);
  upd();
  $('.m-x2', card).onclick = closeModal;
  $('#frPickOk', card).onclick = () => {
    const nicks = [...card.querySelectorAll('#frPick input:checked')].map(i => i.value);
    closeModal();
    frCoopSet('list', nicks);
  };
}

/* зайти в мир друга: пропуск с сайта → «дверь» на этом компьютере → игра той же версии, что у друга */
async function frCoopJoin(f) {
  if (S.state !== 'idle') return toast('Подожди', 'Игра уже запускается', 'warn');
  const nick = $('#nick').value.trim();
  if (!NICK_RE.test(nick)) { go('home'); return toast('Неверный ник', 'Сначала введи ник внизу', 'error'); }
  const r = await api.coop_join(f.nick);
  if (!r || !r.ok) {
    const msg = { coop_closed: `${f.nick} уже закрыл мир`, coop_denied: `${f.nick} не пускает тебя в свой мир`, net: FR_ERR.net, rate: FR_ERR.rate }[r && r.error];
    return toast('Не получилось зайти', msg || frErr(r), 'warn');
  }
  const host = r.nick || f.nick;
  if (r.pack && r.have_pack) {  // такая сборка уже стоит — просто включаем её
    if (!(await activateProfile(r.have_pack, true))) return;
    go('home');
    return setTimeout(() => startGame(nick, false, r.address), 300);
  }
  if (r.pack) return frCoopPackAsk(host, r, nick);
  const hasVer = r.mc && S.data && S.data.versions.some(v => v.id === r.mc);
  const loader = r.loader && hasVer && (r.loader === 'vanilla' || avail(r.loader, r.mc)) ? r.loader : 'vanilla';
  if (hasVer && (r.mc !== S.version || loader !== S.loader)) { selectVersion(r.mc, true); selectLoader(loader, true); }
  go('home');
  setTimeout(() => startGame(nick, false, r.address), hasVer ? 300 : 0);
}

/* у хозяина моды: предлагаем поставить такую же сборку (скачается с Modrinth) и сразу зайти */
async function frCoopPackAsk(host, r, nick) {
  const pk = await api.pack_get(r.pack);
  const n = pk && pk.ok ? pk.pack.mods.length : 0;
  const card = openModal(`<div class="m-head"><div class="m-icon ok">🧩</div>
      <div><h2>У ${esc(host)} моды</h2><p>Чтобы зайти в мир, нужна такая же сборка: Minecraft ${esc(r.mc || '')} · ${esc(LNAME[r.loader] || r.loader || '')}${n ? `, модов: ${n}` : ''}.
        Лаунчер поставит её отдельной сборкой «Мир ${esc(host)}» — твои сборки не изменятся.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    ${pk && pk.ok && n ? `<div class="pk-list">${pk.pack.mods.slice(0, 40).map(m => `<span>${esc(m.n)}</span>`).join('')}${n > 40 ? `<span>…ещё ${n - 40}</span>` : ''}</div>` : ''}
    ${pk && pk.ok ? packTrust(pk.pack.mods) : ''}
    <div class="m-actions"><button class="btn ghost" id="cpNo">Зайти без модов</button><span class="flex"></span>
      <button class="btn ghost m-x2">Отмена</button><button class="btn" id="cpYes">Поставить и зайти</button></div>`);
  $('.m-x2', card).onclick = closeModal;
  $('#cpNo', card).onclick = () => {
    closeModal();
    const hasVer = r.mc && S.data.versions.some(v => v.id === r.mc);
    if (hasVer) { selectVersion(r.mc, true); selectLoader(avail(r.loader, r.mc) ? r.loader : 'vanilla', true); }
    go('home'); setTimeout(() => startGame(nick, false, r.address), 300);
  };
  $('#cpYes', card).onclick = async () => {
    $('#cpYes', card).disabled = true;
    const inst = await api.pack_install(r.pack);
    if (!inst || !inst.ok) { $('#cpYes', card).disabled = false; return toast('Не получилось', packErr(inst), 'warn'); }
    closeModal();
    Object.assign(PROF, { list: inst.list, active: inst.active, icons: inst.icons });
    const go2 = async () => {
      if (!(await activateProfile(inst.pid, true))) return;
      go('home'); setTimeout(() => startGame(nick, false, r.address), 300);
    };
    if (!inst.total) return go2();
    if (PROF.lastPack?.pid === inst.pid) {
      if (!PROF.lastPack.nfailed) return go2();
      return;
    }
    PROF.dl = { pid: inst.pid, done: 0, total: inst.total };
    PROF.after = { pid: inst.pid, fn: go2 };  // когда моды скачаются — сразу заходим в мир
    toast(`Ставлю сборку «Мир ${host}»`, `Модов: ${inst.total}. Как скачаются — сразу зайдём в мир`, 'ok', 6000);
    go('profiles');
  };
}

H.coop_state = d => {
  const was = FR.coop.state || {};
  FR.coop.state = d || { open: false };
  if (d && d.open && d.online && !was.online) { SFX.success(); toast('🌍 Мир открыт для друзей', FR.coop.mode === 'all' ? 'Зайти могут все друзья' : `Зайти могут: ${FR.coop.nicks.join(', ')}`, 'ok', 6000); }
  if (d && d.error === 'coop_bad') toast('Мир не открылся для друзей', 'Проверь, кого пускать, на странице «Друзья»', 'warn');
  if (d && d.error === 'coop_pack') toast('Мир не открылся для друзей', 'Не удалось передать сборку. Подробности в журнале.', 'warn');
  frCoopRender();
};

/* правый клик по карточке друга — то же меню, что «⋮» в чате */
$('#frBody').addEventListener('contextmenu', e => {
  const gc = e.target.closest('.fr-gcard[data-gid]');
  if (gc) { e.preventDefault(); return frGroupMenu(+gc.dataset.gid, e.clientX, e.clientY); }
  const card = e.target.closest('.fr-card[data-nick]');
  if (!card || !FR.data || !FR.data.friends.some(x => x.nick === card.dataset.nick)) return;
  e.preventDefault();
  frFriendMenu(card.dataset.nick, e.clientX, e.clientY);
});

$('#frBody').addEventListener('click', e => {
  if (e.target.closest('.fr-gnew')) return frGroupPick(null);
  const gc = e.target.closest('.fr-gcard[data-gid]');
  if (gc && e.target.closest('.fr-gcall')) return callStartGroup(+gc.dataset.gid);  // позвонить в группу
  if (gc) return frOpenGroup(+gc.dataset.gid);  // клик по карточке группы — открыть её чат
  const card = e.target.closest('.fr-card[data-nick]');
  if (!card) return;
  const nick = card.dataset.nick;
  const f = FR.data && FR.data.friends.find(x => x.nick === nick);
  if (e.target.closest('.fr-view-profile')) {
    if (!f?.blocked) openPlayerProfile(nick);
  }
  else if (e.target.closest('.fr-yes')) frAnswer(nick, true);
  else if (e.target.closest('.fr-no')) frAnswer(nick, false);
  else if (e.target.closest('.fr-cancel')) frRemove(nick);
  else if (e.target.closest('.fr-call.off')) toast(`${nick} сейчас не в сети`, 'Позвонить можно, когда друг откроет лаунчер', 'info', 3500);
  else if (e.target.closest('.fr-call')) callStart(nick);
  else if (e.target.closest('.fr-chat')) frOpenChat(nick);
  else if (e.target.closest('.fr-del')) frRemoveModal(nick);
  else if (e.target.closest('.fr-join') && f) frJoin(f);
  else if (e.target.closest('.fr-cjoin') && f) frCoopJoin(f);
  else if (e.target.closest('.fr-cinv') && f) frCoopInvite(f.nick);
  else if (e.target.closest('.fr-copy') && f) {
    navigator.clipboard.writeText(f.server).then(() => toast('Адрес скопирован', f.server, 'ok', 2000), () => toast('Не удалось скопировать', '', 'error'));
  }
});

/* ------------------------------------------------------------------ значок и уведомления */
function frBadge() {
  if ($('#callDock')) callSyncPlanets();
  const inc = FR.data ? FR.data.incoming.length : (FR.pingIncoming || 0);
  const n = inc + Object.values(FR.unread).reduce((a, b) => a + b, 0);
  const b = $('#frBadge');
  b.textContent = n > 99 ? '99+' : (n || '');
  b.classList.toggle('show', n > 0);
}

H.friends_auth = d => {
  frFilesLeave();
  document.dispatchEvent(new Event('mogg:account-changed'));
  FR.linked = !!d.linked; FR.link = null; FR.data = null; FR.chat = null; FR.mode = ''; FR.drafts = null; FR.unread = {}; FR.mentionUnread = {}; FR.groups = null;
  if (d.linked) {
    FR.nick = d.nick || '';
    SFX.success();
    toast('Ты вошёл как ' + (d.nick || ''), 'Теперь можно добавлять друзей и видеть, где они играют', 'ok', 6000);
    // ник в игре ещё стандартный — подставим ник с сайта
    if (d.nick && ($('#nick').value.trim() === 'Player' || !$('#nick').value.trim())) { $('#nick').value = d.nick; updAvatar(); }
    frLoad();
  }
  frBadge();
  frRender();
};
H.friends_link_expired = () => { FR.link = null; frRender(); toast('Время вышло', 'Нажми «Войти через сайт» ещё раз', 'warn'); };
H.friends_ping = d => {
  FR.pingIncoming = (d.incoming || []).length;
  (d.new || []).forEach(nick => {
    SFX.notify();
    toast('Заявка в друзья', `${nick} хочет добавить тебя в друзья — открой «Друзья»`, 'info', 9000);
  });
  if (!frPageOn() || document.hidden) {  // в свёрнутом окне frTick приостановлен
    // Вне вкладки друзей обновляем статус участников видимого звонка по обычному пингу.
    if (!document.hidden && $('#callDock')) {
      frLoad(true).catch(() => {});
    }
    const map = Object.assign({}, d.unread || {});
    const mentions = {};
    for (const [id, g] of Object.entries(d.groups || {})) { FR.gnames[id] = g.name; map['g:' + id] = g.n; mentions['g:' + id] = g.mentions || 0; }
    frUnread(map, mentions, d.nativeReplies || []);
  }
  frBadge();
};

/* пока открыта страница «Друзья» — обновляем раз в секунду (и чат, если открыт) */
function frTick() {
  if (document.hidden || !frPageOn() || !FR.linked) return;
  frLoad();
  if (FR.chat) frChatPoll();
}
document.addEventListener('page', e => {
  clearInterval(FR.timer);
  if (e.detail === 'friends') {
    frRender(); frLoad();
    if (FR.chat) frChatPoll();
    FR.timer = setInterval(frTick, 1000);
  }
});

async function frInit() {
  try {
    const st = await api.friends_status();
    FR.linked = st.linked; FR.nick = st.nick || '';
    if (st.site) FR.site = st.site;
    if (FR.linked) frLoad();
    frCoopLoad();
  } catch { /* старый Python без друзей */ }
}
