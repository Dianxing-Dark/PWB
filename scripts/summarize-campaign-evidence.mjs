import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { games } from '../campaign/games.mjs';
import { artifactDigest } from './browser-evaluation.mjs';
import { rubricItems } from './campaign-score.mjs';

const ids = new Set(games.map(g => g.id));
const buildStatuses = ['delivered', 'timeout', 'builder_error', 'missing_artifact', 'harness_error'];
const gates = ['PASS', 'FAIL', 'UNKNOWN'];
const dimensions = [['visual', 0, 3], ['core', 3, 6], ['long', 6, 11]]
  .map(([id, start, end]) => [id, rubricItems.slice(start, end)]);
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const round = n => Math.round(n * 100) / 100;
const sum = (rows, read) => rows.reduce((n, row) => n + read(row), 0);
const observedSum = (rows, read) => rows.some(row => read(row) != null) ? round(sum(rows, row => read(row) ?? 0)) : null;

function recordsById(rows, label) {
  assert(Array.isArray(rows), `${label}: expected an array`);
  const map = new Map();
  for (const row of rows) {
    assert(ids.has(row?.id) && !map.has(row.id), `${label}: unknown or duplicate ID ${row?.id}`);
    map.set(row.id, row);
  }
  return map;
}

function plan(list, label) {
  assert(Array.isArray(list), `${label}: expected an ID array`);
  return recordsById(list.map(id => ({ id })), label);
}

async function isType(path, method) {
  try { return (await stat(path))[method](); }
  catch (err) { if (err.code === 'ENOENT') return false; throw err; }
}

function readSnapshot(link, pending) {
  // Writers create their final filenames directly. A poll can see an EOF in
  // the middle of a write; malformed data before EOF is still an error.
  return async path => {
    let text;
    try { text = await readFile(path, 'utf8'); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    let data;
    try { data = JSON.parse(text); }
    catch (err) {
      const offset = err.message.match(/ at position (\d+) \(line \d+ column \d+\)$/);
      if (err.message === 'Unexpected end of JSON input' || Number(offset?.[1]) === text.length) {
        pending.push(link(path));
        return null;
      }
      throw new Error(`${path}: ${err.message}`);
    }
    assert(data && typeof data === 'object' && !Array.isArray(data), `${path}: expected a JSON object`);
    return data;
  };
}

function scoreCoverage(score, gate, id) {
  const items = new Map();
  const weights = new Map(rubricItems.map(([key, , max]) => [key, max]));
  if (score) assert(Array.isArray(score.items), `${id}: expected score items`);
  for (const item of score?.items ?? []) {
    const max = weights.get(item?.id);
    assert(max !== undefined && max === item.max && !items.has(item.id), `${id}: invalid or duplicate score item ${item?.id}`);
    assert(item.points === null || (gate === 'PASS' && Number.isFinite(item.points) && item.points >= 0 && item.points <= max),
      `${id}: invalid points for ${item.id}`);
    items.set(item.id, item.points);
  }
  return Object.fromEntries(dimensions.map(([key, rubric]) => {
    const max = sum(rubric, ([, , weight]) => weight);
    const measuredWeight = sum(rubric, ([item, , weight]) => items.get(item) != null ? weight : 0);
    return [key, { points: observedSum(rubric, ([item]) => items.get(item)), measuredWeight, missingWeight: max - measuredWeight, max }];
  }));
}

function cohort(sessions, planned, minEligible) {
  const clears = sessions.filter(s => s.firstClear);
  const eligible = clears.filter(({ continuation: c }) => c?.choice === 'exit' ||
    (c?.choice === 'continue' && c.restarted === true && c.audited === true && Number.isInteger(c.activeTurns) && c.activeTurns >= 0));
  return { planned, recorded: sessions.length, errors: sessions.filter(s => s.error).length,
    firstClears: sessions.length ? clears.length : null, eligible: sessions.length ? eligible.length : null,
    continued: sessions.length ? eligible.filter(s => s.continuation.choice === 'continue' && s.continuation.activeTurns > 0).length : null,
    minEligible };
}

async function summarize(buildRoot, evalRoot, linkBase) {
  const link = path => relative(linkBase, path).split(sep).map(part => encodeURIComponent(part)
    .replaceAll('(', '%28').replaceAll(')', '%29')).join('/') || '.';
  const pending = [];
  const json = readSnapshot(link, pending);
  const buildIndexPath = join(buildRoot, 'build-index.json');
  const buildIndex = await json(buildIndexPath);
  const builds = buildIndex ? recordsById(buildIndex.builds, 'build-index.json builds') : new Map();
  const buildPlan = buildIndex ? plan(buildIndex.planned, 'build-index.json planned') : null;
  for (const id of builds.keys()) assert(buildPlan.has(id), `${id}: build outside the build plan`);
  const runPath = evalRoot && join(evalRoot, 'run.json');
  const run = runPath && await json(runPath);
  if (run) {
    assert(run.source === 'OpenCode', 'Evaluation run must have source OpenCode; reference runs are separate.');
    assert(['formal', 'agent-only', 'offline'].includes(run.mode) && Number.isInteger(run.seats) && run.seats >= 1 && run.seats <= 12 &&
      Number.isInteger(run.minEligible) && run.minEligible > 0, 'run.json: invalid mode, seats, or continuation threshold');
  }
  const evalPlan = run ? plan(run.ids, 'run.json ids') : new Map();
  const evalIndexPath = run && join(evalRoot, 'index.json');
  const evalIndex = evalIndexPath && await json(evalIndexPath);
  if (evalIndex) assert.equal(evalIndex.evaluatorVersion, run.evaluatorVersion, 'Evaluation index fingerprint differs from run.json');
  const results = evalIndex ? recordsById(evalIndex.results, 'Evaluation index results') : new Map();
  for (const id of results.keys()) assert(evalPlan.has(id), `${id}: result outside the evaluation plan`);

  const rows = [];
  for (const { id, title } of games) {
    const evidence = {};
    const buildDir = join(buildRoot, id);
    const buildPath = join(buildDir, 'build.json');
    const buildFile = await json(buildPath);
    const build = builds.get(id) ?? buildFile;
    if (buildFile) evidence.build = link(buildPath);
    if (build) {
      assert(build.id === id && buildStatuses.includes(build.status) && (!buildPlan || buildPlan.has(id)), `${id}: invalid build record`);
      if (buildFile) assert(buildFile.id === id && buildFile.status === build.status && buildFile.artifactVersion === build.artifactVersion,
        `${id}: build.json disagrees with build-index.json`);
    }
    const delivery = build?.status ?? (buildPlan ? (buildPlan.has(id) ? 'pending' : 'not_planned') :
      (await isType(buildDir, 'isDirectory') ? 'pending' : 'not_recorded'));
    const delivered = delivery === 'delivered';
    const artifactVersion = delivered ? build.artifactVersion : null;
    if (delivered) {
      assert(sha256(artifactVersion) && build.artifact === `${id}/artifact`, `${id}: invalid delivered artifact path or digest`);
      const artifact = join(buildDir, 'artifact');
      if (await isType(artifact, 'isDirectory')) {
        assert.equal(await artifactDigest(artifact), artifactVersion, `${id}: build artifact digest mismatch`);
        evidence.artifact = link(artifact);
      }
    }

    let preliminary, qualification, score, binding = null, evalError = null;
    const sessions = [];
    if (evalPlan.has(id)) {
      const dir = join(evalRoot, id);
      const read = async (key, file) => {
        const path = join(dir, file);
        const value = await json(path);
        if (value) evidence[key] = link(path);
        return value;
      };
      preliminary = await read('preliminary', 'preliminary-gate.json');
      qualification = await read('qualification', 'qualification.json');
      // Read the seat files before the final score (they are written first).
      const sessionLinks = [];
      for (let i = 1; i <= run.seats; i++) {
        const seatId = `seat-${String(i).padStart(2, '0')}`;
        const path = join(dir, 'players', seatId, 'session.json');
        const session = await json(path);
        if (!session) continue;
        assert(session.seatId === seatId && typeof session.firstClear === 'boolean', `${id}: invalid session ${seatId}`);
        sessions.push(session);
        sessionLinks.push(link(path));
      }
      if (sessionLinks.length) evidence.sessions = sessionLinks;
      score = await read('score', 'score.json');
      const result = await read('result', 'result.json');
      const report = join(dir, 'report.md');
      if (await isType(report, 'isFile')) evidence.report = link(report);
      if (score) assert(score.source === 'OpenCode' && score.evaluatorVersion === run.evaluatorVersion,
        `${id}: score source or evaluator fingerprint differs from run.json`);
      const indexed = results.get(id);
      evalError = indexed?.error ?? null;
      const evalRecords = [score, result, indexed?.error ? null : indexed].filter(Boolean);
      for (const record of evalRecords) {
        assert.equal(record.id, id, `${id}: wrong evaluation ID`);
        assert.equal(record.buildStatus, build?.status ?? 'not_delivered', `${id}: evaluation build status differs from build record`);
        assert.equal(record.artifactVersion, artifactVersion, `${id}: build/eval artifact digest mismatch`);
      }
      for (const record of [preliminary, qualification]) {
        if (record?.game !== undefined) assert.equal(record.game, id, `${id}: wrong qualification game ID`);
        if (record?.buildStatus !== undefined) assert.equal(record.buildStatus, build?.status ?? 'not_delivered', `${id}: wrong qualification build status`);
      }
      if (delivered && (preliminary || qualification || sessions.length || evalRecords.length)) {
        const frozen = join(dir, 'frozen-build');
        if (await isType(frozen, 'isDirectory')) {
          assert.equal(await artifactDigest(frozen), artifactVersion, `${id}: frozen evaluation artifact digest mismatch`);
          evidence.frozen = link(frozen);
          binding = 'verified_frozen';
        } else {
          binding = evalRecords.length ? 'recorded_match' : 'unverified';
        }
      }
      assert(delivered || !sessions.length, `${id}: sessions exist without a delivered build`);
    }

    const gateFor = record => {
      if (!record) return null;
      const gate = record.status?.toUpperCase();
      assert(gates.includes(gate), `${id}: invalid qualification status`);
      return gate;
    };
    const preliminaryGate = gateFor(preliminary);
    const finalGate = gateFor(qualification) ?? score?.gate ?? null;
    if (score) assert(gates.includes(score.gate) && score.gate === finalGate, `${id}: score gate disagrees with qualification`);
    assert(delivered || [finalGate, preliminaryGate].every(gate => gate === null || gate === 'UNKNOWN'),
      `${id}: qualification verdict exists without a delivered build`);
    const trusted = binding !== 'unverified';
    const functional = trusted ? finalGate ?? preliminaryGate : null;
    const functionalStage = functional === null ? null : finalGate ? 'final' : 'preliminary';
    const coverage = scoreCoverage(score, functionalStage === 'final' ? functional : null, id);
    const missing = sum(Object.values(coverage), d => d.missingWeight);
    const lower = round(sum(Object.values(coverage), d => d.points ?? 0));
    const interval = functional === 'PASS' && functionalStage === 'final' ? [lower, round(lower + missing)] : null;
    let plannedSeats = null;
    if (evalPlan.has(id)) {
      const skipped = run.mode === 'offline' || (build && !delivered) || (trusted && preliminaryGate && preliminaryGate !== 'PASS');
      plannedSeats = skipped ? 0 : delivered ? run.seats : null;
    }
    assert(plannedSeats !== 0 || !sessions.length, `${id}: sessions exist for a skipped cohort`);
    rows.push({ id, title, delivery, artifactVersion, binding, functional, functionalStage, coverage,
      score: interval && missing === 0 ? lower : null, interval,
      cohort: cohort(trusted ? sessions : [], plannedSeats, evalPlan.has(id) ? run.minEligible : null), evalError, evidence });
  }

  const tally = (categories, read) => Object.fromEntries(categories.map(key => [key, rows.filter(row => read(row) === key).length]));
  const totals = { games: rows.length,
    delivery: tally([...buildStatuses, 'pending', 'not_planned', 'not_recorded'], row => row.delivery),
    functional: tally([...gates, 'not_recorded'], row => row.functionalStage === 'final' ? row.functional : 'not_recorded'),
    coverage: Object.fromEntries(dimensions.map(([key]) => [key, {
      points: observedSum(rows, row => row.coverage[key].points),
      ...Object.fromEntries(['measuredWeight', 'missingWeight', 'max'].map(field => [field, sum(rows, row => row.coverage[key][field])])),
    }])),
    cohort: Object.fromEntries(['recorded', 'errors', 'firstClears', 'eligible', 'continued'].map(key => [key,
      key === 'recorded' || key === 'errors' ? sum(rows, row => row.cohort[key]) : observedSum(rows, row => row.cohort[key])])),
  };
  const evidence = { builds: buildIndex ? link(buildIndexPath) : null, evaluation: run ? link(runPath) : null,
    evaluationIndex: evalIndex ? link(evalIndexPath) : null };
  const evaluationConfig = run ? { seatsPerGame: run.seats, minEligible: run.minEligible, qualificationDurationMs: run.durationMs ?? null } : null;
  return { source: 'OpenCode', buildRun: link(buildRoot), evaluationRun: evalRoot ? link(evalRoot) : null,
    mode: run?.mode ?? null, evaluationConfig, evidence, pending: pending.sort(), totals, rows };
}

function markdown({ buildRun, evaluationRun, mode, evaluationConfig, evidence, pending, totals, rows }) {
  const links = entries => entries.filter(([, path]) => path != null).map(([name, path]) => `[${name}](${path})`).join(' · ') || '—';
  const n = value => value ?? '—';
  const dims = ({ points, max, missingWeight }) => `${n(points)}/${max}; missing ${missingWeight}`;
  const counts = record => Object.entries(record).filter(([, count]) => count).map(([key, count]) => `${key}: ${count}`).join(', ');
  const c = totals.cohort;
  return [
    '# OpenCode campaign evidence', '',
    `Build run: ${links([['directory', buildRun], ['build index', evidence.builds]])}  `,
    `Evaluation run${mode ? ` (configured mode: ${mode})` : ''}: ${links([['directory', evaluationRun], ['run manifest', evidence.evaluation], ['evaluation index', evidence.evaluationIndex]])}`,
    ...(evaluationConfig ? [`Configured seats per game: ${evaluationConfig.seatsPerGame}; qualification duration: ${n(evaluationConfig.qualificationDurationMs)} ms; minimum eligible choices per game for continuation scoring: ${evaluationConfig.minEligible}.`] : []), '',
    `**${totals.games} games.** Delivery: ${counts(totals.delivery)}. Final functional status: ${counts(totals.functional)}.`,
    `Rubric coverage across the slate (not a campaign score): visual ${dims(totals.coverage.visual)}, core ${dims(totals.coverage.core)}, long ${dims(totals.coverage.long)}.`,
    `Model play: ${c.recorded} saved sessions (${c.errors} with errors); ${n(c.firstClears)} first clears; ${n(c.eligible)} eligible choices, ${n(c.continued)} actively continued.`, '',
    '— means unavailable or not applicable, not zero. Missing weight includes unmeasured items and games without a final pass. Intervals are conditional on a final functional pass; they bound the score without extrapolating. No reference results are included.',
    'First clears are independent model campaign completions, not scripted clears. Eligible choices are exits after a first clear or audited restarts; only continued play with an active turn counts as actively continued. Recorded sessions include errors; a dash for planned seats means the cohort was not established.',
    'Binding: **verified frozen** = rehashed eval artifact matches the build; **recorded match** = matching recorded digests, no frozen copy available; **unverified** = early eval evidence withheld until it can be bound to the build.', '',
    ...(pending.length ? [`${pending.length} JSON file(s) appeared incomplete at read time; their contents were omitted.`, ''] : []),
    '| ID | Delivery | Function | Visual /30 | Core /40 | Long /30 | Conditional /100 | First clears (saved/planned seats; errors) | Continuation (active/eligible) | Binding | Evidence |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(row => {
      const { cohort: c, evidence: { sessions = [], ...files }, coverage } = row;
      const functionText = row.functional ? `${row.functional}${row.functionalStage === 'preliminary' ? ' (preliminary)' : ''}` : '—';
      const score = row.score ?? (row.interval ? row.interval.join('–') : '—');
      const continuation = c.eligible === null ? '—' : c.eligible === 0 ? '0 eligible' : `${c.continued}/${c.eligible}`;
      const refs = links([...Object.entries(files), ...sessions.map(path => [decodeURIComponent(path.split('/').at(-2)), path])]);
      return `| ${row.id} | ${row.delivery} | ${functionText} | ${dims(coverage.visual)} | ${dims(coverage.core)} | ${dims(coverage.long)} | ${score} | ${n(c.firstClears)} (${c.recorded}/${n(c.planned)}; ${c.errors}) | ${continuation} | ${row.binding?.replaceAll('_', ' ') ?? '—'} | ${refs}${row.evalError ? ' (evaluation error; see index)' : ''} |`;
    }), '',
  ].join('\n');
}

const usage = 'Usage: node scripts/summarize-campaign-evidence.mjs --builds=OPENCODE-RUN [--eval=EVAL-RUN] [--format=markdown|json] [--link-base=DIR]\n'
  + 'Writes a repeatable snapshot to stdout, without API calls. Evidence links are relative to --link-base (default: cwd).';
try {
  const { values } = parseArgs({ options: { builds: { type: 'string' }, eval: { type: 'string' },
    format: { type: 'string', default: 'markdown' }, 'link-base': { type: 'string', default: '.' }, help: { type: 'boolean' } } });
  if (values.help) console.log(usage);
  else {
    assert(values.builds && ['markdown', 'json'].includes(values.format), usage);
    const snapshot = await summarize(resolve(values.builds), values.eval ? resolve(values.eval) : null, resolve(values['link-base']));
    process.stdout.write(values.format === 'json' ? JSON.stringify(snapshot, null, 2) + '\n' : markdown(snapshot));
  }
} catch (err) {
  console.error(`Campaign evidence: ${err.message}`);
  process.exitCode = 1;
}
