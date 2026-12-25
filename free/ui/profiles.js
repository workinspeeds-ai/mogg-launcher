'use strict';
/* Сборки: у каждой своя версия, загрузчик и папка модов. Миры, скриншоты и паки — общие. */
const PROF = { list: [], active: 'main', icons: [] };
const PEN = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
const SHARE = '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="m8.3 10.8 7.4-4.4M8.3 13.2l7.4 4.4"/></svg>';
const FOLDER = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

const activeProf = () => PROF.list.find(p => p.id === PROF.active) || PROF.list[0];
const profileNameKey = name => String(name || '').trim().normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');

async function loadProfiles() {
  Object.assign(PROF, await api.profiles_get());
  renderProfPill();
  if ($('#page-profiles').classList.contains('active')) renderProfiles();
}

function renderProfPill() {
  const p = activeProf(); if (!p) return;
  $('#profPill .pp-ico').textContent = p.icon;
  $('#profPill .pp-name').textContent = p.name;
  const el = $('#profPill'); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
}

/* версия/загрузчик активной сборки → на главный экран */
function applyProfileSelection() {
  const p = activeProf();
  if (!p || !S.data.versions.length) return;
  const mc = p.mc && S.data.versions.some(v => v.id === p.mc) ? p.mc : S.version;
  S.loader = LNAME[p.loader] && avail(p.loader, mc) ? p.loader : 'vanilla';
  document.body.dataset.loader = S.loader;
  $('#vtag').textContent = LNAME[S.loader];
  selectVersion(mc, false);
  renderLoaders();
  updPlay();
}

/* вызывается, когда игрок меняет версию или загрузчик на главной */
function profSaveSelection() {
  if (PROF.active === 'main') return false;
  const p = activeProf();
  if (p) { p.mc = S.version; p.loader = S.loader; }
  api.profile_select(S.version, S.loader);
  return true;
}

function renderProfiles() {
  const grid = $('#profGrid');
  setHTML(grid, PROF.list.map((p, i) => `
    <div class="prof-card glass${p.id === PROF.active ? ' active' : ''}" data-id="${esc(p.id)}" style="animation-delay:${i * .05}s">
      <div class="pc-top"><div class="pc-icon">${esc(p.icon)}</div>
        <div class="pc-title"><b>${esc(p.name)}</b>${p.id === PROF.active ? '<span class="pc-badge">Выбрана</span>' : ''}</div></div>
      <div class="pc-meta"><span class="pc-loader">${esc(LNAME[p.loader] || 'Vanilla')}</span><span class="pc-ver">${esc(p.mc || '—')}</span>
        ${p.main ? '<span class="pc-note">общая папка модов</span>' : '<span class="pc-note">свои моды</span>'}</div>
      ${PROF.dl && PROF.dl.pid === p.id ? `<div class="pc-dl"><span>Качаю моды: ${PROF.dl.done} из ${PROF.dl.total}</span><i style="width:${PROF.dl.total ? Math.round(PROF.dl.done / PROF.dl.total * 100) : 0}%"></i></div>` : ''}
      <div class="pc-actions">
        <button class="btn pc-play">Играть</button>
        ${p.id === PROF.active ? '' : '<button class="btn ghost pc-pick">Выбрать</button>'}
        <span class="flex"></span>
        <button class="icon-btn pc-share" title="Поделиться сборкой — получить код для друга">${SHARE}</button>
        <button class="icon-btn pc-folder" title="Папка модов">${FOLDER}</button>
        <button class="btn ghost sm pc-jvm" title="Профиль JVM">JVM</button>
        ${p.main ? '' : `<button class="icon-btn pc-edit" title="Изменить">${PEN}</button><button class="icon-btn pc-del" title="Удалить">${TRASH}</button>`}
      </div>
    </div>`).join('') + `
    <button class="prof-card prof-new" id="profNewCard" style="animation-delay:${PROF.list.length * .05}s">
      <span class="pn-plus">+</span><b>Новая сборка</b><span>свои моды, своя версия</span></button>`);
}

async function activateProfile(id, quiet) {
  if (S.state !== 'idle') { toast('Подожди', 'Сначала закрой игру', 'warn'); return false; }
  Object.assign(PROF, await api.profile_activate(id));
  applyProfileSelection(); renderProfPill(); renderProfiles();
  if (!quiet) toast(`Сборка «${activeProf().name}»`, `${LNAME[S.loader]} ${S.version}`, 'ok', 2500);
  return true;
}

$('#profGrid').addEventListener('click', async e => {
  if (e.target.closest('#profNewCard')) return profileModal();
  const card = e.target.closest('.prof-card[data-id]'); if (!card) return;
  const p = PROF.list.find(x => x.id === card.dataset.id); if (!p) return;
  if (e.target.closest('.pc-share')) return packShare(p);
  if (e.target.closest('.pc-jvm')) return profileJvmModal(p);
  if (PROF.dl && PROF.dl.pid === p.id && e.target.closest('.pc-play, .pc-pick')) return toast('Подожди', 'Моды этой сборки ещё скачиваются', 'warn');
  if (e.target.closest('.pc-pick')) activateProfile(p.id);
  else if (e.target.closest('.pc-play')) {
    if (p.id !== PROF.active && !(await activateProfile(p.id, true))) return;
    go('home'); setTimeout(play, 250);
  } else if (e.target.closest('.pc-folder')) {
    if (p.id !== PROF.active && !(await activateProfile(p.id, true))) return;
    api.open_folder('mods');
  } else if (e.target.closest('.pc-edit')) profileModal(p);
  else if (e.target.closest('.pc-del')) deleteProfileModal(p);
});

function profileJvmModal(p) {
  const card = openModal(`
    <div class="m-head"><div><h2>Профиль JVM</h2><p>${esc(p.name)} · применяется при следующем запуске</p></div>
      <button class="m-x" title="Закрыть">${X_ICON}</button></div>
    <div class="m-form"><label>Режим<select id="pmJvm">
      <option value="standard">Стандартный</option>
      <option value="experimental"${p.jvm_preset === 'experimental' ? ' selected' : ''}>Экспериментальный</option>
    </select></label>
    <p class="muted small">Экспериментальный режим даёт G1 больше времени на уборку памяти за один проход. Сравни плавность в своей сборке.</p></div>
    <div class="m-actions"><span class="flex"></span><button class="btn" id="pmJvmSave">Сохранить</button></div>`);
  $('#pmJvmSave', card).onclick = async e => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      Object.assign(PROF, await api.profile_jvm_preset(p.id, $('#pmJvm', card).value));
      if (button.isConnected) closeModal();
      renderProfiles();
    } catch {
      toast('Не удалось сохранить профиль JVM', '', 'warn');
    } finally { button.disabled = false; }
  };
}

function profileModal(p) {
  const edit = !!p;
  p = p || { name: '', icon: PROF.icons[0], mc: S.version, loader: S.loader };
  const rel = S.data.versions.filter(v => v.type === 'release').map(v => v.id);
  const card = openModal(`
    <div class="m-head"><div class="m-icon ok" id="pmIcon" style="font-size:28px">${esc(p.icon)}</div>
      <div><h2>${edit ? 'Изменить сборку' : 'Новая сборка'}</h2><p>У сборки своя папка модов и их настроек. Миры, скриншоты и ресурспаки — общие со всеми сборками.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-form">
      <label>Название<input id="pmName" maxlength="40" placeholder="Например: Выживание с друзьями" value="${esc(p.name)}"></label>
      <p class="muted small" id="pmDuplicate" role="status" hidden></p>
      <label>Иконка</label><div class="pm-icons">${PROF.icons.map(ic => `<button class="pm-ico${ic === p.icon ? ' on' : ''}" data-ic="${ic}">${ic}</button>`).join('')}</div>
      <div class="pm-row">
        <label>Версия<select id="pmVer">${rel.map(v => `<option${v === p.mc ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Загрузчик<select id="pmLoader"></select></label>
      </div>
    </div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost" id="pmCancel">Отмена</button>
      <button class="btn" id="pmOk">${edit ? 'Сохранить' : 'Создать'}</button></div>`);
  let icon = p.icon;
  $$('.pm-ico', card).forEach(b => b.onclick = () => {
    icon = b.dataset.ic; $$('.pm-ico', card).forEach(x => x.classList.toggle('on', x === b));
    $('#pmIcon').textContent = icon; SFX.select();
  });
  const fillLoaders = () => {
    const mc = $('#pmVer').value, cur = $('#pmLoader').value || p.loader;
    $('#pmLoader').innerHTML = LOADERS.filter(l => avail(l.id, mc)).map(l => `<option value="${l.id}"${l.id === cur ? ' selected' : ''}>${l.name}</option>`).join('');
  };
  fillLoaders();
  $('#pmVer').onchange = fillLoaders;
  $('#pmCancel', card).onclick = closeModal;
  const nameInput = $('#pmName', card), duplicate = $('#pmDuplicate', card);
  const checkName = () => {
    const key = profileNameKey(nameInput.value.trim() || 'Новая сборка');
    const match = PROF.list.find(other => other.id !== p.id && profileNameKey(other.name) === key);
    duplicate.hidden = !match;
    duplicate.textContent = match ? 'Уже есть сборка с таким названием. Добавь версию или назначение, чтобы их различать.' : '';
    return !!match;
  };
  nameInput.addEventListener('input', () => {
    delete $('#pmOk', card).dataset.confirmName;
    checkName();
  });
  checkName();
  $('#pmOk', card).onclick = async e => {
    const data = { id: edit ? p.id : undefined, name: $('#pmName').value.trim() || 'Новая сборка', icon, mc: $('#pmVer').value, loader: $('#pmLoader').value };
    const button = e.currentTarget;
    if (checkName() && button.dataset.confirmName !== profileNameKey(data.name)) {
      button.dataset.confirmName = profileNameKey(data.name);
      duplicate.textContent += ' Если так задумано, нажми ещё раз.';
      nameInput.focus();
      return;
    }
    button.disabled = true;
    try {
      Object.assign(PROF, await api.profile_save(data));
      if (button.isConnected) closeModal();
      if (!edit || data.id === PROF.active) applyProfileSelection();
      renderProfiles(); renderProfPill();
      toast(edit ? 'Сохранено' : 'Сборка создана!', edit ? data.name : `«${data.name}» выбрана — добавь в неё моды`, 'ok', 3500);
    } finally { button.disabled = false; }
  };
  setTimeout(() => { if (nameInput.isConnected) nameInput.focus(); }, 80);
}

function deleteProfileModal(p) {
  const card = openModal(`
    <div class="m-head"><div class="m-icon crash"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></div>
      <div><h2>Удалить «${esc(p.name)}»?</h2><p>Моды и настройки этой сборки уйдут в <b>корзину Windows</b> — оттуда их можно вернуть. Миры, скриншоты и ресурспаки останутся.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost" id="pdNo">Отмена</button><button class="btn danger" id="pdYes">Удалить</button></div>`);
  $('#pdNo', card).onclick = closeModal;
  $('#pdYes', card).onclick = async () => {
    const r = await api.profile_delete(p.id);
    closeModal();
    if (!r.ok) return toast('Не получилось удалить', r.error, 'error');
    Object.assign(PROF, r); applyProfileSelection(); renderProfiles(); renderProfPill();
    toast('Сборка удалена', `«${p.name}» в корзине`, 'info', 3000);
  };
}

/* ------------------------------------------------------------------ поделиться сборкой по коду */
const PACK_ERR = {
  need_login: 'Чтобы делиться сборками, войди в аккаунт на странице «Друзья»',
  pack_empty: 'В папке модов этой сборки пусто — делиться нечем',
  pack_many: 'Слишком много модов — больше 300',
  modrinth: 'Modrinth сейчас не отвечает — попробуй чуть позже',
  pack_read: 'Не получилось прочитать папку модов',
  pack_none: 'Сборки с таким кодом нет — проверь код',
  pack_code: 'Код — это 6 букв и цифр',
  pack_bad: 'Эту сборку не получилось сохранить',
  pack_busy: 'Сейчас уже скачивается другая сборка — подожди',
  rate: 'Слишком часто, подожди немного',
  net: 'Нет связи с сайтом — проверь интернет',
};
const packErr = r => PACK_ERR[r && r.error] || 'Что-то пошло не так, попробуй ещё раз';

async function packShare(p) {
  const card = openModal(`<div class="m-head"><div class="m-icon ok">${SHARE}</div>
      <div><h2>Поделиться «${esc(p.name)}»</h2><p>Собираю моды из папки: что есть на Modrinth — друг скачает оттуда, остальные загружу на наш сайт.</p></div><button class="m-x">${X_ICON}</button></div>
    <div class="pk-wait"><span class="spinner"></span><span class="muted small" id="pkUp"></span></div>`);
  PROF.upCard = card;
  const r = await api.pack_share(p.id);
  PROF.upCard = null;
  if (!card.isConnected) return;
  if (!r.ok) {
    closeModal();
    if (r.error === 'need_login') { toast('Нужен вход', PACK_ERR.need_login, 'warn', 6000); return go('friends'); }
    return toast('Не получилось', packErr(r), 'warn', 5000);
  }
  const miss = r.missing || [];
  card.innerHTML = `<div class="m-head"><div class="m-icon ok">${SHARE}</div>
      <div><h2>Код сборки готов</h2><p>Отправь его другу: в лаунчере на странице «Сборки» → «Ввести код». У него появится такая же сборка — версия, загрузчик и моды.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <button class="pk-code" id="pkCode" title="Скопировать">${esc(r.code)}</button>
    <p class="muted small pk-note">Модов в коде: ${r.count} — у друга будут точно такие же файлы. Код работает 180 дней.</p>
    ${miss.length ? `<div class="pk-miss"><b>Эти не передались (больше 100 МБ или нет связи) — друг поставит их сам (${miss.length}):</b><span>${miss.slice(0, 30).map(esc).join(', ')}${miss.length > 30 ? '…' : ''}</span></div>` : ''}
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Закрыть</button><button class="btn" id="pkCopy">Скопировать код</button></div>`;
  card.querySelector('.m-x').onclick = closeModal;
  $('.m-x2', card).onclick = closeModal;
  const copy = () => navigator.clipboard.writeText(r.code).then(() => { SFX.success(); toast('Код скопирован', r.code, 'ok', 2000); }, () => toast('Не удалось скопировать', '', 'error'));
  $('#pkCopy', card).onclick = copy;
  $('#pkCode', card).onclick = copy;
}

function packCodeModal() {
  const card = openModal(`<div class="m-head"><div class="m-icon ok">🔑</div>
      <div><h2>Сборка по коду</h2><p>Друг поделился сборкой? Введи код — появится такая же сборка, а все моды скачаются сами.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <input class="pk-in" id="pkIn" maxlength="6" spellcheck="false" autocomplete="off" placeholder="КОД">
    <div id="pkInfo"></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn" id="pkFind">Найти</button></div>`);
  const inp = $('#pkIn', card);
  setTimeout(() => inp.focus(), 80);
  inp.oninput = () => { inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  $('.m-x2', card).onclick = closeModal;
  let pack = null;
  const find = async () => {
    if (pack) return install();
    if (!/^[A-Z2-9]{6}$/.test(inp.value)) { inp.classList.remove('shake'); void inp.offsetWidth; inp.classList.add('shake'); return toast('Неверный код', PACK_ERR.pack_code, 'warn'); }
    $('#pkFind', card).disabled = true;
    const r = await api.pack_get(inp.value);
    $('#pkFind', card).disabled = false;
    if (!r.ok) return toast('Не нашёл', packErr(r), 'warn');
    pack = r.pack;
    const hasVer = S.data.versions.some(v => v.id === pack.mc), okLoader = hasVer && (pack.loader === 'vanilla' || avail(pack.loader, pack.mc));
    $('#pkInfo', card).innerHTML = `<div class="pk-prev">
        <div class="pk-ico">${esc(pack.icon || '🎮')}</div>
        <div><b>${esc(pack.name)}</b><span>${esc(LNAME[pack.loader] || pack.loader)} ${esc(pack.mc)} · модов: ${pack.mods.length}${pack.by ? ` · от ${esc(pack.by)}` : ''}</span></div></div>
      ${packTrust(pack.mods)}
      ${hasVer && okLoader ? '' : `<p class="pk-warn">⚠ ${hasVer ? `${esc(LNAME[pack.loader] || pack.loader)} для ${esc(pack.mc)} у тебя сейчас недоступен` : `Версии ${esc(pack.mc)} нет в списке`} — сборка создастся, но может не запуститься.</p>`}
      ${pack.mods.length ? `<div class="pk-list">${pack.mods.slice(0, 80).map(m => `<span>${esc(m.n)}</span>`).join('')}${pack.mods.length > 80 ? `<span>…ещё ${pack.mods.length - 80}</span>` : ''}</div>` : ''}`;
    inp.disabled = true;
    $('#pkFind', card).textContent = 'Установить';
  };
  const install = async () => {
    if (S.state !== 'idle') return toast('Подожди', 'Сначала закрой игру', 'warn');
    $('#pkFind', card).disabled = true;
    const r = await api.pack_install(pack.code);
    if (!r.ok) { $('#pkFind', card).disabled = false; return toast('Не получилось', packErr(r), 'warn'); }
    closeModal();
    Object.assign(PROF, { list: r.list, active: r.active, icons: r.icons });
    PROF.dl = r.total ? { pid: r.pid, done: 0, total: r.total } : null;
    renderProfiles();
    if (!r.total) packDone({ pid: r.pid, name: pack.name, failed: [], nfailed: 0 });
    else toast(`Сборка «${pack.name}» добавлена`, `Качаю моды: ${r.total}. Можно пока заняться другим`, 'ok', 5000);
  };
  $('#pkFind', card).onclick = find;
  inp.onkeydown = e => { if (e.key === 'Enter') find(); };
}

/* предупреждение: свои моды автора кода (не с Modrinth) — это программы, ставить только от того, кому доверяешь */
function packTrust(mods) {
  const n = (mods || []).filter(m => m.x).length;
  return n ? `<p class="pk-warn">${n === 1 ? '⚠ 1 мод загрузил автор кода — его нет на Modrinth, и мы его не проверяли. Ставь, только если доверяешь тому, кто прислал код.' : `⚠ ${n} модов загрузил автор кода — их нет на Modrinth, и мы их не проверяли. Ставь, только если доверяешь тому, кто прислал код.`}</p>` : '';
}

H.pack_up = d => {  // загрузка своих модов при создании кода
  const el = PROF.upCard && $('#pkUp', PROF.upCard);
  if (el) el.textContent = d.total ? `Загружаю свои моды: ${Math.min(d.done + 1, d.total)} из ${d.total}${d.name ? ' — ' + d.name : ''}` : '';
};

H.pack_progress = d => {
  PROF.dl = { pid: d.pid, done: d.done, total: d.total };
  const card = $(`.prof-card[data-id="${d.pid}"] .pc-dl`);
  if (card) {
    card.querySelector('span').textContent = `Качаю моды: ${d.done} из ${d.total}`;
    card.querySelector('i').style.width = (d.total ? Math.round(d.done / d.total * 100) : 0) + '%';
  } else if ($('#page-profiles').classList.contains('active')) renderProfiles();
};
function packDone(d) {
  PROF.lastPack = d;
  PROF.dl = null;
  if ($('#page-profiles').classList.contains('active')) renderProfiles();
  const after = PROF.after;
  if (after && after.pid === d.pid) {  // ставили сборку, чтобы зайти в мир друга
    PROF.after = null;
    if (d.nfailed) return toast('Не все моды скачались', `Не скачалось: ${d.nfailed}. Прими приглашение ещё раз, чтобы повторить установку.`, 'warn', 7000);
    return after.fn();
  }
  if (d.nfailed) toast(`Сборка «${d.name}» готова не полностью`, `Не скачалось модов: ${d.nfailed}. ${d.failed.slice(0, 5).join(', ')}`, 'warn', 9000);
  else { SFX.success(); toast(`Сборка «${d.name}» готова 🎉`, 'Выбери её на странице «Сборки» и играй', 'ok', 6000); }
}
H.pack_done = packDone;
$('#profCode').onclick = packCodeModal;

document.addEventListener('page', e => { if (e.detail === 'profiles') renderProfiles(); });
document.addEventListener('data', () => { if (PROF.active !== 'main') applyProfileSelection(); });
$('#profNew').onclick = () => profileModal();
$('#profPill').onclick = () => go('profiles');
