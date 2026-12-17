import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { artifactDigest } from './browser-evaluation.mjs';
import { rubricItems } from './campaign-score.mjs';

const script = fileURLToPath(new URL('./summarize-campaign-evidence.mjs', import.meta.url));
const evaluatorVersion = 'a'.repeat(64);

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'campaign-evidence-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const buildDir = 'builder run (1)', evalDir = 'eval #1';
  const file = async (path, value) => {
    const dest = join(root, path);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  };
  const build = (path, value) => file(join(buildDir, path), value);
  const evaluation = (path, value) => file(join(evalDir, path), value);
  const record = async id => {
    const artifact = `${id}/artifact`;
    await build(`${artifact}/index.html`, 'game');
    const artifactVersion = await artifactDigest(join(root, buildDir, artifact));
    return { id, status: 'delivered', artifact, artifactVersion };
  };
  const run = (ids, patch = {}) => evaluation('run.json', { source: 'OpenCode', mode: 'formal', seats: 5, minEligible: 4,
    evaluatorVersion, ids, ...patch });
  const cli = (format = 'json') => spawnSync(process.execPath, [script, '--builds', buildDir, '--eval', evalDir, '--format', format],
    { cwd: root, encoding: 'utf8' });
  const summary = () => {
    const { status, stderr, stdout } = cli();
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  };
  return { build, evaluation, record, run, cli, summary };
}

test('reports all 20 IDs before indexes or evaluation exist, without inventing evidence', async t => {
  const f = await fixture(t);
  await f.build('G05/build.json', await f.record('G05'));
  await f.build('G06/work/index.html', 'not a delivery');
  await f.build('build-index.json', '{\n  "planned": [\n');
  const summary = f.summary();
  assert.equal(summary.rows.length, 20);
  assert.equal(summary.rows[0].id, 'G01');
  assert.equal(summary.rows[19].id, 'G20');
  assert.equal(summary.rows[4].delivery, 'delivered');
  assert.equal(summary.rows[5].delivery, 'pending');
  assert.equal(summary.totals.delivery.not_recorded, 18);
  assert.equal(summary.rows[4].interval, null);
  assert.equal(summary.totals.cohort.firstClears, null);
  assert.deepEqual(summary.totals.coverage.visual, { points: null, measuredWeight: 0, missingWeight: 600, max: 600 });
  assert.deepEqual(summary.pending, ['builder%20run%20%281%29/build-index.json']);
});

test('derives coverage, intervals, and observed continuation from item and session rows', async t => {
  const f = await fixture(t);
  const [one, two] = await Promise.all([f.record('G01'), f.record('G02')]);
  await f.build('build-index.json', { planned: ['G01', 'G02', 'G03', 'G04'],
    builds: [one, two, { id: 'G03', status: 'timeout' }] });
  await f.run(['G01', 'G02', 'G03']);
  await f.evaluation('G01/qualification.json', { game: 'G01', status: 'pass' });
  await f.evaluation('G01/report.md', '# Evidence');
  const points = { appeal: 0, feedback: 5, decisions: 12, stability: 10 };
  await f.evaluation('G01/score.json', { id: 'G01', source: 'OpenCode', evaluatorVersion, gate: 'PASS',
    buildStatus: 'delivered', artifactVersion: one.artifactVersion,
    // These intentionally wrong aggregates must not drive the summary.
    score: 99, interval: [99, 100], dimensions: [], cohort: { wins: 77, eligible: 77, continued: 77 },
    items: rubricItems.map(([id, , max]) => ({ id, max, points: points[id] ?? null })) });
  const seat = (i, data) => f.evaluation(`G01/players/seat-0${i}/session.json`, { seatId: `seat-0${i}`, firstClear: true, ...data });
  await seat(1, { continuation: { choice: 'exit', activeTurns: 0 } });
  await seat(2, { continuation: { choice: 'continue', restarted: true, audited: true, activeTurns: 2 } });
  await seat(3, { continuation: { choice: 'continue', restarted: true, audited: false, activeTurns: 3 } });
  await seat(4, { firstClear: false, error: 'provider error' });
  await f.evaluation('G01/players/seat-05/session.json', '{"seatId": "seat-05", "firstClear":');
  await f.evaluation('G02/frozen-build/index.html', 'game');
  await f.evaluation('G02/preliminary-gate.json', { game: 'G02', status: 'fail' });
  await f.evaluation('G03/qualification.json', { status: 'unknown', buildStatus: 'timeout' });

  const { rows, totals } = f.summary();
  assert.deepEqual(rows[0].coverage, {
    visual: { points: 5, max: 30, measuredWeight: 20, missingWeight: 10 },
    core: { points: 12, max: 40, measuredWeight: 16, missingWeight: 24 },
    long: { points: 10, max: 30, measuredWeight: 10, missingWeight: 20 },
  });
  assert.deepEqual(rows[0].interval, [27, 81]);
  assert.equal(rows[0].score, null);
  assert.equal(rows[0].binding, 'recorded_match');
  assert.deepEqual(rows[0].cohort, { planned: 5, recorded: 4, errors: 1, firstClears: 3, eligible: 2, continued: 1, minEligible: 4 });
  assert.equal(rows[1].functional, 'FAIL');
  assert.equal(rows[1].functionalStage, 'preliminary');
  assert.equal(rows[1].cohort.planned, 0);
  assert.equal(rows[1].interval, null);
  assert.equal(rows[1].binding, 'verified_frozen');
  assert.equal(rows[2].functional, 'UNKNOWN');
  assert.equal(rows[3].delivery, 'pending');
  assert.equal(rows[4].delivery, 'not_planned');
  assert.deepEqual(totals.functional, { PASS: 1, FAIL: 0, UNKNOWN: 1, not_recorded: 18 });
  assert.deepEqual(totals.cohort, { recorded: 4, errors: 1, firstClears: 3, eligible: 2, continued: 1 });
  assert.deepEqual(totals.coverage.visual, { points: 5, measuredWeight: 20, missingWeight: 580, max: 600 });
  assert.equal(rows[0].evidence.report, 'eval%20%231/G01/report.md');
  assert.equal(rows[0].evidence.sessions.length, 4);
  const md = f.cli('markdown');
  assert.equal(md.status, 0, md.stderr);
  assert.match(md.stdout, /\[report\]\(eval%20%231\/G01\/report\.md\)/);
  assert.match(md.stdout, /\| G02 \| delivered \| FAIL \(preliminary\) \| —\/30; missing 30/);
  assert.equal(f.cli('markdown').stdout, md.stdout);
});

test('withholds unbound early evidence and distinguishes a measured zero from null', async t => {
  const f = await fixture(t);
  const build = await f.record('G01');
  await f.build('G01/build.json', build);
  await f.run(['G01'], { mode: 'offline' });
  await f.evaluation('G01/qualification.json', { game: 'G01', status: 'pass' });
  assert.equal(f.summary().rows[0].functional, null);
  await f.evaluation('G01/frozen-build/index.html', 'game');
  assert.deepEqual(f.summary().rows[0].interval, [0, 100]);
  await f.evaluation('G01/score.json', { id: 'G01', source: 'OpenCode', evaluatorVersion, gate: 'PASS', buildStatus: 'delivered',
    artifactVersion: build.artifactVersion, items: [{ id: 'appeal', max: 10, points: 0 }] });
  const row = f.summary().rows[0];
  assert.equal(row.coverage.visual.points, 0);
  assert.equal(row.coverage.core.points, null);
  assert.deepEqual(row.interval, [0, 90]);
  assert.equal(row.cohort.firstClears, null);
});

test('rejects another artifact digest, changed frozen bytes, and reference runs', async t => {
  const f = await fixture(t);
  const build = await f.record('G01');
  await f.build('G01/build.json', build);
  await f.run(['G01']);
  const score = { id: 'G01', source: 'OpenCode', evaluatorVersion, gate: 'PASS', buildStatus: 'delivered', items: [] };
  await f.evaluation('G01/score.json', { ...score, artifactVersion: 'b'.repeat(64) });
  let result = f.cli();
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /G01: build\/eval artifact digest mismatch/);
  await f.evaluation('G01/score.json', { ...score, artifactVersion: build.artifactVersion });
  await f.evaluation('G01/frozen-build/index.html', 'different bytes');
  result = f.cli();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G01: frozen evaluation artifact digest mismatch/);
  await f.run(['G01'], { source: 'reference' });
  result = f.cli();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /reference runs are separate/);
});
