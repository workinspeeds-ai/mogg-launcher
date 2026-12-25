'use strict';
/* Змейка: квадратное поле 12×12, собирай яблочки и расти. Заполнил всё поле — победа.
   Стрелки или WASD, пробел — пауза, R — заново. Открывается из «О лаунчере» и пока скачивается игра. */
const SNAKE = { N: 12, CELL: 30, timer: null, g: null };

function snakeBest() { try { return +localStorage.getItem('mogg_snake_best') || 0; } catch { return 0; } }
function snakeSaveBest(v) { try { localStorage.setItem('mogg_snake_best', String(v)); } catch { /* без рекорда */ } }

function snakeOpen() {
  const size = SNAKE.N * SNAKE.CELL;
  const card = openModal(`<div class="m-head"><div class="m-icon ok">🐍</div>
      <div><h2>Змейка</h2><p>Собирай яблочки и расти. Заполни всё поле — победа! Стрелки или WASD, пробел — пауза.</p></div>
      <button class="m-x">${X_ICON}</button></div>
    <div class="sn-top"><span>Длина: <b id="snLen">3</b></span><span>Яблок: <b id="snScore">0</b></span><span>Рекорд: <b id="snBest">${snakeBest()}</b></span></div>
    <div class="sn-wrap"><canvas id="snCanvas" width="${size}" height="${size}"></canvas><div class="sn-over" id="snOver"></div></div>
    <div class="m-actions"><span class="muted small" id="snHint">Нажми любую стрелку, чтобы начать</span><span class="flex"></span>
      <button class="btn ghost" id="snPause">Пауза</button><button class="btn" id="snNew">Заново</button></div>`);
  card.classList.add('sn-card');
  $('#snNew', card).onclick = () => snakeReset(true);
  $('#snPause', card).onclick = () => snakePause();
  snakeReset(false);
  document.addEventListener('keydown', snakeKey, true);
  // окно закрыли (крестик, Esc, клик мимо) — останавливаемся
  const obs = new MutationObserver(() => { if (!card.isConnected || !card.closest('.modal.open')) { snakeStop(); document.removeEventListener('keydown', snakeKey, true); obs.disconnect(); } });
  obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
}

function snakeReset(start) {
  snakeStop();
  const N = SNAKE.N, mid = N >> 1;
  SNAKE.g = { body: [[mid - 1, mid], [mid - 2, mid], [mid - 3, mid]], dir: [1, 0], next: [1, 0], apple: null, score: 0,
    running: false, paused: false, over: false, speed: 170 };
  snakeApple();
  snakeOverlay('');
  $('#snHint').textContent = 'Нажми любую стрелку, чтобы начать';
  snakeDraw();
  if (start) snakeGo();
}

function snakeApple() {
  const g = SNAKE.g, N = SNAKE.N, busy = new Set(g.body.map(([x, y]) => x + ',' + y)), free = [];
  for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) if (!busy.has(x + ',' + y)) free.push([x, y]);
  g.apple = free.length ? free[Math.floor(Math.random() * free.length)] : null;
}

function snakeGo() {
  const g = SNAKE.g;
  if (g.over) return;
  g.running = true; g.paused = false;
  $('#snHint').textContent = 'Пробел — пауза, R — заново';
  $('#snPause').textContent = 'Пауза';
  $('#snPause').disabled = false;
  snakeOverlay('');
  clearTimeout(SNAKE.timer);
  const tick = () => { snakeStep(); if (g.running && !g.paused && !g.over) SNAKE.timer = setTimeout(tick, g.speed); };
  SNAKE.timer = setTimeout(tick, g.speed);
}

function snakeStop() { clearTimeout(SNAKE.timer); SNAKE.timer = null; }

function snakePause() {
  const g = SNAKE.g;
  if (!g || g.over || !g.running) return;
  if (g.paused) return snakeGo();
  g.paused = true; snakeStop();
  $('#snPause').textContent = 'Дальше';
  snakeOverlay('<b>Пауза</b><span>Пробел — продолжить</span>');
}

function snakeStep() {
  const g = SNAKE.g, N = SNAKE.N;
  g.dir = g.next;
  const [hx, hy] = g.body[0], head = [hx + g.dir[0], hy + g.dir[1]];
  const grow = g.apple && head[0] === g.apple[0] && head[1] === g.apple[1];
  const body = grow ? g.body : g.body.slice(0, -1);  // хвост уходит — в его клетку можно
  if (head[0] < 0 || head[1] < 0 || head[0] >= N || head[1] >= N || body.some(([x, y]) => x === head[0] && y === head[1])) return snakeEnd(false);
  g.body = [head, ...body];
  if (grow) {
    g.score++;
    g.speed = Math.max(85, 170 - g.score * 4);  // чем длиннее — тем быстрее
    if (typeof SFX !== 'undefined') SFX.select?.();
    if (g.body.length >= N * N) { snakeDraw(); return snakeEnd(true); }
    snakeApple();
  }
  snakeDraw();
}

function snakeEnd(win) {
  const g = SNAKE.g;
  g.over = true; g.running = false; snakeStop();
  const best = Math.max(snakeBest(), g.score);
  snakeSaveBest(best);
  $('#snBest').textContent = best;
  if (typeof SFX !== 'undefined') (win ? SFX.success : SFX.error)?.();
  $('#snPause').textContent = 'Пауза';
  $('#snPause').disabled = true;
  const n = g.body.length, a = n % 10, b = n % 100;
  const cells = `${n} ${a === 1 && b !== 11 ? 'клетку' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'клетки' : 'клеток'}`;
  snakeOverlay(win ? `<b>🏆 Победа!</b><span>Змейка заняла всё поле — ${cells}</span>`
    : `<b>Игра окончена</b><span>Яблок: ${g.score}${g.score && g.score >= best ? ' — новый рекорд! 🎉' : ''}</span><span class="muted">R или «Заново» — ещё раз</span>`);
  $('#snHint').textContent = win ? 'Невероятно! Попробуешь ещё?' : 'Не повезло — попробуй ещё раз';
}

function snakeOverlay(html) {
  const o = $('#snOver');
  if (!o) return;
  o.innerHTML = html;
  o.classList.toggle('show', !!html);
}

function snakeKey(e) {
  const g = SNAKE.g;
  if (!g || !$('#snCanvas')) return;
  const k = e.key.toLowerCase();
  const dirs = { arrowup: [0, -1], w: [0, -1], 'ц': [0, -1], arrowdown: [0, 1], s: [0, 1], 'ы': [0, 1],
    arrowleft: [-1, 0], a: [-1, 0], 'ф': [-1, 0], arrowright: [1, 0], d: [1, 0], 'в': [1, 0] };
  if (dirs[k]) {
    e.preventDefault(); e.stopPropagation();
    const d = dirs[k];
    if (d[0] === -g.dir[0] && d[1] === -g.dir[1] && g.body.length > 1) return;  // назад в себя нельзя
    g.next = d;
    if (!g.running && !g.over) snakeGo();
    else if (g.paused) snakeGo();
  } else if (k === ' ') { e.preventDefault(); e.stopPropagation(); snakePause(); }
  else if (k === 'r' || k === 'к') { e.preventDefault(); snakeReset(true); }
}

function snakeDraw() {
  const cv = $('#snCanvas');
  if (!cv) return;
  const c = cv.getContext('2d'), g = SNAKE.g, N = SNAKE.N, S = SNAKE.CELL;
  // поле — шашечкой, как трава
  for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
    c.fillStyle = (x + y) % 2 ? '#14261a' : '#183020';
    c.fillRect(x * S, y * S, S, S);
  }
  // яблоко
  if (g.apple) {
    const [ax, ay] = g.apple, cx = ax * S + S / 2, cy = ay * S + S / 2 + 1;
    c.fillStyle = '#e53935'; c.beginPath(); c.arc(cx, cy, S * 0.36, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.arc(cx - S * 0.12, cy - S * 0.12, S * 0.1, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#6d4c2f'; c.fillRect(cx - 1.5, cy - S * 0.46, 3, S * 0.16);
    c.fillStyle = '#43a047'; c.beginPath(); c.ellipse(cx + S * 0.12, cy - S * 0.38, S * 0.12, S * 0.06, -0.5, 0, Math.PI * 2); c.fill();
  }
  // змейка: от тёмно-зелёного хвоста к светлой голове
  const L = g.body.length;
  g.body.forEach(([x, y], i) => {
    const k = 1 - i / Math.max(L, 2);
    c.fillStyle = `hsl(${120 + k * 20} 65% ${32 + k * 22}%)`;
    const p = i === 0 ? 1 : 2.5;
    c.beginPath();
    c.roundRect ? c.roundRect(x * S + p, y * S + p, S - p * 2, S - p * 2, i === 0 ? 8 : 6) : c.rect(x * S + p, y * S + p, S - p * 2, S - p * 2);
    c.fill();
  });
  // глаза
  const [hx, hy] = g.body[0], [dx, dy] = g.dir;
  const ex = hx * S + S / 2 + dx * 6, ey = hy * S + S / 2 + dy * 6;
  c.fillStyle = '#fff';
  [[-dy, dx], [dy, -dx]].forEach(([ox, oy]) => { c.beginPath(); c.arc(ex + ox * 6, ey + oy * 6, 3.4, 0, Math.PI * 2); c.fill(); });
  c.fillStyle = '#111';
  [[-dy, dx], [dy, -dx]].forEach(([ox, oy]) => { c.beginPath(); c.arc(ex + ox * 6 + dx * 1.2, ey + oy * 6 + dy * 1.2, 1.7, 0, Math.PI * 2); c.fill(); });
  $('#snLen').textContent = L;
  $('#snScore').textContent = g.score;
}

/* «Поиграть, пока качается»: плашка над кнопкой «Играть», когда идёт установка версии */
function snakePill(show) {
  let p = $('#snakePill');
  if (show && !p) {
    p = document.createElement('button');
    p.id = 'snakePill'; p.type = 'button'; p.className = 'snake-pill';
    p.innerHTML = '🐍 <span>Поиграть в змейку, пока качается</span>';
    p.onclick = () => { p.remove(); snakeOpen(); };
    document.body.append(p);
  } else if (!show && p) p.remove();
}

$('#aboutSnake').onclick = snakeOpen;
