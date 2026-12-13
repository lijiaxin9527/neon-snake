/**
 * 霓虹贪吃蛇 · NEON SNAKE — deterministic grid rules.
 *
 * Kept in the OpenGame "arcade-2d" logic-module contract so the same file
 * drives the browser client (src/client.js) and Studio's headless simulator.
 * No Math.random / Date.now / imports: everything random comes from state.seed.
 */

export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 30, serverTick: true };

export const config = {
  cols: 17,
  rows: 23,
  startLength: 3,
  start: { x: 3, y: 11 },
  stepsPerMove: [7, 3], // 30 Hz ticks per grid step: ~4.3 moves/s at start → 10 moves/s at top speed
  rampSegments: 24, // extra segments needed to reach top speed
  score: { apple: 10, gold: 30 },
  growPerFood: 1,
  goldEvery: 4, // every N apples a golden one appears
  goldTicks: 240, // how long the golden apple stays (~8 s)
  winScore: 150, // first win milestone; "continue" extends it endlessly
  queueLimit: 3,
  comboWindow: 90, // ticks without food before the combo resets
  turnEvents: false, // turn blips are client-side only
};

const DIRS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const DIR_ORDER = ['up', 'down', 'left', 'right'];

const same = (a, b) => a && b && a.x === b.x && a.y === b.y;
const inside = (x, y) => x >= 0 && y >= 0 && x < config.cols && y < config.rows;
const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));

/** mulberry32 on state.seed — deterministic in browser and in the simulator. */
function rand(state) {
  let t = (state.seed = (state.seed + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function occupied(state, x, y, includeTail = false) {
  const body = includeTail ? state.snake : state.snake.slice(0, -1);
  for (const s of body) if (s.x === x && s.y === y) return true;
  if (state.food && state.food.x === x && state.food.y === y) return true;
  if (state.gold && state.gold.x === x && state.gold.y === y) return true;
  return false;
}

function randomFreeCell(state) {
  for (let i = 0; i < 400; i++) {
    const x = Math.floor(rand(state) * config.cols);
    const y = Math.floor(rand(state) * config.rows);
    if (!occupied(state, x, y, true)) return { x, y };
  }
  for (let y = 0; y < config.rows; y++) for (let x = 0; x < config.cols; x++) if (!occupied(state, x, y, true)) return { x, y };
  return { x: 0, y: 0 };
}

function spawnFood(state) {
  state.food = { ...randomFreeCell(state), kind: 'apple' };
}

function spawnGold(state) {
  if (state.gold) return;
  state.gold = { ...randomFreeCell(state), kind: 'gold', until: state.tick + config.goldTicks };
}

function event(state, kind, x, y, extra = {}) {
  state.events.push({ id: ++state.serial, kind, x, y, tick: state.tick, ...extra });
  if (state.events.length > 24) state.events.shift();
}

function stepTicksFor(state) {
  const grown = state.snake.length - config.startLength;
  const t = Math.min(1, Math.max(0, grown / config.rampSegments));
  return Math.max(2, Math.round(lerp(config.stepsPerMove[0], config.stepsPerMove[1], t)));
}

/** 0..1 speed rating used by the HUD. */
export function speedRating(state) {
  const grown = state.snake.length - config.startLength;
  return Math.min(1, Math.max(0, grown / config.rampSegments));
}

function newState(ctx, selfId) {
  const snake = [];
  for (let i = 0; i < config.startLength; i++) snake.push({ x: config.start.x - i, y: config.start.y });
  const state = {
    selfId,
    players: { [selfId]: { connected: true } },
    snake,
    dir: 'right',
    queue: [],
    food: null,
    gold: null,
    score: 0,
    best: 0,
    apples: 0,
    combo: 0,
    bestCombo: 0,
    lastEatTick: -999,
    winTarget: config.winScore,
    wins: 0,
    phase: 'playing',
    result: null,
    reason: null,
    tick: ctx.tick | 0,
    startTick: ctx.tick | 0,
    timer: 0,
    stepTicks: config.stepsPerMove[0],
    seed: 0x9e3779b9,
    serial: 0,
    events: [],
    moves: 0,
  };
  spawnFood(state);
  return state;
}

export function setup(ctx, players) {
  return newState(ctx, players[0] ?? 'player-1');
}

export function validateAction(state, playerId, action, ctx) {
  if (!action || typeof action !== 'object' || playerId === null) return false;
  if (action.type === 'restart') return !!state.result;
  if (action.type === 'continue') return state.result === 'win';
  if (action.type === 'wait') return true;
  if (state.result) return false;
  if (action.type !== 'turn') return false;
  const dir = action.dir;
  if (!DIRS[dir]) return false;
  if (state.queue.length >= config.queueLimit) return false;
  const last = state.queue.length ? state.queue[state.queue.length - 1] : state.dir;
  return dir !== last && dir !== OPPOSITE[last];
}

export function applyAction(state, playerId, action, ctx) {
  if (playerId === null) {
    if (action && action.type === 'tick' && !state.result) advance(state, ctx);
    return state;
  }
  if (!validateAction(state, playerId, action, ctx)) return state;
  if (action.type === 'restart') {
    const fresh = newState(ctx, playerId);
    fresh.best = Math.max(state.best, state.score);
    fresh.bestCombo = state.bestCombo;
    fresh.wins = 0;
    return fresh;
  }
  if (action.type === 'continue') {
    state.result = null;
    state.phase = 'playing';
    state.reason = null;
    state.wins += 1;
    state.winTarget += config.winScore;
    state.timer = 0;
    event(state, 'continue', state.snake[0].x, state.snake[0].y);
    return state;
  }
  if (action.type === 'turn') {
    state.queue.push(action.dir);
    if (config.turnEvents) event(state, 'turn', state.snake[0].x, state.snake[0].y, { dir: action.dir });
  }
  return state;
}

function advance(state, ctx) {
  state.tick = ctx.tick | 0;
  state.timer += 1;
  if (state.gold && state.tick >= state.gold.until) {
    state.gold = null;
    event(state, 'gold-gone', state.snake[0].x, state.snake[0].y);
  }
  if (state.combo > 0 && state.tick - state.lastEatTick > config.comboWindow) state.combo = 0;
  if (state.timer < state.stepTicks) return;
  state.timer = 0;
  step(state);
  state.stepTicks = stepTicksFor(state);
  if (state.score > state.best) state.best = state.score;
}

function step(state) {
  if (state.queue.length) state.dir = state.queue.shift();
  const d = DIRS[state.dir];
  const head = { x: state.snake[0].x + d.x, y: state.snake[0].y + d.y };
  state.moves += 1;

  if (!inside(head.x, head.y)) return die(state, 'wall', head);
  const eats = same(head, state.food);
  const eatsGold = state.gold && same(head, state.gold);
  const body = eats || eatsGold ? state.snake : state.snake.slice(0, -1);
  for (const s of body) if (s.x === head.x && s.y === head.y) return die(state, 'self', head);

  state.snake.unshift(head);

  if (eats) {
    state.combo = state.combo + 1;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    state.lastEatTick = state.tick;
    const gain = config.score.apple;
    state.score += gain;
    state.apples += 1;
    event(state, 'eat', head.x, head.y, { gain, combo: state.combo });
    spawnFood(state);
    if (state.apples % config.goldEvery === 0) spawnGold(state);
  } else if (eatsGold) {
    state.score += config.score.gold;
    state.gold = null;
    state.lastEatTick = state.tick;
    event(state, 'gold', head.x, head.y, { gain: config.score.gold });
  } else {
    state.snake.pop();
  }

  if (state.score >= state.winTarget && !state.result) {
    state.result = 'win';
    state.phase = 'win';
    state.score = state.score;
    event(state, 'win', head.x, head.y);
  }
}

function die(state, reason, at) {
  state.result = 'loss';
  state.phase = 'loss';
  state.reason = reason;
  event(state, 'die', at.x, at.y, { reason });
}

export function isGameOver(state, ctx) {
  return { over: !!state.result, winners: state.result === 'win' ? [state.selfId] : [] };
}

export function viewFor(state, playerId, ctx) {
  return { ...state, rules: config, tickRate: meta.tickRate };
}

export function summarize(state) {
  return {
    phase: state.result ?? state.phase,
    reason: state.reason,
    score: state.score,
    apples: state.apples,
    length: state.snake.length,
    tick: state.tick,
    steps: state.stepTicks,
    combo: state.combo,
  };
}

// ---------------------------------------------------------------- auto pilot
// A competent-player policy used by referenceRoute so the simulated skilled run
// proves the rules are winnable. Flood fill is capped and allocation-free: the
// whole reference run must finish inside the simulator's 50 ms per-call budget.

const CELLS = config.cols * config.rows;
const FLOOD_CAP = 110;
const upIdx = new Int16Array(CELLS);
const downIdx = new Int16Array(CELLS);
const leftIdx = new Int16Array(CELLS);
const rightIdx = new Int16Array(CELLS);
for (let y = 0; y < config.rows; y++) {
  for (let x = 0; x < config.cols; x++) {
    const i = y * config.cols + x;
    upIdx[i] = y > 0 ? i - config.cols : -1;
    downIdx[i] = y < config.rows - 1 ? i + config.cols : -1;
    leftIdx[i] = x > 0 ? i - 1 : -1;
    rightIdx[i] = x < config.cols - 1 ? i + 1 : -1;
  }
}
const floodStamp = new Uint16Array(CELLS);
const floodStack = new Int16Array(CELLS + 8);
const blockedCells = new Uint8Array(CELLS);
let floodEpoch = 0;

function floodSize(start, cap) {
  floodEpoch = (floodEpoch + 1) & 0xffff;
  if (floodEpoch === 0) {
    floodStamp.fill(0);
    floodEpoch = 1;
  }
  let top = 0;
  let count = 0;
  floodStack[top++] = start;
  while (top > 0 && count < cap) {
    const i = floodStack[--top];
    if (floodStamp[i] === floodEpoch || blockedCells[i]) continue;
    floodStamp[i] = floodEpoch;
    count += 1;
    const a = upIdx[i];
    const b = downIdx[i];
    const c = leftIdx[i];
    const d = rightIdx[i];
    if (a >= 0) floodStack[top++] = a;
    if (b >= 0) floodStack[top++] = b;
    if (c >= 0) floodStack[top++] = c;
    if (d >= 0) floodStack[top++] = d;
  }
  return count;
}

export function pilot(state) {
  if (state.result) return { type: 'wait' };
  const head = state.snake[0];
  const target = state.gold ?? state.food;
  if (!target) return { type: 'wait' };

  blockedCells.fill(0);
  for (let i = 0; i < state.snake.length - 1; i++) {
    const s = state.snake[i];
    blockedCells[s.y * config.cols + s.x] = 1;
  }

  const need = Math.min(state.snake.length + 3, 42);
  let bestDir = null;
  let bestScore = -1e9;
  for (let i = 0; i < DIR_ORDER.length; i++) {
    const dir = DIR_ORDER[i];
    if (dir === OPPOSITE[state.dir]) continue;
    const nx = head.x + DIRS[dir].x;
    const ny = head.y + DIRS[dir].y;
    if (!inside(nx, ny)) continue;
    const cellIndex = ny * config.cols + nx;
    if (blockedCells[cellIndex]) continue;
    const space = floodSize(cellIndex, FLOOD_CAP);
    if (space < need) continue;
    const dist = Math.abs(nx - target.x) + Math.abs(ny - target.y);
    const score = -dist * 4 + space * 1.1 + (dir === state.dir ? 2.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestDir = dir;
    }
  }
  if (!bestDir || bestDir === state.dir) return { type: 'wait' };
  return { type: 'turn', dir: bestDir };
}

/** Replay a full competent run and return the turn script the simulator can replay. */
export function referenceRoute(playerIndex) {
  const ctx = { tick: 0, now: 0 };
  let state = setup(ctx, ['player-1']);
  const route = [];
  for (let tick = 1; tick <= 9000; tick++) {
    ctx.tick = tick;
    ctx.now = (tick * 1000) / meta.tickRate;
    state = applyAction(state, null, { type: 'tick' }, ctx);
    if (state.result) break;
    const action = pilot(state);
    if (action.type !== 'turn') continue;
    const prev = route[route.length - 1];
    if (prev && prev.action.dir === action.dir && prev.toTick === tick - 1) prev.toTick = tick;
    else route.push({ fromTick: tick, toTick: tick, action });
    state = applyAction(state, state.selfId, action, ctx);
  }
  return route.slice(0, 1000);
}
