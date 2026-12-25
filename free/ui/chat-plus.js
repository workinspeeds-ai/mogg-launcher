/* Chat tools shared by Free and Invite. Text and search stay on the client. */
window.ChatPlus = (() => {
  const timers = new Map([[0,'Без таймера'], [60,'1 минута'], [3600,'1 час'], [86400,'1 день'], [604800,'7 дней'], [2592000,'30 дней']]);
  const address = c => c.gid ? {gid:c.gid} : {nick:c.nick};
  const key = c => 'mogg.vanish.' + FR.nick + '.' + JSON.stringify(address(c));
  const ttl = c => c.onceTTL ?? (+localStorage.getItem(key(c)) || 0);
  const date = t => new Date(t*1000).toLocaleString('ru-RU', {day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'});
  const request = async (action, data={}) => {
    try { return await api.chat_desk(action, data); }
    catch { return {ok:false, error:'net'}; }
  };
  window.MoggChatHistory = (c, before=0) => request('history', {...address(c), before});
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  function button(label, fn, cls='btn ghost sm') {
    const b = node('button', cls, label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function icon(label, path, fn) {
    const b = button('', fn, 'icon-btn cp-icon');
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24">' + path + '</svg>';
    return b;
  }
  function panel(title, hint) {
    const card = openModal('<div class="m-head"><div><h2>'+esc(title)+'</h2><p>'+esc(hint)+'</p></div><button class="m-x" title="Закрыть">'+X_ICON+'</button></div><div class="cp-body"></div>', 'cp-dialog');
    const body = card.querySelector('.cp-body');
    body.alive = true;
    card.addEventListener('modalhide', () => {body.alive=false; body.querySelectorAll('audio').forEach(x=>x.pause());}, {once:true});
    return body;
  }
  document.addEventListener('mogg:account-changed', () => {
    if (document.querySelector('#modal.open .cp-body')) closeModal();
  });
  const errors = {
    members_changed:'Состав чата изменился. Проверь получателей и отправь текст заново',
    damaged:'Не удалось прочитать локальное сообщение',
    net:'Нет связи с сервером', auth:'Открой список друзей после входа в аккаунт',
    media:'Вложение недоступно', busy:'Идёт отправка, попробуй чуть позже', chat_blocked:'Отправка недоступна',
    queue_full:'Очередь заполнена', rate:'Слишком много запросов. Попробуй чуть позже', too_old:'Сообщение пролежало в очереди больше 30 дней'
  };
  function confirmAction(title,text) {
    toast(title,text,'ok',2600);
    const item=document.querySelector('#toasts .toast:last-child');
    if(item?.querySelector('h5')?.textContent===title) item.style.pointerEvents='none';
  }
  function warn(r) { toast('Сообщения', errors[r?.error] || 'Не удалось выполнить действие', 'warn'); }
  function home(box) {
    const b = icon('Избранное', '<path d="M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z"/>', notes);
    b.id = 'cpSaved';
    box.querySelector('#frLogout').before(b);
  }
  async function save(m) {
    const val = {text:m.text, author:frWho(m), voice:m.voice?.key, image:m.img?.key,
                 bundle:m.bundle, count:m.files?.length||0};
    if (val.count) toast('Избранное', 'Сохраняю файлы на этом компьютере…', 'info');
    const r = await request('save', val);
    if (r.ok) confirmAction('Сообщение в Избранном', 'Открой закладку в разделе «Друзья»');
    else warn(r);
  }
  function notes() {
    const body = panel('Избранное', 'Заметки и сохранённые сообщения этого аккаунта на этом компьютере.');
    const form = node('form', 'cp-row'), input = node('textarea'), list = node('div', 'cp-list');
    input.placeholder = 'Напиши себе…';
    input.maxLength = 4000;
    const add = node('button', 'btn sm', 'Сохранить');
    const clip = icon('Сохранить файлы на этом ПК', '<path d="M21 11 12 20A6 6 0 0 1 3.5 11.5l9-9A4 4 0 0 1 18 8L9 17a2 2 0 1 1-3-3l8-8"/>', async()=>{
      if(add.disabled) return;
      clip.disabled=add.disabled=true;
      let ids=[];
      try {
        const picked=await api.chat_files_pick();
        if(!picked.ok) return warn(picked);
        ids=picked.files.map(file=>file.id);
        if(!body.alive || !ids.length) return;
        const r=await request('save',{text:input.value,local:ids});
        if(!r.ok) return warn(r);
        input.value=''; load();
      } finally {
        if(ids.length) await api.chat_files_release(ids);
        clip.disabled=add.disabled=false;
      }
    });
    form.append(clip,input,add);
    body.append(form, list);
    let version = 0;
    async function load(before=0) {
      const current = ++version;
      const r = await request('notes',{before});
      if (!body.alive || current !== version) return;
      if (!r.ok) return warn(r);
      if (!before) list.replaceChildren();
      if (!before && !r.items.length) list.append(node('p','muted','Сохрани сообщение через правую кнопку мыши или добавь заметку.'));
      for (const note of r.items) {
        const card = node('article','cp-item'), ref = note.ref;
        const row = node('div','cp-row');
        row.append(node('small','', (note.author || 'Заметка')+' · '+date(note.created)));
        row.append(button('Удалить', async e => {
          if (!e.currentTarget.dataset.armed) {
            e.currentTarget.dataset.armed = 1;
            e.currentTarget.textContent = 'Удалить навсегда?';
            return;
          }
          const result = await request('delete',{ref});
          if (result.ok) load(); else warn(result);
        },'linkbtn'));
        card.append(row, node('p','cp-text',note.text));
        for (const f of note.files) {
          const opts = {ref,file:f.ref};
          if (f.photo) card.append(button('Открыть фото', async e=>{
            const b=e.currentTarget, result=await request('photo',opts);
            if (!result.ok) return warn(result);
            const image=node('img'); image.src=result.image; image.alt=f.name; b.replaceWith(image);
          }));
          card.append(button('Скачать · '+f.name, async ()=>{
            const result=await request('download',opts);
            if (!result.ok && !result.cancelled) warn(result);
          }));
        }
        if (note.image || note.voice) card.append(button(note.voice?'Прослушать':'Посмотреть фото', async e=>{
          const b=e.currentTarget, media=await request('media',{ref});
          if (!media.ok) return warn(media);
          const source=node(note.voice?'audio':'img'); source.controls=true; source.src=media.voice||media.image; b.replaceWith(source);
        }));
        list.append(card);
      }
      if (r.more) list.append(button('Ещё', e=>{e.currentTarget.remove(); load(r.items.at(-1).id);}));
    }
    form.onsubmit = async e=>{
      e.preventDefault();
      if (add.disabled || !input.value.trim()) return;
      add.disabled=true;
      const r = await request('save',{text:input.value.trim()});
      add.disabled=false;
      if (!r.ok) return warn(r);
      input.value=''; load();
    };
    input.onkeydown=e=>{if(e.key==='Enter' && !e.shiftKey){e.preventDefault();form.requestSubmit();}};
    load(); input.focus();
  }
  function menu(m, el) {
    const actions = [];
    const sel=getSelection(), t=el.querySelector('.fr-msg-t');
    const part=sel?.toString();
    if (part && t && t.contains(sel.anchorNode) && t.contains(sel.focusNode) && m.text.includes(part)) {
      actions.push(['reply','Ответить на выделенное',()=>{
        frSetReply(m);
        if (!FR.chat.reply) return;
        Object.assign(FR.chat.reply, {quote:part, original:m.text, text:part});
        $('#frReplyText').textContent='«'+part+'»';
        sel.removeAllRanges();
      }]);
    }
    if (!m.vanishAt && !m.call && !m.sys && m.e2e!=='fail' && (m.text || m.voice || m.img || m.files?.length))
      actions.push(['☆','В Избранное',()=>save(m)]);
    return actions;
  }
  function search(c) {
    const body=panel('Поиск в переписке','Поиск идёт на этом устройстве. Дата указана по местному времени.');
    const row=node('form','cp-row'), input=node('input'), day=node('input'), status=node('small'), list=node('div','cp-list');
    input.placeholder='Слово или фраза'; input.type='search'; day.type='date'; day.title='Дата';
    const go=node('button','btn sm','Найти'); row.append(input,day,go); body.append(row,status,list);
    let seq=0;
    row.onsubmit=async e=>{
      e.preventDefault();
      const id=++seq, query=input.value.trim().toLocaleLowerCase(), dateKey=day.value;
      list.replaceChildren();
      if (!query && !dateKey) {status.textContent='Введи текст или выбери дату'; return;}
      let before=0, found=0, scanned=0;
      const active=()=>body.alive && c===FR.chat && seq===id;
      while (active()) {
        status.textContent='Ищу… Проверено сообщений — '+scanned;
        const r=await window.MoggChatHistory(c,before);
        if (!active()) return;
        if (!r.ok) {status.textContent=errors[r.error]||'Поиск прерван';return;}
        const page=r.messages;
        scanned+=page.length;
        for (const m of [...page].reverse()) {
          if (m.sys || m.e2e==='fail' || (m.vanishAt && m.vanishAt*1000<=Date.now())) continue;
          if (query && !(m.text||'').toLocaleLowerCase().includes(query)) continue;
          const dt=new Date(m.at*1000);
          if (dateKey && new Date(dt.getTime()-dt.getTimezoneOffset()*60000).toISOString().slice(0,10)!==dateKey) continue;
          found++;
          const match=button('',()=>{
            closeModal();
            if (!c.msgs.has(m.id)) {
              const frag=document.createDocumentFragment();
              for (const entry of page) {
                if (c.msgs.has(entry.id) || (entry.vanishAt && entry.vanishAt*1000<=Date.now())) continue;
                c.msgs.set(entry.id,entry); frag.append(frBubble(entry));
              }
              $('#frMsgs').prepend(frag);
              frEmpty();
            }
            frJump(m.id);
          },'cp-item');
          match.append(node('small','',frWho(m)+' · '+date(m.at)), node('p','cp-text',m.text|| (m.voice?'Голосовое':'Вложение')));
          if (m.vanishAt) match.dataset.vanish=m.vanishAt;
          list.append(match);
        }
        if (!r.more || !page.length || page[0].id===before) break;
        before=page[0].id;
        await new Promise(resolve=>setTimeout(resolve,70));
      }
      if(active()) status.textContent=found ? 'Найдено — '+found : 'Совпадений нет';
    };
    input.focus();
  }
  function stamp(el,m) {
    if (m.nonce) el.dataset.nonce=m.nonce;
    if (!m.vanishAt || el.dataset.vanish) return;
    el.dataset.vanish=m.vanishAt;
    el.append(node('span','cp-expire','Исчезнет '+date(m.vanishAt)));
  }
  function updateTimer(c) {
    c.resizeComposer?.();
    const b=$('#cpTimer');
    if (!b || FR.chat!==c) return;
    b.classList.toggle('cp-active',Boolean(ttl(c)));
    b.title='Таймер и отправка · '+timers.get(ttl(c))+(c.onceTTL!=null?' для одного сообщения':'');
    const hint=$('#cpHint');
    hint.hidden=!ttl(c) && c.onceTTL==null;
    hint.textContent=(c.onceTTL!=null?'Одно сообщение':'Мои новые сообщения')+' · '+timers.get(ttl(c));
  }
  function consume(c) { delete c.onceTTL; updateTimer(c); }
  async function enqueue(c,item) {
    const r = await request('send',{...address(c), text:item.text, ttl:item.ttl??ttl(c), due:item.due||0,
      preview:item.preview === true, reply_to:item.reply, quote:item.quote, original:item.original, mentions:frMentionNicks(c,item.text)});
    if (r.ok && item.el) {
      item.el.dataset.nonce=r.nonce; item.el.title='В очереди до подтверждения доставки';
    }
    return r;
  }
  function timing(c) {
    const body=panel('Таймер и отправка','Таймер отсчитывается с момента отправки. Собеседник может сохранить копию.');
    const row=node('div','cp-row'), scope=node('select'), lifetime=node('select');
    scope.append(new Option('Следующее сообщение','one'),new Option('Все мои новые в этом чате','all'));
    for (const [v,label] of timers) lifetime.append(new Option(label,v));
    lifetime.value=ttl(c); scope.value=c.onceTTL==null?'all':'one';
    row.append(scope,lifetime,button('Применить',()=>{
      if (scope.value==='one') c.onceTTL=+lifetime.value;
      else { delete c.onceTTL; localStorage.setItem(key(c),lifetime.value); }
      updateTimer(c); closeModal();
    }));
    const calendar=node('input'); calendar.type='datetime-local';
    const dt=new Date(Date.now()+3600000);
    calendar.value=new Date(dt.getTime()-dt.getTimezoneOffset()*60000).toISOString().slice(0,16);
    const msg=$('#frChatIn'), text=msg.value.trim();
    const plan=node('div','cp-row');
    const schedule=button('Отложить', async ()=>{
      const due=Math.floor(new Date(calendar.value).getTime()/1000);
      if (!due || due<=Date.now()/1000 || due>Date.now()/1000+31536000) return toast('Выбери будущее время в пределах года','','warn');
      if(c!==FR.chat || !text || c.edit || c.files?.length || c.blocked || schedule.disabled) return;
      const reply=c.reply;
      schedule.disabled=true;
      const r=await enqueue(c,{text,reply:reply?.id,original:reply?.original,quote:reply?.quote,ttl:+lifetime.value,due});
      if (!r.ok) {schedule.disabled=false;return warn(r);}
      if (c===FR.chat && msg.value.trim()===text) {
        msg.value=''; frDraftSet(c,'');frSetReply(null);consume(c);
      }
      if (body.alive) closeModal();
      confirmAction('В очереди · '+date(due),'Ждём подтверждения сервера');
    },'btn sm');
    schedule.disabled=!text||c.edit||c.files?.length>0||c.blocked;
    plan.append(calendar,schedule);
    body.append(row,node('h3','','Отправить позже'),node('p','muted',schedule.disabled?
      'Введи текст в чате без вложений, затем открой таймер.':text),plan,node('small','','Местное время. После подтверждения сервер отправит текст, даже если ты закроешь Mogg.'));
    const list=node('div','cp-list');
    body.append(node('h3','','Очередь'),list);
    async function refresh() {
      const local=await request('outbox',address(c));
      const remote=await request('list',address(c));
      if(!body.alive) return;
      list.replaceChildren();
      const pool=new Map((local.items||[]).map(x=>[x.nonce,x]));
      for(const m of remote.messages||[]) pool.set(m.nonce,m);
      for(const m of pool.values()) {
        const card=node('article','cp-item');
        const label=m.state==='blocked'?'Не доставлено · изменились права или состав чата':m.state?'На сервере':m.error?'Не доставлено':'На этом ПК · ждёт связи или ключей';
        card.append(node('small','',label+(m.due?' · '+date(m.due):'')),node('p','cp-text',m.text));
        if(m.state!=='blocked') card.append(button('Отменить отправку', async ()=>{
          const r=await request(m.state?'cancel':'discard',{nonce:m.nonce});
          if (!r.ok) warn(r);
          else document.querySelectorAll('.fr-msg.pending').forEach(el=>{if(el.dataset.nonce===m.nonce)el.remove();});
          refresh();
        }));
        list.append(card);
      }
      if(!remote.ok) list.append(node('small','','Серверная очередь недоступна'));
      else if(!pool.size) list.append(node('small','','Нет сообщений в очереди'));
    }
    refresh();
  }
  function mount(c) {
    const searchBtn=icon('Поиск по переписке','<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',()=>search(c));
    searchBtn.id='cpSearch';
    $('#frTheme').before(searchBtn);
    const timerBtn=icon('Таймер и отправка','<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',()=>timing(c));
    timerBtn.id='cpTimer'; $('#frShot').before(timerBtn);
    const hint=button('',()=>timing(c),'cp-hint'); hint.id='cpHint'; $('#frChatForm').before(hint);
    updateTimer(c);
    $('#frChatIn').addEventListener('keydown',e=>{
      if(e.key==='Enter' && e.ctrlKey){e.preventDefault();timing(c);}
    });
    c.restoreQueue=request('outbox',address(c));
  }
  function synced(c,r) {
    c.serverDiff=r.now ? r.now*1000-Date.now() : 0;
    if (c.restoreQueue) {
      c.restoreQueue.then(out=>{
        if(FR.chat!==c || !out.ok) return;
        const box=$('#frMsgs');
        for(const m of out.items) {
          if(m.due || [...box.querySelectorAll('[data-nonce]')].some(n=>n.dataset.nonce===m.nonce)) continue;
          const el=frBubble({mine:true,text:m.text,at:Date.now()/1000});
          el.classList.add(m.error?'failed':'pending');
          el.dataset.nonce=m.nonce; el.dataset.text=m.text;
          box.append(el);
        }
        frEmpty();
      });
      c.restoreQueue=null;
    }
  }
  H.chat_delivery = d=>{
    if (d.scheduled && !d.error) confirmAction('Отправка подтверждена','Можно закрыть лаунчер');
    if(d.error) warn(d);
    const c=FR.chat;
    if(!c) return;
    if(d.error) {
      for(const el of document.querySelectorAll('#frMsgs .pending')) if(el.dataset.nonce===d.nonce) {
        el.classList.remove('pending'); el.classList.add('failed'); el.title='Не отправлено · проверь очередь';
      }
    } else frChatPoll();
  };
  setInterval(()=>{
    if(!FR.chat) return;
    const ids=[], now=Date.now()+(FR.chat.serverDiff||0);
    for(const el of document.querySelectorAll('[data-vanish]')) {
      if(+el.dataset.vanish*1000>now) continue;
      if(el.dataset.id) ids.push(+el.dataset.id);
      el.remove();
    }
    if(ids.length) frRemoveMsgs(ids);
  },500);
  async function retry(el) {
    const r=await request('retry',{nonce:el.dataset.nonce});
    if (r.ok) {el.classList.replace('failed','pending');el.title='Ожидает отправки';}
    else toast('Проверь очередь','Открой таймер у строки ввода. Возможно, изменились участники чата.','warn');
  }
  return {home,mount,ttl,consume,menu,stamp,enqueue,synced,retry};
})();

