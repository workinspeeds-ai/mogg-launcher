(() => {
  const button = document.getElementById('btnMini');
  const caption = document.createElement('span');
  button.append(caption);
  const tabs = document.createElement('div');
  tabs.className = 'mini-tabs';
  tabs.innerHTML = '<button type="button" data-tab="friends"></button><button type="button" data-tab="home"></button>';
  document.getElementById('main').before(tabs);
  const title = document.querySelector('.titlebar');
  const friends = tabs.firstElementChild, assistant = tabs.lastElementChild;
  const badge = document.createElement('span');
  let active = false;
  let transition = false;
  let previous = 'home';
  const page = () => document.querySelector('#nav button.active')?.dataset.page || 'home';
  const copy = {
    ru: ['Мини-режим', 'Обычное окно', 'Друзья', 'Помощник', 'Не удалось изменить размер окна'],
    en: ['Mini mode', 'Full window', 'Friends', 'Assistant', 'Could not resize the window'],
    uk: ['Міні-режим', 'Звичайне вікно', 'Друзі', 'Помічник', 'Не вдалося змінити розмір вікна']
  };
  const labels = () => copy[document.documentElement.lang] || copy.ru;
  function paint() {
    const text = labels();
    button.title = text[active ? 1 : 0];
    caption.textContent = button.title;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(active));
    friends.replaceChildren(text[2], badge);
    assistant.textContent = text[3];
    for (const tab of tabs.children) {
      tab.setAttribute('aria-pressed', String(tab.dataset.tab === page()));
    }
  }
  function notifications() {
    const counter = document.getElementById('frBadge');
    badge.textContent = counter.classList.contains('show') ? counter.textContent : '';
  }
  new MutationObserver(notifications).observe(document.getElementById('frBadge'),
    {attributes:true, characterData:true, childList:true, subtree:true});
  new MutationObserver(paint).observe(document.documentElement, {attributes:true, attributeFilter:['lang']});

  async function change(enable, destination) {
    if (transition || active === enable) return;
    transition = true;
    button.disabled = true;
    try {
      if (enable) previous = page();
      const next = destination || (enable ? (document.querySelector('.assistant-wide') ? 'home' : 'friends') : previous);
      if (enable && document.querySelector('.assistant-wide')) {
        // Dock the existing live conversation before giving it the entire compact page.
        document.dispatchEvent(new CustomEvent('mogg:mini-enter'));
      }
      if (typeof api?.mini_mode === 'function') {
        if (!await api.mini_mode(enable)) throw Error('resize');
      } else if (!DEMO) throw Error('bridge');
      active = enable;
      document.body.classList.toggle('mogg-mini', active);
      if (page() !== next) go(next);
      paint();
      notifications();
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
        const box = document.querySelector('.page.active .fr-msgs, .page.active .assistant-log');
        if (box && box.scrollHeight - box.clientHeight - box.scrollTop < 120) box.scrollTop = box.scrollHeight;
      });
    } catch { toast(labels()[4], '', 'info'); }
    finally { transition = false; button.disabled = false; }
  }
  button.addEventListener('click', () => change(!active));
  for (const tab of tabs.children) tab.addEventListener('click', () => {
    if (active && page() !== tab.dataset.tab) go(tab.dataset.tab);
  });
  document.addEventListener('page', e => {
    if (!active) return;
    if (e.detail !== 'friends' && e.detail !== 'home') change(false, e.detail);
    else paint();
  });
  // A double-click on the mini button must not maximize the whole window.
  title.addEventListener('dblclick', e => {
    if (e.target.closest('#btnMini')) e.stopImmediatePropagation();
  }, true);
  paint();
})();
