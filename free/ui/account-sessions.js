/* Per-device sessions for both launchers. Only opaque, per-viewer references enter JS. */
window.MoggSessions = (() => {
  const language = () => ['uk','en'].includes(S.settings?.lang) ? S.settings.lang : 'ru';
  const labels = {
    ru: ['Сеансы лаунчера','Здесь показано местное время. Заверши сеанс, если не узнаёшь устройство.',
      'Этот сеанс','Сейчас в сети','Вход','Последняя активность','Завершить','Отмена','Завершить сеанс?',
      'На этом устройстве потребуется снова войти в Mogg. Подписка и привязка Invite сохранятся.',
      'Загружаю устройства…','Не удалось получить данные. Проверь подключение.','Обновить','Сеанс завершён',
      'Сеанс уже закрыт','Слишком много запросов. Подожди минуту.','Закрыть','Примерное местоположение','Других сеансов нет','Часовой пояс устройства'],
    uk: ['Сеанси лаунчера','Час показано за місцевим часом. Заверши сеанс, якщо не впізнаєш пристрій.',
      'Цей сеанс','Зараз онлайн','Вхід','Остання активність','Завершити','Скасувати','Завершити сеанс?',
      'На цьому пристрої потрібно буде увійти в Mogg знову. Підписка й прив’язка Invite збережуться.',
      'Завантажую пристрої…','Не вдалося отримати дані. Перевір підключення.','Оновити','Сеанс завершено',
      'Сеанс уже закрито','Забагато запитів. Зачекай хвилину.','Закрити','Приблизне місцеперебування','Інших сеансів немає','Часовий пояс пристрою'],
    en: ['Launcher sessions','Times are local. Sign out any device you do not recognize.',
      'This session','Online now','Signed in','Last active','Sign out','Cancel','Sign out this device?',
      'This device will need to sign in again. Your Invite subscription and device binding will remain in place.',
      'Loading devices…','Could not load sessions. Check your connection.','Refresh','Signed out',
      'Session already closed','Too many requests. Wait a minute.','Close','Approximate location','No other sessions','Device time zone'],
  };
  const display = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="2.5" y="3.5" width="19" height="13" rx="2.5"/><path d="M12 17v3m-4 .5h8"/></svg>';
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function button(label, fn, cls = 'btn ghost sm') {
    const n = el('button', cls, label);
    n.type = 'button';
    n.onclick = fn;
    return n;
  }
  function mount(box) {
    const exit = box.querySelector('#frLogout');
    if (!exit || box.querySelector('#frSessions')) return;
    const b = button(null, open, 'icon-btn');
    b.id = 'frSessions';
    b.title = labels[language()][0];
    b.setAttribute('aria-label', b.title);
    b.innerHTML = display;
    exit.before(b);
  }
  function open() {
    const lang = language(), copy = labels[lang];
    const format = new Intl.DateTimeFormat(lang, {dateStyle:'medium', timeStyle:'short'});
    const date = stamp => format.format(new Date(stamp * 1000));
    const card = openModal('<div class="m-head"><div><h2></h2><p></p></div><button class="m-x">' + X_ICON +
      '</button></div><div class="ms-list"></div><div class="ms-foot"></div>', 'ms-dialog');
    card.querySelector('h2').textContent = copy[0];
    card.querySelector('p').textContent = copy[1];
    card.querySelector('.m-x').setAttribute('aria-label', copy[16]);
    const list = card.querySelector('.ms-list');
    const status = el('span');
    status.setAttribute('role','status');
    const refresh = button(copy[12], () => load());
    card.querySelector('.ms-foot').append(status, refresh);
    let active = true;
    const reset = () => closeModal();
    document.addEventListener('mogg:account-changed', reset);
    card.addEventListener('modalhide', () => {
      active = false;
      document.removeEventListener('mogg:account-changed', reset);
      list.replaceChildren();
    }, {once:true});

    async function request(id) {
      try { return await api.account_sessions(id); } catch { return null; }
    }
    function render(session) {
      const row = el('article', 'ms-item' + (session.current ? ' ms-current' : ''));
      const icon = el('div', 'ms-device'); icon.innerHTML = display;
      const body = el('div', 'ms-content');
      const head = el('div','ms-title');
      head.append(el('strong', '', [session.device, session.platform].filter(Boolean).join(' · ')));
      if (session.current || session.online)
        head.append(el('span','ms-online', session.current ? copy[2] : copy[3]));
      const kind = session.invite && session.device !== 'Mogg Invite' ? 'Mogg Invite · ' : '';
      body.append(head, el('p', '', kind + copy[4] + ' · ' + date(session.created)));
      if (!session.current && !session.online)
        body.append(el('p', '', copy[5] + ' · ' + date(session.lastSeen)));
      if (session.region)
        body.append(el('p','',copy[17] + ' · ' + session.region));
      else if (Number.isInteger(session.utcOffset)) {
        const n = Math.abs(session.utcOffset);
        const two = value => String(value).padStart(2,'0');
        const zone = 'UTC' + (session.utcOffset < 0 ? '-' : '+') + two(Math.floor(n/60)) + ':' + two(n%60);
        body.append(el('p','',copy[19] + ' · ' + zone));
      }
      row.append(icon, body);
      if (!session.current && session.id) {
        const remove = button(copy[6], () => {
          if (refresh.disabled) return;
          const prompt = el('div', 'ms-confirm');
          prompt.append(el('strong','',copy[8]), el('p','',copy[9]));
          const actions = el('div','ms-actions');
          const cancel = button(copy[7], () => { prompt.remove(); remove.hidden = false; remove.focus(); });
          const confirm = button(copy[6], async () => {
            if (refresh.disabled || !active) return;
            refresh.disabled = cancel.disabled = confirm.disabled = true;
            const r = await request(session.id);
            if (!active) return;
            refresh.disabled = cancel.disabled = confirm.disabled = false;
            if (r?.ok || r?.error === 'missing') {
              row.remove();
              load(r?.ok ? copy[13] : copy[14]);
            } else status.textContent = r?.error === 'rate' ? copy[15] : copy[11];
          }, 'btn sm ms-signout');
          actions.append(cancel, confirm);
          prompt.append(actions);
          remove.hidden = true;
          row.append(prompt);
          cancel.focus();
        }, 'linkbtn ms-end');
        row.append(remove);
      }
      return row;
    }
    async function load(message) {
      if (!active || refresh.disabled) return;
      refresh.disabled = true;
      status.textContent = message || copy[10];
      const result = await request(null);
      if (!active) return;
      refresh.disabled = false;
      if (!result?.ok || !Array.isArray(result.sessions)) {
        status.textContent = result?.error === 'rate' ? copy[15] : copy[11];
        return;
      }
      list.replaceChildren(...result.sessions.map(render));
      status.textContent = message || (result.sessions.length === 1 ? copy[18] : '');
    }
    load();
  }
  return {mount, open};
})();
