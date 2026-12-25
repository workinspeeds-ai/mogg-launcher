/* Mogg markup stays plain text on the wire. Never load a URL on the reader's PC. */
window.MoggFormat = (() => {
  const make = (tag, style, text) => {
    const el = document.createElement(tag);
    if (style) el.className = style;
    if (text) el.textContent = text;
    return el;
  };
  const button = (text,title,click,style) => {
    const b = make('button',style,text);
    b.type='button'; b.title=title; b.setAttribute('aria-label',title);
    b.onclick=e=>{e.preventDefault(); e.stopPropagation(); click(b);};
    return b;
  };
  function safe(raw) {
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,63}(?:[/?#][^\s\\"<>]*)?$/i.test(raw)) return;
    try {
      const url = new URL(raw);
      if (!url.username && !url.password && url.protocol==='https:') return url;
    } catch {}
  }
  function link(url, label, cls) {
    return button(label,url.href,()=>{ if (!FR.chat?.select) api.open_url(url.href); },cls);
  }
  function inline(root,source,group,links,depth=0) {
    if (depth>5) { root.append(source); return; }
    const token = /https:\/\/[^\s<>"|]+|@[a-z0-9_]{3,16}\b|\*\*|~~|\|\||\*|\x60/gi;
    const kinds={'**':'strong','*':'em','~~':'s','||':'span','\x60':'code'};
    let m, at=0;
    while ((m=token.exec(source))) {
      const k=m[0];
      let child;
      if (/^https:/i.test(k)) {
        const raw=k.replace(/[.,!?:;\)\]\}»*~]+$/,'');
        const url=safe(raw);
        if (!url) continue;
        token.lastIndex=m.index+raw.length;
        child=link(url,raw,'mf-link');
        links.push({url,raw});
      } else if (k[0]==='@') {
        if (!group) continue;
        child=make('span','fr-mention',k);
      } else {
        const close=source.indexOf(k,token.lastIndex);
        if (close<=token.lastIndex) continue;
        const body=source.slice(token.lastIndex,close);
        child=make(kinds[k]);
        if (k==='||') {
          child.className='mf-cover';
          child.tabIndex=0;
          child.setAttribute('role','button');
          child.setAttribute('aria-label','Показать скрытый текст');
          child.textContent='Скрытый текст';
          const show=()=>{ const part=make('span'); inline(part,body,group,[],depth+1); child.replaceWith(part); };
          child.onclick=e=>{ e.stopPropagation(); show(); };
          child.onkeydown=e=>{ if(e.key==='Enter'||e.key===' '){e.preventDefault();show();} };
        } else if(k==='\x60') child.textContent=body;
        else inline(child,body,group,links,depth+1);
        token.lastIndex=close+k.length;
      }
      if(at<m.index) root.append(source.slice(at,m.index));
      root.append(child);
      at=token.lastIndex;
    }
    if(at<source.length) root.append(source.slice(at));
  }
  function render(el,text,card,group) {
    const links=[];
    el.replaceChildren();
    const lines=String(text||'').split('\n');
    lines.forEach((s,i)=>{
      if(i) el.append('\n');
      const prefix=/^(> |[-•] |\d+\. )/.exec(s);
      if (!prefix) return inline(el,s,group,links);
      const q=prefix[1]==='> ';
      const row=make('span',q?'mf-quote':'mf-bullet');
      if(!q) row.append(/^\d/.test(prefix[1])?prefix[1]:'• ');
      inline(row,s.slice(prefix[1].length),group,links);
      el.append(row);
    });
    if (!links.length) return;
    const {url,raw}=links[0];
    if (window.MoggChatTools?.videos(el,links,card)) return;
    const box=link(url,'','mf-card');
    const info=make('span','mf-meta');
    info.append(make('span','mf-domain',url.hostname));
    if(card && card.url===raw) {
      if(card.title) info.append(make('strong','',card.title.slice(0,96)));
      if(card.description) info.append(make('span','mf-desc',card.description.slice(0,165)));
      if(typeof card.image==='string' && /^\/9j\/[A-Za-z0-9+/]{1,4134}={0,2}$/.test(card.image)) {
        const img=make('img'); img.alt=''; img.loading='lazy'; img.onerror=()=>img.remove();
        img.src='data:image/jpeg;base64,'+card.image; box.append(img);
      }
    }
    if(info.childNodes.length===1) info.append(make('strong','',url.pathname==='/'?'Открыть сайт ↗':url.pathname.slice(0,80)));
    box.append(info);
    el.append(box);
  }
  function mount(c) {
    const inp=document.getElementById('frChatIn'), form=inp.form;
    const panel=make('div','mf-tools');
    panel.hidden=true;
    const toggle=button('Tt','Формат текста',b=>{
      panel.hidden=!panel.hidden;
      b.setAttribute('aria-expanded',String(!panel.hidden));
      inp.focus();
    },'mf-toggle');
    toggle.onmousedown=e=>e.preventDefault();
    inp.after(toggle,panel);
    const card=make('label','mf-auto');
    const opt=make('input'); opt.type='checkbox'; opt.checked=true;
    card.append(opt,make('span','','Загрузить карточку сайта при отправке'));
    card.title='Mogg обратится к сайту на этом компьютере. Ссылка не загружается у получателя.';
    card.hidden=true;
    form.append(card);
    function size() {
      inp.style.height='auto';
      inp.style.height=Math.min(105,Math.max(44,inp.scrollHeight+2))+'px';
      card.hidden=c.edit || !!c.files?.length || !!window.ChatPlus?.ttl(c) || !/https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(inp.value);
    }
    function format(code) {
      if(inp.readOnly) return;
      const a=inp.selectionStart,b=inp.selectionEnd,s=inp.value;
      const prefix=code.endsWith(' ');
      let start=a, end=b, replacement, left;
      if(prefix){
        start=s.lastIndexOf('\n',a-1)+1;
        const lines=s.slice(start,end).split('\n');
        const remove=lines.every(l=>l.startsWith(code));
        replacement=lines.map(l=>remove?l.slice(code.length):code+l).join('\n');
        left=replacement.length;
      } else {
        const undo=a>=code.length && s.slice(a-code.length,a)===code && s.slice(b,b+code.length)===code;
        if(undo){ start-=code.length; end+=code.length; }
        replacement=undo?s.slice(a,b):code+s.slice(a,b)+code;
        left=undo?0:code.length;
      }
      if(s.length-(end-start)+replacement.length>inp.maxLength) return toast('Слишком длинное сообщение','Лимит с разметкой — 500 символов','warn');
      inp.setRangeText(replacement,start,end,'end');
      inp.focus();
      inp.setSelectionRange(start+left,start+left+(prefix?0:b-a));
      inp.dispatchEvent(new Event('input',{bubbles:true}));
    }
    for(const [code,label,title] of [['**','Ж','Жирный · Ctrl+B'],['*','К','Курсив · Ctrl+I'],['~~','З','Зачёркнутый'],['||','◍','Скрытый текст'],['\x60','<>','Код'],['> ','❞','Цитата'],['- ','☷','Список']]){
      const b=button(label,title,()=>format(code),'mf-tool');
      b.onmousedown=e=>e.preventDefault(); panel.append(b);
    }
    panel.append(button('↗','Ссылка HTTPS',()=>{
      if(!inp.readOnly && !safe(inp.value.slice(inp.selectionStart,inp.selectionEnd)) && inp.value.length+8<=inp.maxLength) {
        inp.setRangeText('https://',inp.selectionStart,inp.selectionStart,'end');
        inp.dispatchEvent(new Event('input',{bubbles:true}));
      }
      inp.focus();
    },'mf-tool'));
    const close=()=>{panel.hidden=true; toggle.setAttribute('aria-expanded','false');};
    form.addEventListener('focusout',e=>{ if(!form.contains(e.relatedTarget)) close(); });
    inp.addEventListener('input',size);
    inp.addEventListener('focus',size);
    inp.addEventListener('keydown',e=>{
      if(e.defaultPrevented || e.isComposing || e.keyCode===229) return;
      if(e.key==='Escape') close();
      if((e.ctrlKey||e.metaKey) && ['KeyB','KeyI'].includes(e.code)){
        e.preventDefault();format(e.code==='KeyB'?'**':'*');
      }else if(e.key==='Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();form.requestSubmit();
      }
    });
    form.addEventListener('submit',()=>{close();size();});
    c.resizeComposer=size;
    c.cardAllowed=()=>opt.checked && !card.hidden;
    size();
  }
  return {mount,render};
})();
