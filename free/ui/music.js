(() => {
  const box = document.querySelector('.music-slot');
  const bar = box.parentElement;
  const player = box.querySelector('.music-player');
  const art = box.querySelector('img');
  const info = box.querySelector('.music-info');
  const label = info.querySelector('b');
  const artist = info.querySelector('span');
  const toggle = box.querySelector('.music-toggle');
  const buttons = [...box.querySelectorAll('button')];
  let generation = -1, track = null, hideTimer, locked = false;
  const copy = {
    ru: ['Музыка', 'Предыдущий трек', 'Пауза', 'Продолжить', 'Следующий трек', 'Не удалось переключить плеер'],
    uk: ['Музика', 'Попередній трек', 'Пауза', 'Продовжити', 'Наступний трек', 'Не вдалося перемкнути програвач'],
    en: ['Music', 'Previous track', 'Pause', 'Resume', 'Next track', 'Could not control the player']
  };
  const words = () => copy[document.documentElement.lang] || copy.ru;
  function captions() {
    player.setAttribute('aria-label', words()[0]);
    for (const b of buttons) {
      b.title = words()[{previous:1, pause:2, play:3, next:4}[b.dataset.music]];
      b.setAttribute('aria-label', b.title);
    }
  }
  function controls() {
    for (const b of buttons) {
      const available = !!track?.actions.includes(b.dataset.music);
      b.disabled = locked || !available;
      b.setAttribute('aria-disabled', String(!available));
    }
  }
  function failed() { toast(words()[5], '', 'info', 2500); }

  function render(state) {
    if (!state || !Number.isSafeInteger(state.generation) || state.generation <= generation) return;
    generation = state.generation;
    const prev = track;
    track = state.track;
    lyrics.track(track, generation);
    clearTimeout(hideTimer);
    controls();
    if (!track) {
      box.classList.remove('on');
      box.inert = true;
      if (!box.hidden) hideTimer = setTimeout(() => {
        box.hidden = true;
        bar.classList.remove('with-music');
        label.textContent = artist.textContent = '';
        art.removeAttribute('src');
      }, 245);
      return;
    }
    const changed = track.title !== prev?.title || track.artist !== prev?.artist || track.source !== prev?.source;
    if (changed) {
      label.textContent = track.title;
      artist.textContent = track.artist || track.source;
    }
    if (!prev || track.image !== prev.image) {
      art.hidden = true;
      art.removeAttribute('src');
      if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,1048576}$/.test(track.image)) {
        art.onload = () => { art.hidden = false; };
        art.src = track.image;
      }
    }
    toggle.dataset.music = track.playing ? 'pause' : 'play';
    box.classList.toggle('paused', !track.playing);
    captions();
    controls();
    if (!prev) {
      bar.classList.add('with-music');
      box.hidden = false;
      box.inert = false;
      requestAnimationFrame(() => { if (track) box.classList.add('on'); });
    } else if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const node of [info, box.querySelector('.music-art')]) {
        node.animate([{opacity:.25, transform:'translateY(4px)'}, {opacity:1, transform:'none'}],
          {duration:255, easing:'ease-out'});
      }
    }
  }

  for (const b of buttons) b.addEventListener('click', async () => {
    if (locked || b.disabled || !track) return;
    const action = b.dataset.music;
    locked = true;
    controls();
    try {
      if (!await api.music_control(generation, action)) failed();
    } catch { failed(); }
    finally { setTimeout(() => { locked = false; controls(); }, 350); }
  });
  const card = (() => {
    const panel=document.createElement('section');
    panel.className='music-poster';
    panel.id='music-poster';
    panel.hidden=true;
    panel.tabIndex=-1;
    panel.setAttribute('role','region');
    panel.innerHTML='<div class="mp-cover"><img hidden alt=""><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>'+
      '<div class="mp-title"><b dir="auto"></b><span dir="auto"></span></div>'+
      '<div class="mp-progress"><time></time><div><i></i></div><time></time></div>'+
      '<button class="mp-close" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg></button>';
    document.body.append(panel);
    const cover=panel.querySelector('.mp-cover'), picture=cover.querySelector('img'),
      text=panel.querySelector('.mp-title'), progress=panel.querySelector('.mp-progress'),
      [elapsed,total]=progress.querySelectorAll('time'), fill=progress.querySelector('i'),
      close=panel.querySelector('button'), thumb=player.querySelector('.music-art');
    let open=false, clock=null, timer, motions=[], sequence=0;
    // Keep a single set of command handlers, including their generation and busy checks.
    const keys=player.querySelector('.music-keys');
    const transport=keys.cloneNode(true);
    transport.classList.add('mp-controls');
    panel.append(transport);
    const originals=[...keys.querySelectorAll('button')];
    const copies=[...transport.querySelectorAll('button')];
    function syncControls(){
      originals.forEach((source,i)=>{
        const target=copies[i];
        target.dataset.music=source.dataset.music;
        target.title=source.title;
        target.setAttribute('aria-label',source.title);
        target.setAttribute('aria-disabled',String(source.disabled));
        target.disabled=source.disabled;
      });
    }
    copies.forEach((button,i)=>button.addEventListener('click',()=>{
      if(open && !button.disabled)originals[i].click();
    }));
    new MutationObserver(syncControls).observe(keys,{subtree:true,attributes:true,
      attributeFilter:['data-music','title','disabled','aria-disabled']});
    const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
    player.tabIndex=0;
    player.setAttribute('aria-controls',panel.id);
    player.setAttribute('aria-expanded','false');
    picture.onload=()=>{
      if (!picture.hasAttribute('src'))return;
      picture.hidden=false;
      try {
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=12;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(picture,0,0,12,12);
        const pixels=ctx.getImageData(0,0,12,12).data;
        const rgb=[0,0,0]; let sum=0;
        for(let i=0;i<pixels.length;i+=4){
          const [r,g,b]=pixels.subarray(i,i+3);
          const weight=1+(Math.max(r,g,b)-Math.min(r,g,b))/35;
          rgb[0]+=r*weight;rgb[1]+=g*weight;rgb[2]+=b*weight;sum+=weight;
        }
        const factor=Math.min(.74,72*sum/Math.max(...rgb,1));
        panel.style.backgroundColor='rgb('+rgb.map(c=>Math.round(11+c*factor/sum)).join(',')+')';
      } catch {}
    };
    function refresh(){
      if(!open || !track)return;
      const title=track.title, names=artist.textContent || track.artist || track.source;
      text.firstChild.textContent=title;
      text.lastChild.textContent=names;
      panel.setAttribute('aria-label',title+' — '+names);
      close.title=({uk:'Згорнути',en:'Collapse'})[document.documentElement.lang]||'Свернуть';
      close.setAttribute('aria-label',close.title);
      const image=art.getAttribute('src');
      if(image!==picture.getAttribute('src')){
        picture.hidden=true;
        panel.style.removeProperty('background-color');
        if(image)picture.src=image;else picture.removeAttribute('src');
      }
    }
    const format=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
    function tick(){
      clearTimeout(timer);
      if(!open || !track)return;
      progress.hidden=!clock;
      if(!clock)return;
      const speed=track.playing ? clock.rate : 0;
      const ms=Math.min(clock.duration,Math.max(0,clock.position+(performance.now()-clock.start)*speed));
      elapsed.textContent=format(ms);
      total.textContent=format(clock.duration);
      fill.style.width=(100*ms/clock.duration)+'%';
      if(speed>0 && ms<clock.duration && !document.hidden)timer=setTimeout(tick,120);
    }
    function layout(){
      const r=player.getBoundingClientRect();
      const width=Math.min(410,innerWidth-24,(innerHeight-36)/1.34);
      const height=Math.round(width*1.34);
      Object.assign(panel.style,{width:width+'px',height:height+'px',
        left:Math.max(12,Math.min(innerWidth-width-12,r.left+(r.width-width)/2))+'px',
        top:Math.max(12,Math.min(innerHeight-height-12,r.bottom-height))+'px'});
    }
    function show(value, instant=false){
      if(value===open || (value && !track))return;
      const id=++sequence;
      open=value;
      for(const motion of motions)motion.cancel();
      motions=[];
      player.setAttribute('aria-expanded',String(value));
      if(value){
        panel.hidden=false;
        layout();refresh();syncControls();
        panel.focus({preventScroll:true});
      }
      tick();
      const r=player.getBoundingClientRect(), end=panel.getBoundingClientRect();
      const done=()=>{
        if(sequence!==id)return;
        if(!open){
          panel.hidden=true;
          player.classList.remove('mp-covered');
          if(panel.contains(document.activeElement) && track)player.focus({preventScroll:true});
          if(!track){picture.removeAttribute('src');picture.hidden=true;panel.style.removeProperty('background-color');}
        }
        for(const m of motions)m.cancel();
        motions=[];
      };
      if(!value && instant){done();return;}
      const duration=instant||reduced()?0:420;
      function animate(node,frames){
        motions.push(node.animate(frames,{duration,easing:'cubic-bezier(.22,.8,.25,1)',fill:'both',
          direction:value?'normal':'reverse'}));
      }
      const dx=r.left-end.left,dy=r.top-end.top;
      animate(panel,[{clipPath:'inset(0 '+(end.width-r.width)+'px '+(end.height-r.height)+'px 0 round 16px)',
        transform:'translate('+dx+'px,'+dy+'px)',opacity:.78},{clipPath:'inset(0 0 0 0 round 21px)',transform:'none',opacity:1}]);
      function move(node,from){
        const a=from.getBoundingClientRect();
        const x=a.left-r.left-node.offsetLeft,y=a.top-r.top-node.offsetTop;
        const scale=node===cover?a.width/node.offsetWidth:.76;
        return 'translate('+x+'px,'+y+'px) scale('+scale+')';
      }
      animate(cover,[{transform:move(cover,thumb)},{transform:'none'}]);
      animate(text,[{transform:move(text,info),opacity:.35},{transform:'none',opacity:1}]);
      animate(progress,[{opacity:0},{opacity:0,offset:.46},{opacity:1}]);
      animate(transport,[{opacity:0},{opacity:0,offset:.45},{opacity:1}]);
      player.classList.add('mp-covered');
      motions[0].onfinish=done;
      try { window.pywebview?.api?.music_timing?.(open || player.classList.contains('with-lyrics'))?.catch(()=>{}); } catch {}
    }
    function toggleCard(e){
      if(e.target.closest('button') || e.button!==0)return;
      e.preventDefault();show(!open);
    }
    player.addEventListener('dblclick',toggleCard);
    panel.addEventListener('dblclick',toggleCard);
    player.addEventListener('keydown',e=>{
      if(e.target===player && ['Enter',' '].includes(e.key)){e.preventDefault();show(true);}
    });
    close.addEventListener('click',()=>show(false));
    document.addEventListener('keydown',e=>{
      if(open && e.key==='Escape'){e.preventDefault();e.stopPropagation();show(false);}
    },true);
    document.addEventListener('pointerdown',e=>{if(open&&!panel.contains(e.target))show(false);},true);
    window.addEventListener('resize',()=>{if(open)layout();});
    document.addEventListener('visibilitychange',tick);
    return {refresh,sync(data){
      clock=data;
      if(!track)show(false,true);
      if(open){tick();queueMicrotask(refresh);}
    }};
  })();

  // Timed lyrics stay in the existing player. Search is opt-in and limited to the native track.
  const lyrics = (() => {
    const texts = {
      ru:['Текст песни · поиск по названию и исполнителю в LRCLIB','Выключить текст','Ищем текст…','Нет синхронного текста','Плеер не передаёт позицию','Текст временно недоступен','Вступление','Музыкальная пауза'],
      uk:['Текст пісні · пошук за назвою та виконавцем у LRCLIB','Вимкнути текст','Шукаємо текст…','Немає синхронного тексту','Плеєр не передає позицію','Текст тимчасово недоступний','Вступ','Музична пауза'],
      en:['Lyrics · search LRCLIB by track title and artist','Disable lyrics','Finding lyrics…','No synced lyrics','Playback position unavailable','Lyrics temporarily unavailable','Intro','Instrumental break']
    };
    const t = i => (texts[document.documentElement.lang] || texts.ru)[i];
    const pref = 'mogg.music.synced.v1';
    let enabled = false;
    try { enabled = localStorage.getItem(pref)==='on'; } catch {}
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ly-toggle';
    button.innerHTML = '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h14v11H9l-5 3v-3H3zM6 7h8M6 10h5"/></svg>';
    const line = document.createElement('div');
    line.className='ly-line ly-free';
    line.dir='auto';
    line.translate=false;
    line.hidden=true;
    player.append(button,line);
    let key='', current=null, gen=0, clock=null, request=0, lines=[], active=-2, phase='idle', timer, pending, dismiss;
    let pages=[], part=-1;
    function labelUI() {
      button.title=t(enabled?1:0);
      button.setAttribute('aria-label',button.title);
      button.setAttribute('aria-pressed',String(enabled));
      button.classList.toggle('enabled',enabled);
    }
    function display(text, hint) {
      line.hidden=!text;
      player.classList.toggle('with-lyrics',!!text);
      line.classList.toggle('ly-hint',hint);
      if (hint) line.style.removeProperty('font-size');
      rails=[];
      line.textContent=text;
    }
    function message() {
      clearTimeout(dismiss);
      labelUI();
      if (!current || !enabled) return display('',true);
      if(phase==='ok')return update();
      display(t(({missing:3,clock:4,loading:2})[phase] ?? 5),true);
      if(phase!=='loading')dismiss=setTimeout(()=>display('',true),3200);
    }
    // Fit two physical lines. Subdivide only exceptionally long cues, keeping their original end time.
    function fit(text) {
      display(text,false);
      for(const size of [17,16,15,14]) {
        line.style.fontSize=size+'px';
        if(line.scrollHeight<=40)return [text];
      }
      const result=[];
      let chunk='';
      for(const word of text.split(' ')) {
        const joined=chunk?chunk+' '+word:word;
        line.textContent=joined;
        if(line.scrollHeight<=40){chunk=joined;continue;}
        if(chunk)result.push(chunk);
        chunk='';
        for(const letter of word){
          line.textContent=chunk+letter;
          if(line.scrollHeight>40 && chunk){result.push(chunk);chunk='';}
          chunk+=letter;
        }
      }
      if(chunk)result.push(chunk);
      return result;
    }
    // The source may have an exact onset per word and an optional end stamp.
    // Plain LRC only provides line boundaries. Approximate speech by word length.
    function prepareWords(text, marks, start, end) {
      const words=text.split(' ');
      const stamped=Array.isArray(marks) && (marks.length===words.length || marks.length===words.length+1)
        && marks.every((n,i)=>Number.isFinite(n) && n>=start && n<=end && (!i||n>marks[i-1]));
      const weights=words.map(w=>Math.max(1,Array.from(w).length)**.7+(/[.,!?:;…]$/.test(w)?.6:0));
      const total=weights.reduce((a,b)=>a+b,0);
      let sum=0;
      const times=stamped?marks.slice():weights.map(weight=>{
        const at=start+(end-start)*sum/total;
        sum+=weight;
        return at;
      });
      if(times.length===words.length)times.push(end);
      line.dataset.timing=stamped?'words':'line';
      const cuts=[];
      let offset=0;
      for(const page of pages){
        const index=text.indexOf(page,offset);
        offset=(index<0?offset:index)+page.length;
        cuts.push(offset);
      }
      let at=0;
      return words.map((word,i)=>{
        const from=at;
        at+=word.length+1;
        return {from,to:at-1,start:times[i],end:times[i+1],
                page:Math.max(0,cuts.findIndex(c=>c>from))};
      });
    }
    let cues=[],nodes=[],lastWord=-1,frame=0,rails=[];
    // Measure only when the text or layout changes. Adjacent words share the
    // same boundary halfway through the space. The stroke never restarts there.
    function layoutRails() {
      const area=line.getBoundingClientRect();
      if(!area.width || !area.height)return [];
      const sx=line.clientWidth/area.width, sy=line.clientHeight/area.height;
      const rtl=getComputedStyle(line).direction==='rtl';
      const rows=[];
      nodes.forEach((node,index)=>{
        const boxes=Array.from(node.getClientRects()).filter(r=>r.width>0);
        const length=boxes.reduce((sum,r)=>sum+r.width,0);
        let offset=0;
        for(const box of boxes){
          let row=rows.at(-1);
          if(!row || Math.abs(row.top-box.top)*sy>5){
            row={top:box.top,left:box.left,right:box.right,parts:[]};
            rows.push(row);
          }
          row.left=Math.min(row.left,box.left);
          row.right=Math.max(row.right,box.right);
          row.parts.push({index,x:box.left,right:box.right,from:offset/length,to:(offset+box.width)/length});
          offset+=box.width;
        }
      });
      return rows.map((row,k)=>{
        const el=document.createElement('span');
        el.className='ly-rail';
        el.setAttribute('aria-hidden','true');
        el.style.left=(row.left-area.left)*sx+'px';
        el.style.width=(row.right-row.left)*sx+'px';
        el.style.top=((k+1)*20-2)+'px';
        if(rtl)el.style.transform='scaleX(-1)';
        let edge=0;
        for(const [j,p] of row.parts.entries()){
          const next=row.parts[j+1];
          const mid=next?(rtl?row.right-(p.x+next.right)/2:(p.right+next.x)/2-row.left):row.right-row.left;
          p.begin=edge;
          edge=Math.max(edge,Math.min(1,mid/(row.right-row.left)));
          p.finish=edge;
        }
        line.append(el);
        return {el,parts:row.parts};
      });
    }
    function draw(ms,start,end) {
      let i=cues.findLastIndex(w=>w.start<=ms);
      const word=cues[i];
      let n=word?.page||0;
      let progress=word?Math.min(1,Math.max(0,(ms-word.start)/Math.max(1,word.end-word.start))):0;
      if(word && word.to-word.from>pages[n].length){
        const stop=cues[i+1]?.page??pages.length;
        const span=Math.max(1,stop-n);
        const page=Math.min(span-1,Math.floor(progress*span));
        n+=page;
        progress=progress*span-page;
      }
      if(part!==n) {
        part=n;
        nodes=[];lastWord=-1;
        line.replaceChildren();
        const text=pages[n], first=cues.findIndex(w=>w.page===n);
        for(const [j,token] of text.split(' ').entries()){
          if(j)line.append(' ');
          const span=document.createElement('span');
          span.textContent=token;
          span.className='ly-word';
          nodes[(first<0?i:first)+j]=span;
          line.append(span);
        }
        rails=layoutRails();
      }
      const singing=word && ms<word.end?i:-1;
      if(lastWord!==singing) {
        nodes[lastWord]?.classList.remove('singing');
        nodes[singing]?.classList.add('singing');
        lastWord=singing;
      }
      const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      for(const row of rails){
        const piece=row.parts.find(p=>p.index===i);
        let fraction=0;
        if(piece){
          const local=reduced?1:Math.max(0,Math.min(1,(progress-piece.from)/(piece.to-piece.from)));
          fraction=piece.begin+(piece.finish-piece.begin)*local;
        }else if(i>row.parts.at(-1).index)fraction=1;
        const sweep=(fraction*100).toFixed(3)+'%';
        if(row.sweep!==sweep){
          row.el.style.setProperty('--sweep',sweep);
          row.sweep=sweep;
        }
        row.el.classList.toggle('ly-head',!reduced && singing===i && fraction>0 && fraction<1);
      }
    }
    function update() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (!current || !enabled || !clock || phase!=='ok') return;
      const speed=current.playing ? clock.rate : 0;
      const ms=clock.position+Math.max(0,performance.now()-clock.start)*speed;
      let low=0, high=lines.length;
      while (low<high) {
        const mid=(low+high)>>>1;
        if(lines[mid][0]<=ms) low=mid+1; else high=mid;
      }
      const index=ms>=clock.duration ? lines.length : low-1;
      const next=lines[low]?.[0] ?? clock.duration;
      const start=lines[index]?.[0] ?? 0;
      if(index!==active) {
        active=index;
        part=-1;
        const text=lines[index]?.[1] || '';
        pages=text?fit(text):[];
        cues=text?prepareWords(text,lines[index]?.[2],start,next):[];
        if(!text)display(t(index<0?6:7),true);
      }
      if(pages.length)draw(ms,start,next);
      if(speed>0 && ms<clock.duration && !document.hidden) {
        if(pages.length && !matchMedia('(prefers-reduced-motion: reduce)').matches)
          frame=requestAnimationFrame(update);
        else {
          const boundary=cues.find(w=>w.start>ms)?.start??next;
          timer=setTimeout(update,Math.min(30000,Math.max(10,Math.ceil((boundary-ms)/speed))));
        }
      }
    }
    async function lookup(id, tries=0) {
      if(id!==request || !current || !enabled || !clock)return;
      let result;
      try {result=await window.pywebview.api.music_lyrics(gen);} catch {}
      if(id!==request || !current || !enabled)return;
      if(['busy','stale'].includes(result?.status) && tries<6) {
        pending=setTimeout(()=>lookup(id,tries+1),1050);
        return;
      }
      phase=result?.status || 'offline';
      if (typeof result?.credits==='string' && result.credits) {
        artist.textContent=result.credits;
        card.refresh();
      }
      if(phase==='ok') {
        lines=result.lines;
        if(!Array.isArray(lines)||!lines.length){lines=[];phase='missing';}
      }
      message();
    }
    function start(immediate=false) {
      const id=++request;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      clearTimeout(pending);
      lines=[];active=-2;pages=[];phase='idle';
      if(enabled && current) {
        phase=clock?'loading':'clock';
        if(clock){
          if(immediate) lookup(id);
          else pending=setTimeout(()=>lookup(id),250);
        }
      }
      message();
    }
    function set(value) {
      enabled=value;
      try {localStorage.setItem(pref,value?'on':'off');} catch {}
      start(value);
      button.focus();
    }
    function sync(data) {
      const was=clock;
      clock=data && Number.isFinite(data.position) && data.duration>0 ?
        {...data,start:performance.now()-Math.min(5000,Math.max(0,Date.now()-data.sampled))} : null;
      const next=JSON.stringify([current?.source,current?.title,current?.artist,Math.round((clock?.duration || 0)/1000)]);
      card.sync(clock);
      if(next!==key || !!clock!==!!was) {
        key=next;start();
      } else update();
    }
    button.addEventListener('click',()=>set(!enabled));
    function reflow(){active=-2;update();}
    document.addEventListener('visibilitychange',reflow);
    if(window.ResizeObserver){
      let width=0;
      new ResizeObserver(items=>{
        const w=items[0].contentRect.width;
        if(w!==width){width=w;reflow();}
      }).observe(player);
    }
    document.fonts?.ready.then(reflow);
    new MutationObserver(()=>{active=-2;message();}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    H.music_clock=data=>{if(current && data?.generation===gen)sync(data.clock);};
    labelUI();
    return {track(data,generation) {
      current=data;gen=generation;
      sync(data?.clock);
    }};
  })();

  H.music = render;
  H.music_error = failed;
  new MutationObserver(captions).observe(document.documentElement, {attributes:true, attributeFilter:['lang']});
  const watch = async () => {
    try { render(await window.pywebview?.api?.music_watch?.()); } catch { /* OS media sessions unavailable */ }
  };
  window.addEventListener('pywebviewready', watch, {once:true});
  if (window.pywebview?.api?.music_watch) watch();
})();
