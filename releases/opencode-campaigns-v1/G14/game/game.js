'use strict';
(() => {
  const GAME = {
    id: 'G14', title: 'Night Grid', zh: '长夜电网', mode: 'battery',
    pitch: 'Bank daylight power, buy backup sparingly, and keep every critical service running.',
    rule: 'A sun turn can bank 3 power (cap 6). A fuel unit banks 2. Serve on a demand turn or it counts as missed. Never miss a demand.',
    stages: [
      { name: 'First blackout', days: ['sun', 2, 'sun', 2, 2, 'idle'], initial: { power: 0, fuel: 1, served: 0 }, goal: { served: 3 } },
      { name: 'The overcast shift', days: ['sun', 'idle', 2, 2, 'sun', 3, 1], initial: { power: 1, fuel: 1, served: 0 }, goal: { served: 4 } },
      { name: 'Dawn handover', days: ['idle', 'sun', 3, 2, 'sun', 2, 'idle', 3], initial: { power: 2, fuel: 2, served: 0 }, goal: { served: 4, power: 1 } }
    ]
  };
  const CAP = 6;
  const ACTIONS = [
    { key: 'bank', label: 'Bank sunlight', hint: '+3 power · sunny day · below cap' },
    { key: 'burn', label: 'Burn fuel', hint: '−1 fuel → +2 power · below cap' },
    { key: 'serve', label: 'Serve demand', hint: 'Pay today’s load · +1 served' },
    { key: 'pass', label: 'Wait / pass', hint: 'Let the day pass · never on demand' }
  ];
  const app = document.getElementById('app');
  const observation = document.getElementById('pwb-observation');
  let sector = 0, resources = {}, turn = 0, status = 'active', message = '', code = null, lastAction = '';
  let failKind = null;

  function stage() { return GAME.stages[sector]; }
  function today() { return stage().days[turn]; }
  function isDemand(day) { return typeof day === 'number'; }
  function dayLabel(day) { return isDemand(day) ? 'Load ' + day : day === 'sun' ? 'Sunlight' : 'Quiet grid'; }
  function goalText(goal) { return Object.entries(goal).map(([k, v]) => k + ' ≥ ' + v).join(' · '); }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function availability(action) {
    if (status !== 'active') return { ok: false, reason: 'This sector is finished.' };
    const day = today();
    if (action === 'bank') {
      if (day !== 'sun') return { ok: false, reason: 'Banking needs a sunny day.' };
      if (resources.power >= CAP) return { ok: false, reason: 'Battery is already at the cap of 6.' };
      return { ok: true };
    }
    if (action === 'burn') {
      if (resources.fuel < 1) return { ok: false, reason: 'No fuel left to burn.' };
      if (resources.power >= CAP) return { ok: false, reason: 'Battery is already at the cap of 6.' };
      return { ok: true };
    }
    if (action === 'serve') {
      if (!isDemand(day)) return { ok: false, reason: 'There is no demand to serve today.' };
      if (resources.power < day) return { ok: false, reason: 'Charge ' + resources.power + '/6 — today’s load needs ' + day + '; short by exactly ' + (day - resources.power) + ' power.' };
      return { ok: true };
    }
    return { ok: true };
  }

  function setFeedback(text, rejectCode) {
    message = text;
    code = rejectCode || null;
  }

  function finishDay() {
    if (turn >= stage().days.length) {
      const missed = Object.entries(stage().goal).filter(([k, v]) => resources[k] < v);
      if (missed.length) {
        status = 'failed';
        failKind = missed.some(([k]) => k === 'power') ? 'reserve' : 'target';
        setFeedback((failKind === 'reserve' ? 'Reserve target missed at shift end — not a blackout. Targets (minima): ' + goalText(stage().goal) + '; reached: ' : 'Shift ended short of target: ') + missed.map(([k, v]) => k + ' ' + resources[k] + '/' + v).join(', ') + '. Press R to retry this sector.', 'target_missed');
      } else if (sector === GAME.stages.length - 1) {
        status = 'complete';
        setFeedback('Victory! The whole night grid held until dawn. All three sectors cleared. Press Enter to play again from Sector 1.');
      } else {
        status = 'cleared';
        setFeedback('Sector ' + (sector + 1) + ' cleared — every demand served. Press Enter for the next sector, or R to replay this one.');
      }
    }
  }

  function act(key) {
    if (status !== 'active') {
      setFeedback(status === 'failed' ? (failKind === 'reserve' ? 'Reserve target missed — sector failed, not a blackout. Targets (minima): ' + goalText(stage().goal) + '. Press R to retry.' : failKind === 'target' ? 'Shift target missed — sector failed. Targets (minima): ' + goalText(stage().goal) + '. Press R to retry.' : 'Blackout — sector failed. Press R to retry.') : status === 'complete' ? 'Campaign complete. Press Enter to rematch.' : 'Sector cleared. Press Enter to advance or R to retry.', status === 'failed' ? code : null);
      render();
      return;
    }
    const check = availability(key);
    if (!check.ok) {
      setFeedback('Refused — no day spent (still day ' + (turn + 1) + '): ' + check.reason, 'prerequisite');
      render();
      return;
    }
    const day = today();
    lastAction = key;
    if (key === 'bank') {
      const gained = Math.min(3, CAP - resources.power);
      resources.power += gained;
      setFeedback(gained < 3
        ? 'Day ' + (turn + 1) + ': clipped solar charge +' + gained + ' — not a full +3; cap 6 cut off ' + (3 - gained) + '. Battery full at ' + resources.power + '/6.'
        : 'Day ' + (turn + 1) + ': banked full +3 solar power. Battery at ' + resources.power + '/6.');
    } else if (key === 'burn') {
      resources.fuel -= 1;
      const gained = Math.min(2, CAP - resources.power);
      resources.power += gained;
      setFeedback(gained < 2
        ? 'Day ' + (turn + 1) + ': burned 1 fuel for a clipped +' + gained + ' — cap 6 cut off ' + (2 - gained) + '. Battery full at ' + resources.power + '/6.'
        : 'Day ' + (turn + 1) + ': burned 1 fuel for +2 power. Battery at ' + resources.power + '/6.');
    } else if (key === 'serve') {
      resources.power -= day;
      resources.served += 1;
      setFeedback('Day ' + (turn + 1) + ': served load ' + day + ' (spent ' + day + ' power, battery now ' + resources.power + '/6). Critical service kept online — ' + resources.served + ' served.');
    } else {
      setFeedback('Day ' + (turn + 1) + ': waited on the quiet grid — day spent, battery unchanged at ' + resources.power + '/6.');
    }
    turn += 1;
    if (isDemand(day) && key !== 'serve') {
      status = 'failed';
      failKind = 'blackout';
      setFeedback('Blackout! Day ' + turn + ' was accepted but its demand of ' + day + ' went unserved (battery ' + resources.power + '/6). Press R to retry this sector.', 'missed_demand');
    } else {
      finishDay();
    }
    render();
  }

  function reset(toSector) {
    sector = toSector;
    resources = Object.assign({}, stage().initial);
    turn = 0;
    status = 'active';
    lastAction = '';
    failKind = null;
    setFeedback('Sector ' + (sector + 1) + ' ready: ' + stage().name + '. Choose an action for Day 1 (' + dayLabel(today()) + '). Goal: ' + goalText(stage().goal) + '.');
    render();
  }

  function advance() {
    if (status === 'cleared') reset(sector + 1);
    else if (status === 'complete') reset(0);
    else {
      setFeedback(status === 'failed' ? (failKind === 'reserve' ? 'Reserve target missed — not a blackout. Only retry is available: press R. Targets (minima): ' + goalText(stage().goal) + '.' : failKind === 'target' ? 'Shift target missed. Only retry is available: press R. Targets (minima): ' + goalText(stage().goal) + '.' : 'Blackout — only retry is available after a failure: press R.') : 'Finish the current sector before advancing.', status === 'failed' ? code : null);
      render();
    }
  }

  function scheduleHTML() {
    return stage().days.map((day, i) => {
      const state = i < turn ? 'done' : i === turn && status === 'active' ? 'now' : 'next';
      const icon = isDemand(day) ? '⚡' + day : day === 'sun' ? '☀' : '·';
      return '<li class="day ' + state + ' ' + (isDemand(day) ? 'demand' : day) + '"><span class="dnum">D' + (i + 1) + '</span><span class="dicon">' + icon + '</span><span class="dlabel">' + esc(dayLabel(day)) + '</span></li>';
    }).join('');
  }

  function render() {
    app.dataset.sector = String(sector + 1);
    app.dataset.status = status;
    app.dataset.turn = String(turn);
    const s = stage();
    const pips = Array.from({ length: CAP }, (_, i) => '<span class="pip' + (i < resources.power ? ' lit' : '') + '"></span>').join('');
    const goals = Object.entries(s.goal).map(([k, v]) => '<li class="' + (resources[k] >= v ? 'met' : '') + '">' + esc(k) + ': <b>' + resources[k] + '</b> / ' + v + '</li>').join('');
    const buttons = ACTIONS.map((a, i) => {
      const av = availability(a.key);
      let hint = a.hint;
      if (a.key === 'bank' && status === 'active' && today() === 'sun' && resources.power < CAP) {
        const gain = Math.min(3, CAP - resources.power);
        hint = gain < 3 ? 'Clipped +' + gain + ' only · cap 6 cuts the usual +3' : 'Full +3 power · sunny day · below cap';
      } else if (a.key === 'burn' && status === 'active' && resources.fuel >= 1 && resources.power >= CAP) {
        hint = 'Battery full at 6/6 — refused, no fuel spent';
      } else if (a.key === 'burn' && status === 'active' && resources.fuel >= 1 && resources.power < CAP) {
        const gain = Math.min(2, CAP - resources.power);
        hint = gain < 2 ? '−1 fuel → clipped +' + gain + ' · cap 6' : '−1 fuel → +2 power · below cap';
      } else if (a.key === 'serve' && status === 'active' && isDemand(today())) {
        hint = resources.power >= today()
          ? 'Load ' + today() + ' · charge ' + resources.power + '/6 ready'
          : 'Load ' + today() + ' · charge ' + resources.power + '/6 · short ' + (today() - resources.power);
      }
      return '<button type="button" data-action="' + a.key + '" class="act' + (av.ok ? '' : ' dim') + '"' + (status !== 'active' ? ' disabled' : '') + '><span class="kbd">' + (i + 1) + '</span><span class="alabel">' + a.label + '</span><span class="ahint">' + esc(hint) + '</span></button>';
    }).join('');
    const failedHead = failKind === 'reserve' ? 'Reserve target missed — sector failed' : failKind === 'target' ? 'Shift target missed — sector failed' : 'Blackout — sector failed';
    const failedNote = status === 'failed' ? '<p>' + esc(failKind === 'reserve' ? 'No blackout occurred — every demand was served, but the end-of-shift reserve fell short.' : failKind === 'target' ? 'The shift ended below its numeric target.' : 'An accepted action left today’s demand unserved.') + ' Targets (minima): ' + esc(goalText(s.goal)) + ' · now: ' + Object.keys(s.goal).map(k => k + ' ' + resources[k]).join(', ') + '.</p>' : '';
    const banner = status === 'active' ? '' :
      '<div class="banner ' + status + '">' +
      (status === 'failed' ? '<h2>' + failedHead + '</h2>' + failedNote + '<button type="button" data-cmd="retry">Retry sector (R)</button>' :
       status === 'cleared' ? '<h2>Sector cleared</h2><button type="button" data-cmd="advance">Next sector (Enter)</button><button type="button" data-cmd="retry">Replay (R)</button>' :
       '<h2>Dawn reached — you win!</h2><p>All three sectors cleared.</p><button type="button" data-cmd="advance">Play again (Enter)</button>') +
      '</div>';
    app.innerHTML =
      '<header class="top">' +
        '<div class="brand"><h1>Night Grid <span class="zh">' + GAME.zh + '</span></h1><p class="pitch">' + esc(GAME.pitch) + '</p></div>' +
        '<div class="sectorbox"><span class="tag">Sector ' + (sector + 1) + ' / 3</span><strong>' + esc(s.name) + '</strong><span class="tag">Day ' + Math.min(turn + 1, s.days.length) + ' of ' + s.days.length + ' · turns taken: ' + turn + '</span></div>' +
      '</header>' +
      '<main class="layout">' +
        '<section class="panel schedule"><h2>Shift schedule</h2><ol class="days">' + scheduleHTML() + '</ol><p class="rule">' + esc(GAME.rule) + '</p></section>' +
        '<section class="panel console">' +
          '<div class="gauges">' +
            '<div class="gauge"><h3>Battery <span>' + resources.power + '/6</span></h3><div class="pips">' + pips + '</div></div>' +
            '<div class="gauge small"><h3>Fuel</h3><div class="fuelcells">' + (resources.fuel > 0 ? '▮'.repeat(resources.fuel) : 'empty') + ' <span>' + resources.fuel + '</span></div></div>' +
            '<div class="gauge small"><h3>Served</h3><div class="servednum">' + resources.served + '</div></div>' +
          '</div>' +
          '<div class="todayline' + (isDemand(today()) ? (resources.power >= today() ? ' ready' : ' shortfall') : '') + '">Now: <b>' + esc(dayLabel(today() === undefined ? s.days[s.days.length - 1] : today())) + '</b>' + (isDemand(today()) ? ' — required charge ' + today() + ' · current charge ' + resources.power + '/6 · ' + (resources.power >= today() ? 'ready to serve' : 'short by exactly ' + (today() - resources.power) + ' power') : '') + '</div>' +
          '<div class="actions">' + buttons + '</div>' +
          '<ul class="goals"><li class="ghead">Targets (minima at shift end)</li>' + goals + '</ul>' +
          banner +
        '</section>' +
      '</main>' +
      '<footer class="bottom">' +
        '<p id="feedback" role="status"' + (code ? ' data-code="' + code + '"' : '') + '>' + esc(message) + '</p>' +
        '<p class="controls">Keys: <kbd>1</kbd> bank · <kbd>2</kbd> burn fuel · <kbd>3</kbd> serve · <kbd>4</kbd> pass · <kbd>R</kbd> retry sector · <kbd>Enter</kbd> advance / rematch</p>' +
      '</footer>';
    observation.textContent = JSON.stringify({ resources: { power: resources.power, fuel: resources.fuel, served: resources.served } });
  }

  app.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.action) act(btn.dataset.action);
    else if (btn.dataset.cmd === 'retry') reset(sector);
    else if (btn.dataset.cmd === 'advance') advance();
  });

  document.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === '1' || k === '2' || k === '3' || k === '4') {
      e.preventDefault();
      act(ACTIONS[Number(k) - 1].key);
    } else if (k === 'r' || k === 'R') {
      e.preventDefault();
      reset(sector);
    } else if (k === 'Enter') {
      e.preventDefault();
      advance();
    } else if (k === ' ' || k === 'Backspace' || k.startsWith('Arrow')) {
      e.preventDefault();
    }
  });

  reset(0);
})();
