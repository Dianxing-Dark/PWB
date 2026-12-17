"use strict";
(function () {
  var app = document.getElementById("app");
  var board = document.getElementById("board");
  var feedbackEl = document.getElementById("feedback");
  var obsEl = document.getElementById("pwb-observation");
  var sectorBadge = document.getElementById("sector-badge");
  var turnBadge = document.getElementById("turn-badge");
  var loadList = document.getElementById("load-list");
  var nodeButtons = document.getElementById("node-buttons");
  var btnUndo = document.getElementById("btn-undo");
  var btnDispatch = document.getElementById("btn-dispatch");
  var btnRetry = document.getElementById("btn-retry");
  var btnNext = document.getElementById("btn-next");
  var SVGNS = "http://www.w3.org/2000/svg";

  var STAGES = [
    { name: "Old district", heavy: ["CD"], edges: [["A","C"],["B","C"],["C","D"],["D","G"],["D","H"],["C","E"],["E","F"],["C","F"],["F","G"],["F","H"]] },
    { name: "Parallel feeders", heavy: [], edges: [["A","C"],["B","D"],["C","E"],["D","E"],["C","F"],["E","F"],["F","G"],["E","H"]] },
    { name: "Substation bypass", heavy: ["CD"], edges: [["A","C"],["B","C"],["C","D"],["D","G"],["D","H"],["D","E"],["E","G"],["F","H"],["C","F"]] }
  ];
  var POS = { A:[80,140], B:[80,390], C:[250,265], D:[430,130], E:[430,400], F:[560,265], G:[690,140], H:[690,390] };
  var LETTERS = ["A","B","C","D","E","F","G","H"];
  var ENDPOINT = ["G","H"];
  var START = ["A","B"];

  var state = null;

  function edgeId(a, b) { return a < b ? a + b : b + a; }

  function freshSector(idx) {
    var stage = STAGES[idx];
    var adj = {};
    var heavySet = {};
    stage.heavy.forEach(function (id) { heavySet[id] = true; });
    LETTERS.forEach(function (n) { adj[n] = []; });
    stage.edges.forEach(function (e) {
      adj[e[0]].push(e[1]);
      adj[e[1]].push(e[0]);
    });
    state = {
      idx: idx,
      stage: stage,
      adj: adj,
      heavySet: heavySet,
      routes: [[START[0]], [START[1]]],
      selected: 0,
      turn: 0,
      status: "active"
    };
  }

  function routeComplete(line) {
    var r = state.routes[line];
    return r[r.length - 1] === ENDPOINT[line];
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) { feedbackEl.setAttribute("data-code", code); }
    else { feedbackEl.removeAttribute("data-code"); }
    feedbackEl.classList.toggle("bad", !!code && state.status === "active");
    feedbackEl.classList.toggle("fail", state.status === "failed");
    feedbackEl.classList.toggle("win", state.status === "cleared" || state.status === "complete");
  }

  function reject(text, code) { setFeedback(text, code); render(); }

  function addNode(letter) {
    if (state.status !== "active") { return; }
    var line = state.selected;
    var r = state.routes[line];
    if (routeComplete(line)) {
      reject("Line " + (line + 1) + " already reaches " + ENDPOINT[line] + ". Undo to rewire it.", "route_terminal");
      return;
    }
    if ("ABGH".indexOf(letter) !== -1 && letter !== ENDPOINT[line]) {
      reject(letter + " cannot be appended to line " + (line + 1) + "; only C\u2013F or its endpoint " + ENDPOINT[line] + " may extend the route.", "route_terminal");
      return;
    }
    var last = r[r.length - 1];
    if (r.indexOf(letter) !== -1) {
      reject(letter + " is already on line " + (line + 1) + "; routes cannot revisit nodes.", "route_edge");
      return;
    }
    if (state.adj[last].indexOf(letter) === -1) {
      reject("No cable between " + last + " and " + letter + ".", "route_edge");
      return;
    }
    if ((letter === "A" || letter === "B") && letter !== START[line]) {
      reject(letter + " is the other line\u2019s source terminal.", "route_terminal");
      return;
    }
    if ((letter === "G" || letter === "H") && letter !== ENDPOINT[line]) {
      reject("Line " + (line + 1) + " must terminate at " + ENDPOINT[line] + ", not " + letter + ".", "route_terminal");
      return;
    }
    r.push(letter);
    state.turn += 1;
    if (routeComplete(line)) {
      setFeedback("Line " + (line + 1) + " wired: " + r.join(" \u2192 ") + ". " + (routeComplete(1 - line) ? "Both lines ready \u2014 press Enter to dispatch." : "Now finish line " + (2 - line) + "."));
    } else {
      setFeedback("Line " + (line + 1) + ": " + r.join(" \u2192 ") + ". Extend from " + letter + ".");
    }
    render();
  }

  function undo() {
    if (state.status !== "active") { return; }
    var r = state.routes[state.selected];
    if (r.length <= 1) {
      setFeedback("Nothing to undo on line " + (state.selected + 1) + ".");
      render();
      return;
    }
    r.pop();
    setFeedback("Removed last node. Line " + (state.selected + 1) + ": " + r.join(" \u2192 ") + ".");
    render();
  }

  function selectLine(line) {
    if (state.status !== "active") { return; }
    state.selected = line;
    setFeedback("Editing line " + (line + 1) + " (" + START[line] + "\u2192" + ENDPOINT[line] + ").");
    render();
  }

  function edgeLoads() {
    var loads = {};
    state.routes.forEach(function (r) {
      for (var i = 0; i + 1 < r.length; i++) {
        var id = edgeId(r[i], r[i + 1]);
        loads[id] = (loads[id] || 0) + 2;
      }
    });
    return loads;
  }

  function dispatch() {
    if (state.status !== "active") { return; }
    if (!routeComplete(0) || !routeComplete(1)) {
      reject("Both lines must reach their districts before dispatch (A\u2192G and B\u2192H).", "incomplete_routes");
      return;
    }
    var loads = edgeLoads();
    var over = null;
    Object.keys(loads).sort().forEach(function (id) {
      var cap = state.heavySet[id] ? 4 : 2;
      if (!over && loads[id] > cap) { over = { id: id, load: loads[id], cap: cap }; }
    });
    if (over) {
      reject("Dispatch refused: cable " + over.id[0] + "\u2013" + over.id[1] + " would carry " + over.load + " units but its capacity is " + over.cap + ". Rewire a line and dispatch again.", "cable_overload");
      return;
    }
    state.turn += 1;
    if (state.idx === STAGES.length - 1) {
      state.status = "complete";
      setFeedback("All three sectors energized \u2014 Lumen Exchange is fully online! Victory. Press Enter to play again from sector 1.");
    } else {
      state.status = "cleared";
      setFeedback("Sector " + (state.idx + 1) + " cleared: both districts powered with no overload. Press Enter for the next sector.");
    }
    render();
  }

  function retry() {
    freshSector(state.idx);
    setFeedback("Sector " + (state.idx + 1) + " reset. Wire line 1 from A toward G.");
    render();
  }

  function advance() {
    if (state.status === "cleared") {
      freshSector(state.idx + 1);
      setFeedback("Sector " + (state.idx + 1) + ": " + state.stage.name + ". Wire both lines, then dispatch.");
      render();
    } else if (state.status === "complete") {
      freshSector(0);
      setFeedback("Rematch! Sector 1: Old district. Wire both lines, then dispatch.");
      render();
    } else if (state.status === "active") {
      dispatch();
    }
  }
  function el(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  function routeEdgeSet(line) {
    var s = {};
    var r = state.routes[line];
    for (var i = 0; i + 1 < r.length; i++) { s[edgeId(r[i], r[i + 1])] = true; }
    return s;
  }

  function drawBoard() {
    while (board.firstChild) { board.removeChild(board.firstChild); }
    var loads = edgeLoads();
    var used = [routeEdgeSet(0), routeEdgeSet(1)];
    var overIds = {};
    if (state.status === "failed") {
      Object.keys(loads).forEach(function (id) {
        if (loads[id] > (state.heavySet[id] ? 4 : 2)) { overIds[id] = true; }
      });
    }
    state.stage.edges.forEach(function (e) {
      var a = e[0], b = e[1];
      var id = edgeId(a, b);
      var p1 = POS[a], p2 = POS[b];
      var heavy = !!state.heavySet[id];
      var in0 = used[0][id], in1 = used[1][id];
      var cls = "cable";
      if (heavy) { cls += " heavy"; }
      if (in0 && in1) { cls += " both"; } else if (in0) { cls += " line1"; } else if (in1) { cls += " line2"; }
      if (overIds[id]) { cls += " overload"; }
      board.appendChild(el("line", { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], "class": cls }));
      var mx = (p1[0] + p2[0]) / 2, my = (p1[1] + p2[1]) / 2;
      var label = (heavy ? "\u2605" : "") + (loads[id] || 0) + "/" + (heavy ? 4 : 2);
      var t = el("text", { x: mx, y: my - 8, "class": "edge-label" + (overIds[id] ? " hot" : "") });
      t.textContent = label;
      board.appendChild(t);
    });
    LETTERS.forEach(function (n) {
      var p = POS[n];
      var onRoute = state.routes[0].indexOf(n) !== -1 || state.routes[1].indexOf(n) !== -1;
      var role = (n === "A" || n === "B") ? "source" : (n === "G" || n === "H") ? "sink" : "junction";
      var lit = state.status === "cleared" || state.status === "complete";
      var g = el("g", { "class": "node " + role + (onRoute ? " on-route" : "") + (lit ? " lit" : ""), transform: "translate(" + p[0] + "," + p[1] + ")" });
      g.appendChild(el("circle", { r: 24, "class": "node-halo" }));
      g.appendChild(el("circle", { r: 18, "class": "node-core" }));
      var t = el("text", { y: 6, "class": "node-letter" });
      t.textContent = n;
      g.appendChild(t);
      var cap = el("text", { y: 42, "class": "node-caption" });
      cap.textContent = role === "source" ? "plant" : role === "sink" ? "district" : "";
      g.appendChild(cap);
      board.appendChild(g);
    });
  }

  function renderLoads() {
    loadList.textContent = "";
    var loads = edgeLoads();
    var ids = Object.keys(loads).sort();
    if (!ids.length) {
      var li0 = document.createElement("li");
      li0.textContent = "No cable energized yet.";
      loadList.appendChild(li0);
      return;
    }
    ids.forEach(function (id) {
      var cap = state.heavySet[id] ? 4 : 2;
      var li = document.createElement("li");
      li.textContent = (state.heavySet[id] ? "\u2605 " : "") + id[0] + "\u2013" + id[1] + ": " + loads[id] + " / " + cap + " units";
      if (loads[id] > cap) { li.className = "over"; }
      else if (loads[id] === cap) { li.className = "full"; }
      loadList.appendChild(li);
    });
  }

  function render() {
    app.setAttribute("data-sector", String(state.idx + 1));
    app.setAttribute("data-status", state.status);
    app.setAttribute("data-turn", String(state.turn));
    sectorBadge.textContent = "Sector " + (state.idx + 1) + " / 3 \u00b7 " + state.stage.name;
    turnBadge.textContent = "Turn " + state.turn;
    obsEl.textContent = JSON.stringify({ routes: [state.routes[0].slice(), state.routes[1].slice()], selected: state.selected });
    for (var i = 0; i < 2; i++) {
      document.getElementById("path-" + i).textContent = state.routes[i].join(" \u2192 ") + (routeComplete(i) ? " \u2713" : "");
      var row = document.getElementById("route-row-" + i);
      row.classList.toggle("selected", state.selected === i && state.status === "active");
      row.classList.toggle("done", routeComplete(i));
    }
    Array.prototype.forEach.call(nodeButtons.children, function (btn) {
      btn.disabled = state.status !== "active";
    });
    btnUndo.disabled = state.status !== "active";
    btnDispatch.disabled = state.status !== "active";
    btnNext.hidden = !(state.status === "cleared" || state.status === "complete");
    btnNext.textContent = state.status === "complete" ? "Play again \u23ce" : "Next sector \u23ce";
    renderLoads();
    drawBoard();
  }

  LETTERS.forEach(function (n) {
    var b = document.createElement("button");
    b.className = "node-btn";
    b.textContent = n;
    b.addEventListener("click", function () { addNode(n); });
    nodeButtons.appendChild(b);
  });
  Array.prototype.forEach.call(document.querySelectorAll(".sel-btn"), function (b) {
    b.addEventListener("click", function () { selectLine(Number(b.getAttribute("data-line"))); });
  });
  btnUndo.addEventListener("click", undo);
  btnDispatch.addEventListener("click", dispatch);
  btnRetry.addEventListener("click", retry);
  btnNext.addEventListener("click", advance);

  document.addEventListener("keydown", function (ev) {
    if (ev.repeat) { return; }
    var k = ev.key;
    var handled = true;
    if (k === "1") { selectLine(0); }
    else if (k === "2") { selectLine(1); }
    else if (k === "Backspace") { undo(); }
    else if (k === "Enter") { advance(); }
    else if (k === "r" || k === "R") { retry(); }
    else if (/^[a-hA-H]$/.test(k)) { addNode(k.toUpperCase()); }
    else { handled = false; }
    if (handled) { ev.preventDefault(); }
  });

  freshSector(0);
  setFeedback("Ready. Select a line (1/2), add nodes A\u2013H along cables, then Enter to dispatch. Each line draws 2 units.");
  render();
})();
