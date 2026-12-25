'use strict';
/* «Что нового» после обновления (текст — с сайта, те же записи, что на странице «Обновления») и «Совет дня» на главной. */

const NEWS_TAG = { new: 'Новое', better: 'Лучше', fix: 'Исправлено' };
const NEWS_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3l2.4 5 5.6.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.6-.8z"/></svg>';

function newsPick(o) {
  const l = (typeof I18N !== 'undefined' && I18N.lang) || (S.settings && S.settings.lang) || 'ru';
  return (o && (o[l] || o.ru)) || '';
}

/* since — с какой версии показать (пусто — только последнюю); auto — само после обновления (без интернета молчим) */
async function newsOpen(since, auto = false, n = 0) {
  if (auto && document.querySelector('.modal.open')) {  // открыто другое окно — покажем, когда его закроют
    if (n < 30) setTimeout(() => newsOpen(since, true, n + 1), 3000);
    return;
  }
  let r;
  try { r = await api.whats_new(since || null, auto ? 3 : 6); } catch { r = null; }
  if (!r || !r.ok || !r.items || !r.items.length) {
    if (!auto) toast('Не получилось загрузить', 'Список изменений лежит на сайте — проверь интернет', 'warn');
    return;
  }
  const card = openModal(`<div class="m-head"><div class="m-icon ok news-ico">${NEWS_ICON}</div>
      <div><h2>${auto ? `Лаунчер обновлён до ${esc(r.version)}` : 'Что нового'}</h2><p>${auto ? 'Вот что изменилось:' : 'Последние обновления лаунчера'}</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="news-list"></div>
    <div class="m-actions"><button class="btn ghost" id="newsAll">Все обновления</button><span class="flex"></span><button class="btn m-x2">Понятно</button></div>`, 'news-modal');
  const list = $('.news-list', card);
  for (const u of r.items) {  // текст ставим как текст — никакой разметки с сайта в окно не попадает
    const sec = document.createElement('div');
    sec.className = 'news-ver';
    const h = document.createElement('div');
    h.className = 'news-h';
    const v = document.createElement('b'); v.textContent = u.version;
    const t = document.createElement('span'); t.textContent = newsPick(u.title);
    const d = document.createElement('small'); d.textContent = (u.date || '').split('-').reverse().join('.');
    h.append(v, t, d);
    sec.append(h);
    for (const it of u.items || []) {
      const row = document.createElement('div');
      row.className = 'news-it';
      const tag = document.createElement('i');
      tag.className = 'news-tag ' + (NEWS_TAG[it.t] ? it.t : 'new');
      tag.textContent = NEWS_TAG[it.t] || NEWS_TAG.new;
      const p = document.createElement('span');
      p.textContent = newsPick(it);
      row.append(tag, p);
      sec.append(row);
    }
    list.append(sec);
  }
  $('.m-x2', card).onclick = closeModal;
  $('#newsAll', card).onclick = () => api.open_url('https://mogglauncher.fun/updates');
  if (auto && api.news_seen) api.news_seen(r.version);
}

/* ---------------------------------------------------------------- совет дня */
const TIPS = [
  'В звонке Ctrl+Shift+M выключает микрофон, а Ctrl+Shift+D — наушники.',
  'Открой мир в игре через Esc → «Открыть для сети» — друзья зайдут к тебе без своего сервера.',
  'Поделись сборкой с другом кодом из 6 символов: «Сборки» → «Поделиться».',
  'Слабый ПК? Включи «Оптимизацию» на главной — лаунчер сам подберёт моды и настройки.',
  'Перед большими модами создай отдельную сборку: основная останется чистой.',
  'Скриншоты из игры (F2) собираются в разделе «Скриншоты» — оттуда их можно отправить другу в чат.',
  'Статус «Ищу с кем поиграть» покажет друзьям, что ты хочешь поиграть вместе.',
  'В списке друзей видно, на каком сервере и в какой версии сейчас играет каждый.',
  'Нажми «Зайти к другу», и лаунчер сам выберет нужную версию и сервер.',
  'В настройках звонков можно выбрать микрофон, наушники и силу шумоподавления.',
  'Демонстрация экрана показывает весь монитор или только одно окно — выбираешь сам.',
  'Переписка и звонки защищены сквозным шифрованием: их не может прочитать даже наш сервер.',
  'Сверь код безопасности с другом (значок замка в чате) — так вы убедитесь, что вас никто не подслушивает.',
  'Голосовое сообщение — нажми значок микрофона в чате и говори до минуты.',
  'Правый клик по сообщению — ответить, переслать, закрепить или удалить.',
  'Группы на 3–10 друзей: общий чат и звонок для всей компании.',
  'Режим стримера в настройках прячет адреса серверов и переписку на скриншотах и в эфире.',
  'Вылетела игра? Лаунчер подскажет, какой мод виноват, и предложит отправить отчёт.',
  'Добавь любимые серверы в раздел «Серверы» — будет видно онлайн и пинг, а зайти можно в один клик.',
  'Свой скин можно поставить в разделе «Скины» — его увидят и друзья в Mogg.',
  'Пригласи друга по своей ссылке и получи рамку для аватарки, когда он наиграет 2 часа.',
  'Снимаешь видео? В разделе «Медиа» есть набор модов для съёмки: Replay Mod, шейдеры и плавный зум.',
  'Лаунчер обновляется сам — новые возможности приходят почти каждый день.',
  'Нашёл ошибку или есть идея? «О лаунчере» → «Сообщить о проблеме».',
];

function tipToday() {
  const d = new Date();
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000)) % TIPS.length;
}
const TIP = { i: 0 };

function tipInit() {
  const box = $('#tipCard');
  if (!box) return;
  let hidden = '';
  try { hidden = localStorage.getItem('mogg_tip_hidden') || ''; } catch { }
  if (hidden === new Date().toDateString()) { box.hidden = true; return; }
  TIP.i = tipToday();
  tipShow();
  box.hidden = false;
  $('#tipNext').onclick = () => { TIP.i = (TIP.i + 1) % TIPS.length; tipShow(); };
  $('#tipClose').onclick = () => {
    box.hidden = true;
    try { localStorage.setItem('mogg_tip_hidden', new Date().toDateString()); } catch { }
  };
}
function tipShow() {
  const p = $('#tipText');
  p.classList.remove('in');
  void p.offsetWidth;
  p.textContent = TIPS[TIP.i];
  p.classList.add('in');
}
