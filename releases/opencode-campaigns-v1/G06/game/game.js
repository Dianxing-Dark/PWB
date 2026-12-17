"use strict";
(function () {
  const STAGES = [
    { name: "Borrowed light", charge: 10, map: [
      "###########",
      "#@..+#...x#",
      "#.##...#..#",
      "#....#.+..#",
      "#..#.#...s#",
      "###########" ] },
    { name: "Cold gallery", charge: 14, map: [
      "###########",
      "#@....#..x#",
      "#.#.#...#.#",
      "#s..+.#.+.#",
      "#.#.#...#.#",
      "#....#s...#",
      "###########" ] },
    { name: "Ember vault", charge: 13, map: [
      "#############",
      "#@#..s#....x#",
      "#.#.#.#.##..#",
      "#...+...+...#",
      "#.###.#...#.#",
      "#....s..#...#",
      "#############" ] }
  ];
  const DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
  const app = document.getElementById("app");
  const boardEl = document.getElementById("board");
  const feedbackEl = document.getElementById("feedback");
  const obsEl = document.getElementById("pwb-observation");
  const overlayEl = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayText = document.getElementById("overlay-text");
  const overlayBtn = document.getElementById("overlay-btn");
  const btnAdvance = document.getElementById("btn-advance");
  const btnRetry = document.getElementById("btn-retry");
  let S = null;
  let cells = [];

  function loadStage(i) {
    const st = STAGES[i];
    const rows = st.map.length, cols = st.map[0].length;
    const grid = st.map.map(r => r.split(""));
    let player = -1; const markers = []; const refills = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const ch = grid[r][c], idx = r * cols + c;
      if (ch === "@") { player = idx; grid[r][c] = "."; }
      else if (ch === "s") markers.push(idx);
      else if (ch === "+") refills.push(idx);
    }
    S = { sector: i, rows, cols, grid, player, markers, refills,
      collected: [], spent: [], seen: new Set(), visible: new Set(),
      charge: st.charge, capacity: st.charge, turn: 0, status: "active" };
    computeVisibility();
    buildBoard();
    setFeedback("Sector " + (i + 1) + " · " + st.name + ". Lamp at full charge (" + st.charge + "). Survey every ◇ then reach the exit.", null);
    render();
  }

  function buildBoard() {
    boardEl.innerHTML = "";
    boardEl.style.setProperty("--cols", S.cols);
    cells = [];
    for (let idx = 0; idx < S.rows * S.cols; idx++) {
      const d = document.createElement("div");
      d.className = "cell";
      boardEl.appendChild(d);
      cells.push(d);
    }
  }

  function computeVisibility() {
    const vis = new Set([S.player]);
    S.seen.add(S.player);
    const queue = [[S.player, 0]];
    while (queue.length) {
      const [idx, dist] = queue.shift();
      if (dist >= 2) continue;
      const r = Math.floor(idx / S.cols), c = idx % S.cols;
      for (const k in DIRS) {
        const nr = r + DIRS[k][0], nc = c + DIRS[k][1];
        if (nr < 0 || nc < 0 || nr >= S.rows || nc >= S.cols) continue;
        const nidx = nr * S.cols + nc;
        if (vis.has(nidx)) continue;
        vis.add(nidx);
        S.seen.add(nidx);
        if (S.grid[nr][nc] !== "#") queue.push([nidx, dist + 1]);
      }
    }
    S.visible = vis;
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) feedbackEl.setAttribute("data-code", code);
    else feedbackEl.removeAttribute("data-code");
    feedbackEl.classList.toggle("bad", !!code);
  }

  function reject(text, code) { setFeedback(text, code); }

  function tryMove(dir) {
    if (S.status !== "active") return;
    const d = DIRS[dir];
    const r = Math.floor(S.player / S.cols) + d[0];
    const c = (S.player % S.cols) + d[1];
    if (r < 0 || c < 0 || r >= S.rows || c >= S.cols || S.grid[r][c] === "#") {
      reject("A wall blocks that way. No charge spent.", "terrain");
      return;
    }
    acceptTurn(r * S.cols + c);
  }

  function waitTurn() {
    if (S.status !== "active") return;
    acceptTurn(S.player, true);
  }

  function acceptTurn(dest, waited) {
    S.turn += 1;
    S.charge -= 1;
    S.player = dest;
    let msg = waited
      ? "You wait in place; the lamp burns on. Charge " + S.charge + "/" + S.capacity + "."
      : "You advance through the dark. Charge " + S.charge + "/" + S.capacity + ".";
    if (S.refills.includes(dest)) {
      if (!S.spent.includes(dest)) {
        S.spent.push(dest);
        S.charge = S.capacity;
        msg = "Fresh charging station! Lamp refilled to full " + S.capacity + "/" + S.capacity + ". The station is now used up.";
      } else {
        msg = "This charging station has already been used — no refill. Charge " + S.charge + "/" + S.capacity + ".";
      }
    }
    if (S.markers.includes(dest) && !S.collected.includes(dest)) {
      S.collected.push(dest);
      msg += " Marker surveyed (" + S.collected.length + "/" + S.markers.length + ").";
    }
    computeVisibility();
    if (S.charge <= 0) {
      S.status = "failed";
      const onExit = S.grid[Math.floor(dest / S.cols)][dest % S.cols] === "x";
      setFeedback((onExit
        ? "You reach the exit as the last ember dies — too dark to open it. "
        : "The lamp gutters out at 0 charge. Darkness takes the gallery. ") +
        "Press R to retry this sector.", "light_depleted");
    } else if (S.grid[Math.floor(dest / S.cols)][dest % S.cols] === "x") {
      if (S.collected.length === S.markers.length) {
        S.status = S.sector === STAGES.length - 1 ? "complete" : "cleared";
        setFeedback(S.status === "complete"
          ? "Every marker charted and the vault mapped. The Ember Survey is complete!"
          : "Sector cleared with " + S.charge + " charge to spare. Press Enter to descend.", null);
      } else {
        setFeedback("Exit sealed: " + (S.markers.length - S.collected.length) + " marker(s) still unsurveyed. Keep exploring.", "exit_denied");
      }
    } else {
      setFeedback(msg, null);
    }
    render();
  }

  function retry() { loadStage(S.sector); }

  function advance() {
    if (S.status === "cleared") loadStage(S.sector + 1);
    else if (S.status === "complete") loadStage(0);
  }

  function snapshot() {
    return { at: S.player, crates: [], markers: S.collected.slice(),
      spent: S.spent.slice(), collapsed: [], enemy: -1, escort: -1,
      recruited: false, charge: S.charge, pulses: 0, stun: 0 };
  }

  function render() {
    app.setAttribute("data-sector", String(S.sector + 1));
    app.setAttribute("data-status", S.status);
    app.setAttribute("data-turn", String(S.turn));
    document.getElementById("sector-label").textContent =
      "Sector " + (S.sector + 1) + " / " + STAGES.length + " · " + STAGES[S.sector].name;
    document.getElementById("charge-num").textContent = S.charge + " / " + S.capacity;
    document.getElementById("turn-num").textContent = String(S.turn);
    document.getElementById("marker-num").textContent = S.collected.length + " / " + S.markers.length;
    const fill = document.getElementById("charge-fill");
    fill.style.width = Math.max(0, (S.charge / S.capacity) * 100) + "%";
    const low = S.charge > 0 && S.charge <= Math.ceil(S.capacity * 0.3);
    fill.classList.toggle("low", low);
    const stateEl = document.getElementById("charge-state");
    stateEl.textContent = S.charge <= 0 ? "DARK — lamp empty (0 charge)"
      : low ? "LOW LIGHT — only " + S.charge + " charge left"
      : "Lamp steady — " + S.charge + " of " + S.capacity + " charge";
    stateEl.className = S.charge <= 0 ? "dark" : low ? "low" : "ok";
    for (let idx = 0; idx < cells.length; idx++) {
      const el = cells[idx];
      const r = Math.floor(idx / S.cols), c = idx % S.cols;
      const ch = S.grid[r][c];
      const vis = S.visible.has(idx), seen = S.seen.has(idx);
      let cls = "cell", glyph = "";
      if (!seen) { cls += " unknown"; }
      else {
        if (ch === "#") cls += " wall";
        else {
          cls += " floor";
          if (ch === "x") { cls += " exit"; glyph = "⌂"; }
          else if (ch === "s") {
            if (S.collected.includes(idx)) { cls += " done"; glyph = "◆"; }
            else { cls += " marker"; glyph = "◇"; }
          } else if (ch === "+") {
            if (S.spent.includes(idx)) { cls += " spent"; glyph = "×"; }
            else { cls += " refill"; glyph = "+"; }
          }
        }
        cls += vis ? " lit" : " dim";
        if (idx === S.player) { cls += " player"; glyph = "@"; }
      }
      el.className = cls;
      el.textContent = glyph;
    }
    const showOverlay = S.status !== "active";
    overlayEl.hidden = !showOverlay;
    btnAdvance.disabled = !(S.status === "cleared" || S.status === "complete");
    if (showOverlay) {
      if (S.status === "failed") {
        overlayTitle.textContent = "Gone dark";
        overlayText.textContent = "Light depleted: the lamp hit 0 charge in " + STAGES[S.sector].name +
          " after " + S.turn + " turns (" + S.collected.length + "/" + S.markers.length + " markers surveyed).";
        overlayBtn.textContent = "Retry sector (R)";
      } else if (S.status === "cleared") {
        overlayTitle.textContent = "Sector cleared";
        overlayText.textContent = STAGES[S.sector].name + " mapped with " + S.charge + " charge left.";
        overlayBtn.textContent = "Next sector (Enter)";
      } else {
        overlayTitle.textContent = "✦ Survey complete ✦";
        overlayText.textContent = "All three sectors charted by ember-light. Victory!";
        overlayBtn.textContent = "Play again (Enter)";
      }
    }
    obsEl.textContent = JSON.stringify(snapshot());
  }

  const KEYMAP = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    w: "up", s: "down", a: "left", d: "right", W: "up", S: "down", A: "left", D: "right" };
  document.addEventListener("keydown", function (e) {
    if (e.repeat) { e.preventDefault(); return; }
    const k = e.key;
    if (KEYMAP[k]) { e.preventDefault(); tryMove(KEYMAP[k]); return; }
    if (k === " ") { e.preventDefault(); waitTurn(); return; }
    if (k === "r" || k === "R") { e.preventDefault(); retry(); return; }
    if (k === "Enter") { e.preventDefault(); advance(); return; }
    if (k === "Backspace") { e.preventDefault(); return; }
  });
  boardEl.parentElement.querySelectorAll("[data-dir]").forEach(b =>
    b.addEventListener("click", () => tryMove(b.getAttribute("data-dir"))));
  document.querySelector("[data-act=wait]").addEventListener("click", waitTurn);
  btnRetry.addEventListener("click", retry);
  btnAdvance.addEventListener("click", advance);
  overlayBtn.addEventListener("click", () => { if (S.status === "failed") retry(); else advance(); });

  loadStage(0);
})();
