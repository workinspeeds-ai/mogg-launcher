'use strict';
/* Страница «Медиа»: набор для съёмки (отдельная сборка Fabric), «🔴 Я в эфире» для авторов,
   кто сейчас в эфире, свежие видео и авторы Mogg (данные — с сайта, обложки YouTube — через наш сервер). */
const MD = { data: null, site: 'https://mogglauncher.fun', timer: null, kitMc: '' };
const MD_PLAT = { youtube: '▶️ YouTube', tiktok: '🎵 TikTok', twitch: '🟣 Twitch', vk: '🔵 VK Видео', rutube: '📺 Rutube', telegram: '✈️ Telegram' };
const mdOn = () => $('#page-media').classList.contains('active');
const mdUrl = u => (/^https:\/\//.test(u || '') ? u : '');
const mdAbs = u => (u ? (u.startsWith('/') ? MD.site + u : u) : '');

function mdAva(nick, src, cls = '') {
  return src ? `<span class="md-ava ${cls}"><img src="${esc(mdAbs(src))}" alt="" loading="lazy" onerror="this.remove()"></span>`
    : `<span class="md-ava ${cls}">${esc((nick || '?')[0].toUpperCase())}</span>`;
}
const mdBadge = (role, name) => (role && role !== 'user' ? `<span class="fr-role r-${esc(role)}">${esc(name || role)}</span>` : '');

/* версии, для которых есть Fabric (набор только на Fabric) */
function mdKitVersions() {
  return S.data.versions.filter(v => v.type === 'release' && avail('fabric', v.id)).map(v => v.id)
    .filter(v => { const [a, b] = v.split('.').map(Number); return a > 1 || b >= 18; });  // моды набора есть с 1.18
}

function mdRender() {
  const box = $('#mdBody');
  if (!box) return;
  const d = MD.data, pub = d && d.pub && d.pub.ok ? d.pub : null, me = d && d.me;
  const vers = S.data ? mdKitVersions() : [];
  if (!MD.kitMc || !vers.includes(MD.kitMc)) MD.kitMc = vers.includes(S.version) ? S.version : (vers[0] || '');
  let html = `<div class="md-top">
    <div class="md-kit glass">
      <div class="md-kit-ico">🎬</div>
      <div class="md-kit-txt"><h3>Набор для съёмки</h3>
        <p class="muted">Отдельная сборка для видео и стримов: запись и монтаж с полётом камеры (Replay Mod), шейдеры, плавный зум, «живая» камера и чистый кадр без руки и интерфейса. Freecam и подобного нет — за них банят на серверах.</p>
        <div class="row gap md-kit-act"><div class="md-pick" id="mdKitPick"><button type="button" class="md-pick-btn" id="mdKitMc"${vers.length ? '' : ' disabled'}>
            <span class="md-pick-l">Minecraft</span><b id="mdKitMcV">${esc(MD.kitMc || '—')}</b><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg></button></div>
          <button class="btn" id="mdKitGo"${vers.length ? '' : ' disabled'}>Что входит и установить</button></div></div>
    </div>`;
  if (me && me.author) {
    const live = me.live;
    html += `<div class="md-me glass ${live ? 'on' : ''}">
      <h3>${live ? '<span class="md-dot"></span> Ты в эфире' : '🔴 Эфир'}</h3>
      ${live ? `<p class="md-live-title">${esc(live.title || live.url)}</p>
        <p class="muted small">Тебя видно наверху раздела «Медиа» на сайте и в лаунчере. Сам выключится через 8 часов.</p>
        <div class="row gap"><button class="btn ghost" id="mdLiveOff">Эфир закончен</button></div>`
      : `<p class="muted small">Начал стрим? Вставь ссылку — тебя покажут наверху «Медиа» у всех игроков.</p>
        <input id="mdLiveUrl" placeholder="Ссылка на трансляцию" spellcheck="false" maxlength="300">
        <input id="mdLiveTitle" placeholder="Название (необязательно)" maxlength="100">
        <button class="btn md-livego" id="mdLiveOn">🔴 Я в эфире</button>`}
      <button class="md-link" data-url="${esc(MD.site)}/account#media">📊 Статистика ссылки и видео — в кабинете на сайте</button>
    </div>`;
  } else {
    const pending = me && me.app && me.app.status === 'pending';
    html += `<div class="md-me glass cta">
      <h3>Снимаешь про Minecraft?</h3>
      <p class="muted small">${pending ? '⏳ Твоя заявка на роль автора на проверке — ответ придёт на сайт и в Telegram-бот.'
        : 'Стань автором Mogg: значок YouTube или Media у ника, своя страница со статистикой, твои видео и эфиры — здесь и на сайте.'}</p>
      ${pending ? '' : `<button class="btn" data-url="${esc(MD.site)}/account#media">Подать заявку на сайте</button>`}
    </div>`;
  }
  html += '</div>';
  if (!pub) {
    html += `<div class="fr-empty">${d ? 'Не получилось загрузить раздел — проверь интернет' : 'Загружаю…'}</div>`;
    setHTML(box, html); mdBind(); return;
  }
  if (pub.live.length) {
    html += `<h2 class="md-h"><span class="md-dot"></span> Сейчас в эфире</h2><div class="md-live">${pub.live.map(l => `
      <button class="md-livecard" data-url="${esc(mdUrl(l.url))}">${mdAva(l.nick, l.avatar)}
        <span class="md-livetxt"><b>${esc(l.nick)} ${mdBadge(l.role, l.roleName)}</b><span>${esc(l.title || 'Стрим по Minecraft')}</span></span>
        <span class="md-livebtn">🔴 Смотреть</span></button>`).join('')}</div>`;
  }
  html += `<h2 class="md-h">Свежие видео</h2>`;
  html += pub.videos.length ? `<div class="md-videos">${pub.videos.map(v => `
      <button class="md-video" data-url="${esc(mdUrl(v.url))}">
        <span class="md-thumb k-${esc(v.kind)}">${v.thumb ? `<img src="${esc(mdAbs(v.thumb))}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="md-plat">${esc(MD_PLAT[v.kind] || '🎞')}</span></span>
        <span class="md-vbody"><b class="md-vtitle">${esc(v.title || 'Видео')}</b>
          <span class="md-by">${mdAva(v.nick, v.avatar, 'xs')}<span>${esc(v.nick)}</span>${mdBadge(v.role, v.roleName)}</span></span>
      </button>`).join('')}</div>` : `<div class="fr-empty">Видео пока нет — авторы скоро добавят 🙂</div>`;
  html += `<h2 class="md-h">Авторы</h2>`;
  html += pub.authors.length ? `<div class="md-authors">${pub.authors.map((a, i) => `
      <button class="md-acard" data-url="${esc(MD.site)}/@${encodeURIComponent(a.nick)}">
        ${i < 3 && a.month > 0 ? `<span class="md-place">${['🥇', '🥈', '🥉'][i]}</span>` : ''}${mdAva(a.nick, a.avatar, 'lg')}
        <span class="md-atxt"><b>${esc(a.nick)} ${mdBadge(a.role, a.roleName)}</b>${a.about ? `<span class="md-about">${esc(a.about)}</span>` : ''}
          <span class="muted small">привёл за месяц: ${a.month} · видео: ${a.videos}</span></span>
      </button>`).join('')}</div>` : `<div class="fr-empty">Пока ни одного автора — стань первым!</div>`;
  setHTML(box, html);
  mdBind();
}

function mdBind() {
  const sel = $('#mdKitMc');
  if (sel) sel.onclick = e => { e.stopPropagation(); mdPickToggle(); };
  const go = $('#mdKitGo');
  if (go) go.onclick = () => mdKitModal(MD.kitMc);
  const on = $('#mdLiveOn');
  if (on) on.onclick = async () => {
    const url = $('#mdLiveUrl').value.trim();
    if (!/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}\//i.test(url)) return toast('Нужна ссылка', 'Вставь ссылку на трансляцию: YouTube, Twitch, VK Видео, TikTok или Rutube', 'warn');
    on.disabled = true;
    const r = await api.media_live(true, url, $('#mdLiveTitle').value.trim());
    on.disabled = false;
    if (!r.ok) return toast('Не получилось', r.error === 'media_url' ? 'Эта площадка не поддерживается — нужен YouTube, Twitch, VK Видео, TikTok или Rutube' : 'Попробуй ещё раз', 'warn');
    SFX.success(); toast('Ты в эфире 🔴', 'Тебя видно наверху раздела «Медиа»', 'ok');
    MD.data.me = r; mdRender(); mdLoad();
  };
  const off = $('#mdLiveOff');
  if (off) off.onclick = async () => {
    off.disabled = true;
    const r = await api.media_live(false);
    if (r.ok) { MD.data.me = r; toast('Эфир закончен', 'Спасибо за стрим!', 'ok'); mdRender(); mdLoad(); } else off.disabled = false;
  };
}

/* список версий для набора — свой, в стиле лаунчера (системный <select> выглядел чужим) */
function mdPickClose() {
  const m = $('#mdPickMenu');
  if (!m) return;
  m.classList.remove('open');
  $('#mdKitMc') && $('#mdKitMc').classList.remove('on');
  setTimeout(() => m.remove(), 160);
}
function mdPickToggle() {
  if ($('#mdPickMenu.open')) return mdPickClose();
  const btn = $('#mdKitMc'), vers = mdKitVersions();
  if (!btn || !vers.length) return;
  const m = document.createElement('div');
  m.id = 'mdPickMenu';
  m.className = 'md-pick-menu glass';
  let group = '';
  m.innerHTML = vers.map(v => {
    const g = v.split('.').slice(0, 2).join('.');  // 1.21.4 → 1.21, 26.1.2 → 26.1
    const head = g !== group ? `<div class="md-pick-g">${esc(g)}</div>` : '';
    group = g;
    return head + `<button type="button" class="md-pick-item${v === MD.kitMc ? ' on' : ''}" data-v="${esc(v)}"><span>${esc(v)}</span>${v === MD.kitMc ? '<i>✓</i>' : ''}</button>`;
  }).join('');
  $('#mdKitPick').append(m);
  btn.classList.add('on');
  void m.offsetWidth;  // сразу применить начальное состояние, чтобы появление было плавным
  {
    m.classList.add('open');
    const cur = m.querySelector('.md-pick-item.on');
    if (cur) m.scrollTop = cur.offsetTop - m.clientHeight / 2 + cur.offsetHeight / 2;
  }
  m.onclick = e => {
    const it = e.target.closest('.md-pick-item');
    if (!it) return;
    e.stopPropagation();
    MD.kitMc = it.dataset.v;
    $('#mdKitMcV').textContent = MD.kitMc;
    SFX.click && SFX.click();
    mdPickClose();
  };
}
document.addEventListener('click', e => { if (!e.target.closest('#mdKitPick')) mdPickClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') mdPickClose(); });
document.addEventListener('page', mdPickClose);

async function mdKitModal(mc) {
  if (!mc) return;
  const card = openModal(`<div class="m-head"><div class="m-icon ok">🎬</div>
      <div><h2>Набор для съёмки · ${esc(mc)}</h2><p>Появится новая сборка «Съёмка ${esc(mc)}» на Fabric — твоя основная сборка и её моды не изменятся.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div id="mdKitInfo"><p class="muted">Подбираю моды под ${esc(mc)}…</p></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn" id="mdKitInstall" disabled>Установить</button></div>`);
  card.querySelector('.m-x').onclick = closeModal;
  $('.m-x2', card).onclick = closeModal;
  const r = await api.media_kit_info(mc);
  if (!$('#mdKitInfo', card)) return;  // окно уже закрыли
  if (!r.ok) {
    $('#mdKitInfo', card).innerHTML = `<p class="pk-warn">⚠ ${r.error === 'kit_none' ? `Для ${esc(mc)} моды набора пока не вышли — выбери другую версию.` : 'Не получилось связаться с Modrinth. Проверь интернет и попробуй ещё раз.'}</p>`;
    return;
  }
  $('#mdKitInfo', card).innerHTML = `<div class="md-kitlist">${r.list.map(m => `<div><b>${esc(m.n)}</b><span>${esc(m.d)}</span></div>`).join('')}</div>
    ${r.missing.length ? `<p class="pk-warn">Для ${esc(mc)} нет: ${r.missing.map(esc).join(', ')} — остальное поставится.</p>` : ''}
    <p class="muted small">Всего файлов: ${r.count} (вместе с нужными библиотеками), всё с Modrinth. Replay Mod записывает игру сам — запись откроешь в главном меню: «Replay Viewer».</p>`;
  const b = $('#mdKitInstall', card);
  b.disabled = false;
  b.onclick = async () => {
    if (S.state !== 'idle') return toast('Подожди', 'Сначала закрой игру', 'warn');
    b.disabled = true;
    const x = await api.media_kit_install(mc);
    if (!x.ok) { b.disabled = false; return toast('Не получилось', x.error === 'pack_busy' ? 'Уже качается другая сборка — дождись её' : 'Попробуй ещё раз', 'warn'); }
    closeModal();
    Object.assign(PROF, { list: x.list, active: x.active, icons: x.icons });
    PROF.dl = { pid: x.pid, done: 0, total: x.total };
    toast(`Сборка «Съёмка ${mc}» добавлена`, `Качаю моды: ${x.total}. Она на странице «Сборки»`, 'ok', 6000);
    go('profiles');
  };
}

async function mdLoad() {
  let r;
  try { r = await api.media_get(); } catch { r = null; }
  MD.data = r || { pub: null };
  if (r && r.site) MD.site = r.site;
  const b = $('#mdBadge');
  if (b) b.textContent = r && r.pub && r.pub.ok && r.pub.live.length ? r.pub.live.length : '';  // сколько авторов сейчас в эфире
  if (mdOn()) mdRender();
}

document.addEventListener('page', e => {
  clearInterval(MD.timer);
  if (e.detail !== 'media') return;
  mdRender(); mdLoad();
  MD.timer = setInterval(() => { if (mdOn() && !document.hidden) mdLoad(); }, 60000);
});

// значок «в эфире» на кнопке меню — без открытия страницы: при запуске и раз в 5 минут
setTimeout(mdLoad, 8000);
setInterval(() => { if (!mdOn() && !document.hidden) mdLoad(); }, 300000);
