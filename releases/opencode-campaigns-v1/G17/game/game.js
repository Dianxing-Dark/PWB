(function () {
  'use strict';

  var STAGES = [
    { name: 'Pendulum hall', map: [
      '###########',
      '#@...#...x#',
      '#....#....#',
      '#...123...#',
      '#..s.#4...#',
      '#....#5...#',
      '###########'
    ] },
    { name: 'Crossing gallery', map: [
      '###########',
      '#@...#...x#',
      '#..1234...#',
      '#....#5...#',
      '#.s..#6...#',
      '###########'
    ] },
    { name: 'Last tour', map: [
      '#############',
      '#@...#.....x#',
      '#..1234##...#',
      '#....#5...s.#',
      '#.s..#678...#',
      '#############'
    ] }
  ];

  var DIRS = { up: [-1, 0], right: [0, 1], down: [1, 0], left: [0, -1] };
  var app = document.getElementById('app');
  var boardEl = document.getElementById('board');
  var feedbackEl = document.getElementById('feedback');
  var overlayEl = document.getElementById('overlay');
  var obsEl = document.getElementById('pwb-observation');
  var S = null;

  function idx(r, c) { return r * S.w + c; }

  function loadStage(n) {
    var stage = STAGES[n - 1];
    var rows = stage.map;
    var w = rows[0].length, h = rows.length;
    var walls = [], trackMap = {}, markers = [], exit = -1, start = -1;
    for (var r = 0; r < h; r++) {
      for (var c = 0; c < w; c++) {
        var ch = rows[r][c], i = r * w + c;
        if (ch === '#') walls.push(i);
        else if (ch === '@') start = i;
        else if (ch === 'x') exit = i;
        else if (ch === 's') markers.push(i);
        else if (ch >= '1' && ch <= '9') trackMap[parseInt(ch, 10)] = i;
      }
    }
    var digits = Object.keys(trackMap).map(Number).sort(function (a, b) { return a - b; });
    var track = digits.map(function (d) { return trackMap[d]; });
    S = {
      sector: n, name: stage.name, w: w, h: h, rows: rows,
      walls: walls, wallSet: new Set(walls), track: track, trackDigits: digits,
      trackIndexAt: {}, markerOrder: markers.slice(), collected: [],
      exit: exit, player: start, turn: 0, status: 'active',
      sentinelStep: 0, sentinelDir: 1, enemy: track[0]
    };
    track.forEach(function (cell, k) { S.trackIndexAt[cell] = k; });
    buildBoard();
    setFeedback('Sector ' + n + ' \u2014 ' + stage.name + '. Collect ' + markers.length +
      ' relic' + (markers.length > 1 ? 's' : '') + ' \u25c7 and reach the exit \u2726. Watch the sentinel\u2019s next step.', null);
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

  function nextSentinel() {
    var step = S.sentinelStep, dir = S.sentinelDir, last = S.track.length - 1;
    if (step === last) dir = -1;
    else if (step === 0) dir = 1;
    return { cell: S.track[step + dir], step: step + dir, dir: dir };
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute('data-code', code);
    else feedbackEl.removeAttribute('data-code');
    feedbackEl.classList.toggle('bad', !!code);
  }

  function fail(code, text) {
    S.status = 'failed';
    setFeedback(text, code);
    showOverlay('Caught by the sentinel', text, 'Press R to retry this sector.');
    render();
  }

  function act(dirName) {
    if (!S || S.status !== 'active') return;
    var target = S.player;
    if (dirName) {
      var d = DIRS[dirName];
      var r = Math.floor(S.player / S.w) + d[0];
      var c = (S.player % S.w) + d[1];
      if (r < 0 || c < 0 || r >= S.h || c >= S.w) {
        setFeedback('A display wall blocks that way \u2014 no time passes.', 'terrain');
        render();
        return;
      }
      target = idx(r, c);
      if (S.wallSet.has(target)) {
        setFeedback('A display wall blocks that way \u2014 no time passes.', 'terrain');
        render();
        return;
      }
    }
    var nx = nextSentinel();
    S.turn += 1;
    S.player = target;
    var pickedNow = false;
    if (S.markerOrder.indexOf(target) !== -1 && S.collected.indexOf(target) === -1) {
      S.collected.push(target);
      pickedNow = true;
    }
    if (target === S.enemy) {
      fail('enemy_contact', 'You walked straight into the sentinel on tile ' + (S.sentinelStep + 1) +
        '. It never got to move \u2014 you share its square and the alarm bells ring!' +
        (pickedNow ? ' The relic there was secured, but the tour is over.' : ''));
      return;
    }
    S.sentinelStep = nx.step;
    S.sentinelDir = nx.dir;
    S.enemy = nx.cell;
    if (S.player === S.enemy) {
      fail('enemy_contact', 'The sentinel marched onto your new square, tile ' + (S.sentinelStep + 1) +
        '. Predict its next square, not its current one!' +
        (pickedNow ? ' The relic there was secured, but the tour is over.' : ''));
      return;
    }
    if (S.player === S.exit) {
      if (S.collected.length === S.markerOrder.length) {
        S.status = S.sector === STAGES.length ? 'complete' : 'cleared';
        if (S.status === 'complete') {
          setFeedback('All three halls secured in ' + S.turn + ' turns \u2014 the Clockwork Museum is safe!', null);
          showOverlay('Museum secured!', 'Every relic recovered, every automaton outwitted. Final sector cleared in ' + S.turn + ' turns.', 'Press Enter to play again from sector 1.');
        } else {
          setFeedback('Sector ' + S.sector + ' cleared in ' + S.turn + ' turns. Press Enter for the next hall.', null);
          showOverlay('Sector cleared', S.name + ' is behind you \u2014 ' + S.turn + ' turns, all relics in hand.', 'Press Enter to advance \u00b7 R to replay this sector.');
        }
        render();
        return;
      }
      setFeedback('The brass exit stays sealed \u2014 ' + (S.markerOrder.length - S.collected.length) +
        ' relic' + (S.markerOrder.length - S.collected.length > 1 ? 's' : '') + ' still missing.', 'exit_denied');
      render();
      return;
    }
    var msg = dirName ? 'You slip ' + dirName + '.' : 'You hold still and listen to the gears.';
    if (pickedNow) {
      msg += ' Relic secured (' + S.collected.length + '/' + S.markerOrder.length + ').';
    }
    msg += ' Sentinel now on tile ' + (S.sentinelStep + 1) + ', heading to tile ' + (nextSentinel().step + 1) + '.';
    setFeedback(msg, null);
    render();
  }

  function retry() { loadStage(S.sector); }

  function advance() {
    if (S.status === 'cleared') loadStage(S.sector + 1);
    else if (S.status === 'complete') loadStage(1);
  }

  function showOverlay(title, text, keys) {
    document.getElementById('overlay-title').textContent = title;
    document.getElementById('overlay-text').textContent = text;
    document.getElementById('overlay-keys').textContent = keys;
    overlayEl.hidden = false;
    overlayEl.className = S.status === 'failed' ? 'fail' : 'win';
  }

  function render() {
    app.setAttribute('data-sector', String(S.sector));
    app.setAttribute('data-status', S.status);
    app.setAttribute('data-turn', String(S.turn));
    document.getElementById('sector-num').textContent = String(S.sector);
    document.getElementById('sector-name').textContent = S.name;
    document.getElementById('turn-count').textContent = String(S.turn);
    document.getElementById('relic-count').textContent = S.collected.length + '/' + S.markerOrder.length;
    var chip = document.getElementById('state-chip');
    chip.textContent = { active: 'Active', failed: 'Caught!', cleared: 'Cleared', complete: 'Victory' }[S.status];
    chip.className = 'chip state-' + S.status;
    document.getElementById('btn-next').hidden = !(S.status === 'cleared' || S.status === 'complete');
    document.getElementById('btn-next').textContent = S.status === 'complete' ? 'Play again (Enter)' : 'Next sector (Enter)';
    if (S.status === 'active') overlayEl.hidden = true;
    var nxt = S.status === 'active' ? nextSentinel().cell : -1;
    for (var i = 0; i < S.cells.length; i++) {
      var cell = S.cells[i];
      var cls = 'cell';
      var label = '';
      if (S.wallSet.has(i)) cls += ' wall';
      else {
        cls += ' floor';
        if (i in S.trackIndexAt) {
          cls += ' track';
          label = String(S.trackDigits[S.trackIndexAt[i]]);
          if (i === nxt) cls += ' next-step';
        }
        if (S.markerOrder.indexOf(i) !== -1) {
          if (S.collected.indexOf(i) === -1) { cls += ' relic'; label = '\u25c7'; }
          else cls += ' relic-empty';
        }
        if (i === S.exit) { cls += ' exit'; label = '\u2726'; }
        if (i === S.enemy) { cls += ' sentinel'; label = '\u2699'; }
        if (i === S.player) { cls += ' player'; label = '\u263b'; }
        if (i === S.player && i === S.enemy) cls += ' collision';
      }
      cell.className = cls;
      cell.textContent = label;
    }
    obsEl.textContent = JSON.stringify({
      at: S.player,
      crates: [],
      markers: S.collected.slice(),
      spent: [],
      collapsed: [],
      enemy: S.enemy,
      escort: -1,
      recruited: false,
      charge: null,
      pulses: 0,
      stun: 0
    });
  }

  var KEY_DIRS = {
    ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left',
    w: 'up', d: 'right', s: 'down', a: 'left',
    W: 'up', D: 'right', S: 'down', A: 'left'
  };

  document.addEventListener('keydown', function (ev) {
    if (ev.repeat) { ev.preventDefault(); return; }
    var k = ev.key;
    if (k in KEY_DIRS) { ev.preventDefault(); act(KEY_DIRS[k]); return; }
    if (k === ' ' || k === 'Spacebar') { ev.preventDefault(); act(null); return; }
    if (k === 'r' || k === 'R') { ev.preventDefault(); retry(); return; }
    if (k === 'Enter') { ev.preventDefault(); advance(); return; }
    if (k === 'Backspace') { ev.preventDefault(); return; }
  });

  document.getElementById('btn-retry').addEventListener('click', retry);
  document.getElementById('btn-next').addEventListener('click', advance);
  document.getElementById('btn-wait').addEventListener('click', function () { act(null); });
  Array.prototype.forEach.call(document.querySelectorAll('.dpad button'), function (b) {
    b.addEventListener('click', function () { act(b.getAttribute('data-dir')); });
  });

  loadStage(1);
})();
