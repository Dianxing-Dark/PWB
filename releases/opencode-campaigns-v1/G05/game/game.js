(function () {
  "use strict";

  var FALLBACK_STAGES = [
    { name: "Lower ridge", map: ["###########", "#@..#....x#", "#.#...#...#", "#.#.#.#s..#", "#s..#.....#", "###########"] },
    { name: "Twin hollows", map: ["###########", "#@#s..#..x#", "#.#.#.#.#.#", "#.....s...#", "#.###.#.#.#", "#..s..#...#", "###########"] },
    { name: "Last contour", map: ["#############", "#@...#...#..#", "#.##.#s#...x#", "#..#...#.##.#", "#s...#...#s.#", "#.##...#....#", "#############"] }
  ];
  var STAGES = FALLBACK_STAGES;
  try {
    var cfg = JSON.parse(document.getElementById("pwb-stages").textContent);
    if (cfg && Array.isArray(cfg.stages) && cfg.stages.length === 3) STAGES = cfg.stages;
  } catch (err) {}

  var app = document.getElementById("app");
  var canvas = document.getElementById("board");
  var ctx = canvas.getContext("2d");
  var feedbackEl = document.getElementById("feedback");
  var obsEl = document.getElementById("pwb-observation");
  var banner = document.getElementById("banner");
  var bannerTitle = document.getElementById("banner-title");
  var bannerText = document.getElementById("banner-text");
  var btnRetry = document.getElementById("btn-retry");
  var btnNext = document.getElementById("btn-next");
  var sectorLabel = document.getElementById("sector-label");
  var sectorName = document.getElementById("sector-name");
  var turnCount = document.getElementById("turn-count");
  var markerCount = document.getElementById("marker-count");

  var CELL = 52, PAD = 10;
  var DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  var C = {
    frame: "#070b12", fog: "#0c1220",
    litWall: "#46587a", litWallCap: "#5d739c",
    memWall: "#232e45", memWallCap: "#2c3a57",
    litPath: "#24344f", litEdge: "#33486c",
    memPath: "#131c2c", memEdge: "#1b2740",
    exitLit: "#7ee0a3", exitMem: "#3f6b52",
    cairnLit: "#ffd97a", cairnMem: "#8a713c",
    gotLit: "#e8b64c", gotMem: "#77602c", gotCore: "#3a2f12",
    player: "#5fd4ff", playerRing: "#d9f4ff", playerCore: "#0b2536"
  };

  var S = null;

  function loadSector(i) {
    var stage = STAGES[i];
    var rows = stage.map.length, cols = stage.map[0].length;
    var grid = [], markers = [], start = -1, exit = -1;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var ch = stage.map[r][c];
        var idx = r * cols + c;
        if (ch === "@") { start = idx; grid.push("."); }
        else if (ch === "s") { markers.push(idx); grid.push("."); }
        else if (ch === "x") { exit = idx; grid.push("x"); }
        else grid.push(ch);
      }
    }
    S = {
      sector: i, status: "active", turn: 0,
      rows: rows, cols: cols, grid: grid,
      player: start, exit: exit,
      markers: markers, collected: [], seen: new Array(rows * cols).fill(false),
      visible: new Set()
    };
    canvas.width = cols * CELL + PAD * 2;
    canvas.height = rows * CELL + PAD * 2;
    banner.hidden = true;
    computeVisibility();
    setFeedback("Sector " + (i + 1) + " — " + stage.name + ". Chart the dark ground, record every ◇ cairn (" + markers.length + "), then reach the exit ⊠.", null);
    render();
    window.scrollTo(0, 0);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  function computeVisibility() {
    var vis = new Set();
    var pr = Math.floor(S.player / S.cols), pc = S.player % S.cols;
    var queue = [[pr, pc, 0]];
    vis.add(S.player);
    while (queue.length) {
      var cur = queue.shift(), r = cur[0], c = cur[1], d = cur[2];
      if (d >= 2) continue;
      var steps = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      for (var k = 0; k < 4; k++) {
        var nr = r + steps[k][1], nc = c + steps[k][0];
        if (nr < 0 || nc < 0 || nr >= S.rows || nc >= S.cols) continue;
        var ni = nr * S.cols + nc;
        if (vis.has(ni)) continue;
        vis.add(ni);
        if (S.grid[ni] !== "#") queue.push([nr, nc, d + 1]);
      }
    }
    S.visible = vis;
    vis.forEach(function (idx) { S.seen[idx] = true; });
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute("data-code", code);
    else feedbackEl.removeAttribute("data-code");
  }

  function remainingCairns() { return S.markers.length - S.collected.length; }

  function cairnWord(n) { return n + " cairn" + (n === 1 ? "" : "s"); }

  function tryMove(dir) {
    if (S.status !== "active") return;
    var pr = Math.floor(S.player / S.cols), pc = S.player % S.cols;
    var nr = pr + dir[1], nc = pc + dir[0];
    if (nr < 0 || nc < 0 || nr >= S.rows || nc >= S.cols || S.grid[nr * S.cols + nc] === "#") {
      setFeedback("Solid rock blocks that way — no turn spent (still turn " + S.turn + "). " + cairnWord(remainingCairns()) + " still to record before the exit will open.", "terrain");
      render();
      return;
    }
    acceptTurn(nr * S.cols + nc, false);
  }

  function waitTurn() {
    if (S.status !== "active") return;
    acceptTurn(S.player, true);
  }

  function acceptTurn(dest, waited) {
    var prevSeen = S.seen.slice();
    S.turn += 1;
    S.player = dest;
    computeVisibility();
    var fresh = 0;
    for (var i = 0; i < S.seen.length; i++) if (S.seen[i] && !prevSeen[i]) fresh++;
    var mi = S.markers.indexOf(dest);
    var pickedUp = mi !== -1 && S.collected.indexOf(dest) === -1;
    if (pickedUp) S.collected.push(dest);
    if (dest === S.exit) {
      if (remainingCairns() === 0) { clearSector(); return; }
      setFeedback("Exit denied — " + cairnWord(remainingCairns()) + " not yet recorded on the atlas. The gate stays sealed; keep surveying (turn " + S.turn + ").", "exit_denied");
      render();
      return;
    }
    var msg;
    if (pickedUp) {
      msg = "Cairn recorded at turn " + S.turn + "! " + (remainingCairns() > 0
        ? cairnWord(remainingCairns()) + " left to chart, then head for the exit ⊠."
        : "Every cairn is on the atlas — return to the exit ⊠ to finish this sector.");
    } else if (waited) {
      msg = "You hold position; turn " + S.turn + " passes. " + (fresh > 0
        ? fresh + " new cell" + (fresh === 1 ? "" : "s") + " charted from here. "
        : "No new ground in sight — move to explore. ") + cairnWord(remainingCairns()) + " remain.";
    } else {
      msg = (fresh > 0
        ? fresh + " new cell" + (fresh === 1 ? "" : "s") + " added to your atlas"
        : "Moved over already-charted ground") + " (turn " + S.turn + "). " + cairnWord(remainingCairns()) + " remain.";
    }
    setFeedback(msg, null);
    render();
  }

  function clearSector() {
    if (S.sector === STAGES.length - 1) {
      S.status = "complete";
      setFeedback("Atlas complete! All three ridges surveyed — last contour cleared in " + S.turn + " turns. Press Enter to play again from sector 1.", null);
      showBanner("The Atlas Is Complete", "Every cairn on all three ridges is charted and the mist lifts. Enter rematches from sector 1; R re-surveys this ridge.");
    } else {
      S.status = "cleared";
      setFeedback("Sector cleared in " + S.turn + " turns! Press Enter for the next ridge, or R to re-survey this one.", null);
      showBanner("Sector Cleared", STAGES[S.sector].name + " fully charted in " + S.turn + " turns. Your atlas below stays readable.");
    }
    render();
  }

  function showBanner(title, text) {
    bannerTitle.textContent = title;
    bannerText.textContent = text;
    btnNext.textContent = S.status === "complete" ? "Rematch (Enter)" : "Next sector (Enter)";
    banner.hidden = false;
  }

  function advance() {
    if (S.status === "cleared") loadSector(S.sector + 1);
    else if (S.status === "complete") loadSector(0);
  }

  function retry() { loadSector(S.sector); }

  function snapshot() {
    return {
      at: S.player, crates: [], markers: S.collected.slice(), spent: [], collapsed: [],
      enemy: -1, escort: -1, recruited: false, charge: null, pulses: 0, stun: 0
    };
  }

  function render() {
    app.setAttribute("data-sector", String(S.sector + 1));
    app.setAttribute("data-status", S.status);
    app.setAttribute("data-turn", String(S.turn));
    sectorLabel.textContent = "Sector " + (S.sector + 1) + " / " + STAGES.length;
    sectorName.textContent = STAGES[S.sector].name;
    turnCount.textContent = String(S.turn);
    markerCount.textContent = S.collected.length + " / " + S.markers.length;
    obsEl.textContent = JSON.stringify(snapshot());
    draw();
  }

  function draw() {
    ctx.fillStyle = C.frame;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (var r = 0; r < S.rows; r++) {
      for (var c = 0; c < S.cols; c++) {
        var idx = r * S.cols + c;
        var x = PAD + c * CELL, y = PAD + r * CELL;
        if (!S.seen[idx]) {
          ctx.fillStyle = C.fog;
          ctx.fillRect(x, y, CELL - 2, CELL - 2);
          continue;
        }
        var lit = S.visible.has(idx);
        var wall = S.grid[idx] === "#";
        if (wall) {
          ctx.fillStyle = lit ? C.litWall : C.memWall;
          ctx.fillRect(x, y, CELL - 2, CELL - 2);
          ctx.fillStyle = lit ? C.litWallCap : C.memWallCap;
          ctx.fillRect(x + 4, y + 4, CELL - 10, 8);
        } else {
          ctx.fillStyle = lit ? C.litPath : C.memPath;
          ctx.fillRect(x, y, CELL - 2, CELL - 2);
          ctx.strokeStyle = lit ? C.litEdge : C.memEdge;
          ctx.strokeRect(x + 0.5, y + 0.5, CELL - 3, CELL - 3);
        }
        var cx = x + (CELL - 2) / 2, cy = y + (CELL - 2) / 2;
        if (idx === S.exit) {
          ctx.strokeStyle = lit ? C.exitLit : C.exitMem;
          ctx.lineWidth = 3;
          ctx.strokeRect(cx - 12, cy - 12, 24, 24);
          ctx.beginPath();
          ctx.moveTo(cx - 12, cy - 12); ctx.lineTo(cx + 12, cy + 12);
          ctx.moveTo(cx + 12, cy - 12); ctx.lineTo(cx - 12, cy + 12);
          ctx.stroke();
          ctx.lineWidth = 1;
        }
        if (S.markers.indexOf(idx) !== -1) {
          var got = S.collected.indexOf(idx) !== -1;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(Math.PI / 4);
          if (got) {
            ctx.fillStyle = lit ? C.gotLit : C.gotMem;
            ctx.fillRect(-9, -9, 18, 18);
            ctx.fillStyle = C.gotCore;
            ctx.fillRect(-3, -3, 6, 6);
          } else {
            ctx.strokeStyle = lit ? C.cairnLit : C.cairnMem;
            ctx.lineWidth = 3;
            ctx.strokeRect(-9, -9, 18, 18);
            ctx.lineWidth = 1;
          }
          ctx.restore();
        }
      }
    }
    var pr = Math.floor(S.player / S.cols), pc = S.player % S.cols;
    var px = PAD + pc * CELL + (CELL - 2) / 2, py = PAD + pr * CELL + (CELL - 2) / 2;
    ctx.beginPath();
    ctx.arc(px, py, 15, 0, Math.PI * 2);
    ctx.fillStyle = C.player;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px, py, 15, 0, Math.PI * 2);
    ctx.strokeStyle = C.playerRing;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fillStyle = C.playerCore;
    ctx.fill();
  }

  var KEY_DIRS = {
    ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    w: "up", s: "down", a: "left", d: "right",
    W: "up", S: "down", A: "left", D: "right"
  };

  document.addEventListener("keydown", function (e) {
    if (e.repeat) { e.preventDefault(); return; }
    var key = e.key;
    if (KEY_DIRS[key]) {
      e.preventDefault();
      tryMove(DIRS[KEY_DIRS[key]]);
      return;
    }
    if (key === " " || key === "Spacebar") { e.preventDefault(); waitTurn(); return; }
    if (key === "r" || key === "R") { e.preventDefault(); retry(); return; }
    if (key === "Enter") { e.preventDefault(); advance(); return; }
    if (key === "Backspace") { e.preventDefault(); return; }
  });

  Array.prototype.forEach.call(document.querySelectorAll(".pad button"), function (btn) {
    btn.addEventListener("click", function () {
      var d = btn.getAttribute("data-dir");
      if (d === "wait") waitTurn();
      else tryMove(DIRS[d]);
      btn.blur();
    });
  });
  btnRetry.addEventListener("click", function () { retry(); btnRetry.blur(); });
  btnNext.addEventListener("click", function () { advance(); btnNext.blur(); });

  loadSector(0);
})();
