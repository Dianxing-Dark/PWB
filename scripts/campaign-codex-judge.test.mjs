import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import { checkCodexJudgeAvailability, createCodexJudgeModel } from './campaign-codex-judge.mjs';
import { judgeCampaign } from './campaign-score.mjs';

const png = n => PNG.sync.write({ width: 1, height: 1, data: Buffer.from([n, 10, 20, 255]) });
const image = n => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${png(n).toString('base64')}` } });
const text = value => ({ type: 'text', text: value });
const schema = { type: 'object', additionalProperties: false, required: ['level', 'reason', 'frames'], properties: {
  level: { type: 'integer', enum: [-1, 0, 1, 2, 3, 4] }, reason: { type: 'string' }, frames: { type: 'array', items: { type: 'string' } },
} };
const reply = { level: 0, reason: 'Visible in F1.', frames: ['F1'] };
const input = { name: 'campaign_judge_appeal', system: '只评价本项。', parts: [text('评审锚点'), text('F1'), image(1)],
  schema, maxTokens: 500, temperature: 0 };
const supported = '--image --sandbox read-only --skip-git-repo-check --ephemeral --ignore-user-config --output-schema --output-last-message';
const secret = 'NOT_A_REAL_CREDENTIAL';

// Only the subprocess boundary is mocked; all staging, schema validation, rubric
// handling, and cleanup run normally. No test invokes the installed Codex CLI.
async function fakeCLI(t, { answer = () => JSON.stringify(reply), help = supported, login = 'Logged in using ChatGPT' } = {}) {
  const root = await mkdtemp(join(await realpath('/tmp'), 'pwb-codex-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const auth = join(root, 'auth.json'), bin = join(root, 'codex');
  await writeFile(auth, secret, { mode: 0o600 });
  await writeFile(bin, '', { mode: 0o700 });
  for (const [key, val] of Object.entries({ PATH: root, CODEX_HOME: root, OPENAI_API_KEY: secret,
    DASHSCOPE_API_KEY: secret, TMPDIR: root, HTTPS_PROXY: secret, OPENAI_BASE_URL: secret })) {
    const prev = process.env[key];
    t.after(() => { if (prev === undefined) delete process.env[key]; else process.env[key] = prev; });
    process.env[key] = val;
  }
  t.mock.method(os, 'platform', () => 'darwin');
  const calls = [];
  const mockFailures = [];
  t.after(() => assert.deepEqual(mockFailures, []));
  t.mock.method(childProcess, 'execFile', (file, [profileFlag, profile, cli, ...args], opts, cb) => {
    const stdin = new EventEmitter();
    stdin.end = async prompt => {
      try {
        const row = { file, profileFlag, profile, cli, args, opts, prompt };
        calls.push(row);
        row.auth = await readlink(join(opts.env.CODEX_HOME, 'auth.json'));
        if (args[0] === '--version') return cb(null, 'codex-cli 0.153.4\n', '');
        if (args[1] === '--help') return cb(null, help, '');
        if (args[0] === 'login') return cb(null, '', login);
        const schemaFile = args[args.indexOf('--output-schema') + 1];
        row.schema = JSON.parse(await readFile(schemaFile, 'utf8'));
        row.images = await Promise.all(args.flatMap((arg, i) => arg === '--image' ? [readFile(args[i + 1])] : []));
        row.cwdFilesMode = (await lstat(opts.cwd)).mode & 0o777;
        const output = answer(row);
        if (output instanceof Error) return cb(output, secret, secret);
        await writeFile(args[args.indexOf('--output-last-message') + 1], output);
        return cb(null, 'NOT the authoritative final answer', secret);
      } catch (error) {
        mockFailures.push(error);
        return cb(error);
      }
    };
    return { stdin };
  });
  return { calls, root, bin, auth };
}

test('stages each ordered packet in a fresh sandbox without API keys or overrides', async t => {
  const { calls, root, bin, auth } = await fakeCLI(t);
  const model = createCodexJudgeModel();
  assert.equal(calls.length, 0);
  const req = { ...input, parts: [...input.parts, text('F2'), image(2)] };
  const receipts = await Promise.all([model(req), model(input)]);
  assert.deepEqual(receipts, Array(2).fill({ content: reply, model: 'codex-cli', requestId: null, usage: null }));
  const [version, help, login, ...runs] = calls;
  assert.deepEqual([version.args, help.args, login.args], [['--version'], ['exec', '--help'], ['login', 'status']]);
  assert.equal(new Set([version.opts.cwd, ...runs.map(r => r.opts.cwd)]).size, 3);
  for (const row of calls) {
    const { cwd, env } = row.opts;
    assert.deepEqual(Object.keys(env).sort(), ['CODEX_HOME', 'HOME', 'PATH', 'TMPDIR']);
    assert(!cwd.startsWith(root));
    assert.equal(row.file, '/usr/bin/sandbox-exec');
    assert.equal(row.profileFlag, '-p');
    assert.equal(row.cli, bin);
    assert.equal(row.auth, auth);
    assert.match(row.profile, /\(deny process-fork\)/);
    assert.match(row.profile, /\(deny file-read\*\) \(deny file-write\*\)/);
    assert(row.profile.includes(`(literal ${JSON.stringify(auth)})`));
    assert(!row.profile.includes(`(subpath ${JSON.stringify(root)})`));
    assert(!row.profile.includes(`(subpath ${JSON.stringify(cwd)})`));
    assert(!JSON.stringify(row.opts).includes(secret));
    await assert.rejects(lstat(dirname(cwd)), { code: 'ENOENT' });
  }
  const multi = runs.find(run => run.images.length === 2);
  assert.deepEqual(multi.images, [png(1), png(2)]);
  assert.deepEqual(multi.schema, schema);
  assert.equal(multi.cwdFilesMode, 0o700);
  assert.match(multi.prompt, /只评价本项。[\s\S]*评审锚点\n\nF1\n\n\[Attachment 1\]\n\nF2\n\n\[Attachment 2\]/);
  assert(!multi.prompt.includes('data:image'));
  assert(!multi.prompt.includes(root));
  assert.deepEqual(multi.args.slice(0, 6), ['exec', '--ephemeral', '--sandbox', 'read-only', '--ignore-user-config', '--skip-git-repo-check']);
  assert(!multi.args.some(x => /^(-c|-m|--config|--model|--profile|--enable|--disable|--add-dir|--dangerously)/.test(x)));
  assert.equal(multi.args.at(-1), '-');
});

test('never starts a subprocess for a player request or unsupported evidence', async t => {
  const { calls } = await fakeCLI(t);
  const model = createCodexJudgeModel();
  await assert.rejects(model({ ...input, name: 'campaign_continuation' }), /not player/);
  for (const url of ['https://example.org/image.png', 'file:///repo/private.png', 'data:image/png;base64,A===']) {
    await assert.rejects(model({ ...input, parts: [{ type: 'image_url', image_url: { url } }] }), /base64 data URLs/);
  }
  assert.deepEqual(calls, []);
});

test('capability and auth checks are non-billed and fail closed', async t => {
  await t.test('reports a supported CLI and ChatGPT login', async t => {
    const { calls } = await fakeCLI(t);
    assert.deepEqual(await checkCodexJudgeAvailability(), { version: '0.153.4', auth: 'chatgpt' });
    assert.equal(calls.length, 3);
    assert(calls.every(c => !c.prompt));
  });
  await t.test('unsupported CLI', async t => {
    const { calls } = await fakeCLI(t, { help: supported.replace('--ephemeral', '') });
    await assert.rejects(createCodexJudgeModel()(input), /requires a CLI with read-only/);
    assert.equal(calls.length, 2);
  });
  await t.test('API key login', async t => {
    const { calls } = await fakeCLI(t, { login: `Logged in using an API key - ${secret}` });
    await assert.rejects(createCodexJudgeModel()(input), { message: 'Codex judge requires a ChatGPT CLI login, not an API key.' });
    assert.equal(calls.length, 3);
  });
  await t.test('missing CLI', async t => {
    const { calls, bin } = await fakeCLI(t);
    await rm(bin);
    await assert.rejects(createCodexJudgeModel()(input), /no local Codex CLI/);
    assert.equal(calls.length, 0);
  });
});

test('rejects malformed, off-schema, failed and timed-out judgments and cleans their files', async t => {
  const errors = [ ['```json\n{}\n```', /valid JSON judgment/], ['', /valid JSON judgment/],
    [JSON.stringify({ ...reply, level: 5 }), /did not match/], [JSON.stringify({ ...reply, extra: 1 }), /did not match/],
    [new Error(secret), /CLI failed/], [Object.assign(new Error(secret), { killed: true }), /timed out/] ];
  let i = 0;
  const { calls } = await fakeCLI(t, { answer: () => errors[i][0] });
  const model = createCodexJudgeModel();
  for (; i < errors.length; i++) {
    await assert.rejects(model(input), e => errors[i][1].test(e.message) && !e.message.includes(secret));
    await assert.rejects(lstat(dirname(calls.at(-1).opts.cwd)), { code: 'ENOENT' });
  }
  assert.equal(calls.length, 3 + errors.length); // No probing or retries after a model failure.
});

test('judgeCampaign retains evidence gates, item-specific references, and unknown versus zero', async t => {
  const { calls, root: out } = await fakeCLI(t, { answer: ({ prompt }) => JSON.stringify(
    prompt.includes('campaign_judge_coherence') ? { level: -1, reason: 'Need more evidence.', frames: [] } : reply,
  ) });
  const paths = ['entry.png', 'scene.png', ...[1, 2, 3, 4].map(n => `motion-${n}.png`)];
  for (const [i, path] of paths.entries()) await writeFile(join(out, path), png(i));
  const controlled = { entry: paths[0], scenes: paths.slice(0, 2), motion: { files: paths.slice(2), actions: ['left', 'right'] } };
  const game = { title: 'Test game', rule: 'Test rule' };
  const card = { items: Object.fromEntries(['appeal', 'coherence', 'feedback'].map(id => [id, ['low', 'mid', 'high']])) };
  const judgments = await judgeCampaign({ model: createCodexJudgeModel(), game, card, out, controlled, seats: [] });
  assert.equal(judgments.appeal.status, 'scored');
  assert.equal(judgments.appeal.level, 0);
  assert.deepEqual(judgments.appeal.files, ['entry.png']);
  assert.equal(judgments.coherence.level, null);
  assert.equal(judgments.coherence.receipt.content.level, -1);
  assert.equal(judgments.feedback.status, 'unknown'); // A scored feedback item must cite all four frames.
  assert.equal(judgments.feedback.receipt.content.level, 0);
  for (const key of ['decisions', 'pacing', 'learning']) {
    assert.equal(judgments[key].status, 'unknown');
    assert.equal(judgments[key].receipt, undefined);
  }
  assert.equal(calls.length, 6);
});
