(function () {
  'use strict';

  var STAGES = [
    { name: 'Single span', map: [
      '#########',
      '#...#..x#',
      '#.@af.A.#',
      '#...#...#',
      '#...#...#',
      '#########'
    ] },
    { name: 'Parallel spans', map: [
      '##########',
      '#.......x#',
      '#.@af..A.#',
      '#...#....#',
      '#.b.f..B.#',
      '#...#....#',
      '##########'
    ] },
    { name: 'Folded deck', map: [
      '###########',
      '#.........#',
      '#.@af..f.A#',
      '#...#..#..#',
      '#.b.f..f.B#',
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
  var turnLabel = document.getElementById('turn-label');
  var goalsEl = document.getElementById('goals');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayKeys = document.getElementById('overlay-keys');
  var advanceBtn = document.getElementById('advance-btn');

  var S = null;

  function idx(r, c) { return r * S.w + c; }
  function inBounds(r, c) { return r >= 0 && r < S.h && c >= 0 && c < S.w; }
  function isWall(r, c) { return !inBounds(r, c) || S.base[idx(r, c)] === '#'; }
  function crateAt(r, c) {
    for (var i = 0; i < S.crates.length; i++) {
      if (S.crates[i].r === r && S.crates[i].c === c) return i;
    }
    return -1;
  }
  function collapsed(r, c) { return S.collapsedSet.has(idx(r, c)); }

  function loadStage(n) {
    var stage = STAGES[n - 1];
    var rows = stage.map;
    var h = rows.length, w = rows[0].length;
    var base = [], targets = {}, crates = [], player = -1, exit = -1;
    for (var r = 0; r < h; r++) {
      for (var c = 0; c < w; c++) {
        var ch = rows[r][c];
        var i = r * w + c;
        if (ch === '@') { player = i; base.push('.'); }
        else if (ch === 'a' || ch === 'b') { crates.push({ id: ch, r: r, c: c }); base.push('.'); }
        else if (ch === 'A' || ch === 'B') { targets[i] = ch.toLowerCase(); base.push(ch); }
        else if (ch === 'x') { exit = i; base.push(ch); }
        else base.push(ch);
      }
    }
    S = {
      sector: n, name: stage.name, w: w, h: h, base: base,
      targets: targets, crates: crates, player: player, exit: exit,
      collapsedSet: new Set(), collapsedOrder: [],
      turn: 0, status: 'active'
    };
    setFeedback('Sector ' + n + ' — ' + stage.name + '. Match every crate to its socket, then reach the exit. Paper floor collapses behind you.', null);
    render();
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute('data-code', code);
    else feedbackEl.removeAttribute('data-code');
  }

  function reject(text, code) { setFeedback(text, code); }

  function collapseIfFragile(i) {
    if (S.base[i] === 'f' && !S.collapsedSet.has(i)) {
      S.collapsedSet.add(i);
      S.collapsedOrder.push(i);
    }
  }

  function allMatched() {
    for (var i = 0; i < S.crates.length; i++) {
      var cr = S.crates[i];
      if (S.targets[idx(cr.r, cr.c)] !== cr.id) return false;
    }
    return true;
  }

  function tryMove(dr, dc) {
    if (S.status !== 'active') return;
    var pr = Math.floor(S.player / S.w), pc = S.player % S.w;
    var nr = pr + dr, nc = pc + dc;
    if (isWall(nr, nc)) { reject('A bulkhead wall blocks that way.', 'terrain'); return; }
    if (collapsed(nr, nc)) { reject('That paper floor already collapsed into the void — you cannot step there.', 'collapsed_floor'); return; }
    var ci = crateAt(nr, nc);
    if (ci >= 0) {
      var br = nr + dr, bc = nc + dc;
      if (isWall(br, bc)) { reject('The crate is jammed against a wall — it cannot be pushed.', 'crate_blocked'); return; }
      if (collapsed(br, bc)) { reject('The crate would fall into a collapsed tile — push blocked.', 'crate_blocked'); return; }
      if (crateAt(br, bc) >= 0) { reject('You cannot push two crates at once.', 'crate_blocked'); return; }
      S.crates[ci].r = br; S.crates[ci].c = bc;
    }
    collapseIfFragile(S.player);
    S.player = idx(nr, nc);
    S.turn++;
    afterTurn(ci);
  }

  function waitTurn() {
    if (S.status !== 'active') return;
    S.turn++;
    setFeedback('You hold position on the deck. Turn ' + S.turn + '.', null);
    render();
  }

  function afterTurn(pushedCrate) {
    if (S.player === S.exit) {
      if (allMatched()) {
        S.status = S.sector === STAGES.length ? 'complete' : 'cleared';
        if (S.status === 'complete') {
          setFeedback('All cargo delivered across every span. The Paper Moon sails on — you win! Press Enter to play again.', null);
        } else {
          setFeedback('Sector ' + S.sector + ' cleared in ' + S.turn + ' turns! Press Enter for the next sector, or R to replay this one.', null);
        }
      } else {
        reject('The hatch stays sealed: not every crate is on its matching socket yet. Match all cargo, then return to the exit.', 'exit_denied');
      }
      render();
      return;
    }
    var msg = 'Turn ' + S.turn + '. ';
    if (pushedCrate >= 0) {
      var cr = S.crates[pushedCrate];
      if (S.targets[idx(cr.r, cr.c)] === cr.id) msg += 'Crate ' + cr.id + ' seated on socket ' + cr.id.toUpperCase() + '. ';
      else msg += 'Crate ' + cr.id + ' pushed. ';
    }
    var left = S.crates.filter(function (k) { return S.targets[idx(k.r, k.c)] !== k.id; }).length;
    msg += left === 0 ? 'All cargo matched — head for the exit!' : left + ' crate' + (left > 1 ? 's' : '') + ' still unmatched.';
    setFeedback(msg, null);
    render();
  }

  function retry() { loadStage(S.sector); }

  function advance() {
    if (S.status === 'cleared') loadStage(S.sector + 1);
    else if (S.status === 'complete') loadStage(1);
    else if (S.status === 'failed') reject('This attempt failed — press R to retry the sector before advancing.', null);
    else reject('Nothing to advance yet — clear this sector first.', null);
  }

  function snapshot() {
    return {
      at: S.player,
      crates: S.crates.map(function (cr) { return idx(cr.r, cr.c); }),
      markers: [],
      spent: [],
      collapsed: S.collapsedOrder.slice(),
      enemy: -1,
      escort: -1,
      recruited: false,
      charge: null,
      pulses: 0,
      stun: 0
    };
  }

  function render() {
    app.setAttribute('data-sector', String(S.sector));
    app.setAttribute('data-status', S.status);
    app.setAttribute('data-turn', String(S.turn));
    sectorLabel.textContent = 'Sector ' + S.sector + ' / ' + STAGES.length + ' — ' + S.name;
    turnLabel.textContent = 'Turn ' + S.turn;
    obsEl.textContent = JSON.stringify(snapshot());

    boardEl.style.setProperty('--cols', S.w);
    boardEl.innerHTML = '';
    for (var r = 0; r < S.h; r++) {
      for (var c = 0; c < S.w; c++) {
        var i = idx(r, c);
        var cell = document.createElement('div');
        cell.className = 'cell';
        var b = S.base[i];
        if (b === '#') cell.classList.add('wall');
        else {
          cell.classList.add('floor');
          if (b === 'f') cell.classList.add(collapsed(r, c) ? 'void' : 'fragile');
          if (b === 'A' || b === 'B') {
            cell.classList.add('socket', 'socket-' + b.toLowerCase());
            var letter = document.createElement('span');
            letter.className = 'socket-letter';
            letter.textContent = b;
            cell.appendChild(letter);
          }
          if (b === 'x') cell.classList.add('exit');
          var ci = crateAt(r, c);
          if (ci >= 0) {
            var crate = document.createElement('span');
            var matched = S.targets[i] === S.crates[ci].id;
            crate.className = 'crate crate-' + S.crates[ci].id + (matched ? ' matched' : '');
            crate.textContent = S.crates[ci].id.toUpperCase();
            cell.appendChild(crate);
          }
          if (i === S.player) {
            var p = document.createElement('span');
            p.className = 'player';
            cell.appendChild(p);
          }
        }
        boardEl.appendChild(cell);
      }
    }

    goalsEl.innerHTML = '';
    S.crates.forEach(function (cr) {
      var li = document.createElement('li');
      var ok = S.targets[idx(cr.r, cr.c)] === cr.id;
      li.className = ok ? 'done' : '';
      li.textContent = (ok ? '✓ ' : '○ ') + 'Crate ' + cr.id + ' → socket ' + cr.id.toUpperCase();
      goalsEl.appendChild(li);
    });
    var ex = document.createElement('li');
    ex.className = S.status === 'cleared' || S.status === 'complete' ? 'done' : '';
    ex.textContent = (ex.className ? '✓ ' : '○ ') + 'Reach the exit with all cargo matched';
    goalsEl.appendChild(ex);

    if (S.status === 'active') {
      overlay.hidden = true;
    } else {
      overlay.hidden = false;
      overlay.className = S.status === 'failed' ? 'fail' : 'win';
      if (S.status === 'failed') {
        overlayTitle.textContent = 'Hatch sealed';
        overlayText.textContent = 'Cargo was not fully matched when you reached the exit.';
        overlayKeys.textContent = 'Press R to retry this sector';
      } else if (S.status === 'cleared') {
        overlayTitle.textContent = 'Sector ' + S.sector + ' cleared!';
        overlayText.textContent = 'Delivered in ' + S.turn + ' turns.';
        overlayKeys.textContent = 'Enter — next sector · R — replay';
      } else {
        overlayTitle.textContent = '★ Victory — all spans delivered ★';
        overlayText.textContent = 'The Paper Moon Cargo run is complete. Every crate found its socket.';
        overlayKeys.textContent = 'Press Enter to play again from Sector 1';
      }
    }
    advanceBtn.disabled = !(S.status === 'cleared' || S.status === 'complete');
  }

  var KEYMAP = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right',
    W: 'up', S: 'down', A: 'left', D: 'right'
  };

  function act(name) {
    if (name === 'retry') { retry(); return; }
    if (name === 'advance') { advance(); return; }
    if (name === 'wait') { waitTurn(); return; }
    var d = DIRS[name];
    if (d) tryMove(d[0], d[1]);
  }

  document.addEventListener('keydown', function (e) {
    if (e.repeat) { if (KEYMAP[e.key] || e.key === ' ' || e.key === 'Enter' || e.key === 'r' || e.key === 'R') e.preventDefault(); return; }
    var k = e.key;
    if (KEYMAP[k]) { e.preventDefault(); act(KEYMAP[k]); return; }
    if (k === ' ') { e.preventDefault(); act('wait'); return; }
    if (k === 'r' || k === 'R') { e.preventDefault(); act('retry'); return; }
    if (k === 'Enter') { e.preventDefault(); act('advance'); return; }
    if (k === 'Backspace') { e.preventDefault(); return; }
  });

  document.querySelectorAll('button[data-act]').forEach(function (btn) {
    btn.addEventListener('click', function () { act(btn.getAttribute('data-act')); btn.blur(); });
  });

  loadStage(1);
})();
