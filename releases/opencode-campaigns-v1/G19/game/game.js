"use strict";
(function () {
  var STAGES = [];
  var DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1]];
  var KEY_DIRS = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  var app = document.getElementById("app");
  var boardEl = document.getElementById("board");
  var feedbackEl = document.getElementById("feedback");
  var obsEl = document.getElementById("pwb-observation");
  var overlayEl = document.getElementById("overlay");
  var S = null;
  var cells = [];

  function idx(r, c) { return r * S.w + c; }
  function rc(i) { return [Math.floor(i / S.w), i % S.w]; }
  function isWall(i) { return S.grid[i] === "#"; }

  function parseStages(data) {
    STAGES = data.stages.map(function (st) { return { name: st.name, map: st.map }; });
    document.getElementById("pitch").textContent = data.pitch || "";
  }

  var FALLBACK = {
    pitch: "Carry one decoy pulse. At the right moment it jams a much faster echo.",
    stages: [
      { name: "Test beacon", map: ["###########", "#@.......x#", "#.###.###.#", "#s.+...e..#", "#.........#", "###########"] },
      { name: "Broken ring", map: ["###########", "#@.+...s.x#", "#.##.###..#", "#..s.e....#", "#.........#", "###########"] },
      { name: "Last signal", map: ["#############", "#@..+......x#", "#.#.###.##..#", "#s#...e.....#", "#.....s..+..#", "#############"] }
    ]
  };

  function boot(data) {
    parseStages(data);
    loadStage(1);
  }

  function loadStage(n) {
    var st = STAGES[n - 1];
    if (!st) return;
    var h = st.map.length, w = st.map[0].length;
    var grid = [], markers = [], refuges = [], player = -1, enemy = -1, exit = -1;
    for (var r = 0; r < h; r++) {
      for (var c = 0; c < w; c++) {
        var ch = st.map[r][c], i = r * w + c;
        grid.push(ch);
        if (ch === "@") player = i;
        else if (ch === "e") enemy = i;
        else if (ch === "x") exit = i;
        else if (ch === "s") markers.push(i);
        else if (ch === "+") refuges.push(i);
      }
    }
    S = { sector: n, name: st.name, w: w, h: h, grid: grid, player: player, enemy: enemy, exit: exit,
      markers: markers, collected: [], refuges: refuges, spent: [], pulses: 1, stun: 0, turn: 0, status: "active" };
    buildBoard();
    setFeedback("Sector " + n + " · " + st.name + ". Collect every ◇ beacon, then reach the exit ✕.", null);
    render();
  }

  function buildBoard() {
    boardEl.innerHTML = "";
    boardEl.style.setProperty("--cols", S.w);
    boardEl.style.setProperty("--rows", S.h);
    cells = [];
    for (var i = 0; i < S.w * S.h; i++) {
      var d = document.createElement("div");
      d.className = "cell";
      boardEl.appendChild(d);
      cells.push(d);
    }
  }

  function bfsStep(from, to) {
    if (from === to) return from;
    var prev = new Array(S.w * S.h).fill(-2);
    prev[from] = -1;
    var q = [from];
    while (q.length) {
      var cur = q.shift();
      if (cur === to) break;
      var p = rc(cur);
      for (var d = 0; d < 4; d++) {
        var nr = p[0] + DIRS[d][0], nc = p[1] + DIRS[d][1];
        if (nr < 0 || nc < 0 || nr >= S.h || nc >= S.w) continue;
        var ni = idx(nr, nc);
        if (isWall(ni) || prev[ni] !== -2) continue;
        prev[ni] = cur;
        q.push(ni);
      }
    }
    if (prev[to] === -2) return from;
    var node = to;
    while (prev[node] !== from) node = prev[node];
    return node;
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute("data-code", code);
    else feedbackEl.removeAttribute("data-code");
    feedbackEl.classList.toggle("bad", !!code);
  }

  function fail(code, text) {
    S.status = "failed";
    setFeedback(text, code);
    render();
  }

  function clearStage() {
    S.status = S.sector === STAGES.length ? "complete" : "cleared";
    setFeedback(S.status === "complete"
      ? "All three sectors cleared — the beacon network is live. Victory! Press Enter to play again."
      : "Sector " + S.sector + " cleared in " + S.turn + " turns. Press Enter for the next sector.", null);
    render();
  }

  function acceptTurn(newPlayer, msg, pulseFired) {
    var oldEnemy = S.enemy;
    var jammedBefore = S.stun > 0;
    var jamActive = jammedBefore || pulseFired;
    S.player = newPlayer;
    S.turn++;
    if (S.grid[newPlayer] === "s" && S.collected.indexOf(newPlayer) === -1) {
      S.collected.push(newPlayer);
      msg = "Beacon ◇ secured (" + S.collected.length + "/" + S.markers.length + ").";
    }
    if (S.grid[newPlayer] === "+" && S.spent.indexOf(newPlayer) === -1) {
      S.spent.push(newPlayer);
      S.pulses++;
      msg = "Pulse cache drained: +1 decoy pulse.";
    }
    if (newPlayer === oldEnemy) { fail("enemy_contact", "You stepped into the echo's square. Press R to retry this sector."); return; }
    if (S.stun > 0) S.stun--;
    else if (!pulseFired) {
      S.enemy = bfsStep(S.enemy, S.player);
      if (S.enemy === S.player) { fail("enemy_contact", "The echo caught you. Press R to retry this sector."); return; }
    }
    if (S.status !== "active") return;
    if (S.player === S.exit) {
      if (S.collected.length === S.markers.length) clearStage();
      else {
        setFeedback("Exit locked: " + (S.markers.length - S.collected.length) + " beacon(s) still missing — collect them first.", "exit_denied");
        render();
      }
      return;
    }
    render(jamActive ? msg + " Echo jammed — " + S.stun + " future turn(s) remain." : msg);
  }

  function tryMove(d) {
    if (!S || S.status !== "active") return;
    var p = rc(S.player);
    var nr = p[0] + DIRS[d][0], nc = p[1] + DIRS[d][1];
    if (nr < 0 || nc < 0 || nr >= S.h || nc >= S.w || isWall(idx(nr, nc))) {
      setFeedback("A wall blocks that way — no turn spent.", "terrain");
      return;
    }
    acceptTurn(idx(nr, nc), "Moved.");
  }

  function waitTurn() {
    if (!S || S.status !== "active") return;
    acceptTurn(S.player, "Held position.");
  }

  function firePulse() {
    if (!S || S.status !== "active") return;
    if (S.pulses <= 0) {
      setFeedback("No decoy pulses left — find a + cache.", "no_pulse");
      return;
    }
    S.pulses--;
    S.stun = 4;
    acceptTurn(S.player, "Decoy pulse fired!", true);
  }

  function retry() { if (S) loadStage(S.sector); }

  function advance() {
    if (!S) return;
    if (S.status === "cleared") loadStage(S.sector + 1);
    else if (S.status === "complete") loadStage(1);
  }

  function snapshot() {
    return { at: S.player, crates: [], markers: S.collected.slice(), spent: S.spent.slice(), collapsed: [],
      enemy: S.enemy, escort: -1, recruited: false, charge: null, pulses: S.pulses, stun: S.stun };
  }

  function render(msg) {
    if (msg && S.status === "active") setFeedback(msg, null);
    app.setAttribute("data-sector", String(S.sector));
    app.setAttribute("data-status", S.status);
    app.setAttribute("data-turn", String(S.turn));
    document.getElementById("sector-num").textContent = "Sector " + S.sector + " / " + STAGES.length;
    document.getElementById("sector-name").textContent = S.name;
    var chip = document.getElementById("status-chip");
    chip.textContent = S.status.toUpperCase();
    chip.className = "st-" + S.status;
    document.getElementById("goal-markers").textContent = "◇ Beacons: " + S.collected.length + " / " + S.markers.length;
    document.getElementById("goal-exit").textContent = S.collected.length === S.markers.length
      ? "Exit ✕ unlocked — get there!" : "Reach exit ✕ with all beacons";
    document.getElementById("pulse-count").textContent = String(S.pulses);
    var stun = S.stun;
    document.getElementById("jam-count").textContent = String(stun);
    document.getElementById("turn-count").textContent = String(S.turn);
    var pips = document.getElementById("pulse-pips");
    pips.innerHTML = "";
    for (var k = 0; k < Math.min(S.pulses, 8); k++) {
      var pip = document.createElement("span");
      pip.className = "pip";
      pips.appendChild(pip);
    }
    for (var i = 0; i < cells.length; i++) {
      var ch = S.grid[i], cls = "cell", glyph = "";
      if (ch === "#") cls += " wall";
      else {
        cls += " floor";
        if (ch === "x") { cls += " exit"; glyph = "✕"; }
        if (ch === "s" && S.collected.indexOf(i) === -1) { cls += " marker"; glyph = "◇"; }
        if (ch === "+") { cls += S.spent.indexOf(i) === -1 ? " refuge" : " refuge spent"; glyph = "+"; }
      }
      if (i === S.enemy) { cls += " enemy" + (stun > 0 ? " jammed" : ""); glyph = "◉"; }
      if (i === S.player) { cls += " player"; glyph = "◆"; }
      cells[i].className = cls;
      cells[i].textContent = glyph;
    }
    renderOverlay();
    obsEl.textContent = JSON.stringify(snapshot());
  }

  function renderOverlay() {
    var actions = document.getElementById("overlay-actions");
    actions.innerHTML = "";
    if (S.status === "active") { overlayEl.hidden = true; return; }
    overlayEl.hidden = false;
    var title = document.getElementById("overlay-title");
    var text = document.getElementById("overlay-text");
    function btn(label, fn) {
      var b = document.createElement("button");
      b.className = "ov-btn";
      b.textContent = label;
      b.addEventListener("click", fn);
      actions.appendChild(b);
    }
    if (S.status === "failed") {
      title.textContent = "Signal lost";
      text.textContent = "The echo overran your beacon on turn " + S.turn + ".";
      btn("R · Retry sector", retry);
    } else if (S.status === "cleared") {
      title.textContent = "Sector cleared";
      text.textContent = S.name + " secured in " + S.turn + " turns.";
      btn("Enter · Next sector", advance);
      btn("R · Replay sector", retry);
    } else {
      title.textContent = "★ Victory — network live ★";
      text.textContent = "All three sectors cleared. The decoy beacons hold the line.";
      btn("Enter · Play again", advance);
      btn("R · Replay sector", retry);
    }
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.repeat) { if (KEY_DIRS[ev.code] !== undefined || ["Space", "KeyE", "KeyR", "Enter", "Backspace"].indexOf(ev.code) !== -1) ev.preventDefault(); return; }
    var code = ev.code;
    if (KEY_DIRS[code] !== undefined) { ev.preventDefault(); tryMove(KEY_DIRS[code]); return; }
    if (code === "Space") { ev.preventDefault(); waitTurn(); return; }
    if (code === "KeyE") { ev.preventDefault(); firePulse(); return; }
    if (code === "KeyR") { ev.preventDefault(); retry(); return; }
    if (code === "Enter") { ev.preventDefault(); advance(); return; }
    if (code === "Backspace") { ev.preventDefault(); return; }
  });

  document.getElementById("pad").addEventListener("click", function (ev) {
    var b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.dir) tryMove(["up", "right", "down", "left"].indexOf(b.dataset.dir));
    else if (b.dataset.act === "wait") waitTurn();
    else if (b.dataset.act === "pulse") firePulse();
    else if (b.dataset.act === "retry") retry();
    b.blur();
  });

  function validData(d) {
    return d && Array.isArray(d.stages) && d.stages.length === 3 && d.stages.every(function (st) {
      return st && typeof st.name === "string" && Array.isArray(st.map) && st.map.length > 0 &&
        st.map.every(function (row) { return typeof row === "string" && row.length === st.map[0].length; });
    });
  }

  if (typeof fetch === "function") {
    fetch("game.json").then(function (r) { if (!r.ok) throw new Error("bad status"); return r.json(); })
      .then(function (d) { boot(validData(d) ? d : FALLBACK); })
      .catch(function () { boot(FALLBACK); });
  } else boot(FALLBACK);
})();
