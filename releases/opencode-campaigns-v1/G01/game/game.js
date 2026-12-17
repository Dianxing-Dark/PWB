(function () {
  'use strict';

  var STAGES = [
    { name: 'The foundry floor', map: [
      '#########',
      '#.......#',
      '#.@aA...#',
      '#..#....#',
      '#...bB.x#',
      '#########'
    ] },
    { name: 'Crossed orders', map: [
      '#########',
      '#x....B.#',
      '#...a...#',
      '#.@.#...#',
      '#...b...#',
      '#.A.....#',
      '#########'
    ] },
    { name: 'The night delivery', map: [
      '##########',
      '#.B.....x#',
      '#.##..#..#',
      '#..b..a..#',
      '#..#..#..#',
      '#@.....A.#',
      '##########'
    ] }
  ];

  var DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };

  var app = document.getElementById('app');
  var boardEl = document.getElementById('board');
  var feedbackEl = document.getElementById('feedback');
  var obsEl = document.getElementById('pwb-observation');
  var sectorNumEl = document.getElementById('sector-num');
  var sectorNameEl = document.getElementById('sector-name');
  var turnCountEl = document.getElementById('turn-count');
  var dockedCountEl = document.getElementById('docked-count');
  var goalListEl = document.getElementById('goal-list');
  var overlayEl = document.getElementById('overlay');
  var overlayTitleEl = document.getElementById('overlay-title');
  var overlayTextEl = document.getElementById('overlay-text');
  var overlayBtnEl = document.getElementById('overlay-btn');
  var retryBtn = document.getElementById('retry-btn');
  var advanceBtn = document.getElementById('advance-btn');

  var S = null;

  function idx(r, c) { return r * S.w + c; }
  function inBounds(r, c) { return r >= 0 && r < S.h && c >= 0 && c < S.w; }
  function isWall(r, c) { return !inBounds(r, c) || S.walls[idx(r, c)]; }
  function crateAt(r, c) {
    for (var i = 0; i < S.crates.length; i++) {
      if (S.crates[i].r === r && S.crates[i].c === c) return i;
    }
    return -1;
  }
  function allDocked() {
    for (var i = 0; i < S.crates.length; i++) {
      var k = S.crates[i];
      if (S.sockets[idx(k.r, k.c)] !== k.letter) return false;
    }
    return true;
  }

  function loadSector(n) {
    var stage = STAGES[n - 1];
    var h = stage.map.length, w = stage.map[0].length;
    S = {
      sector: n, status: 'active', turn: 0, w: w, h: h,
      walls: new Array(w * h).fill(false),
      sockets: {}, exit: -1, player: -1, crates: [], spent: []
    };
    for (var r = 0; r < h; r++) {
      for (var c = 0; c < w; c++) {
        var ch = stage.map[r][c], p = r * w + c;
        if (ch === '#') S.walls[p] = true;
        else if (ch === '@') S.player = p;
        else if (ch === 'x') S.exit = p;
        else if (ch === 'a' || ch === 'b') S.crates.push({ letter: ch, r: r, c: c });
        else if (ch === 'A' || ch === 'B') S.sockets[p] = ch.toLowerCase();
      }
    }
    setFeedback('Sector ' + n + ': ' + stage.name + '. Push each lantern crate onto its matching socket, then reach the exit.', '');
    render();
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute('data-code', code);
    else feedbackEl.removeAttribute('data-code');
  }

  function reject(text, code) { setFeedback(text, code); render(); }

  function tryMove(dir) {
    if (S.status !== 'active') return;
    var d = DIRS[dir];
    var pr = Math.floor(S.player / S.w), pc = S.player % S.w;
    var nr = pr + d[0], nc = pc + d[1];
    if (isWall(nr, nc)) { reject('A wall blocks that way. No turn spent.', 'terrain'); return; }
    var ci = crateAt(nr, nc);
    if (ci >= 0) {
      var br = nr + d[0], bc = nc + d[1];
      if (isWall(br, bc)) { reject('The crate is jammed against a wall. Crates cannot be pulled.', 'crate_blocked'); return; }
      if (crateAt(br, bc) >= 0) { reject('You cannot push two crates at once.', 'crate_blocked'); return; }
      S.crates[ci].r = br; S.crates[ci].c = bc;
    }
    S.player = idx(nr, nc);
    S.turn++;
    afterAction(ci);
  }

  function waitTurn() {
    if (S.status !== 'active') return;
    S.turn++;
    afterAction(-1);
  }

  function afterAction(pushedIdx) {
    if (allDocked() && S.player === S.exit) {
      if (S.sector === STAGES.length) {
        S.status = 'complete';
        setFeedback('All lanterns delivered! The foundry shines tonight. Press Enter to play again from sector 1.', '');
      } else {
        S.status = 'cleared';
        setFeedback('Sector ' + S.sector + ' cleared in ' + S.turn + ' turns! Press Enter for the next sector, or R to replay this one.', '');
      }
    } else if (S.player === S.exit) {
      setFeedback('Exit denied: every crate must sit on its matching socket before you can leave.', 'exit_denied');
    } else if (pushedIdx >= 0) {
      var k = S.crates[pushedIdx];
      if (S.sockets[idx(k.r, k.c)] === k.letter) {
        setFeedback('Lantern ' + k.letter.toUpperCase() + ' docked on its socket. ' + dockedCount() + ' of ' + S.crates.length + ' delivered.', '');
      } else {
        setFeedback('Crate ' + k.letter.toUpperCase() + ' pushed. Turn ' + S.turn + '.', '');
      }
    } else {
      setFeedback('Turn ' + S.turn + '. Keep the lanes clear and dock both lanterns.', '');
    }
    render();
  }

  function dockedCount() {
    var n = 0;
    for (var i = 0; i < S.crates.length; i++) {
      var k = S.crates[i];
      if (S.sockets[idx(k.r, k.c)] === k.letter) n++;
    }
    return n;
  }

  function retry() { loadSector(S.sector); }

  function advance() {
    if (S.status === 'cleared') loadSector(S.sector + 1);
    else if (S.status === 'complete') loadSector(1);
  }

  function snapshot() {
    var crates = [];
    for (var i = 0; i < S.crates.length; i++) crates.push(idx(S.crates[i].r, S.crates[i].c));
    return {
      at: S.player, crates: crates, markers: [], spent: [], collapsed: [],
      enemy: -1, escort: -1, recruited: false, charge: null, pulses: 0, stun: 0
    };
  }

  function render() {
    app.setAttribute('data-sector', String(S.sector));
    app.setAttribute('data-status', S.status);
    app.setAttribute('data-turn', String(S.turn));
    sectorNumEl.textContent = String(S.sector);
    sectorNameEl.textContent = STAGES[S.sector - 1].name;
    turnCountEl.textContent = String(S.turn);
    dockedCountEl.textContent = dockedCount() + ' / ' + S.crates.length;

    boardEl.style.setProperty('--cols', S.w);
    boardEl.innerHTML = '';
    for (var r = 0; r < S.h; r++) {
      for (var c = 0; c < S.w; c++) {
        var p = idx(r, c);
        var cell = document.createElement('div');
        cell.className = 'cell';
        if (S.walls[p]) { cell.classList.add('wall'); boardEl.appendChild(cell); continue; }
        cell.classList.add('floor');
        if ((r + c) % 2 === 1) cell.classList.add('alt');
        var sock = S.sockets[p];
        if (sock) {
          cell.classList.add('socket', 'socket-' + sock);
          var mark = document.createElement('span');
          mark.className = 'socket-mark';
          mark.textContent = sock.toUpperCase();
          cell.appendChild(mark);
        }
        if (p === S.exit) {
          cell.classList.add('exit');
          var ex = document.createElement('span');
          ex.className = 'exit-mark';
          ex.textContent = '\u21E8';
          cell.appendChild(ex);
        }
        var ci = crateAt(r, c);
        if (ci >= 0) {
          var k = S.crates[ci];
          var box = document.createElement('div');
          box.className = 'crate crate-' + k.letter;
          if (sock === k.letter) box.classList.add('docked');
          box.textContent = k.letter.toUpperCase();
          cell.appendChild(box);
        }
        if (p === S.player) {
          var av = document.createElement('div');
          av.className = 'player';
          cell.appendChild(av);
        }
        boardEl.appendChild(cell);
      }
    }

    goalListEl.innerHTML = '';
    for (var i = 0; i < S.crates.length; i++) {
      var kk = S.crates[i];
      var done = S.sockets[idx(kk.r, kk.c)] === kk.letter;
      var li = document.createElement('div');
      li.className = 'goal' + (done ? ' done' : '');
      li.innerHTML = '<span class="chip chip-' + kk.letter + '">' + kk.letter.toUpperCase() + '</span>' +
        '<span>Lantern ' + kk.letter.toUpperCase() + ' \u2192 socket ' + kk.letter.toUpperCase() + '</span>' +
        '<span class="goal-state">' + (done ? 'Docked' : 'Pending') + '</span>';
      goalListEl.appendChild(li);
    }
    var exitLi = document.createElement('div');
    var exitDone = S.status === 'cleared' || S.status === 'complete';
    exitLi.className = 'goal' + (exitDone ? ' done' : '');
    exitLi.innerHTML = '<span class="chip chip-exit">\u21E8</span><span>Walk to the exit</span>' +
      '<span class="goal-state">' + (exitDone ? 'Done' : 'After docking') + '</span>';
    goalListEl.appendChild(exitLi);

    advanceBtn.disabled = !(S.status === 'cleared' || S.status === 'complete');
    advanceBtn.textContent = S.status === 'complete' ? 'Play again (Enter)' : 'Next (Enter)';

    if (S.status === 'cleared' || S.status === 'complete') {
      overlayEl.classList.remove('hidden');
      if (S.status === 'complete') {
        overlayTitleEl.textContent = 'Victory! All deliveries complete';
        overlayTextEl.textContent = 'Every lantern found its dock across all three sectors. The night shift is a success.';
        overlayBtnEl.textContent = 'Play again (Enter)';
      } else {
        overlayTitleEl.textContent = 'Sector ' + S.sector + ' cleared!';
        overlayTextEl.textContent = 'Finished in ' + S.turn + ' turns. Ready for the next order?';
        overlayBtnEl.textContent = 'Next sector (Enter)';
      }
    } else {
      overlayEl.classList.add('hidden');
    }

    obsEl.textContent = JSON.stringify(snapshot());
  }

  var KEYMAP = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right',
    W: 'up', S: 'down', A: 'left', D: 'right'
  };

  document.addEventListener('keydown', function (e) {
    if (e.repeat) { if (KEYMAP[e.key] || e.key === ' ' || e.key === 'Enter' || e.key === 'r' || e.key === 'R' || e.key === 'Backspace') e.preventDefault(); return; }
    var dir = KEYMAP[e.key];
    if (dir) { e.preventDefault(); tryMove(dir); return; }
    if (e.key === ' ') { e.preventDefault(); waitTurn(); return; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); retry(); return; }
    if (e.key === 'Enter') { e.preventDefault(); advance(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); return; }
  });

  document.querySelectorAll('.pad button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var d = btn.getAttribute('data-dir');
      if (d === 'wait') waitTurn(); else tryMove(d);
    });
  });
  retryBtn.addEventListener('click', retry);
  advanceBtn.addEventListener('click', advance);
  overlayBtnEl.addEventListener('click', advance);

  loadSector(1);
})();
