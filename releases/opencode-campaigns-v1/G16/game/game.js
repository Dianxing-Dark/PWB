(function () {
  'use strict';

  var STAGES = [
      { name: 'Market opening', days: [2, 3, 7, 3, 4, 6], initial: { cash: 6, copper: 0, contracts: 0 }, goal: { cash: 14, contracts: 1 }, windows: [3, 5] },
      { name: 'Split orders', days: [7, 2, 4, 9, 1, 3, 6, 8], initial: { cash: 5, copper: 1, contracts: 0 }, goal: { cash: 17, contracts: 2 }, windows: [4, 7] },
      { name: 'Closing auction', days: [3, 4, 8, 9, 2, 2, 8, 2, 3, 9], initial: { cash: 9, copper: 0, contracts: 0 }, goal: { cash: 22, contracts: 2 }, windows: [4, 9] }
  ];

  var GAME = null;
  var LABEL = { cash: 'Cash', copper: 'Copper', contracts: 'Contracts' };
  var UNIT = { cash: 'credits', copper: 'ingots in warehouse', contracts: 'orders signed' };
  var app = document.getElementById('app');
  var feedback = document.getElementById('feedback');
  var observation = document.getElementById('pwb-observation');
  var elCalendar = document.getElementById('calendar');
  var elStats = document.getElementById('stats');
  var elActions = document.getElementById('actions');
  var btnRetry = document.getElementById('btnRetry');
  var btnNext = document.getElementById('btnNext');
  var S = null;
  var ready = false;

  function valid(d) {
    return !!(d && d.family === 'operations' && d.mode === 'market' &&
      Array.isArray(d.stages) && d.stages.length === 3 &&
      d.stages.every(function (s) {
        return s && Array.isArray(s.days) && s.days.length > 0 &&
          s.initial && typeof s.initial.cash === 'number' &&
          typeof s.initial.copper === 'number' && typeof s.initial.contracts === 'number' &&
          s.goal && Array.isArray(s.windows);
      }));
  }

  function fallback() {
    return { id: 'G16', family: 'operations', mode: 'market', title: 'Copper Market', stages: STAGES };
  }

  function stage() { return GAME.stages[S.sector - 1]; }
  function totalDays() { return stage().days.length; }
  function isWindow(i) { return stage().windows.indexOf(i) >= 0; }
  function quoteAt(i) { return stage().days[i]; }

  function reset(sector) {
    var st = GAME.stages[sector - 1];
    S = { sector: sector, day: 0, status: 'active', res: {}, log: [], note: '', code: '' };
    Object.keys(st.initial).forEach(function (k) { S.res[k] = st.initial[k]; });
    say('Sector ' + sector + ' · ' + st.name + ' ready. Day 1 quote is ' + st.days[0] + '. Choose an action with keys 1–4.', '');
    render();
    app.classList.remove('booting');
    ready = true;
  }

  function say(text, code) { S.note = text; S.code = code || ''; }

  function reject(text, code) { say(text, code); render(); }

  function act(kind) {
    if (!ready || !S || S.status !== 'active') { return; }
    if (kind !== 'buy' && kind !== 'sell' && kind !== 'fill' && kind !== 'pass') { return; }
    var st = stage(), i = S.day, q = quoteAt(i), r = S.res, label = '';
    if (kind === 'buy') {
      if (r.cash < q) { reject('Cannot buy: today costs ' + q + ' but you hold only ' + r.cash + ' cash. Sell, fill an order or pass instead.', 'prerequisite'); return; }
      r.cash -= q; r.copper += 1;
      label = 'Bought 1 copper at ' + q + ' (−' + q + ' cash).';
    } else if (kind === 'sell') {
      if (r.copper < 1) { reject('Cannot sell: your warehouse is empty. Buy copper first or pass the day.', 'prerequisite'); return; }
      r.copper -= 1; r.cash += q;
      label = 'Sold 1 copper at ' + q + ' (+' + q + ' cash).';
    } else if (kind === 'fill') {
      if (!isWindow(i)) { reject('No contract window today. Orders can only be filled on ★ days (' + st.windows.map(function (w) { return 'day ' + (w + 1); }).join(', ') + ').', 'prerequisite'); return; }
      if (r.copper < 2) { reject('Order needs 2 copper but you hold ' + r.copper + '. Stock up before this window closes.', 'prerequisite'); return; }
      r.copper -= 2; r.cash += 10; r.contracts += 1;
      label = 'Filled a forward order: −2 copper, +10 cash, +1 contract.';
    } else {
      label = 'Passed day ' + (i + 1) + '; holdings unchanged.';
    }
    S.log[i] = kind;
    S.day += 1;
    finish(label);
  }

  function finish(label) {
    var st = stage();
    if (S.day >= totalDays()) {
      var missing = Object.keys(st.goal).filter(function (k) { return S.res[k] < st.goal[k]; });
      if (missing.length) {
        S.status = 'failed';
        say('Season closed short of target — ' + missing.map(function (k) { return LABEL[k] + ' ' + S.res[k] + ' / ' + st.goal[k]; }).join(', ') + '. Press R to retry this sector.', 'target_missed');
      } else if (S.sector === GAME.stages.length) {
        S.status = 'complete';
        say('VICTORY! All three sectors cleared. Final ledger: ' + S.res.cash + ' cash, ' + S.res.contracts + ' contracts. Press Enter to play again from sector 1.', '');
      } else {
        S.status = 'cleared';
        say('Sector ' + S.sector + ' cleared with ' + S.res.cash + ' cash and ' + S.res.contracts + ' contracts. Press Enter for sector ' + (S.sector + 1) + ', or R to replay.', '');
      }
    } else {
      var nxt = S.day;
      say(label + ' Day ' + (nxt + 1) + ' quote ' + quoteAt(nxt) + (isWindow(nxt) ? ' — ★ contract window open.' : '.'), '');
    }
    render();
  }

  function advance() {
    if (!ready || !S) { return; }
    if (S.status === 'cleared') { reset(S.sector + 1); }
    else if (S.status === 'complete') { reset(1); }
  }

  function options() {
    var q = quoteAt(Math.min(S.day, totalDays() - 1)), r = S.res, live = S.status === 'active';
    var win = live && isWindow(S.day);
    return [
      { key: '1', kind: 'buy', name: 'Buy copper', detail: '−' + q + ' cash · +1 copper', ok: live && r.cash >= q },
      { key: '2', kind: 'sell', name: 'Sell copper', detail: '+' + q + ' cash · −1 copper', ok: live && r.copper >= 1 },
      { key: '3', kind: 'fill', name: 'Fill order', detail: '−2 copper · +10 cash · +1 contract', ok: win && r.copper >= 2 },
      { key: '4', kind: 'pass', name: 'Pass day', detail: 'no trade, day advances', ok: live }
    ];
  }

  function render() {
    var st = stage(), n = totalDays(), cur = Math.min(S.day, n - 1);
    app.className = 'live ' + S.status;
    app.setAttribute('data-sector', String(S.sector));
    app.setAttribute('data-status', S.status);
    app.setAttribute('data-turn', String(S.day));
    document.getElementById('sectorNum').textContent = String(S.sector);
    document.getElementById('sectorName').textContent = st.name;
    document.getElementById('dayNow').textContent = String(S.status === 'active' ? S.day + 1 : n);
    document.getElementById('dayTotal').textContent = String(n);
    document.getElementById('quoteNow').textContent = String(quoteAt(cur));

    var dots = '';
    for (var s = 1; s <= GAME.stages.length; s++) {
      var cls = s < S.sector ? 'dot done' : (s === S.sector ? 'dot now' : 'dot');
      dots += '<span class="' + cls + '">' + s + '</span>';
    }
    document.getElementById('sectorDots').innerHTML = dots;

    var max = Math.max.apply(null, st.days), html = '';
    for (var i = 0; i < n; i++) {
      var state = i < S.day ? 'past' : (i === S.day && S.status === 'active' ? 'today' : 'future');
      var star = isWindow(i);
      var h = Math.round(18 + (st.days[i] / max) * 52);
      html += '<div class="day ' + state + (star ? ' starred' : '') + '">' +
        '<div class="dnum">D' + (i + 1) + '</div>' +
        '<div class="barwrap"><div class="bar" style="height:' + h + 'px"><span>' + st.days[i] + '</span></div></div>' +
        '<div class="dstar">' + (star ? '★' : '·') + '</div>' +
        '<div class="dact">' + (S.log[i] ? tag(S.log[i]) : (state === 'today' ? 'now' : '')) + '</div>' +
        '</div>';
    }
    elCalendar.innerHTML = html;

    var sh = '';
    Object.keys(st.initial).forEach(function (k) {
      var goal = st.goal[k], has = typeof goal === 'number';
      var met = has && S.res[k] >= goal;
      var pct = has ? Math.max(4, Math.min(100, Math.round(S.res[k] / goal * 100))) : 0;
      sh += '<div class="stat' + (met ? ' met' : '') + '">' +
        '<div class="srow"><span class="sname">' + LABEL[k] + '</span>' +
        '<span class="sval">' + S.res[k] + (has ? ' <em>/ ' + goal + '</em>' : '') + '</span></div>' +
        (has ? '<div class="track"><div class="fill" style="width:' + pct + '%"></div></div>' : '<div class="sub">' + UNIT[k] + '</div>') +
        '</div>';
    });
    elStats.innerHTML = sh + banner();

    elActions.innerHTML = options().map(function (o) {
      return '<button type="button" class="act' + (o.ok ? '' : ' off') + '" data-kind="' + o.kind + '">' +
        '<span class="kbd">' + o.key + '</span><span class="atext"><b>' + o.name + '</b><i>' + o.detail + '</i></span></button>';
    }).join('');

    feedback.textContent = S.note;
    if (S.code) { feedback.setAttribute('data-code', S.code); } else { feedback.removeAttribute('data-code'); }
    feedback.className = 'fb ' + S.status;
    btnNext.disabled = !(S.status === 'cleared' || S.status === 'complete');
    btnNext.textContent = S.status === 'complete' ? 'Enter · Play again' : 'Enter · Next sector';
    observation.textContent = JSON.stringify({ resources: { cash: S.res.cash, copper: S.res.copper, contracts: S.res.contracts } });
  }

  function banner() {
    if (S.status === 'active') { return ''; }
    var st = stage();
    if (S.status === 'failed') {
      return '<div class="banner fail"><b>Season missed</b><span>' + Object.keys(st.goal).map(function (k) {
        return LABEL[k] + ' ' + S.res[k] + ' of ' + st.goal[k];
      }).join(' · ') + '</span><em>R retries this sector</em></div>';
    }
    if (S.status === 'cleared') {
      return '<div class="banner clear"><b>Sector cleared</b><span>Targets met on day ' + totalDays() + '</span><em>Enter → sector ' + (S.sector + 1) + '</em></div>';
    }
    return '<div class="banner win"><b>★ Market champion ★</b><span>All three sectors cleared</span><em>Enter plays again from sector 1</em></div>';
  }

  function tag(kind) {
    return { buy: 'BUY', sell: 'SELL', fill: 'ORDER', pass: 'PASS' }[kind] || '';
  }

  document.addEventListener('keydown', function (e) {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) { return; }
    var k = e.key;
    if (!ready) {
      if (k === '1' || k === '2' || k === '3' || k === '4' || k === 'r' || k === 'R' ||
        k === 'Enter' || k === ' ' || k === 'Spacebar' || k === 'Backspace' || k.indexOf('Arrow') === 0) {
        e.preventDefault();
      }
      return;
    }
    if (k === '1' || k === '2' || k === '3' || k === '4') {
      e.preventDefault();
      act(['buy', 'sell', 'fill', 'pass'][Number(k) - 1]);
    } else if (k === 'r' || k === 'R') {
      e.preventDefault(); reset(S.sector);
    } else if (k === 'Enter') {
      e.preventDefault(); advance();
    } else if (k === ' ' || k === 'Spacebar' || k === 'Backspace' || k.indexOf('Arrow') === 0) {
      e.preventDefault();
    }
  });

  elActions.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.act') : null;
    if (b) { act(b.getAttribute('data-kind')); }
  });
  btnRetry.addEventListener('click', function () { if (ready && S) { reset(S.sector); } });
  btnNext.addEventListener('click', advance);

  function boot(data) {
    GAME = valid(data) ? data : fallback();
    reset(1);
  }

  function start() {
    if (typeof fetch === 'function') {
      fetch('game.json').then(function (r) { return r.ok ? r.json() : null; }).then(boot, function () { boot(null); });
    } else {
      boot(null);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
