'use strict';
const STAGES = [
  { name: 'Twin wings', map: ['###########','#@...#..sx#','#..1.#....#','#.s..#..1.#','###########'] },
  { name: 'Three domes', map: ['###############','#@...#s..#...x#','#..1.#.2.#.s..#','#.s..#1..#..2.#','###############'] },
  { name: 'Return circuit', map: ['###############','#@..1#..2#3..x#','#.s..#.s.#....#','#....#1.3#2s..#','###############'] }
];
const DIRS = { up:[0,-1], right:[1,0], down:[0,1], left:[-1,0] };
const app = document.getElementById('app');
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const feedbackEl = document.getElementById('feedback');
const bannerEl = document.getElementById('banner');
const obsEl = document.getElementById('pwb-observation');
const hud = {
  sector: document.getElementById('hud-sector'),
  turn: document.getElementById('hud-turn'),
  markers: document.getElementById('hud-markers'),
  status: document.getElementById('hud-status'),
  stage: document.getElementById('stage-name')
};
const btnAdvance = document.getElementById('btn-advance');
let S = null;

function parseStage(def) {
  const rows = def.map.length, cols = def.map[0].length;
  const walls = new Set(), pads = {}, markers = [];
  let player = -1, exit = -1;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const ch = def.map[r][c], i = r * cols + c;
    if (ch === '#') walls.add(i);
    else if (ch === '@') player = i;
    else if (ch === 'x') exit = i;
    else if (ch === 's') markers.push(i);
    else if (ch >= '1' && ch <= '9') (pads[ch] = pads[ch] || []).push(i);
  }
  return { rows, cols, walls, pads, markers, player, exit };
}

function loadSector(n) {
  const def = STAGES[n - 1], g = parseStage(def);
  S = {
    sector: n, name: def.name, rows: g.rows, cols: g.cols, walls: g.walls,
    pads: g.pads, markers: g.markers, exit: g.exit,
    at: g.player, turn: 0, status: 'active',
    collected: new Set(), seen: new Set()
  };
  reveal();
  setFeedback('Sector ' + n + ' — ' + def.name + '. Survey all ' + g.markers.length + ' ◇ markers, then reach the exit.', null);
  hideBanner();
  sync();
}

function reveal() {
  const dist = new Map([[S.at, 0]]);
  const queue = [S.at];
  while (queue.length) {
    const cur = queue.shift(), d = dist.get(cur);
    S.seen.add(cur);
    if (d >= 2 || S.walls.has(cur)) continue;
    const r = Math.floor(cur / S.cols), c = cur % S.cols;
    for (const k of ['up','right','down','left']) {
      const nc = c + DIRS[k][0], nr = r + DIRS[k][1];
      if (nr < 0 || nr >= S.rows || nc < 0 || nc >= S.cols) continue;
      const ni = nr * S.cols + nc;
      if (!dist.has(ni)) { dist.set(ni, d + 1); queue.push(ni); }
    }
  }
}

function visibleNow() {
  const vis = new Set();
  const dist = new Map([[S.at, 0]]);
  const queue = [S.at];
  while (queue.length) {
    const cur = queue.shift(), d = dist.get(cur);
    vis.add(cur);
    if (d >= 2 || S.walls.has(cur)) continue;
    const r = Math.floor(cur / S.cols), c = cur % S.cols;
    for (const k of ['up','right','down','left']) {
      const nc = c + DIRS[k][0], nr = r + DIRS[k][1];
      if (nr < 0 || nr >= S.rows || nc < 0 || nc >= S.cols) continue;
      const ni = nr * S.cols + nc;
      if (!dist.has(ni)) { dist.set(ni, d + 1); queue.push(ni); }
    }
  }
  return vis;
}

function partnerOf(idx, digit) {
  const pair = S.pads[digit];
  return pair[0] === idx ? pair[1] : pair[0];
}

function padDigitAt(idx) {
  for (const d in S.pads) if (S.pads[d].includes(idx)) return d;
  return null;
}

function setFeedback(text, code) {
  feedbackEl.textContent = text;
  if (code) feedbackEl.setAttribute('data-code', code);
  else feedbackEl.removeAttribute('data-code');
}

function reject(text, code) { setFeedback(text, code); }

function tryMove(dir) {
  if (S.status !== 'active') return;
  const r = Math.floor(S.at / S.cols), c = S.at % S.cols;
  const nc = c + DIRS[dir][0], nr = r + DIRS[dir][1];
  if (nr < 0 || nr >= S.rows || nc < 0 || nc >= S.cols) {
    reject('The observatory hull blocks that way — no turn spent.', 'terrain'); return;
  }
  const target = nr * S.cols + nc;
  if (S.walls.has(target)) {
    reject('A solid wall blocks that step — no turn spent.', 'terrain'); return;
  }
  acceptTurn(target, dir);
}

function waitTurn() {
  if (S.status !== 'active') return;
  acceptTurn(S.at, null);
}

function acceptTurn(target, dir) {
  S.turn++;
  let folded = false, foldDigit = null;
  const digit = padDigitAt(target);
  if (digit && target !== S.at) {
    const dest = partnerOf(target, digit);
    S.at = dest; folded = true; foldDigit = digit;
  } else {
    S.at = target;
  }
  reveal();
  let picked = false;
  if (S.markers.includes(S.at) && !S.collected.has(S.at)) {
    S.collected.add(S.at); picked = true;
  }
  if (S.at === S.exit) {
    if (S.collected.size === S.markers.length) {
      S.status = S.sector === STAGES.length ? 'complete' : 'cleared';
      finishSector();
    } else {
      const left = S.markers.length - S.collected.size;
      reject('Exit sealed: ' + left + ' wing marker' + (left > 1 ? 's' : '') + ' still unsurveyed. Keep exploring.', 'exit_denied');
    }
  } else if (folded) {
    setFeedback('Relay ' + foldDigit + ' folds space — you emerge across the observatory.' + (picked ? ' Marker surveyed!' : ''), null);
  } else if (picked) {
    setFeedback('Wing marker surveyed (' + S.collected.size + '/' + S.markers.length + ').' + (S.collected.size === S.markers.length ? ' All markers found — head to the exit!' : ''), null);
  } else if (dir === null) {
    setFeedback('You hold position and listen to the relays hum.', null);
  } else {
    setFeedback('Step taken. Sight radius 2 — walls hide what lies beyond.', null);
  }
  sync();
}

function finishSector() {
  if (S.status === 'complete') {
    setFeedback('All three sectors surveyed in full. The Folded Observatory is charted — victory! Press Enter to run the expedition again.', null);
    showBanner('EXPEDITION COMPLETE', 'Every wing charted · ' + S.turn + ' turns this sector', 'Enter ↻ play again from Sector 1');
  } else {
    setFeedback('Sector ' + S.sector + ' cleared in ' + S.turn + ' turns! Press Enter to advance, or R to replay this sector.', null);
    showBanner('SECTOR CLEARED', S.name + ' · ' + S.turn + ' turns', 'Enter → next sector · R retry');
  }
}

function showBanner(title, sub, hint) {
  bannerEl.innerHTML = '';
  const h = document.createElement('div'); h.className = 'b-title'; h.textContent = title;
  const p = document.createElement('div'); p.className = 'b-sub'; p.textContent = sub;
  const q = document.createElement('div'); q.className = 'b-hint'; q.textContent = hint;
  bannerEl.append(h, p, q);
  bannerEl.classList.remove('hidden');
}
function hideBanner() { bannerEl.classList.add('hidden'); }

function retrySector() { loadSector(S.sector); }

function advance() {
  if (S.status === 'cleared') loadSector(S.sector + 1);
  else if (S.status === 'complete') loadSector(1);
}

function sync() {
  app.setAttribute('data-sector', String(S.sector));
  app.setAttribute('data-status', S.status);
  app.setAttribute('data-turn', String(S.turn));
  hud.sector.textContent = S.sector + ' / ' + STAGES.length;
  hud.turn.textContent = String(S.turn);
  hud.markers.textContent = S.collected.size + ' / ' + S.markers.length;
  hud.stage.textContent = S.name;
  hud.status.textContent = S.status === 'active' ? 'Surveying' : S.status === 'cleared' ? 'Cleared' : 'Complete';
  btnAdvance.disabled = !(S.status === 'cleared' || S.status === 'complete');
  btnAdvance.textContent = S.status === 'complete' ? 'Play again (Enter)' : 'Advance (Enter)';
  renderStrip();
  obsEl.textContent = JSON.stringify({
    at: S.at, crates: [], markers: Array.from(S.collected), spent: [],
    collapsed: [], enemy: -1, escort: -1, recruited: false,
    charge: null, pulses: 0, stun: 0
  });
  draw();
}

function renderStrip() {
  const strip = document.getElementById('sector-strip');
  strip.innerHTML = '';
  STAGES.forEach((st, i) => {
    const n = i + 1;
    const chip = document.createElement('span');
    chip.className = 'chip' + (n === S.sector ? ' now' : '') + (n < S.sector || (n === S.sector && S.status !== 'active') ? ' done' : '');
    chip.textContent = n + ' · ' + st.name;
    strip.appendChild(chip);
  });
}

const PAD_HUES = { '1': '#5ad1ff', '2': '#ffb454', '3': '#c792ff' };

function draw() {
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#070b16';
  ctx.fillRect(0, 0, W, H);
  const cell = Math.min(Math.floor(W / S.cols), Math.floor(H / S.rows));
  const ox = Math.floor((W - cell * S.cols) / 2), oy = Math.floor((H - cell * S.rows) / 2);
  const vis = visibleNow();
  for (let r = 0; r < S.rows; r++) for (let c = 0; c < S.cols; c++) {
    const i = r * S.cols + c, x = ox + c * cell, y = oy + r * cell;
    if (!S.seen.has(i)) {
      ctx.fillStyle = '#0a0f1e';
      ctx.fillRect(x, y, cell, cell);
      ctx.fillStyle = 'rgba(90,120,200,0.06)';
      ctx.fillRect(x + cell / 2 - 1, y + cell / 2 - 1, 2, 2);
      continue;
    }
    const lit = vis.has(i);
    const wall = S.walls.has(i);
    if (wall) {
      ctx.fillStyle = lit ? '#2b3a5e' : '#161e33';
      ctx.fillRect(x, y, cell, cell);
      ctx.fillStyle = lit ? '#3d5180' : '#1d2742';
      ctx.fillRect(x + 2, y + 2, cell - 4, 4);
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    } else {
      ctx.fillStyle = lit ? '#12203a' : '#0c1426';
      ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = lit ? 'rgba(110,160,255,0.14)' : 'rgba(110,160,255,0.05)';
      ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
      const digit = padDigitAt(i);
      if (digit) drawPad(x, y, cell, digit, lit);
      if (i === S.exit) drawExit(x, y, cell, lit);
      if (S.markers.includes(i)) drawMarker(x, y, cell, lit, S.collected.has(i));
    }
    if (!lit) {
      ctx.fillStyle = 'rgba(5,8,18,0.55)';
      ctx.fillRect(x, y, cell, cell);
    }
  }
  const pr = Math.floor(S.at / S.cols), pc = S.at % S.cols;
  const px = ox + pc * cell + cell / 2, py = oy + pr * cell + cell / 2;
  const glow = ctx.createRadialGradient(px, py, 2, px, py, cell * 1.1);
  glow.addColorStop(0, 'rgba(120,220,255,0.35)');
  glow.addColorStop(1, 'rgba(120,220,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(px - cell * 1.2, py - cell * 1.2, cell * 2.4, cell * 2.4);
  ctx.beginPath();
  ctx.arc(px, py, cell * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = '#eaf6ff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#5ad1ff';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px, py, cell * 0.12, 0, Math.PI * 2);
  ctx.fillStyle = '#1b3d5c';
  ctx.fill();
}

function drawPad(x, y, cell, digit, lit) {
  const hue = PAD_HUES[digit] || '#8affc1';
  const cx = x + cell / 2, cy = y + cell / 2;
  ctx.save();
  ctx.globalAlpha = lit ? 1 : 0.55;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 0.36, 0, Math.PI * 2);
  ctx.strokeStyle = hue;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 0.26, 0, Math.PI * 2);
  ctx.strokeStyle = hue;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = hue;
  ctx.font = 'bold ' + Math.floor(cell * 0.34) + 'px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(digit, cx, cy + 1);
  ctx.restore();
}

function drawExit(x, y, cell, lit) {
  ctx.save();
  ctx.globalAlpha = lit ? 1 : 0.55;
  const open = S.collected.size === S.markers.length;
  ctx.fillStyle = open ? '#123c2b' : '#3c1f28';
  ctx.fillRect(x + cell * 0.16, y + cell * 0.16, cell * 0.68, cell * 0.68);
  ctx.strokeStyle = open ? '#57e6a8' : '#e06a80';
  ctx.lineWidth = 3;
  ctx.strokeRect(x + cell * 0.16, y + cell * 0.16, cell * 0.68, cell * 0.68);
  ctx.fillStyle = open ? '#57e6a8' : '#e06a80';
  ctx.font = 'bold ' + Math.floor(cell * 0.3) + 'px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(open ? '⏏' : '✕', x + cell / 2, y + cell / 2 + 1);
  ctx.restore();
}

function drawMarker(x, y, cell, lit, taken) {
  const cx = x + cell / 2, cy = y + cell / 2, s = cell * 0.24;
  ctx.save();
  ctx.globalAlpha = lit ? 1 : 0.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy - s);
  ctx.lineTo(cx + s, cy);
  ctx.lineTo(cx, cy + s);
  ctx.lineTo(cx - s, cy);
  ctx.closePath();
  if (taken) {
    ctx.strokeStyle = 'rgba(150,170,210,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    ctx.fillStyle = '#ffe27a';
    ctx.fill();
    ctx.strokeStyle = '#fff6cf';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

const KEYMAP = {
  ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left',
  w: 'up', d: 'right', s: 'down', a: 'left',
  W: 'up', D: 'right', S: 'down', A: 'left'
};

document.addEventListener('keydown', (ev) => {
  if (ev.repeat) { if (KEYMAP[ev.key] || ev.key === ' ') ev.preventDefault(); return; }
  const dir = KEYMAP[ev.key];
  if (dir) { ev.preventDefault(); tryMove(dir); return; }
  if (ev.key === ' ') { ev.preventDefault(); waitTurn(); return; }
  if (ev.key === 'r' || ev.key === 'R') { ev.preventDefault(); retrySector(); return; }
  if (ev.key === 'Enter') { ev.preventDefault(); advance(); return; }
  if (ev.key === 'Backspace') { ev.preventDefault(); return; }
});

document.getElementById('btn-up').addEventListener('click', () => tryMove('up'));
document.getElementById('btn-down').addEventListener('click', () => tryMove('down'));
document.getElementById('btn-left').addEventListener('click', () => tryMove('left'));
document.getElementById('btn-right').addEventListener('click', () => tryMove('right'));
document.getElementById('btn-wait').addEventListener('click', waitTurn);
document.getElementById('btn-retry').addEventListener('click', retrySector);
btnAdvance.addEventListener('click', advance);

loadSector(1);
