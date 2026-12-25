/* Free + Invite. Only the current chat can opt into translation. No messages are persisted here. */
window.MoggChatTools = (() => {
  const ui = () => document.documentElement.lang || 'ru';
  const l = (ru,en,uk) => ui()==='en' ? en : ui()==='uk' ? uk : ru;
  const node = (tag, cls, text) => {
    const n=document.createElement(tag); n.className=cls;
    if(text!==undefined)n.textContent=text;
    return n;
  };
  function button(label, fn, cls='mt-btn') {
    const b=node('button',cls,label); b.type='button';
    b.onclick=e=>{e.preventDefault();e.stopPropagation();fn();}; return b;
  }
  const nos = () => l('Отмена','Cancel','Скасувати');
  const stop = () => l('Выключить','Turn off','Вимкнути');
  const icon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5h12M8 3v2m3 0c-.5 6-4 10-9 12m2-9c1 3 4 6 7 7m1 6 5-12 5 12m-8-4h6"/></svg>';
  const protectedText = /(?:\b(?:https?:\/\/|www\.)[^\s<>]+|[\w.+-]+@[\w.-]+|@[\w.]+|[0-9]{4,}|(?:\d+\.){3}\d+(?::\d+)?|\x60[^\x60]*\x60)/gi;
  const sensitive = /(?:e2e1:|-----BEGIN|password|token\s*[:=]|парол[ья]|bearer\s|api[_ -]?key|токен|[a-z\d]{26,}|(?:^|\s)\/\w+|\|\||\b[a-z]:[\\/]|file:\/|\\\\[^\\]+\\)/i;
  function clean(m) {
    if(!m || !m.id || m.sys || m.call || m.voice || m.poll || m.deleted || m.vanishAt || m.e2e==='fail' ||
       typeof m.text!=='string' || m.text.length>500 || sensitive.test(m.text))return '';
    const s=m.text.replace(protectedText,'[…]').trim();
    return s.length<=500 && /\p{L}/u.test(s) ? s : '';
  }
  const codes = {
    en:'hello hi hey what is that how are you your where here we they have can this the will my just for play game ready meet when want today tomorrow please thanks let lets come and with there see join yes later now server online good morning evening test',
    ru:'привет как что где уже есть давай когда хорошо да нет спасибо играть тебя твой это дела меня сейчас завтра ты жду могу пойдём пойдем будет чтобы очень',
    uk:'привіт справи можеш сьогодні дякую так зараз немає грати тільки коли чому',
    es:'hola como cómo estás gracias puedes jugar quiero vamos mañana amigo dónde que para con hay hoy buenos noches',
    fr:'bonjour salut comment ça merci est pour vous demain très bien suis jouer peux quand une',
    de:'hallo guten danke bist wie geht gehts wir ich spielen du das heute morgen bitte mit',
    it:'ciao come stai grazie oggi bene domani giocare ciao',
    pl:'cześć jak dzięki dzisiaj jutro nie możemy kiedy',
    pt:'olá você tudo obrigado hoje jogar amanhã',
    tr:'merhaba nasılsın teşekkür bugün yarın',
  };
  const hints=new Map();
  for(const [lang,list] of Object.entries(codes))for(const word of list.split(' '))hints.set(word,lang);
  const model=new Map();
  const scripts=[['ja',/[\u3040-\u30ff]/u],['zh',/\p{Script=Han}/u],['ko',/\p{Script=Hangul}/u],
    ['el',/\p{Script=Greek}/u],['he',/\p{Script=Hebrew}/u],['th',/\p{Script=Thai}/u],['hy',/\p{Script=Armenian}/u],
    ['ka',/\p{Script=Georgian}/u],['bn',/\p{Script=Bengali}/u],['ta',/\p{Script=Tamil}/u],
    ['Devanagari',/\p{Script=Devanagari}/u],['Arabic',/\p{Script=Arabic}/u],['Cyrillic',/\p{Script=Cyrillic}/u],
    ['Latin',/\p{Script=Latin}/u]];
  function language(text) {
    const words=text.toLowerCase().replace(/[\p{L}_]*[\d_][\p{L}_\d]*/gu,' ').match(/\p{L}+/gu)||[];
    const s=' '+words.join(' ')+' ';
    if(s.length<4)return '';
    const group=scripts.find(([_,rx])=>rx.test(s))?.[0];
    if(!group || group.length===2)return group||'';
    const votes=new Map();
    const add=(code,n)=>votes.set(code,(votes.get(code)||0)+n);
    for(const word of words)if(hints.has(word))add(hints.get(word),12);
    if(group==='Cyrillic' && /[іїєґ]/.test(s))add('uk',9);
    if(!model.has(group)){
      const freq=new Map();
      for(const [code,row] of Object.entries(window.MoggLanguageData?.[group]||{})){
        row.split('|').forEach((tri,i)=>{
          if(!freq.has(tri))freq.set(tri,[]);
          freq.get(tri).push([code,1-i/300]);
        });
      }
      model.set(group,freq);
    }
    const freq=model.get(group);
    for(let i=0;i<s.length-2;i++){
      const rows=freq.get(s.slice(i,i+3));
      if(rows)for(const [code,w] of rows)add(code,w/Math.sqrt(rows.length));
    }
    const [a,b]=[...votes].sort((a,b)=>b[1]-a[1]);
    return a && a[1]>=1.2 && a[1]>=(b?.[1]||0)*1.13 ? a[0] : '';
  }
  const codeOf = s => /^([a-z]{2,3})(?:-|_|$)/.exec(String(s).toLowerCase())?.[1];
  function langName(code){
    try{return new Intl.DisplayNames([ui()],{type:'language'}).of(code);}catch{return code.toUpperCase();}
  }
  const title = code => l('Перевести чат на ','Translate chat to ','Перекласти чат на ')+langName(code);
  const single = () => l('Перевести сообщение','Translate message','Перекласти повідомлення');
  let active;
  const live = s => !!s && active===s && FR.chat===s.c && s.box.isConnected;
  const current = (s,m) => live(s) && s.c.msgs.get(m.id)?.text===m.text;
  const visible = s => live(s) && !document.hidden && document.getElementById('page-friends')?.classList.contains('active');
  function labelMessage(s,m){
    const text=clean(m);
    if(!text)return;
    const cached=s.data.get(m.id);
    if(cached?.source===m.text)return cached;
    const item={source:m.text,text,lang:language(text)};
    s.data.set(m.id,item);return item;
  }
  function offer(s) {
    if(s.dismissed || !s.target)return false;
    let other=0,local=0;
    const sample=[];
    for(const el of [...s.box.querySelectorAll('.fr-msg.them[data-id]')].slice(-16)){
      const item=labelMessage(s,s.c.msgs.get(+el.dataset.id));
      if(!item || !/\p{L}{2}/u.test(item.text))continue;
      if(item.lang===s.target)local++;
      else if(item.lang)other++;
      sample.push(item.text);
    }
    if(!sample.length || local>other)return false;
    const combined=sample.join(' ');
    const lang=language(combined);
    return (other>=2 && other>=2*local) ||
           (!local && combined.length>=14 && !!lang && lang!==s.target);
  }
  function pin(s,f) {
    const b=s.box, bottom=b.scrollHeight-b.scrollTop-b.clientHeight<35;
    f();if(bottom)b.scrollTop=b.scrollHeight;
  }
  function removeResult(el){
    el.querySelector('.mt-result')?.remove();
    el.classList.remove('mt-replaced');
  }
  function showResult(el,text,target,one) {
    removeResult(el);
    const original=el.querySelector('.fr-msg-t');
    if(!original)return;
    const block=node('div','mt-result'+(one?' mt-single':''));
    const out=node('span','mt-body',text);out.lang=target;out.dir='auto';
    block.append(out);
    const hide=l('Скрыть перевод','Hide translation','Сховати переклад');
    if(one)block.append(button(hide,()=>removeResult(el),'mt-small'));
    else if(!original.querySelector('button,.mf-cover')){
      el.classList.add('mt-replaced');
      const toggle=button('',()=>{
        const collapsed=el.classList.toggle('mt-replaced');
        toggle.textContent=collapsed?l('Оригинал','Original','Оригінал'):l('Свернуть','Collapse','Згорнути');
      },'mt-small');
      toggle.textContent=l('Оригинал','Original','Оригінал');block.append(toggle);
    }
    original.after(block);
  }
  function renderBar(s){
    const b=s.bar;
    if(!live(s))return;
    b.hidden=!s.auto && !offer(s);
    if(b.hidden)return;
    const key=[s.target,s.auto,s.paused,s.busy,s.waiting,s.error,ui()].join(':');
    if(key===s.barKey)return;
    s.barKey=key;
    b.innerHTML=icon;
    if(!s.auto){
      const x=button('×',()=>{s.dismissed=true;b.hidden=true;},'mt-btn mt-x');
      x.title=l('Скрыть','Hide','Сховати');x.setAttribute('aria-label',x.title);
      b.append(button(title(s.target),()=>confirmTranslation(s)),x);return;
    }
    const summary=s.error || (s.waiting ? l('В очереди','Queued','У черзі') : s.busy ? l('Перевожу…','Translating…','Перекладаю…') :
                  l('Перевод','Translation','Переклад')+' · '+langName(s.target));
    b.append(node('span','mt-state',summary));
    if(s.error)b.append(button(l('Повторить','Retry','Повторити'),()=>{s.error='';schedule(s);}));
    else b.append(button(s.paused?l('Перевод','Translation','Переклад'):l('Оригинал','Original','Оригінал'),()=>{
      s.paused=!s.paused;s.box.classList.toggle('mt-original',s.paused);
      renderBar(s);if(!s.paused)schedule(s);
    }));
    b.append(button(stop(),()=>disable(s),'mt-btn mt-off'));
  }
  function disable(s){
    s.epoch++;s.auto=false;s.paused=false;s.dismissed=true;s.error='';s.busy=false;s.waiting=false;
    s.data.clear();clearTimeout(s.timer);s.box.classList.remove('mt-original');
    s.box.querySelectorAll('.mt-result').forEach(n=>removeResult(n.parentElement));
    renderBar(s);
  }
  function schedule(s,delay=160){
    if(!live(s))return;
    clearTimeout(s.timer);
    s.timer=setTimeout(()=>pump(s),delay);
  }
  const errorText = r => r?.error==='rate' || r?.error==='assistant_quota'
    ? l('Лимит перевода','Translation limit','Ліміт перекладу') :
      l('Перевод недоступен','Translation unavailable','Переклад недоступний');
  const recent=[];
  function cooldown(){
    const now=Date.now();
    while(recent.length && recent[0]+61000<=now)recent.shift();
    return recent.length>=8 ? recent[0]+61000-now : 0;
  }
  async function translate(target,texts) {
    if(cooldown())return {ok:false,error:'rate'};
    recent.push(Date.now());
    try{return await api.chat_translate(target,texts,true);}catch{return {ok:false};}
  }
  async function pump(s){
    if(!live(s) || !s.target)return;
    for(const id of s.data.keys())if(!s.c.msgs.has(id))s.data.delete(id);
    renderBar(s);
    if(!s.auto || s.paused || s.busy || s.error || !visible(s))return;
    const jobs=[];
    let size=0;
    for(const el of [...s.box.querySelectorAll('.fr-msg[data-id]')].reverse()){
      const m=s.c.msgs.get(+el.dataset.id);
      const item=labelMessage(s,m);
      if(!item || item.lang===s.target || item.done || !/\p{L}{2}/u.test(item.text) ||
        (!item.lang && !/\p{L}\s+\p{L}/u.test(item.text) && /[\d_]/.test(item.text)))continue;
      if(size+item.text.length>2400 || jobs.length>=20)break;
      size+=item.text.length;jobs.push({m,el,item});
    }
    const delay=jobs.length ? cooldown() : 0;
    s.waiting=delay>0;
    if(s.waiting){renderBar(s);schedule(s,delay);return;}
    if(!jobs.length){renderBar(s);return;}
    const epoch=s.epoch;
    s.busy=true;renderBar(s);
    const r=await translate(s.target,jobs.map(x=>x.item.text));
    if(!live(s) || epoch!==s.epoch)return;
    s.busy=false;
    if(!r?.ok || r.translations?.length!==jobs.length)s.error=errorText(r);
    else pin(s,()=>jobs.forEach(({m,el,item},i)=>{
      if(!current(s,m) || !el.isConnected || s.data.get(m.id)!==item)return;
      item.done=true;
      if(r.translations[i]!==item.text)showResult(el,r.translations[i],s.target,false);
    }));
    renderBar(s);
    if(!s.error)schedule(s,450);
  }

  function dialog(name,extra=''){
    const card=openModal('<div class="m-head"><h2></h2><button class="m-x" type="button">×</button></div>','mt-dialog '+extra);
    card.querySelector('h2').textContent=name;
    card.querySelector('.m-x').setAttribute('aria-label',l('Закрыть','Close','Закрити'));
    return card;
  }
  function confirmTranslation(s,m,el){
    if(!live(s) || (m && (!current(s,m) || !clean(m))))return;
    const source=m?.text;
    const card=dialog(m?single():l('Перевести чат','Translate chat','Перекласти чат'));
    const choice=node('select','mt-select');
    choice.setAttribute('aria-label',l('Язык перевода','Translation language','Мова перекладу'));
    for(const code of new Set([s.target || 'ru','ru','uk','en','de','fr','es','it','pt','pl','tr','ja','zh','ko','ar','hi','kk','be'])){
      choice.add(new Option(langName(code),code));
    }
    const consent=m ? l(
      'Для перевода Mogg отправит этот расшифрованный текст через свой сервер в Google Gemini.',
      'Mogg will send this decrypted text through its server to Google Gemini for translation.',
      'Для перекладу Mogg надішле цей розшифрований текст через свій сервер у Google Gemini.'
    ) : l(
      'Пока открыт этот чат, Mogg будет отправлять расшифрованные тексты из загруженной переписки и новые сообщения через свой сервер в Google Gemini. Перевод можно отключить в любой момент.',
      'While this chat is open, Mogg will send decrypted texts from the loaded conversation and new messages through its server to Google Gemini. You can turn this off at any time.',
      'Поки цей чат відкритий, Mogg надсилатиме розшифровані тексти завантаженої розмови й нові повідомлення через свій сервер у Google Gemini. Переклад можна вимкнути будь-коли.'
    );
    card.append(choice,node('p','mt-description',consent+' '+l('Вложения не отправляются.','Attachments are excluded.','Вкладення не надсилаються.')));
    if(m)card.append(node('p','mt-preview',clean(m)));
    const actions=node('div','mt-actions');
    const go=button(l('Разрешить и перевести','Allow and translate','Дозволити й перекласти'),async()=>{
      const target=choice.value;
      closeModal();
      if(!visible(s))return;
      if(!m){
        disable(s); s.auto=true;s.dismissed=false;s.target=target;
        renderBar(s);schedule(s,0);return;
      }
      if(!current(s,m) || !el.isConnected || m.text!==source || !clean(m))return;
      const epoch=s.epoch;
      const run=Symbol();
      el.mtRun=run;
      const r=await translate(target,[clean(m)]);
      if(!current(s,m) || !el.isConnected || epoch!==s.epoch || m.text!==source || el.mtRun!==run)return;
      if(r?.ok && typeof r.translations?.[0]==='string'){
        const item=labelMessage(s,m);
        if(item)item.done=true;
        pin(s,()=>showResult(el,r.translations[0],target,true));
      }else toast(errorText(r),'','warn');
    },'btn mt-confirm');
    actions.append(button(nos(),closeModal,'btn ghost'),go);
    card.append(actions);
    card.addEventListener('modalhide',()=>card.querySelector('.mt-preview')?.remove(),{once:true});
  }
  function dispose(){
    if(!active)return;
    const s=active;
    active=null;
    s.observer.disconnect();s.pageObserver?.disconnect();
    s.bar.remove();disable(s);
    if(document.querySelector('#modal.open .mt-dialog'))closeModal();
  }
  function mount(c){
    dispose();
    const box=document.getElementById('frMsgs');
    if(!box)return;
    const bar=node('div','mt-bar');bar.hidden=true;
    box.before(bar);
    const s=active={box,bar,c,data:new Map(),epoch:0};
    s.observer=new MutationObserver(()=>schedule(s));
    s.observer.observe(box,{childList:true});
    const page=document.getElementById('page-friends');
    if(page){
      s.pageObserver=new MutationObserver(()=>schedule(s));
      s.pageObserver.observe(page,{attributes:true,attributeFilter:['class']});
    }
    (async()=>{
      let tag;
      try{tag=await api.chat_language();}catch{}
      if(!live(s) || s.auto)return;
      s.target=codeOf(tag)||codeOf(navigator.language)||codeOf(ui())||'ru';
      schedule(s,0);
    })();
  }
  function updated(c,m,el){
    const s=active;
    if(!live(s) || s.c!==c)return;
    if(s.data.get(m.id)?.source!==m.text || !clean(m)){
      s.data.delete(m.id);removeResult(el);
    }
    schedule(s);
  }
  function messageMenu(m,el){
    const s=active;
    return current(s,m) && clean(m) ? [[icon,single(),()=>confirmTranslation(s,m,el)]] : [];
  }
  function chatMenu({gid,nick}){
    const s=active;
    if(!live(s) || (gid ? gid!==s.c.gid : s.c.gid || nick!==s.c.nick))return [];
    return [[icon,s.auto?stop():title(s.target || 'ru'),()=>s.auto?disable(s):confirmTranslation(s)]];
  }
  document.addEventListener('mogg:account-changed',dispose);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(active);});
  function video(url){
    if(url.protocol!=='https:' || url.username || url.password || url.port)return;
    let id;
    if(url.hostname==='youtu.be')id=/^\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
    else if(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(url.hostname)){
      id=url.pathname==='/watch'?url.searchParams.get('v'):/^\/(?:shorts|embed|live)\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
    }else if(url.hostname==='www.youtube-nocookie.com')id=/^\/embed\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
    if(!id || !/^[a-zA-Z0-9_-]{11}$/.test(id))return;
    const time=url.searchParams.get('t') || url.searchParams.get('start') || '';
    const p=/^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,6})s?)?$/.exec(time);
    const start=p?(+p[1]||0)*3600+(+p[2]||0)*60+(+p[3]||0):0;
    return {id,start};
  }
  function watch({id,start}){
    if(FR.chat?.select)return;
    const card=dialog('YouTube','mt-player');
    const frame=node('iframe','mt-frame');
    frame.title='YouTube';
    frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
    frame.allow='fullscreen; encrypted-media; picture-in-picture';
    frame.referrerPolicy='strict-origin';
    frame.src='https://www.youtube-nocookie.com/embed/'+id+'?playsinline=1'+(start?'&start='+start:'');
    const footer=node('div','mt-footer');
    const open=l('Открыть на YouTube ↗','Open on YouTube ↗','Відкрити на YouTube ↗');
    const link='https://www.youtube.com/watch?v='+id+(start?'&t='+start:'');
    footer.append(node('span','',l('Видео недоступно?','Video unavailable?','Відео недоступне?')),
      button(open,()=>{closeModal();api.open_url(link);},'btn ghost'));
    card.append(frame,footer);
    card.addEventListener('modalhide',()=>frame.remove(),{once:true});
  }
  function videos(el,links,card){
    const anchors=el.querySelectorAll('.mf-link');
    let first=false;
    links.forEach(({url,raw},i)=>{
      const v=video(url);
      if(!v)return;
      if(anchors[i])anchors[i].onclick=e=>{e.preventDefault();e.stopPropagation();watch(v);};
      if(i!==0)return;
      first=true;
      const play=button('',()=>watch(v),'mf-card mt-youtube');
      const info=node('span','mf-meta');
      info.append(node('span','mf-domain','YouTube'));
      if(card?.url===raw && typeof card.title==='string')info.append(node('strong','',card.title.slice(0,96)));
      info.append(node('span','mt-play-hint',l('Смотреть в чате','Watch in chat','Дивитися в чаті')));
      play.append(node('span','mt-play','▶'),info);
      el.append(play);
    });
    return first;
  }
  return {mount,dispose,updated,chatMenu,messageMenu,videos};
})();
