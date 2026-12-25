'use strict';
/* Скины: свой скин без лицензии + 3D-превью (skinview3d) + голова на аватарке. */
const SKIN = { cur: null, viewer: null, libPromise: null };
const STEVE = 'https://mc-heads.net/skin/MHF_Steve';

function loadSkinview() {
  if (window.skinview3d) return Promise.resolve();
  if (!SKIN.libPromise) SKIN.libPromise = new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/skinview3d@3.1.0/bundles/skinview3d.bundle.js';
    s.onload = ok; s.onerror = () => { SKIN.libPromise = null; fail(new Error('нет интернета')); };
    document.head.appendChild(s);
  });
  return SKIN.libPromise;
}

/* голова 8×8 + слой шапки из картинки скина → аватарка */
function headFromSkin(url) {
  return new Promise(ok => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
      g.drawImage(img, 8, 8, 8, 8, 0, 0, 64, 64);
      if (img.height >= 32) g.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
      ok(c.toDataURL());
    };
    img.onerror = () => ok(null);
    img.src = url;
  });
}

async function refreshAvatar() {
  const img = $('#avatar');
  if (SKIN.cur && SKIN.cur.url) {
    const head = await headFromSkin(SKIN.cur.url);
    if (head) { img.src = head; return true; }
  }
  return false;
}

async function loadSkin() {
  try { SKIN.cur = await api.skin_get(); } catch { SKIN.cur = null; }
  await refreshAvatar();
}

function skinModal() {
  const cur = SKIN.cur;
  const card = openModal(`
    <div class="m-head"><div class="m-icon ok"><svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg></div>
      <div><h2>Скин</h2><p>Твой скин будет виден тебе в игре. Другие игроки увидят его на серверах, которые сами подгружают скины (например, с плагином SkinsRestorer).</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="sk-body">
      <div class="sk-stage"><canvas id="skCanvas" width="250" height="320"></canvas><div class="sk-hint" id="skHint">Загружаю 3D…</div></div>
      <div class="sk-side">
        <button class="btn sk-wide" id="skUpload"><svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>Загрузить PNG</button>
        <div class="sk-label">Скин игрока по нику</div>
        <div class="field"><input id="skNick" placeholder="например, Dream" maxlength="16" spellcheck="false"><button class="btn ghost" id="skFetch">Взять</button></div>
        <div class="sk-label">Модель</div>
        <div class="sk-models">
          <button class="sk-model${!cur || cur.model !== 'slim' ? ' on' : ''}" data-m="classic"><b>Стив</b><span>широкие руки</span></button>
          <button class="sk-model${cur && cur.model === 'slim' ? ' on' : ''}" data-m="slim"><b>Алекс</b><span>тонкие руки</span></button>
        </div>
        <button class="linkbtn" id="skReset"${cur ? '' : ' disabled'}>Вернуть стандартный скин</button>
        <p class="sk-note">Подойдёт любой скин 64×64 — например, с сайтов namemc.com или minecraftskins.com.</p>
      </div>
    </div>`);
  const canvas = $('#skCanvas', card), hint = $('#skHint', card);
  const active = () => $('#modal').classList.contains('open') && $('#skCanvas', card) === canvas;
  card.addEventListener('modalhide', () => {
    if (SKIN.viewer?.canvas !== canvas) return;
    const viewer = SKIN.viewer;
    SKIN.viewer = null;
    viewer.dispose();
  }, { once: true });
  const show = async () => {
    try {
      await loadSkinview();
      if (!active()) return;
      const url = SKIN.cur ? SKIN.cur.url : STEVE, model = SKIN.cur && SKIN.cur.model === 'slim' ? 'slim' : 'default';
      if (SKIN.viewer?.canvas !== canvas) {
        SKIN.viewer?.dispose();
        SKIN.viewer = new skinview3d.SkinViewer({ canvas, width: 250, height: 320 });
        SKIN.viewer.animation = new skinview3d.WalkingAnimation();
        SKIN.viewer.animation.speed = .8;
        SKIN.viewer.autoRotate = true; SKIN.viewer.autoRotateSpeed = .7;
        SKIN.viewer.zoom = .85;
        SKIN.viewer.fov = 50;
      }
      await SKIN.viewer.loadSkin(url, { model });
      if (active()) hint.textContent = SKIN.cur ? '' : 'Сейчас стандартный скин';
    } catch (e) { if (active()) hint.textContent = '3D-превью не загрузилось: ' + e.message; }
  };
  const after = async r => {
    if (!r || r.cancel) return;
    if (!r.ok) return toast('Не получилось', r.error, 'error');
    SKIN.cur = { url: r.url, model: r.model };
    $$('.sk-model', card).forEach(b => b.classList.toggle('on', b.dataset.m === r.model));
    $('#skReset').disabled = false;
    await refreshAvatar(); await show();
    const a = $('#avatar'); a.classList.remove('bump'); void a.offsetWidth; a.classList.add('bump');
    SFX.success();
    toast('Скин установлен!', r.name ? `Скин игрока ${r.name}` : 'Он появится в игре при следующем запуске', 'ok', 3500);
  };
  $('#skUpload', card).onclick = async () => after(await api.skin_upload());
  const fetchNick = async () => {
    const n = $('#skNick').value.trim();
    if (!/^[A-Za-z0-9_]{2,16}$/.test(n)) return toast('Неверный ник', 'Латиница, цифры и _', 'error');
    $('#skFetch').textContent = '…';
    after(await api.skin_from_nick(n));
    $('#skFetch').textContent = 'Взять';
  };
  $('#skFetch', card).onclick = fetchNick;
  $('#skNick').onkeydown = e => { if (e.key === 'Enter') fetchNick(); };
  $$('.sk-model', card).forEach(b => b.onclick = async () => {
    if (!SKIN.cur) return toast('Сначала выбери скин', 'Модель можно поменять у своего скина', 'info');
    SKIN.cur = await api.skin_set_model(b.dataset.m);
    $$('.sk-model', card).forEach(x => x.classList.toggle('on', x === b));
    SFX.select(); show();
  });
  $('#skReset', card).onclick = async () => {
    await api.skin_reset(); SKIN.cur = null;
    $('#skReset').disabled = true;
    updAvatar(); show();
    toast('Стандартный скин', 'В игре будет обычный Стив/Алекс', 'info', 2500);
  };
  show();
}

$('.avatar-wrap').onclick = skinModal;
$('.avatar-wrap').title = 'Сменить скин';
