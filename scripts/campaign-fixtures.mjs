import assert from 'node:assert/strict';
import { advance, compileGrid, dispatch, endpoints, initial, junctions, moves, shiftOptions } from '../campaign/engine.mjs';

const sorted = xs => [...xs].sort((a,b) => a - b);
export const expected = {
  G01: ['cargo_pushed', 'exit_denied'], G02: ['cargo_slid', 'exit_denied'],
  G03: ['gate_entered', 'gate_closed'], G04: ['floor_collapsed', 'collapsed_floor'],
  G05: ['marker_collected', 'exit_denied'], G06: ['lamp_recharged', 'light_depleted'],
  G07: ['ford_entered', 'flooded'], G08: ['portal_used', 'exit_denied'],
  G09: ['dispatch_accepted', 'rail_conflict'], G10: ['dispatch_accepted', 'cable_overload'],
  G11: ['dispatch_accepted', 'mixed_flows'], G12: ['dispatch_accepted', 'arrival_mismatch'],
  G13: ['fruit_spoiled', 'target_missed'], G14: ['operation', 'missed_demand'],
  G15: ['shipment_arrived', 'target_missed'], G16: ['operation', 'target_missed'],
  G17: ['sentinel_moved', 'enemy_contact'], G18: ['sentinel_moved', 'enemy_contact'],
  G19: ['decoy_used', 'enemy_contact'], G20: ['escort_delivered', 'exit_denied'],
};

const graphActions = paths => [...paths[0].slice(1), 'route2', ...paths[1].slice(1), 'dispatch'];
function solveNetwork(game, level, negative) {
  const find = (path, end) => {
    if (path.at(-1) === end) return [path];
    const tail = path.at(-1);
    return level.edges.flatMap(([a,b]) => {
      const other = a === tail ? b : b === tail ? a : null;
      return (other === end || junctions.includes(other)) && !path.includes(other) ? find([...path, other], end) : [];
    });
  };
  const [as, bs] = endpoints.map(([a,b]) => find([a], b));
  let win, loss;
  for (const a of as) for (const b of bs) {
    const outcome = dispatch(game.mode, level, [a,b]);
    const actions = graphActions([a,b]);
    if (outcome.ok && (!win || win.length > actions.length)) win = actions;
    if (outcome.code === negative && (!loss || loss.length > actions.length)) loss = actions;
  }
  return { win, loss };
}

function gridKey(game, l, s) {
  const phases = { pulse: 2, tide: 4, patrol: (l.patrol.length - 1) * 2,
    escort: (l.patrol.length - 1) * 2, chase: 2 };
  return JSON.stringify([s.turn % (phases[game.mode] || 1), s.at, s.crates, sorted(s.markers),
    sorted(s.spent), sorted(s.collapsed), s.charge, s.enemy, s.escort, s.recruited, s.pulses, s.stun]);
}

function search(game, level, wanted, negative) {
  const isShift = game.family === 'operations';
  const key = (s) => isShift ? JSON.stringify([s.turn, s.resources]) : gridKey(game, level, s);
  const base = initial(game, level);
  const first = { state: base, parent: null, action: null, covered: false };
  const queue = [first];
  const seen = new Set([`${key(base)}/false`]);
  const path = (item) => {
    const actions = [];
    for (let n = item; n.parent; n = n.parent) actions.push(n.action);
    return actions.reverse();
  };
  let win, loss;
  for (let i = 0; i < queue.length; i++) {
    if (i >= 350_000) throw new Error(`${game.id} ${level.name}: state search exceeded ceiling`);
    const parent = queue[i];
    const actions = isShift ? shiftOptions(game.mode, level, parent.state).filter(option => option.enabled).map(option => option.id)
      : [...Object.keys(moves), 'wait', ...(game.mode === 'decoy' ? ['pulse'] : [])];
    for (const action of actions) {
      const { state, events } = advance(game, level, parent.state, action, { trackSight: false });
      const covered = !wanted || parent.covered || events.some(e => e.type === wanted);
      const item = { state, parent, action, covered };
      if (!loss && negative && events.some(e => e.type === negative || e.code === negative)) loss = path(item);
      if (!win && state.status === 'cleared' && covered) win = path(item);
      if (win && (!negative || loss)) return { win, loss };
      if (state.status !== 'active' || state.turn === parent.state.turn) continue;
      const visit = `${key(state)}/${covered}`;
      if (!seen.has(visit)) {
        seen.add(visit);
        queue.push(item);
      }
    }
  }
  return { win, loss };
}

export function fixtures(game, n) {
  let level = game.stages[n];
  if (level.map) {
    level = compileGrid(level);
    assert.equal(level.cells.filter(x => x === '@').length, 1);
    assert.equal(level.cells.filter(x => x === 'x').length, 1);
    if (game.mode === 'portal') for (const pos of level.patrol) {
      assert.equal(level.patrol.filter(other => level.cells[other] === level.cells[pos]).length, 2);
    }
    if (['patrol','escort'].includes(game.mode)) {
      assert.ok(level.patrol.length > 1);
      for (const [i, pos] of level.patrol.entries()) if (i) {
        const prev = level.patrol[i - 1];
        assert.equal(Math.abs(pos % level.width - prev % level.width) +
          Math.abs(Math.floor(pos / level.width) - Math.floor(prev / level.width)), 1, 'Patrol must not teleport');
      }
    }
  }
  const [positive, negative] = n === 0 ? expected[game.id] : [];
  const result = game.family === 'network' ? solveNetwork(game, level, negative) : search(game, level, positive, negative);
  return { ...result, level, positive, negative };
}

export function replay(game, level, actions) {
  let state = initial(game, level);
  const events = [];
  for (const action of actions) {
    const result = advance(game, level, state, action);
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}
