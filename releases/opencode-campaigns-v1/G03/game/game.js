(function () {
  'use strict';

  var STAGES = [
    { name: 'First window', map: [
      '#########',
      '#...#...#',
      '#.@ag.A.#',
      '#...#...#',
      '#...#..x#',
      '#########'
    ] },
    { name: 'Two sides of the yard', map: [
      '##########',
      '#....#..x#',
      '#.@a.g.A.#',
      '#....#...#',
      '#.b..g.B.#',
      '#....#...#',
      '##########'
    ] },
    { name: 'Relay crossing', map: [
      '###########',
      '#...#..#..#',
      '#.@ag..g.A#',
      '#...#..#..#',
      '#.b.g..g.B#',
      '#...#..#.x#',
      '###########'
    ] }
  ];

  var DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };

  var app = document.getElementById('app');
  var boardEl = document.getElementById('board');
  var feedbackEl = document.getElementById('feedback');
  var obsEl = document.getElementById('pwb-observation');
  var sectorLabel = document.getElementById('sector-label');
  var dots = document.getElementById('sector-dots').children;
  var lamp = document.getElementById('gate-lamp');
  var gateWord = document.getElementById('gate-word');
  var gateNext = document.getElementById('gate-next');
  var turnNum = document.getElementById('turn-num');
  var manifestEl = document.getElementById('manifest');
  var goalLine = document.getElementById('goal-line');
  var overlay = document.getElementById('overlay');
  var ovTitle = document.getElementById('ov-title');
  var ovText = document.getElementById('ov-text');
  var ovRetry = document.getElementById('ov-retry');
  var ovNext = document.getElementById('ov-next');

  var S = null;

  function idx(r, c) { return r * S.w + c; }
  function rowOf(i) { return Math.floor(i / S.w); }
  function colOf(i) { return i % S.w; }
  function isWall(i) { return S.base[i] === '#'; }
  function crateAt(i) {
    for (var k = 0; k < S.crates.length; k++) if (S.crates[k].pos === i) return k;
    return -1;
  }
  function allDocked() {
    for (var k = 0; k < S.crates.length; k++) {
      var c = S.crates[k];
      if (c.pos !== S.sockets[c.letter]) return false;
    }
    return true;
  }
  function dockedCount() {
    var n = 0;
    for (var k = 0; k < S.crates.length; k++) {
      var c = S.crates[k];
      if (c.pos === S.sockets[c.letter]) n++;
    }
    return n;
  }

  function loadSector(n) {
    var st = STAGES[n - 1];
    var h = st.map.length, w = st.map[0].length;
    var base = [], crates = [], sockets = {}, exit = -1, player = -1;
    for (var r = 0; r < h; r++) {
      for (var c = 0; c < w; c++) {
        var ch = st.map[r][c], i = r * w + c;
        if (ch === '@') { player = i; base.push('.'); }
        else if (ch === 'a' || ch === 'b') { crates.push({ letter: ch.toUpperCase(), pos: i }); base.push('.'); }
        else if (ch === 'A' || ch === 'B') { sockets[ch] = i; base.push(ch); }
        else if (ch === 'x') { exit = i; base.push('x'); }
        else base.push(ch);
      }
    }
    S = { sector: n, name: st.name, w: w, h: h, base: base, crates: crates,
          sockets: sockets, exit: exit, player: player, turn: 0, status: 'active' };
    buildBoard();
    setFeedback('Sector ' + n + ': ' + st.name + '. Gates admit entry on even turns — push every parcel onto its socket, then reach the exit.', null);
    render();
  }

  function buildBoard() {
    boardEl.innerHTML = '';
    boardEl.style.setProperty('--cols', S.w);
    boardEl.style.setProperty('--rows', S.h);
    S.cells = [];
    for (var i = 0; i < S.w * S.h; i++) {
      var d = document.createElement('div');
      d.className = 'cell';
      boardEl.appendChild(d);
      S.cells.push(d);
    }
  }

  function setFeedback(msg, code) {
    feedbackEl.textContent = msg;
    if (code) feedbackEl.setAttribute('data-code', code);
    else feedbackEl.removeAttribute('data-code');
    feedbackEl.classList.toggle('bad', !!code && S.status === 'active');
    feedbackEl.classList.toggle('good', S.status === 'cleared' || S.status === 'complete');
  }

  function reject(msg, code) { setFeedback(msg, code); render(); }

  function tryMove(dir) {
    if (S.status !== 'active') return;
    var d = DIRS[dir];
    var pr = rowOf(S.player), pc = colOf(S.player);
    var nr = pr + d[0], nc = pc + d[1];
    if (nr < 0 || nr >= S.h || nc < 0 || nc >= S.w) return reject('The yard fence blocks that way.', 'terrain');
    var t = idx(nr, nc);
    if (isWall(t)) return reject('A wall blocks that move — no time passes.', 'terrain');
    var k = crateAt(t);
    var newTurn = S.turn + 1;
    var open = newTurn % 2 === 0;
    if (k >= 0) {
      var br = nr + d[0], bc = nc + d[1];
      if (br < 0 || br >= S.h || bc < 0 || bc >= S.w) return reject('No room behind the parcel to push it.', 'crate_blocked');
      var b = idx(br, bc);
      if (isWall(b)) return reject('The parcel is jammed against a wall.', 'crate_blocked');
      if (crateAt(b) >= 0) return reject('Cannot push two parcels at once.', 'crate_blocked');
      if (S.base[t] === 'g' && !open) return reject('Gate closed on odd turn ' + newTurn + ' — the parcel cannot enter. Wait (Space) for an even turn.', 'gate_closed');
      if (S.base[b] === 'g' && !open) return reject('Gate closed on odd turn ' + newTurn + ' — the parcel cannot be pushed through. Wait (Space).', 'gate_closed');
      S.crates[k].pos = b;
      S.player = t;
      S.turn = newTurn;
      afterAccepted(k);
      return;
    }
    if (S.base[t] === 'g' && !open) return reject('Gate closed on odd turn ' + newTurn + ' — you cannot enter. Wait (Space) for an even turn.', 'gate_closed');
    S.player = t;
    S.turn = newTurn;
    afterAccepted(-1);
  }

  function afterAccepted(pushedK) {
    var msg;
    if (pushedK >= 0) {
      var c = S.crates[pushedK];
      if (c.pos === S.sockets[c.letter]) msg = 'Parcel ' + c.letter + ' docked on socket ' + c.letter + '.';
      else if (S.base[c.pos] === 'g') msg = 'Parcel ' + c.letter + ' sits in the gate corridor.';
      else msg = 'Pushed parcel ' + c.letter + '.';
    } else {
      msg = 'Moved.';
    }
    if (S.player === S.exit) {
      if (allDocked()) {
        S.status = S.sector === STAGES.length ? 'complete' : 'cleared';
        if (S.status === 'complete') {
          setFeedback('All three sectors dispatched in ' + S.turn + ' turns here — the whole railyard is clear. Victory! Press Enter to play again from sector 1.', null);
        } else {
          setFeedback('Sector ' + S.sector + ' cleared in ' + S.turn + ' turns! Press Enter for the next sector, or R to retry.', null);
        }
        render();
        return;
      }
      var missing = [];
      for (var k = 0; k < S.crates.length; k++) {
        var cc = S.crates[k];
        if (cc.pos !== S.sockets[cc.letter]) missing.push(cc.letter);
      }
      setFeedback('Exit locked — parcel' + (missing.length > 1 ? 's ' : ' ') + missing.join(', ') + ' not on socket' + (missing.length > 1 ? 's' : '') + ' yet.', 'exit_denied');
      render();
      return;
    }
    var left = S.crates.length - dockedCount();
    if (left === 0) msg += ' All cargo docked — head to the exit.';
    else msg += ' ' + left + ' parcel' + (left > 1 ? 's' : '') + ' still loose.';
    setFeedback(msg, null);
    render();
  }

  function waitTurn() {
    if (S.status !== 'active') return;
    S.turn += 1;
    var open = S.turn % 2 === 0;
    setFeedback('Waited — turn ' + S.turn + '. Gate is now ' + (open ? 'OPEN; move through it this turn.' : 'CLOSED; one more wait opens it.'), null);
    render();
  }

  function advance() {
    if (S.status === 'cleared') loadSector(S.sector + 1);
    else if (S.status === 'complete') loadSector(1);
  }

  function retry() { loadSector(S.sector); }

  function render() {
    app.setAttribute('data-sector', String(S.sector));
    app.setAttribute('data-status', S.status);
    app.setAttribute('data-turn', String(S.turn));
    sectorLabel.textContent = 'Sector ' + S.sector + ' / ' + STAGES.length + ' — ' + S.name;
    for (var di = 0; di < dots.length; di++) {
      dots[di].className = di + 1 < S.sector ? 'done' : (di + 1 === S.sector ? 'now' : '');
    }
    var open = S.turn % 2 === 0;
    lamp.className = 'lamp ' + (open ? 'open' : 'closed');
    gateWord.textContent = open ? 'GATE OPEN' : 'GATE CLOSED';
    turnNum.textContent = String(S.turn);
    gateNext.textContent = open ? 'closes next turn' : 'opens next turn';
    for (var i = 0; i < S.cells.length; i++) {
      var b = S.base[i];
      var cls = 'cell ';
      var glyph = '';
      if (b === '#') cls += 'wall';
      else {
        cls += 'floor';
        if (b === 'g') { cls += 'gate ' + (open ? 'gopen' : 'gclosed'); glyph = open ? '◈' : '◇'; }
        else if (b === 'A' || b === 'B') { cls += 'socket s' + b; glyph = b; }
        else if (b === 'x') { cls += 'exit' + (allDocked() ? ' ready' : ''); glyph = '⏻'; }
      }
      var k = crateAt(i);
      if (k >= 0) {
        var cr = S.crates[k];
        cls += ' crate c' + cr.letter + (cr.pos === S.sockets[cr.letter] ? ' docked' : '');
        glyph = cr.letter;
      }
      if (i === S.player) { cls += ' player'; glyph = '●'; }
      var cell = S.cells[i];
      if (cell.className !== cls) cell.className = cls;
      if (cell.textContent !== glyph) cell.textContent = glyph;
    }
    var mhtml = '';
    for (var m = 0; m < S.crates.length; m++) {
      var cm = S.crates[m];
      var ok = cm.pos === S.sockets[cm.letter];
      mhtml += '<li class="' + (ok ? 'ok' : '') + '"><span class="chip c' + cm.letter + '">' + cm.letter + '</span> parcel ' + cm.letter + ' → socket ' + cm.letter + ' <b>' + (ok ? 'DOCKED' : 'loose') + '</b></li>';
    }
    manifestEl.innerHTML = mhtml;
    goalLine.textContent = allDocked() ? 'Cargo complete — step onto the exit ⏻.' : 'Dock ' + dockedCount() + '/' + S.crates.length + ' parcels, then reach the exit ⏻.';
    if (S.status === 'active') {
      overlay.hidden = true;
    } else {
      overlay.hidden = false;
      overlay.className = S.status === 'failed' ? 'fail' : 'win';
      if (S.status === 'complete') {
        ovTitle.textContent = 'RAILYARD CLEAR — VICTORY';
        ovText.textContent = 'Every parcel docked and every operator out. Final sector done in ' + S.turn + ' turns. Press Enter to rematch from sector 1.';
        ovNext.textContent = 'Play again (Enter)';
        ovNext.hidden = false;
      } else if (S.status === 'cleared') {
        ovTitle.textContent = 'SECTOR ' + S.sector + ' CLEARED';
        ovText.textContent = 'Dispatched in ' + S.turn + ' turns. Enter advances to sector ' + (S.sector + 1) + ': ' + STAGES[S.sector].name + '.';
        ovNext.textContent = 'Next sector (Enter)';
        ovNext.hidden = false;
      } else {
        ovTitle.textContent = 'SECTOR FAILED';
        ovText.textContent = 'Press R to retry this sector.';
        ovNext.hidden = true;
      }
    }
    obsEl.textContent = JSON.stringify({
      at: S.player,
      crates: S.crates.map(function (c) { return c.pos; }),
      markers: [],
      spent: [],
      collapsed: [],
      enemy: -1,
      escort: -1,
      recruited: false,
      charge: null,
      pulses: 0,
      stun: 0
    });
  }

  var KEYMAP = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right',
    W: 'up', S: 'down', A: 'left', D: 'right'
  };

  document.addEventListener('keydown', function (e) {
    if (e.repeat) { e.preventDefault(); return; }
    var dir = KEYMAP[e.key];
    if (dir) { e.preventDefault(); tryMove(dir); return; }
    if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); waitTurn(); return; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); retry(); return; }
    if (e.key === 'Enter') { e.preventDefault(); advance(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); return; }
  });

  Array.prototype.forEach.call(document.querySelectorAll('.pad [data-dir]'), function (btn) {
    btn.addEventListener('click', function () { tryMove(btn.getAttribute('data-dir')); });
  });
  document.getElementById('wait-btn').addEventListener('click', waitTurn);
  ovRetry.addEventListener('click', retry);
  ovNext.addEventListener('click', advance);

  loadSector(1);
})();
