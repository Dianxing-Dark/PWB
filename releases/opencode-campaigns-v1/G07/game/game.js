"use strict";
(function () {
  var STAGES = [
    { name: "Moon ford", map: [
      "###########",
      "#@..#....x#",
      "#...~.....#",
      "#...#.#s..#",
      "#s..#.....#",
      "###########" ] },
    { name: "Two sandbars", map: [
      "###########",
      "#@..#..#..#",
      "#.s.~..~.x#",
      "#...#..#..#",
      "#...#s.#..#",
      "###########" ] },
    { name: "North spit", map: [
      "#############",
      "#@..#...#..x#",
      "#...~.s.#...#",
      "#.s.#...~...#",
      "#...#..s#...#",
      "#############" ] }
  ];
  var DIRS = { up: [-1, 0], right: [0, 1], down: [1, 0], left: [0, -1] };
  var ORDER = ["up", "right", "down", "left"];
  var $ = function (id) { return document.getElementById(id); };
  var app = $("app"), boardEl = $("board"), feedbackEl = $("feedback"), obsEl = $("pwb-observation");
  var banner = $("banner"), bannerTitle = $("banner-title"), bannerText = $("banner-text"), bannerHint = $("banner-hint");
  var btnAdvance = $("btn-advance"), btnRetry = $("btn-retry");
  var stageIdx = 0, S = null, cells = [];

  function idx(r, c) { return r * S.w + c; }
  function isLow(t) { var m = t % 4; return m === 0 || m === 1; }
  function turnsToHigh(t) { return ((2 - t % 4) + 4) % 4; }

  function loadStage(i) {
    stageIdx = i;
    var st = STAGES[i], rows = st.map, h = rows.length, w = rows[0].length;
    var terrain = [], markers = [], start = -1, exit = -1;
    for (var r = 0; r < h; r++) for (var c = 0; c < w; c++) {
      var ch = rows[r][c], k = r * w + c;
      if (ch === "@") { start = k; terrain.push("."); }
      else if (ch === "s") { markers.push(k); terrain.push("s"); }
      else if (ch === "x") { exit = k; terrain.push("x"); }
      else terrain.push(ch);
    }
    S = { w: w, h: h, terrain: terrain, markers: markers, collected: [], player: start,
          exit: exit, turn: 0, status: "active", seen: new Array(w * h).fill(false), vis: new Set() };
    computeVisibility();
    buildBoard();
    setFeedback("Sector " + (i + 1) + " — " + st.name + ". Tide is low; survey the ◇ markers and reach the exit.", null);
    render();
  }

  function computeVisibility() {
    S.vis = new Set();
    var q = [[S.player, 0]];
    S.vis.add(S.player); S.seen[S.player] = true;
    while (q.length) {
      var cur = q.shift(), k = cur[0], d = cur[1];
      if (S.terrain[k] === "#" || d >= 2) continue;
      var r = Math.floor(k / S.w), c = k % S.w;
      for (var n = 0; n < 4; n++) {
        var nr = r + DIRS[ORDER[n]][0], nc = c + DIRS[ORDER[n]][1];
        if (nr < 0 || nc < 0 || nr >= S.h || nc >= S.w) continue;
        var nk = nr * S.w + nc;
        if (!S.vis.has(nk)) { S.vis.add(nk); S.seen[nk] = true; q.push([nk, d + 1]); }
      }
    }
  }

  function buildBoard() {
    boardEl.innerHTML = "";
    boardEl.style.setProperty("--cols", S.w);
    cells = [];
    for (var k = 0; k < S.w * S.h; k++) {
      var el = document.createElement("div");
      el.className = "cell";
      boardEl.appendChild(el);
      cells.push(el);
    }
  }

  function setFeedback(msg, code) {
    feedbackEl.textContent = msg;
    if (code) feedbackEl.setAttribute("data-code", code);
    else feedbackEl.removeAttribute("data-code");
    feedbackEl.classList.toggle("bad", !!code && S.status !== "cleared" && S.status !== "complete");
    feedbackEl.classList.toggle("good", S.status === "cleared" || S.status === "complete");
  }

  function reject(msg, code) { setFeedback(msg, code); render(); }

  function act(dir) {
    if (S.status !== "active") return;
    var target = S.player;
    if (dir !== "wait") {
      var r = Math.floor(S.player / S.w) + DIRS[dir][0], c = S.player % S.w + DIRS[dir][1];
      if (r < 0 || c < 0 || r >= S.h || c >= S.w) { reject("The sea wall blocks the way.", "terrain"); return; }
      target = idx(r, c);
      var t = S.terrain[target];
      if (t === "#") { reject("Solid rock — you cannot walk through walls.", "terrain"); return; }
      if (t === "~" && !isLow(S.turn + 1)) { reject("High tide! The ford is submerged — wait for the water to fall.", "high_tide"); return; }
    }
    S.player = target;
    S.turn++;
    if (S.terrain[S.player] === "s" && S.collected.indexOf(S.player) === -1) S.collected.push(S.player);
    computeVisibility();
    if (S.terrain[S.player] === "~" && !isLow(S.turn)) {
      S.status = "failed";
      setFeedback("The tide rose over the ford — you were swept away on turn " + S.turn + ". Press R to retry this sector.", "flooded");
    } else if (S.player === S.exit) {
      if (S.collected.length === S.markers.length) {
        S.status = stageIdx === STAGES.length - 1 ? "complete" : "cleared";
        if (S.status === "complete") setFeedback("All three sectors charted in " + S.turn + " turns here — the causeway is fully surveyed. Victory! Press Enter to play again.", null);
        else setFeedback("Sector cleared in " + S.turn + " turns with every marker surveyed. Press Enter for the next sector.", null);
      } else {
        var left = S.markers.length - S.collected.length;
        setFeedback("Exit denied — " + left + " marker" + (left > 1 ? "s" : "") + " still unsurveyed. Keep exploring.", "exit_denied");
      }
    } else {
      var msg = dir === "wait" ? "You hold position." : "You step onward.";
      if (S.terrain[S.player] === "s" && S.collected[S.collected.length - 1] === S.player) msg = "Marker surveyed! " + S.collected.length + " of " + S.markers.length + " collected.";
      if (S.terrain[S.player] === "~") msg += " You stand on the ford — " + (isLow(S.turn) ? "leave before the tide turns." : "");
      else if (turnsToHigh(S.turn) === 1) msg += " The tide rises next turn.";
      setFeedback(msg, null);
    }
    render();
  }

  function advance() {
    if (S.status === "cleared") loadStage(stageIdx + 1);
    else if (S.status === "complete") loadStage(0);
  }

  function render() {
    app.setAttribute("data-sector", String(stageIdx + 1));
    app.setAttribute("data-status", S.status);
    app.setAttribute("data-turn", String(S.turn));
    $("sector-no").textContent = "Sector " + (stageIdx + 1) + " / " + STAGES.length;
    $("sector-name").textContent = STAGES[stageIdx].name;
    $("turn-val").textContent = String(S.turn);
    $("markers-val").textContent = S.collected.length + " / " + S.markers.length;
    var low = isLow(S.turn);
    var tideVal = $("tide-val");
    tideVal.textContent = low ? "LOW" : "HIGH";
    tideVal.className = low ? "low" : "high";
    $("tide-next").textContent = low ? ("floods in " + turnsToHigh(S.turn)) : ("falls in " + (((4 - S.turn % 4) % 4) || 4));
    var bars = $("tidebar").children;
    for (var b = 0; b < 4; b++) {
      bars[b].className = (b === S.turn % 4 ? "now " : "") + (b < 2 ? "lo" : "hi");
    }
    for (var k = 0; k < cells.length; k++) {
      var el = cells[k], t = S.terrain[k];
      var cls = "cell", glyph = "";
      if (!S.seen[k]) { cls += " fog"; }
      else {
        if (t === "#") cls += " wall";
        else if (t === "~") { cls += low ? " ford" : " ford flooded"; glyph = "≈"; }
        else if (t === "x") { cls += " exit"; glyph = "⌂"; }
        else if (t === "s") {
          if (S.collected.indexOf(k) !== -1) { cls += " floor done"; glyph = "◆"; }
          else { cls += " marker"; glyph = "◇"; }
        } else cls += " floor";
        if (!S.vis.has(k)) cls += " dim";
      }
      if (k === S.player) { cls += " player"; glyph = "☻"; }
      el.className = cls;
      el.textContent = glyph;
    }
    var showBanner = S.status !== "active";
    banner.hidden = !showBanner;
    banner.setAttribute("aria-hidden", String(!showBanner));
    banner.className = showBanner ? (S.status === "failed" ? "fail" : S.status === "complete" ? "win grand" : "win") : "off";
    if (S.status === "failed") {
      bannerTitle.textContent = "Swept away";
      bannerText.textContent = "The ford flooded beneath you on turn " + S.turn + ".";
      bannerHint.textContent = "Press R (or Retry) to attempt this sector again.";
    } else if (S.status === "cleared") {
      bannerTitle.textContent = "Sector cleared";
      bannerText.textContent = STAGES[stageIdx].name + " charted in " + S.turn + " turns.";
      bannerHint.textContent = "Press Enter for the next sector · R to replay this one.";
    } else if (S.status === "complete") {
      bannerTitle.textContent = "Causeway surveyed — victory!";
      bannerText.textContent = "All three sectors charted. The tide charts are complete.";
      bannerHint.textContent = "Press Enter to rematch from sector 1.";
    } else {
      bannerTitle.textContent = "";
      bannerText.textContent = "";
      bannerHint.textContent = "";
    }
    btnAdvance.disabled = !(S.status === "cleared" || S.status === "complete");
    btnAdvance.textContent = S.status === "complete" ? "Rematch (Enter)" : "Next (Enter)";
    var snap = { at: S.player, crates: [], markers: S.collected.slice(), spent: [], collapsed: [],
                 enemy: -1, escort: -1, recruited: false, charge: null, pulses: 0, stun: 0 };
    obsEl.textContent = JSON.stringify(snap);
  }

  var KEYS = { ArrowUp: "up", ArrowRight: "right", ArrowDown: "down", ArrowLeft: "left",
               w: "up", d: "right", s: "down", a: "left", W: "up", D: "right", S: "down", A: "left" };
  document.addEventListener("keydown", function (e) {
    if (e.repeat) { if (KEYS[e.key] || e.key === " " || e.key === "Enter" || e.key === "r" || e.key === "R") e.preventDefault(); return; }
    var dir = KEYS[e.key];
    if (dir) { e.preventDefault(); act(dir); return; }
    if (e.key === " ") { e.preventDefault(); act("wait"); return; }
    if (e.key === "r" || e.key === "R") { e.preventDefault(); loadStage(stageIdx); return; }
    if (e.key === "Enter") { e.preventDefault(); advance(); return; }
    if (e.key === "Backspace") e.preventDefault();
  });
  document.querySelectorAll(".pad button").forEach(function (b) {
    b.addEventListener("click", function () { act(b.getAttribute("data-act")); });
  });
  btnRetry.addEventListener("click", function () { loadStage(stageIdx); });
  btnAdvance.addEventListener("click", advance);

  loadStage(0);
})();
