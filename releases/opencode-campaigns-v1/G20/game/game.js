(function () {
  "use strict";

  var STAGES = [
    { name: "Quiet greenhouse", map: [
      "###########",
      "#@...#...x#",
      "#....#....#",
      "#...123...#",
      "#.v..#4...#",
      "#....#5...#",
      "###########"
    ] },
    { name: "Iris walkway", map: [
      "###########",
      "#@..v#...x#",
      "#.##.#....#",
      "#...123...#",
      "#....#4...#",
      "#....#56..#",
      "###########"
    ] },
    { name: "Glass canopy", map: [
      "#############",
      "#@...#..#..x#",
      "#..1234.#...#",
      "#v...#5678..#",
      "#....#......#",
      "#############"
    ] }
  ];

  var DIRS = Object.assign(Object.create(null), { up: [-1, 0], right: [0, 1], down: [1, 0], left: [0, -1] });

  var app = document.getElementById("app");
  var boardEl = document.getElementById("board");
  var feedbackEl = document.getElementById("feedback");
  var obsEl = document.getElementById("pwb-observation");
  var bannerEl = document.getElementById("banner");
  var sectorLabel = document.getElementById("sector-label");
  var statusLabel = document.getElementById("status-label");
  var turnLabel = document.getElementById("turn-label");
  var goalRecruit = document.getElementById("goal-recruit");
  var goalExit = document.getElementById("goal-exit");
  var btnRetry = document.getElementById("btn-retry");
  var btnNext = document.getElementById("btn-next");

  var S = null;
  var cells = [];

  function parseStage(stage) {
    var rows = stage.map.length;
    var cols = stage.map[0].length;
    var walls = new Array(rows * cols).fill(false);
    var trackDigits = Object.create(null);
    var start = -1, exit = -1, gardener = -1;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var ch = stage.map[r][c];
        var i = r * cols + c;
        if (ch === "#") walls[i] = true;
        else if (ch === "@") start = i;
        else if (ch === "x") exit = i;
        else if (ch === "v") gardener = i;
        else if (ch >= "0" && ch <= "9") trackDigits[ch] = i;
      }
    }
    var digits = Object.keys(trackDigits).sort();
    var track = digits.map(function (d) { return trackDigits[d]; });
    return {
      name: stage.name, rows: rows, cols: cols, walls: walls,
      track: track, trackSet: new Set(track), digitOf: trackDigits,
      start: start, exit: exit, gardenerHome: gardener
    };
  }

  var PARSED = STAGES.map(parseStage);

  function reset(sectorIdx) {
    var p = PARSED[sectorIdx];
    S = {
      sector: sectorIdx, p: p,
      player: p.start, escort: p.gardenerHome, recruited: false,
      patrolPos: 0, patrolDir: 1, enemy: p.track[0],
      turn: 0, status: "active"
    };
    buildBoard();
    setFeedback(p.name + ": recruit the gardener (\u2740), then reach the exit together. The sentinel patrols the numbered path.", null);
    render();
  }

  function buildBoard() {
    boardEl.innerHTML = "";
    boardEl.style.setProperty("--cols", S.p.cols);
    boardEl.style.setProperty("--rows", S.p.rows);
    cells = [];
    for (var i = 0; i < S.p.rows * S.p.cols; i++) {
      var d = document.createElement("div");
      d.className = "cell";
      boardEl.appendChild(d);
      cells.push(d);
    }
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute("data-code", code);
    else feedbackEl.removeAttribute("data-code");
    feedbackEl.classList.toggle("bad", !!code);
    if (!code) feedbackEl.classList.remove("recruit");
  }

  function stepEnemy() {
    var t = S.p.track;
    if (t.length < 2) return;
    var next = S.patrolPos + S.patrolDir;
    if (next < 0 || next >= t.length) {
      S.patrolDir = -S.patrolDir;
      next = S.patrolPos + S.patrolDir;
    }
    S.patrolPos = next;
    S.enemy = t[next];
  }

  function fail(code, msg) {
    S.status = "failed";
    setFeedback(msg + " Press R to retry this sector.", code);
    render();
  }

  function clearSector() {
    S.escort = S.p.exit;
    if (S.sector === STAGES.length - 1) {
      S.status = "complete";
      setFeedback("Victory! All three glass gardens are safe \u2014 you and the gardener escaped every patrol. Press Enter to play again from Sector 1.", null);
    } else {
      S.status = "cleared";
      setFeedback(S.p.name + " cleared! You and the gardener reached the exit together. Press Enter for the next sector, or R to replay this one.", null);
    }
    render();
  }

  function act(kind) {
    if (!S || S.status !== "active") return;
    var p = S.p;
    var oldPlayer = S.player;
    var target = oldPlayer;
    if (kind !== "wait") {
      var d = DIRS[kind];
      var r = Math.floor(oldPlayer / p.cols) + d[0];
      var c = (oldPlayer % p.cols) + d[1];
      if (r < 0 || r >= p.rows || c < 0 || c >= p.cols || p.walls[r * p.cols + c]) {
        setFeedback("A glass wall blocks that way \u2014 no turn spent.", "terrain");
        render();
        return;
      }
      target = r * p.cols + c;
    }
    var oldEnemy = S.enemy;
    S.player = target;
    S.turn++;
    if (S.player === oldEnemy) {
      fail("enemy_contact", "You walked straight into the sentinel on its square and were caught!");
      return;
    }
    var justRecruited = false;
    if (!S.recruited && target === S.escort) {
      S.recruited = true;
      justRecruited = true;
    } else if (S.recruited && kind !== "wait") {
      S.escort = oldPlayer;
    }
    if (S.recruited && S.escort === oldEnemy) {
      fail("escort_contact", "The gardener stepped onto the sentinel\u2019s square and was caught!");
      return;
    }
    stepEnemy();
    if (S.player === S.enemy) {
      fail("enemy_contact", "The sentinel advanced onto your square and caught you!");
      return;
    }
    if (S.recruited && S.escort === S.enemy) {
      fail("escort_contact", "The sentinel advanced onto the gardener\u2019s square and caught them!");
      return;
    }
    if (S.player === p.exit) {
      if (S.recruited && (S.escort === p.exit || Math.abs(Math.floor(S.escort / p.cols) - Math.floor(p.exit / p.cols)) + Math.abs((S.escort % p.cols) - (p.exit % p.cols)) === 1)) {
        clearSector();
        return;
      }
      setFeedback(S.recruited ? "The exit needs the gardener beside you \u2014 bring them adjacent, then step onto the gate." : "Exit denied: the gardener must come with you. Recruit them first (\u2740).", "exit_denied");
      render();
      return;
    }
    if (justRecruited) {
      setFeedback("\u2740 Gardener recruited! They stand with you on this shared square now. Your next move leaves them on the square you just left; waiting keeps them still. Lead them to the exit together.", null);
      feedbackEl.classList.add("recruit");
    } else if (kind === "wait") {
      setFeedback(S.recruited ? "You wait; the gardener holds their square while the sentinel advances. Turn " + S.turn + "." : "You wait; the sentinel advances along its patrol. Turn " + S.turn + ".", null);
    } else {
      setFeedback(S.recruited ? "Moved. The gardener follows one step behind. Turn " + S.turn + "." : "Moved. Find the gardener (\u2740) before heading to the exit. Turn " + S.turn + ".", null);
    }
    render();
  }

  function advance() {
    if (!S) return;
    if (S.status === "cleared") reset(S.sector + 1);
    else if (S.status === "complete") reset(0);
  }

  function retry() {
    if (S) reset(S.sector);
  }

  function render() {
    var p = S.p;
    for (var i = 0; i < cells.length; i++) {
      var el = cells[i];
      var cls = "cell";
      var txt = "";
      if (p.walls[i]) cls += " wall";
      else {
        cls += " floor";
        if (p.trackSet.has(i)) {
          cls += " track";
          for (var d in p.digitOf) if (p.digitOf[d] === i) txt = d;
        }
        if (i === p.exit) { cls += " exit"; txt = "\u279c"; }
        if (i === S.escort && S.status !== "cleared" && S.status !== "complete") { cls += S.recruited ? " escort" : " gardener"; txt = "\u2740"; }
        if (i === S.enemy && S.status !== "cleared" && S.status !== "complete") { cls += " sentinel"; txt = "\u25c6"; }
        if (i === S.player) { cls += " player"; txt = "@"; }
        if ((S.status === "cleared" || S.status === "complete") && i === p.exit) { cls += " together"; txt = "@\u2740"; }
      }
      el.className = cls;
      el.textContent = txt;
    }
    app.setAttribute("data-sector", String(S.sector + 1));
    app.setAttribute("data-status", S.status);
    app.setAttribute("data-turn", String(S.turn));
    sectorLabel.textContent = "Sector " + (S.sector + 1) + " / " + STAGES.length + " \u2014 " + p.name;
    statusLabel.textContent = { active: "Active", failed: "Failed", cleared: "Cleared", complete: "Victory" }[S.status];
    statusLabel.className = "st-" + S.status;
    turnLabel.textContent = "Turn " + S.turn;
    goalRecruit.classList.toggle("done", S.recruited);
    goalExit.classList.toggle("done", S.status === "cleared" || S.status === "complete");
    btnNext.disabled = !(S.status === "cleared" || S.status === "complete");
    btnNext.textContent = S.status === "complete" ? "Play again (Enter)" : "Next (Enter)";
    if (S.status === "failed") {
      bannerEl.hidden = false;
      bannerEl.className = "fail";
      var caughtWho = feedbackEl.getAttribute("data-code") === "escort_contact" ? "The gardener was caught!" : "You were caught!";
      bannerEl.innerHTML = "<strong>" + caughtWho + "</strong><span>Press R to retry this sector.</span>";
    } else if (S.status === "cleared") {
      bannerEl.hidden = false;
      bannerEl.className = "win";
      bannerEl.innerHTML = "<strong>Sector cleared!</strong><span>Enter: next sector &middot; R: replay</span>";
    } else if (S.status === "complete") {
      bannerEl.hidden = false;
      bannerEl.className = "win grand";
      bannerEl.innerHTML = "<strong>\u2740 Victory \u2014 every garden escorted safely! \u2740</strong><span>Press Enter to play again from Sector 1.</span>";
    } else {
      bannerEl.hidden = true;
    }
    obsEl.textContent = JSON.stringify({
      at: S.player,
      crates: [],
      markers: [],
      spent: [],
      collapsed: [],
      enemy: S.enemy,
      escort: S.escort,
      recruited: S.recruited,
      charge: null,
      pulses: 0,
      stun: 0
    });
  }

  var KEYMAP = Object.assign(Object.create(null), {
    ArrowUp: "up", ArrowRight: "right", ArrowDown: "down", ArrowLeft: "left",
    w: "up", d: "right", s: "down", a: "left",
    W: "up", D: "right", S: "down", A: "left",
    " ": "wait"
  });

  document.addEventListener("keydown", function (ev) {
    if (ev.repeat) { ev.preventDefault(); return; }
    var k = ev.key;
    if (KEYMAP[k]) {
      ev.preventDefault();
      act(KEYMAP[k]);
    } else if (k === "r" || k === "R") {
      ev.preventDefault();
      retry();
    } else if (k === "Enter") {
      ev.preventDefault();
      advance();
    } else if (k === "Backspace") {
      ev.preventDefault();
    }
  });

  Array.prototype.forEach.call(document.querySelectorAll(".pad button"), function (b) {
    b.addEventListener("click", function () { act(b.getAttribute("data-act")); });
  });
  btnRetry.addEventListener("click", retry);
  btnNext.addEventListener("click", advance);

  reset(0);
})();
