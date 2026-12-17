import { byId, families, games } from './games.mjs';
import { advance, compileGrid, initial, nodeIds, shiftOptions, visibleCells } from './engine.mjs';

const app = document.querySelector('#app');
const requested = new URLSearchParams(location.search).get('game');
const game = Object.hasOwn(byId, requested) ? byId[requested] : null;
const family = game && families[game.family];
const button = (action, label, attrs = '') => `<button type="button" data-action="${action}" ${attrs}>${label}</button>`;

function catalog() {
  app.innerHTML = `<section class="hero">
    <p class="eyebrow">FIELD CAMPAIGNS / SELECT A WORLD</p>
    <h1>Small worlds.<br>Three sectors each.</h1>
    <p class="lede">20 turn-based reference games across five families. Each starts at sector 01. Play through to the ending, or restart any sector to try a different plan.</p>
    <div class="folio" aria-hidden="true"><i></i><i></i><i></i><span>20 / 60</span></div>
  </section>${Object.entries(families).map(([id, row], index) => `<section class="shelf" style="--accent:${row.color}">
    <h2><small>0${index + 1}</small> ${row.title} <span lang="zh">${row.zh}</span></h2>
    <div class="cards">${games.filter(g => g.family === id).map(g => `<a class="card" href="?game=${g.id}">
      <span class="id">${g.id} <b aria-hidden="true">↗</b></span><strong>${g.title}</strong><span lang="zh">${g.zh}</span><p>${g.pitch}</p>
    </a>`).join('')}</div></section>`).join('')}`;
}

let sector = 0, level, state, playfield, feedback, heading, progress, panel;
const gridControls = { ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left',
  w: 'up', d: 'right', s: 'down', a: 'left', ' ': 'wait', e: 'pulse' };

function openWorld() {
  document.title = `${game.title} · Field Campaigns`;
  app.style.setProperty('--accent', family.color);
  app.innerHTML = `<div class="brief"><a href="./" class="back">← ALL WORLDS</a>
    <p class="eyebrow">${game.id} / ${family.title}</p><h1>${game.title}</h1><p class="sub" lang="zh">${game.zh}</p>
    <p class="lede">${game.pitch}</p></div><div class="workspace">
    <section class="console" aria-labelledby="sector-title"><header class="console-bar"><h2 id="sector-title"></h2>
    <div class="progress" aria-label="Sector progress"></div></header><div id="playfield"></div>
    <p id="feedback" aria-live="polite" role="status"></p><div id="controls"></div></section>
    <aside><p class="eyebrow">MISSION BRIEF</p><h2>Field manual</h2><p>${game.rule}</p>
    ${game.family === 'network' ? '<p class="secondary">Only C–F can be used as junctions. Backspace removes the last node from the selected line.</p>' : ''}
    <p class="secondary">Complete all three sectors in order. A restart resets the current sector; the catalog opens a fresh campaign.</p>
    <div id="key-guide"></div></aside></div>`;
  playfield = app.querySelector('#playfield');
  feedback = app.querySelector('#feedback');
  heading = app.querySelector('#sector-title');
  progress = app.querySelector('.progress');
  panel = app.querySelector('#controls');
  const instructions = {
    network: '<kbd>1</kbd> <kbd>2</kbd> select route<br><kbd>A</kbd>–<kbd>H</kbd> add node<br><kbd>⌫</kbd> undo · <kbd>Enter</kbd> dispatch',
    operations: '<kbd>1</kbd>–<kbd>4</kbd> choose an action',
    grid: '<kbd>↑</kbd> <kbd>←</kbd> <kbd>↓</kbd> <kbd>→</kbd> or WASD to move<br><kbd>Space</kbd> wait' + (game.mode === 'decoy' ? ' · <kbd>E</kbd> pulse' : ''),
  };
  app.querySelector('#key-guide').innerHTML = `${instructions[game.family] || instructions.grid}<br><kbd>R</kbd> retry current sector<br><kbd>Enter</kbd> after clearing to continue`;
  setSector(0);
}

function setSector(index) {
  sector = index;
  level = game.stages[sector];
  if (level.map) level = compileGrid(level);
  state = initial(game, level);
  render();
}

function act(action) {
  if (!action || !game) return;
  if (action === 'retry') return setSector(sector);
  if (state.status === 'cleared' && ['advance','dispatch'].includes(action)) {
    return setSector((sector + 1) % game.stages.length);
  }
  const old = state;
  state = advance(game, level, state, action).state;
  if (old !== state) render();
}

const terrain = {
  '#': ['wall', '', 'Wall'], 'x': ['exit', '⇥', 'Exit'], 'A': ['dock','A','Socket A'], 'B': ['dock','B','Socket B'],
  'g': ['gate', '║', 'Pulse gate'], 'i': ['ice','⋰','Ice'], 'f': ['fragile','⤨','Cracked floor'],
  '~': ['water','≈','Ford'], 's': ['marker','◇','Survey marker'], '+': ['supply','+','Supply or refuge'],
};
function cellLooks(i) {
  const t = level.cells[i];
  let look = terrain[t] || ['floor','','Open floor'];
  if (/[1-9]/.test(t)) look = game.mode === 'portal' ? ['portal', t, `Relay ${t}`] : ['track',t,`Patrol track ${t}`];
  if ((t === 's' && state.markers.includes(i)) || (t === '+' && state.spent.includes(i))) look = ['floor','','Used tile'];
  if (t === '+') {
    const label = game.mode === 'charge' ? 'Lamp station' : game.mode === 'decoy' ? 'Pulse pickup' : 'Refuge';
    look = state.spent.includes(i) ? look : ['supply','+',label];
  }
  if (t === 'g' && (state.turn + 1) % 2 === 0) look = ['gate open','╎','Gate open on next turn'];
  if (t === '~' && (state.turn + 1) % 4 < 2) look = ['water open','≈','Low ford on next turn'];
  if (state.collapsed.includes(i)) look = ['hole', '×', 'Collapsed floor'];
  if (state.enemy === i) look = ['enemy','✹','Sentinel'];
  if (state.escort === i && i !== state.at) look = ['escort','♧','Gardener'];
  if (state.crates.includes(i)) {
    const crate = level.cells[level.crates[state.crates.indexOf(i)]].toUpperCase();
    look = ['crate' + (t === crate ? ' placed' : ''), crate, `Crate ${crate}${t === crate ? ' docked' : ''}`];
  }
  if (state.at === i) look = [look[0] + ' avatar', '●', look[2] + ', player'];
  return look;
}

function drawGrid() {
  const visible = game.family === 'survey' ? visibleCells(level, state.at) : null;
  const stats = [`<b>${state.turn}</b> turns`];
  if (level.crates.length) stats.push(`<b>${state.crates.filter((at, i) => at === level.dock[level.cells[level.crates[i]]]).length} / ${level.crates.length}</b> docked`);
  if (level.markers.length) stats.push(`<b>${state.markers.length} / ${level.markers.length}</b> markers`);
  if (game.mode === 'charge') stats.push(`<b>${state.charge} / ${level.charge}</b> light`);
  if (game.mode === 'pulse') stats.push(`gate next: <b>${(state.turn + 1) % 2 ? 'CLOSED' : 'OPEN'}</b>`);
  if (game.mode === 'tide') stats.push(`next tide: <b>${(state.turn + 1) % 4 < 2 ? 'LOW' : 'HIGH'}</b>`);
  if (game.mode === 'decoy') stats.push(`<b>${state.pulses}</b> pulses`, `<b>${state.stun}</b> jam turns left`);
  if (game.mode === 'escort') stats.push(`gardener: <b>${state.recruited ? 'FOLLOWING' : 'UNRESCUED'}</b>`);
  playfield.innerHTML = `<div class="stats">${stats.map(s => `<span>${s}</span>`).join('')}</div><div class="grid" role="group"
    aria-label="Sector map" style="--cols:${level.width}">${level.cells.map((_, i) => {
    const inSight = !visible || visible.has(i);
    const memory = !inSight && state.seen.includes(i);
    const [kind, icon, label] = inSight || memory ? cellLooks(i) : ['unseen', '', 'Undiscovered'];
    const description = memory ? `${label} (remembered)` : label;
    return `<span class="tile ${kind}${memory ? ' memory' : ''}" title="${description}" aria-label="${description}" role="img">${icon}</span>`;
  }).join('')}</div>`;
  return `<div class="button-row">${[['left','←','Left'],['up','↑','Up'],['down','↓','Down'],['right','→','Right'],['wait','Wait','Wait'],
    ...(game.mode === 'decoy' ? [['pulse','Pulse','Pulse']] : [])].map(([a,b,c]) => button(a,b,`aria-label="${c}"`)).join('')}</div>`;
}

const positions = { A: [52,70], B: [52,205], C: [166,46], D: [180,172], E: [299,102], F: [300,230], G: [426,70], H: [426,205] };
function drawNetwork() {
  const [first, second] = state.routes;
  const line = (a,b,cls,offset=0) => {
    const [x1,y1] = positions[a], [x2,y2] = positions[b];
    return `<line x1="${x1+offset}" y1="${y1+offset}" x2="${x2+offset}" y2="${y2+offset}" class="${cls}"/>`;
  };
  const track = (route, cls, offset) => route.slice(1).map((b,i) => line(route[i],b,cls,offset)).join('');
  const edges = level.edges.map(([a,b,cost]) => {
    const [x1,y1] = positions[a], [x2,y2] = positions[b];
    const label = game.mode === 'sync' ? cost : level.heavy?.includes([a,b].sort().join('')) ? '★' : '';
    const bias = [a,b].sort().join('') === 'DE' ? 0.66 : 0.48;
    return line(a,b,'edge') + (label ? `<text x="${x1 + (x2-x1)*bias}" y="${y1 + (y2-y1)*bias-5}" class="edge-label">${label}</text>` : '');
  }).join('');
  const nodes = nodeIds.map(id => {
    const [x,y] = positions[id];
    const via = level.via?.findIndex(list => list.includes(id)) ?? -1;
    return `<g class="node via${via}" data-node="${id}" transform="translate(${x} ${y})"><circle r="19"/><text>${id}</text></g>`;
  }).join('');
  const connection = level.edges.map(([a,b,cost]) => `${a}–${b}${game.mode === 'sync' ? `:${cost}` : level.heavy?.includes([a,b].sort().join('')) ? ':★' : ''}`).join(' · ');
  playfield.innerHTML = `<div class="stats"><span class="line-one">1 ▰ <b>A → G</b> / ${first.join('→')}</span>
    <span class="line-two">2 ▰ <b>B → H</b> / ${second.join('→')}</span>${level.deadline ? `<span>deadline <b>${level.deadline}</b></span>` : ''}</div>
    <svg viewBox="0 0 478 274" class="network" role="img" aria-label="Routing diagram">${edges}${track(first,'route one',-2)}${track(second,'route two',2)}${nodes}</svg>
    <div class="wires">Links: ${connection}${level.via ? `<br>Required filters: A uses ${level.via[0].join(', ')}; B uses ${level.via[1].join(', ')}` : ''}</div>`;
  return `<div class="button-row">${button('route1','1 / Route A',`aria-pressed="${state.selected === 0}"`)}
    ${button('route2','2 / Route B',`aria-pressed="${state.selected === 1}"`)}${button('undo','Undo')}${button('dispatch','Dispatch','class="primary"')}</div>
    <div class="button-row">${nodeIds.map(id => button(id,id)).join('')}</div>`;
}

function drawOperations() {
  const calendar = level.days.map((day, i) => {
    const label = game.mode === 'market' ? `$${day}${level.windows.includes(i) ? ' ★' : ''}` :
      game.mode === 'battery' && typeof day === 'number' ? `Load ${day}` : day === 'none' ? '–' : day;
    return `<li ${i === state.turn ? 'aria-current="step"' : ''} class="${i < state.turn ? 'past' : ''}"><small>${i+1}</small><b>${label}</b></li>`;
  }).join('');
  playfield.innerHTML = `<div class="stats">${Object.entries(state.resources).map(([k,v]) => `<span><b>${v}</b> ${k}</span>`).join('')}</div>
    <div class="ledger"><p class="eyebrow">${state.turn < level.days.length ? `TURN ${state.turn+1} / ${level.days.length}` : 'SHIFT CLOSED'}</p>
    <ol class="calendar">${calendar}</ol><p class="targets">End target · ${Object.entries(level.goal).map(([k,v]) => `${v}+ ${k}`).join(' · ')}</p>
    ${level.shipments ? '<p class="secondary">Shipments arrive after the action on the marked day.</p>' : ''}</div>`;
  if (state.status !== 'active') return '';
  return `<div class="button-row">${shiftOptions(game.mode, level, state).map((o,i) => button(o.id, `${i+1} · ${o.title}`,
    o.enabled ? '' : 'disabled')).join('')}</div>`;
}

function render() {
  const focused = document.activeElement?.dataset.action;
  const over = state.status === 'cleared' && sector === game.stages.length - 1;
  app.dataset.status = over ? 'complete' : state.status;
  app.dataset.sector = String(sector + 1);
  app.dataset.turn = String(state.turn);
  heading.textContent = `${String(sector + 1).padStart(2,'0')} · ${level.name}`;
  progress.innerHTML = game.stages.map((_,i) => `<span class="${i < sector || (i === sector && state.status === 'cleared') ? 'done' : i === sector ? 'current' : ''}">${i+1}</span>`).join('');
  const controls = level.map ? drawGrid() : game.family === 'network' ? drawNetwork() : drawOperations();
  feedback.textContent = over ? `Campaign complete. All ${game.stages.length} sectors cleared.` : state.message || 'Awaiting your action.';
  panel.innerHTML = `${state.status === 'active' ? controls : ''}<div class="actions">
    ${button('retry','↺ Retry sector')}${state.status === 'cleared' ? button('advance',over ? 'Restart campaign' : 'Next sector →','class="primary"') : ''}</div>`;
  if (focused) panel.querySelector(`[data-action="${focused}"]:not([disabled])`)?.focus({ preventScroll: true });
}

if (!game) catalog();
else {
  openWorld();
  app.addEventListener('click', e => act(e.target.closest('button[data-action]')?.dataset.action ?? e.target.closest('[data-node]')?.dataset.node));
  document.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if ((key === 'Enter' || key === ' ') && ['BUTTON','A'].includes(e.target.tagName)) return;
    let action = key === 'r' ? 'retry' : key === 'Enter' && state.status === 'cleared' ? 'advance' : null;
    if (!action && game.family === 'network') action = {
      1:'route1', 2:'route2', Backspace:'undo', Enter:'dispatch',
    }[key] || (nodeIds.includes(key.toUpperCase()) ? key.toUpperCase() : null);
    if (!action && game.family === 'operations' && state.status === 'active' && /^[1-4]$/.test(key)) {
      action = shiftOptions(game.mode, level, state)[Number(key)-1]?.id;
    }
    if (!action && level.map) action = Object.hasOwn(gridControls,key) ? gridControls[key] : null;
    if (action) { e.preventDefault(); if (!e.repeat) act(action); }
  });
}
