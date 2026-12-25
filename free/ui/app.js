'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
/* Перерисовать блок, только если его содержимое правда изменилось. Вкладки рисуются при входе и ещё раз, когда
   придут данные, — одинаковый HTML больше не пересобирается (текст не мигает и не прыгает, картинки не грузятся заново).
   Если блок поменяли в обход (например, полоску загрузки — на месте), сравнение это заметит и перерисует как раньше. */
function setHTML(el, html) {
  if (!el) return false;
  if (el.__html === html && el.__dom === el.innerHTML) return false;
  el.innerHTML = html;
  el.__html = html;
  el.__dom = el.innerHTML;
  return true;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ================================================================ иконки и сборки */
const ICON = {
  vanilla: '<svg viewBox="0 0 24 24"><path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="m3 7 9 5 9-5M12 12v10"/></svg>',
  fabric: '<svg viewBox="0 0 24 24"><path d="M3 7c3-3 6 3 9 0s6 3 9 0M3 12c3-3 6 3 9 0s6 3 9 0M3 17c3-3 6 3 9 0s6 3 9 0"/></svg>',
  forge: '<svg viewBox="0 0 24 24"><path d="M3 6h13c0 2.8 2.2 4 5 4v1h-6l-2 3v2.5h3V20H6v-3.5h3V14l-2-3H3z"/></svg>',
  optifine: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  'forge-optifine': '<svg viewBox="0 0 24 24"><path d="M2 8h9c0 2 1.5 3 3.5 3v1h-4l-1.5 2v2H11v3H4v-3h2v-2l-1.5-2H2z"/><path d="m18 2-4 7h3.5l-1 6L21 8h-3.5z"/></svg>',
};
const CHECK = '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>';
const LOADERS = [
  { id: 'vanilla', name: 'Vanilla', desc: 'Чистая игра, как задумали Mojang', c1: '#22c55e', c2: '#14b8a6' },
  { id: 'fabric', name: 'Fabric', desc: 'Лёгкие и быстрые современные моды', c1: '#e8b86d', c2: '#f472b6' },
  { id: 'forge', name: 'Forge', desc: 'Классика: тысячи больших модов', c1: '#f97316', c2: '#ef4444' },
  { id: 'optifine', name: 'OptiFine', desc: 'Больше FPS, шейдеры, зум', c1: '#38bdf8', c2: '#818cf8' },
  { id: 'forge-optifine', name: 'Forge + OptiFine', desc: 'Моды вместе с шейдерами', c1: '#fb923c', c2: '#38bdf8' },
];
const LNAME = Object.fromEntries(LOADERS.map(l => [l.id, l.name]));
const PHRASES = [
  'Играй в любую версию от 1.12.1 до самой новой',
  'Fabric, Forge и OptiFine — в один клик',
  'Без аккаунта: просто придумай ник',
  'Java скачается сама — ничего настраивать не нужно',
  'Шейдеры, моды и ресурспаки — всё под рукой',
];

/* ================================================================ состояние */
const S = {
  settings: {}, ramMax: 8192, ramTotal: 8192,
  data: { versions: [], fabric: [], forge: {}, optifine: {}, installed: [], latest: {} },
  version: null, loader: 'vanilla', state: 'idle', errors: 0, games: [],
};
let api = null;

/* ================================================================ мелкие помощники */
function toast(title, text = '', type = 'ok', ms, action) {
  const splash = $('#splash');
  if (splash.classList.contains('splash-boot') && !splash.classList.contains('startup-complete')) {
    splash.addEventListener('mogg:splash-dismissed', () => {
      setTimeout(() => toast(title, text, type, ms, action), 650);
    }, { once: true });
    return;
  }
  ms = ms || (type === 'error' ? 9000 : 4200);
  // такое же уведомление уже на экране — не плодим копии, а просто убираем старое
  [...$('#toasts').children].forEach(t => {
    if ($('h5', t)?.textContent === title && $('p', t)?.textContent === text) t.remove();
  });
  const icon = { ok: '✓', error: '!', warn: '!', info: 'i' }[type] || 'i';
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<div class="ti">${icon}</div><div><h5></h5><p></p></div><span class="tbar" style="animation-duration:${ms}ms"></span>`;
  $('h5', el).textContent = title;
  $('p', el).textContent = text;
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400); };
  el.onclick = close;
  if (action) {  // кнопка в уведомлении: например, «Зайти» в мир друга
    const b = document.createElement('button');
    b.className = 'btn sm toast-act';
    b.textContent = action.label;
    b.onclick = e => { e.stopPropagation(); close(); action.fn(); };
    $('div:nth-child(2)', el).append(b);
  }
  setTimeout(close, ms);
  $('#toasts').appendChild(el);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
  if (typeof SFX !== 'undefined') (type === 'error' ? SFX.error : type === 'warn' ? SFX.notify : null)?.();
}

function countUp(el, to, dur = 1100) {
  const from = parseFloat(el.textContent) || 0, t0 = performance.now();
  if (from === to) {
    el.textContent = to;
    return;
  }
  const step = t => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 4);
    el.textContent = Math.round(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function ripple(btn, ev) {
  const r = btn.getBoundingClientRect(), d = Math.max(r.width, r.height);
  const s = document.createElement('span');
  s.className = 'ripple';
  s.style.cssText = `width:${d}px;height:${d}px;left:${ev.clientX - r.left - d / 2}px;top:${ev.clientY - r.top - d / 2}px`;
  btn.appendChild(s);
  setTimeout(() => s.remove(), 700);
}

const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ================================================================ пиксельные текстуры блока */
function texture(kind, seed) {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const g = c.getContext('2d');
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const grass = ['#5f9e3b', '#6cae45', '#57923a', '#7cbf4f', '#4e8533', '#68a840'];
  const dirt = ['#7b5537', '#8c6243', '#6b4a2f', '#966b4b', '#5f412a', '#86603f'];
  const edge = Array.from({ length: 16 }, () => 3 + (rnd() < .45 ? 1 : 0) + (rnd() < .15 ? 1 : 0));
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    let pal = dirt;
    if (kind === 'top') pal = grass;
    else if (kind === 'side' && y < edge[x]) pal = grass;
    g.fillStyle = pal[Math.floor(rnd() * pal.length)];
    g.fillRect(x, y, 1, 1);
  }
  return c.toDataURL();
}
function paintCubes() {
  const top = texture('top', 7), side = texture('side', 13), bottom = texture('dirt', 29);
  $$('.cube3d').forEach(cube => {
    $$('.f', cube).forEach(f => {
      const url = f.classList.contains('top') ? top : f.classList.contains('bottom') ? bottom : side;
      f.style.backgroundImage = `url(${url})`;
    });
  });
}

/* ================================================================ фон: плавающие пиксели */
function startFx() {
  const cv = $('#fx'), g = cv.getContext('2d');
  const splash = $('#splash');
  let W, H, dpr, mx = 0, my = 0;
  const nominalFrame = 1000 / 60;
  // Follow display vsync. A second 120 Hz clock skips unevenly on 144/165 Hz.
  let previousFrame = 0;
  const resize = () => {
    dpr = Math.min(1.5, window.devicePixelRatio || 1, Math.sqrt(1_500_000 / Math.max(1, innerWidth * innerHeight)));
    W = cv.width = Math.round(innerWidth * dpr);
    H = cv.height = Math.round(innerHeight * dpr);
  };
  resize(); addEventListener('resize', resize);
  addEventListener('mousemove', e => {
    if (innerWidth > 0 && innerHeight > 0) { mx = e.clientX / innerWidth - .5 || 0; my = e.clientY / innerHeight - .5 || 0; }
  });
  const P = Array.from({ length: 70 }, () => spawn(true));
  function spawn(any) {
    const z = Math.random();
    return { x: Math.random() * innerWidth, y: any ? Math.random() * innerHeight : innerHeight + 20, z,
      s: 2 + z * 6, v: .15 + z * .55, w: Math.random() * 6.28, ws: .004 + Math.random() * .01, a: .15 + z * .55, r: Math.random() * 6.28 };
  }
  let appearance, accent = '#22c55e';
  const sprites = new Map();
  function drawPixel(size, color, glow) {
    if (!glow) {
      g.fillStyle = color;
      g.fillRect(-size / 2, -size / 2, size, size);
      return;
    }
    const key = color + '|' + glow;
    let sprite = sprites.get(key);
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = sprite.height = 48;
      const ink = sprite.getContext('2d');
      const halo = ink.createRadialGradient(24, 24, 3, 24, 24, 24);
      halo.addColorStop(0, glow);
      halo.addColorStop(1, 'transparent');
      ink.globalAlpha = .62;
      ink.fillStyle = halo;
      ink.fillRect(0, 0, 48, 48);
      ink.globalAlpha = 1;
      ink.fillStyle = color;
      ink.fillRect(18, 18, 12, 12);
      sprites.set(key, sprite);
    }
    g.drawImage(sprite, -size * 2, -size * 2, size * 4, size * 4);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const cls = document.body.classList;
    const theme = document.body.dataset.theme || 'auto';
    const startupComplete = splash.classList.contains('splash-boot')
      ? splash.classList.contains('startup-complete')
      : splash.classList.contains('gone');
    if (document.hidden || cls.contains('playing') || cls.contains('mogg-mini') || cls.contains('reading-news') || !startupComplete ||
        (cls.contains('invite-edition') && theme === 'auto')) {
      previousFrame = 0;
      return;
    }
    const elapsed = previousFrame ? Math.min(3, (now - previousFrame) / nominalFrame) : 1;
    previousFrame = now;
    const lite = cls.contains('lite');
    const currentAppearance = theme === 'auto' ? document.body.dataset.loader : theme;
    if (appearance !== currentAppearance) {
      appearance = currentAppearance;
      accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || accent;
    }
    const speed = theme === 'nether' ? 1.8 : theme === 'end' ? .45 : theme === 'ocean' ? 1.1 : 1;
    const tm = now / 1000;
    g.clearRect(0, 0, W, H);
    const count = lite ? 25 : P.length;
    for (let i = 0; i < count; i++) {
      const p = P[i];
      p.y -= p.v * speed * elapsed; p.w += p.ws * (theme === 'ocean' ? 2.5 : 1) * elapsed; p.r += .004 * elapsed;
      if (p.y < -20) Object.assign(p, spawn(false));
      const sway = theme === 'end' ? Math.sin(p.w * .7) * 40 : Math.sin(p.w) * (theme === 'ocean' ? 10 : 18);
      const x = (p.x + sway - mx * 40 * p.z) * dpr, y = (p.y - my * 30 * p.z) * dpr, s = p.s * dpr;
      const fade = p.y < 80 ? Math.max(0, p.y / 80) : 1;
      g.save(); g.translate(x, y);
      if (theme === 'nether') {                      // угли: тёплые, мерцают и гаснут к верху
        const flick = .55 + .45 * Math.sin(tm * 9 + p.w * 5);
        g.globalAlpha = p.a * fade * flick * Math.min(1, p.y / (innerHeight * .6));
        const color = p.z > .66 ? '#fde047' : p.z > .33 ? '#fb923c' : '#dc2626';
        g.rotate(p.r); drawPixel(s / 1.5, color, lite ? null : '#f97316');
      } else if (theme === 'ocean') {                // пузырьки: светлые колечки
        g.globalAlpha = p.a * fade * .8;
        g.strokeStyle = p.z > .5 ? '#a5f3fc' : '#7dd3fc'; g.lineWidth = Math.max(1, dpr * .9);
        g.beginPath(); g.arc(0, 0, s * .7, 0, 6.283); g.stroke();
        g.globalAlpha *= .6; g.fillStyle = '#fff'; g.fillRect(-s * .3, -s * .35, s * .2, s * .2);
      } else if (theme === 'end' || theme === 'forest') {  // искры Края / светлячки
        const tw = .35 + .65 * Math.abs(Math.sin(tm * (theme === 'end' ? 2.2 : 1.3) + p.w * 3));
        g.globalAlpha = p.a * fade * tw;
        const color = theme === 'end' ? (p.z > .5 ? '#e9d5ff' : '#a855f7') : (p.z > .5 ? '#ecfccb' : '#a3e635');
        g.rotate(p.r); drawPixel(s / 1.25, color, lite ? null : theme === 'end' ? '#c084fc' : '#bef264');
      } else {
        g.rotate(p.r);
        g.globalAlpha = p.a * fade;
        drawPixel(s, p.z > .7 ? accent : (p.z > .4 ? '#ffffff' : '#7d8597'), p.z > .7 && !lite ? accent : null);
      }
      g.restore();
    }
  }
  requestAnimationFrame(frame);
}

/* ================================================================ заголовок и печатающийся текст */
function splitTitle() {
  const renderAsLine = $('#splash').classList.contains('splash-boot');
  let i = 0;
  $$('#heroTitle .line').forEach(line => {
    if (renderAsLine) {
      line.textContent = line.dataset.text;
      return;
    }
    line.innerHTML = '';
    [...line.dataset.text].forEach(ch => {
      const s = document.createElement('span');
      s.className = 'ch'; s.textContent = ch;
      s.style.animationDelay = `${.15 + i++ * .055}s${line.classList.contains('grad') ? ', 0s' : ''}`;
      line.appendChild(s);
    });
  });
}
async function typer() {
  const el = $('#typer');
  for (let i = 0; ; i = (i + 1) % PHRASES.length) {
    for (const ch of I18N.tr(PHRASES[i])) { el.textContent += ch; await sleep(32 + Math.random() * 40); }
    await sleep(2600);
    while (el.textContent) { el.textContent = el.textContent.slice(0, -1); await sleep(14); }
    await sleep(350);
  }
}

/* ================================================================ навигация */
function go(page) {
  $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  const btn = $(`#nav button[data-page="${page}"]`);
  $('#navPill').style.top = btn.offsetTop + 'px';
  $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
  if (page === 'console') { S.errors = 0; updBadge(); renderLog(); const t = $('#terminal'); t.scrollTop = t.scrollHeight; }
  document.dispatchEvent(new CustomEvent('page', { detail: page }));
}
// на невысоком окне кнопки меню меньше (style.css) — подсветка должна остаться под активной кнопкой
window.addEventListener('resize', () => { const b = $('#nav button.active'); if (b) $('#navPill').style.top = b.offsetTop + 'px'; });

/* ================================================================ сборки */
function avail(loader, mc) {
  const d = S.data;
  switch (loader) {
    case 'vanilla': return true;
    case 'fabric': return d.fabric.includes(mc);
    case 'forge': return !!d.forge[mc];
    case 'optifine': return !!d.optifine[mc];
    case 'forge-optifine': return !!d.forge[mc] && !!d.optifine[mc];
  }
}
function loaderMeta(l, mc) {
  const d = S.data;
  if (!avail(l, mc)) return `Нет для ${mc}`;
  switch (l) {
    case 'vanilla': return `Minecraft ${mc}`;
    case 'fabric': return 'Fabric Loader + API';
    case 'forge': return `Forge ${d.forge[mc]}`;
    case 'optifine': return d.optifine[mc].name.replace(/^OptiFine_[\d.]+_/, '').replace(/_/g, ' ') + (d.optifine[mc].preview ? ' (preview)' : '');
    case 'forge-optifine': return `Forge ${d.optifine[mc].forge || d.forge[mc]}`;
  }
}
function renderLoaders(animate = false) {
  const box = $('#loaders'), mc = S.version;
  if (animate || !box.children.length) {
    box.innerHTML = '';
    LOADERS.forEach((l, i) => {
      const b = document.createElement('button');
      b.className = 'loader-card';
      b.dataset.id = l.id;
      b.style.setProperty('--c1', l.c1); b.style.setProperty('--c2', l.c2);
      b.style.animationDelay = `${.1 + i * .07}s`;
      b.innerHTML = `<span class="lc-check">${CHECK}</span><div class="lc-icon">${ICON[l.id]}</div>
        <div class="lc-name">${l.name}</div><div class="lc-desc">${l.desc}</div><div class="lc-meta"><i></i><span></span></div>`;
      b.onclick = () => selectLoader(l.id, true);
      b.onmousemove = e => {
        const r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        b.style.setProperty('--ty', `${(x - .5) * 14}deg`); b.style.setProperty('--tx', `${(.5 - y) * 14}deg`);
        b.style.setProperty('--mx', `${x * 100}%`); b.style.setProperty('--my', `${y * 100}%`);
      };
      b.onmouseleave = () => { b.style.setProperty('--tx', '0deg'); b.style.setProperty('--ty', '0deg'); };
      box.appendChild(b);
    });
  }
  $$('.loader-card', box).forEach(b => {
    const id = b.dataset.id, ok = mc ? avail(id, mc) : true;
    b.classList.toggle('off', !ok);
    b.classList.toggle('sel', id === S.loader);
    const meta = $('.lc-meta span', b), label = mc ? loaderMeta(id, mc) : '…';
    if (meta.textContent !== label) meta.textContent = label;
    b.title = ok ? '' : `${LNAME[id]} не выходил для ${mc}`;
  });
}
function selectLoader(id, user) {
  if (S.state !== 'idle') return toast('Подожди', 'Сейчас идёт запуск — сборку сменить нельзя', 'warn');
  if (S.version && !avail(id, S.version)) {
    if (user) toast(`${LNAME[id]} недоступен`, `Для версии ${S.version} нет ${LNAME[id]}. Выбери другую версию.`, 'warn');
    return;
  }
  S.loader = id;
  document.body.dataset.loader = id;
  renderLoaders();
  updPlay();
  $('#vtag').textContent = LNAME[id];
  if (user) saveSelection();
}

/* ================================================================ выбор версии */
function visibleVersions() {
  return S.data.versions.filter(v => v.type === 'release' || (S.settings.show_snapshots && v.type === 'snapshot'));
}
function groupOf(v) {
  if (v.type === 'snapshot') return 'Снапшоты';
  const p = v.id.split('.');
  return p[0] === '1' ? `${p[0]}.${p[1]}` : `${p[0]}.${p[1] || 0}`;
}
function renderVersions() {
  const q = $('#vsearch').value.trim().toLowerCase(), list = $('#vlist');
  const vs = visibleVersions().filter(v => !q || v.id.toLowerCase().includes(q));
  const rows = document.createDocumentFragment();
  if (!list.dataset.scrollReady) {
    list.dataset.scrollReady = '1';
    let timer;
    function settled() {
      clearTimeout(timer);
      list.classList.remove('vscroll');
    }
    function moving() {
      if (!list.classList.contains('vscroll')) list.classList.add('vscroll');
      clearTimeout(timer);
      timer = setTimeout(settled, 135);
    }
    list.addEventListener('wheel', moving, {passive: true});
    list.addEventListener('scroll', moving, {passive: true});
    list.addEventListener('scrollend', settled);
  }
  if (!vs.length) { list.innerHTML = '<div class="vempty">Ничего не нашлось 🤷</div>'; return; }
  let last = null, group;
  for (const v of vs) {
    const g = groupOf(v);
    if (g !== last) {
      last = g;
      const h = document.createElement('div'); h.className = 'vgroup'; h.textContent = g === 'Снапшоты' ? g : 'MINECRAFT ' + g;
      group = document.createElement('div');
      group.appendChild(h);
      rows.appendChild(group);
    }
    const b = document.createElement('button');
    b.className = 'vitem' + (v.id === S.version ? ' cur' : '');
    const dots = ['fabric', 'forge', 'optifine'].filter(l => avail(l, v.id)).map(l => `<i class="dot ${l}"></i>`).join('');
    const isInst = S.data.installed.some(x => x === v.id || x.endsWith('-' + v.id) || x.startsWith(v.id + '-'));
    b.innerHTML = `<span class="vid">${v.id}</span>${v.type === 'snapshot' ? '<span class="snap">SNAPSHOT</span>' : ''}
      <span class="dots">${dots}</span><span class="vdate">${v.date.split('-').reverse().join('.')}</span><i class="ok">${isInst ? '✓' : ''}</i>`;
    b.onclick = () => { selectVersion(v.id, true); $('#vpick').classList.remove('open'); };
    group.appendChild(b);
  }
  list.replaceChildren(rows);
}
function selectVersion(id, user) {
  if (S.state !== 'idle' && user) return toast('Подожди', 'Сейчас идёт запуск', 'warn');
  S.version = id;
  $('#vname').textContent = id;
  if (!avail(S.loader, id)) {
    const was = S.loader;
    selectLoader('vanilla');
    if (user) toast('Сборка сменилась на Vanilla', `${LNAME[was]} нет для ${id}`, 'info');
  }
  renderLoaders();
  updPlay();
  if (user) saveSelection();
}

/* ================================================================ кнопка ИГРАТЬ */
function updPlay() {
  const p = $('#play');
  p.classList.toggle('loading', S.state === 'loading');
  p.classList.remove('running');
  $('#stop').classList.remove('show');
  if (S.state === 'idle') {
    p.classList.remove('indet');
    $('#pfill').style.width = '0';
    $('#ptext').textContent = 'ИГРАТЬ';
    $('#psub').textContent = S.version ? `${S.version} · ${LNAME[S.loader]}` + (S.games.length ? ` · открыто: ${S.games.length}` : '') : 'загрузка…';
    $('#pstatus').classList.remove('show');
  }
}
/* скорость и примерное время до конца загрузки: «· 8,4 МБ/с · ещё ~2 мин» (первые 2 с — пока не ясно, молчим) */
const DL = { stage: null };
function dlInfo(p) {
  const now = Date.now();
  if (DL.stage !== p.stage || p.done < (DL.d0 || 0)) Object.assign(DL, { stage: p.stage, t0: now, d0: p.done, tb: now, bb: p.bytes || 0, speed: 0 });
  if (typeof p.bytes === 'number' && now - DL.tb >= 700) {  // скорость — по скачанным байтам, сглаженно
    const s = (p.bytes - DL.bb) / ((now - DL.tb) / 1000);
    DL.speed = DL.speed ? DL.speed * 0.6 + s * 0.4 : s;
    DL.tb = now; DL.bb = p.bytes;
  }
  const el = (now - DL.t0) / 1000, got = p.done - DL.d0;
  if (el < 2 || got <= 0 || p.done >= p.total) return '';
  const left = (p.total - p.done) * el / got;  // оставшееся время — по тому, как быстро идут файлы этого этапа
  const sp = DL.speed > 20000 ? ` · ${(DL.speed / 1048576).toLocaleString('ru', { maximumFractionDigits: 1 })} МБ/с` : '';
  const t = left < 60 ? `ещё ~${Math.max(1, Math.round(left / 5) * 5)} с` : `ещё ~${Math.round(left / 60)} мин`;
  return `${sp} · ${t}`;
}
function setStatus(text) {
  const el = $('#pstatus'); el.textContent = text; el.classList.add('show');
}
async function play(ev) {
  if (ev) ripple($('#play'), ev);
  if (S.state !== 'idle') return;
  const nick = gameNickname();
  if (!NICK_RE.test(nick)) {
    const p = $('.player'); p.classList.remove('shake'); void p.offsetWidth; p.classList.add('shake');
    $('#nick').focus();
    return toast('Неверный ник', 'От 3 до 30 символов: английские буквы, цифры и _', 'error', 5000);
  }
  if (!S.version) return toast('Выбери версию', '', 'warn');
  longNickWarn(nick);
  if (S.games.some(g => g.nick.toLowerCase() === nick.toLowerCase()))
    toast('Этот ник уже в игре', 'На одном сервере два одинаковых ника выкинут друг друга. Для второго окна лучше взять другой ник.', 'warn', 6500);
  await startGame(nick, false);
}

let microsoftAccount = {};
const gameNickname = () => microsoftAccount.active && microsoftAccount.name
  ? microsoftAccount.name : $('#nick').value.trim();

function renderMicrosoftAccount(status) {
  microsoftAccount = status;
  const available = !!status.available;
  $('#microsoftCard').style.display = available ? '' : 'none';
  const linked = available && !!status.name;
  const active = linked && status.active;
  $('#nick').style.display = active ? 'none' : '';
  $('#microsoftPlayer').style.display = active ? '' : 'none';
  $('#microsoftPlayer').textContent = active ? status.name : '';
  if (!available) return;
  $('#microsoftStatus').textContent = status.message || (linked
    ? `${status.name} · ${active ? 'лицензионный запуск' : 'запуск по обычному нику'}`
    : 'Вход откроется в браузере Microsoft. Нужна лицензия Minecraft: Java Edition.');
  $('#microsoftSignIn').textContent = status.busy ? 'Отменить вход' : linked ? 'Сменить аккаунт' : 'Войти через Microsoft';
  $('#microsoftUse').textContent = active ? 'Использовать обычный ник' : 'Использовать Microsoft';
  $('#microsoftUse').style.display = linked && !status.busy ? '' : 'none';
  $('#microsoftDisconnect').style.display = linked && !status.busy ? '' : 'none';
}

async function setupMicrosoftAccount() {
  if (!api.microsoft_status) return;
  try { renderMicrosoftAccount(await api.microsoft_status()); }
  catch { return; }
  if (!microsoftAccount.available) return;
  $('#microsoftSignIn').onclick = async () => {
    try {
      if (microsoftAccount.busy) return renderMicrosoftAccount(await api.microsoft_cancel());
      const start = await api.microsoft_sign_in();
      renderMicrosoftAccount(start);
      if (!start.busy) return;
      let next;
      do {
        await new Promise(resolve => setTimeout(resolve, 750));
        next = await api.microsoft_status();
        renderMicrosoftAccount(next);
      } while (next.busy);
    } catch { toast('Не удалось подключить Microsoft', '', 'warn'); }
  };
  $('#microsoftUse').onclick = async () => renderMicrosoftAccount(await api.microsoft_use(!microsoftAccount.active));
  $('#microsoftDisconnect').onclick = async () => renderMicrosoftAccount(await api.microsoft_disconnect());
}

let farmNoticeSeen = false;
async function startGame(nick, force, server, ignoreMemory = false, normalOnce) {
  if (S.state !== 'idle') return;
  if (S.settings.farm === true && !farmNoticeSeen && normalOnce === undefined) {
    const card = openModal(`<div class="m-head"><div><h2>Включён фарм-режим</h2>
      <p>Фарм снижает качество графики, ограничивает FPS и выделяет игре 512 МБ памяти.</p></div>
      <button class="m-x" aria-label="Закрыть">${X_ICON}</button></div>
      <div class="m-actions"><button class="btn ghost" id="mFarmPlay">Запустить с фармом</button>
      <button class="btn" id="mNormalPlay">Обычный запуск один раз</button></div>`);
    for (const [id, ordinary] of [['#mFarmPlay', false], ['#mNormalPlay', true]]) {
      $(id, card).onclick = () => { closeModal(); startGame(nick, force, server, ignoreMemory, ordinary); };
    }
    return;
  }
  SFX.launch();
  S.server = server || null;
  S.state = 'loading'; updPlay();
  $('#ptext').textContent = 'ЗАПУСК…'; $('#psub').textContent = server ? `→ ${server}` : 'подготовка';
  $('#play').classList.add('indet');
  setStatus(force ? 'Запускаю…' : 'Проверяю моды…');
  let r;
  try { r = await api.play(nick, S.version, S.loader, !!force, S.server, ignoreMemory, normalOnce === true); }
  catch { r = { error: 'Не удалось связаться с лаунчером. Попробуй ещё раз.' }; }
  if (r.ok) {
    if (S.settings.farm === true && normalOnce !== true) farmNoticeSeen = true;
    return;
  }
  S.state = 'idle'; updPlay();
  if (r.conflict) conflictModal(r.conflict, nick, server, normalOnce);
  else if (r.memory_warning) memoryWarningModal(r.memory_warning, nick, force, server, normalOnce);
  else if (r.need_profile) busyProfileModal(r.error);
  else toast('Не получилось', r.error, 'error');
}

/* ================================================================ модальные окна */
const X_ICON = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function openModal(html, cls = '') {
  const m = $('#modal'), card = $('#modalCard');
  if (m.classList.contains('open')) card.dispatchEvent(new Event('modalhide'));
  if (card.dataset.base === undefined) card.dataset.base = card.className;
  card.className = card.dataset.base + (cls ? ' ' + cls : '');  // особый размер окна (например, выбор экрана)
  document.body.classList.toggle('reading-news', card.classList.contains('news-modal'));
  card.innerHTML = html;
  if (!m.classList.contains('open')) SFX.open();
  m.classList.add('open');
  m.dataset.opened = Date.now();  // защита от двойного клика: второй клик не должен сразу закрыть окно
  $$('.m-x', m).forEach(b => b.onclick = closeModal);
  return $('#modalCard');
}
function closeModal() {
  const m = $('#modal');
  if (m.classList.contains('open')) {
    $('#modalCard').dispatchEvent(new Event('modalhide'));
    SFX.close();
  }
  m.classList.remove('open');
  document.body.classList.remove('reading-news');
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function memoryWarningModal(memory, nick, force, server, normalOnce) {
  const available = esc(memory.available), heap = esc(memory.heap), suggested = esc(memory.suggested);
  const copy = {
    ru: ['Мало доступной памяти', `Свободно ${available} МБ, Java запрашивает до ${heap} МБ.`, `Попробуй выделить игре ${suggested} МБ.`, 'Проверь параметр -Xmx в аргументах Java.', 'Закрой другие приложения, чтобы освободить память.', 'Закрыть', 'Отмена', 'Настройки', 'Всё равно запустить'],
    uk: ['Мало доступної пам’яті', `Вільно ${available} МБ, Java запитує до ${heap} МБ.`, `Спробуй виділити грі ${suggested} МБ.`, 'Перевір параметр -Xmx в аргументах Java.', 'Закрий інші програми, щоб звільнити пам’ять.', 'Закрити', 'Скасувати', 'Налаштування', 'Усе одно запустити'],
    en: ['Low available memory', `${available} MB is available. Java requests up to ${heap} MB.`, `Try allocating ${suggested} MB to the game.`, 'Check -Xmx in your custom Java arguments.', 'Close other apps to free up memory.', 'Close', 'Cancel', 'Settings', 'Launch anyway'],
  };
  const [title, status, hint, customHint, closeApps, close, cancel, settings, launch] = copy[S.settings.lang] || copy.ru;
  const advice = memory.custom ? customHint : memory.suggested ? hint : closeApps;
  const card = openModal(`<div class="m-head"><h3>${title}</h3><button class="m-x" aria-label="${close}">${X_ICON}</button></div>
    <p>${status} ${advice}</p>
    <div class="m-actions"><button class="btn ghost" id="mMemoryCancel">${cancel}</button>
    <button class="btn ghost" id="mMemorySettings">${settings}</button>
    <button class="btn" id="mMemoryContinue">${launch}</button></div>`);
  $('#mMemoryCancel', card).onclick = closeModal;
  $('#mMemorySettings', card).onclick = () => { closeModal(); go('settings'); };
  $('#mMemoryContinue', card).onclick = () => { closeModal(); startGame(nick, force, server, true, normalOnce); };
}

function conflictModal(c, nick, server, normalOnce) {
  const rows = c.problems.map((p, i) => `
    <div class="m-row k-${p.kind}" style="animation-delay:${.15 + i * .06}s">
      <span class="m-dot"></span><div class="m-name">${esc(p.name)}<small>${esc(p.file)}</small></div>
      <span class="m-chip">${esc(p.need)}</span></div>`).join('');
  const sg = c.suggestion;
  const n = c.problems.length;
  const card = openModal(`
    <div class="m-head"><div class="m-icon"><svg viewBox="0 0 24 24"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/></svg></div>
      <div><h2>${n === 1 ? 'Этот мод не подойдёт' : 'Эти моды не подойдут'}</h2>
      <p>Ты запускаешь <b>${LNAME[S.loader]} ${esc(S.version)}</b>, а в папке модов ${n === 1 ? 'лежит мод' : `лежат ${n} мод${n < 5 ? 'а' : 'ов'}`} для другой версии или сборки.
      С ${n === 1 ? 'ним' : 'ними'} игра не запустится или вылетит.</p></div>
      <button class="m-x" title="Закрыть">${X_ICON}</button></div>
    <div class="m-list">${rows}</div>
    ${sg ? `<div class="m-suggest"><span class="spark">✨</span><div>Твои моды (${sg.count}) подойдут к <b>${LNAME[sg.loader]} ${esc(sg.version)}</b></div>
      <button class="btn" id="mSwitch">Переключить на ${esc(sg.version)}</button></div>` : ''}
    <div class="m-actions">
      <button class="btn ${sg ? 'ghost' : ''}" id="mDisable">Отключить ${n === 1 ? 'этот мод' : 'эти моды'}</button>
      <button class="btn ghost" id="mFolder">Открыть папку модов</button>
      <span class="flex"></span>
      <button class="linkbtn" id="mForce">Всё равно запустить</button>
    </div>`);
  if (sg) $('#mSwitch', card).onclick = () => {
    closeModal();
    S.loader = sg.loader; document.body.dataset.loader = sg.loader; $('#vtag').textContent = LNAME[sg.loader];
    selectVersion(sg.version, false);
    saveSelection();
    toast('Готово!', `Выбрано: ${LNAME[sg.loader]} ${sg.version}. Жми «Играть»`, 'ok');
    const p = $('#play'); p.classList.remove('attention'); void p.offsetWidth; p.classList.add('attention');
  };
  $('#mDisable', card).onclick = async () => {
    const r = await api.disable_mods(c.problems.map(p => p.file));
    closeModal();
    toast(`Отключено модов: ${r.moved}`, `Они перенесены в папку «${r.folder}» рядом с папкой mods — их можно вернуть в любой момент.`, 'ok', 6500);
    setTimeout(() => startGame(nick, false, server, false, normalOnce), 500);
  };
  $('#mFolder', card).onclick = () => api.open_folder('mods');
  $('#mForce', card).onclick = () => { closeModal(); startGame(nick, true, server, false, normalOnce); };
}

/* ================================================================ открытые Minecraft */
const fmtTime = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
let gamePanelMotion = [];
function renderGames() {
  const box = $('#runPanel'), n = S.games.length;
  const home = box.parentElement, next = box.nextElementSibling;
  const animate = next && box.animate && !document.hidden && home.classList.contains('active') &&
    !home.inert && !document.body.classList.contains('mogg-mini') &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Measure the visible position before cancelling, including a half-finished reversal.
  const before = animate ? next.getBoundingClientRect().top : 0;
  for (const motion of gamePanelMotion) {
    motion.onfinish = null;
    motion.cancel();
  }
  gamePanelMotion = [];
  const live = $('#statLive');
  if (live.textContent !== String(n)) live.textContent = n;
  $('#statLiveBox').classList.toggle('on', n > 0);
  box.classList.toggle('show', n > 0);
  box.inert = n === 0;
  box.setAttribute('aria-hidden', String(n === 0));
  if (n) renderGameRows(box, n);
  const card = box.firstElementChild;
  if (!card) return;

  // Commit the final layout once. Only the reveal and the translation run per frame.
  const dy = animate ? before - next.getBoundingClientRect().top : 0;
  if (Math.abs(dy) < 1 || card.getBoundingClientRect().bottom <= home.getBoundingClientRect().top) {
    if (!n) card.remove();
    return;
  }
  const timing = { duration: 360, easing: 'cubic-bezier(.22,.7,.25,1)' };
  for (let item = next; item; item = item.nextElementSibling) {
    if (!item.hidden) gamePanelMotion.push(item.animate([
      { translate: '0 ' + dy + 'px' }, { translate: '0 0' }
    ], timing));
  }
  const height = card.offsetHeight;
  const start = Math.max(0, Math.min(height, (n ? height : 0) + dy));
  const reveal = visible => ({
    clipPath: 'inset(0 0 ' + (height - visible) + 'px 0 round 20px)',
    opacity: Math.min(1, visible / 48)
  });
  const motion = card.animate([reveal(start), reveal(n ? height : 0)], {...timing, fill: 'forwards'});
  gamePanelMotion.push(motion);
  motion.onfinish = () => {
    if (!n) card.remove();
    motion.cancel();
    gamePanelMotion = [];
  };
}
function renderGameRows(box, n) {
  const L = id => LOADERS.find(l => l.id === id) || LOADERS[0];
  box.innerHTML = `<div class="run-panel-inner"><div class="rp-head"><span class="rp-dot"></span><b>Открыто Minecraft: ${n}</b><span class="flex"></span>
      ${n > 1 ? '<button class="linkbtn" id="rpAll">Закрыть все</button>' : ''}</div>
    <div class="rp-list">${S.games.map((g, i) => `
      <div class="rp-row" style="animation-delay:${i * .06}s;--c1:${L(g.loader).c1};--c2:${L(g.loader).c2}">
        <span class="rp-ico">${ICON[g.loader] || ICON.vanilla}</span>
        <div class="rp-main"><b>Minecraft ${esc(g.mc)} · ${esc(g.loader_name)}</b>
          <small>${esc(g.nick)} · ${esc(g.icon)} ${esc(g.profile)}${g.farm ? ' · Фарм' : ''}${g.server ? ' · 🌍 ' + esc(g.server) : ''}</small>
          <small class="rp-metrics" data-metrics="${g.gid}" title="Загрузка всей мощности процессора и память процесса Minecraft">ЦП — · ОЗУ —</small></div>
        <span class="rp-time" data-start="${g.start}">${fmtTime(Date.now() / 1000 - g.start)}</span>
        <button class="icon-btn rp-close" data-gid="${g.gid}" title="Закрыть эту игру">${X_ICON}</button>
      </div>`).join('')}</div></div>`;
  $$('.rp-close', box).forEach(b => b.onclick = () => { api.stop_game(+b.dataset.gid); toast('Закрываю игру…', '', 'info', 1800); });
  $('#rpAll', box)?.addEventListener('click', () => { api.stop_game(null); toast('Закрываю все игры…', '', 'info', 1800); });
}
setInterval(() => {
  if (!S.games.length || document.hidden) return;
  $$('.rp-time').forEach(t => t.textContent = fmtTime(Date.now() / 1000 - +t.dataset.start));
}, 1000);

async function refreshGameMetrics() {
  if (!document.hidden && S.games.length && $('#runPanel').getClientRects().length && api.games_metrics) {
    try {
      const samples = await api.games_metrics();
      $$('.rp-metrics').forEach(el => {
        const { cpu_pct: cpu, ram_mb: ram } = samples?.[el.dataset.metrics] || {};
        el.textContent = `ЦП ${cpu == null ? '—' : cpu + '%'} · ОЗУ ${ram == null ? '—' : ram + ' МБ'}`;
      });
    } catch (e) { console.warn('Не удалось получить показатели Minecraft', e); }
  }
  setTimeout(refreshGameMetrics, 2000);
}
setTimeout(refreshGameMetrics, 2000);

function busyProfileModal(msg) {
  const card = openModal(`
    <div class="m-head"><div class="m-icon"><svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></svg></div>
      <div><h2>Эта сборка уже занята</h2><p>${esc(msg)}</p></div><button class="m-x">${X_ICON}</button></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost" id="bpOk">Понятно</button><button class="btn" id="bpGo">К сборкам</button></div>`);
  $('#bpOk', card).onclick = closeModal;
  $('#bpGo', card).onclick = () => { closeModal(); go('profiles'); };
}

/* ================================================================ обновление лаунчера */
function updateModal(u) {
  if (u.auto_on_exit) {
    const card = openModal(`
      <div class="m-head"><div class="m-icon ok"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg></div>
        <div><h2>Новая версия ${esc(u.version)}</h2><p>Закрой лаунчер на пару минут. Обновление скачается и установится автоматически. Затем запусти Mogg Launcher через ярлык.</p></div>
        <button class="m-x">${X_ICON}</button></div>
      <div class="m-actions"><span class="flex"></span><button class="btn m-x2">Понятно</button></div>`);
    $('.m-x2', card).onclick = closeModal;
    return;
  }
  const card = openModal(`
    <div class="m-head"><div class="m-icon ok"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg></div>
      <div><h2>Новая версия ${esc(u.version)} ✨</h2><p>Сейчас у тебя ${esc(u.current)}. Обновление скачивается с нашего сайта mogglauncher.fun: войди в аккаунт (или зарегистрируйся — это минута), и установщик скачается сам. Потом закрой этот лаунчер и запусти установщик — он заменит старую версию, настройки, миры и моды останутся.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    ${u.notes ? `<div class="m-section"><h4>Что нового</h4><div class="upd-notes">${esc(u.notes)}</div></div>` : ''}
    <div class="m-actions"><span class="flex"></span><button class="btn ghost" id="upLater">Потом</button>
      <button class="btn" id="upGo">Скачать на сайте</button></div>`);
  $('#upLater', card).onclick = closeModal;
  $('#upGo', card).onclick = () => {
    // обновление — только через сайт: там нужна регистрация (или вход), после неё скачивание начнётся само
    api.open_url(UPDATE_PAGE);
    closeModal();
    toast('Открываю сайт', 'Войди или зарегистрируйся на mogglauncher.fun — скачивание начнётся само', 'info', 7000);
  };
}
const UPDATE_PAGE = 'https://mogglauncher.fun/?download=1';

/* ================================================================ «Сообщить о проблеме» */
/* Тикет в поддержку прямо из лаунчера: описание от игрока + логи и данные о ПК (собирает лаунчер, имя Windows вырезано).
   Ответ команды приходит на сайт в «Поддержку» (и в Telegram владельцу). */
async function reportOpen(title = '') {
  let pv = null;
  try { pv = await api.report_preview(); } catch { /* без предпросмотра */ }
  if (pv && !pv.linked) { go('friends'); return toast('Нужен вход', 'Войди в аккаунт на странице «Друзья» — ответ на проблему придёт в твой аккаунт', 'warn', 6000); }
  const card = openModal(`<div class="m-head"><div class="m-icon warn">🛟</div>
      <div><h2>Сообщить о проблеме</h2><p>Опиши, что случилось, — команда ответит на сайте в разделе «Поддержка». Логи и данные о ПК лаунчер приложит сам.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="m-form">
      <label>Коротко о проблеме<input id="rpTitle" maxlength="100" placeholder="Например: вылетает при входе в мир"></label>
      <label>Подробнее<textarea id="rpText" maxlength="3000" rows="5" placeholder="Что делал, что ожидал, что произошло. Чем подробнее — тем быстрее поможем."></textarea></label>
      <label class="switch small"><input type="checkbox" id="rpAttach" checked><i></i><span>Приложить логи игры и лаунчера и данные о ПК</span></label>
      ${pv ? `<details class="m-details"><summary>Что будет приложено (${Math.round(pv.size / 1024)} КБ)</summary><pre>${esc(pv.head)}\n\n…последние строки журналов лаунчера и игры. Имя пользователя Windows заменено на %USERNAME%.</pre></details>` : ''}
    </div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost m-x2">Отмена</button><button class="btn" id="rpSend">Отправить</button></div>`);
  $('#rpTitle', card).value = title;
  setTimeout(() => (title ? $('#rpText', card) : $('#rpTitle', card)).focus(), 80);
  $('.m-x2', card).onclick = closeModal;
  $('#rpSend', card).onclick = async () => {
    const t = $('#rpTitle', card).value.trim(), x = $('#rpText', card).value.trim();
    if (t.length < 3) return toast('Слишком коротко', 'Напиши хотя бы пару слов в заголовке', 'warn');
    if (x.length < 10) return toast('Опиши подробнее', 'Хотя бы одно предложение — что случилось', 'warn');
    $('#rpSend', card).disabled = true;
    const r = await api.report_send(t, x, $('#rpAttach', card).checked);
    if (!r || !r.ok) {
      $('#rpSend', card).disabled = false;
      const m = { t_rate: 'Слишком много обращений — попробуй позже', need_login: 'Сначала войди в аккаунт на странице «Друзья»', net: 'Нет связи с сайтом' }[r && r.error];
      return toast('Не отправилось', m || 'Попробуй ещё раз', 'warn');
    }
    closeModal();
    SFX.success();
    toast(`Обращение №${r.id} отправлено`, 'Ответ придёт на сайт в «Поддержку»', 'ok', 9000, { label: 'Открыть на сайте', fn: () => api.open_url(r.url) });
  };
}
$('#reportBtn').onclick = () => reportOpen();
$('#aboutReport').onclick = () => reportOpen();

/* ================================================================ помощник при вылетах */
const crashInbox = new Map();
function renderCrashInbox() {
  const button = $('#crashInbox');
  button.hidden = !crashInbox.size;
  button.textContent = `Вылеты · ${crashInbox.size}`;
}
$('#crashInbox').onclick = () => crashModal();
function crashModal(gid = crashInbox.keys().next().value) {
  const entry = crashInbox.get(gid);
  if (!entry) return;
  const { crash: c, mc, loader_name: loader, profile } = entry;
  const acts = c.actions || [];
  const card = openModal(`
    <div class="m-head"><div class="m-icon crash"><svg viewBox="0 0 24 24"><path d="M12 2v6M12 22v-4M4.9 4.9l4.2 4.2M19.1 19.1l-2.8-2.8M2 12h6M22 12h-4M19.1 4.9l-4.2 4.2M4.9 19.1l2.8-2.8"/></svg></div>
      <div><h2>${esc(c.title)}</h2><p>${esc(c.text)}</p><p class="muted small">${esc([profile, mc, loader].filter(Boolean).join(' · '))}</p></div>
      <button class="m-x" title="Закрыть">${X_ICON}</button></div>
    ${c.details && c.details.length ? `<details class="m-details" ${c.kind === 'unknown' ? 'open' : ''}><summary>Что именно написала игра</summary>
      <pre>${c.details.map(esc).join('\n')}</pre></details>` : ''}
    <div class="m-actions">
      ${acts.map((a, i) => `<button class="btn ${a.primary ? '' : 'ghost'}" data-act="${i}">${esc(a.label)}</button>`).join('')}
      <span class="flex"></span>
      <button class="linkbtn" id="cReport">🛟 Сообщить о проблеме</button>
      <button class="linkbtn" id="cCopy">Скопировать лог</button>
      <button class="linkbtn" id="cConsole">Открыть консоль</button>
    </div>
    <div class="m-actions"><label>Отчёты <select id="cWhich"></select></label>
      <span class="flex"></span><button class="btn ghost sm" id="cDone">Отметить просмотренным</button></div>`);
  const picker = $('#cWhich', card);
  function fillPicker() {
    picker.replaceChildren(...Array.from(crashInbox.values(), report => new Option(
      [report.profile, report.mc, report.crash.title].filter(Boolean).join(' · '), report.gid)));
    picker.value = gid;
  }
  fillPicker();
  window.addEventListener('mogg-crash', fillPicker);
  card.addEventListener('modalhide', () => window.removeEventListener('mogg-crash', fillPicker), { once: true });
  picker.onchange = () => crashModal(Number(picker.value));
  $('#cDone', card).onclick = () => {
    crashInbox.delete(gid);
    renderCrashInbox();
    if (crashInbox.size) crashModal();
    else closeModal();
  };
  $('#cReport', card).onclick = () => { closeModal(); setTimeout(() => reportOpen(`Вылет: ${c.title}`.slice(0, 90)), 250); };
  $$('[data-act]', card).forEach(b => b.onclick = async () => {
    const r = await api.crash_action(gid, +b.dataset.act);
    if (r.settings) { S.settings = r.settings; if ('ram_mb' in r.settings) ramUI(Math.min(r.settings.ram_mb, +$('#ram').max)); $('#javaPath').value = r.settings.java_path || ''; updOptBanner(); }
    if (r.msg) toast(r.ok ? 'Готово' : 'Не получилось', r.msg + (r.ok ? '. Можно запускать снова!' : ''), r.ok ? 'ok' : 'error', 5000);
    if (r.ok && b.isConnected && acts[+b.dataset.act].id !== 'open_url' && acts[+b.dataset.act].id !== 'open_file') {
      $('#cDone', card).click();
      const p = $('#play'); p.classList.remove('attention'); void p.offsetWidth; p.classList.add('attention');
    }
  });
  $('#cCopy', card).onclick = async () => {
    try {
      const txt = await api.crash_log(gid);
      if (!txt) return toast('Лог этого окна недоступен', '', 'warn');
      await navigator.clipboard.writeText(txt);
      toast('Лог этого окна скопирован', '', 'ok', 2500);
    } catch { }
  };
  $('#cConsole', card).onclick = () => { closeModal(); go('console'); };
}

/* ================================================================ оптимизация */
const MOD_DESC = {
  'Sodium': 'Новый движок отрисовки — главный прирост FPS', 'Embeddium': 'Движок Sodium для Forge — главный прирост FPS',
  'Lithium': 'Ускоряет физику, мобов и мир', 'FerriteCore': 'Сильно снижает расход памяти',
  'ImmediatelyFast': 'Быстрее рисует интерфейс, текст и предметы', 'Entity Culling': 'Не рисует мобов и сундуки за стенами',
  'ModernFix': 'Быстрее загрузка, меньше памяти', 'Dynamic FPS': 'Не грузит ПК, когда игра свёрнута',
  'More Culling': 'Не рисует скрытые грани блоков', 'Starlight': 'Быстрый расчёт освещения',
  'Fabric API': 'Нужен остальным модам', 'Cloth Config API': 'Нужен для настроек модов',
};
let SYS = null;
async function loadSystem() {
  try { SYS = await api.system_info(); } catch { return; }
  const weak = SYS.level !== 'ok';
  const gpuShort = (SYS.gpu || '').replace(/\(R\)|\(TM\)|NVIDIA|Corporation|Graphics Adapter/gi, '').replace(/\s+/g, ' ').trim();
  const chips = [
    [`${(SYS.ram / 1024).toFixed(0)} ГБ ОЗУ`, SYS.ram <= 8192],
    [`${SYS.cores} ${SYS.cores < 5 ? 'ядра' : 'ядер'}`, SYS.cores <= 4],
    gpuShort ? [gpuShort, SYS.integrated] : null,
  ].filter(Boolean);
  $('#optSpecs').innerHTML = chips.map(([t, bad], i) => `<span class="${bad ? 'bad' : ''}" style="animation-delay:${i * .08}s">${esc(t)}</span>`).join('');
  updOptBanner();
  if (weak && S.settings.optimize == null)
    setTimeout(() => {
      if (!document.body.classList.contains('mogg-mini') && $('#page-home').classList.contains('active'))
        toast('Твоему ПК пригодится оптимизация', 'Включи её на главной — будет больше FPS и меньше лагов', 'warn', 7000);
    }, 1800);
}
function updOptBanner() {
  const on = !!S.settings.optimize, b = $('#optBanner');
  const farm = S.settings.farm === true;
  $('#farmToggle').checked = farm;
  $('#farmBanner').classList.toggle('on', farm);
  $('#optToggle').checked = on;
  b.classList.toggle('on', on);
  b.classList.toggle('recommend', !on && SYS && SYS.level !== 'ok' && S.settings.optimize == null);
  document.body.classList.toggle('lite', on || farm);
  let sub;
  if (!SYS) sub = 'Проверяю твой компьютер…';
  else if (on) sub = 'Моды на FPS и бережные настройки применятся при запуске игры. Графика почти не меняется.';
  else if (SYS.level === 'very_weak') sub = 'Твой ПК слабоват для Minecraft (' + SYS.reasons.join(', ') + '). Включи — игра пойдёт заметно плавнее.';
  else if (SYS.level === 'weak') sub = 'У ПК есть слабые места (' + SYS.reasons.join(', ') + '). Оптимизация добавит FPS и уберёт лаги.';
  else sub = 'Твой ПК мощный, но оптимизация всё равно добавит FPS и ускорит загрузку.';
  $('#optSub').textContent = sub;
}
async function setFarm(input) {
  input.disabled = true;
  try {
    const settings = await api.save_settings({ farm: input.checked });
    S.settings.farm = settings.farm;
    farmNoticeSeen = false;
    toast(S.settings.farm ? 'Фарм-режим включён' : 'Фарм-режим выключен',
      'Применится при следующем запуске игры', 'info', 3500);
  } catch {
    toast('Не получилось', 'Попробуй сохранить настройку ещё раз', 'warn');
  } finally {
    input.disabled = false;
    updOptBanner();
  }
}
async function setOptimize(on) {
  saveSetting({ optimize: on }, true);
  updOptBanner();
  toast(on ? 'Оптимизация включена ⚡' : 'Оптимизация выключена',
    on ? 'Применится при следующем запуске игры' : 'Настройки игры вернутся как были при следующем запуске', on ? 'ok' : 'info', 3500);
}
async function optModal() {
  const mc = S.version, loader = S.loader, on = !!S.settings.optimize;
  const noMods = loader === 'vanilla' || loader === 'optifine';
  const card = openModal(`
    <div class="m-head"><div class="m-icon ok"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg></div>
      <div><h2>Оптимизация для слабых ПК</h2>
      <p>Для <b>${LNAME[loader]} ${esc(mc)}</b>. Всё обратимо: выключишь — настройки игры вернутся как были, а моды оптимизации не смешиваются с твоими.</p></div>
      <button class="m-x" title="Закрыть">${X_ICON}</button></div>
    <div class="m-section"><h4>Моды на производительность</h4><div id="optMods">${noMods
      ? `<div class="m-note"><div>В ${LNAME[loader]} моды не работают — оптимизируются только настройки. Для максимального FPS выбери <b>Fabric</b>: туда поставим Sodium и ещё 8 модов.</div>
         ${avail('fabric', mc) ? '<button class="btn" id="toFabric">На Fabric</button>' : ''}</div>`
      : '<div class="muted"><span class="spinner"></span>Подбираю моды под твою версию…</div>'}</div></div>
    <div class="m-section" style="animation-delay:.1s"><h4>Настройки игры</h4><div class="m-bullets" id="optSettings"><div class="muted">…</div></div></div>
    <div class="m-section" style="animation-delay:.2s"><h4>Лаунчер и система</h4><div class="m-bullets">
      <div>Игре — повышенный приоритет процессора</div>
      <div id="optRam">Память игре — с запасом для системы, чтобы не было подтормаживаний</div>
      <div>Лаунчер сворачивается и не тратит видеокарту во время игры</div>
      <div>Лёгкий режим интерфейса лаунчера</div></div></div>
    <div class="m-actions"><span class="flex"></span><button class="btn ghost" id="optClose">Закрыть</button>
      <button class="btn" id="optSwitch">${on ? 'Выключить оптимизацию' : 'Включить оптимизацию'}</button></div>`);
  $('#optClose', card).onclick = closeModal;
  $('#optSwitch', card).onclick = () => { closeModal(); setOptimize(!on); };
  const tf = $('#toFabric', card);
  if (tf) tf.onclick = () => { closeModal(); selectLoader('fabric', true); toast('Выбран Fabric', 'Моды оптимизации поставятся сами', 'ok'); };
  const plan = await api.optimization_plan(loader, mc);
  if (!$('#modal').classList.contains('open')) return;
  $('#optSettings').innerHTML = plan.settings.map((t, i) => `<div style="animation-delay:${i * .04}s">${esc(t)}</div>`).join('');
  $('#optRam').textContent = `Память игре — не больше ${(plan.ram_cap / 1024).toFixed(1)} ГБ, чтобы системе хватало памяти`;
  if (!noMods) {
    const box = $('#optMods');
    if (plan.error) box.innerHTML = `<div class="muted">Не удалось получить список модов: ${esc(plan.error)}</div>`;
    else if (!plan.mods.length) box.innerHTML = `<div class="m-note"><div>Для ${esc(mc)} модов оптимизации пока нет — оптимизируются только настройки.</div></div>`;
    else box.innerHTML = `<div class="m-mods">${plan.mods.map((m, i) => `<div class="m-mod" style="animation-delay:${i * .05}s"><b>${esc(m.name)}</b><span>${esc(MOD_DESC[m.name] || 'Нужен другим модам')}</span></div>`).join('')}</div>`;
  }
}

/* ================================================================ консоль */
const MAX_LINES = 4000;
let consoleLines = [];
let consoleNeedsRefresh = false;
function logLines(lines) {
  const visible = $('#page-console').classList.contains('active');
  const entries = lines.map(([src, text]) => {
    const error = /\b(ERROR|FATAL|Exception|ОШИБКА|Caused by)\b/.test(text) && !/Forge Version Check|loopback/.test(text);
    if (error && !visible) S.errors++;
    return { src, text, error };
  });
  consoleLines.push(...entries);
  if (consoleLines.length > MAX_LINES) consoleLines.splice(0, consoleLines.length - MAX_LINES);
  if (visible && !consoleNeedsRefresh) appendLog(entries.slice(-MAX_LINES));
  else consoleNeedsRefresh = true;
  updBadge();
}
function renderLog() {
  if (!consoleNeedsRefresh) return;
  $('#terminal').replaceChildren();
  appendLog(consoleLines);
  consoleNeedsRefresh = false;
}
function appendLog(entries) {
  const t = $('#terminal'), atBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 60;
  $('.term-empty', t)?.remove();
  const frag = document.createDocumentFragment(), f = $('#logFilter').value.toLowerCase(), onlyErr = $('#logErrors').checked;
  for (const { src, text, error } of entries) {
    const d = document.createElement('div');
    d.className = 'tl' + (src === 'launcher' ? ' l' : '') + (error ? ' e' : /\bWARN\b/.test(text) ? ' w' : '');
    d.textContent = text;
    if ((f && !text.toLowerCase().includes(f)) || (onlyErr && !error)) d.style.display = 'none';
    frag.appendChild(d);
  }
  t.appendChild(frag);
  while (t.children.length > MAX_LINES) t.firstChild.remove();
  if (atBottom) t.scrollTop = t.scrollHeight;
}
function updBadge() {
  const b = $('#errBadge'); b.textContent = S.errors > 99 ? '99+' : S.errors; b.classList.toggle('show', S.errors > 0);
}
function filterLog() {
  const f = $('#logFilter').value.toLowerCase(), onlyErr = $('#logErrors').checked;
  $$('#terminal .tl').forEach(d => {
    d.style.display = ((!f || d.textContent.toLowerCase().includes(f)) && (!onlyErr || d.classList.contains('e'))) ? '' : 'none';
  });
}

/* ================================================================ настройки */
const save = debounce(async patch => { S.settings = await api.save_settings(patch); }, 50);
/* выбор версии/загрузчика: в активную сборку, а для «Основной» — в общие настройки */
function saveSelection() { if (typeof profSaveSelection === 'function' && profSaveSelection()) return; save({ version: S.version, loader: S.loader }); }
let saveToast = debounce(() => toast('Сохранено', 'Настройки применятся при следующем запуске', 'ok', 1800), 900);
function saveSetting(patch, quiet) { Object.assign(S.settings, patch); save(patch); if (!quiet) saveToast(); }

function ramUI(v) {
  const r = $('#ram');
  r.value = v;
  const p = (v - r.min) / (r.max - r.min) * 100;
  r.style.setProperty('--p', p + '%');
  $('#ramValue').textContent = (v / 1024).toFixed(1);
  $$('#ramPresets button').forEach(b => b.classList.toggle('on', +b.dataset.v === +v));
  const hint = v < 2048 ? 'Мало — подойдёт только для старых версий' : v <= 4096 ? 'Хватит для ванилы и лёгких модов'
    : v <= 8192 ? 'Отлично для модов и шейдеров' : 'Много — больше не значит быстрее';
  $('#ramHint').textContent = `${hint} · у тебя ${(S.ramTotal / 1024).toFixed(0)} ГБ`;
}
function setupSettings() {
  const s = S.settings, r = $('#ram');
  r.max = Math.floor(S.ramMax / 256) * 256;
  const ticks = $('#ramTicks'); ticks.innerHTML = '';
  for (let g = 2; g * 1024 <= r.max; g += (r.max > 16384 ? 4 : 2)) {
    const sp = document.createElement('span'); sp.textContent = g + ' ГБ';
    sp.style.left = ((g * 1024 - r.min) / (r.max - r.min) * 100) + '%'; ticks.appendChild(sp);
  }
  const pres = $('#ramPresets'); pres.innerHTML = '';
  [[2048, 'Ванила'], [4096, 'Оптимально'], [6144, 'Моды'], [8192, 'Сборки + шейдеры']].filter(([v]) => v <= r.max).forEach(([v, t]) => {
    const b = document.createElement('button'); b.dataset.v = v;
    b.innerHTML = `${v / 1024} ГБ<small>${t}</small>`;
    b.onclick = () => { ramUI(v); saveSetting({ ram_mb: v }); };
    pres.appendChild(b);
  });
  ramUI(Math.min(s.ram_mb, +r.max));
  r.oninput = () => ramUI(+r.value);
  r.onchange = () => saveSetting({ ram_mb: +r.value });

  $('#gameDir').value = s.game_dir;
  $('#javaPath').value = s.java_path || '';
  $('#javaPath').onchange = e => saveSetting({ java_path: e.target.value.trim() });
  $('#pickJava').onclick = async () => { const p = await api.pick_java(); if (p) { $('#javaPath').value = p; saveSetting({ java_path: p }); } };
  $('#resetJava').onclick = () => { $('#javaPath').value = ''; saveSetting({ java_path: '' }); };
  $('#jvmArgs').value = s.jvm_args || '';
  $('#jvmArgs').onchange = e => saveSetting({ jvm_args: e.target.value.trim() });
  setupAppearance();
  document.body.classList.toggle('streamer', !!s.streamer);
  [['#hideOnLaunch', 'hide_on_launch'], ['#fabricApi', 'fabric_api'], ['#showSnapshots', 'show_snapshots'], ['#seasonFx', 'season_fx'],
    ['#streamerMode', 'streamer']].forEach(([sel, key]) => {
    $(sel).checked = key === 'season_fx' ? s[key] !== false : !!s[key];
    $(sel).onchange = e => {
      saveSetting({ [key]: e.target.checked });
      if (key === 'season_fx') SEASON.enable(e.target.checked);
      if (key === 'streamer') {
        document.body.classList.toggle('streamer', e.target.checked);
        toast(e.target.checked ? '🎥 Режим стримера включён' : 'Режим стримера выключен',
          e.target.checked ? 'Адреса серверов, переписка и консоль размыты — наведи мышку, чтобы увидеть. В Discord адрес сервера не показывается' : '', 'ok', 4000);
      }
      if (key === 'show_snapshots') { renderVersions(); $('#statCount').textContent = visibleVersions().length; }
    };
  });
}

function setupAppearance() {
  const s = S.settings, box = $('#themes');
  applyTheme(s.theme || 'auto');
  box.innerHTML = THEMES.map(t => `
    <button class="theme-opt${(s.theme || 'auto') === t.id ? ' on' : ''}" data-theme-id="${t.id}">
      <span class="tcheck">${CHECK}</span>
      <div class="theme-prev" style="background:${t.id === 'auto' ? '#10131a' : `color-mix(in srgb, ${t.sw[2] || t.sw[0]} 45%, #07080c)`}">
        ${t.sw.slice(0, 3).map(c => `<i style="--swatch:${c}"></i>`).join('')}</div>
      <b>${t.name}</b><span>${t.desc}</span></button>`).join('');
  $$('.theme-opt', box).forEach(b => b.onclick = () => {
    $$('.theme-opt', box).forEach(x => x.classList.toggle('on', x === b));
    applyTheme(b.dataset.themeId);
    saveSetting({ theme: b.dataset.themeId }, true);
    SFX.select();
  });
  $$('#langSeg button').forEach(b => {
    b.classList.toggle('on', b.dataset.lang === (s.lang || 'ru'));
    b.onclick = () => {
      $$('#langSeg button').forEach(x => x.classList.toggle('on', x === b));
      saveSetting({ lang: b.dataset.lang }, true);
      I18N.set(b.dataset.lang);
      SFX.select();
    };
  });
  const on = s.sounds !== false, vol = s.sound_volume ?? 50;
  SFX.set(on, vol / 100);
  $('#soundsOn').checked = on;
  const v = $('#soundVol');
  v.value = vol; v.style.setProperty('--p', vol + '%');
  $('#soundsOn').onchange = e => { SFX.set(e.target.checked, +v.value / 100); saveSetting({ sounds: e.target.checked }, true); SFX.toggle(e.target.checked); };
  v.oninput = () => { v.style.setProperty('--p', v.value + '%'); SFX.set($('#soundsOn').checked, +v.value / 100); };
  v.onchange = () => { saveSetting({ sound_volume: +v.value }, true); SFX.select(); };
}

/* звуки на кнопках и наведении — одним обработчиком на всё окно */
function wireSounds() {
  document.addEventListener('click', e => {
    const t = e.target.closest('button, .switch, [data-folder]');
    if (!t || t.closest('.theme-opt') || t.id === 'play' || t.closest('#ramPresets')) return;
    if (t.classList.contains('switch') || t.closest('.switch')) return;  // у переключателей свой звук
    if (t.classList.contains('vitem') || t.classList.contains('loader-card')) return SFX.select();
    SFX.click();
  }, true);
  document.addEventListener('change', e => {
    if (e.target.matches('.switch input') && e.target.id !== 'soundsOn') SFX.toggle(e.target.checked);
  }, true);
  document.addEventListener('mouseover', e => {
    if (e.target.closest('#vlist.vscroll')) return;
    if (e.target.closest('.loader-card, .quick button, .vitem, #nav button, .btn, .theme-opt, .srv-card, .prof-card')) SFX.hover();
  });
}

/* ================================================================ ник и аватар */
// ник в лаунчере — до 30 символов (сам Minecraft пускает на серверы только ники до 16)
const NICK_RE = /^[A-Za-z0-9_]{3,30}$/;
function longNickWarn(nick) {
  if (nick.length > 16)
    toast('Длинный ник', `В нике ${nick.length} символов. Сам Minecraft принимает ники только до 16 — многие серверы (и ReallyWorld) с таким ником не пустят.`, 'warn', 8000);
}
const updAvatar = debounce(() => {
  const n = $('#nick').value.trim(), img = $('#avatar');
  const ok = NICK_RE.test(n);
  if (typeof SKIN !== 'undefined' && SKIN.cur) refreshAvatar();  // свой скин важнее ника
  else img.src = `https://mc-heads.net/avatar/${ok ? n : 'MHF_Steve'}/64`;
  img.classList.remove('bump'); void img.offsetWidth; img.classList.add('bump');
  if (ok) saveSetting({ nickname: n }, true);
}, 450);

/* ================================================================ события из Python */
let startupVersions;
const H = {
  data(d) {
    const splash = $('#splash');
    if (splash.classList.contains('splash-boot') && splash.dataset.dismissRequested
        && !splash.classList.contains('startup-complete')) {
      startupVersions = d;
      return;
    }
    S.data = d;
    const vs = visibleVersions();
    const want = S.settings.version && d.versions.some(v => v.id === S.settings.version) ? S.settings.version : (d.latest.release || vs[0]?.id);
    S.loader = S.settings.loader || 'vanilla';
    document.body.dataset.loader = S.loader;
    $('#vtag').textContent = LNAME[S.loader];
    selectVersion(want, false);
    if ($('#vpick').classList.contains('open')) renderVersions();
    $('#statRelease').textContent = d.latest.release || '—';
    $('#chipLatest').textContent = d.latest.release || '…';
    countUp($('#statCount'), vs.length);
    countUp($('#statInstalled'), d.installed.length);
    (d.errors || []).forEach(e => toast('Часть данных не загрузилась', e, 'warn', 7000));
    document.dispatchEvent(new CustomEvent('data'));
    hideSplash();
  },
  log: logLines,
  progress(p) {
    const btn = $('#play');
    if (p.total > 0) {
      btn.classList.remove('indet');
      // большая загрузка (новая версия, ассеты) — предлагаем змейку, один раз за запуск
      if (p.total >= 40 && p.done < p.total * 0.5 && !S.snakeOffered && typeof snakePill === 'function') { S.snakeOffered = true; snakePill(true); }
      const pct = Math.round(p.done / p.total * 100);
      $('#pfill').style.width = pct + '%';
      $('#ptext').textContent = pct + '%';
      $('#psub').textContent = `${p.stage} · ${p.done}/${p.total}${dlInfo(p)}`;
    } else {
      btn.classList.add('indet');
      $('#ptext').textContent = 'УСТАНОВКА';
      $('#psub').textContent = p.stage;
    }
    setStatus(p.stage);
  },
  status: setStatus,
  started(d) {
    S.state = 'idle'; updPlay();
    S.snakeOffered = false;
    if (typeof snakePill === 'function') snakePill(false);
    SFX.success();
    toast('Игра запускается!', `${d.vid} — окно Minecraft появится через несколько секунд`, 'ok', 5000);
  },
  games(list) {
    S.games = list || [];
    renderGames(); updPlay();
    clearTimeout(S.playingTimer);
    if (S.games.length) S.playingTimer = setTimeout(() => { S.gameOn = true; updPlaying(); }, 2500);
    else { S.gameOn = false; updPlaying(); }
  },
  update(u) {
    const pill = $('#updPill');
    if (!pill || !u?.version || pill.dataset.version === u.version) return;
    pill.dataset.version = u.version;
    pill.querySelector('b').textContent = 'Версия ' + u.version;
    pill.classList.add('show');
    pill.onclick = () => updateModal(u);
    SFX.notify();
  },
  installed(list) { S.data.installed = list; countUp($('#statInstalled'), list.length); renderVersions(); },
  exited(d) {
    if (S.state !== 'loading') { S.state = 'idle'; updPlay(); }
    const crash = d && typeof d === 'object' ? d.crash : null;
    if (crash) {
      crashInbox.set(d.gid, d);
      while (crashInbox.size > 100) crashInbox.delete(crashInbox.keys().next().value);
      renderCrashInbox();
      window.dispatchEvent(new Event('mogg-crash'));
      if (!$('#modal').classList.contains('open')) { SFX.error(); crashModal(d.gid); }
      else toast('Minecraft закрылся с ошибкой', [d.profile, d.mc].filter(Boolean).join(' · '), 'warn', 6500,
        { label: 'Вылеты', fn: () => crashModal(d.gid) });
    }
    else toast(d && d.mc ? `Minecraft ${d.mc} закрыт` : 'Игра закрыта', d && d.count ? `Ещё открыто: ${d.count}` : 'Возвращайся скорее ✦', 'info', 3000);
  },
  error(msg) {
    S.state = 'idle'; updPlay();
    S.snakeOffered = false;
    if (typeof snakePill === 'function') snakePill(false);
    toast('Ошибка запуска', msg, 'error', 12000, { label: '🛟 Сообщить о проблеме', fn: () => reportOpen(`Ошибка запуска: ${String(msg).slice(0, 60)}`) });
  },
};
H.files_progress = detail => window.dispatchEvent(new CustomEvent('mogg-files-progress', {detail}));
window.__ev = e => { try { (H[e.type] || (() => { }))(e.data); } catch (err) { console.error(err); } };

function hideSplash() {
  const splash = $('#splash');
  if (splash.classList.contains('gone') || splash.dataset.dismissRequested) return;
  splash.dataset.dismissRequested = 'true';
  const free = splash.classList.contains('splash-boot');
  const finish = () => {
    splash.classList.add('startup-complete');
    splash.dispatchEvent(new Event('mogg:splash-dismissed'));
  };
  const fade = () => {
    splash.classList.add('gone');
    requestAnimationFrame(() => {
      Promise.allSettled(splash.getAnimations().map(animation => animation.finished)).then(finish);
    });
  };
  const dismiss = free ? fade : () => splash.classList.add('gone');
  setTimeout(dismiss, 300);
}

/* ================================================================ запуск интерфейса */
async function boot() {
  const init = await api.init();
  S.settings = init.settings; S.ramMax = init.ram_max; S.ramTotal = init.ram_total;
  I18N.set(S.settings.lang || 'ru');
  const splash = $('#splash');
  $('#appVersion').textContent = 'v' + init.version;
  if (init.first_install) setTimeout(() => toast('Mogg Launcher установлен',
    'Теперь запускай его с ярлыка на рабочем столе или из меню «Пуск». Старый файл MoggLauncher.exe больше не нужен.', 'ok', 12000), 1500);
  $('#aboutVersion').textContent = `Версия ${init.version} · сделано с ❤ для Minecraft`;
  $('#nick').value = S.settings.nickname || 'Player';
  updAvatar();
  setupSettings();
  setupMicrosoftAccount();
  renderLoaders(true);
  updPlay();
  await loadProfiles();
  // Poll the native signed feed while the main window is open.
  (() => {
    const pill = document.getElementById('updPill');
    if (!pill || pill.dataset.watching) return;
    pill.dataset.watching = '1';
    let due = 0, pending = false, stopped = false, timer;
    function stop() {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('invite-access-ended', stop);
      window.removeEventListener('pagehide', hide);
    }
    function hide(event) { if (!event.persisted) stop(); }
    async function check() {
      if (stopped || pending) return;
      if (pill.classList.contains('show')) return stop();
      clearTimeout(timer);
      if (Date.now() >= due) {
        due = Date.now() + 60000;
        pending = true;
        try { await api.update_check(); } catch {} finally { pending = false; }
      }
      if (!stopped) timer = setTimeout(check, Math.max(1000, due - Date.now()));
    }
    function wake() { if (!document.hidden && Date.now() >= due) check(); }
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('invite-access-ended', stop);
    window.addEventListener('pagehide', hide);
    check();
  })();
  const startSeason = () => {
    SEASON.set(init.season, S.settings.season_fx);
    setTimeout(async () => { try { SEASON.set(await api.season(), S.settings.season_fx); } catch { } }, 6000);
  };
  const startDragonWhenIdle = () => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => initDragon(), { timeout: 750 });
    } else {
      setTimeout(initDragon, 0);
    }
  };
  const startFriends = () => { if (typeof frInit === 'function') frInit(); };
  const showNews = () => {
    if (init.news_from != null && api.whats_new) newsOpen(init.news_from, true);
  };
  if (splash.classList.contains('splash-boot')) {
    splash.addEventListener('mogg:splash-dismissed', () => {
      startSeason();
      loadSkin();
      if (startupVersions) {
        const latest = startupVersions;
        startupVersions = undefined;
        H.data(latest);
      }
      setTimeout(typer, 250);
      setTimeout(startFriends, 950);
      setTimeout(startDragonWhenIdle, 1750);
      setTimeout(showNews, 1200);
      setTimeout(loadSystem, 3200);
    }, { once: true });
  } else {
    typer();
    startSeason();
    loadSkin();
    startDragonWhenIdle();
    loadSystem();
    startFriends();
    setTimeout(showNews, 2200);
  }
  api.load_data();
  updOptBanner();
  if (typeof tipInit === 'function') tipInit();  // совет дня на главной
  $('#aboutNews').onclick = () => newsOpen(null);
}

let dragonTex = null, dragonRestarts = 0, dragonPending = false, dragonLibrary;
function loadDragonLibrary() {
  if (window.THREE) return Promise.resolve(true);
  dragonLibrary ??= new Promise(resolve => {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
    script.onload = () => resolve(Boolean(window.THREE));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
  return dragonLibrary;
}

async function initDragon() {
  if (typeof EnderDragon === 'undefined' || !$('#dragon')) return;
  if (!await loadDragonLibrary()) return;
  try {
    dragonTex = dragonTex || await api.dragon_textures();
    if (!dragonTex) return;
    // свежий canvas: в старом Windows мог отобрать видеоконтекст, и новый там уже не создать
    const old = $('#dragon'), cv = old.cloneNode(false);
    old.replaceWith(cv);
    window.__dragon = await EnderDragon.create(cv, dragonTex, {
      baseYaw: 0,
      paused: () => document.hidden || document.body.matches('.playing, .mogg-mini, .reading-news') || !$('#page-home').classList.contains('active'),
      onLost: reason => {  // дракон сломался — тихо пересоздаём его
        console.warn('dragon restart:', reason);
        window.__dragonRestarts = ++dragonRestarts;
        dragonPending = true;
        setTimeout(initDragon, Math.min(5000, 600 * dragonRestarts));
      },
    });
    document.body.classList.add('has-dragon');
    dragonPending = false;
  } catch (e) {
    console.error('dragon', e); window.__dragonErr = String(e && (e.stack || e));
    dragonPending = false;
    // A distribution without working WebGL cannot recover by recreating canvases indefinitely.
    if (/Linux|Mac/.test(navigator.platform) && /WebGL context/i.test(String(e)) && dragonRestarts >= 2) {
      dragonTex = null;
      document.body.classList.remove('has-dragon');
      return;
    }
    if (dragonTex) { dragonRestarts++; dragonPending = true; setTimeout(initDragon, Math.min(8000, 1500 * dragonRestarts)); }
  }
}

/* Сторож дракона: если окно лаунчера видно, а дракон не рисуется дольше 3 секунд (замер, пропал
   после переноса на другой монитор или после сбоя видеокарты) — тихо создаём его заново. */
setInterval(() => {
  if (!dragonTex || dragonPending || document.hidden) return;
  if (document.body.matches('.playing, .mogg-mini') || !$('#page-home').classList.contains('active')) return;
  const d = window.__dragon;
  const dead = !d || (d.stopped && d.stopped()) || performance.now() - (d.lastFrame || 0) > 3000;
  if (!dead) { if (dragonRestarts && performance.now() - (d.lastFrame || 0) < 100) dragonRestarts = Math.max(0, dragonRestarts - 1); return; }
  console.warn('dragon watchdog: restart');
  try { d && d.stop && d.stop(); } catch { /* уже остановлен */ }
  window.__dragon = null;
  dragonPending = true;
  initDragon();
}, 2000);

// окно перенесли на другой монитор / вернули из-за игры — просим браузер перерисоваться
addEventListener('focus', () => {
  if ($('#splash').classList.contains('splash-boot') && !$('#splash').classList.contains('startup-complete')) return;
  document.body.style.transform = 'translateZ(0)';
  requestAnimationFrame(() => { document.body.style.transform = ''; });
});

// A visible launcher on a second monitor must keep animating even after losing keyboard focus.
function updPlaying() {
  document.body.classList.toggle('playing', !!S.gameOn && document.hidden);
}
addEventListener('focus', updPlaying);
addEventListener('blur', updPlaying);
document.addEventListener('visibilitychange', updPlaying);

function wire() {
  paintCubes(); startFx(); splitTitle(); wireSounds();
  $$('#nav button').forEach(b => b.onclick = () => go(b.dataset.page));
  setTimeout(() => { if (!$('.page.active:not(#page-home)')) go('home'); }, 0);
  $('#btnMin').onclick = () => api.minimize();
  $('#btnMax').onclick = () => api.toggle_maximize();
  $('#btnClose').onclick = () => api.close();
  $('#play').onclick = play;
  $('#stop').onclick = () => { api.stop_game(null); toast('Закрываю игру…', '', 'info', 2000); };
  $('#nick').oninput = updAvatar;
  $('#nick').onkeydown = e => { if (e.key === 'Enter') play(); };
  $('#avatar').onerror = function () { if (!this.src.includes('MHF_Steve')) this.src = 'https://mc-heads.net/avatar/MHF_Steve/64'; };
  $('#vbtn').onclick = e => {
    e.stopPropagation();
    const pk = $('#vpick'), open = !pk.classList.contains('open');
    pk.classList.toggle('open', open);
    if (open) { $('#vsearch').value = ''; renderVersions(); setTimeout(() => $('#vsearch').focus(), 60); $('.vitem.cur')?.scrollIntoView({ block: 'center' }); }
  };
  $('#vpop').onclick = e => e.stopPropagation();
  document.addEventListener('click', () => $('#vpick').classList.remove('open'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#vpick').classList.remove('open'); });
  $('#vsearch').oninput = renderVersions;
  $('#vsearch').onkeydown = e => { if (e.key === 'Enter') $('.vitem')?.click(); };
  $$('[data-folder]').forEach(b => b.onclick = () => {
    const what = b.dataset.folder;
    if (what === 'mods' && !['fabric', 'forge', 'forge-optifine'].includes(S.loader))
      toast('Общая папка модов', 'Моды загрузятся, когда выберешь Fabric или Forge. Лаунчер сам проверит, подходят ли они к версии.', 'info', 5000);
    api.open_folder(what, S.version || '', S.loader);
  });
  $('#optToggle').onchange = e => setOptimize(e.target.checked);
  $('#farmToggle').onchange = e => setFarm(e.target);
  $('#optMore').onclick = optModal;
  $('.modal-backdrop').onclick = () => { if (Date.now() - (+$('#modal').dataset.opened || 0) > 500) closeModal(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  // ссылки наружу: и в статичной разметке, и в той, что рисуется позже (список друзей)
  document.addEventListener('click', e => { const b = e.target.closest('[data-url]'); if (b) api.open_url(b.dataset.url); });
  // один раз: рассказываем, что появился Discord-сервер
  setTimeout(() => {
    if (document.body.classList.contains('mogg-mini')) return;
    try { if (localStorage.getItem('mogg_dc_told')) return; localStorage.setItem('mogg_dc_told', '1'); } catch (e) { return; }
    toast('У нас появился Discord-сервер 💬', 'Новости, помощь и с кем поиграть — заходи!', 'info', 12000,
      { label: 'Открыть Discord', fn: () => api.open_url('https://discord.gg/Mogglauncher') });
  }, 6000);
  $('#logClear').onclick = () => {
    consoleLines = [];
    consoleNeedsRefresh = false;
    $('#terminal').replaceChildren();
    S.errors = 0;
    updBadge();
  };
  $('#logCopy').onclick = async () => {
    const txt = $$('#terminal .tl').filter(d => d.style.display !== 'none').map(d => d.textContent).join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Скопировано', 'Лог в буфере обмена', 'ok', 2000); }
    catch { toast('Не удалось скопировать', '', 'error'); }
  };
  $('#logFilter').oninput = filterLog;
  $('#logErrors').onchange = filterLog;
  // параллакс сцены с кубом
  addEventListener('mousemove', e => {
    const sc = $('#heroScene .scene'); if (!sc) return;
    sc.style.setProperty('--rx', `${(e.clientX / innerWidth - .5) * 18}deg`);
    sc.style.setProperty('--ry', `${(.5 - e.clientY / innerHeight) * 12}deg`);
  });
}

/* ================================================================ демо-режим для обычного браузера */
/* «друг» в демо звонка: второе соединение в этой же странице; через 5 с показывает «свой экран» (анимация) */
function mockFriend(id, caller, nick = 'HateMeBro', shareAt = null) {
  window.__mfs = window.__mfs || {};
  if (window.__mfs[nick]) { try { window.__mfs[nick].pc.close(); } catch { } }
  const pc = new RTCPeerConnection();
  const f = window.__mfs[nick] = { id, pc, polite: !caller, making: false, nick };
  window.__mf = f;
  const send = data => window.__ev({ type: 'call_signal', data: { id, from: nick, data } });
  const ac = new AudioContext(), dst = ac.createMediaStreamDestination();  // тишина вместо голоса друга
  f.ac = ac;
  dst.stream.getTracks().forEach(t => pc.addTrack(t, dst.stream));
  pc.onnegotiationneeded = async () => { try { f.making = true; await pc.setLocalDescription(); send({ desc: pc.localDescription.toJSON() }); } finally { f.making = false; } };
  pc.onicecandidate = e => send({ ice: e.candidate ? e.candidate.toJSON() : null });
  f.onSignal = async d => {
    if (d.desc) {
      const coll = d.desc.type === 'offer' && (f.making || pc.signalingState !== 'stable');
      if (!f.polite && coll) return;
      await pc.setRemoteDescription(d.desc);
      if (d.desc.type === 'offer') { await pc.setLocalDescription(); send({ desc: pc.localDescription.toJSON() }); }
    } else if ('ice' in d) { try { await pc.addIceCandidate(d.ice || null); } catch { } }
  };
  f.timer = setTimeout(() => {  // «друг» включает демонстрацию экрана
    if (window.__mfs[nick] !== f || location.search.includes('noscreen')) return;
    const cv = document.createElement('canvas'); cv.width = 1920; cv.height = 1080;
    const g = cv.getContext('2d'); let t0 = performance.now(), n = 0, fps = 0, last = t0;
    let drawn = 0;
    const draw = now => {
      if (window.__mfs[nick] !== f) return;
      if (now - drawn < 15) { requestAnimationFrame(draw); return; }  // не чаще 60 раз в секунду
      drawn = now;
      n++; if (now - last > 500) { fps = Math.round(n * 1000 / (now - last)); n = 0; last = now; }
      const t = (now - t0) / 1000;
      const sky = g.createLinearGradient(0, 0, 0, 1080); sky.addColorStop(0, '#5aa0ff'); sky.addColorStop(1, '#bfe3ff');
      g.fillStyle = sky; g.fillRect(0, 0, 1920, 1080);
      for (let x = 0; x < 1920 / 60 + 2; x++) {  // «земля» из блоков едет — видно плавность 60 кадров
        const hgt = 6 + Math.round(3 * Math.sin((x + t * 4) * .5) + 2 * Math.sin((x + t * 4) * .17));
        const px = x * 60 - ((t * 240) % 60);
        for (let y = 0; y < hgt; y++) { g.fillStyle = y === hgt - 1 ? '#5fbf3a' : y > hgt - 4 ? '#8b5a2b' : '#7a7a7a'; g.fillRect(px, 1080 - (y + 1) * 60, 59, 59); }
      }
      g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(40, 40, 620, 120);
      g.fillStyle = '#fff'; g.font = '800 44px Manrope, sans-serif'; g.fillText(`Экран ${nick} (демо)`, 64, 100);
      g.font = '700 30px JetBrains Mono, monospace'; g.fillText(`1920×1080 · ${fps} к/с`, 64, 145);
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
    const s = cv.captureStream(60);
    s.getVideoTracks()[0].contentHint = 'motion';
    pc.addTrack(s.getVideoTracks()[0], s);
    callTune({ pc });  // те же настройки качества, что и у настоящего показа экрана
    pc.addEventListener('signalingstatechange', () => { if (pc.signalingState === 'stable') callTune({ pc }); });
    send({ screen: true });
  }, shareAt != null ? shareAt : caller ? 7000 : 8000);
}
function mockFriendStop() {
  for (const f of Object.values(window.__mfs || {})) { clearTimeout(f.timer); try { f.pc.close(); f.ac.close(); } catch { } }
  window.__mfs = {};
  window.__mf = null;
}
if (!window.pywebview && location.search.includes('call=in')) {  // демо входящего звонка: ?call=in
  setTimeout(() => window.__ev({ type: 'call_ring', data: { id: 'in' + Date.now(), nick: 'HateMeBro', avatar: null } }), 2500);
}

function mockApi() {
  const rel = ['26.3', '26.2', '26.1.2', '26.1', '1.21.11', '1.21.10', '1.21.8', '1.21.4', '1.21.1', '1.21', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.19.2', '1.18.2', '1.17.1', '1.16.5', '1.15.2', '1.14.4', '1.13.2', '1.12.2', '1.12.1'];
  const st = { nickname: 'Steve', version: '1.20.1', loader: 'forge', ram_mb: 4096, game_dir: 'C:\\MoggLauncher', show_snapshots: false, fabric_api: true, hide_on_launch: true, java_path: '', jvm_args: '',
    servers: [{ name: 'CubeCraft', address: 'play.cubecraft.net' }, { name: 'Сервер друга', address: 'off.friend.local' }] };
  return {
    init: async () => ({ settings: st, ram_total: 16384, ram_max: 15360, version: '2.0', season: new URLSearchParams(location.search).get('season'),
      news_from: location.search.includes('news') ? '2.14.0' : null }),
    whats_new: async () => {  // демо: настоящие записи с сайта лежат рядом, в mogg-site/updates.json — тут пара примеров
      const I = (t, ru, en) => ({ t, ru, en, uk: ru });
      return { ok: true, version: '2.15.0', items: [
        { version: '2.15.0', date: '2026-11-09', title: { ru: '«Что нового» и советы дня', en: 'What’s new and tips', uk: '«Що нового» й поради дня' },
          items: [I('new', 'После обновления лаунчер сам показывает, что изменилось', 'After an update the launcher shows what changed'),
            I('new', 'Совет дня на главной', 'Tip of the day on the home page')] },
        { version: '2.14.2', date: '2026-11-09', title: { ru: 'Быстрые клавиши в звонках', en: 'Call hotkeys', uk: 'Швидкі клавіші' },
          items: [I('new', 'Ctrl+Shift+M — микрофон, Ctrl+Shift+D — наушники', 'Ctrl+Shift+M — mic, Ctrl+Shift+D — headphones'),
            I('better', 'Подсказки на кнопках звонка', 'Hints on call buttons'), I('fix', 'Понятное сообщение для устаревших версий', 'Clear message for outdated versions')] },
      ] };
    },
    season: async () => new URLSearchParams(location.search).get('season'),
    load_data: () => setTimeout(() => window.__ev({ type: 'data', data: {
      versions: rel.map((id, i) => ({ id, type: 'release', date: `20${26 - Math.floor(i / 3)}-0${1 + i % 9}-1${i % 9}` })),
      latest: { release: '26.3', snapshot: '26.4-snapshot-1' },
      fabric: rel.filter(v => !v.startsWith('1.12') && v !== '1.13.2'),
      forge: Object.fromEntries(rel.map(v => [v, '47.4.28'])),
      optifine: Object.fromEntries(rel.slice(5).map(v => [v, { name: `OptiFine_${v}_HD_U_I6`, preview: false, forge: '47.2.18' }])),
      installed: ['1.20.1', '1.20.1-forge-47.4.28'], errors: [] } }), 900),
    save_settings: async p => Object.assign(st, p),
    play: async (n, v, l, force) => {
      if (!force && !window.__mockConflict) {
        window.__mockConflict = true;
        return { ok: false, conflict: { total: 3, suggestion: { loader: 'fabric', version: '1.20.1', count: 3 }, problems: [
          { file: 'sodium-fabric-0.5.13+mc1.20.1.jar', name: 'Sodium', kind: 'version', need: 'нужна 1.20.1' },
          { file: 'jei-1.20.1-forge-15.74.0.228.jar', name: 'Just Enough Items', kind: 'loader', need: 'мод для Forge' },
          { file: 'iris-1.6.11+mc1.20.1.jar', name: 'Iris Shaders', kind: 'version', need: 'нужна 1.20 – 1.20.1' }] } };
      }
      let d = 0;
      const t = setInterval(() => {
        d += 37; window.__ev({ type: 'progress', data: { stage: 'Ассеты (звуки, текстуры)', done: Math.min(d, 900), total: 900 } });
        window.__ev({ type: 'log', data: [['game', `[12:00:0${d % 10}] [Render thread/INFO]: Loading asset ${d}`]] });
        if (d >= 900) { clearInterval(t); window.__ev({ type: 'started', data: { vid: '1.20.1-forge-47.4.28' } }); }
      }, 120);
      return { ok: true };
    },
    stop_game: () => setTimeout(() => window.__ev({ type: 'exited', data: 0 }), 400),
    open_folder() { }, open_url() { }, minimize() { }, toggle_maximize() { }, close() { },
    pick_dir: async () => null, pick_java: async () => null, dragon_textures: async () => null,
    system_info: async () => ({ ram: 8192, cores: 4, cpu: 'Intel Core i3', gpu: 'Intel(R) UHD Graphics 620', integrated: true, level: 'very_weak', reasons: ['8 ГБ памяти или меньше', '4 ядра или меньше', 'встроенная видеокарта'] }),
    optimization_plan: async () => (await sleep(700), { mods: ['Sodium', 'Lithium', 'FerriteCore', 'ImmediatelyFast', 'Entity Culling', 'ModernFix', 'Dynamic FPS', 'More Culling', 'Fabric API'].map(name => ({ name })),
      settings: ['Дальность прорисовки — не больше 8 чанков', 'Частицы — «уменьшенные» вместо «всех»', 'Без круглых теней под мобами', 'V-Sync выключен — нет рывков и задержки'], ram_cap: 6144, error: null }),
    disable_mods: async f => ({ moved: f.length, folder: 'mods_disabled' }),
    update_check: () => setTimeout(() => window.__ev({ type: 'update', data: { available: true, version: '2.3', current: '2.2', size: 14000000, can_install: false, url: '#', notes: '• Каталог модов\n• Ещё быстрее запуск' } }), 2500),
    server_ping: async a => (await sleep(400 + Math.random() * 600), a.includes('off') ? { online: false, error: 'сервер не отвечает' } : {
      online: true, ping: 30 + Math.floor(Math.random() * 200), players: 1185, max: 5000, sample: ['Steve', 'Alex'], version: 'Paper 1.21.4', favicon: null,
      motd: [{ text: '      ⏴ ', color: '#AAAAAA' }, { text: 'CubeCraft Games', color: '#55FFFF', bold: true }, { text: ' [EU] ⏵\n', color: '#AAAAAA' }, { text: '   HALLOWEEN EVENT: ', color: '#FFAA00' }, { text: 'HUNT, MAPS & HUB!', color: '#FF55FF' }] }),
    servers_set: async items => (st.servers = items),
    games_list: async () => [],
    games_metrics: async () => ({}),
    crash_action: async () => ({ ok: true, msg: 'Готово' }),
    crash_log: async () => '',
    profiles_get: async () => ({ list: [{ id: 'main', name: 'Основная', icon: '🌍', mc: st.version, loader: st.loader, main: true, jvm_preset: st.main_jvm_preset }, ...(st.profiles || [])], active: st.active_profile || 'main', icons: ['⚔️', '🏰', '🌲', '🧪', '🚀', '💎', '🔥', '🌊', '🐉', '⛏️', '🎮', '🌙'] }),
    profile_activate: async id => { st.active_profile = id; return api.profiles_get(); },
    profile_jvm_preset: async (id, preset) => {
      if (id === 'main') st.main_jvm_preset = preset;
      else {
        const profile = st.profiles?.find(p => p.id === id);
        if (profile) profile.jvm_preset = preset;
      }
      return api.profiles_get();
    },
    profile_select: async () => true,
    skin_get: async () => st.skin || null,
    skin_from_nick: async n => { st.skin = { url: `https://mc-heads.net/skin/${n}`, model: 'classic' }; return { ok: true, ...st.skin, name: n }; },
    skin_upload: async () => ({ ok: false, cancel: true }),
    skin_set_model: async m => { if (st.skin) st.skin.model = m; return st.skin; },
    skin_reset: async () => { st.skin = null; return null; },
    profile_save: async d => { st.profiles = st.profiles || []; if (d.id) Object.assign(st.profiles.find(p => p.id === d.id), d); else { const p = { ...d, id: Math.random().toString(36).slice(2, 8) }; st.profiles.push(p); st.active_profile = p.id; } return api.profiles_get(); },
    // друзья: в демо — вымышленный список, чтобы посмотреть дизайн
    friends_status: async () => ({ linked: !location.search.includes('guest'), nick: 'Steve', site: window.__avaSite || 'https://mogglauncher.fun' }),
    friends_avatar_set: async data => { window.__avaData = data; window.__myAva = window.__nextAva || null; return { ok: true, avatar: window.__myAva }; },
    friends_avatar_del: async () => { window.__myAva = null; return { ok: true, avatar: null }; },
    friends_avatar_set_anim: async (data, crop) => { window.__animSent = { len: data.length, crop }; return { ok: true, avatar: window.__nextAva || null, animated: true }; },
    friends_avatar: async url => {  // в демо рисуем картинку сами (по адресу — свой цвет)
      await new Promise(r => setTimeout(r, window.__avaDelay || 150)); window.__avaCalls = (window.__avaCalls || 0) + 1;
      const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
      let h = 0; for (const ch of url) h = (h * 31 + ch.charCodeAt(0)) % 360;
      g.fillStyle = `hsl(${h} 70% 45%)`; g.fillRect(0, 0, 256, 256); g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 110, 60, 0, 7); g.fill(); g.fillRect(48, 190, 160, 66);
      return c.toDataURL('image/webp');
    },
    friends_link_start: async () => ({ ok: true, url: 'https://mogglauncher.fun/link' }),
    friends_link_cancel: async () => { },
    friends_get: async () => {
      const now = Date.now() / 1000;
      const av = window.__favas || {};
      return { ok: true, me: { nick: 'Steve', avatar: window.__myAva || null, role: window.__myRole || 'user', roleName: window.__myRoleName || 'Пользователь', status: window.__myStatus || 'online', ...(window.__myLook || {}) }, incoming: [{ nick: 'Zloy_Bear', at: now - 60, avatar: av.Zloy_Bear || null }], outgoing: [{ nick: 'JonikNew', at: now - 3000 }],
        friends: [
          { nick: 'HateMeBro', online: true, state: 'server', server: 'mc.hypixel.net', mc: '1.21.4', loader: 'fabric', stateSince: now - 1500, lastSeen: now, unread: window.__chatRead ? 0 : 2, status: 'lfg' },
          { nick: 'Vikabogatir', online: true, state: 'single', mc: '1.20.1', loader: 'forge', stateSince: now - 600, lastSeen: now, role: 'moderator', coop: { mc: '1.20.1', loader: 'forge', guests: 1, rtt: 41, pack: 'K7M2QX' } },
          { nick: 'Alex_2', online: true, state: 'menu', mc: '26.3', loader: 'vanilla', stateSince: now - 60, lastSeen: now, role: 'youtube_plus', roleName: 'YouTube+' },
          { nick: 'owner', online: true, state: 'launcher', stateSince: now - 30, lastSeen: now, role: 'admin' },
          { nick: 'sexy', online: false, lastSeen: now - 7200, role: 'media_plus', roleName: 'Media+' },
          { nick: 'Streamer_Ivan', online: false, lastSeen: now - 9000, role: 'youtube', roleName: 'YouTube' },
          { nick: 'Clip_Masha', online: false, lastSeen: now - 9500, role: 'media', roleName: 'Media' },
          { nick: 'Old_Friend', online: false, lastSeen: now - 86400 * 5 }].map(f => ({ ...f, avatar: av[f.nick] || null, ...((window.__fl || {})[f.nick] || {}) })) };
    },
    friends_chat_get: async (nick, after, since) => {
      const now = Date.now() / 1000;
      window.__chat = window.__chat || [{ id: 1, mine: false, text: 'Го на хайпиксель?', at: now - 300 }, { id: 2, mine: true, text: 'Давай, захожу 🔥', at: now - 240 }];
      return { ok: true, nick, messages: window.__chat.filter(m => m.id > (after || 0)), removed: window.__removed || [], pinned: window.__pin || null, now: Math.floor(now),
        readUpTo: window.__readUpTo || 0, typing: !!window.__typing };
    },
    friends_chat_send: async (nick, text, replyTo, voice, img) => {
      const c = window.__chat = window.__chat || [];
      const q = replyTo && c.find(x => x.id === replyTo);
      const m = { id: c.length ? c[c.length - 1].id + 1 : 1, mine: true, text, at: Date.now() / 1000, reply: q ? { id: q.id, mine: q.mine, text: q.text } : undefined,
        img: img ? { key: img, w: 1600, h: 900 } : undefined };
      c.push(m);
      return { ok: true, message: m };
    },
    friends_chat_delete: async (nick, ids) => { window.__chat = (window.__chat || []).filter(m => !ids.includes(m.id)); return { ok: true }; },
    friends_chat_pin: async (nick, id) => { const m = id && (window.__chat || []).find(x => x.id === id); window.__pin = m ? { id: m.id, mine: m.mine, text: m.text } : null; return { ok: true, pinned: window.__pin }; },
    friends_mute: async (nick, on) => { (window.__fl = window.__fl || {})[nick] = { ...(window.__fl[nick] || {}), muted: on }; return api.friends_get(); },
    friends_block: async (nick, on) => { (window.__fl = window.__fl || {})[nick] = { ...(window.__fl[nick] || {}), blocked: on }; return api.friends_get(); },
    friends_chat_clear: async () => { window.__chat = []; return { ok: true }; },
    friends_add: async n => ({ ok: false, error: 'f_none' }),
    friends_answer: async () => api.friends_get(),
    friends_remove: async () => api.friends_get(),
    friends_logout: async () => ({ ok: true }),
    // ---- демо отзыва
    review_state: async () => ({ ask: !window.__rvDone, mine: window.__rvMine || null, hours: 5.2 }),
    review_send: async (stars, text) => { window.__rvDone = true; window.__rvMine = { stars, text }; return { ok: true }; },
    review_later: async () => { window.__rvDone = true; return true; },
    review_never: async () => { window.__rvDone = true; return true; },
    // ---- демо «печатает», пересылки, обращения в поддержку
    chat_typing: async () => ({ ok: true }),
    chat_forward: async (src, dst, ids) => ({ ok: true, sent: ids.length }),
    report_preview: async () => ({ linked: true, size: 9800, head: 'Mogg Launcher 2.11.0\nПК: Intel Core i7-10700F · 8 ядер · ОЗУ 16255 МБ · видеокарта RTX 3060 Ti · Windows 11\nВыбрано: Minecraft 1.21.4 · fabric · память игре 4096 МБ' }),
    report_send: async () => (await new Promise(r => setTimeout(r, 500)), { ok: true, id: 57, url: 'https://mogglauncher.fun/support?t=57' }),
    // ---- демо звонков: «друг» отвечает через 3 с, а через 5 с разговора показывает свой экран
    e2e_info: async t => t && t.nick === 'Old_Friend' ? { on: false, old: ['Old_Friend'] }
      : { on: true, old: [], code: '48213 09375 55120 77341', notice: t && t.nick === 'Vikabogatir' ? 'new' : null },
    e2e_seen: async () => true,
    call_start: async nick => {
      await sleep(400);
      if (nick === 'Alex_2') return { ok: false, error: 'call_busy' };
      const id = 'c' + Date.now();
      window.__mc = { id, nick };
      setTimeout(() => { if (window.__mc && window.__mc.id === id) { window.__ev({ type: 'call_accepted', data: { id } }); mockFriend(id, false); } }, 3000);
      return { ok: true, id, nick, ice: [], code: '48213 09375 55120 77341', ring: 35 };
    },
    call_answer: async (id, accept) => {
      if (!accept) return { ok: true };
      window.__mc = { id };
      setTimeout(() => mockFriend(id, true), 200);
      return { ok: true, id, ice: [], code: '48213 09375 55120 77341' };
    },
    call_signal: async (id, data, to) => { const f = to ? (window.__mfs || {})[to] : window.__mf; if (f && f.id === id) setTimeout(() => f.onSignal(data), 20); return { ok: true }; },
    call_group: async gid => {  // демо звонка в группу: заходят 4 друга, каждый показывает свой экран
      await sleep(400);
      const id = 'g' + Date.now();
      ['HateMeBro', 'Vikabogatir', 'Alex_2', 'Old_Friend'].forEach((n, i) => setTimeout(() => {
        if (!CALL.cur || CALL.cur.id !== id) return;
        window.__ev({ type: 'call_joined', data: { id, nick: n } });
        // кто уступает — как в настоящем лаунчере: по нику
        mockFriend(id, !(n.toLowerCase() < callMe().toLowerCase()), n, location.search.includes('noshare') ? 1e9 : 2500 + i * 900);
      }, 1500 + i * 700));
      return { ok: true, id, gid, name: 'Ночная пати', group: true, members: [], ice: [] };
    },
    call_end: async () => { mockFriendStop(); window.__mc = null; return { ok: true }; },
    share_sources: async () => {  // демо окна выбора: нарисованные превью
      await sleep(300);
      const shot = (hue, label, w = 384, h = 216) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
        const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, `hsl(${hue} 60% 38%)`); gr.addColorStop(1, `hsl(${hue + 40} 70% 18%)`);
        g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.85)'; g.font = '700 22px Manrope, sans-serif'; g.fillText(label, 18, h - 22); return c.toDataURL('image/png'); };
      return { ok: true,
        screens: [{ i: 0, name: 'Экран 1 (основной)', w: 1920, h: 1080, primary: true, thumb: shot(210, 'Экран 1') }, { i: 1, name: 'Экран 2', w: 1920, h: 1080, thumb: shot(280, 'Экран 2') }],
        windows: [['Minecraft 1.21.4', 'javaw', 120], ['Discord', 'Discord', 240], ['YouTube — Google Chrome', 'chrome', 0], ['OBS Studio 31', 'obs64', 300], ['Spotify Free', 'Spotify', 150], ['Telegram', 'Telegram', 200]]
          .map(([title, app, hue]) => ({ hwnd: hue + 1, title, app, w: 1600, h: 900, thumb: shot(hue, title) })) };
    },
    share_arm: async () => true,
    share_bar_hide: async () => true,
    // ---- демо статусов, приглашений, картинок
    status_set: async st => { window.__myStatus = st; return { ok: true, status: st }; },
    coop_ping: async () => 38,
    coop_invite: async nick => ({ ok: true }),
    img_upload: async data => { const k = 'i' + Math.random().toString(36).slice(2, 12).padEnd(23, 'y'); (window.__im = window.__im || {})[k] = data; return { ok: true, key: k, w: 1600, h: 900 }; },
    img_get: async key => (window.__im || {})[key] || null,
    // ---- демо совместной игры
    coop_get: async () => (window.__coop = window.__coop || { mode: 'all', nicks: [], state: { open: false } }),
    coop_set: async (mode, nicks) => { window.__coop = { ...(await api.coop_get()), mode, nicks: nicks || [] }; return window.__coop; },
    coop_join: async nick => ({ ok: true, address: '127.0.0.1:50123', mc: '1.21.4', loader: 'fabric', nick }),
    // ---- демо галереи: картинки берём с локальной копии сайта (порт 8768)
    shots_list: async () => {
      const now = Date.now() / 1000;
      window.__shots = window.__shots || ['menu-jungle.webp', 'menu-cave.webp', 'menu-cherry.webp', 'menu-sunset.webp', 'mc-hud.webp', 'mc-style.webp', 'mc-pose.webp', 'og.png']
        .map((n, i) => ({ name: n, size: 60000 + i * 41000, at: Math.floor(now - (i < 3 ? i * 600 : i < 6 ? 86400 + i * 900 : 86400 * 9 + i)) }));
      return { ok: true, base: 'http://localhost:8768/img/', items: window.__shots, total: window.__shots.length };
    },
    shots_delete: async names => { window.__shots = window.__shots.filter(s => !names.includes(s.name)); return { ok: true, deleted: names.length }; },
    shots_open: async () => ({ ok: true }), shots_reveal: async () => ({ ok: true }),
    // ---- демо сборок по коду
    pack_share: async () => {
      for (let i = 0; i < 3; i++) { window.__ev({ type: 'pack_up', data: { done: i, total: 3, name: ['my-private-mod-1.0.jar', 'from-curseforge.jar', 'friend-made.jar'][i] } }); await new Promise(r => setTimeout(r, 500)); }
      return { ok: true, code: 'K7M2QX', count: 14, missing: [] };
    },
    pack_get: async code => code === 'K7M2QX' ? { ok: true, pack: { code, name: 'Выживание с друзьями', icon: '🌲', mc: '1.21.4', loader: 'fabric', by: 'HateMeBro',
      mods: ['Sodium', 'Lithium', 'Iris Shaders', 'Xaero’s Minimap', 'JourneyMap', 'AppleSkin', 'Mod Menu', 'Fabric API', 'Мой мод'].map((n, i) => ({ n, f: `m${i}.jar`, ...(i === 8 ? { x: 1 } : {}) })) } } : { ok: false, error: 'pack_none' },
    media_get: async () => ({ ok: true, site: 'https://mogglauncher.fun', me: location.search.includes('author')
        ? { ok: true, author: true, role: 'youtube_plus', live: location.search.includes('live') ? { url: 'https://twitch.tv/steve', title: 'Хардкор с подписчиками' } : null }
        : { ok: true, author: false, role: 'user' },
      pub: { ok: true,
        live: [{ nick: 'Kirya', role: 'youtube_plus', roleName: 'YouTube+', avatar: null, url: 'https://twitch.tv/kirya', title: 'Строим город с подписчиками' }],
        videos: [
          { id: 1, url: 'https://youtu.be/dQw4w9WgXcQ', kind: 'youtube', title: 'Лучшие моды для выживания 1.21 — топ 10', thumb: '/api/media/thumb/dQw4w9WgXcQ.jpg', nick: 'Kirya', role: 'youtube_plus', roleName: 'YouTube+' },
          { id: 2, url: 'https://tiktok.com/@a/video/1', kind: 'tiktok', title: 'База за 60 секунд', thumb: null, nick: 'Lena', role: 'media', roleName: 'Media' },
          { id: 3, url: 'https://vkvideo.ru/video1', kind: 'vk', title: 'Шейдеры на слабом ПК', thumb: null, nick: 'Steve', role: 'youtube', roleName: 'YouTube' }],
        authors: [
          { nick: 'Kirya', role: 'youtube_plus', roleName: 'YouTube+', about: 'Выживание с модами', month: 12, invited: 40, videos: 8 },
          { nick: 'Lena', role: 'media', roleName: 'Media', about: 'Короткие ролики про постройки', month: 3, invited: 5, videos: 2 }] } }),
    media_live: async (on, url, title) => ({ ok: true, author: true, role: 'youtube_plus', live: on ? { url, title } : null }),
    media_kit_info: async mc => (await new Promise(r => setTimeout(r, 600)), { ok: true, mc, count: 11, missing: [], list: [
      { n: 'Replay Mod', d: 'запись игры и монтаж: полёт камеры по точкам, замедление, рендер в видео' }, { n: 'Sodium', d: 'больше FPS' },
      { n: 'Iris', d: 'шейдеры' }, { n: 'Zoomify', d: 'плавный зум (C)' }, { n: 'Camera Overhaul', d: 'живая камера' },
      { n: 'Better F1 Reborn', d: 'чистый кадр' }, { n: 'Complementary Reimagined', d: 'шейдеры' }] }),
    media_kit_install: async mc => { const p = { id: 'mk' + Date.now().toString(36), name: 'Съёмка ' + mc, icon: '🎬', mc, loader: 'fabric' };
      st.profiles = st.profiles || []; st.profiles.push(p);
      let d = 0; const t = setInterval(() => { d++; window.__ev({ type: 'pack_progress', data: { pid: p.id, done: d, total: 11 } }); if (d >= 11) { clearInterval(t); window.__ev({ type: 'pack_done', data: { pid: p.id, name: p.name, failed: [], nfailed: 0 } }); } }, 300);
      return { ok: true, pid: p.id, total: 11, ...(await api.profiles_get()) }; },
    pack_install: async code => {
      const r = await api.pack_get(code); const p = { id: 'pk' + Date.now().toString(36), name: r.pack.name, icon: r.pack.icon, mc: r.pack.mc, loader: r.pack.loader };
      st.profiles = st.profiles || []; st.profiles.push(p);
      let d = 0; const t = setInterval(() => { d++; window.__ev({ type: 'pack_progress', data: { pid: p.id, done: d, total: 8 } }); if (d >= 8) { clearInterval(t); window.__ev({ type: 'pack_done', data: { pid: p.id, name: p.name, failed: [], nfailed: 0 } }); } }, 500);
      return { ok: true, pid: p.id, total: 8, ...(await api.profiles_get()) };
    },
    // ---- демо групп и голосовых
    voice_upload: async (data, dur) => { const k = 'v' + Math.random().toString(36).slice(2, 12).padEnd(23, 'x'); (window.__vo = window.__vo || {})[k] = data; return { ok: true, key: k, dur }; },
    voice_get: async key => (window.__vo || {})[key] || null,
    groups_get: async () => {
      const now = Date.now() / 1000, av = window.__favas || {};
      window.__groups = window.__groups || [{ id: 7, name: 'Ночная пати', mine: true, muted: false, unread: window.__gRead ? 0 : 3, owner: 'Steve', at: now - 60,
        members: [{ nick: 'Steve', me: true, owner: true, online: true }, { nick: 'HateMeBro', online: true }, { nick: 'Vikabogatir', online: true }, { nick: 'Old_Friend', online: false }],
        last: { nick: 'HateMeBro', mine: false, text: 'кто на сервер?', at: now - 60 } }];
      return { ok: true, max: 10, groups: window.__groups.map(g => ({ ...g, members: g.members.map(m => ({ ...m, avatar: av[m.nick] || null })) })) };
    },
    groups_create: async (name, nicks) => {
      const g = { id: 100 + Math.floor(Math.random() * 900), name, mine: true, muted: false, unread: 0, owner: 'Steve', at: Date.now() / 1000, last: null,
        members: [{ nick: 'Steve', me: true, owner: true, online: true }, ...nicks.map(n => ({ nick: n, online: false }))] };
      await api.groups_get(); window.__groups.unshift(g); window.__gchat = window.__gchat || {};
      window.__gchat[g.id] = [{ id: 1, sys: true, nick: 'Steve', info: { t: 'create', by: 'Steve', who: nicks, name }, at: g.at, mine: true, text: '' }];
      return { ...(await api.groups_get()), id: g.id };
    },
    groups_add: async () => api.groups_get(), groups_kick: async () => api.groups_get(), groups_rename: async (id, name) => { window.__groups.find(g => g.id === id).name = name; return api.groups_get(); },
    groups_mute: async (id, on) => { window.__groups.find(g => g.id === id).muted = on; return api.groups_get(); },
    groups_leave: async id => { window.__groups = window.__groups.filter(g => g.id !== id); return api.groups_get(); },
    groups_chat_get: async (id, after) => {
      const now = Date.now() / 1000, gc = window.__gchat = window.__gchat || {};
      gc[id] = gc[id] || [{ id: 1, sys: true, nick: 'Steve', mine: true, text: '', info: { t: 'create', by: 'Steve', who: ['HateMeBro', 'Vikabogatir', 'Old_Friend'], name: 'Ночная пати' }, at: now - 900 },
        { id: 2, nick: 'HateMeBro', mine: false, text: 'Всем ку! Кто на сервер?', at: now - 600 },
        { id: 3, nick: 'Vikabogatir', mine: false, text: 'я через 10 минут', at: now - 500, reply: { id: 2, nick: 'HateMeBro', mine: false, text: 'Всем ку! Кто на сервер?' } },
        { id: 4, nick: 'Steve', mine: true, text: 'Го, я уже в лаунчере', at: now - 400 },
        { id: 5, nick: 'HateMeBro', mine: false, text: '', voice: { key: 'demoVoiceKeyAAAAAAAAAAAA', dur: 7 }, at: now - 120 }];
      const pinned = gc[id].find(m => m.id === window.__groupPins?.[id]) || null;
      return { ok: true, id, mine: true, messages: gc[id].filter(m => m.id > (after || 0)),
        changed: gc[id].filter(m => m.poll && m.id <= after), pinned, removed: [], readUpTo: 4, now: Math.floor(now) };
    },
    groups_chat_pin: async (id, mid) => {
      const pins = window.__groupPins ||= {};
      pins[id] = mid;
      return { ok: true };
    },
    groups_poll_create: async (id, question, options) => {
      if (!question.trim() || options.length < 2 || new Set(options.map(o => o.toLowerCase())).size !== options.length)
        return { ok: false, error: 'poll_invalid' };
      await api.groups_chat_get(id, 0);
      const chat = window.__gchat[id];
      chat.push({ id: (chat.at(-1)?.id || 0) + 1, nick: 'Steve', mine: true, text: question.trim(),
        at: Date.now() / 1000, poll: { options, counts: options.map(() => 0), mine: null } });
      return { ok: true };
    },
    groups_poll_vote: async (id, mid, choice) => {
      const poll = window.__gchat[id]?.find(m => m.id === mid)?.poll;
      if (!poll || choice < 0 || choice >= poll.options.length) return { ok: false, error: 'poll_invalid' };
      if (poll.mine !== null) poll.counts[poll.mine]--;
      poll.mine = choice;
      poll.counts[choice]++;
      return { ok: true };
    },
    groups_chat_send: async (id, text, replyTo, voice) => {
      const c = window.__gchat[id], q = replyTo && c.find(x => x.id === replyTo);
      const m = { id: c[c.length - 1].id + 1, nick: 'Steve', mine: true, text: voice ? '' : text, at: Date.now() / 1000,
        voice: voice ? { key: voice, dur: 3 } : undefined, reply: q ? { id: q.id, mine: q.mine, nick: q.nick, text: q.text } : undefined };
      c.push(m);
      return { ok: true, message: m };
    },
    groups_chat_delete: async (id, ids) => { window.__gchat[id] = window.__gchat[id].filter(m => !ids.includes(m.id)); return { ok: true, deleted: ids.length }; },
    profile_delete: async id => { st.profiles = st.profiles.filter(p => p.id !== id); if (st.active_profile === id) st.active_profile = 'main'; return { ok: true, ...(await api.profiles_get()) }; },
  };
}

wire();
let booted = false;
window.addEventListener('pywebviewready', () => { if (!booted) { booted = true; api = window.pywebview.api; boot(); } });
// демо-данные — только для проверки дизайна в обычном браузере (localhost:8766 или ?demo), в лаунчере ждём Python
const DEMO = location.port === '8766' || new URLSearchParams(location.search).has('demo');
if (DEMO) setTimeout(() => { if (!booted && !window.pywebview) { booted = true; api = mockApi(); boot(); } }, 1500);
