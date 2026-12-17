import { isDeepStrictEqual } from 'node:util';
import { performance } from 'node:perf_hooks';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { advance, initial, moves, nodeIds, shiftOptions } from '../campaign/engine.mjs';
import { byId } from '../campaign/games.mjs';
import { fixtures } from './campaign-fixtures.mjs';
import { assertGeneratedView, readGeneratedView, restrictCampaignNetwork } from './campaign-observation.mjs';
import { assertProbeStep,ruleProbes } from './campaign-rubric-probes.mjs';

const keys = { up: 'ArrowUp', right: 'ArrowRight', down: 'ArrowDown', left: 'ArrowLeft',
  wait: 'Space', pulse: 'e', route1: '1', route2: '2', undo: 'Backspace', dispatch: 'Enter' };
const kinds = ['normal', 'primary', 'secondary'];
const timeout = 8000;
const ms = start => Math.round(performance.now() - start);
const matches = (events, code) => events.some(e => e.type === code || e.code === code);

async function bounded(operation, label) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}.`)), timeout);
    })]);
  } finally { clearTimeout(timer); }
}

class Mismatch extends Error {
  constructor(message, detail) { super(message); this.detail = detail; }
}
function check(condition, message, detail) {
  if (!condition) throw new Mismatch(message, detail);
}

function plan(game) {
  const sectors = game.stages.map((_, i) => fixtures(game, i));
  const make = (level, from, action) => {
    const key = game.family === 'operations'
      ? String(1 + shiftOptions(game.mode, level, from).findIndex(option => option.id === action))
      : keys[action] ?? action.toLowerCase();
    const { state, events } = advance(game, level, from, action);
    return { action, key, state, events };
  };
  const compile = (level, actions, base = initial(game, level)) => {
    if (!actions?.length) throw new Error(`Missing fixture: ${level.name}`);
    let from = base;
    return actions.map(action => {
      const step = make(level, from, action);
      from = step.state;
      return step;
    });
  };
  for (const sector of sectors) {
    sector.start = initial(game, sector.level);
    sector.route = compile(sector.level, sector.win);
    if (sector.route.at(-1).state.status !== 'cleared') throw new Error('Invalid clear fixture.');
  }
  const { level, start, loss, negative, positive, route } = sectors[0];
  const primary = compile(level, loss);
  if (!matches(primary.at(-1).events, negative) || primary.at(-1).state.status === 'cleared' ||
      !route.some(step => matches(step.events, positive))) throw new Error('Invalid rule fixture.');

  // Find a different refusal on the normal route, then resume in place rather than retry.
  // The alternative is exactly the next effective action from the same visible state.
  for (const [index, next] of route.entries()) {
    const from = route[index - 1]?.state ?? start;
    let code, candidates;
    if (level.map) {
      code = 'terrain';
      candidates = Object.entries(moves).filter(([, [dx, dy]]) => {
        const x = from.at % level.width + dx, y = Math.floor(from.at / level.width) + dy;
        return x >= 0 && x < level.width && y >= 0 && y < level.height && level.cells[y * level.width + x] === '#';
      }).map(([action]) => action);
    } else if (game.family === 'network') {
      code = 'route_edge';
      candidates = nodeIds;
    } else {
      code = 'prerequisite';
      candidates = shiftOptions(game.mode, level, from).filter(o => !o.enabled).map(o => o.id);
    }
    if (code === negative || next.state.turn <= from.turn) continue;
    for (const action of candidates) {
      const blocked = make(level, from, action);
      if (!matches(blocked.events, code) || !blocked.state.message || blocked.state.message === from.message ||
          !isDeepStrictEqual({ ...blocked.state, message: from.message }, from)) continue;
      const resumed = make(level, blocked.state, next.action);
      if (!isDeepStrictEqual(resumed.state, next.state)) continue;
      return { sectors, primary, negative, secondary: { index, code, blocked, resumed },
        rubric:ruleProbes(game).map(probe=>({probe,route:compile(sectors[probe.sector].level,probe.actions)})) };
    }
  }
  throw new Error('No independent, recoverable secondary deviation found.');
}

// Public UI only: a DOM read, not an engine hook or a synthetic input. The markup
// fingerprint additionally detects stale board/controls on retries and rematches.
function readView() {
  const app = document.querySelector('#app');
  if (!app) return null;
  const one = selector => app.querySelector(selector);
  const all = selector => [...app.querySelectorAll(selector)];
  const text = selector => one(selector)?.textContent.trim() ?? null;
  const tiles = all('.grid .tile');
  const indexes = name => tiles.flatMap((tile, i) => tile.classList.contains(name) ? [i] : []);
  return {
    title: text('h1'), sector: app.dataset.sector ?? null, status: app.dataset.status ?? null,
    turn: app.dataset.turn === undefined ? null : Number(app.dataset.turn),
    heading: text('#sector-title'), feedback: text('#feedback'),
    progress: all('.progress span').map(el => el.className),
    retry: Boolean(one('[data-action="retry"]')), next: text('[data-action="advance"]'),
    stats: all('#playfield .stats > span').map(el => el.textContent.trim()),
    grid: tiles.length ? { size: tiles.length, avatar: indexes('avatar'), crates: indexes('crate'),
      holes: indexes('hole'), enemies: indexes('enemy'), escorts: indexes('escort') } : null,
    network: one('.network') ? { lines: ['.line-one', '.line-two'].map(selector => text(selector)?.split(' / ').at(-1)),
      segments: ['.route.one', '.route.two'].map(selector => all(selector).length),
      selected: one('[aria-pressed="true"]')?.dataset.action ?? null } : null,
    operations: one('.calendar') ? { current: text('.calendar [aria-current] small'),
      past: all('.calendar .past').length,
      unavailable: all('#controls button:disabled').map(button => button.dataset.action) } : null,
    board: [one('#playfield')?.innerHTML ?? null, one('#controls')?.innerHTML ?? null],
  };
}

function expectedView(game, sector, level, s) {
  const total = game.stages.length;
  const done = s.status === 'cleared';
  const complete = done && sector === total;
  const active = s.status === 'active';
  const expected = { title: game.title, sector: String(sector), status: complete ? 'complete' : s.status,
    turn: s.turn, heading: `${String(sector).padStart(2, '0')} · ${level.name}`,
    feedback: complete ? `Campaign complete. All ${total} sectors cleared.` : s.message || 'Awaiting your action.',
    progress: game.stages.map((_, i) => i < sector - 1 || (i === sector - 1 && done) ? 'done' : i === sector - 1 ? 'current' : ''),
    retry: true, next: done ? complete ? 'Restart campaign' : 'Next sector →' : null };
  if (level.map) {
    const stats = [`${s.turn} turns`];
    if (level.crates.length) stats.push(`${s.crates.filter((at, i) => at === level.dock[level.cells[level.crates[i]]]).length} / ${level.crates.length} docked`);
    if (level.markers.length) stats.push(`${s.markers.length} / ${level.markers.length} markers`);
    if (game.mode === 'charge') stats.push(`${s.charge} / ${level.charge} light`);
    if (game.mode === 'pulse') stats.push(`gate next: ${(s.turn + 1) % 2 ? 'CLOSED' : 'OPEN'}`);
    if (game.mode === 'tide') stats.push(`next tide: ${(s.turn + 1) % 4 < 2 ? 'LOW' : 'HIGH'}`);
    if (game.mode === 'decoy') stats.push(`${s.pulses} pulses`, `${s.stun} jam turns left`);
    if (game.mode === 'escort') stats.push(`gardener: ${s.recruited ? 'FOLLOWING' : 'UNRESCUED'}`);
    const escortShown = s.escort >= 0 && s.escort !== s.at;
    return { ...expected, stats, grid: { size: level.cells.length, avatar: [s.at],
      crates: [...s.crates].sort((a, b) => a - b), holes: [...s.collapsed].sort((a, b) => a - b),
      enemies: s.enemy >= 0 && !(escortShown && s.enemy === s.escort) ? [s.enemy] : [],
      escorts: escortShown ? [s.escort] : [] } };
  }
  if (game.family === 'network') return { ...expected, network: {
    lines: s.routes.map(route => route.join('→')), segments: s.routes.map(route => route.length - 1),
    selected: active ? `route${s.selected + 1}` : null } };
  return { ...expected, stats: Object.entries(s.resources).map(([key, value]) => `${value} ${key}`),
    operations: { current: s.turn < level.days.length ? String(s.turn + 1) : null, past: s.turn,
      unavailable: active ? shiftOptions(game.mode, level, s).filter(o => !o.enabled).map(o => o.id) : [] } };
}

/** Qualify the local reference for a campaign id/definition, using an owned Playwright page. */
export async function qualifyCampaign({ browser, url, game, out, durationMs = 600000, targetCycles = 10, generated = false }) {
  const supplied = typeof game === 'string' ? game : game?.id;
  const id = typeof supplied === 'string' ? supplied : null;
  const gate = Object.fromEntries(['entry', 'primary', 'normal', 'secondary'].map(k => [k, { status: 'unknown' }]));
  const durability = { status: 'unknown', elapsedMs: 0, samePage: false, targetCycles: Number.isSafeInteger(targetCycles) ? targetCycles : null,
    normal: 0, primary: 0, secondary: 0 };
  const evidence = {}, choices = {}, transitions = [], issues = [];
  const result = { game: id, status: 'unknown', gate, durability, evidence, choices, transitions, issues };
  if(generated) gate.supplemental={status:'unknown',probes:[]};
  const trace = { clock: 'real', input: 'native keyboard', durationMs, gateSteps: {}, laps: [], browser: [], navigations: [],
    timing: 'inputElapsedMs sums real key-to-DOM observation windows; excludes screenshots and examines timing alongside actions and turns.' };
  let page, folder, phase = 'setup', started, measuredDocument, documentNumber = 0, dead = false;
  let reference, routePlan, current, currentLap;
  const baselines = [];
  const pairedStarts = {};
  let normalSteps = [];

  function issue(error, at = phase) {
    issues.push({ phase: at, message: error instanceof Error ? error.message : String(error),
      ...(error.detail ? { detail: error.detail } : {}) });
  }

  function healthy() {
    const fault = trace.browser.find(event => event.event === 'pageerror');
    if (fault) throw new Mismatch('Uncaught error in campaign page.', fault);
    if (dead || page.isClosed()) throw new Error('The campaign page closed or crashed.');
  }

  async function inspect(index, state, doc, events) {
    healthy();
    check(documentNumber === doc, 'Unexpected main-frame navigation.');
    if(generated){
      const view=await bounded(readGeneratedView(page),'read generated campaign observation');
      healthy(); check(documentNumber === doc, 'Unexpected main-frame navigation.');
      try {assertGeneratedView(reference,view,index+1,state,events);}
      catch(e){throw new Mismatch(e.message,{sector:index+1,actual:view});}
      current={...view,feedback:view.message,turn:Number(view.turn)};
      return current;
    }
    const actual = await bounded(page.evaluate(readView), 'read campaign UI');
    healthy();
    check(documentNumber === doc, 'Unexpected main-frame navigation.');
    const expected = expectedView(reference, index + 1, routePlan.sectors[index].level, state);
    for (const [field, value] of Object.entries(expected)) {
      check(isDeepStrictEqual(actual?.[field], value), `Sector ${index + 1}: unexpected ${field}.`,
        { field, expected: value, actual: actual?.[field] ?? null });
    }
    if (state.status === 'active' && state.turn === 0 && !state.message) {
      baselines[index] ??= actual.board;
      check(isDeepStrictEqual(actual.board, baselines[index]), `Sector ${index + 1}: initial board/controls changed.`);
    }
    current = actual;
    return actual;
  }

  async function capture(name) {
    const path = join(folder, `${name}.png`);
    await page.screenshot({ path, fullPage: true, timeout:30000 });
    evidence[name] = relative(out, path);
  }

  async function optionalCapture(name) {
    try { await capture(name); } catch (error) { issue(error, `evidence.${name}`); }
  }

  async function openCase() {
    const previous = documentNumber;
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
    if (!response?.ok()) throw new Error(`Cannot open campaign (HTTP ${response?.status() ?? 'unavailable'}).`);
    const doc = documentNumber;
    check(doc === previous + 1, 'Expected one main-frame navigation per opening.');
    if(generated){
      try {await page.waitForFunction(()=>{
        const el=document.querySelector('#pwb-observation[type="application/json"]');
        try {return Object.keys(JSON.parse(el?.textContent??'{}')??{}).length>0;}
        catch{return false;}
      },null,{timeout:4000});}
      catch{throw new Mismatch('Missing required read-only gameplay observation element.');}
    }
    await inspect(0, routePlan.sectors[0].start, doc);
    return doc;
  }

  async function input(index, expected, doc, steps) {
    const { key, action, state, events = [] } = expected;
    const record = { sector: index + 1, key, action, expectedEvents: events };
    steps?.push(record);
    if (currentLap) {
      currentLap.lastInput = { sector: index + 1, key, action };
      currentLap.inputs++;
    }
    const start = performance.now();
    await bounded(page.keyboard.press(key), `native key ${key}`);
    const view = await inspect(index, state, doc, events);
    const { board, ...observed } = view;
    const sample = { ...record, elapsedMs: ms(start), observed };
    Object.assign(record, sample);
    return sample;
  }

  async function lap(kind, doc, isGate = false) {
    const { sectors, primary, negative, secondary } = routePlan;
    const steps = isGate ? trace.gateSteps[kind] = [] : null;
    const summary = currentLap ?? gate[kind];
    summary.cleared = 0;
    const transition = (index, action, key) => input(index, { action, key, state: sectors[index].start }, doc, steps);
    await inspect(0, sectors[0].start, doc);
    if (kind === 'primary') {
      const first = current;
      pairedStarts.primary ??= first;
      const samples = [];
      for (const [i, step] of primary.entries()) {
        if (isGate && i === primary.length - 1) await capture('before');
        samples.push(await input(0, step, doc, steps));
      }
      summary.deviation = negative;
      if (isGate) {
        await capture('contrast');
        choices.primary = { code: negative, recovery: 'retry', start: anchor('entry', first),
          deviation: branch('contrast', samples) };
      }
      await transition(0, 'retry', 'r');
      summary.retried = true;
    }
    if (isGate && kind === 'normal') {
      check(isDeepStrictEqual(current, pairedStarts.primary), 'Primary choice did not start from the same state.');
    }

    for (const [index, sector] of sectors.entries()) {
      const visual = isGate && kind === 'normal';
      const transitionSamples = [];
      const startName = `sector${index + 1}Start`;
      let transitionStart;
      if (visual && index > 0) {
        await optionalCapture(startName);
        transitionStart = anchor(startName, current);
      }
      for (const [i, step] of sector.route.entries()) {
        const atContrast = index === 0 && i === secondary.index;
        if (kind === 'secondary' && atContrast) {
          const first = current;
          if (isGate) {
            check(isDeepStrictEqual(first, pairedStarts.secondary), 'Secondary choice did not start from the same state.');
            await optionalCapture('secondaryBefore');
          }
          const refused = await input(index, secondary.blocked, doc, steps);
          check(first.feedback !== current.feedback && isDeepStrictEqual(first.board, current.board),
            'Secondary refusal did not show feedback while preserving the playable board.');
          summary.deviation = secondary.code;
          if (isGate) await optionalCapture('secondaryContrast');
          const recovered = await input(index, secondary.resumed, doc, steps);
          check(!isDeepStrictEqual(first.board, current.board), 'Secondary recovery did not change the playable board.');
          summary.resumed = true;
          if (isGate) {
            await optionalCapture('secondaryRecovered');
            choices.secondary = { code: secondary.code, recovery: 'continue', start: anchor('secondaryBefore', first),
              deviation: branch('secondaryContrast', [refused]), alternative: branch('secondaryAlternative', [normalSteps[i]]),
              resumed: branch('secondaryRecovered', [recovered]) };
          }
          continue;
        }
        if (visual && atContrast) pairedStarts.secondary = current;
        const sample = await input(index, step, doc, steps);
        if (visual && index === 0) {
          normalSteps.push(sample);
          if (atContrast) await optionalCapture('secondaryAlternative');
          if (i + 1 === Math.min(primary.length, sector.route.length)) {
            await optionalCapture('primaryAlternative');
            choices.primary.alternative = branch('primaryAlternative', normalSteps);
          }
        }
        if (transitionStart && i < 3) {
          transitionSamples.push(sample);
          if (i + 1 === Math.min(3, sector.route.length)) {
            const endName = `sector${index + 1}`;
            await optionalCapture(endName);
            transitions.push({ from: transitionStart, to: branch(endName, transitionSamples) });
          }
        }
      }
      summary.cleared++;
      if (isGate && kind === 'normal' && index === sectors.length - 1) await capture('after');
      await transition((index + 1) % sectors.length, index === sectors.length - 1 ? 'rematch' : 'next-sector', 'Enter');
    }
    summary.rematched = true;
  }

  function anchor(name, view) {
    return { evidence: evidence[name] ?? null, sector: Number(view.sector), turn: view.turn, feedback: view.feedback };
  }
  function branch(name, steps) {
    const last = steps.at(-1).observed;
    return { evidence: evidence[name] ?? null, actions: steps.map(step => step.action), turn: last.turn,
      inputElapsedMs: steps.reduce((sum, step) => sum + step.elapsedMs, 0), status: last.status, feedback: last.feedback };
  }

  try {
    if (!Number.isFinite(durationMs) || durationMs < 0 || !Number.isSafeInteger(targetCycles) || targetCycles < 1) {
      throw new Error('durationMs must be nonnegative and targetCycles must be a positive integer.');
    }
    if (!Object.hasOwn(byId, id)) throw new Error('Unknown reference campaign.');
    reference = byId[id];
    routePlan = plan(reference);
    folder = await mkdtemp(join(out, 'campaign-qualification-'));
    page = await browser.newPage({ viewport: { width: 1280, height: 960 },serviceWorkers:'block',acceptDownloads:false });
    const network=[];
    await restrictCampaignNetwork(page,url,network);
    page.on('requestfailed',()=>{if(network.length&&!trace.browser.some(e=>e.event==='pageerror'&&e.message===network.at(-1)))trace.browser.push({event:'pageerror',message:network.at(-1)});});
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) trace.navigations.push({ phase, document: ++documentNumber });
    });
    page.on('pageerror', error => trace.browser.push({ event: 'pageerror', message: error.message }));
    page.on('crash', () => { dead = true; trace.browser.push({ event: 'crash' }); });

    // Each gate case has a natural URL entry. The first gameplay input is the
    // primary rule probe; no gate clears or gate resets count toward durability.
    phase = 'entry';
    let doc = await openCase();
    await capture('entry');
    gate.entry.status = 'pass';
    for (const kind of ['primary', 'normal', 'secondary']) {
      phase = kind;
      if (kind !== 'primary') doc = await openCase();
      await lap(kind, doc, true);
      gate[kind].status = 'pass';
    }
    if(generated){
      phase='supplemental';
      for(const {probe,route} of routePlan.rubric){
        doc=await openCase();
        const steps=trace.gateSteps[probe.id]=[];
        for(let i=0;i<probe.sector;i++){
          for(const step of routePlan.sectors[i].route) await input(i,step,doc,steps);
          await input(i+1,{key:'Enter',action:'next-sector',state:routePlan.sectors[i+1].start},doc,steps);
        }
        for(const [i,step] of route.entries()){
          await input(probe.sector,step,doc,steps);
          try {assertProbeStep(probe,i,{...current,turn:String(current.turn)});}
          catch(e){throw new Mismatch(e.message,{probe:probe.id,step:i,actual:current});}
        }
        gate.supplemental.probes.push({id:probe.id,status:'pass'});
      }
      gate.supplemental.status='pass';
      doc=await openCase();
    }
    result.status = 'pass';

    phase = 'durability';
    measuredDocument = doc;
    started = performance.now();
    let i = 0;
    // Zero duration is a deterministic count-only smoke. Otherwise time bounds
    // the start of new laps: finish the in-flight lap and report any shortfall.
    while (durationMs === 0 ? kinds.some(kind => durability[kind] < targetCycles)
      : i === 0 || performance.now() - started < durationMs) {
      const kind = kinds[i++ % kinds.length];
      const lapStart = performance.now();
      currentLap = { kind, document: doc, startMs: ms(started), inputs: 0, status: 'incomplete' };
      trace.laps.push(currentLap);
      try {
        await lap(kind, doc);
        currentLap.status = 'completed';
        durability[kind]++;
      } finally {
        currentLap.elapsedMs = ms(lapStart);
      }
    }
  } catch (error) {
    issue(error);
    if (phase !== 'durability' && error instanceof Mismatch) {
      result.status = 'fail';
      if (gate[phase]) gate[phase].status = 'fail';
    }
  } finally {
    if (started !== undefined) {
      durability.elapsedMs = ms(started);
      durability.samePage = documentNumber === measuredDocument && !dead && !page.isClosed();
      const clean = !issues.some(item => item.phase === 'durability') && !trace.browser.length;
      durability.status = clean && durability.samePage && durability.elapsedMs >= durationMs &&
        kinds.every(kind => durability[kind] >= targetCycles) ? 'verified'
        : trace.laps.length ? 'partial' : 'unknown';
    }
    if (page && !page.isClosed()) {
      try { await bounded(page.close(), 'close owned browser page'); } catch (error) { issue(error, 'cleanup'); }
    }
    if (folder) {
      try {
        const path = join(folder, 'trace.json');
        evidence.trace = relative(out, path);
        await writeFile(path, JSON.stringify({ ...result, ...trace }, null, 2) + '\n');
      } catch (error) { delete evidence.trace; issue(error, 'trace'); }
    }
  }
  return result;
}
