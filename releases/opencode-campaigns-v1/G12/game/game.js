"use strict";

const GAME = {
  id: "G12", title: "Prism Deadline", family: "network", mode: "sync",
  stages: [
    { name: "First alignment", deadline: 4, edges: [
      ["A","C",1],["A","D",3],["B","C",1],["B","D",2],["C","G",2],
      ["D","G",2],["D","H",1],["C","H",3],["C","E",2],["E","H",1] ] },
    { name: "Split spectrum", deadline: 6, edges: [
      ["A","C",2],["B","D",1],["C","E",1],["C","F",3],["D","E",2],
      ["E","F",1],["E","G",2],["F","G",1],["F","H",2],["D","H",1] ] },
    { name: "Final eclipse", deadline: 6, edges: [
      ["A","C",2],["B","D",2],["C","D",1],["C","E",2],["D","F",1],
      ["E","F",2],["E","G",1],["F","G",3],["E","H",1],["F","H",2] ] }
  ]
};

const POS = {
  A:[70,150], B:[70,330], C:[255,95], D:[255,385],
  E:[455,150], F:[455,330], G:[680,150], H:[680,330]
};
const STARTS = ["A","B"], GOALS = ["G","H"];
const ALL_NODES = ["A","B","C","D","E","F","G","H"];

const app = document.getElementById("app");
const svg = document.getElementById("graph");
const feedbackEl = document.getElementById("feedback");
const obsEl = document.getElementById("pwb-observation");
const banner = document.getElementById("banner");
const SVGNS = "http://www.w3.org/2000/svg";

let sector = 0;
let status = "active";
let turn = 0;
let routes = [["A"],["B"]];
let selected = 0;
let stage = GAME.stages[0];
let adj = {};
let edgeEls = [];
let nodeEls = {};
let animTimer = null;

function buildAdj() {
  adj = {};
  for (const n of ALL_NODES) adj[n] = {};
  for (const [a,b,t] of stage.edges) { adj[a][b] = t; adj[b][a] = t; }
}

function routeSum(r) {
  let s = 0;
  for (let i = 1; i < r.length; i++) s += adj[r[i-1]][r[i]];
  return s;
}

function isComplete(r, idx) { return r[r.length-1] === GOALS[idx]; }

function setFeedback(text, code) {
  feedbackEl.textContent = text;
  if (code) feedbackEl.setAttribute("data-code", code);
  else feedbackEl.removeAttribute("data-code");
  feedbackEl.classList.remove("flash");
  void feedbackEl.offsetWidth;
  feedbackEl.classList.add("flash");
}

function syncDom() {
  app.dataset.sector = String(sector + 1);
  app.dataset.status = status;
  app.dataset.turn = String(turn);
  document.getElementById("turn-val").textContent = String(turn);
  document.getElementById("deadline-val").textContent = String(stage.deadline);
  document.getElementById("sector-name").textContent =
    "Sector " + (sector+1) + " · " + stage.name;
  const dots = document.querySelectorAll("#sector-dots .dot");
  dots.forEach((d,i) => {
    d.className = "dot" + (i < sector || status === "complete" ? " done" : i === sector ? " current" : "");
  });
  for (let i = 0; i < 2; i++) {
    const r = routes[i];
    document.getElementById("path-"+i).textContent = r.join(" → ");
    document.getElementById("sum-"+i).textContent = "Σ " + routeSum(r);
    const st = document.getElementById("state-"+i);
    st.textContent = isComplete(r,i) ? "at target " + GOALS[i] : "building…";
    st.classList.toggle("done", isComplete(r,i));
    document.getElementById("route-card-"+i).classList.toggle("selected", selected === i && status === "active");
    document.getElementById("select-"+i).setAttribute("aria-pressed", String(selected === i));
  }
  document.getElementById("btn-dispatch").disabled = status !== "active";
  document.getElementById("btn-undo").disabled = status !== "active";
  obsEl.textContent = JSON.stringify({ routes: routes.map(r => r.slice()), selected });
  paintGraph();
}

function el(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

function buildGraph() {
  svg.innerHTML = "";
  edgeEls = []; nodeEls = {};
  const defs = el("defs", {}, svg);
  const glow = el("filter", { id:"glow", x:"-60%", y:"-60%", width:"220%", height:"220%" }, defs);
  el("feGaussianBlur", { stdDeviation:"3.5", result:"b" }, glow);
  const merge = el("feMerge", {}, glow);
  el("feMergeNode", { in:"b" }, merge);
  el("feMergeNode", { in:"SourceGraphic" }, merge);

  const gEdges = el("g", {}, svg);
  const placedBadges = [];
  const segDist = (px,py,x1,y1,x2,y2) => {
    const ex = x2-x1, ey = y2-y1;
    const u = Math.max(0, Math.min(1, ((px-x1)*ex + (py-y1)*ey) / (ex*ex + ey*ey)));
    return Math.hypot(px-(x1+ex*u), py-(y1+ey*u));
  };
  for (const [a,b,t] of stage.edges) {
    const [x1,y1] = POS[a], [x2,y2] = POS[b];
    const line = el("line", { x1,y1,x2,y2, class:"edge" }, gEdges);
    const mx = (x1+x2)/2, my = (y1+y2)/2;
    const dx = x2-x1, dy = y2-y1, len = Math.hypot(dx,dy);
    const nx = -dy/len, ny = dx/len;
    const clashAt = (cx,cy) => {
      if (cx < 15 || cx > 745 || cy < 14 || cy > 456) return true;
      for (const n of ALL_NODES) {
        const [px,py] = POS[n];
        if (Math.abs(cx-px) < 39 && Math.abs(cy-py) < 38) return true;
      }
      for (const p of placedBadges) {
        if (Math.abs(cx-p.x) < 26 && Math.abs(cy-p.y) < 24) return true;
      }
      return false;
    };
    let bx = mx+nx*13, by = my+ny*13, best = Infinity;
    const consider = (cx,cy) => {
      if (clashAt(cx,cy)) return;
      const cost = Math.hypot(cx-mx, cy-my) + segDist(cx,cy,x1,y1,x2,y2)*2;
      if (cost < best) { best = cost; bx = cx; by = cy; }
    };
    for (let s = 0; s <= 8; s++) {
      const off = s === 0 ? 13 : 13 + Math.ceil(s/2)*7;
      const side = s % 2 === 0 ? 1 : -1;
      for (const slide of [0,-24,24,-48,48]) {
        consider(mx + nx*off*side + dx/len*slide, my + ny*off*side + dy/len*slide);
      }
    }
    if (best === Infinity) {
      for (let gy = 24; gy <= 446; gy += 14) {
        for (let gx = 24; gx <= 736; gx += 14) consider(gx,gy);
      }
    }
    placedBadges.push({ x:bx, y:by });
    if (segDist(bx,by,x1,y1,x2,y2) > 20) {
      const along = Math.max(-len/2+16, Math.min(len/2-16, (bx-mx)*dx/len + (by-my)*dy/len));
      el("line", { x1:mx+dx/len*along, y1:my+dy/len*along, x2:bx, y2:by,
        stroke:"#41527c", "stroke-width":1, opacity:.55 }, gEdges);
    }
    const badge = el("g", { class:"badge" }, gEdges);
    el("rect", { x:bx-11, y:by-10, width:22, height:20, rx:6 }, badge);
    const txt = el("text", { x:bx, y:by+4, "text-anchor":"middle" }, badge);
    txt.textContent = String(t);
    edgeEls.push({ a, b, line });
  }

  const gNodes = el("g", {}, svg);
  for (const n of ALL_NODES) {
    const [x,y] = POS[n];
    const g = el("g", { class:"node", "data-node":n, transform:`translate(${x},${y})` }, gNodes);
    const halo = el("circle", { r:26, class:"halo" }, g);
    const body = el("circle", { r:20, class:"body" }, g);
    const label = el("text", { y:6, "text-anchor":"middle", class:"nlabel" }, g);
    label.textContent = n;
    const sub = el("text", { y:40, "text-anchor":"middle", class:"nsub" }, g);
    sub.textContent = n === "A" ? "source" : n === "B" ? "source" :
      n === "G" ? "target A" : n === "H" ? "target B" : "relay";
    g.addEventListener("click", () => addNode(n));
    nodeEls[n] = { g, halo, body };
  }
  el("circle", { id:"pulse-a", r:7, class:"fly fly-a", visibility:"hidden" }, svg);
  el("circle", { id:"pulse-b", r:7, class:"fly fly-b", visibility:"hidden" }, svg);
}

function paintGraph() {
  const used = [new Set(), new Set()];
  const usedEdges = [new Set(), new Set()];
  for (let i = 0; i < 2; i++) {
    const r = routes[i];
    for (const n of r) used[i].add(n);
    for (let j = 1; j < r.length; j++) usedEdges[i].add(r[j-1]+"|"+r[j]);
  }
  for (const e of edgeEls) {
    const fwd = e.a+"|"+e.b, rev = e.b+"|"+e.a;
    let cls = "edge";
    if (usedEdges[0].has(fwd) || usedEdges[0].has(rev)) cls += " on-a";
    if (usedEdges[1].has(fwd) || usedEdges[1].has(rev)) cls += " on-b";
    e.line.setAttribute("class", cls);
  }
  for (const n of ALL_NODES) {
    const { g, halo } = nodeEls[n];
    let cls = "node";
    if (n === "A" || n === "G") cls += " fam-a";
    if (n === "B" || n === "H") cls += " fam-b";
    if (used[0].has(n)) cls += " in-a";
    if (used[1].has(n)) cls += " in-b";
    if (status === "active" && routes[selected][routes[selected].length-1] === n) cls += " head";
    if (isComplete(routes[0],0) && n === "G") cls += " lit";
    if (isComplete(routes[1],1) && n === "H") cls += " lit";
    g.setAttribute("class", cls);
    halo.setAttribute("visibility", cls.includes("head") || cls.includes("lit") ? "visible" : "hidden");
  }
}

function stopAnim() {
  if (animTimer) { cancelAnimationFrame(animTimer); animTimer = null; }
  for (const id of ["pulse-a","pulse-b"]) {
    const p = document.getElementById(id);
    if (p) p.setAttribute("visibility","hidden");
  }
}

function animatePulses() {
  stopAnim();
  const pa = document.getElementById("pulse-a"), pb = document.getElementById("pulse-b");
  pa.setAttribute("visibility","visible"); pb.setAttribute("visibility","visible");
  const total = routeSum(routes[0]);
  const dur = Math.max(900, total * 420);
  const t0 = performance.now();
  function posAlong(r, frac) {
    const target = frac * routeSum(r);
    let acc = 0;
    for (let i = 1; i < r.length; i++) {
      const w = adj[r[i-1]][r[i]];
      if (acc + w >= target || i === r.length-1) {
        const f = w === 0 ? 0 : Math.min(1,(target-acc)/w);
        const [x1,y1] = POS[r[i-1]], [x2,y2] = POS[r[i]];
        return [x1+(x2-x1)*f, y1+(y2-y1)*f];
      }
      acc += w;
    }
    return POS[r[r.length-1]];
  }
  function frame(now) {
    const frac = Math.min(1, (now - t0) / dur);
    const [ax,ay] = posAlong(routes[0], frac);
    const [bx,by] = posAlong(routes[1], frac);
    pa.setAttribute("cx",ax); pa.setAttribute("cy",ay);
    pb.setAttribute("cx",bx); pb.setAttribute("cy",by);
    if (frac < 1 && (status === "cleared" || status === "complete")) {
      animTimer = requestAnimationFrame(frame);
    } else { animTimer = null; }
  }
  animTimer = requestAnimationFrame(frame);
}

function showBanner(title, text, keys) {
  document.getElementById("banner-title").textContent = title;
  document.getElementById("banner-text").textContent = text;
  document.getElementById("banner-keys").textContent = keys;
  banner.hidden = false;
}

function loadSector(i, msg) {
  stopAnim();
  sector = i; stage = GAME.stages[i];
  status = "active"; turn = 0;
  routes = [[STARTS[0]],[STARTS[1]]];
  selected = 0;
  buildAdj(); buildGraph();
  banner.hidden = true;
  setFeedback(msg || ("Sector " + (i+1) + " — " + stage.name +
    ". Select a pulse (1/2), add relay nodes (A–H), then dispatch (Enter). Deadline " + stage.deadline + "."));
  syncDom();
}

function selectRoute(i) {
  if (status !== "active") return;
  selected = i;
  setFeedback("Pulse " + (i === 0 ? "A" : "B") + " selected. Extend it with a linked node.");
  syncDom();
}

function reject(text, code) { setFeedback(text, code); }

function addNode(n) {
  if (status !== "active") return;
  if (!ALL_NODES.includes(n)) return;
  const r = routes[selected];
  const last = r[r.length-1];
  if (isComplete(r, selected)) {
    reject("Pulse " + (selected===0?"A":"B") + " already reached " + GOALS[selected] + "; its route is sealed. Undo to reopen it.", "route_terminal");
    return;
  }
  if (n === STARTS[0] || n === STARTS[1] || (n === GOALS[1-selected])) {
    reject(n + " is not a valid waypoint for this pulse; only relays C–F may sit mid-route.", "route_terminal");
    return;
  }
  if (!(n in adj[last])) {
    reject("No link " + last + "–" + n + ". Pick a node connected to " + last + ".", "route_edge");
    return;
  }
  if (r.includes(n)) {
    reject(n + " is already on this route — nodes cannot repeat.", "route_edge");
    return;
  }
  r.push(n);
  turn++;
  if (isComplete(r, selected)) {
    setFeedback("Pulse " + (selected===0?"A":"B") + " reached " + n + " (Σ " + routeSum(r) + "). " +
      (isComplete(routes[1-selected],1-selected) ? "Both routes ready — press Enter to dispatch." : "Now finish the other pulse."));
  } else {
    setFeedback("Added " + n + " to pulse " + (selected===0?"A":"B") + " (Σ " + routeSum(r) + ").");
  }
  syncDom();
}

function undo() {
  if (status !== "active") return;
  const r = routes[selected];
  if (r.length <= 1) {
    reject("Nothing to undo on pulse " + (selected===0?"A":"B") + ".", "route_terminal");
    return;
  }
  const removed = r.pop();
  setFeedback("Removed " + removed + " from pulse " + (selected===0?"A":"B") + ". Turn unchanged.");
  syncDom();
}

function dispatch() {
  if (status === "cleared") { advance(); return; }
  if (status === "complete") { loadSector(0, "Rematch! Sector 1 — First alignment. Align both pulses again."); return; }
  if (status === "failed") { loadSector(sector); return; }
  if (!isComplete(routes[0],0) || !isComplete(routes[1],1)) {
    reject("Both pulses must reach their targets first: A→G and B→H.", "incomplete_routes");
    return;
  }
  const sa = routeSum(routes[0]), sb = routeSum(routes[1]);
  if (sa !== sb) {
    reject("Arrival mismatch: pulse A takes " + sa + " ticks, pulse B takes " + sb + ". Edit the routes so the sums match.", "arrival_mismatch");
    return;
  }
  if (sa > stage.deadline) {
    reject("Too slow: both pulses take " + sa + " ticks but the deadline is " + stage.deadline + ". Find a faster pair.", "late_arrival");
    return;
  }
  turn++;
  if (sector === GAME.stages.length - 1) {
    status = "complete";
    setFeedback("Perfect synchronization at " + sa + " ticks — all three sectors aligned. You win!", null);
    showBanner("Total internal reflection — victory!",
      "Every pulse pair arrived on the same beat within its deadline. Prism Deadline is complete.",
      "Press Enter to rematch from sector 1 · R replays this sector");
  } else {
    status = "cleared";
    setFeedback("Synchronized arrival at " + sa + " ticks (deadline " + stage.deadline + "). Sector cleared!");
    showBanner("Sector " + (sector+1) + " cleared",
      "Both pulses arrived together at tick " + sa + ".",
      "Press Enter for the next sector · R replays this sector");
  }
  syncDom();
  animatePulses();
}

function advance() {
  if (sector < GAME.stages.length - 1) loadSector(sector + 1);
}

function retry() { loadSector(sector); }

document.getElementById("select-0").addEventListener("click", () => selectRoute(0));
document.getElementById("select-1").addEventListener("click", () => selectRoute(1));
document.getElementById("btn-undo").addEventListener("click", undo);
document.getElementById("btn-dispatch").addEventListener("click", dispatch);
document.getElementById("btn-retry").addEventListener("click", retry);

const nb = document.getElementById("node-buttons");
for (const n of ALL_NODES) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "node-btn";
  b.textContent = n;
  b.addEventListener("click", () => addNode(n));
  nb.appendChild(b);
}

window.addEventListener("keydown", (ev) => {
  if (ev.repeat) { if (handled(ev.key)) ev.preventDefault(); return; }
  const k = ev.key;
  if (k === "1") { ev.preventDefault(); selectRoute(0); return; }
  if (k === "2") { ev.preventDefault(); selectRoute(1); return; }
  if (k === "Backspace") { ev.preventDefault(); undo(); return; }
  if (k === "Enter") { ev.preventDefault(); dispatch(); return; }
  if (k === "r" || k === "R") { ev.preventDefault(); retry(); return; }
  const up = k.length === 1 ? k.toUpperCase() : "";
  if (ALL_NODES.includes(up)) { ev.preventDefault(); addNode(up); return; }
});

function handled(k) {
  return k === "1" || k === "2" || k === "Backspace" || k === "Enter" ||
    k === "r" || k === "R" || ALL_NODES.includes(k.length === 1 ? k.toUpperCase() : "");
}

loadSector(0);