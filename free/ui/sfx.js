'use strict';
/* Звуки интерфейса — синтезируются на лету через Web Audio, без файлов. */
const SFX = (() => {
  let ctx = null, on = true, vol = .5, lastHover = 0, noiseBuf = null;
  const C = () => {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };
  function tone(f, { dur = .08, type = 'sine', gain = .06, to = null, at = 0, attack = .006 } = {}) {
    if (!on || vol <= 0) return;
    try {
      const c = C(), t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
      g.gain.setValueAtTime(.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(.0002, gain * vol), t + attack);
      g.gain.exponentialRampToValueAtTime(.0001, t + attack + dur);
      o.connect(g).connect(c.destination);
      o.start(t); o.stop(t + attack + dur + .05);
    } catch { /* звук — не главное */ }
  }
  function whoosh({ dur = .6, gain = .05, from = 300, to = 3200, at = 0 } = {}) {
    if (!on || vol <= 0) return;
    try {
      const c = C(), t = c.currentTime + at;
      if (!noiseBuf) {
        noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      src.buffer = noiseBuf;
      f.type = 'bandpass'; f.Q.value = 1.2;
      f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
      g.gain.setValueAtTime(.0001, t);
      g.gain.exponentialRampToValueAtTime(gain * vol, t + dur * .35);
      g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      src.connect(f).connect(g).connect(c.destination);
      src.start(t); src.stop(t + dur + .05);
    } catch { }
  }
  return {
    set(enabled, volume) { on = !!enabled; vol = Math.max(0, Math.min(1, volume)); },
    // звуки звонка — в наушники из настроек звонков (пусто — как в Windows)
    sink(id) { try { const c = C(); if (c.setSinkId && c.sinkId !== (id || '')) c.setSinkId(id || '').catch(() => { }); } catch { } },
    click() { tone(520, { dur: .05, type: 'triangle', gain: .07, to: 390 }); },
    hover() {
      const n = performance.now(); if (n - lastHover < 70) return; lastHover = n;
      tone(1500, { dur: .025, gain: .012 });
    },
    select() { tone(660, { dur: .06, gain: .05 }); tone(990, { dur: .09, gain: .04, at: .05 }); },
    toggle(state) {
      if (state) { tone(500, { dur: .05, gain: .05 }); tone(760, { dur: .08, gain: .05, at: .05 }); }
      else { tone(620, { dur: .05, gain: .05 }); tone(410, { dur: .08, gain: .05, at: .05 }); }
    },
    open() { tone(420, { dur: .14, gain: .035, to: 680 }); },
    close() { tone(600, { dur: .11, gain: .03, to: 360 }); },
    launch() { whoosh({ dur: .7, gain: .06 }); tone(196, { dur: .55, type: 'triangle', gain: .05, to: 784, at: .05 }); },
    success() { [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, { dur: .22, gain: .045, at: i * .085 })); },
    error() { tone(330, { dur: .14, type: 'triangle', gain: .06 }); tone(247, { dur: .24, type: 'triangle', gain: .06, at: .13 }); },
    notify() { tone(880, { dur: .07, gain: .028 }); tone(1320, { dur: .1, gain: .022, at: .06 }); },
    // чат: «вжух» улетающего сообщения и мягкий двойной тон вверх
    send() {
      whoosh({ dur: .2, gain: .03, from: 700, to: 4200 });
      tone(587, { dur: .07, type: 'triangle', gain: .045, to: 880 });
      tone(1175, { dur: .12, gain: .028, at: .06 });
    },
    // чат: пришло сообщение — короткий «бульк» вниз
    receive() { tone(1046, { dur: .06, gain: .032 }); tone(784, { dur: .1, gain: .026, at: .055 }); },
    // звонки: играют, даже если звуки интерфейса выключены (иначе звонок легко пропустить)
    ringOut() {  // гудок у звонящего: мягкий аккорд «ту-у», как вдох — без резкого писка
      ring(523.25, { dur: 1.1, gain: .05, attack: .18 }); ring(659.25, { dur: 1.1, gain: .035, attack: .22 });
      ring(783.99, { dur: 1.0, gain: .02, attack: .3, at: .05 });
    },
    ringIn() {  // мелодия входящего: маримба вверх и обратно
      [[659.25, 0], [830.6, .16], [987.77, .32], [1318.5, .48], [987.77, .72], [1108.7, .88]].forEach(([f, at]) => {
        ring(f, { dur: .32, gain: .07, type: 'triangle', at, attack: .004 });
        ring(f * 2, { dur: .14, gain: .012, at, attack: .004 });
      });
    },
    callJoin() {  // друг взял трубку: светлый подъём из трёх нот
      [[523.25, 0], [783.99, .09], [1046.5, .18]].forEach(([f, at]) => ring(f, { dur: .34, gain: .06, at, attack: .01 }));
      ring(1567.98, { dur: .5, gain: .015, at: .26, attack: .02 });
    },
    callEnd() { ring(783.99, { dur: .2, gain: .05 }); ring(587.33, { dur: .22, gain: .05, at: .14 }); ring(392, { dur: .34, gain: .045, at: .28 }); },
    callScreen() { ring(880, { dur: .1, gain: .035 }); ring(1318.5, { dur: .16, gain: .03, at: .08 }); },
  };
  function ring(f, o = {}) {  // как tone, но не зависит от выключателя звуков интерфейса
    const was = on, v0 = vol;
    on = true; vol = Math.max(vol, .55);
    tone(f, o);
    on = was; vol = v0;
  }
})();

/* Темы оформления: свой цвет, фон и «погода» из частиц */
const THEMES = [
  { id: 'auto', name: 'Авто', desc: 'цвет под загрузчик', sw: ['#22c55e', '#e8b86d', '#f97316', '#38bdf8'] },
  { id: 'nether', name: 'Незер', desc: 'угли и лава', sw: ['#fb923c', '#dc2626', '#7f1d1d'] },
  { id: 'end', name: 'Край', desc: 'фиолетовые искры', sw: ['#c084fc', '#6366f1', '#3b0764'] },
  { id: 'ocean', name: 'Океан', desc: 'пузырьки', sw: ['#22d3ee', '#3b82f6', '#0c4a6e'] },
  { id: 'forest', name: 'Лес', desc: 'светлячки', sw: ['#4ade80', '#a3e635', '#14532d'] },
];
function applyTheme(id) {
  const theme = THEMES.some(t => t.id === id) ? id : 'auto';
  if (document.body.dataset.theme !== theme) document.body.dataset.theme = theme;
}
