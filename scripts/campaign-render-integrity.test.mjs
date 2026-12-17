import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { byId } from '../campaign/games.mjs';
import { auditRender } from './campaign-render-integrity.mjs';

const engine = await readFile(new URL('../campaign/engine.mjs', import.meta.url));
const games = await readFile(new URL('../campaign/games.mjs', import.meta.url));
const fixture = `<!doctype html><meta charset="utf-8"><style>
  body {margin:32px; color:#def; background:#081522; font:20px system-ui}
  .mosaic {display:grid; grid-template-columns:repeat(var(--n),31px); gap:3px; width:max-content}
  .mosaic button {width:31px; height:31px; border:none; padding:0}
  .dust {position:fixed; right:20px; top:20px; width:12px; height:12px; background:gold;
    animation:drift 700ms linear infinite alternate}
  @keyframes drift {to {transform:translateX(-64px)}}
</style><main id="app"><aside id="feedback"></aside></main>
<script type="module">
  import { byId } from '/games.mjs';
  import { advance, compileGrid, initial, nodeIds, shiftOptions } from '/engine.mjs';
  const params = new URLSearchParams(location.search);
  const game = byId[params.get('game')];
  const kind = params.get('kind');
  const app = document.querySelector('main');
  const feedback = document.querySelector('aside');
  const meter = document.createElement('output');
  const surface = document.createElement('article');
  const controls = document.createElement('div');
  controls.id = 'controls';
  controls.innerHTML = '<button>Left</button><button>Right</button><button>Wait</button><button>Retry</button>';
  const observation = document.createElement('script');
  observation.type = 'application/json';
  observation.id = 'pwb-observation';
  if (kind !== 'blank') app.append(meter, surface, controls);
  if (['static', 'static-reflow', 'controls-only', 'late-static', 'blank'].includes(kind)) app.append(observation);
  if (kind === 'static-reflow') feedback.style.maxWidth = '240px';
  let sector = 0, level, state;
  const moves = { ArrowUp:'up', ArrowDown:'down', ArrowLeft:'left', ArrowRight:'right', ' ':'wait', e:'pulse' };
  const graphKeys = { '1':'route1', '2':'route2', Backspace:'undo', Enter:'dispatch' };
  const coords = nodeIds.map((_, i) => [35 + Math.floor(i/2) * 85, 45 + (i % 2) * 85]);
  const point = n => coords[nodeIds.indexOf(n)];
  const line = (a,b,c,w) => '<line x1="'+point(a)[0]+'" y1="'+point(a)[1]+'" x2="'+point(b)[0]+
    '" y2="'+point(b)[1]+'" stroke="'+c+'" stroke-width="'+w+'"/>';
  function render(key = '') {
    Object.assign(app.dataset, { sector: sector + 1, turn: state.turn,
      status: sector === game.stages.length - 1 && state.status === 'cleared' ? 'complete' : state.status });
    // The spoof fixtures emit deliberately correct data while painting no state.
    if (observation.isConnected) {
      const { at, crates, markers, spent, collapsed, enemy, escort, recruited, charge, pulses, stun } = state;
      observation.textContent = JSON.stringify({ at, crates, markers, spent, collapsed, enemy, escort,
        recruited, charge:charge??null, pulses, stun });
    }
    feedback.textContent = state.message || (key ? 'Accepted ' + key : 'Ready');
    if (kind === 'blank') return;
    if (kind === 'static-reflow' && key === 'ArrowRight') feedback.textContent = 'Your last move was to the right. Select a new command when ready.';
    meter.textContent = kind === 'static' && key === 'ArrowRight' ? 'Status: ready' : 'Turn ' + state.turn;
    if (kind === 'static' || kind === 'static-reflow' || kind === 'controls-only' || (kind === 'late-static' && sector === 1)) {
      if (kind !== 'controls-only' && !surface.firstChild) surface.innerHTML = '<div style="width:320px;height:220px;background:repeating-linear-gradient(45deg,#657,#657 30px,#324 30px,#324 60px)"></div><i class="dust"></i>';
      controls.children[0].style.background = key === 'ArrowRight' ? 'red' : 'white';
      return;
    }
    if (kind === 'css' || kind === 'late-static' || kind === 'no-retry') {
      surface.innerHTML = '<div class="mosaic" style="--n:'+level.width+'">'+level.cells.map((c,i) =>
        '<button aria-label="Tile '+i+'" style="background:'+(i === state.at ? '#ffe671' : c === '#' ? '#517385' :
          state.crates.includes(i) ? '#d46c9a' : '#123b56')+'"></button>').join('')+'</div><i class="dust"></i>';
    } else if (kind === 'svg') {
      surface.innerHTML = '<svg width="330" height="175">'+level.edges.map(([a,b]) => line(a,b,'#768',2)).join('')+
        state.routes.flatMap((path,r) => path.slice(1).map((n,i) => line(path[i],n,r ? '#ffa' : '#6ef',6))).join('')+
        coords.map(([x,y]) => '<circle cx="'+x+'" cy="'+y+'" r="10" fill="#9ab"/>').join('')+'</svg>';
    } else {
      // Text alone can be gameplay: these stock values are not status chrome.
      surface.innerHTML = '<canvas width="330" height="160"></canvas>';
      const ctx = surface.firstChild.getContext('2d');
      ctx.font = '20px monospace'; ctx.fillStyle = '#bcf';
      Object.entries(state.resources).forEach(([name,value],i) => ctx.fillText(name + ': ' + value, 20, 25 + 30*i));
    }
  }
  function start() {
    level = game.stages[sector];
    if (level.map) level = compileGrid(level);
    state = initial(game, level); surface.replaceChildren(); render();
  }
  start();
  addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    e.preventDefault();
    if (e.key === 'r') { if (kind !== 'no-retry') start(); return; }
    if (e.key === 'Enter' && state.status === 'cleared') { sector=(sector+1)%game.stages.length; start(); return; }
    const action = level.map ? moves[e.key] : game.family === 'network' ? graphKeys[e.key] ?? e.key.toUpperCase()
      : shiftOptions(game.mode, level, state)[Number(e.key)-1]?.id;
    if (!action) return;
    state = advance(game, level, state, action).state;
    render(e.key);
  });
</script>`;

test('render integrity with local fixture pages and native keyboard', async t => {
  const executablePath = process.env.CHROME_PATH || [chromium.executablePath(),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
    '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
  assert.ok(executablePath, 'Set CHROME_PATH or install Chromium.');
  const out = await mkdtemp(join(tmpdir(), 'render-integrity-test-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/engine.mjs' || path === '/games.mjs') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(path === '/engine.mjs' ? engine : games);
    } else if (path === '/') res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture);
    else res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch({ executablePath, args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const args = (game, kind) => ({ browser, game: byId[game], url: base + '/?game=' + game + '&kind=' + kind, out });

  for (const [game, kind] of [['G01', 'css'], ['G09', 'svg'], ['G13', 'canvas']]) {
    await t.test(kind + ' playfield without observation or reference markup', async () => {
      const run = await auditRender(args(game, kind));
      assert.equal(run.status, 'pass', JSON.stringify(run.issues));
      assert.deepEqual(run.issues, []);
      assert.deepEqual(run.evidence.comparisons.map(c => c.sector), [1, 2, 3, 1]);
      assert.ok(run.evidence.inputs.every(input => input.trusted));
      assert.ok(run.evidence.inputs.some(input => input.key === 'r'));
      for (const path of Object.values(run.evidence.frames)) {
        assert.ok(!isAbsolute(path) && !path.split('/').includes('..'));
        assert.equal((await readFile(join(out, path))).subarray(1, 4).toString(), 'PNG');
      }
    });
  }

  await t.test('changing telemetry, feedback, status and button highlights cannot prove playability', async () => {
    const run = await auditRender(args('G01', 'static'));
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'static_playfield');
    assert.equal(run.evidence.comparisons[0].repeated, 0);
  });

  await t.test('visible feedback alone on a blank page fails', async () => {
    const run = await auditRender(args('G01', 'blank'));
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'blank_playfield');
    assert.ok(run.evidence.frames['sector-1-entry']);
  });

  await t.test('controls without a playfield fail', async () => {
    const run = await auditRender(args('G01', 'controls-only'));
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'blank_playfield');
  });

  await t.test('a static board shifted by wrapping feedback is not a board transition', async () => {
    const run = await auditRender(args('G01', 'static-reflow'));
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'static_playfield');
    assert.ok(run.evidence.comparisons[0].feedbackReflow > 0);
  });

  await t.test('detects a later sector whose rendering is static', async () => {
    const run = await auditRender(args('G01', 'late-static'));
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'static_playfield');
    assert.equal(run.issues[0].sector, 2);
    assert.ok(run.evidence.comparisons[0].repeated >= 16);
  });

  await t.test('retry key must reproduce the visual action, not just reach the page', async () => {
    const run = await auditRender(args('G01', 'no-retry'));
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'static_playfield');
    assert.ok(run.evidence.inputs.filter(input => input.key === 'r').every(input => input.trusted));
  });

  await t.test('a keyboard delivery failure is not a passing visual result', async () => {
    const drop = { async newPage(options) {
      const page = await browser.newPage(options);
      page.keyboard.press = async () => {};
      return page;
    } };
    const run = await auditRender({ ...args('G01', 'css'), browser: drop });
    assert.equal(run.status, 'fail');
    assert.equal(run.issues[0].code, 'native_input');
    assert.equal(run.evidence.inputs[0].trusted, false);
  });

  await t.test('unavailable entry is unknown, not a visual failure', async () => {
    const run = await auditRender({ ...args('G01', 'css'), url: base + '/missing' });
    assert.equal(run.status, 'unknown');
    assert.match(run.issues[0].message, /HTTP 404|ERR_HTTP_RESPONSE_CODE_FAILURE/);
  });
});
