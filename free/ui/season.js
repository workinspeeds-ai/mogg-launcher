/* Сезонные события: на Новый год (20 декабря — 10 января) в лаунчере идёт снег.
   Снег рисуется на прозрачном холсте поверх окна и не мешает кликам. Выключается в настройках («Новогодний снег»).
   Идёт ли событие — решает сайт (лаунчер спрашивает его сам), без сети — по дате на компьютере. */
const SEASON = (() => {
  let id = null, on = false, cv = null, ctx = null, flakes = [], raf = 0, last = 0, W = 0, H = 0;

  function resize() {
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(Math.min(140, W * H / 9000));  // немного: снег — фон, а не метель
    while (flakes.length < n) flakes.push(flake(true));
    flakes.length = n;
  }

  function flake(anywhere) {
    const z = Math.random();  // «глубина»: дальние — мелкие, медленные и бледные
    return { x: Math.random() * W, y: anywhere ? Math.random() * H : -10, r: .8 + z * 2.2, vy: 14 + z * 34,
      sway: 6 + Math.random() * 18, ph: Math.random() * 6.28, a: .25 + z * .55 };
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (document.body.classList.contains('reading-news')) {
      if (last) ctx.clearRect(0, 0, W, H);
      last = 0;
      return;
    }
    const dt = Math.min(.05, (t - (last || t)) / 1000);
    last = t;
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.vy * dt;
      f.ph += dt * .9;
      const x = f.x + Math.sin(f.ph) * f.sway;
      if (f.y > H + 8) Object.assign(f, flake(false));
      ctx.globalAlpha = f.a;
      ctx.beginPath();
      ctx.arc(x, f.y, f.r, 0, 6.283);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
  }

  function start() {
    if (cv) return;
    cv = document.createElement('canvas');
    cv.id = 'snow';
    cv.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    resize();
    last = 0;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    cancelAnimationFrame(raf);
    if (cv) cv.remove();
    cv = null; ctx = null; flakes = [];
  }

  function apply() {
    const want = id === 'newyear' && on && !document.hidden;
    if (want) start(); else stop();
    const row = document.getElementById('seasonFxRow');
    if (row) row.hidden = id !== 'newyear';  // переключатель виден только во время события
  }

  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', apply);  // окно свёрнуто — снег не тратит процессор

  return {
    set(seasonId, enabled) { id = seasonId || null; on = enabled !== false; apply(); },
    enable(enabled) { on = !!enabled; apply(); },
    get id() { return id; },
  };
})();
