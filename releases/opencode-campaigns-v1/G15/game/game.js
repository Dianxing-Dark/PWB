"use strict";

const STAGES = [
  {
    name: "Opening order",
    days: ["none", "brass", "none", "cloth", "none", "none"],
    initial: { cloth: 1, brass: 1, panels: 0, gears: 0, kits: 0 },
    goal: { kits: 2 }
  },
  {
    name: "Deadline split",
    days: ["none", "cloth", "none", "brass", "none", "cloth", "none"],
    initial: { cloth: 0, brass: 1, panels: 2, gears: 0, kits: 0 },
    goal: { kits: 2, panels: 2 }
  },
  {
    name: "Museum order",
    days: ["brass", "cloth", "none", "brass", "cloth", "none", "none", "none", "none"],
    initial: { cloth: 1, brass: 0, panels: 0, gears: 1, kits: 0 },
    goal: { kits: 3 }
  }
];

const RES_ORDER = ["cloth", "brass", "panels", "gears", "kits"];
const RES_META = {
  cloth: { label: "Cloth" },
  brass: { label: "Brass" },
  panels: { label: "Panels" },
  gears: { label: "Gears" },
  kits: { label: "Kits" }
};

function gearSvg(hole) {
  let teeth = "";
  for (let a = 0; a < 360; a += 45) {
    teeth += `<rect x="10.9" y="1.8" width="2.2" height="4.4" rx="0.9" transform="rotate(${a} 12 12)"/>`;
  }
  return `<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="12" cy="12" r="5.4"/>${teeth}</g><circle cx="12" cy="12" r="2.2" fill="${hole}"/></svg>`;
}

const ICONS = {
  cloth: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="3" width="14" height="3.4" rx="1.2"/><rect x="5" y="17.6" width="14" height="3.4" rx="1.2"/><rect x="7.4" y="6.4" width="9.2" height="11.2" rx="1"/><g stroke="#f4ecdb" stroke-width="1.1" opacity="0.8"><line x1="8.6" y1="9" x2="15.4" y2="9"/><line x1="8.6" y1="12" x2="15.4" y2="12"/><line x1="8.6" y1="15" x2="15.4" y2="15"/></g></svg>`,
  brass: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 17.5 L8.2 8.5 h7.6 L19 17.5 Z"/><path d="M8.9 10.4 h6.2" stroke="#f4ecdb" stroke-width="1.2" opacity="0.75" fill="none"/><path d="M7.4 14.6 h9.2" stroke="#f4ecdb" stroke-width="1.2" opacity="0.45" fill="none"/></svg>`,
  panels: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="3.5" y="6" width="17" height="12" rx="1.6"/><g stroke="#f4ecdb" stroke-width="1.1" opacity="0.7"><line x1="6.5" y1="9.5" x2="17.5" y2="9.5"/><line x1="6.5" y1="12" x2="14.5" y2="12"/><line x1="6.5" y1="14.5" x2="17.5" y2="14.5"/></g></svg>`,
  gears: gearSvg("#f7f0df"),
  kits: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="3.5" y="8" width="17" height="12" rx="1.6"/><rect x="2.8" y="5.4" width="18.4" height="3.6" rx="1.2"/><rect x="10.9" y="5.4" width="2.2" height="14.6" fill="#f4ecdb" opacity="0.8"/></svg>`,
  pass: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.2"/><path d="M12 7.5 V12 l3.2 2.2" stroke-linecap="round"/></svg>`
};

const ACTIONS = [
  { id: "cut", key: "1", name: "Cut cloth", icon: "cloth", take: { cloth: 1 }, give: { panels: 2 }, effect: "−1 cloth → +2 panels", done: "Cut cloth: −1 cloth, +2 panels." },
  { id: "machine", key: "2", name: "Machine brass", icon: "brass", take: { brass: 1 }, give: { gears: 1 }, effect: "−1 brass → +1 gear", done: "Machined brass: −1 brass, +1 gear." },
  { id: "assemble", key: "3", name: "Assemble kit", icon: "kits", take: { panels: 2, gears: 1 }, give: { kits: 1 }, effect: "−2 panels −1 gear → +1 kit", done: "Assembled a kit: −2 panels, −1 gear, +1 kit." },
  { id: "pass", key: "4", name: "Pass the day", icon: "pass", take: {}, give: {}, effect: "rest · no cost", done: "Passed the day." }
];

const els = {
  app: document.getElementById("app"),
  feedback: document.getElementById("feedback"),
  schedule: document.getElementById("schedule"),
  resources: document.getElementById("resources"),
  goals: document.getElementById("goals"),
  actions: document.getElementById("actions"),
  sectorNum: document.getElementById("sector-num"),
  sectorName: document.getElementById("sector-name"),
  dayNow: document.getElementById("day-now"),
  dayTotal: document.getElementById("day-total"),
  statusPill: document.getElementById("status-pill"),
  turnReadout: document.getElementById("turn-readout"),
  btnRetry: document.getElementById("btn-retry"),
  btnAdvance: document.getElementById("btn-advance"),
  btnRematch: document.getElementById("btn-rematch"),
  victory: document.getElementById("victory"),
  observation: document.getElementById("pwb-observation")
};

const state = { sector: 0, turn: 0, status: "active", resources: {} };
let prevResources = null;

function stage() { return STAGES[state.sector]; }

const resEls = {};
for (const k of RES_ORDER) {
  const card = document.createElement("div");
  card.className = "res-card " + k;
  card.innerHTML = `<span class="res-ic">${ICONS[k]}</span><span class="res-count">0</span><span class="res-label">${RES_META[k].label}</span>`;
  els.resources.appendChild(card);
  resEls[k] = { card: card, count: card.querySelector(".res-count") };
}

const actEls = {};
for (const a of ACTIONS) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "action";
  b.dataset.action = a.id;
  b.innerHTML = `<span class="keycap">${a.key}</span><span class="act-icon">${ICONS[a.icon]}</span><span class="act-body"><span class="act-name">${a.name}</span><span class="act-effect">${a.effect}</span><span class="act-state">Ready</span></span>`;
  b.addEventListener("click", () => { doAction(a.id); b.blur(); });
  els.actions.appendChild(b);
  actEls[a.id] = { btn: b, state: b.querySelector(".act-state") };
}

for (const holder of document.querySelectorAll("[data-icon]")) {
  holder.innerHTML = ICONS[holder.dataset.icon];
}

function setFeedback(msg, code, kind) {
  els.feedback.textContent = msg;
  els.feedback.className = "feedback " + (kind || "info");
  if (code) els.feedback.setAttribute("data-code", code);
  else els.feedback.removeAttribute("data-code");
}

function loadSector(i) {
  state.sector = i;
  state.turn = 0;
  state.status = "active";
  state.resources = Object.assign({}, STAGES[i].initial);
  prevResources = null;
  const s = STAGES[i];
  const goalText = Object.keys(s.goal).map(k => s.goal[k] + " " + RES_META[k].label.toLowerCase()).join(" and ");
  setFeedback("Sector " + (i + 1) + ": " + s.name + ". Deliver " + goalText + " within " + s.days.length + " days. Day 1 — choose an action.", null, "info");
  render();
}

function retry() {
  const i = state.sector;
  loadSector(i);
  setFeedback("Sector " + (i + 1) + " reset — stock restored to the opening delivery. Day 1 of " + STAGES[i].days.length + ". Choose an action.", null, "info");
}

function rejectMessage(a, missing) {
  if (a.id === "assemble") {
    return "Cannot assemble a kit — needs 2 panels and 1 gear; you have " + state.resources.panels + " panels and " + state.resources.gears + " gears. No day spent.";
  }
  const k = missing[0];
  const verb = a.id === "cut" ? "cut cloth" : "machine brass";
  return "Cannot " + verb + " — no " + RES_META[k].label.toLowerCase() + " in stock (needs 1). No day spent.";
}

function doAction(id) {
  if (state.status !== "active") return;
  const a = ACTIONS.find(x => x.id === id);
  const missing = Object.keys(a.take).filter(k => state.resources[k] < a.take[k]);
  if (missing.length) {
    setFeedback(rejectMessage(a, missing), "prerequisite", "error");
    return;
  }
  const dayIdx = state.turn;
  for (const k in a.take) state.resources[k] -= a.take[k];
  for (const k in a.give) state.resources[k] += a.give[k];
  const mark = stage().days[dayIdx];
  let msg = a.done;
  if (mark === "cloth") { state.resources.cloth += 1; msg += " End-of-day shipment: +1 cloth."; }
  else if (mark === "brass") { state.resources.brass += 1; msg += " End-of-day shipment: +1 brass."; }
  state.turn += 1;
  const s = stage();
  if (state.turn >= s.days.length) {
    const unmet = Object.keys(s.goal).filter(k => state.resources[k] < s.goal[k]);
    if (unmet.length) {
      state.status = "failed";
      const detail = unmet.map(k => "needed " + s.goal[k] + " " + RES_META[k].label.toLowerCase() + ", finished with " + state.resources[k]).join("; ");
      setFeedback("Order failed — " + detail + ". Press R to retry this sector.", "target_missed", "error");
    } else if (state.sector === STAGES.length - 1) {
      state.status = "complete";
      setFeedback("All three orders fulfilled — the workshop triumphs! Press Enter to play again.", null, "success");
    } else {
      state.status = "cleared";
      setFeedback("Sector " + (state.sector + 1) + " cleared — order fulfilled! Press Enter for the next sector, or R to replay.", null, "success");
    }
  } else {
    setFeedback(msg + " Day " + (state.turn + 1) + " of " + s.days.length + ".", null, "success");
  }
  render();
}

function onEnter() {
  if (state.status === "cleared") loadSector(state.sector + 1);
  else if (state.status === "complete") loadSector(0);
}

function render() {
  const s = stage();
  els.app.dataset.sector = String(state.sector + 1);
  els.app.dataset.status = state.status;
  els.app.dataset.turn = String(state.turn);
  els.sectorNum.textContent = "Sector " + (state.sector + 1) + " / " + STAGES.length;
  els.sectorName.textContent = s.name;
  els.dayNow.textContent = String(state.status === "active" ? state.turn + 1 : s.days.length);
  els.dayTotal.textContent = String(s.days.length);
  els.turnReadout.textContent = "Turn " + state.turn;

  const pillText = { active: "In progress", failed: "Order failed", cleared: "Sector cleared", complete: "All orders complete" };
  els.statusPill.textContent = pillText[state.status];
  els.statusPill.className = "pill " + state.status;

  els.schedule.textContent = "";
  s.days.forEach((mark, i) => {
    const li = document.createElement("li");
    let cls = "day-chip";
    if (mark === "cloth") cls += " ship-cloth";
    if (mark === "brass") cls += " ship-brass";
    if (i < state.turn) cls += " done";
    else if (i === state.turn && state.status === "active") cls += " current";
    li.className = cls;
    const ship = mark === "none" ? `<span class="ship-none">–</span>` : ICONS[mark];
    li.innerHTML = `<span class="dnum">D${i + 1}</span><span class="dship">${ship}</span>`;
    li.title = "Day " + (i + 1) + (mark === "none" ? ": no delivery" : ": +1 " + mark + " shipment at the end of the day");
    els.schedule.appendChild(li);
  });

  for (const k of RES_ORDER) {
    const v = state.resources[k];
    const r = resEls[k];
    r.count.textContent = String(v);
    r.card.classList.toggle("is-goal", Object.prototype.hasOwnProperty.call(s.goal, k));
    if (prevResources && prevResources[k] !== v) {
      r.card.classList.remove("bump");
      void r.card.offsetWidth;
      r.card.classList.add("bump");
    }
  }
  prevResources = Object.assign({}, state.resources);

  els.goals.textContent = "";
  for (const k of Object.keys(s.goal)) {
    const need = s.goal[k];
    const have = state.resources[k];
    const li = document.createElement("li");
    li.className = have >= need ? "met" : "";
    li.innerHTML = `<span class="g-ic">${ICONS[k]}</span><span class="g-name">${RES_META[k].label}</span><span class="g-val">${have} / ${need}</span>`;
    els.goals.appendChild(li);
  }

  for (const a of ACTIONS) {
    const missing = Object.keys(a.take).filter(k => state.resources[k] < a.take[k]);
    const e = actEls[a.id];
    e.btn.classList.toggle("lacking", missing.length > 0 && state.status === "active");
    e.btn.classList.toggle("locked", state.status !== "active");
    if (state.status !== "active") e.state.textContent = "Order closed";
    else if (missing.length) e.state.textContent = "Needs " + missing.map(k => a.take[k] + " " + RES_META[k].label.toLowerCase()).join(" + ");
    else e.state.textContent = "Ready";
  }

  els.btnAdvance.hidden = state.status !== "cleared";
  els.victory.hidden = state.status !== "complete";

  els.observation.textContent = JSON.stringify({ resources: Object.assign({}, state.resources) });
}

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.repeat) return;
  let handled = true;
  if (e.key === "1") doAction("cut");
  else if (e.key === "2") doAction("machine");
  else if (e.key === "3") doAction("assemble");
  else if (e.key === "4") doAction("pass");
  else if (e.key === "r" || e.key === "R") retry();
  else if (e.key === "Enter") onEnter();
  else handled = false;
  if (handled) e.preventDefault();
});

els.btnRetry.addEventListener("click", () => { retry(); els.btnRetry.blur(); });
els.btnAdvance.addEventListener("click", () => { onEnter(); els.btnAdvance.blur(); });
els.btnRematch.addEventListener("click", () => { onEnter(); els.btnRematch.blur(); });

loadSector(0);
