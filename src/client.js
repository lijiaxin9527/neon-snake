/**
 * 霓虹贪吃蛇 · NEON SNAKE — browser client.
 *
 * Presentation layer on top of the deterministic rules in ./logic.js:
 * fixed 30 Hz simulation, sub-tick interpolated rendering, swipe + keyboard input,
 * Web Audio SFX and the OpenGame SDK lifecycle/storage hooks.
 */
import * as L from '../logic.js';
import { OneHandInput } from '../kits/OneHandInput.js';

const canvas = document.getElementById('game');
const g = canvas.getContext('2d', { alpha: false });

const ui = {
  score: document.getElementById('score'),
  target: document.getElementById('target'),
  best: document.getElementById('best'),
  len: document.getElementById('len'),
  speedbar: document.getElementById('speedbar'),
  start: document.getElementById('start'),
  paused: document.getElementById('paused'),
  over: document.getElementById('over'),
  overTitle: document.getElementById('over-title'),
  overSub: document.getElementById('over-sub'),
  overEyebrow: document.getElementById('over-eyebrow'),
  finalScore: document.getElementById('final-score'),
  finalBest: document.getElementById('final-best'),
  finalLen: document.getElementById('final-len'),
  again: document.getElementById('again'),
  cont: document.getElementById('continue'),
  hint: document.getElementById('hint'),
  pauseBtn: document.getElementById('pause'),
  soundBtn: document.getElementById('sound'),
};

const COLS = L.config.cols;
const ROWS = L.config.rows;
const TICK_MS = 1000 / L.meta.tickRate;
const BEST_KEY = 'best';
const QUERY = new URLSearchParams(location.search);
const DEBUG = QUERY.has('debug');
const AUTOPLAY = QUERY.get('autoplay') === 'pilot';
let debugPanel = null;
let debugAt = 0;
let autoAt = 0;

const C = {
  grid: 'rgba(90, 160, 255, .055)',
  board: 'rgba(9, 16, 32, .9)',
  edge: 'rgba(90, 220, 255, .16)',
  green: '#4dffb8',
  cyan: '#2ee6ff',
  pink: '#ff4d8d',
  gold: '#ffd166',
  ink: '#eaf3ff',
};

function makeGlow(core, mid, edge, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, core);
  gr.addColorStop(0.34, mid);
  gr.addColorStop(1, edge);
  x.fillStyle = gr;
  x.fillRect(0, 0, size, size);
  return c;
}

const SPRITE = {
  apple: null,
  gold: null,
  mint: null,
  pink: null,
};

function buildSprites() {
  SPRITE.apple = makeGlow('rgba(255,255,255,.95)', 'rgba(77,255,184,.55)', 'rgba(77,255,184,0)');
  SPRITE.gold = makeGlow('rgba(255,255,255,.95)', 'rgba(255,209,102,.6)', 'rgba(255,209,102,0)');
  SPRITE.mint = makeGlow('rgba(200,255,238,.9)', 'rgba(77,255,184,.4)', 'rgba(77,255,184,0)');
  SPRITE.pink = makeGlow('rgba(255,255,255,.9)', 'rgba(255,77,141,.55)', 'rgba(255,77,141,0)');
}

let dpr = 1;
let W = 0;
let H = 0;
let cell = 0;
let ox = 0;
let oy = 0;
let bgGrad = null;
let vgGrad = null;

let state = L.setup({ tick: 0, now: 0 }, ['player-1']);
let prevSnake = state.snake.map((s) => ({ x: s.x, y: s.y }));
let ctx = { tick: 0, now: 0 };
let running = false;
let paused = false;
let hostPaused = false;
let started = false;
let overShown = false;
let lastEvent = 0;
let lastStepTicks = state.stepTicks;
let bestHydrated = false;
let bestDirty = false;
let readySignaled = false;
let gameplaySignaled = false;

const fx = { shake: 0, flash: 0, flashColor: '255,77,141', particles: [], popups: [], dieT: 0 };
const getSdk = () => window.OpenDesignGameSDK;

// ------------------------------------------------------------------ layout
function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = canvas.clientWidth || window.innerWidth;
  H = canvas.clientHeight || window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const padTop = Math.max(92, H * 0.1);
  const padBottom = Math.max(38, H * 0.05);
  const padX = Math.max(14, W * 0.045);
  const availW = W - padX * 2;
  const availH = H - padTop - padBottom;
  cell = Math.max(10, Math.floor(Math.min(availW / COLS, availH / ROWS)));
  ox = Math.round((W - cell * COLS) / 2);
  oy = Math.round(padTop + (availH - cell * ROWS) / 2);
  vgGrad = g.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.28, W / 2, H * 0.45, Math.max(W, H) * 0.78);
  vgGrad.addColorStop(0, 'rgba(0,0,0,0)');
  vgGrad.addColorStop(1, 'rgba(2,4,10,.55)');
  bgGrad = g.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#070d1c');
  bgGrad.addColorStop(0.55, '#060a16');
  bgGrad.addColorStop(1, '#04070f');
  if (SPRITE.apple) buildStatic();
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------- audio
const sound = {
  ac: null,
  muted: false,
  hostMuted: false,
  load() {
    try {
      this.muted = localStorage.getItem('neon-snake:muted') === '1';
    } catch {
      this.muted = false;
    }
  },
  unlock() {
    try {
      this.ac = this.ac || new (window.AudioContext || window.webkitAudioContext)();
      if (this.ac.state === 'suspended' && !this.hostMuted) this.ac.resume();
    } catch {
      this.ac = null;
    }
  },
  setHostMuted(flag) {
    this.hostMuted = Boolean(flag);
    if (!this.ac) return;
    try {
      (this.hostMuted ? this.ac.suspend() : this.ac.resume()).catch(() => {});
    } catch {}
  },
  tone(freq, dur, type = 'triangle', gain = 0.05, slide = 0, delay = 0) {
    if (!this.ac || this.muted || this.hostMuted) return;
    const t0 = this.ac.currentTime + delay;
    const osc = this.ac.createOscillator();
    const vol = this.ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
    vol.gain.setValueAtTime(0.0001, t0);
    vol.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    vol.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(vol).connect(this.ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  eat(combo) {
    const base = 560 + Math.min(combo, 10) * 34;
    this.tone(base, 0.09, 'triangle', 0.06, 180);
    this.tone(base * 1.5, 0.06, 'sine', 0.03, 120, 0.045);
  },
  gold() {
    [660, 880, 1100, 1320].forEach((f, i) => this.tone(f, 0.1, 'sine', 0.055, 60, i * 0.055));
  },
  die() {
    this.tone(300, 0.34, 'sawtooth', 0.09, -200);
    this.tone(150, 0.42, 'triangle', 0.08, -90, 0.05);
  },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.07, 30, i * 0.11));
  },
  tick() {
    this.tone(420, 0.05, 'square', 0.02, 60);
  },
};
sound.load();

// --------------------------------------------------------------- storage/SDK
async function loadBest() {
  const storage = getSdk()?.storage;
  if (storage?.getJson) {
    try {
      const v = await storage.getJson(BEST_KEY, 0);
      if (Number.isFinite(+v)) return +v;
    } catch {}
  }
  try {
    return +localStorage.getItem('neon-snake:best') || 0;
  } catch {
    return 0;
  }
}

async function saveBest(value) {
  const storage = getSdk()?.storage;
  if (storage?.setJson) {
    try {
      await storage.setJson(BEST_KEY, value);
      return;
    } catch {}
  }
  try {
    localStorage.setItem('neon-snake:best', String(value));
  } catch {}
}

function signalGameplayStart() {
  if (gameplaySignaled) return;
  gameplaySignaled = true;
  try {
    getSdk()?.lifecycle?.gameplayStart?.();
  } catch {}
}

function signalGameplayStop() {
  if (!gameplaySignaled) return;
  gameplaySignaled = false;
  try {
    getSdk()?.lifecycle?.gameplayStop?.();
  } catch {}
}

function initSdk() {
  const sdk = getSdk();
  if (!sdk) return;
  try {
    if (sdk.platform?.isAudioEnabled?.() === false) sound.setHostMuted(true);
    if (sdk.platform?.isPaused?.() === true) hostPaused = true;
    sdk.platform?.onAudioChange?.((on) => sound.setHostMuted(!on));
    sdk.platform?.onPauseChange?.((next) => {
      hostPaused = Boolean(next);
      if (hostPaused && running && !state.result) signalGameplayStop();
      else if (!hostPaused && running && !paused && !state.result) signalGameplayStart();
    });
  } catch {}
  Promise.resolve(sdk.init?.()).catch(() => {});
}

void loadBest().then((saved) => {
  bestHydrated = true;
  if (Number.isFinite(saved) && saved > state.best) state.best = saved;
  if (bestDirty) {
    bestDirty = false;
    void saveBest(state.best);
  }
  syncHud();
});

// -------------------------------------------------------------------- input
function turn(dir) {
  if (!started || state.result || paused) return;
  send({ type: 'turn', dir });
}

function send(action) {
  if (L.validateAction(state, state.selfId, action, ctx)) state = L.applyAction(state, state.selfId, action, ctx);
}

const KEY_DIR = {
  arrowup: 'up', w: 'up', up: 'up',
  arrowdown: 'down', s: 'down', down: 'down',
  arrowleft: 'left', a: 'left', left: 'left',
  arrowright: 'right', d: 'right', right: 'right',
};

window.addEventListener('keydown', (e) => {
  const k = String(e.key || '').toLowerCase();
  if (k.startsWith('arrow') || k === ' ' || k === 'spacebar') e.preventDefault();
  if (!started) {
    if (k === ' ' || k === 'enter' || k === 'spacebar') begin();
    return;
  }
  if (KEY_DIR[k]) {
    turn(KEY_DIR[k]);
    return;
  }
  if (k === ' ' || k === 'spacebar' || k === 'p' || k === 'escape') {
    if (state.result) restart();
    else togglePause();
  } else if (k === 'r') {
    restart();
  } else if (k === 'enter') {
    if (state.result) restart();
  }
}, { passive: false });

const swipeInput = new OneHandInput(canvas, {
  keyboard: false,
  swipeMinDist: 20,
  tapMaxMs: 260,
  onSwipe: ({ dir }) => turn(dir),
  onTap: () => {
    if (!started) begin();
  },
});

// ------------------------------------------------------------------- flow
function begin() {
  if (started) return;
  started = true;
  running = true;
  paused = false;
  sound.unlock();
  ui.start.classList.remove('show');
  ui.hint.classList.add('show');
  window.setTimeout(() => ui.hint.classList.remove('show'), 4200);
  signalGameplayStart();
  syncHud();
}

function togglePause() {
  if (!started || state.result) return;
  paused = !paused;
  swipeInput.setPaused(paused);
  ui.paused.classList.toggle('show', paused);
  ui.pauseBtn.classList.toggle('off', paused);
  if (paused) signalGameplayStop();
  else signalGameplayStart();
}

function restart() {
  if (!started) return begin();
  const best = Math.max(state.best, state.score);
  state = state.result
    ? L.applyAction(state, state.selfId, { type: 'restart' }, ctx)
    : L.setup(ctx, ['player-1']);
  state.best = best;
  prevSnake = state.snake.map((s) => ({ x: s.x, y: s.y }));
  lastEvent = 0;
  lastStepTicks = state.stepTicks;
  overShown = false;
  paused = false;
  swipeInput.setPaused(false);
  fx.particles.length = 0;
  fx.popups.length = 0;
  fx.shake = 0;
  fx.flash = 0;
  fx.dieT = 0;
  ui.over.classList.remove('show');
  ui.paused.classList.remove('show');
  ui.pauseBtn.classList.remove('off');
  signalGameplayStart();
  syncHud();
}

function continueRun() {
  if (state.result !== 'win') return;
  state = L.applyAction(state, state.selfId, { type: 'continue' }, ctx);
  overShown = false;
  ui.over.classList.remove('show');
  signalGameplayStart();
  syncHud();
}

function showOver() {
  if (overShown || !state.result) return;
  overShown = true;
  const win = state.result === 'win';
  ui.overEyebrow.innerHTML = `<i></i>${win ? 'STAGE CLEAR' : 'GAME OVER'}<i></i>`;
  if (win) {
    ui.overTitle.textContent = '通关！';
    ui.overSub.textContent = `用时 ${Math.round((state.tick - state.startTick) / L.meta.tickRate)} 秒 · 连吃 ${state.bestCombo} 次`;
  } else {
    ui.overTitle.textContent = state.reason === 'self' ? '咬到自己了' : '撞墙了';
    ui.overSub.textContent = `身长 ${state.snake.length} · 最高连吃 ${state.bestCombo}`;
  }
  ui.finalScore.textContent = String(state.score);
  ui.finalLen.textContent = String(state.snake.length);
  ui.finalBest.textContent = String(Math.max(state.best, state.score));
  ui.cont.hidden = !win;
  ui.again.textContent = win ? '重新开始' : '再来一局';
  ui.over.classList.add('show');
  ui.hint.classList.remove('show');
  signalGameplayStop();

  if (state.score >= state.best) {
    state.best = state.score;
    if (bestHydrated) void saveBest(state.best);
    else bestDirty = true;
  }
  syncHud();
}

// ------------------------------------------------------------------- juice
function cellCenter(c) {
  return { x: ox + (c.x + 0.5) * cell, y: oy + (c.y + 0.5) * cell };
}

function burst(x, y, color, n = 12, speed = 3.4) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.35 + Math.random() * 0.9);
    fx.particles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      life: 1,
      decay: 0.016 + Math.random() * 0.02,
      size: 1.6 + Math.random() * 2.6,
      color,
    });
  }
}

function popup(x, y, text, color) {
  fx.popups.push({ x, y, text, color, life: 1 });
}

function handleEvent(e) {
  if (e.kind === 'eat') {
    const c = cellCenter(e);
    burst(c.x, c.y, C.green, 12);
    popup(c.x, c.y - cell * 0.4, `+${e.gain}`, C.green);
    sound.eat(e.combo || 0);
    navigator.vibrate?.(8);
  } else if (e.kind === 'gold') {
    const c = cellCenter(e);
    burst(c.x, c.y, C.gold, 24, 4.6);
    popup(c.x, c.y - cell * 0.5, `+${e.gain}`, C.gold);
    sound.gold();
    navigator.vibrate?.([10, 30, 10]);
  } else if (e.kind === 'die') {
    const c = cellCenter(e);
    burst(c.x, c.y, C.pink, 34, 5.4);
    for (const s of state.snake) {
      const p = cellCenter(s);
      burst(p.x, p.y, Math.random() > 0.5 ? C.cyan : C.green, 2, 2.2);
    }
    fx.shake = 17;
    fx.flash = 0.95;
    fx.flashColor = '255,77,141';
    sound.die();
    navigator.vibrate?.([50, 60, 90]);
    window.setTimeout(showOver, 620);
  } else if (e.kind === 'win') {
    const c = cellCenter(e);
    burst(c.x, c.y, C.gold, 40, 6);
    fx.flash = 0.7;
    fx.flashColor = '255,209,102';
    sound.win();
    navigator.vibrate?.([20, 40, 20, 40, 60]);
    window.setTimeout(showOver, 700);
  } else if (e.kind === 'gold-gone') {
    if (state.gold) {
      const c = cellCenter(state.gold);
      burst(c.x, c.y, 'rgba(255,209,102,.7)', 6, 1.6);
    }
  }
}

// -------------------------------------------------------------------- loop
function progress(acc) {
  return Math.min(1, Math.max(0, (state.timer + acc / TICK_MS) / Math.max(1, state.stepTicks - 1)));
}

let acc = 0;
let last = performance.now();
let frames = 0;
let fps = 0;
let fpsAt = last;

function frame(now) {
  const dt = Math.min(90, now - last);
  last = now;
  frames += 1;
  if (now - fpsAt > 1000) {
    fps = frames;
    frames = 0;
    fpsAt = now;
  }

  if (started && running && !paused && !hostPaused && !state.result) {
    acc += dt;
    let guard = 0;
    while (acc >= TICK_MS && guard++ < 6) {
      acc -= TICK_MS;
      ctx.tick += 1;
      ctx.now = ctx.tick * TICK_MS;
      const snapshot = state.snake.map((s) => ({ x: s.x, y: s.y }));
      state = L.applyAction(state, null, { type: 'tick' }, ctx);
      if (state.snake[0].x !== snapshot[0].x || state.snake[0].y !== snapshot[0].y) prevSnake = snapshot;
      consumeEvents();
      if (state.stepTicks < lastStepTicks && !state.result) {
        const head = cellCenter(state.snake[0]);
        popup(head.x, head.y - cell * 1.1, 'SPEED UP', C.cyan);
        sound.tick();
      }
      lastStepTicks = state.stepTicks;
      if (state.result) {
        acc = 0;
        break;
      }
    }
  } else {
    acc = 0;
  }

  if (AUTOPLAY && started && !paused && !hostPaused && !state.result && now - autoAt > 90) {
    autoAt = now;
    const action = L.pilot(state);
    if (action.type === 'turn') send(action);
  }

  draw(now, acc);
  syncHud();
  if (DEBUG && now - debugAt > 250) {
    debugAt = now;
    updateDebug();
  }

  if (!readySignaled) {
    readySignaled = true;
    try {
      const lifecycle = getSdk()?.lifecycle;
      lifecycle?.firstFrameReady?.();
      lifecycle?.ready?.();
    } catch {}
  }
  requestAnimationFrame(frame);
}

function consumeEvents() {
  for (const e of state.events) {
    if (e.id > lastEvent) {
      lastEvent = e.id;
      handleEvent(e);
    }
  }
}

// ------------------------------------------------------------------- render
function roundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, h, rr);
  else {
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }
}

function snakePoints(p) {
  const pts = [];
  const n = state.snake.length;
  for (let i = 0; i < n; i++) {
    const cur = state.snake[i];
    const from = prevSnake[Math.min(i, prevSnake.length - 1)] || cur;
    pts.push({
      x: ox + (from.x + (cur.x - from.x) * p + 0.5) * cell,
      y: oy + (from.y + (cur.y - from.y) * p + 0.5) * cell,
    });
  }
  return pts;
}

function tracePath(pts) {
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
}

let staticLayer = null;

function paintBoard(c) {
  const bw = cell * COLS;
  const bh = cell * ROWS;

  roundRect(c, ox - 7, oy - 7, bw + 14, bh + 14, 24);
  c.fillStyle = C.board;
  c.fill();
  c.strokeStyle = C.edge;
  c.lineWidth = 1.4;
  c.stroke();

  c.beginPath();
  for (let x = 1; x < COLS; x++) {
    const X = ox + x * cell;
    c.moveTo(X, oy);
    c.lineTo(X, oy + bh);
  }
  for (let y = 1; y < ROWS; y++) {
    const Y = oy + y * cell;
    c.moveTo(ox, Y);
    c.lineTo(ox + bw, Y);
  }
  c.strokeStyle = C.grid;
  c.lineWidth = 1;
  c.stroke();
}

/** Background + board + grid + vignette are static; bake them once per resize. */
function buildStatic() {
  staticLayer = document.createElement('canvas');
  staticLayer.width = Math.max(1, Math.round(W * dpr));
  staticLayer.height = Math.max(1, Math.round(H * dpr));
  const c = staticLayer.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = bgGrad;
  c.fillRect(0, 0, W, H);
  paintBoard(c);
  c.fillStyle = vgGrad;
  c.fillRect(0, 0, W, H);
}

function drawFood(now) {
  const t = now / 1000;
  if (state.food) {
    const c = cellCenter(state.food);
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.6);
    const r = cell * (0.27 + 0.03 * pulse);
    const glowR = cell * (1.5 + pulse * 0.35);
    g.globalAlpha = 0.9;
    g.drawImage(SPRITE.apple, c.x - glowR, c.y - glowR, glowR * 2, glowR * 2);
    g.globalAlpha = 1;
    g.fillStyle = '#eafff6';
    g.beginPath();
    g.arc(c.x, c.y, r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = `rgba(77,255,184,${(0.2 + 0.22 * pulse).toFixed(3)})`;
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(c.x, c.y, r + cell * (0.18 + pulse * 0.12), 0, Math.PI * 2);
    g.stroke();
  }

  if (state.gold) {
    const c = cellCenter(state.gold);
    const left = Math.max(0, state.gold.until - state.tick);
    const ratio = Math.min(1, left / L.config.goldTicks);
    const pulse = 0.5 + 0.5 * Math.sin(t * 6);
    const r = cell * (0.3 + 0.035 * pulse);
    const glowR = cell * (1.6 + pulse * 0.4);
    g.globalAlpha = 0.95;
    g.drawImage(SPRITE.gold, c.x - glowR, c.y - glowR, glowR * 2, glowR * 2);
    g.globalAlpha = 1;
    g.save();
    g.translate(c.x, c.y);
    g.rotate(t * 0.9);
    g.fillStyle = '#ffe9a8';
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.44;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      if (i === 0) g.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    g.closePath();
    g.fill();
    g.restore();
    g.strokeStyle = 'rgba(255,209,102,.75)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(c.x, c.y, cell * 0.46, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    g.stroke();
  }
}

function drawSnake(p, now) {
  const pts = snakePoints(p);
  if (!pts.length) return;
  const head = pts[0];
  const tail = pts[pts.length - 1];

  const bodyGrad = g.createLinearGradient(head.x, head.y, tail.x, tail.y);
  bodyGrad.addColorStop(0, '#c9ffec');
  bodyGrad.addColorStop(0.22, C.green);
  bodyGrad.addColorStop(0.72, C.cyan);
  bodyGrad.addColorStop(1, 'rgba(46,140,255,.5)');

  if (pts.length > 1) {
    g.save();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    tracePath(pts);
    g.strokeStyle = 'rgba(77,255,184,.10)';
    g.lineWidth = cell * 1.12;
    g.stroke();
    g.strokeStyle = 'rgba(77,255,184,.16)';
    g.lineWidth = cell * 0.92;
    g.stroke();
    g.strokeStyle = bodyGrad;
    g.lineWidth = cell * 0.58;
    g.stroke();
    g.strokeStyle = 'rgba(226,255,246,.32)';
    g.lineWidth = cell * 0.16;
    g.stroke();
    g.restore();
  }

  // head
  const dir = state.dir;
  const dv = dir === 'up' ? { x: 0, y: -1 } : dir === 'down' ? { x: 0, y: 1 } : dir === 'left' ? { x: -1, y: 0 } : { x: 1, y: 0 };
  const pv = { x: -dv.y, y: dv.x };
  const headGlow = cell * 1.35;
  g.globalAlpha = 0.85;
  g.drawImage(SPRITE.mint, head.x - headGlow, head.y - headGlow, headGlow * 2, headGlow * 2);
  g.globalAlpha = 1;
  g.fillStyle = '#d6fff0';
  g.beginPath();
  g.arc(head.x, head.y, cell * 0.4, 0, Math.PI * 2);
  g.fill();

  for (const side of [-1, 1]) {
    const ex = head.x + pv.x * cell * 0.16 * side + dv.x * cell * 0.1;
    const ey = head.y + pv.y * cell * 0.16 * side + dv.y * cell * 0.1;
    g.fillStyle = '#06202b';
    g.beginPath();
    g.arc(ex, ey, cell * 0.085, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.9)';
    g.beginPath();
    g.arc(ex - dv.x * cell * 0.03, ey - dv.y * cell * 0.03, cell * 0.03, 0, Math.PI * 2);
    g.fill();
  }

  // idle shimmer on the body
  if (pts.length > 2) {
    const k = (now / 900) % 1;
    const idx = Math.floor(k * (pts.length - 1));
    const s = pts[idx];
    g.fillStyle = `rgba(255,255,255,${0.12 * (1 - Math.abs(k - 0.5) * 2)})`;
    g.beginPath();
    g.arc(s.x, s.y, cell * 0.3, 0, Math.PI * 2);
    g.fill();
  }
}

function drawFx() {
  for (const q of fx.particles) {
    q.x += q.vx;
    q.y += q.vy;
    q.vx *= 0.94;
    q.vy *= 0.94;
    q.vy += 0.03;
    q.life -= q.decay;
    if (q.life <= 0) continue;
    g.globalAlpha = Math.max(0, q.life);
    g.fillStyle = q.color;
    g.beginPath();
    g.arc(q.x, q.y, q.size * q.life, 0, Math.PI * 2);
    g.fill();
  }
  fx.particles = fx.particles.filter((q) => q.life > 0 && q.y < H + 30 && q.x > -30 && q.x < W + 30);
  g.globalAlpha = 1;

  g.textAlign = 'center';
  for (const t of fx.popups) {
    t.y -= 0.55;
    t.life -= 0.02;
    if (t.life <= 0) continue;
    g.globalAlpha = Math.max(0, Math.min(1, t.life * 1.6));
    g.font = `800 ${Math.round(cell * 0.5)}px "PingFang SC", system-ui, sans-serif`;
    g.fillStyle = t.color;
    g.shadowColor = t.color;
    g.shadowBlur = 12;
    g.fillText(t.text, t.x, t.y);
    g.shadowBlur = 0;
  }
  fx.popups = fx.popups.filter((t) => t.life > 0);
  g.globalAlpha = 1;
}

function draw(now, subAcc) {
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.globalAlpha = 1;
  if (staticLayer) g.drawImage(staticLayer, 0, 0, W, H);
  else {
    g.fillStyle = bgGrad || '#060a16';
    g.fillRect(0, 0, W, H);
  }

  let sx = 0;
  let sy = 0;
  if (fx.shake > 0.3) {
    sx = (Math.random() - 0.5) * fx.shake;
    sy = (Math.random() - 0.5) * fx.shake;
    fx.shake *= 0.88;
  } else {
    fx.shake = 0;
  }

  g.save();
  g.translate(sx, sy);

  // wall danger ring when the head hugs the border
  if (state.snake.length && !state.result) {
    const h = state.snake[0];
    if (Math.min(h.x, h.y, COLS - 1 - h.x, ROWS - 1 - h.y) <= 1) {
      const a = 0.1 + 0.08 * Math.sin(now / 190);
      roundRect(g, ox - 7, oy - 7, cell * COLS + 14, cell * ROWS + 14, 24);
      g.strokeStyle = `rgba(255,77,141,${a.toFixed(3)})`;
      g.lineWidth = 2.4;
      g.stroke();
    }
  }

  drawFood(now);
  const p = state.result ? 1 : progress(subAcc);
  drawSnake(p, now);

  if (!state.result && !paused && state.snake.length) {
    const h = cellCenter(state.snake[0]);
    const r = cell * 2.3;
    g.globalAlpha = 0.5;
    g.drawImage(SPRITE.mint, h.x - r, h.y - r, r * 2, r * 2);
    g.globalAlpha = 1;
  }
  drawFx();
  g.restore();

  if (fx.flash > 0.01) {
    g.fillStyle = `rgba(${fx.flashColor},${(fx.flash * 0.42).toFixed(3)})`;
    g.fillRect(0, 0, W, H);
    fx.flash *= 0.9;
  }
}

// -------------------------------------------------------------------- HUD
let hudCache = '';
function syncHud() {
  if (!state) return;
  const speed = Math.round(L.speedRating(state) * 100);
  const key = `${state.score}|${Math.max(state.best, state.score)}|${state.snake.length}|${speed}|${state.winTarget}`;
  if (key === hudCache) return;
  hudCache = key;
  ui.score.textContent = String(state.score);
  ui.target.textContent = `／ ${state.winTarget}`;
  ui.best.textContent = String(Math.max(state.best, state.score));
  ui.len.textContent = String(state.snake.length);
  ui.speedbar.style.width = `${Math.max(4, speed)}%`;
}

ui.soundBtn.addEventListener('click', () => {
  sound.unlock();
  sound.muted = !sound.muted;
  if (!sound.muted && !sound.hostMuted) {
    try {
      sound.ac?.resume?.();
    } catch {}
  }
  ui.soundBtn.classList.toggle('off', sound.muted);
  ui.soundBtn.setAttribute('aria-pressed', String(!sound.muted));
  try {
    localStorage.setItem('neon-snake:muted', sound.muted ? '1' : '0');
  } catch {}
});
ui.soundBtn.classList.toggle('off', sound.muted);
ui.soundBtn.setAttribute('aria-pressed', String(!sound.muted));

ui.pauseBtn.addEventListener('click', togglePause);
ui.start.addEventListener('click', begin);
ui.paused.addEventListener('click', (e) => {
  if (!e.target.closest('#resume')) togglePause();
});
function onClick(id, fn) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', (e) => {
    e.stopPropagation();
    fn();
  });
}
onClick('play', begin);
onClick('resume', togglePause);
onClick('again', restart);
onClick('continue', continueRun);

document.addEventListener('visibilitychange', () => {
  if (document.hidden && started && !paused && !state.result) togglePause();
});

// --------------------------------------------------------------- self tests
function runSelfTests() {
  const out = {};
  const fresh = () => ({ c: { tick: 0, now: 0 }, s: L.setup({ tick: 0, now: 0 }, ['p']) });

  // 1. eating an apple scores and grows the snake
  {
    const { c, s } = fresh();
    s.food = { x: s.snake[0].x + 1, y: s.snake[0].y, kind: 'apple' };
    const score0 = s.score;
    const len0 = s.snake.length;
    let st = s;
    for (let i = 1; i <= 8; i++) {
      c.tick = i;
      st = L.applyAction(st, null, { type: 'tick' }, c);
    }
    out.foodScores = {
      pass: st.score === score0 + L.config.score.apple && st.snake.length === len0 + L.config.growPerFood,
      detail: `score ${score0}→${st.score}, len ${len0}→${st.snake.length}`,
    };
  }

  // 2. hitting a wall ends the run
  {
    const { c, s } = fresh();
    s.snake = [{ x: COLS - 1, y: 4 }, { x: COLS - 2, y: 4 }, { x: COLS - 3, y: 4 }];
    s.dir = 'right';
    s.food = { x: 1, y: 1, kind: 'apple' };
    let st = s;
    for (let i = 1; i <= 10; i++) {
      c.tick = i;
      st = L.applyAction(st, null, { type: 'tick' }, c);
    }
    out.wallKills = { pass: st.result === 'loss' && st.reason === 'wall', detail: `${st.result}/${st.reason}` };
  }

  // 3. running into your own body ends the run
  {
    const { c, s } = fresh();
    s.snake = [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 6 }, { x: 5, y: 6 }, { x: 4, y: 6 }, { x: 4, y: 5 }];
    s.dir = 'down';
    s.food = { x: 1, y: 1, kind: 'apple' };
    let st = s;
    for (let i = 1; i <= 10; i++) {
      c.tick = i;
      st = L.applyAction(st, null, { type: 'tick' }, c);
    }
    out.selfKills = { pass: st.result === 'loss' && st.reason === 'self', detail: `${st.result}/${st.reason}` };
  }

  // 4. instant reversal is rejected
  {
    const { c, s } = fresh();
    const reversed = L.validateAction(s, 'p', { type: 'turn', dir: 'left' }, c);
    const sideways = L.validateAction(s, 'p', { type: 'turn', dir: 'up' }, c);
    out.reverseBlocked = { pass: reversed === false && sideways === true, detail: `left ${reversed}, up ${sideways}` };
  }

  // 5. golden food appears every fourth apple and the win milestone ends the run
  {
    const { c, s } = fresh();
    let st = s;
    const heads = [];
    for (let eaten = 0; eaten < 4; eaten++) {
      st.food = { x: st.snake[0].x + 1, y: st.snake[0].y, kind: 'apple' };
      for (let i = 0; i < 8; i++) {
        c.tick += 1;
        st = L.applyAction(st, null, { type: 'tick' }, c);
      }
      heads.push(st.apples);
    }
    const goldOk = st.apples >= 4 && !!st.gold;
    const before = st.score;
    st.score = L.config.winScore - L.config.score.apple;
    st.food = { x: st.snake[0].x + 1, y: st.snake[0].y, kind: 'apple' };
    for (let i = 0; i < 8; i++) {
      c.tick += 1;
      st = L.applyAction(st, null, { type: 'tick' }, c);
    }
    out.progressCurve = {
      pass: goldOk && st.result === 'win' && before >= 0,
      detail: `apples ${heads.join(',')}, gold ${!!st.gold}, result ${st.result}`,
    };
  }

  return out;
}

// ---------------------------------------------------------------- test hook
window.__omGame = {
  getState: () => ({ ...state, rules: L.config }),
  getStats: () => ({ fps, tick: state.tick, length: state.snake.length, score: state.score, phase: state.result ?? state.phase, paused, started, cell, ox, oy, dir: state.dir, head: state.snake[0], food: state.food, gold: state.gold }),
  getConfig: () => L.config,
  sendAction: (action) => {
    if (!started) begin();
    if (!action || typeof action !== 'object') return false;
    if (action.type === 'restart') {
      restart();
      return true;
    }
    const ok = L.validateAction(state, state.selfId, action, ctx);
    if (ok) state = L.applyAction(state, state.selfId, action, ctx);
    return ok;
  },
  runSelfTests,
};

const probe = DEBUG ? document.createElement('canvas') : null;
if (probe) {
  probe.width = 48;
  probe.height = 48;
  debugPanel = document.createElement('pre');
  debugPanel.id = 'debug';
  debugPanel.style.cssText = 'position:fixed;left:10px;top:96px;z-index:30;margin:0;padding:8px 10px;border-radius:10px;background:rgba(0,0,0,.62);color:#9df;font:11px/1.45 ui-monospace,monospace;white-space:pre-wrap;pointer-events:none';
  document.body.appendChild(debugPanel);
}
function updateDebug() {
  if (!debugPanel) return;
  const pc = probe.getContext('2d', { willReadFrequently: true });
  pc.clearRect(0, 0, 48, 48);
  pc.drawImage(canvas, 0, 0, 48, 48);
  const data = pc.getImageData(0, 0, 48, 48).data;
  let sum = 0;
  let green = 0;
  const colors = new Set();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const gg = data[i + 1];
    const b = data[i + 2];
    sum += (r + gg + b) / 3;
    if (gg > 120 && gg > r + 30 && gg > b - 40) green += 1;
    colors.add(((r >> 4) << 8) | ((gg >> 4) << 4) | (b >> 4));
  }
  const tests = runSelfTests();
  const failures = Object.entries(tests).filter(([, v]) => !v.pass).map(([k, v]) => `${k}:${v.detail}`);
  debugPanel.textContent = [
    `tick ${state.tick} score ${state.score} len ${state.snake.length} dir ${state.dir} ${state.result ?? state.phase}`,
    `fps ${fps} cell ${cell} board ${ox},${oy}`,
    `pixels uniq ${colors.size} mean ${Math.round(sum / (data.length / 4))} green ${green}`,
    `best ${state.best} target ${state.winTarget} selfTests ${failures.length ? 'FAIL ' + failures.join(' | ') : 'pass'}`,
  ].join('\n');
  document.title = `NeonSnake · tick ${state.tick} · score ${state.score}`;
}

buildSprites();
resize();
initSdk();
syncHud();
if (AUTOPLAY) window.setTimeout(begin, 350);
requestAnimationFrame(frame);
