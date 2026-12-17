"use strict";

const STAGES = [
  {
    name: "Twin basins",
    edges: [["A","C",1],["A","D",1],["B","C",1],["B","D",1],["C","E",1],["D","E",1],["D","F",1],["E","F",1],["E","G",1],["F","H",1]],
    via: [["C"],["F"]]
  },
  {
    name: "Crossflow",
    edges: [["A","D",1],["B","C",1],["C","D",1],["C","E",1],["D","E",1],["D","F",1],["E","G",1],["F","H",1],["D","G",1],["C","H",1]],
    via: [["D","E"],["C"]]
  },
  {
    name: "Red basin",
    edges: [["A","C",1],["B","D",1],["C","D",1],["C","E",1],["D","F",1],["E","G",1],["F","H",1],["D","E",1],["C","F",1],["D","G",1]],
    via: [["C","E"],["D","F"]]
  }
];

const NODE_POS = {
  A: [80, 150], B: [80, 370], C: [265, 110], D: [265, 410],
  E: [475, 110], F: [475, 410], G: [680, 150], H: [680, 370]
};
const LINE_NAMES = ["Fresh line", "Brackish line"];
const ENDPOINTS = [["A","G"],["B","H"]];
const SVG_NS = "http://www.w3.org/2000/svg";

const app = document.getElementById("app");
const board = document.getElementById("board");
const feedbackEl = document.getElementById("feedback");
const obsEl = document.getElementById("pwb-observation");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlay-title");
const overlayText = document.getElementById("overlay-text");
const overlayBtn = document.getElementById("overlay-btn");

let sector = 0;
let status = "active";
let turn = 0;
let selected = 0;
let routes = [["A"],["B"]];
let animTimer = null;

function stage() { return STAGES[sector]; }

function edgeKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }

function hasEdge(a, b) {
  return stage().edges.some(e => edgeKey(e[0], e[1]) === edgeKey(a, b));
}

function routeDone(i) { return routes[i][routes[i].length - 1] === ENDPOINTS[i][1]; }

function setFeedback(text, code) {
  feedbackEl.textContent = text;
  if (code) feedbackEl.setAttribute("data-code", code);
  else feedbackEl.removeAttribute("data-code");
  feedbackEl.classList.toggle("bad", !!code);
}

function syncObservation() {
  obsEl.textContent = JSON.stringify({ routes: routes.map(r => r.slice()), selected: selected });
}

function resetSector(idx) {
  sector = idx;
  status = "active";
  turn = 0;
  selected = 0;
  routes = [["A"],["B"]];
  if (animTimer) { cancelAnimationFrame(animTimer); animTimer = null; }
  overlay.hidden = true;
  setFeedback("Sector " + (idx + 1) + " · " + stage().name + ": route both flows through their filters without sharing a node.");
  render();
}

function selectLine(i) {
  if (status !== "active") return;
  selected = i;
  setFeedback(LINE_NAMES[i] + " selected. Add nodes with A–H, then dispatch with Enter.");
  render();
}

function addNode(n) {
  if (status !== "active") return;
  const r = routes[selected];
  if (routeDone(selected)) {
    setFeedback(LINE_NAMES[selected] + " already reaches its outlet. Undo to reroute it.", "route_terminal");
    return;
  }
  if (n !== "C" && n !== "D" && n !== "E" && n !== "F" && n !== ENDPOINTS[selected][1]) {
    setFeedback(n + " is not allowed on this line. Use junctions C, D, E, F or your own outlet " + ENDPOINTS[selected][1] + ".", "route_terminal");
    return;
  }
  const last = r[r.length - 1];
  if (!hasEdge(last, n)) {
    setFeedback("No pipe connects " + last + " to " + n + ". Pick a linked junction.", "route_edge");
    return;
  }
  if (r.includes(n)) {
    setFeedback(n + " is already on the " + LINE_NAMES[selected].toLowerCase() + "; loops are not allowed.", "route_edge");
    return;
  }
  r.push(n);
  turn += 1;
  if (routeDone(selected)) {
    setFeedback(LINE_NAMES[selected] + " reached outlet " + ENDPOINTS[selected][1] + ". Check its filters, then dispatch.");
  } else {
    setFeedback(LINE_NAMES[selected] + " extended to " + n + ".");
  }
  render();
}

function undo() {
  if (status !== "active") return;
  const r = routes[selected];
  if (r.length <= 1) {
    setFeedback("Nothing to undo on the " + LINE_NAMES[selected].toLowerCase() + "; it starts at " + ENDPOINTS[selected][0] + ".", "route_terminal");
    return;
  }
  const removed = r.pop();
  setFeedback("Removed " + removed + " from the " + LINE_NAMES[selected].toLowerCase() + ".");
  render();
}

function dispatch() {
  if (status !== "active") return;
  for (let i = 0; i < 2; i++) {
    if (!routeDone(i)) {
      setFeedback(LINE_NAMES[i] + " has not reached outlet " + ENDPOINTS[i][1] + " yet. Both routes must be complete.", "incomplete_routes");
      return;
    }
  }
  const shared = routes[0].filter(n => routes[1].includes(n));
  if (shared.length) {
    setFeedback("Both flows meet at " + shared.join(", ") + ". Fresh and brackish water may not share a node.", "mixed_flows");
    return;
  }
  for (let i = 0; i < 2; i++) {
    const missing = stage().via[i].filter(f => !routes[i].includes(f));
    if (missing.length) {
      setFeedback(LINE_NAMES[i] + " skipped filter " + missing.join(", ") + ". Every " + (i === 0 ? "blue" : "pink") + " filter must be on its line.", "filter_skipped");
      return;
    }
  }
  turn += 1;
  status = sector === STAGES.length - 1 ? "complete" : "cleared";
  if (status === "complete") {
    setFeedback("All three basins balanced in " + turn + " turns on the final sector. The reservoir is pure — victory! Press Enter to play again.");
  } else {
    setFeedback("Sector " + (sector + 1) + " cleared in " + turn + " turns! Both flows arrived filtered and apart. Press Enter for the next basin.");
  }
  animateFlows(() => {
    if (status === "complete") {
      showOverlay("Reservoir secured!", "Every basin runs clean: fresh and brackish flows stayed apart through all three sectors.", "Enter · Play again");
    } else {
      showOverlay("Sector " + (sector + 1) + " cleared", stage().name + " balanced in " + turn + " turns. Next: " + STAGES[sector + 1].name + ".", "Enter · Next sector");
    }
    render();
  });
}

function advance() {
  if (status === "cleared") resetSector(sector + 1);
  else if (status === "complete") resetSector(0);
}

function showOverlay(title, text, btn) {
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  overlayBtn.textContent = btn;
  overlay.hidden = false;
}
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function routeEdgeSet(i) {
  const s = new Set();
  const r = routes[i];
  for (let j = 0; j + 1 < r.length; j++) s.add(edgeKey(r[j], r[j + 1]));
  return s;
}

function drawBoard() {
  board.textContent = "";
  const defs = svgEl("defs", {});
  const grad = svgEl("linearGradient", { id: "waterGrad", x1: "0", y1: "0", x2: "0", y2: "1" });
  grad.appendChild(svgEl("stop", { offset: "0%", "stop-color": "#0d2b3e" }));
  grad.appendChild(svgEl("stop", { offset: "100%", "stop-color": "#081a29" }));
  defs.appendChild(grad);
  board.appendChild(defs);
  board.appendChild(svgEl("rect", { x: 0, y: 0, width: 760, height: 520, fill: "url(#waterGrad)", rx: 14 }));
  for (let i = 0; i < 5; i++) {
    board.appendChild(svgEl("path", {
      d: "M0 " + (70 + i * 100) + " q 95 -18 190 0 t 190 0 t 190 0 t 190 0",
      stroke: "rgba(120,190,220,0.07)", fill: "none", "stroke-width": 2
    }));
  }
  const set0 = routeEdgeSet(0), set1 = routeEdgeSet(1);
  for (const [a, b] of stage().edges) {
    const [x1, y1] = NODE_POS[a], [x2, y2] = NODE_POS[b];
    const key = edgeKey(a, b);
    let stroke = "#2c4a60", width = 5, dash = "";
    if (set0.has(key)) { stroke = "#3fc1ff"; width = 8; }
    else if (set1.has(key)) { stroke = "#ff7ab8"; width = 8; }
    const pipe = svgEl("line", { x1, y1, x2, y2, stroke, "stroke-width": width, "stroke-linecap": "round" });
    if (dash) pipe.setAttribute("stroke-dasharray", dash);
    board.appendChild(pipe);
    if (set0.has(key) || set1.has(key)) {
      board.appendChild(svgEl("line", {
        x1, y1, x2, y2, stroke: "rgba(255,255,255,0.55)", "stroke-width": 2,
        "stroke-linecap": "round", "stroke-dasharray": "4 14", class: "flow-dash"
      }));
    }
  }
  const viaFresh = stage().via[0], viaBrack = stage().via[1];
  for (const n in NODE_POS) {
    const [x, y] = NODE_POS[n];
    const g = svgEl("g", { class: "node", "data-node": n });
    const isSource = n === "A" || n === "B";
    const isOutlet = n === "G" || n === "H";
    const filterFresh = viaFresh.includes(n), filterBrack = viaBrack.includes(n);
    const onFresh = routes[0].includes(n), onBrack = routes[1].includes(n);
    if (filterFresh || filterBrack) {
      g.appendChild(svgEl("circle", {
        cx: x, cy: y, r: 30, fill: "none",
        stroke: filterFresh ? "#3fc1ff" : "#ff7ab8",
        "stroke-width": 3, "stroke-dasharray": "6 5", class: "filter-ring"
      }));
    }
    let fill = "#123044", ring = "#3a5f78";
    if (isSource) { fill = n === "A" ? "#0f4d6e" : "#5e2246"; ring = n === "A" ? "#3fc1ff" : "#ff7ab8"; }
    if (isOutlet) { fill = n === "G" ? "#0f4d6e" : "#5e2246"; ring = n === "G" ? "#3fc1ff" : "#ff7ab8"; }
    if (onFresh && !isSource && !isOutlet) ring = "#3fc1ff";
    if (onBrack && !isSource && !isOutlet) ring = "#ff7ab8";
    g.appendChild(svgEl("circle", { cx: x, cy: y, r: 22, fill, stroke: ring, "stroke-width": 3 }));
    const label = svgEl("text", {
      x, y: y + 6, "text-anchor": "middle", class: "node-label",
      fill: "#eaf6ff"
    });
    label.textContent = n;
    g.appendChild(label);
    const cap = svgEl("text", { x, y: y + 44, "text-anchor": "middle", class: "node-cap" });
    cap.textContent = isSource ? "intake" : isOutlet ? "outlet" : (filterFresh ? "blue filter" : filterBrack ? "pink filter" : "junction");
    g.appendChild(cap);
    const tail = routes[selected][routes[selected].length - 1];
    if (status === "active" && n === tail) {
      g.appendChild(svgEl("circle", { cx: x, cy: y, r: 27, fill: "none", stroke: "#ffd166", "stroke-width": 2, class: "cursor-ring" }));
    }
    g.addEventListener("click", () => addNode(n));
    board.appendChild(g);
  }
}

function renderSide() {
  document.getElementById("sector-label").textContent = (sector + 1) + " / " + STAGES.length;
  document.getElementById("stage-name").textContent = stage().name;
  document.getElementById("turn-label").textContent = String(turn);
  document.getElementById("state-label").textContent =
    status === "active" ? "Routing" : status === "cleared" ? "Cleared" : status === "complete" ? "Victory" : "Failed";
  app.setAttribute("data-sector", String(sector + 1));
  app.setAttribute("data-status", status);
  app.setAttribute("data-turn", String(turn));
  for (let i = 0; i < 2; i++) {
    const card = document.getElementById("card-" + i);
    card.classList.toggle("selected", selected === i && status === "active");
    const filters = document.getElementById("filters-" + i);
    filters.textContent = "";
    for (const f of stage().via[i]) {
      const chip = document.createElement("span");
      chip.className = "filter-chip" + (routes[i].includes(f) ? " met" : "");
      chip.textContent = f + (routes[i].includes(f) ? " ✓" : " required");
      filters.appendChild(chip);
    }
    const readout = document.getElementById("route-" + i);
    readout.textContent = routes[i].join(" → ") + (routeDone(i) ? "  · at outlet" : "  · routing…");
  }
  syncObservation();
}

function render() {
  drawBoard();
  renderSide();
}

function animateFlows(done) {
  if (animTimer) { cancelAnimationFrame(animTimer); animTimer = null; }
  render();
  const dots = [];
  for (let i = 0; i < 2; i++) {
    const dot = svgEl("circle", { r: 9, fill: i === 0 ? "#bfeaff" : "#ffd7ea", stroke: i === 0 ? "#3fc1ff" : "#ff7ab8", "stroke-width": 3 });
    board.appendChild(dot);
    dots.push({ el: dot, route: routes[i], seg: 0, t: 0 });
  }
  const stepMs = 260;
  let last = null;
  function frame(ts) {
    if (last === null) last = ts;
    const dt = ts - last;
    last = ts;
    let allDone = true;
    for (const d of dots) {
      if (d.seg >= d.route.length - 1) continue;
      allDone = false;
      d.t += dt / stepMs;
      while (d.t >= 1 && d.seg < d.route.length - 1) { d.t -= 1; d.seg += 1; }
      const a = NODE_POS[d.route[Math.min(d.seg, d.route.length - 1)]];
      const b = NODE_POS[d.route[Math.min(d.seg + 1, d.route.length - 1)]];
      const t = Math.min(d.t, 1);
      d.el.setAttribute("cx", a[0] + (b[0] - a[0]) * t);
      d.el.setAttribute("cy", a[1] + (b[1] - a[1]) * t);
    }
    if (!allDone) animTimer = requestAnimationFrame(frame);
    else { animTimer = null; done(); }
  }
  animTimer = requestAnimationFrame(frame);
}

function buildControls() {
  const wrap = document.getElementById("node-buttons");
  for (const n of ["A","B","C","D","E","F","G","H"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "node-btn";
    b.textContent = n;
    b.addEventListener("click", () => addNode(n));
    wrap.appendChild(b);
  }
  document.getElementById("select-0").addEventListener("click", () => selectLine(0));
  document.getElementById("select-1").addEventListener("click", () => selectLine(1));
  document.getElementById("btn-undo").addEventListener("click", undo);
  document.getElementById("btn-dispatch").addEventListener("click", () => { if (status === "active") dispatch(); else advance(); });
  document.getElementById("btn-retry").addEventListener("click", () => resetSector(sector));
  overlayBtn.addEventListener("click", advance);
}

document.addEventListener("keydown", (ev) => {
  if (ev.repeat) return;
  const k = ev.key;
  if (k === "r" || k === "R") {
    ev.preventDefault();
    resetSector(sector);
    return;
  }
  if (k === "Enter") {
    ev.preventDefault();
    if (status === "active") dispatch();
    else advance();
    return;
  }
  if (status !== "active") return;
  if (k === "1" || k === "2") {
    ev.preventDefault();
    selectLine(Number(k) - 1);
    return;
  }
  if (k === "Backspace") {
    ev.preventDefault();
    undo();
    return;
  }
  const up = k.length === 1 ? k.toUpperCase() : "";
  if (up >= "A" && up <= "H" && up.length === 1) {
    ev.preventDefault();
    addNode(up);
  }
});

buildControls();
resetSector(0);
