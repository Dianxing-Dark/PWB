import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { byId, families, games } from '../campaign/games.mjs';
import { advance, compileGrid, dispatch, initial, shiftOptions } from '../campaign/engine.mjs';
import { fixtures, replay } from './campaign-fixtures.mjs';
import { serveReference } from './server.mjs';

const suites = new Map();
const manifest = JSON.parse(await readFile(new URL('../pilot/manifest.json', import.meta.url), 'utf8'));
assert.deepEqual(manifest.tasks.map(t => t.id), ['P01','P02','P04','P05','P06']);
assert.equal(manifest.campaigns.gameCount, games.length);
assert.equal(manifest.campaigns.sectorCount, games.reduce((n, g) => n + g.stages.length, 0));
const originalEntries = [
  ['p01','P01',['A01','C01']], ['p01-offset','P01',['A01','C01']], ['plates-flat','P02',['A02','C02']],
  ['platform','P04',['A03','C03']], ['platform-curve','P04',['A03','C03']], ['keys','P05',['A06','C05']],
  ['line-of-fire','P06',['A08','C08']],
];
for (const [folder, task, retired] of originalEntries) {
  const server = await serveReference(0, `references/${folder}`);
  try {
    const entry = await fetch(server.url);
    assert.equal(entry.status, 200, folder);
    assert.equal(new URL(entry.url).searchParams.get('task'), task, folder);
    await entry.body.cancel();
    for (const id of retired) {
      assert.equal((await fetch(`${server.url}?task=${id}`)).status, 404, `${folder}/${id}`);
      assert.equal((await fetch(`${server.url}index.html?task=${id}`)).status, 404, `${folder}/${id}`);
    }
  } finally { await server.close(); }
}
console.log('Registry: 5 original full games + 20 campaigns; no short-task entry on any retained reference layout.');
assert.deepEqual(games.map(g => g.id), Array.from({ length: 20 }, (_,i) => `G${String(i+1).padStart(2,'0')}`));
assert.equal(new Set(games.map(g => g.mode)).size, 20);
for (const family of Object.keys(families)) assert.equal(games.filter(g => g.family === family).length, 4);

for (const game of games) {
  assert.equal(game.stages.length, 3, game.id);
  suites.set(game.id, game.stages.map((_, i) => {
    const label = `${game.id} sector ${i+1}`;
    const f = fixtures(game, i);
    assert.ok(f.win?.length, `${label}: missing winning route`);
    const { state, events } = replay(game, f.level, f.win);
    assert.equal(state.status, 'cleared', label);
    assert.equal(events.at(-1).type, 'sector_cleared', label);
    assert.equal(advance(game, f.level, state, f.win[0]).state, state, `${label}: terminal state changed`);
    if (i === 0) {
      assert.ok(events.some(e => e.type === f.positive), `${label}: missing ${f.positive}`);
      assert.ok(f.loss?.length, `${label}: missing negative probe ${f.negative}`);
      const loss = replay(game, f.level, f.loss);
      const last = loss.events.at(-1);
      assert.notEqual(loss.state.status, 'cleared', label);
      assert.ok(last.type === f.negative || last.code === f.negative, `${label}: wrong rejection`);
      f.rejection = loss.state.message;
      f.lossStatus = loss.state.status;
    }
    if (game.family === 'freight') for (const [j, pos] of state.crates.entries()) {
      assert.equal(f.level.cells[pos], f.level.cells[f.level.crates[j]].toUpperCase(), `${label}: mismatched cargo`);
    }
    if (game.mode === 'escort') assert.equal(state.escort, state.at, `${label}: no escorted delivery`);
    if (game.family === 'operations') for (const [key,min] of Object.entries(f.level.goal)) {
      assert.ok(state.resources[key] >= min, `${label}: resource ${key} below target`);
    }
    return f;
  }));
}

// Fixed rule oracles, independent of the route search logic above.
const ice = compileGrid(byId.G02.stages[0]);
const slid = advance(byId.G02, ice, initial(byId.G02, ice), 'right');
assert.equal(slid.state.crates[0], ice.dock.a);
assert.equal(slid.state.at, ice.crates[0]);
const closed = suites.get('G03')[0].level;
const gateState = initial(byId.G03, closed);
assert.deepEqual(advance(byId.G03, closed, gateState, 'right').state.crates, gateState.crates);
assert.equal(advance(byId.G03, closed, gateState, 'right').state.turn, 0);
assert.equal(replay(byId.G03, closed, ['wait','right']).state.crates[0], closed.cells.indexOf('g'));
const networks = {
  edges: [['A','C',1],['C','D',1],['D','G',2],['B','D',1],['C','H',2]], heavy: [], via: [['E'],['F']], deadline: 3,
};
assert.equal(dispatch('rail', networks, [['A','C','D','G'],['B','D','C','H']]).code, 'rail_conflict');
assert.equal(dispatch('sync', networks, [['A','C','D','G'],['B','D','C','H']]).code, 'late_arrival');
const filter = { ...networks, edges: [...networks.edges,['C','G',1],['D','H',1]] };
assert.equal(dispatch('water', filter, [['A','C','G'],['B','D','H']]).code, 'filter_skipped');
const { level: orchard } = suites.get('G13')[0];
const dryInRain = advance(byId.G13, orchard, initial(byId.G13, orchard), 'dry');
assert.equal(dryInRain.state.turn, 0);
assert.equal(dryInRain.events[0].code, 'prerequisite');
const { level: market } = suites.get('G16')[0];
const marketReady = replay(byId.G16, market, ['buy','buy']);
assert.equal(advance(byId.G16, market, marketReady.state, 'contract').state.turn, 2);
console.log('Engine: 20 campaigns, 60 reachable sectors, 20 normal-entry negative probes, fixed rule oracles.');

if (process.argv.includes('--browser')) {
  const { startBrowser } = await import('./browser-evaluation.mjs');
  const server = await serveReference(0, 'campaign');
  const keys = { up: 'ArrowUp', right: 'ArrowRight', down: 'ArrowDown', left: 'ArrowLeft',
    pulse: 'e', wait: 'Space', route1: '1', route2: '2', dispatch: 'Enter' };
  let browser;
  try {
    ({ browser } = await startBrowser());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const problems = [];
    page.on('pageerror', error => problems.push(error.message));
    page.on('requestfailed', request => problems.push(request.url()));
    page.on('response', response => { if (response.status() >= 400) problems.push(response.url()); });
    const main = page.locator('#app');
    const feedback = page.locator('#feedback');
    const play = async (game, level, actions) => {
      let state = initial(game, level);
      for (const action of actions) {
        const key = game.family === 'operations' ? String(1 + shiftOptions(game.mode, level, state).findIndex(o => o.id === action))
          : keys[action] ?? action.toLowerCase();
        await page.keyboard.press(key);
        state = advance(game, level, state, action).state;
      }
    };
    await page.goto(server.url);
    assert.equal(await page.locator('a.card').count(), 20);
    for (const game of games) {
      assert.equal(await page.locator(`a.card[href="?game=${game.id}"]`).count(), 1);
    }
    await page.locator('a.card[href="?game=G01"]').click();
    assert.equal(await main.getAttribute('data-sector'), '1');
    for (const game of games) {
      await page.goto(`${server.url}?game=${game.id}`);
      await page.locator('#playfield .stats').waitFor();
      assert.equal(await main.getAttribute('data-status'), 'active');
      assert.equal(await main.getAttribute('data-sector'), '1');
      const [first] = suites.get(game.id);
      const snapshot = await page.locator('#playfield').innerHTML();
      await play(game, first.level, first.loss);
      assert.equal(await main.getAttribute('data-status'), first.lossStatus, game.id);
      assert.equal(await feedback.textContent(), first.rejection, `${game.id}: rejection not surfaced to player`);
      await page.keyboard.press('r');
      assert.equal(await page.locator('#playfield').innerHTML(), snapshot, `${game.id}: retry did not restore the initial view`);
      for (const [i,f] of suites.get(game.id).entries()) {
        assert.equal(await main.getAttribute('data-sector'), String(i+1), game.id);
        assert.equal(await main.getAttribute('data-status'), 'active', game.id);
        await play(game, f.level, f.win);
        assert.equal(await main.getAttribute('data-status'), i === 2 ? 'complete' : 'cleared', `${game.id} sector ${i+1}`);
        await page.keyboard.press('Enter');
      }
      assert.equal(await main.getAttribute('data-sector'), '1', game.id);
      assert.equal(await page.locator('#playfield').innerHTML(), snapshot, `${game.id}: rematch did not reset`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${server.url}?game=G05`);
    assert.ok(await page.locator('.tile.unseen').count() > 0);
    assert.equal(await page.locator('.tile.unseen:not([aria-label="Undiscovered"])').count(), 0);
    const beforeMouse = await page.locator('.tile.unseen').count();
    await page.getByRole('button', { name: 'Right', exact: true }).click();
    assert.ok(await page.locator('.tile.unseen').count() < beforeMouse);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.goto(`${server.url}?game=G09`);
    await page.locator('[data-node="C"] circle').click();
    assert.match(await page.locator('.line-one').textContent(), /A→C$/);
    assert.deepEqual(problems, []);
    console.log('Chrome: 20 catalog entries, 20 negative probes and retries, 60 native-keyboard clears, 20 end-to-end rematches, mobile click/fog smoke.');
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
  }
}
