export const moves = {
  up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0],
};
export const nodeIds = [...'ABCDEFGH'];
export const endpoints = [['A', 'G'], ['B', 'H']];
export const junctions = [...'CDEF'];
const edgeId = (a, b) => [a, b].sort().join('');
const event = (type, data = {}) => ({ type, ...data });
const unspent = (list, value) => !list.includes(value);
const lowTide = (turn) => turn % 4 < 2;
const hasGoal = (resources, goal) => Object.entries(goal).every(([key, count]) => resources[key] >= count);

export function compileGrid(level) {
  const width = level.map[0].length, height = level.map.length;
  if (level.map.some(row => row.length !== width)) throw new Error(`Nonrectangular sector: ${level.name}`);
  const cells = [...level.map.join('')];
  const indexes = (test) => cells.flatMap((tile, i) => test(tile) ? [i] : []);
  const patrol = indexes(tile => /[1-9]/.test(tile)).sort((a, b) => Number(cells[a]) - Number(cells[b]));
  const portals = Object.fromEntries(patrol.map(i => [i, patrol.find(j => j !== i && cells[j] === cells[i])]));
  return { ...level, cells, width, height, patrol, portals, start: cells.indexOf('@'), exit: cells.indexOf('x'),
    markers: indexes(tile => tile === 's'), crates: indexes(tile => /[ab]/.test(tile)),
    dock: { a: cells.indexOf('A'), b: cells.indexOf('B') }, escort: cells.indexOf('v'), enemy: cells.indexOf('e') };
}

function neighbor(grid, at, [dx, dy]) {
  const x = at % grid.width + dx, y = Math.floor(at / grid.width) + dy;
  return x < 0 || x >= grid.width || y < 0 || y >= grid.height ? -1 : y * grid.width + x;
}

export function visibleCells(grid, start) {
  const visible = new Set([start]);
  let front = [start];
  for (let depth = 0; depth < 2; depth++) {
    const next = [];
    for (const i of front) for (const delta of Object.values(moves)) {
      const j = neighbor(grid, i, delta);
      if (j < 0 || visible.has(j)) continue;
      visible.add(j);
      if (grid.cells[j] !== '#') next.push(j);
    }
    front = next;
  }
  return visible;
}

export function initial(game, level) {
  const state = { turn: 0, status: 'active', message: '' };
  if (game.family === 'network') return { ...state, selected: 0, routes: endpoints.map(([start]) => [start]) };
  if (game.family === 'operations') return { ...state, resources: { ...level.initial } };
  const { start, crates, escort } = level;
  const enemy = ['patrol','escort'].includes(game.mode) ? level.patrol[0] : level.enemy;
  return { ...state, at: start, crates: [...crates], markers: [], spent: [], collapsed: [],
    seen: game.family === 'survey' ? [...visibleCells(level, start)] : [], charge: level.charge,
    enemy, escort, recruited: false, pulses: game.mode === 'decoy' ? 1 : 0, stun: 0 };
}

function chase(grid, from, target, safe) {
  if (safe && grid.cells[target] === '+') return from;
  const seen = new Set([from]);
  const queue = [[from, from]];
  for (let k = 0; k < queue.length; k++) {
    const [at, first] = queue[k];
    for (const delta of Object.values(moves)) {
      const j = neighbor(grid, at, delta);
      if (j < 0 || seen.has(j) || grid.cells[j] === '#' || (safe && grid.cells[j] === '+')) continue;
      const step = at === from ? j : first;
      if (j === target) return step;
      seen.add(j);
      queue.push([j, step]);
    }
  }
  return from;
}

const blocked = (state, code, message) => ({ state: { ...state, message }, events: [event('action_blocked', { code })] });
const applied = (state, events = []) => ({ state, events });
function end(state, events, win, code, message) {
  state.status = win ? 'cleared' : 'failed';
  state.message = message;
  events.push(event(win ? 'sector_cleared' : 'sector_failed', { code }));
  return applied(state, events);
}

function gridStep(game, grid, state, action, trackSight) {
  const { mode, family } = game;
  const { cells } = grid;
  const delta = moves[action];
  const turn = state.turn + 1;
  if (!delta && action !== 'wait' && !(mode === 'decoy' && action === 'pulse')) return applied(state);
  if (action === 'pulse' && !state.pulses) return blocked(state, 'no_pulse', 'No decoy pulse remains.');
  const gate = (i) => cells[i] === 'g' && turn % 2 !== 0;
  const hard = (i) => i < 0 || cells[i] === '#' || state.collapsed.includes(i);
  const s = { ...state, turn, message: '' };
  const events = [];
  if (delta) {
    const next = neighbor(grid, state.at, delta);
    if (state.collapsed.includes(next)) return blocked(state, 'collapsed_floor', 'The collapsed floor cannot be crossed again.');
    if (hard(next)) return blocked(state, 'terrain', 'That way is blocked.');
    if (gate(next)) return blocked(state, 'gate_closed', 'Gate is closed for the next turn. Wait, then try.');
    if (mode === 'tide' && cells[next] === '~' && !lowTide(turn)) {
      return blocked(state, 'high_tide', 'High water blocks the ford.');
    }
    const crate = state.crates.indexOf(next);
    if (crate !== -1) {
      const clear = (i) => !hard(i) && !gate(i) && !state.crates.includes(i);
      let dst = neighbor(grid, next, delta), slides = 0;
      if (!clear(dst)) return blocked(state, gate(dst) ? 'gate_closed' : 'crate_blocked', 'The crate cannot move that way.');
      if (cells[dst] === 'g') events.push(event('gate_entered', { entity: 'crate', at: dst }));
      if (mode === 'ice') while (cells[dst] === 'i') {
        const farther = neighbor(grid, dst, delta);
        if (!clear(farther)) break;
        dst = farther;
        slides++;
      }
      s.crates = state.crates.with(crate, dst);
      events.push(event('cargo_pushed', { crate: cells[grid.crates[crate]], from: next, to: dst, slides }));
      if (slides) events.push(event('cargo_slid', { steps: slides }));
    }
    s.at = next;
    events.push(event('player_moved', { from: state.at, to: next }));
    if (cells[next] === 'g') events.push(event('gate_entered', { entity: 'player', at: next }));
    if (cells[next] === '~') events.push(event('ford_entered', { at: next, turn }));
    if (mode === 'fragile' && cells[state.at] === 'f') {
      s.collapsed = [...state.collapsed, state.at];
      events.push(event('floor_collapsed', { at: state.at }));
    }
    if (mode === 'portal' && grid.portals[next] !== undefined) {
      s.at = grid.portals[next];
      events.push(event('portal_used', { from: next, to: s.at }));
    }
  } else if (action === 'wait') events.push(event('waited'));

  if (action === 'pulse') {
    s.pulses--;
    s.stun = 4;
    events.push(event('decoy_used'));
  }
  if (mode === 'charge') s.charge--;
  if (cells[s.at] === '+' && unspent(state.spent, s.at) && ['charge','decoy'].includes(mode)) {
    s.spent = [...state.spent, s.at];
    if (mode === 'charge') s.charge = grid.charge;
    else s.pulses++;
    events.push(event(mode === 'charge' ? 'lamp_recharged' : 'decoy_refilled', { at: s.at }));
  }
  if (cells[s.at] === 's' && unspent(state.markers, s.at)) {
    s.markers = [...state.markers, s.at];
    events.push(event('marker_collected', { at: s.at }));
  }
  if (family === 'survey' && trackSight) s.seen = [...new Set([...state.seen, ...visibleCells(grid, s.at)])];

  if (family === 'pursuit') {
    if (s.at === state.enemy) return end(s, events, false, 'enemy_contact', 'You ran into the sentinel.');
    if (mode === 'escort') {
      if (state.recruited && delta) s.escort = state.at;
      if (!state.recruited && s.at === state.escort) {
        s.recruited = true;
        events.push(event('escort_recruited'));
      }
      if (s.recruited && s.escort === state.enemy) {
        return end(s, events, false, 'escort_contact', 'The gardener walked into the sentinel.');
      }
    }
    if (mode === 'patrol' || mode === 'escort') {
      const span = grid.patrol.length - 1;
      const phase = turn % (span * 2);
      s.enemy = grid.patrol[phase > span ? 2 * span - phase : phase];
    } else if (s.stun) s.stun--;
    else if (mode === 'decoy' || turn % 2 === 0) s.enemy = chase(grid, s.enemy, s.at, mode === 'chase');
    if (s.enemy !== state.enemy) events.push(event('sentinel_moved', { from: state.enemy, to: s.enemy }));
    if (s.at === s.enemy || (s.recruited && s.escort === s.enemy)) {
      return end(s, events, false, s.at === s.enemy ? 'enemy_contact' : 'escort_contact', 'Intercepted by the sentinel.');
    }
  }
  if (mode === 'tide' && cells[s.at] === '~' && !lowTide(turn)) {
    return end(s, events, false, 'flooded', 'The rising tide caught you on the ford.');
  }
  if (mode === 'charge' && s.charge <= 0) return end(s, events, false, 'light_depleted', 'The lamp went dark.');

  if (s.at === grid.exit) {
    const cargoReady = s.crates.every((pos, i) => grid.dock[cells[grid.crates[i]]] === pos);
    const markersReady = s.markers.length === grid.markers.length;
    const escortReady = mode !== 'escort' || (s.recruited && (s.at === s.escort ||
      Object.values(moves).some(d => neighbor(grid, s.at, d) === s.escort)));
    if (cargoReady && markersReady && escortReady) {
      if (mode === 'escort') {
        s.escort = s.at;
        events.push(event('escort_delivered'));
      }
      return end(s, events, true, 'exit_ready', 'Sector cleared.');
    }
    s.message = 'Exit locked: finish the remaining objectives first.';
    events.push(event('exit_denied'));
  }
  return applied(s, events);
}

export function dispatch(mode, level, routes) {
  const refusal = (code, message) => ({ ok: false, code, message });
  const edges = new Map(level.edges.map(([a, b, cost]) => [edgeId(a, b), cost]));
  if (routes.length !== 2 || routes.some((path, i) => path[0] !== endpoints[i][0] || path.at(-1) !== endpoints[i][1]
    || path.slice(1,-1).some(node => !junctions.includes(node))
    || new Set(path).size !== path.length || path.slice(1).some((node, t) => !edges.has(edgeId(path[t], node))))) {
    return refusal('incomplete_routes', 'Both routes must connect their own endpoints through neighboring nodes.');
  }
  const measure = (path) => path.slice(1).map((b, i) => edgeId(path[i], b));
  const used = routes.map(measure);
  const times = used.map(path => path.reduce((sum, id) => sum + edges.get(id), 0));
  if (mode === 'rail') {
    const [a,b] = routes;
    for (let t = 1; t < Math.min(a.length, b.length); t++) {
      if (a[t] === b[t] || (a[t] === b[t-1] && b[t] === a[t-1])) {
        return refusal('rail_conflict', `Collision in tick ${t}: the trains share a node or swap a track.`);
      }
    }
  } else if (mode === 'power') {
    const overload = used[0].find(id => used[1].includes(id) && !level.heavy.includes(id));
    if (overload) return refusal('cable_overload', `Cable ${overload} is overloaded (4 on capacity 2).`);
  } else if (mode === 'water') {
    const mixed = routes[0].find(node => routes[1].includes(node));
    if (mixed) return refusal('mixed_flows', `The two flows mix at ${mixed}.`);
    if (level.via.some((list, i) => list.some(node => !routes[i].includes(node)))) {
      return refusal('filter_skipped', 'One route skips a required filter.');
    }
  } else if (mode === 'sync') {
    if (times[0] !== times[1]) return refusal('arrival_mismatch', `Pulses arrive on different beats (${times.join(' vs ')}).`);
    if (times[0] > level.deadline) return refusal('late_arrival', `Both pulses miss the deadline (${times[0]} > ${level.deadline}).`);
  }
  return { ok: true, code: 'dispatch_ok', message: 'Dispatch accepted.', times };
}

function networkStep(game, level, state, action) {
  if (action === 'dispatch') {
    const result = dispatch(game.mode, level, state.routes);
    if (!result.ok) return blocked(state, result.code, result.message);
    return end({ ...state, turn: state.turn + 1 }, [event('dispatch_accepted', { times: result.times })],
      true, result.code, `${result.message} Route timings: ${result.times.join(' / ')}.`);
  }
  if (action === 'route1' || action === 'route2') return applied({ ...state, selected: Number(action.at(-1)) - 1 });
  const path = state.routes[state.selected];
  if (action === 'undo') return applied({ ...state, message: '', routes: state.routes.with(state.selected,
    path.length > 1 ? path.slice(0, -1) : path) }, [event('route_edited')]);
  if (!nodeIds.includes(action)) return applied(state);
  const endNode = endpoints[state.selected][1];
  if (path.at(-1) === endNode || (action !== endNode && !junctions.includes(action))) {
    return blocked(state, 'route_terminal', 'Use C–F as junctions. Each route stops at its own destination.');
  }
  if (path.includes(action) || !level.edges.some(([a,b]) => edgeId(a,b) === edgeId(path.at(-1),action))) {
    return blocked(state, 'route_edge', `${action} is not an unused neighbor of ${path.at(-1)}.`);
  }
  return applied({ ...state, turn: state.turn + 1, message: '', routes: state.routes.with(state.selected, [...path, action]) },
    [event('route_edited', { route: state.selected, node: action })]);
}

export function shiftOptions(mode, level, state) {
  const { resources: r, turn } = state;
  const day = level.days[turn];
  const option = (id, title, enabled, effects) => ({ id, title, enabled, effects });
  let choices = [];
  if (mode === 'orchard') choices = [option('pick', 'Pick +2 fruit', true, { fruit: 2 }),
    option('dry', 'Dry 2 fruit', day === 'sun' && r.fruit >= 2, { fruit: -2, stores: 2 }),
    option('jar', 'Preserve 1 in a jar', r.jars > 0 && r.fruit >= 1, { jars: -1, fruit: -1, stores: 1 })];
  if (mode === 'battery') choices = [option('solar', 'Bank sunlight', day === 'sun' && r.power < 6, { power: Math.min(3, 6 - r.power) }),
    option('fuel', 'Burn backup fuel', r.fuel > 0 && r.power < 6, { fuel: -1, power: Math.min(2, 6 - r.power) }),
    option('serve', 'Serve today’s demand', typeof day === 'number' && r.power >= day, { power: -day, served: 1 })];
  if (mode === 'workshop') choices = [option('cut', 'Cut cloth', r.cloth > 0, { cloth: -1, panels: 2 }),
    option('machine', 'Machine brass', r.brass > 0, { brass: -1, gears: 1 }),
    option('assemble', 'Assemble a kit', r.panels >= 2 && r.gears > 0, { panels: -2, gears: -1, kits: 1 })];
  if (mode === 'market') choices = [option('buy', `Buy at ${day}`, r.cash >= day, { cash: -day, copper: 1 }),
    option('sell', `Sell at ${day}`, r.copper > 0, { cash: day, copper: -1 }),
    option('contract', 'Fill forward order', level.windows.includes(turn) && r.copper >= 2, { contracts: 1, copper: -2, cash: 10 })];
  return [...choices, option('wait', 'Pass this turn', true, {})];
}

function shiftStep(game, level, state, action) {
  const option = shiftOptions(game.mode, level, state).find(entry => entry.id === action);
  if (!option) return applied(state);
  if (!option.enabled) return blocked(state, 'prerequisite', 'That action is not available this turn.');
  const day = level.days[state.turn];
  const r = { ...state.resources };
  const s = { ...state, turn: state.turn + 1, resources: r, message: '' };
  const events = [event('operation', { action })];
  for (const [resource, delta] of Object.entries(option.effects)) r[resource] += delta;
  if (game.mode === 'orchard' && day === 'rain' && r.fruit > 0) {
    r.fruit--;
    events.push(event('fruit_spoiled'));
  }
  if (game.mode === 'battery' && typeof day === 'number' && action !== 'serve') {
    return end(s, events, false, 'missed_demand', `A critical demand of ${day} was missed.`);
  }
  if (level.shipments && ['cloth','brass'].includes(day)) {
    r[day]++;
    events.push(event('shipment_arrived', { resource: day }));
    s.message = `Shipment received: +1 ${day}.`;
  }
  if (s.turn === level.days.length) {
    const meets = hasGoal(r, level.goal);
    return end(s, events, meets, meets ? 'target_met' : 'target_missed',
      meets ? 'End-of-shift targets met.' : 'The shift ended before you met all targets.');
  }
  return applied(s, events);
}

export function advance(game, level, state, action, { trackSight = true } = {}) {
  if (state.status !== 'active') return applied(state);
  if (game.family === 'network') return networkStep(game, level, state, action);
  if (game.family === 'operations') return shiftStep(game, level, state, action);
  return gridStep(game, level, state, action, trackSight);
}
