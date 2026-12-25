(() => {
  const panel = document.getElementById('assistant');
  if (!panel) return;
  const form = panel.querySelector('form');
  const input = form.querySelector('input');
  const send = form.querySelector('[type=submit]');
  const log = panel.querySelector('.assistant-log');
  const greeting = log.firstElementChild.cloneNode(true);
  const clear = panel.querySelector('[data-assistant-clear]');
  const feedback = panel.querySelector('.assistant-feedback');
  const status = panel.querySelector('.assistant-status');
  const login = panel.querySelector('[data-assistant-login]');
  const messages = [];
  const documents = document.body.classList.contains('invite-edition') &&
    window.inviteDocumentChat?.({form, input, clear, show});
  let busy = false;
  let session = 0;

  const home = panel.closest('#page-home');
  if (home) {
    const main = home.parentElement;
    const slot = document.createElement('div');
    slot.className = 'assistant-slot';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'icon-btn assistant-size';
    toggle.setAttribute('aria-controls', panel.id);
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6"/><path d="M20 4l-6 6m0-6v6h6M4 20l6-6m0 6v-6H4"/></svg>';
    clear.after(toggle);
    let wide = false;
    let motion;

    function label() {
      toggle.title = wide ? 'Свернуть чат' : 'Развернуть чат';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-expanded', String(wide));
    }

    function resize(expand, animate = true) {
      if (wide === expand && !(motion && !animate)) return;
      const start = panel.getBoundingClientRect();
      const bottom = log.scrollHeight - log.clientHeight - log.scrollTop < 3;
      const scroll = log.scrollTop;
      if (motion) {
        motion.onfinish = null;
        motion.cancel();
      }
      motion = null;
      wide = expand;
      label();

      // Reuse the same form throughout, including while a reply is in flight.
      // The slot reserves the original space so the home page never jumps.
      function dock() {
        panel.classList.remove('assistant-wide');
        if (slot.isConnected) slot.replaceWith(panel);
      }
      function float() {
        if (!slot.isConnected) {
          slot.style.height = panel.offsetHeight + 'px';
          panel.replaceWith(slot);
          main.append(panel);
          panel.classList.add('assistant-wide');
        }
      }
      home.inert = wide;
      home.classList.toggle('assistant-focused', wide);
      if (wide) float();
      else dock();
      const end = panel.getBoundingClientRect();
      function finish() {
        motion?.cancel();
        if (!wide) dock();
        motion = null;
        if (bottom) log.scrollTop = log.scrollHeight;
        if (animate && home.classList.contains('active')) {
          (wide ? input : toggle).focus({preventScroll: true});
        }
      }
      log.scrollTop = bottom ? log.scrollHeight : scroll;
      if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches || !panel.animate) {
        finish();
        return;
      }
      float();
      const area = main.getBoundingClientRect();
      const frame = rect => ({
        top: (rect.top - area.top) + 'px', left: (rect.left - area.left) + 'px',
        width: rect.width + 'px', height: rect.height + 'px',
      });
      motion = panel.animate([frame(start), frame(end)], {
        duration: 280, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both',
      });
      motion.onfinish = finish;
    }
    label();
    toggle.addEventListener('click', () => resize(!wide));
    document.addEventListener('mogg:mini-enter', () => resize(false, false));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && wide && !document.querySelector('.modal.open, .call-dock.full, .doc-review[open]')) {
        resize(false);
      }
    });
    document.addEventListener('page', event => {
      if (event.detail !== 'home') resize(false, false);
    });
    document.addEventListener('mogg:account-changed', () => resize(false, false));
  }

  const errors = {
    assistant_quota: 'У Gemini временно закончился лимит запросов. Попробуй позже.',
    auth: 'Войди в аккаунт Mogg, чтобы отправить сообщение.',
    rate: 'Сейчас слишком много запросов. Попробуй чуть позже.',
    assistant_input: 'Сообщение или история получились слишком длинными. Сократи сообщение или начни новый чат.',
    assistant_blocked: 'По этому запросу помощник не смог ответить. Попробуй переформулировать.',
  };

  function show(text = '', needsLogin = false) {
    status.textContent = text;
    feedback.hidden = !text;
    login.hidden = !needsLogin;
  }

  function add(text, mine) {
    const bubble = document.createElement('p');
    bubble.className = 'assistant-message' + (mine ? ' mine' : '');
    bubble.textContent = text;
    log.append(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  }

  let activeReply = null;
  function write(reply, text) {
    const follow = log.scrollHeight - log.clientHeight - log.scrollTop < 8;
    if (!reply.node) {
      show();
      reply.node = add('', false);
    }
    reply.node.textContent = text;
    if (follow) log.scrollTop = log.scrollHeight;
  }
  if (typeof H !== 'undefined') H.assistant_delta = event => {
    const reply = activeReply;
    if (!reply || event.id !== reply.id || typeof event.delta !== 'string') return;
    reply.text += event.delta;
    write(reply, reply.text);
  };
  function reset() {
    if (documents) documents.reset();
    activeReply = null;
    messages.length = 0;
    log.replaceChildren(greeting.cloneNode(true));
    clear.disabled = true;
    show();
  }

  clear.addEventListener('click', () => {
    reset();
    input.focus();
  });

  document.addEventListener('mogg:account-changed', () => {
    session += 1;
    input.value = '';
    busy = send.disabled = false;
    reset();
  });

  login.addEventListener('click', async () => {
    const requestSession = session;
    try {
      const result = await api.friends_link_start();
      if (requestSession !== session) return;
      show(result.ok ? 'Подтверди вход в браузере и отправь сообщение ещё раз.' : errors.auth, !result.ok);
    } catch {
      if (requestSession === session) show(errors.auth, true);
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || busy || documents?.reading) return;
    const requestSession = session;
    busy = send.disabled = clear.disabled = true;
    if (documents) documents.lock(true);
    let payload;
    if (documents?.ready) {
      try { payload = await documents.preview(text); }
      catch { show('Не удалось показать текст. Документы не отправлены.'); }
      if (requestSession !== session) return;
      if (!payload) {
        busy = send.disabled = clear.disabled = false;
        documents.lock(false);
        input.focus();
        return;
      }
    }
    input.value = '';
    show('Готовлю ответ…');
    const pending = add(payload ? 'Документы · ' + payload.documents.length + '\n' + text : text, true);
    const turn = {role: 'user', text};
    const reply = activeReply = {id: Date.now() + '-' + session, text: '', node: null};
    try {
      const result = payload ? await api.invite_documents(payload) :
        await api.assistant_chat([...messages.slice(-8), turn], reply.id);
      if (requestSession !== session) return;
      if (!result?.ok || typeof result.reply !== 'string' || !result.reply.trim()) {
        show(errors[result?.error] || 'Помощник сейчас недоступен. Попробуй ещё раз позже.', result?.error === 'auth');
        pending.remove();
        reply.node?.remove();
        if (!input.value) input.value = text;
        return;
      }
      write(reply, result.reply);
      // Do not resend a confidential document conversation in ordinary chat.
      if (!payload) messages.push(turn, {role: 'model', text: result.reply});
      show();
    } catch {
      if (requestSession !== session) return;
      pending.remove();
      reply.node?.remove();
      if (!input.value) input.value = text;
      show('Помощник сейчас недоступен. Попробуй ещё раз позже.');
    } finally {
      if (requestSession === session) {
        activeReply = null;
        busy = send.disabled = false;
        if (documents) documents.lock(false);
        clear.disabled = !documents?.ready && log.childElementCount < 2;
      }
    }
  });
})();
