import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { games } from '../campaign/games.mjs';
import { qualifyCampaign } from './campaign-qualification.mjs';
import { serveReference } from './server.mjs';

test('reference campaign qualification using native Playwright input', async t => {
  const executablePath = process.env.CHROME_PATH || [chromium.executablePath(),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
    '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
  assert.ok(executablePath, 'Set CHROME_PATH or install Playwright Chromium.');
  const out = await mkdtemp(join(tmpdir(), 'campaign-qualification-test-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const server = await serveReference(0, 'campaign');
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath, args: ['--disable-background-networking'] });
  t.after(() => browser.close());
  const args = (game) => ({ browser, game, url: `${server.url}?game=${game.id ?? game}`, out, durationMs: 0, targetCycles: 1 });
  const loadTrace = async run => JSON.parse(await readFile(join(out, run.evidence.trace), 'utf8'));

  for (const game of games) await t.test(`${game.id}: three gate routes and three measured laps`, async () => {
    const run = await qualifyCampaign(args(game));
    assert.equal(run.status, 'pass', JSON.stringify(run.issues));
    assert.deepEqual(run.issues, []);
    assert.deepEqual(Object.values(run.gate).map(row => row.status), ['pass', 'pass', 'pass', 'pass']);
    for (const kind of ['normal', 'primary', 'secondary']) {
      assert.equal(run.gate[kind].cleared, 3);
      assert.equal(run.gate[kind].rematched, true);
      assert.equal(run.durability[kind], 1);
    }
    assert.equal(run.gate.primary.retried, true);
    assert.equal(run.gate.secondary.retried, undefined);
    assert.equal(run.gate.secondary.resumed, true);
    assert.equal(run.durability.status, 'verified');
    assert.equal(run.durability.samePage, true);
    assert.ok(run.durability.elapsedMs > 0);
    assert.notEqual(run.choices.primary.code, run.choices.secondary.code);
    for (const pair of [run.choices.primary, run.choices.secondary]) {
      assert.notEqual(pair.deviation.feedback, pair.alternative.feedback);
      assert.ok(pair.start.evidence && pair.deviation.evidence && pair.alternative.evidence);
      assert.ok(pair.deviation.actions.length && pair.alternative.actions.length);
    }
    assert.equal(run.choices.secondary.start.turn, run.choices.secondary.deviation.turn);
    assert.ok(run.choices.secondary.alternative.turn > run.choices.secondary.start.turn);
    assert.equal(run.choices.secondary.resumed.evidence, run.evidence.secondaryRecovered);
    assert.deepEqual(run.transitions.map(({ from }) => from.sector), [2, 3]);
    for (const { from, to } of run.transitions) {
      assert.ok(from.evidence && to.evidence);
      assert.ok(to.turn > from.turn);
      assert.ok(to.actions.length <= 3);
    }
    const pngs = ['entry', 'before', 'after', 'contrast', 'sector2', 'sector3'];
    for (const name of pngs) {
      const path = run.evidence[name];
      assert.ok(path && !isAbsolute(path) && !path.split('/').includes('..'));
      const bytes = await readFile(join(out, path));
      assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    }
    const trace = await loadTrace(run);
    assert.deepEqual(trace.navigations.map(row => row.phase), ['entry', 'normal', 'secondary']);
    assert.deepEqual(trace.laps.map(row => [row.kind, row.document, row.status]),
      ['normal', 'primary', 'secondary'].map(kind => [kind, 3, 'completed']));
    const refusedAt = trace.gateSteps.primary.findIndex(row => row.expectedEvents.some(e =>
      [e.code, e.type].includes(run.choices.primary.code)));
    assert.ok(refusedAt >= 0 && refusedAt < trace.gateSteps.primary.findIndex(row => row.action === 'retry'));
    assert.deepEqual(JSON.parse(JSON.stringify(run)), run);
  });

  await t.test('a measured count shortfall leaves the gate passing', async () => {
    const run = await qualifyCampaign({ ...args('G15'), durationMs: 1, targetCycles: 100 });
    assert.equal(run.status, 'pass');
    assert.equal(run.durability.status, 'partial');
    assert.equal(run.durability.samePage, true);
    assert.ok(run.durability.normal > 0 && run.durability.secondary < 100);
    assert.ok(run.durability.elapsedMs >= 1);
    assert.equal((await loadTrace(run)).laps.length,
      run.durability.normal + run.durability.primary + run.durability.secondary);
  });

  await t.test('a positive real-clock window continues beyond the first trio', async () => {
    const run = await qualifyCampaign({ ...args('G15'), durationMs: 1000 });
    assert.equal(run.status, 'pass');
    assert.equal(run.durability.status, 'verified');
    assert.ok(run.durability.elapsedMs >= 1000);
    assert.ok(run.durability.normal > 1);
    assert.equal((await loadTrace(run)).navigations.length, 3);
  });

  await t.test('missing primary rejection is a functional failure, not a measured lap', async () => {
    let sent = 0;
    const dropFirstKey = { async newPage(options) {
      const page = await browser.newPage(options);
      const original = page.keyboard.press.bind(page.keyboard);
      page.keyboard.press = (key) => ++sent === 1 ? Promise.resolve() : original(key);
      return page;
    } };
    const run = await qualifyCampaign({ ...args('G03'), browser: dropFirstKey });
    assert.equal(sent, 1);
    assert.equal(run.status, 'fail');
    assert.equal(run.gate.entry.status, 'pass');
    assert.equal(run.gate.primary.status, 'fail');
    assert.equal(run.issues[0].detail.field, 'feedback');
    assert.equal(run.durability.status, 'unknown');
    assert.deepEqual((await loadTrace(run)).laps, []);
  });

  await t.test('unexpected same-URL reload breaks the soak continuity without changing the gate', async () => {
    const reloadOnFourthRematch = { async newPage(options) {
      const page = await browser.newPage(options);
      const original = page.keyboard.press.bind(page.keyboard);
      let enters = 0;
      page.keyboard.press = async key => {
        await original(key);
        // G03: three Enter transitions per gate, another three in the first measured lap.
        if (key === 'Enter' && ++enters === 12) await page.reload();
      };
      return page;
    } };
    const run = await qualifyCampaign({ ...args('G03'), browser: reloadOnFourthRematch });
    assert.equal(run.status, 'pass');
    assert.equal(run.durability.status, 'partial');
    assert.equal(run.durability.samePage, false);
    assert.equal(run.durability.normal, 0);
    assert.match(run.issues[0].message, /Unexpected main-frame navigation/);
  });

  await t.test('an unavailable entry produces unknown, not a rule failure', async () => {
    const run = await qualifyCampaign({ ...args('G03'), url: `${server.url}does-not-exist.html` });
    assert.equal(run.status, 'unknown');
    assert.equal(run.durability.status, 'unknown');
    assert.match(run.issues[0].message, /HTTP 404|ERR_HTTP_RESPONSE_CODE_FAILURE/);
  });
});
