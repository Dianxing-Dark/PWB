'use strict';
(function () {
  var GAME = {
    title: 'Glacier Dispatch',
    stages: [
      { name: 'Blue lane', map: ['#########','#.......#','#.@aiiA.#','#..#....#','#......x#','#########'] },
      { name: 'Crosswind', map: ['##########','#x.....B.#','#..biiii.#','#...##...#','#.@aiiA..#','#........#','##########'] },
      { name: 'Broken shelf', map: ['##########','#...B....#','#...i.#..#','#.@bi.i..#','#.#.a.##.#','#...iA..x#','#........#','##########'] }
    ]
  };

  var DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
  var app = document.getElementById('app');
  var boardEl = document.getElementById('board');
  var feedbackEl = document.getElementById('feedback');
  var obsEl = document.getElementById('pwb-observation');
  var overlayEl = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayBtn = document.getElementById('overlay-btn');
  var advanceBtn = document.getElementById('advance-btn');
  var retryBtn = document.getElementById('retry-btn');

  var S = null;

  function loadStage(idx) {
    var stage = GAME.stages[idx];
    var rows = stage.map.length, cols = stage.map[0].length;
    var terrain = [], crates = [], sockets = {}, player = -1, exit = -1;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var ch = stage.map[r][c], i = r * cols + c, t = '.';
        if (ch === '#') t = '#';
        else if (ch === 'i') t = 'i';
        else if (ch === 'x') { t = 'x'; exit = i; }
        else if (ch === '@') player = i;
        else if (ch === 'a' || ch === 'b') crates.push({ id: ch, pos: i });
        else if (ch === 'A' || ch === 'B') { t = ch; sockets[ch.toLowerCase()] = i; }
        terrain.push(t);
      }
    }
    S = { idx: idx, rows: rows, cols: cols, terrain: terrain, crates: crates, sockets: sockets,
          player: player, exit: exit, turn: 0, status: 'active', lastSlide: null };
    setFeedback('Sector ' + (idx + 1) + ' — ' + stage.name + '. Slide every crate onto its matching socket, then reach the exit.', null);
    render();
  }

  function rc(i) { return [Math.floor(i / S.cols), i % S.cols]; }
  function at(r, c) { return (r < 0 || c < 0 || r >= S.rows || c >= S.cols) ? '#' : S.terrain[r * S.cols + c]; }
  function crateAt(i) { for (var k = 0; k < S.crates.length; k++) if (S.crates[k].pos === i) return S.crates[k]; return null; }
  function dockedCount() { var n = 0; for (var k = 0; k < S.crates.length; k++) if (S.sockets[S.crates[k].id] === S.crates[k].pos) n++; return n; }
  function allDocked() { return dockedCount() === S.crates.length; }

  function setFeedback(msg, code) {
    feedbackEl.textContent = msg;
    if (code) feedbackEl.setAttribute('data-code', code);
    else feedbackEl.removeAttribute('data-code');
  }

  function reject(msg, code) { setFeedback(msg, code); syncAttrs(); }

  function tryMove(dir) {
    if (S.status !== 'active') return;
    var d = DIRS[dir], p = rc(S.player), nr = p[0] + d[0], nc = p[1] + d[1];
    var ni = nr * S.cols + nc, t = at(nr, nc);
    if (t === '#') { reject('Solid ice wall that way — no move spent.', 'terrain'); return; }
    var crate = crateAt(ni);
    if (crate) {
      var br = nr + d[0], bc = nc + d[1], bi = br * S.cols + bc, bt = at(br, bc);
      if (bt === '#' || crateAt(bi)) { reject('The crate is blocked ahead — it cannot be pushed there.', 'crate_blocked'); return; }
      var finalPos = bi, slid = 0;
      while (at(br, bc) === 'i') {
        var fr = br + d[0], fc = bc + d[1], fi = fr * S.cols + fc, ft = at(fr, fc);
        if (ft === '#' || crateAt(fi)) break;
        br = fr; bc = fc; finalPos = fi; slid++;
        if (ft !== 'i') break;
      }
      crate.pos = finalPos;
      S.player = ni;
      S.lastSlide = slid > 0 ? { dir: dir, dist: slid } : null;
      acceptTurn(crate.id.toUpperCase() + '-crate ' + (slid > 0 ? 'slides ' + (slid + 1) + ' tiles across the ice.' : 'is shoved one tile.') +
        (S.sockets[crate.id] === finalPos ? ' Docked on its socket!' : ''));
      return;
    }
    S.player = ni;
    S.lastSlide = null;
    acceptTurn('You step ' + dir + '.');
  }

  function waitTurn() {
    if (S.status !== 'active') return;
    S.lastSlide = null;
    acceptTurn('You hold position and wait a turn.');
  }

  function acceptTurn(msg) {
    S.turn++;
    if (S.player === S.exit) {
      if (allDocked()) {
        S.status = (S.idx === GAME.stages.length - 1) ? 'complete' : 'cleared';
        if (S.status === 'complete') setFeedback('All cargo delivered across every sector — Glacier Dispatch complete! Press Enter to rematch from Sector 1.', null);
        else setFeedback('Sector cleared in ' + S.turn + ' turns! Press Enter for the next sector, or R to replay this one.', null);
      } else {
        setFeedback('Exit denied: ' + (S.crates.length - dockedCount()) + ' crate(s) still undocked. Finish the cargo first.', 'exit_denied');
      }
    } else {
      setFeedback(msg + ' Turn ' + S.turn + '.', null);
    }
    render();
  }

  function retry() { loadStage(S.idx); }

  function advance() {
    if (S.status === 'cleared') loadStage(S.idx + 1);
    else if (S.status === 'complete') loadStage(0);
  }

  function syncAttrs() {
    app.setAttribute('data-sector', String(S.idx + 1));
    app.setAttribute('data-status', S.status);
    app.setAttribute('data-turn', String(S.turn));
    obsEl.textContent = JSON.stringify({
      at: S.player,
      crates: S.crates.map(function (c) { return c.pos; }),
      markers: [], spent: [], collapsed: [],
      enemy: -1, escort: -1, recruited: false,
      charge: null, pulses: 0, stun: 0
    });
  }

  function render() {
    document.getElementById('sector-label').textContent = 'Sector ' + (S.idx + 1) + ' / ' + GAME.stages.length + ' — ' + GAME.stages[S.idx].name;
    document.getElementById('turn-val').textContent = String(S.turn);
    document.getElementById('cargo-val').textContent = dockedCount() + ' / ' + S.crates.length;
    document.getElementById('status-val').textContent = S.status === 'active' ? 'Active' : (S.status === 'cleared' ? 'Cleared' : (S.status === 'complete' ? 'Victory' : 'Failed'));
    boardEl.style.setProperty('--cols', S.cols);
    boardEl.innerHTML = '';
    for (var i = 0; i < S.rows * S.cols; i++) {
      var cell = document.createElement('div');
      var t = S.terrain[i];
      cell.className = 'cell ' + (t === '#' ? 'wall' : t === 'i' ? 'ice' : t === 'x' ? 'exit' : (t === 'A' || t === 'B') ? 'socket' : 'floor');
      if (t === 'A' || t === 'B') { var lbl = document.createElement('span'); lbl.className = 'socklbl'; lbl.textContent = t; cell.appendChild(lbl); }
      if (t === 'x') { var ex = document.createElement('span'); ex.className = 'exitlbl'; ex.textContent = 'EXIT'; cell.appendChild(ex); }
      var cr = crateAt(i);
      if (cr) {
        var box = document.createElement('div');
        var docked = S.sockets[cr.id] === i;
        box.className = 'crate crate-' + cr.id + (docked ? ' docked' : '');
        box.textContent = cr.id.toUpperCase();
        cell.appendChild(box);
      }
      if (i === S.player) { var you = document.createElement('div'); you.className = 'player'; cell.appendChild(you); }
      boardEl.appendChild(cell);
    }
    var done = S.status === 'cleared' || S.status === 'complete';
    overlayEl.hidden = !done;
    advanceBtn.disabled = !done;
    if (done) {
      if (S.status === 'complete') {
        overlayTitle.textContent = '❄ Victory — Harbor Cleared!';
        overlayText.textContent = 'Every crate found its socket across all three sectors. Final sector solved in ' + S.turn + ' turns.';
        overlayBtn.textContent = 'Rematch from Sector 1 (Enter)';
        advanceBtn.textContent = 'Rematch (Enter)';
      } else {
        overlayTitle.textContent = 'Sector ' + (S.idx + 1) + ' cleared!';
        overlayText.textContent = GAME.stages[S.idx].name + ' delivered in ' + S.turn + ' turns.';
        overlayBtn.textContent = 'Next sector (Enter)';
        advanceBtn.textContent = 'Next sector (Enter)';
      }
    }
    syncAttrs();
  }

  var KEYMAP = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
                 w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right' };

  document.addEventListener('keydown', function (e) {
    if (e.repeat) { if (KEYMAP[e.key] || e.key === ' ' || e.key === 'Enter' || e.key === 'r' || e.key === 'R' || e.key === 'Backspace') e.preventDefault(); return; }
    var dir = KEYMAP[e.key];
    if (dir) { e.preventDefault(); tryMove(dir); return; }
    if (e.key === ' ') { e.preventDefault(); waitTurn(); return; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); retry(); return; }
    if (e.key === 'Enter') { e.preventDefault(); advance(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); return; }
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-dir]'), function (b) {
    b.addEventListener('click', function () { tryMove(b.getAttribute('data-dir')); });
  });
  document.querySelector('[data-act="wait"]').addEventListener('click', waitTurn);
  retryBtn.addEventListener('click', retry);
  advanceBtn.addEventListener('click', advance);
  overlayBtn.addEventListener('click', advance);

  loadStage(0);
})();
