"use strict";
const STAGES = [
  { name: "South throat", edges: [["A","C",1],["B","C",1],["C","D",1],["C","E",1],["B","F",1],["D","G",1],["E","H",1],["C","F",1],["F","H",1]] },
  { name: "The crossover", edges: [["A","C",1],["B","D",1],["C","D",1],["D","F",1],["F","E",1],["E","G",1],["D","H",1],["C","F",1],["F","H",1]] },
  { name: "Double crossover", edges: [["A","D",1],["B","C",1],["C","D",1],["D","E",1],["D","F",1],["E","F",1],["F","G",1],["E","H",1],["C","G",1]] }
];
const LAYOUTS = [
  { A:[70,120], B:[70,360], C:[250,240], D:[440,105], E:[440,375], F:[440,240], G:[680,105], H:[680,360] },
  { A:[70,105], B:[70,375], C:[240,105], D:[240,375], F:[450,240], E:[600,105], G:[690,215], H:[600,375] },
  { A:[70,105], B:[70,375], C:[250,375], D:[250,105], E:[460,105], F:[460,375], G:[680,240], H:[680,105] }
];
const NODES = ["A","B","C","D","E","F","G","H"];
const GOALS = ["G","H"];
const COLORS = { a:"#ffb347", b:"#4fd1ff", rail:"#3a4a63", ink:"#e8eefc" };
const app = document.getElementById("app");
const feedbackEl = document.getElementById("feedback");
const obsEl = document.getElementById("pwb-observation");
const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
let S = null;
let anim = null;
let animRaf = 0;

function edgeKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }
function buildAdj(edges) {
  const adj = {};
  for (const n of NODES) adj[n] = new Set();
  for (const [a, b] of edges) { adj[a].add(b); adj[b].add(a); }
  return adj;
}
function freshState(sector) {
  return {
    sector, status: "active", turn: 0, selected: 0,
    routes: [["A"], ["B"]], phase: "plan", tick: 0, crash: null
  };
}
function cancelAnim() {
  if (animRaf) { cancelAnimationFrame(animRaf); animRaf = 0; }
  anim = null;
}
function resetSector(sector, msg) {
  cancelAnim();
  S = freshState(sector);
  setFeedback(msg || "Sector " + (sector + 1) + ": " + STAGES[sector].name + ". Build both routes, then Enter to dispatch.", null);
  render();
}
function setFeedback(text, code) {
  feedbackEl.textContent = text;
  if (code) feedbackEl.setAttribute("data-code", code);
  else feedbackEl.removeAttribute("data-code");
}
function reject(text, code) { setFeedback(text, code); render(); }
function routeComplete(i) {
  const r = S.routes[i];
  return r.length > 1 && r[r.length - 1] === GOALS[i];
}
function selectLine(i) {
  if (S.status !== "active" || S.phase !== "plan") return;
  S.selected = i;
  setFeedback("Line " + (i === 0 ? "A (amber)" : "B (cyan)") + " selected. Add nodes with A–H keys or buttons.", null);
  render();
}
function addNode(n) {
  if (S.status !== "active" || S.phase !== "plan") return;
  const i = S.selected, r = S.routes[i], last = r[r.length - 1];
  const line = i === 0 ? "A" : "B";
  if (routeComplete(i)) { reject("Line " + line + " already reached terminal " + GOALS[i] + " — undo to edit it.", "route_terminal"); return; }
  if (n === "A" || n === "B") { reject(n + " is a departure depot, not an intermediate junction. Extend from " + last + " toward " + GOALS[i] + ".", "route_terminal"); return; }
  if (n === GOALS[1 - i]) { reject(n + " is line " + (i === 0 ? "B" : "A") + "'s destination — line " + line + " must end at " + GOALS[i] + ".", "route_terminal"); return; }
  if (r.includes(n)) { reject(n + " is already on line " + line + "; routes cannot repeat nodes.", "route_edge"); return; }
  const adj = buildAdj(STAGES[S.sector].edges);
  if (!adj[last].has(n)) { reject("No track between " + last + " and " + n + " in this sector.", "route_edge"); return; }
  r.push(n);
  S.crash = null;
  S.turn++;
  const done = routeComplete(i);
  setFeedback(done
    ? "Line " + line + " complete: " + r.join(" → ") + ". Check the timetable, then Enter to dispatch."
    : "Added " + n + " to line " + line + ": " + r.join(" → ") + ".", null);
  render();
}
function undo() {
  if (S.status !== "active" || S.phase !== "plan") return;
  const r = S.routes[S.selected];
  if (r.length <= 1) { reject("Nothing to undo on line " + (S.selected === 0 ? "A" : "B") + ".", null); return; }
  const removed = r.pop();
  S.crash = null;
  setFeedback("Removed " + removed + " from line " + (S.selected === 0 ? "A" : "B") + ".", null);
  render();
}
function simulate(routes) {
  const T = Math.max(routes[0].length, routes[1].length) - 1;
  const posAt = (i, t) => routes[i][Math.min(t, routes[i].length - 1)];
  for (let t = 0; t <= T; t++) {
    if (posAt(0, t) === posAt(1, t)) return { ok: false, tick: t, kind: "node", node: posAt(0, t) };
  }
  for (let t = 0; t < T; t++) {
    const aF = posAt(0, t), aT = posAt(0, t + 1), bF = posAt(1, t), bT = posAt(1, t + 1);
    if (aF !== aT && bF !== bT && aF === bT && bF === aT) {
      return { ok: false, tick: t + 1, kind: "swap", edge: [aF, aT] };
    }
  }
  return { ok: true, ticks: T };
}
function dispatch() {
  if (S.status !== "active" || S.phase !== "plan") return;
  if (!routeComplete(0) || !routeComplete(1)) {
    const missing = [];
    if (!routeComplete(0)) missing.push("A→G");
    if (!routeComplete(1)) missing.push("B→H");
    reject("Dispatch refused — incomplete route(s): " + missing.join(", ") + ". Finish them first; nothing moved.", "incomplete_routes");
    return;
  }
  const result = simulate(S.routes);
  if (!result.ok) {
    S.crash = result;
    if (result.kind === "node") {
      reject("Dispatch refused — both trains would occupy " + result.node + " at tick " + result.tick + ". Stagger the shared switch or take another path; routes unchanged.", "rail_conflict");
    } else {
      reject("Dispatch refused — head-on swap on track " + result.edge[0] + "–" + result.edge[1] + " at tick " + result.tick + ". Re-route one train; routes unchanged.", "rail_conflict");
    }
    return;
  }
  S.crash = null;
  cancelAnim();
  S.turn++;
  S.tick = result.ticks;
  S.phase = "done";
  if (S.sector === STAGES.length - 1) {
    S.status = "complete";
    setFeedback("Dispatch accepted — both trains arrived in " + result.ticks + " ticks with no conflicts. All three sectors cleared: VICTORY! Enter rematches from sector 1 · R replays this sector.", null);
  } else {
    S.status = "cleared";
    setFeedback("Dispatch accepted — sector " + (S.sector + 1) + " cleared in " + result.ticks + " ticks, both trains arrived safely. Enter: next sector · R: replay this one.", null);
  }
  anim = { start: performance.now(), dur: 480, gap: 130, ticks: result.ticks, routes: [S.routes[0].slice(), S.routes[1].slice()] };
  render();
  animRaf = requestAnimationFrame(paintLoop);
}
function trainPos(i, tick) {
  const r = S.routes[i];
  return r[Math.min(tick, r.length - 1)];
}
function trainDone(i, tick) { return tick >= S.routes[i].length - 1; }
function advance() {
  if (S.status === "cleared") resetSector(S.sector + 1);
  else if (S.status === "complete") resetSector(0, "Rematch! Sector 1: South throat. Build both routes, then Enter to dispatch.");
}
function buildTimeline() {
  const wrap = document.getElementById("timeline");
  wrap.textContent = "";
  const plan = S.phase === "plan";
  if (plan && S.routes[0].length === 1 && S.routes[1].length === 1) {
    const hint = document.createElement("div");
    hint.className = "tl-hint";
    hint.textContent = "Timetable appears here as you build — each column is one tick after simultaneous departure. Shared switches must be reached at different ticks.";
    wrap.appendChild(hint);
    return;
  }
  const hint = document.createElement("div");
  hint.className = "tl-hint";
  hint.textContent = plan
    ? "Live timetable — red cells mark same-tick occupancy or head-on swaps; dispatch will refuse them until fixed."
    : "Run timetable — both trains departed together and cleared the rails at their terminals.";
  wrap.appendChild(hint);
  const T = Math.max(S.routes[0].length, S.routes[1].length) - 1;
  const table = document.createElement("table");
  table.className = "tl-table";
  const head = document.createElement("tr");
  const corner = document.createElement("th");
  corner.textContent = "tick";
  head.appendChild(corner);
  for (let t = 0; t <= T; t++) {
    const th = document.createElement("th");
    th.textContent = String(t);
    head.appendChild(th);
  }
  table.appendChild(head);
  for (let i = 0; i < 2; i++) {
    const tr = document.createElement("tr");
    const lab = document.createElement("th");
    lab.textContent = i === 0 ? "A→G" : "B→H";
    lab.className = i === 0 ? "ta" : "tb";
    tr.appendChild(lab);
    for (let t = 0; t <= T; t++) {
      const td = document.createElement("td");
      const arrived = trainDone(i, t);
      td.textContent = trainPos(i, t) + (arrived && t > 0 ? "✓" : "");
      if (arrived) td.classList.add("arr");
      if (!plan && t === S.tick) td.classList.add("now");
      if (plan && t > 0) {
        const other = S.routes[1 - i];
        const here = trainPos(i, t), there = other[Math.min(t, other.length - 1)];
        const prevHere = trainPos(i, t - 1), prevThere = other[Math.min(t - 1, other.length - 1)];
        const nodeClash = here === there;
        const swapClash = here !== prevHere && there !== prevThere && here === prevThere && there === prevHere;
        if (nodeClash || swapClash) td.classList.add("bad");
      }
      tr.appendChild(td);
    }
    table.appendChild(tr);
  }
  wrap.appendChild(table);
}
function syncDom() {
  app.setAttribute("data-sector", String(S.sector + 1));
  app.setAttribute("data-status", S.status);
  app.setAttribute("data-turn", String(S.turn));
  document.getElementById("sector-num").textContent = "Sector " + (S.sector + 1) + " / 3";
  document.getElementById("sector-name").textContent = STAGES[S.sector].name;
  document.getElementById("turn-num").textContent = String(S.turn);
  document.getElementById("route-a-text").textContent = S.routes[0].join(" → ");
  document.getElementById("route-b-text").textContent = S.routes[1].join(" → ");
  document.getElementById("sel-a").classList.toggle("selected", S.selected === 0);
  document.getElementById("sel-b").classList.toggle("selected", S.selected === 1);
  document.getElementById("phase-label").textContent =
    S.status === "cleared" ? "SECTOR CLEAR" :
    S.status === "complete" ? "VICTORY" : "PLANNING";
  document.getElementById("tick-label").textContent = S.phase === "plan" ? "Tick 0 · awaiting dispatch" : "Arrivals by tick " + S.tick;
  const label = (i, name) => {
    if (S.phase === "plan") return "Train " + name + ": depot " + (i === 0 ? "A" : "B") + " · " + (routeComplete(i) ? "route ready" : "route incomplete");
    return "Train " + name + ": arrived " + GOALS[i] + " at tick " + (S.routes[i].length - 1);
  };
  document.getElementById("train-a-label").textContent = label(0, "A");
  document.getElementById("train-b-label").textContent = label(1, "B");
  buildTimeline();
  const editable = S.status === "active" && S.phase === "plan";
  document.getElementById("undo-btn").disabled = !editable;
  document.getElementById("dispatch-btn").disabled = !editable;
  for (const b of document.querySelectorAll("#node-buttons button")) b.disabled = !editable;
  obsEl.textContent = JSON.stringify({ routes: [S.routes[0].slice(), S.routes[1].slice()], selected: S.selected });
}
function render() { syncDom(); draw(performance.now()); }
function nodeXY(n) { const p = LAYOUTS[S.sector][n]; return { x: p[0], y: p[1] }; }
function lerp(a, b, t) { return a + (b - a) * t; }
function animPos(route, now) {
  const total = (route.length - 1) * (anim.dur + anim.gap);
  const el = Math.min(Math.max(now - anim.start, 0), total);
  const seg = Math.min(Math.floor(el / (anim.dur + anim.gap)), route.length - 2);
  const local = el - seg * (anim.dur + anim.gap);
  let t = Math.min(local / anim.dur, 1);
  t = t * t * (3 - 2 * t);
  const p0 = nodeXY(route[seg]), p1 = nodeXY(route[seg + 1]);
  return { x: lerp(p0.x, p1.x, t), y: lerp(p0.y, p1.y, t) };
}
function paintLoop(now) {
  if (!anim) return;
  const total = (Math.max(anim.routes[0].length, anim.routes[1].length) - 1) * (anim.dur + anim.gap);
  draw(now);
  if (now - anim.start < total + 80) animRaf = requestAnimationFrame(paintLoop);
  else { anim = null; animRaf = 0; draw(now); }
}
function draw(now) {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#101a2c"); g.addColorStop(1, "#0a1120");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(120,150,200,0.06)"; ctx.lineWidth = 1;
  for (let x = 40; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 40; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const usedA = new Set(), usedB = new Set();
  for (let i = 0; i < S.routes[0].length - 1; i++) usedA.add(edgeKey(S.routes[0][i], S.routes[0][i + 1]));
  for (let i = 0; i < S.routes[1].length - 1; i++) usedB.add(edgeKey(S.routes[1][i], S.routes[1][i + 1]));
  for (const [a, b] of STAGES[S.sector].edges) {
    const p = nodeXY(a), q = nodeXY(b), k = edgeKey(a, b);
    const inA = usedA.has(k), inB = usedB.has(k);
    ctx.lineCap = "round";
    ctx.strokeStyle = COLORS.rail; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ctx.strokeStyle = "#1b2740"; ctx.lineWidth = 3;
    ctx.setLineDash([2, 10]);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ctx.setLineDash([]);
    if (inA || inB) {
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
      const ox = -dy / len * (inA && inB ? 4 : 0), oy = dx / len * (inA && inB ? 4 : 0);
      if (inA) { ctx.strokeStyle = COLORS.a; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(p.x + ox, p.y + oy); ctx.lineTo(q.x + ox, q.y + oy); ctx.stroke(); }
      if (inB) { ctx.strokeStyle = COLORS.b; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(p.x - ox, p.y - oy); ctx.lineTo(q.x - ox, q.y - oy); ctx.stroke(); }
    }
  }
  const adj = buildAdj(STAGES[S.sector].edges);
  const last = S.routes[S.selected][S.routes[S.selected].length - 1];
  for (const n of NODES) {
    const p = nodeXY(n);
    const isGoal = n === "G" || n === "H", isDepot = n === "A" || n === "B";
    const hint = S.status === "active" && S.phase === "plan" && !routeComplete(S.selected)
      && adj[last].has(n) && !S.routes[S.selected].includes(n) && n !== "A" && n !== "B" && n !== GOALS[1 - S.selected];
    if (hint) {
      ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillStyle = isGoal ? "#1d3a2a" : isDepot ? "#2a2340" : "#182338";
    ctx.strokeStyle = n === "G" ? COLORS.a : n === "H" ? COLORS.b : "#5a6f94";
    ctx.lineWidth = isGoal || isDepot ? 3 : 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, 20, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = COLORS.ink; ctx.font = "bold 17px system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(n, p.x, p.y + 1);
    if (isGoal || isDepot) {
      ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "#8fa3c8";
      ctx.fillText(isDepot ? "depot" : "terminal", p.x, p.y + 33);
    }
  }
  drawTrains(now);
  if (S.crash && S.phase === "plan") drawCrashMark();
  if (S.status === "cleared" || S.status === "complete") drawBanner();
}
function drawCrashMark() {
  let p;
  if (S.crash.kind === "node") p = nodeXY(S.crash.node);
  else { const a = nodeXY(S.crash.edge[0]), b = nodeXY(S.crash.edge[1]); p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  ctx.strokeStyle = "#ff5d5d"; ctx.lineWidth = 3; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.arc(p.x, p.y, 29, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#ff5d5d"; ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const labelY = p.y > 60 ? p.y - 40 : p.y + 44;
  ctx.fillText("conflict · tick " + S.crash.tick, Math.min(Math.max(p.x, 70), canvas.width - 70), labelY);
}
function drawTrains(now) {
  if (S.phase === "plan") {
    chip(nodeXY("A"), COLORS.a, "A", 0, -32);
    chip(nodeXY("B"), COLORS.b, "B", 0, 32);
    return;
  }
  for (let i = 0; i < 2; i++) {
    const color = i === 0 ? COLORS.a : COLORS.b, letter = i === 0 ? "A" : "B";
    if (anim) {
      chip(animPos(anim.routes[i], now), color, letter, 0, -30);
    } else {
      chip(nodeXY(GOALS[i]), color, letter, 0, -32);
    }
  }
}
function chip(p, color, letter, dx, dy) {
  const x = p.x + dx, y = p.y + dy;
  ctx.fillStyle = color;
  ctx.strokeStyle = "#0a1120"; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - 15, y - 11, 30, 22, 6);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#0a1120"; ctx.font = "bold 13px system-ui, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(letter, x, y + 1);
}
function drawBanner() {
  ctx.fillStyle = "rgba(8,14,26,0.82)";
  ctx.fillRect(0, 180, canvas.width, 110);
  ctx.strokeStyle = S.status === "complete" ? "#7dffa9" : "#ffd97a";
  ctx.lineWidth = 2;
  ctx.strokeRect(6, 184, canvas.width - 12, 102);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = S.status === "complete" ? "#7dffa9" : "#ffd97a";
  ctx.font = "bold 32px system-ui, sans-serif";
  ctx.fillText(S.status === "complete" ? "★ ALL SECTORS CLEAR — VICTORY ★" : "SECTOR " + (S.sector + 1) + " CLEAR", canvas.width / 2, 219);
  ctx.fillStyle = COLORS.ink; ctx.font = "15px system-ui, sans-serif";
  ctx.fillText(S.status === "complete" ? "Enter: rematch from sector 1 · R: replay this sector" : "Enter: next sector · R: replay this sector", canvas.width / 2, 259);
}
function buildNodeButtons() {
  const wrap = document.getElementById("node-buttons");
  for (const n of NODES) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = n; b.dataset.node = n;
    b.addEventListener("click", () => addNode(n));
    wrap.appendChild(b);
  }
}
document.getElementById("sel-a").addEventListener("click", () => selectLine(0));
document.getElementById("sel-b").addEventListener("click", () => selectLine(1));
document.getElementById("undo-btn").addEventListener("click", undo);
document.getElementById("dispatch-btn").addEventListener("click", dispatch);
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.repeat) { if (isHandled(e)) e.preventDefault(); return; }
  const k = e.key;
  if (k === "r" || k === "R") { e.preventDefault(); resetSector(S.sector); return; }
  if (k === "Enter") {
    e.preventDefault();
    if (S.status === "active") dispatch();
    else if (S.status === "cleared" || S.status === "complete") advance();
    return;
  }
  if (S.status !== "active" || S.phase !== "plan") { if (isHandled(e)) e.preventDefault(); return; }
  if (k === "1") { e.preventDefault(); selectLine(0); return; }
  if (k === "2") { e.preventDefault(); selectLine(1); return; }
  if (k === "Backspace") { e.preventDefault(); undo(); return; }
  const up = k.length === 1 ? k.toUpperCase() : "";
  if (NODES.includes(up)) { e.preventDefault(); addNode(up); return; }
});
function isHandled(e) {
  const k = e.key;
  return k === "Enter" || k === "Backspace" || k === "1" || k === "2" || k === "r" || k === "R" || (k.length === 1 && NODES.includes(k.toUpperCase()));
}
buildNodeButtons();
resetSector(0);
