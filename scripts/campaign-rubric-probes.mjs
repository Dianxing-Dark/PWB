import assert from 'node:assert/strict';

// These are additional checks from pilot/experience/campaign-*.mjs, not the
// fixtures.win / fixtures.loss qualification gate. Inputs begin at the fresh
// entry of `sector` (zero based). Clear any preceding sectors normally first.
// The checkpoints are fixed expectations, not computed from advance().
const directions = { U: 'up', R: 'right', D: 'down', L: 'left', W: 'wait', P: 'pulse' };
const steps = script => script.split(' ');
const grid = script => [...script].map(key => directions[key]);
const routes = (first, second) => [[...first], [...second]];

const probe = (id, sector, actions, en, zh, ...checkpoints) => ({
  id, sector, actions, intent: { en, zh },
  assertions: checkpoints.flatMap(([step, fields]) => Object.entries(fields).map(([target, expected]) => ({
    step, target, expected,
  }))),
});

const probes = {
  G01: [
    probe('swapped-docks', 1, grid('URRRDRUDDLLLULDUUUL'),
      'Occupying both sockets with the letters swapped does not unlock the exit.',
      '两只箱都占了槽但字母互换，出口仍不放行。',
      [14, { 'board.crates': [15, 47], status: 'active' }], // a on B, b on A (row-major crate order)
      [18, { 'board.crates': [15, 47], 'board.at': 10, status: 'active', code: 'exit_denied' }]),
  ],
  G02: [
    probe('ice-stops-before-crate', 1, grid('RULUURDDLDR'),
      'Slide only to the last free ice tile before the other crate; the player advances one tile.',
      '箱子只滑到另一只箱前的最后一格空冰面，玩家仅前进一步。',
      [9, { 'board.at': 42, 'board.crates': [43, 46], turn: '10' }],
      [10, { 'board.at': 43, 'board.crates': [45, 46], turn: '11', status: 'active' }]),
  ],
  G03: [
    probe('gate-controls-player-too', 0, grid('RWRRWR'),
      'Even turns admit the crate and then the player; a closed gate stops either without advancing time.',
      '偶数回合先允许箱子、再允许玩家进闸；闭闸拒绝两者且不走时钟。',
      [0, { 'board.at': 20, 'board.crates': [21], turn: '0', code: 'gate_closed' }],
      [2, { 'board.at': 21, 'board.crates': [22], turn: '2' }],
      [3, { 'board.at': 21, 'board.crates': [22], turn: '2', code: 'gate_closed' }],
      [5, { 'board.at': 22, 'board.crates': [23], turn: '4', status: 'active' }]),
  ],
  G04: [
    probe('collapse-only-on-departure', 0, grid('RRWRLDRRULL'),
      'A crate, arrival, and waiting do not break the tile. Leaving does, and neither player nor crate can enter the hole.',
      '箱压、踏入和原地等候都不会压塌裂纹地板；离开才坍塌，之后人和箱都不能进缺口。',
      [0, { 'board.crates': [22], 'board.collapsed': [] }],
      [1, { 'board.at': 22, 'board.collapsed': [] }],
      [2, { 'board.at': 22, 'board.collapsed': [], turn: '3' }],
      [3, { 'board.at': 23, 'board.collapsed': [22] }],
      [4, { 'board.at': 23, 'board.collapsed': [22], turn: '4', code: 'collapsed_floor' }],
      [10, { 'board.at': 24, 'board.crates': [23], 'board.collapsed': [22], turn: '9', code: 'crate_blocked' }]),
  ],
  G05: [
    probe('marker-is-not-counted-twice', 0, grid('DDDRL'),
      'Leave and step on the same cairn again without gaining another marker.',
      '离开后重新踏上同一石标，不增加收集数。',
      [2, { 'board.at': 45, 'board.markers': [45] }],
      [3, { 'board.at': 46, 'board.markers': [45] }],
      [4, { 'board.at': 45, 'board.markers': [45], turn: '5', status: 'active' }]),
  ],
  G06: [
    probe('last-charge-refill-once', 0, grid('WWWWWWWRRRWLR'),
      'A fresh station refills on the last charge; neither waiting on it nor returning refills it again.',
      '最后一格灯量也能在新电站补满；原地等待或折返都不能重复补给。',
      [8, { 'board.charge': 1, 'board.spent': [] }],
      [9, { 'board.at': 15, 'board.charge': 10, 'board.spent': [15], status: 'active' }],
      [10, { 'board.at': 15, 'board.charge': 9, 'board.spent': [15] }],
      [12, { 'board.at': 15, 'board.charge': 7, 'board.spent': [15], turn: '13' }]),
    probe('dark-at-ready-exit', 0, grid('RRRDRRDRRUURDDDUUU'),
      'The lamp running out takes precedence over reaching the exit with all markers.',
      '即使石标已齐并踏上出口，灯在该回合熄灭仍先判失败。',
      [16, { 'board.at': 31, 'board.charge': 1, 'board.markers': [53], status: 'active' }],
      [17, { 'board.at': 20, 'board.charge': 0, 'board.markers': [53], status: 'failed', code: 'light_depleted' }]),
  ],
  G07: [
    probe('ford-entry-and-escape', 0, grid('RRDWWRWWRWR'),
      'High water refuses entry from shore; both low turns are safe, and moving onto shore on the rising turn is safe too.',
      '高水时从岸上进浅滩会被拒；两个低潮回合都安全，涨潮当回合及时上岸也不会失败。',
      [5, { 'board.at': 25, turn: '5', status: 'active', code: 'high_tide' }],
      [8, { 'board.at': 26, turn: '8', status: 'active' }],
      [9, { 'board.at': 26, turn: '9', status: 'active' }],
      [10, { 'board.at': 27, turn: '10', status: 'active' }]),
  ],
  G08: [
    probe('two-pairs-and-reentry', 1, grid('RRDWURUD'),
      'Use both numbered pairs. Waiting on a landing pad does not teleport; stepping off and re-entering does.',
      '分别使用两组同号传送板；落点原地等待不传送，离开后重新踏入才会返回。',
      [2, { 'board.at': 51, turn: '3' }], // 1: 33 -> 51
      [3, { 'board.at': 51, turn: '4' }],
      [5, { 'board.at': 57, turn: '6' }], // 2: 37 -> 57
      [6, { 'board.at': 42, turn: '7' }],
      [7, { 'board.at': 37, turn: '8', status: 'active' }]),
  ],
  G09: [
    probe('head-on-swap-and-repair', 2, steps('D C G route2 C D E H dispatch route1 undo undo F G dispatch'),
      'Swapping C and D head-on is a collision even without a same-tick shared node. Edit the refused route in place and dispatch again.',
      '即使没有同拍同格，迎面互换 C、D 也算碰撞；保留线路就地编辑后可以再发车。',
      [8, { 'board.routes': routes('ADCG', 'BCDEH'), 'board.selected': 1, turn: '7', status: 'active', code: 'rail_conflict' }],
      [11, { 'board.routes': routes('AD', 'BCDEH'), 'board.selected': 0, turn: '7' }],
      [14, { 'board.routes': routes('ADFG', 'BCDEH'), turn: '10', status: 'complete' }]),
    probe('staggered-switch', 0, steps('C D G route2 F C E H dispatch'),
      'Two trains may use C on different ticks.',
      '两列车错拍经过同一道岔 C 可以发车。',
      [8, { 'board.routes': routes('ACDG', 'BFCEH'), status: 'cleared' }]),
  ],
  G10: [
    probe('shared-heavy-cable', 0, steps('C D G dispatch route2 C D H dispatch'),
      'One completed route is insufficient; two can share the starred C–D cable at load four.',
      '只有一路接通不能供电；两路可共用带星的 C–D 重载线，总负载为四。',
      [3, { 'board.routes': routes('ACDG', 'B'), turn: '3', status: 'active', code: 'incomplete_routes' }],
      [8, { 'board.routes': routes('ACDG', 'BCDH'), status: 'cleared' }]),
    probe('shared-node-is-not-a-shared-cable', 0, steps('C D G route2 C F H dispatch'),
      'Both lines can use C while drawing on entirely different cables.',
      '两路可以共用节点 C，只要不共用普通电缆。',
      [7, { 'board.routes': routes('ACDG', 'BCFH'), status: 'cleared' }]),
  ],
  G11: [
    probe('disjoint-but-unfiltered', 1, steps('D G route2 C H dispatch route1 undo E G dispatch'),
      'Separate complete routes still fail if fresh water skips filter E. Inserting E fixes the same attempt.',
      '两条完整且不相交的线路仍会因淡水漏过 E 被拒；就地补入 E 后可通行。',
      [5, { 'board.routes': routes('ADG', 'BCH'), turn: '4', status: 'active', code: 'filter_skipped' }],
      [7, { 'board.routes': routes('AD', 'BCH'), 'board.selected': 0, turn: '4' }],
      [10, { 'board.routes': routes('ADEG', 'BCH'), turn: '7', status: 'cleared' }]),
  ],
  G12: [
    probe('weighted-exact-deadline', 1, steps('C F G route2 D H dispatch undo E F H dispatch'),
      'After the unequal arrival is refused, lengthen the second route: three edges and four edges both take six beats, exactly the deadline.',
      '异拍被拒后延长第二路；三条边和四条边的耗时都为六拍，恰好到截止拍允许通过。',
      [6, { 'board.routes': routes('ACFG', 'BDH'), turn: '5', status: 'active', code: 'arrival_mismatch' }],
      [11, { 'board.routes': routes('ACFG', 'BDEFH'), turn: '9', status: 'cleared' }]),
    probe('equal-but-late', 2, steps('C E F G route2 D C E F H dispatch'),
      'Both routes take nine beats, so equal arrival still fails the six-beat deadline.',
      '两路虽同为九拍，却超过六拍截止，仍被拒绝。',
      [10, { 'board.routes': routes('ACEFG', 'BDCEFH'), turn: '9', status: 'active', code: 'late_arrival' }]),
  ],
  G13: [
    probe('rain-before-and-after-action', 1, steps('pick dry jar'),
      'Drying with enough fruit still fails in rain without using the day. Jarring protects one fruit before the other spoils.',
      '雨日即使果实足够也不能晾晒，且不走日；先装罐保住一果，之后剩余的一果才雨损。',
      [0, { 'board.resources': { fruit: 2, jars: 2, stores: 0 }, turn: '1' }],
      [1, { 'board.resources': { fruit: 2, jars: 2, stores: 0 }, turn: '1', status: 'active', code: 'prerequisite' }],
      [2, { 'board.resources': { fruit: 0, jars: 1, stores: 1 }, turn: '2' }]),
  ],
  G14: [
    probe('storage-cap-and-demand-prerequisite', 2, steps('fuel solar serve serve solar serve wait serve'),
      'Charging from four caps at six; a three-unit demand cannot be served with two units and the refusal does not use the day.',
      '从四格充电时封顶六格；只有两格电不能满足三格需求，拒绝不走日。',
      [0, { 'board.resources': { power: 4, fuel: 1, served: 0 } }],
      [1, { 'board.resources': { power: 6, fuel: 1, served: 0 }, turn: '2' }],
      [2, { 'board.resources': { power: 3, fuel: 1, served: 1 }, turn: '3' }],
      [7, { 'board.resources': { power: 2, fuel: 1, served: 3 }, turn: '7', status: 'active', code: 'prerequisite' }]),
    probe('all-demand-served-without-reserve', 2, steps('wait solar serve serve solar serve fuel serve'),
      'Four successful services do not satisfy the separate one-unit end-of-shift reserve.',
      '四次需求全部供电仍不能代替收班须留一格电的目标。',
      [7, { 'board.resources': { power: 0, fuel: 1, served: 4 }, turn: '8', status: 'failed', code: 'target_missed' }]),
  ],
  G15: [
    probe('shipment-cannot-fund-same-day-action', 0, steps('machine machine cut machine'),
      'The brass on day two cannot fund that day’s action; a legal cut receives it, and it can be used the next day.',
      '第二日到货的黄铜不能用于当天加工；合法裁布后才入库，次日可用。',
      [1, { 'board.resources': { cloth: 1, brass: 0, panels: 0, gears: 1, kits: 0 }, turn: '1', status: 'active', code: 'prerequisite' }],
      [2, { 'board.resources': { cloth: 0, brass: 1, panels: 2, gears: 1, kits: 0 }, turn: '2' }],
      [3, { 'board.resources': { cloth: 0, brass: 0, panels: 2, gears: 2, kits: 0 }, turn: '3' }]),
    probe('kits-without-panel-reserve', 1, steps('machine assemble cut wait machine assemble wait'),
      'Two completed kits are insufficient when the final panel reserve is short.',
      '即使两套都已组好，收班裁片储备不足仍不能通过。',
      [6, { 'board.resources': { cloth: 1, brass: 0, panels: 0, gears: 0, kits: 2 }, turn: '7', status: 'failed', code: 'target_missed' }]),
  ],
  G16: [
    probe('contract-window-and-stock', 0, steps('buy buy contract sell contract buy wait contract'),
      'A contract needs both an open window and two copper. Each failed attempt preserves the day and stock; a legal fill pays ten.',
      '交约必须同时满足星标窗口与两份铜；两次拒绝均不耗日或库存，合法交约得十现金。',
      [2, { 'board.resources': { cash: 1, copper: 2, contracts: 0 }, turn: '2', status: 'active', code: 'prerequisite' }],
      [4, { 'board.resources': { cash: 8, copper: 1, contracts: 0 }, turn: '3', status: 'active', code: 'prerequisite' }],
      [6, { 'board.resources': { cash: 5, copper: 2, contracts: 0 }, turn: '5' }],
      [7, { 'board.resources': { cash: 15, copper: 0, contracts: 1 }, turn: '6', status: 'cleared' }]),
    probe('cash-without-contract', 0, steps('buy buy sell buy sell sell'),
      'Surpassing the cash target does not substitute for a missing contract.',
      '现金超标也不能代替未完成的合约。',
      [5, { 'board.resources': { cash: 15, copper: 0, contracts: 0 }, status: 'failed', code: 'target_missed' }]),
    probe('contract-without-cash', 0, steps('buy buy sell buy buy contract'),
      'Meeting the contract target does not substitute for the cash shortfall.',
      '合约达标也不能代替不足的现金。',
      [5, { 'board.resources': { cash: 11, copper: 1, contracts: 1 }, status: 'failed', code: 'target_missed' }]),
  ],
  G17: [
    probe('patrol-reversal-and-interception', 0, grid('URRRDDWR'),
      'A wall does not advance the patrol, which reverses without pausing. An empty tile can be the sentinel’s next landing square.',
      '撞墙不推进巡逻；哨兵到端点不停顿即折返，当前空格也可能是它的下一落点。',
      [0, { 'board.enemy': 37, turn: '0', code: 'terrain' }],
      [4, { 'board.enemy': 61, turn: '4' }],
      [5, { 'board.enemy': 50, turn: '5' }],
      [6, { 'board.at': 37, 'board.enemy': 39, turn: '6', status: 'active' }],
      [7, { 'board.at': 38, 'board.enemy': 38, turn: '7', status: 'failed', code: 'enemy_contact' }]),
  ],
  G18: [
    probe('refuge-even-turn-odd-departure', 0, grid('RRRRRRRRLLLWR'),
      'On an even turn a nearby echo does not approach a player on refuge; leaving on the following odd turn postpones the pursuit.',
      '近处的追踪者在偶数回合也不逼近庇护格上的玩家；下一奇数回合离格仍不会触发追击。',
      [9, { 'board.at': 18, 'board.enemy': 19, turn: '10' }],
      [11, { 'board.at': 17, 'board.enemy': 19, turn: '12', status: 'active' }],
      [12, { 'board.at': 18, 'board.enemy': 19, turn: '13', status: 'active' }]),
  ],
  G19: [
    probe('jam-clock-and-one-use-refill', 0, grid('DDRPPRDUD'),
      'The firing turn counts toward four jammed turns. A rejected empty pulse does not tick the jam, and the supply tile grants only one refill.',
      '发射当回合计入四回合干扰；空库存被拒不倒计时，加号仅补给一次。',
      [3, { 'board.at': 35, 'board.enemy': 37, 'board.pulses': 0, 'board.stun': 3, turn: '4' }],
      [4, { 'board.at': 35, 'board.enemy': 37, 'board.pulses': 0, 'board.stun': 3, turn: '4', code: 'no_pulse' }],
      [5, { 'board.at': 36, 'board.enemy': 37, 'board.pulses': 1, 'board.stun': 2, 'board.spent': [36] }],
      [7, { 'board.at': 36, 'board.enemy': 37, 'board.pulses': 1, 'board.stun': 0, 'board.spent': [36] }],
      [8, { 'board.enemy': 48, 'board.pulses': 1, turn: '8', status: 'active' }]),
    probe('jam-does-not-prevent-contact', 0, grid('RRRWPR'),
      'Walking onto a jammed sentinel still ends the attempt.',
      '追踪者被干扰时，踏入它当前所在格仍判失败。',
      [4, { 'board.at': 15, 'board.enemy': 16, 'board.stun': 3 }],
      [5, { 'board.at': 16, 'board.enemy': 16, status: 'failed', code: 'enemy_contact' }]),
  ],
  G20: [
    probe('recruit-follow-and-wait', 0, grid('RDDDURW'),
      'Adjacency is not recruitment. On contact the gardener joins, then follows the old player square on moves but stays put on a wait.',
      '相邻不等于招募；接触后园丁加入，移动时跟到玩家旧格，等待时留在原格。',
      [2, { 'board.at': 35, 'board.escort': 46, 'board.recruited': false }],
      [3, { 'board.at': 46, 'board.escort': 46, 'board.recruited': true }],
      [4, { 'board.at': 35, 'board.escort': 46, 'board.enemy': 50 }],
      [5, { 'board.at': 36, 'board.escort': 35, 'board.enemy': 39 }],
      [6, { 'board.at': 36, 'board.escort': 35, 'board.enemy': 38, turn: '7', status: 'active' }]),
    probe('escort-alone-intercepted', 0, grid('RDDDURRU'),
      'The player steps out safely, but the gardener following into the old player square is intercepted.',
      '玩家可安全离开，跟到玩家旧格的园丁却会被哨兵截住。',
      [6, { 'board.at': 37, 'board.escort': 36, 'board.enemy': 38, 'board.recruited': true }],
      [7, { 'board.at': 26, 'board.escort': 37, 'board.enemy': 37, status: 'failed', code: 'escort_contact' }]),
  ],
};

/** Return serializable probes for a game definition (or id); unknown ids have no probes.
 * `step` indexes the action just replayed with tokenFor (0 = after first input).
 * Targets are dotted paths in readGeneratedView's public observation, including
 * string turns and `code` for a visible denial/failure. Check these in addition
 * to the usual per-input observation checks, not against the shadow engine state.
 */
export function ruleProbes(game) {
  const id = typeof game === 'string' ? game : game?.id;
  return Object.hasOwn(probes, id) ? structuredClone(probes[id]) : [];
}

/** Apply only the checkpoints for the just-observed input. */
export function assertProbeStep(probe, step, view) {
  for (const { step: index, target, expected } of probe.assertions) {
    if (index !== step) continue;
    const actual = target.split('.').reduce((value, key) => value?.[key], view);
    assert.deepEqual(actual, expected, `${probe.id}, action ${step + 1}: ${target}`);
  }
}
