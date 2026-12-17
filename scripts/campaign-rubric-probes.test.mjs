import assert from 'node:assert/strict';
import test from 'node:test';
import { advance, initial, shiftOptions } from '../campaign/engine.mjs';
import { byId, games } from '../campaign/games.mjs';
import { fixtures, replay } from './campaign-fixtures.mjs';
import { actionsFor, tokenFor } from './campaign-native.mjs';
import { expectedObservation } from './campaign-observation.mjs';
import { assertProbeStep, ruleProbes } from './campaign-rubric-probes.mjs';

// Unit replay models the generated browser observation, not a DOM or engine hook.
function publicView(game, sector, state, events) {
  const denied = events.findLast(e => ['action_blocked', 'sector_failed', 'exit_denied'].includes(e.type));
  return {
    sector: String(sector + 1),
    turn: String(state.turn),
    status: sector === game.stages.length - 1 && state.status === 'cleared' ? 'complete' : state.status,
    code: denied?.code ?? denied?.type ?? '',
    board: expectedObservation(game, state),
  };
}

test('the supplemental rubric covers exactly G01–G20 with distinct, portable fixtures', async t => {
  assert.deepEqual(games.map(g => g.id), Array.from({ length: 20 }, (_, i) => `G${String(i + 1).padStart(2, '0')}`));
  const ids = new Set();
  for (const game of games) await t.test(game.id, () => {
    const probes = ruleProbes(game);
    assert.ok(probes.length > 0);
    const last = Math.max(...probes.map(p => p.sector));
    const canon = game.stages.slice(0, last + 1).map((_, sector) => fixtures(game, sector));
    for (const probe of probes) {
      const { id, sector, actions, intent, assertions } = probe;
      assert.ok(!ids.has(id), `Duplicate probe id: ${id}`);
      ids.add(id);
      assert.match(id, /^[a-z][a-z0-9-]+$/);
      assert.match(intent.en, /[a-z]{3}/i);
      assert.match(intent.zh, /\p{Script=Han}/u);
      assert.deepEqual(probe, JSON.parse(JSON.stringify(probe)), 'Probe must be serializable');
      assert.ok(Number.isInteger(sector) && sector >= 0 && sector < canon.length);
      assert.ok(actions.length > 0);
      assert.notDeepEqual(actions, canon[sector].win, 'Repeats the canonical clear');
      if (sector === 0) assert.notDeepEqual(actions, canon[0].loss, 'Repeats the primary denial');

      for (const [index, { level, win }] of canon.slice(0, sector).entries()) {
        assert.equal(replay(game, level, win).state.status, 'cleared', `Cannot advance from sector ${index}`);
      }
      const { level } = canon[sector];
      const targets = new Set();
      assert.ok(assertions.some(a => a.target.startsWith('board.')), `${id} has no board milestone`);
      assert.ok(assertions.some(a => a.step === actions.length - 1), `${id} has no final checkpoint`);
      for (const { step, target, expected } of assertions) {
        assert.ok(Number.isInteger(step) && step >= 0 && step < actions.length, `${id}: invalid action ${step}`);
        assert.match(target, /^(?:board\.[a-z]+|code|status|turn)$/i);
        assert.notEqual(expected, undefined);
        assert.ok(!targets.has(`${step}:${target}`), `${id}: duplicate checkpoint for ${target}`);
        targets.add(`${step}:${target}`);
      }

      let state = initial(game, level);
      for (const [step, action] of actions.entries()) {
        assert.equal(state.status, 'active', `${id}: input after terminal state`);
        const token = tokenFor(game, level, state, action);
        assert.ok(actionsFor(game).includes(token), `${id}: no browser token for ${action}`);
        if (game.family === 'operations') assert.equal(shiftOptions(game.mode, level, state)[Number(token) - 1].id, action);
        const result = advance(game, level, state, action);
        assert.ok(result.state !== state, `${id}, action ${step + 1}: unmapped/no-op input ${action}`);
        state = result.state;
        assertProbeStep(probe, step, publicView(game, sector, state, result.events));
      }
    }
  });
});

test('a wrong denial code or observation fails at its own checkpoint', () => {
  const game = byId.G11;
  const [probe] = ruleProbes(game);
  const { level } = fixtures(game, probe.sector);
  const { state } = replay(game, level, probe.actions.slice(0, 5));
  const refused = advance(game, level, state, probe.actions[5]);
  const view = publicView(game, probe.sector, refused.state, refused.events);
  assert.doesNotThrow(() => assertProbeStep(probe, 5, view));
  assert.throws(() => assertProbeStep(probe, 5, { ...view, code: 'mixed_flows' }), /disjoint-but-unfiltered, action 6: code/);
  assert.throws(() => assertProbeStep(probe, 5, { ...view, board: {} }), /disjoint-but-unfiltered, action 6: board\.routes/);
});

test('each lookup has its own mutable copy and handles unknown ids', () => {
  const first = ruleProbes(byId.G01);
  assert.deepEqual(first, ruleProbes('G01'));
  first[0].actions[0] = 'wait';
  first[0].assertions[0].expected.push(-1);
  assert.notDeepEqual(first, ruleProbes(byId.G01));
  assert.deepEqual(ruleProbes('toString'), []);
});
