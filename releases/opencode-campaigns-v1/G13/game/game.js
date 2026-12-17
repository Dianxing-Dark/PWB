(function () {
  "use strict";

  var STAGES = [
    {
      name: "Early picking",
      days: ["rain", "sun", "sun", "rain", "sun", "rain"],
      initial: { fruit: 0, jars: 1, stores: 0 },
      goal: { stores: 4 }
    },
    {
      name: "Wet week",
      days: ["rain", "rain", "sun", "rain", "sun", "rain", "rain"],
      initial: { fruit: 1, jars: 2, stores: 0 },
      goal: { stores: 5 }
    },
    {
      name: "Last harvest",
      days: ["rain", "sun", "rain", "sun", "sun", "rain", "sun", "rain", "rain"],
      initial: { fruit: 2, jars: 2, stores: 0 },
      goal: { stores: 7 }
    }
  ];

  var ACTIONS = [
    { key: "pick", label: "Pick fruit", icon: "🧺", detail: "+2 fresh fruit" },
    { key: "dry", label: "Sun-dry", icon: "☀️", detail: "−2 fruit → +2 stores (sun only)" },
    { key: "jar", label: "Jar preserve", icon: "🫙", detail: "−1 fruit −1 jar → +1 store" },
    { key: "pass", label: "Pass the day", icon: "🌙", detail: "do nothing" }
  ];

  var app = document.getElementById("app");
  var feedbackEl = document.getElementById("feedback");
  var scheduleEl = document.getElementById("schedule");
  var todayEl = document.getElementById("today-card");
  var stocksEl = document.getElementById("stocks");
  var actionsEl = document.getElementById("actions");
  var goalLineEl = document.getElementById("goal-line");
  var goalFillEl = document.getElementById("goal-fill");
  var sectorLabelEl = document.getElementById("sector-label");
  var stageNameEl = document.getElementById("stage-name");
  var dayLabelEl = document.getElementById("day-label");
  var overlayEl = document.getElementById("overlay");
  var overlayTitleEl = document.getElementById("overlay-title");
  var overlayTextEl = document.getElementById("overlay-text");
  var overlayButtonsEl = document.getElementById("overlay-buttons");
  var observationEl = document.getElementById("pwb-observation");

  var state = null;

  function resetSector(index) {
    var stage = STAGES[index];
    state = {
      sector: index,
      turn: 0,
      status: "active",
      resources: {},
      lastAction: null
    };
    Object.keys(stage.initial).forEach(function (k) {
      state.resources[k] = stage.initial[k];
    });
    setFeedback(
      "Sector " + (index + 1) + " — " + stage.name + ". Day 1 is " +
      weatherWord(stage.days[0]) + ". Goal: " + goalText(stage) + "."
    );
    render();
  }

  function stage() { return STAGES[state.sector]; }

  function weatherWord(w) { return w === "sun" ? "sunny ☀️" : "rainy 🌧️"; }

  function goalText(st) {
    return Object.keys(st.goal).map(function (k) {
      return st.goal[k] + " " + k;
    }).join(", ");
  }

  function setFeedback(text, code) {
    feedbackEl.textContent = text;
    if (code) {
      feedbackEl.setAttribute("data-code", code);
      feedbackEl.classList.add("bad");
    } else {
      feedbackEl.removeAttribute("data-code");
      feedbackEl.classList.remove("bad");
    }
  }

  function actionProblem(key) {
    var st = stage();
    var r = state.resources;
    var weather = st.days[state.turn];
    if (key === "dry") {
      if (weather !== "sun") return "The drying racks need sunshine — today is rainy. Drying is refused; no day was spent.";
      if (r.fruit < 2) return "Sun-drying needs at least 2 fresh fruit, but you have " + r.fruit + ". Nothing happened.";
    }
    if (key === "jar") {
      if (r.fruit < 1) return "You need at least 1 fresh fruit to fill a jar. Nothing happened.";
      if (r.jars < 1) return "No empty jars left in the pantry. Nothing happened.";
    }
    return null;
  }

  function doAction(key) {
    if (!state || state.status !== "active") return;
    var problem = actionProblem(key);
    if (problem) {
      setFeedback(problem, "prerequisite");
      render();
      return;
    }
    var st = stage();
    var r = state.resources;
    var weather = st.days[state.turn];
    var msg = "";
    if (key === "pick") {
      r.fruit += 2;
      msg = "You picked 2 fresh fruit.";
    } else if (key === "dry") {
      r.fruit -= 2;
      r.stores += 2;
      msg = "Under the sun you dried 2 fruit into 2 stores.";
    } else if (key === "jar") {
      r.fruit -= 1;
      r.jars -= 1;
      r.stores += 1;
      msg = "You preserved 1 fruit in a jar (+1 store).";
    } else {
      msg = "You let the day pass.";
    }
    if (weather === "rain" && r.fruit > 0) {
      r.fruit -= 1;
      msg += " Rain spoiled 1 unprocessed fruit.";
    }
    state.turn += 1;
    state.lastAction = key;

    if (state.turn >= st.days.length) {
      finishSeason(msg);
    } else {
      setFeedback(msg + " Day " + (state.turn + 1) + " is " + weatherWord(st.days[state.turn]) + ".");
    }
    render();
  }

  function goalsMet() {
    var st = stage();
    return Object.keys(st.goal).every(function (k) {
      return state.resources[k] >= st.goal[k];
    });
  }

  function finishSeason(prefix) {
    var st = stage();
    if (goalsMet()) {
      if (state.sector === STAGES.length - 1) {
        state.status = "complete";
        setFeedback(prefix + " Final tally: " + state.resources.stores + " stores against a goal of " + st.goal.stores + ". The whole orchard is saved — victory!");
      } else {
        state.status = "cleared";
        setFeedback(prefix + " Sector cleared with " + state.resources.stores + " stores (goal " + st.goal.stores + "). Press Enter for the next sector.");
      }
    } else {
      state.status = "failed";
      setFeedback(prefix + " Season over: only " + state.resources.stores + " stores, but " + goalText(st) + " were required. Press R to retry this sector.", "target_missed");
    }
  }

  function advance() {
    if (!state) return;
    if (state.status === "cleared") {
      resetSector(state.sector + 1);
    } else if (state.status === "complete") {
      resetSector(0);
    }
  }

  function retry() {
    if (!state) return;
    resetSector(state.sector);
  }

  function renderSchedule() {
    var st = stage();
    scheduleEl.textContent = "";
    st.days.forEach(function (w, i) {
      var li = document.createElement("li");
      li.className = "day-chip " + w;
      if (i < state.turn) li.classList.add("past");
      if (i === state.turn && state.status === "active") li.classList.add("current");
      var num = document.createElement("span");
      num.className = "day-num";
      num.textContent = String(i + 1);
      var icon = document.createElement("span");
      icon.className = "day-icon";
      icon.textContent = w === "sun" ? "☀️" : "🌧️";
      var word = document.createElement("span");
      word.className = "day-word";
      word.textContent = w;
      li.appendChild(num);
      li.appendChild(icon);
      li.appendChild(word);
      scheduleEl.appendChild(li);
    });
  }

  function renderToday() {
    var st = stage();
    todayEl.textContent = "";
    var done = state.turn >= st.days.length;
    var weather = done ? null : st.days[state.turn];
    var big = document.createElement("div");
    big.className = "today-weather " + (weather || "over");
    big.textContent = done ? "🏁 Season finished" : (weather === "sun" ? "☀️ Sunny day" : "🌧️ Rainy day");
    var note = document.createElement("p");
    note.className = "today-note";
    note.textContent = done
      ? "All days are spent. Check the result below."
      : (weather === "sun"
        ? "Racks are open: sun-dry 2 fruit into 2 stores, or keep picking."
        : "Drying is impossible today. After any action, rain spoils 1 fresh fruit.");
    todayEl.appendChild(big);
    todayEl.appendChild(note);
  }

  function renderStocks() {
    var r = state.resources;
    stocksEl.textContent = "";
    [
      { k: "fruit", icon: "🍎", label: "Fresh fruit", note: "spoils in rain" },
      { k: "jars", icon: "🫙", label: "Empty jars", note: "one use each" },
      { k: "stores", icon: "📦", label: "Stores", note: "safe & counted" }
    ].forEach(function (row) {
      var card = document.createElement("div");
      card.className = "stock-card stock-" + row.k;
      var icon = document.createElement("span");
      icon.className = "stock-icon";
      icon.textContent = row.icon;
      var val = document.createElement("strong");
      val.className = "stock-value";
      val.textContent = String(r[row.k]);
      var lab = document.createElement("span");
      lab.className = "stock-label";
      lab.textContent = row.label;
      var note = document.createElement("em");
      note.className = "stock-note";
      note.textContent = row.note;
      card.appendChild(icon);
      card.appendChild(val);
      card.appendChild(lab);
      card.appendChild(note);
      stocksEl.appendChild(card);
    });
  }

  function renderActions() {
    actionsEl.textContent = "";
    ACTIONS.forEach(function (a, i) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "action-btn";
      var problem = state.status === "active" ? actionProblem(a.key) : "The season is over.";
      if (problem) btn.classList.add("unavailable");
      btn.setAttribute("aria-disabled", problem ? "true" : "false");
      var keycap = document.createElement("kbd");
      keycap.textContent = String(i + 1);
      var icon = document.createElement("span");
      icon.className = "action-icon";
      icon.textContent = a.icon;
      var name = document.createElement("span");
      name.className = "action-name";
      name.textContent = a.label;
      var detail = document.createElement("span");
      detail.className = "action-detail";
      detail.textContent = a.detail;
      btn.appendChild(keycap);
      btn.appendChild(icon);
      btn.appendChild(name);
      btn.appendChild(detail);
      btn.addEventListener("click", function () { doAction(a.key); });
      actionsEl.appendChild(btn);
    });
  }

  function renderGoal() {
    var st = stage();
    var need = st.goal.stores;
    var have = state.resources.stores;
    goalLineEl.textContent = have + " / " + need + " stores by the end of day " + st.days.length;
    goalFillEl.style.width = Math.min(100, Math.round((have / need) * 100)) + "%";
    goalFillEl.classList.toggle("met", have >= need);
  }

  function renderOverlay() {
    overlayButtonsEl.textContent = "";
    if (state.status === "active") {
      overlayEl.classList.add("hidden");
      return;
    }
    overlayEl.classList.remove("hidden");
    var buttons = [];
    if (state.status === "failed") {
      overlayTitleEl.textContent = "Harvest fell short";
      overlayTextEl.textContent = "You stored " + state.resources.stores + " but needed " + stage().goal.stores + ". Only a retry can change this sector.";
      buttons.push({ label: "Retry sector (R)", fn: retry });
    } else if (state.status === "cleared") {
      overlayTitleEl.textContent = "Sector cleared! 🎉";
      overlayTextEl.textContent = stage().name + " is safely stored (" + state.resources.stores + " stores). The next wind is blowing.";
      buttons.push({ label: "Next sector (Enter)", fn: advance });
      buttons.push({ label: "Replay sector (R)", fn: retry });
    } else {
      overlayTitleEl.textContent = "🏆 Four Winds Orchard saved!";
      overlayTextEl.textContent = "All three harvests are preserved — " + state.resources.stores + " stores in the final season. Victory! Press Enter to play again from sector 1.";
      buttons.push({ label: "Play again (Enter)", fn: advance });
      buttons.push({ label: "Replay sector (R)", fn: retry });
    }
    buttons.forEach(function (b) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "overlay-btn";
      btn.textContent = b.label;
      btn.addEventListener("click", b.fn);
      overlayButtonsEl.appendChild(btn);
    });
  }

  function renderObservation() {
    var snapshot = { resources: {} };
    Object.keys(stage().initial).forEach(function (k) {
      snapshot.resources[k] = state.resources[k];
    });
    observationEl.textContent = JSON.stringify(snapshot);
  }

  function render() {
    app.setAttribute("data-sector", String(state.sector + 1));
    app.setAttribute("data-status", state.status);
    app.setAttribute("data-turn", String(state.turn));
    sectorLabelEl.textContent = "Sector " + (state.sector + 1) + " / " + STAGES.length;
    stageNameEl.textContent = stage().name;
    var total = stage().days.length;
    dayLabelEl.textContent = state.turn >= total
      ? "Season over · " + total + " days"
      : "Day " + (state.turn + 1) + " of " + total;
    renderSchedule();
    renderToday();
    renderStocks();
    renderActions();
    renderGoal();
    renderOverlay();
    renderObservation();
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.repeat) {
      if (["1", "2", "3", "4", "r", "R", "Enter"].indexOf(ev.key) !== -1) ev.preventDefault();
      return;
    }
    var k = ev.key;
    if (k === "1" || k === "2" || k === "3" || k === "4") {
      ev.preventDefault();
      doAction(ACTIONS[Number(k) - 1].key);
    } else if (k === "r" || k === "R") {
      ev.preventDefault();
      retry();
    } else if (k === "Enter") {
      ev.preventDefault();
      advance();
    } else if (k === "Backspace" || k === " " || k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight") {
      ev.preventDefault();
    }
  });

  resetSector(0);
})();
