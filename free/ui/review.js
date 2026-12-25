'use strict';
/* «Как вам наш лаунчер?» — после 5 часов в лаунчере, при следующем запуске. 5 звёзд и, по желанию, пара слов.
   Отзыв уходит на сайт в «Отзывы» (звёзды — сразу, текст — после проверки). Есть интернет или нет — не важно, уйдёт позже. */
const RV_LABEL = ['', 'Ужасно', 'Плохо', 'Нормально', 'Хорошо', 'Отлично!'];
const RV_STAR = '<svg viewBox="0 0 24 24"><path d="m12 2.6 2.9 6 6.6.8-4.9 4.6 1.3 6.5L12 17.3l-5.9 3.2 1.3-6.5-4.9-4.6 6.6-.8Z"/></svg>';

function reviewOpen(auto = false, mine = null) {
  if (auto && document.body.classList.contains('mogg-mini')) return;
  let stars = mine ? mine.stars : 0;
  const card = openModal(`<div class="rv-head"><div class="rv-logo"><img src="icon.png" alt=""></div>
      <h2>Как вам наш лаунчер?</h2><p class="muted">Оцените честно — это займёт пару секунд и очень поможет нам стать лучше.</p>
      <button class="m-x" title="Позже">${X_ICON}</button></div>
    <div class="rv-stars" id="rvStars">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-s="${i}" title="${RV_LABEL[i]}">${RV_STAR}</button>`).join('')}</div>
    <div class="rv-label" id="rvLabel">Нажмите на звёздочку</div>
    <div class="rv-more" id="rvMore" hidden>
      <textarea id="rvText" maxlength="500" rows="3" placeholder="Хотите что-то добавить? Можно не писать"></textarea>
      <div class="rv-low" id="rvLow" hidden><span>Что нам исправить? Если что-то не работает —</span> <button type="button" class="linkbtn" id="rvReport">сообщите о проблеме</button></div>
      <p class="muted small rv-note">Отзыв появится на сайте mogglauncher.fun в разделе «Отзывы».</p>
    </div>
    <div class="m-actions">${auto ? '<button class="linkbtn" id="rvNever">Не спрашивать</button>' : ''}<span class="flex"></span>
      ${auto ? '<button class="btn ghost" id="rvLater">Позже</button>' : '<button class="btn ghost m-x2">Отмена</button>'}
      <button class="btn" id="rvSend" disabled>Отправить</button></div>`);
  card.classList.add('rv-card');
  const paint = n => $$('#rvStars button', card).forEach(b => b.classList.toggle('on', +b.dataset.s <= n));
  const pick = n => {
    stars = n;
    paint(n);
    $('#rvLabel', card).textContent = RV_LABEL[n];
    $('#rvLabel', card).className = 'rv-label s' + n;
    $('#rvMore', card).hidden = false;
    $('#rvLow', card).hidden = n > 3;
    $('#rvSend', card).disabled = false;
    SFX.select?.();
  };
  $$('#rvStars button', card).forEach(b => {
    b.onmouseenter = () => paint(+b.dataset.s);
    b.onclick = () => pick(+b.dataset.s);
  });
  $('#rvStars', card).onmouseleave = () => paint(stars);
  if (mine) { pick(mine.stars); $('#rvText', card).value = mine.text || ''; }
  let answered = false;
  const later = () => { if (auto && !answered) { answered = true; api.review_later(); } };
  card.querySelector('.m-x').onclick = () => { later(); closeModal(); };
  if ($('.m-x2', card)) $('.m-x2', card).onclick = closeModal;
  if ($('#rvLater', card)) $('#rvLater', card).onclick = () => { later(); closeModal(); };
  if ($('#rvNever', card)) $('#rvNever', card).onclick = () => { answered = true; api.review_never(); closeModal(); };
  $('#rvReport', card).onclick = () => { later(); closeModal(); setTimeout(() => reportOpen(), 250); };
  $('#rvSend', card).onclick = async () => {
    if (!stars) return;
    answered = true;
    $('#rvSend', card).disabled = true;
    const text = $('#rvText', card).value.trim();
    const r = await api.review_send(stars, text);
    if (!r || !r.ok) { $('#rvSend', card).disabled = false; answered = false; return toast('Не отправилось', 'Попробуй ещё раз', 'warn'); }
    SFX.success?.();
    card.innerHTML = `<div class="rv-thanks"><div class="rv-big">${stars >= 4 ? '💚' : '🤝'}</div><h2>Спасибо за отзыв!</h2>
      <p class="muted">${stars >= 4 ? 'Рады, что вам нравится. Расскажите о лаунчере друзьям 🙂' : 'Мы обязательно посмотрим, что можно улучшить.'}</p>
      ${text ? '<p class="muted small">Текст появится на сайте после быстрой проверки.</p>' : ''}
      ${r.queued ? '<p class="muted small">Сейчас нет связи с сайтом — отзыв уйдёт сам, как только она появится.</p>' : ''}
      <div class="m-actions"><span class="flex"></span><button class="btn ghost" id="rvSite">Все отзывы на сайте</button><button class="btn" id="rvOk">Готово</button></div></div>`;
    $('#rvOk', card).onclick = closeModal;
    $('#rvSite', card).onclick = () => { closeModal(); api.open_url('https://mogglauncher.fun/reviews'); };
  };
  // закрыли окно мимо кнопок (Esc, клик по фону) — считаем «позже»
  const obs = new MutationObserver(() => { if (!card.closest('.modal.open')) { later(); obs.disconnect(); } });
  obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
}

/* при запуске: прошло 5 часов — спросим, но не поверх других окон и не во время запуска игры */
document.addEventListener('data', function once() {
  document.removeEventListener('data', once);
  setTimeout(async function tryAsk(n = 0) {
    let st;
    try { st = await api.review_state(); } catch { return; }
    if (!st || !st.ask) return;
    if (document.querySelector('.modal.open') || S.state !== 'idle') { if (n < 20) setTimeout(() => tryAsk(n + 1), 15000); return; }
    reviewOpen(true);
  }, 4000);
});
/* лаунчер досчитал время из старых версий (журналы игры, время с сайта) и набралось 5 часов — спросим сейчас */
H.review_ask = () => setTimeout(async function tryNow(n = 0) {
  if (document.querySelector('.rv-card')) return;
  if (document.querySelector('.modal.open') || S.state !== 'idle') { if (n < 40) setTimeout(() => tryNow(n + 1), 15000); return; }
  let st; try { st = await api.review_state(); } catch { return; }
  if (st && st.ask) reviewOpen(true);
}, 3000);
$('#aboutReview').onclick = async () => { let st = null; try { st = await api.review_state(); } catch { } reviewOpen(false, st && st.mine); };
