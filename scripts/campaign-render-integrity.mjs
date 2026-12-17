import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PNG } from 'pngjs';
import { advance, initial, moves, nodeIds, shiftOptions } from '../campaign/engine.mjs';
import { byId } from '../campaign/games.mjs';
import { fixtures } from './campaign-fixtures.mjs';
import { tokenFor } from './campaign-native.mjs';
import { restrictCampaignNetwork } from './campaign-observation.mjs';

const viewport = { width: 1280, height: 940 };
const timeout = 8000;
const keys = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight', W: 'Space',
  E: 'e', UNDO: 'Backspace', GO: 'Enter' };
const minPixels = 16;

async function bounded(operation, label) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}.`)), timeout);
    })]);
  } finally { clearTimeout(timer); }
}

// The engine registers useful inputs and equivalent-turn forks. Nothing from
// the engine (or any snapshot from the page) is used as a rendering oracle.
function register(game, index) {
  const { level, win } = fixtures(game, index);
  let state = initial(game, level), fork;
  const core = s => JSON.stringify(game.family === 'operations' ? s.resources : game.family === 'network'
    ? s.routes : [s.at, s.crates, s.markers, s.spent, s.collapsed, s.enemy, s.escort, s.recruited]);
  const keyFor = (action, from) => {
    const token = tokenFor(game, level, from, action);
    return level.map || token === 'UNDO' || token === 'GO' ? keys[token] : token.toLowerCase();
  };
  const route = win.map((action, i) => {
    const from = state;
    const key = keyFor(action, from);
    state = advance(game, level, from, action).state;
    if (!fork && state.status === 'active' && core(from) !== core(state)) {
      const candidates = level.map ? Object.keys(moves) : game.family === 'network' ? nodeIds
        : shiftOptions(game.mode, level, from).filter(option => option.enabled).map(option => option.id);
      const other = candidates.find(candidate => {
        const alternate = advance(game, level, from, candidate).state;
        return alternate.turn === state.turn && alternate.status === state.status && core(alternate) !== core(state);
      });
      if (other) fork = { i, other: keyFor(other, from), turn: state.turn };
    }
    return key;
  });
  if (!fork || state.status !== 'cleared' || route.some(key => !key)) {
    throw new Error(`No usable render-integrity fixture for ${game.id}, sector ${index + 1}.`);
  }
  return { route, ...fork };
}

// DOM is used only to read feedback and exclude standard UI chrome from the
// screenshot metric. There is deliberately no selector for the playfield.
function chrome() {
  const boxes = [];
  const include = rect => {
    if (rect.width && rect.height) boxes.push([rect.left, rect.top, rect.right, rect.bottom]);
  };
  const feedback = document.querySelector('#feedback');
  const feedbackRect = feedback?.getBoundingClientRect();
  if (feedbackRect) include(feedbackRect);
  for (const el of document.querySelectorAll('kbd,button,input[type="button"],[role="button"]')) {
    const label = (el.getAttribute('aria-label') || el.textContent || el.value || '').trim();
    // A game board can itself be made of buttons. Mask conventional command
    // buttons, not all actionable elements (such as graph nodes or tiles).
    if (el.matches('kbd,#controls *,[aria-label="Keyboard controls" i] *') ||
        /^[↑↓←→↺↻⏎⌫␣]$/.test(label) ||
        /^(?:[↑↓←→↺]\s*)?(?:up|down|left|right|wait|pulse|undo|dispatch|pass|retry|restart|next)(?:\s+(?:turn|sector|campaign|shift))?\s*[→↻]?$/i.test(label) ||
        /^[1-4]\s*[./:·)–-]\s*\S/.test(label)) include(el.getBoundingClientRect());
  }
  const status = /^(?:(?:turn|day|sector|stage|level|step|round|moves?)\s*[#:·-]?\s*\d+(?:\s*(?:\/|of)\s*\d+)?|(?:game\s+)?status\s*:?\s*(?:active|failed|cleared|complete|ready)|active|failed|cleared|complete|shift closed)$/i;
  for (const el of document.querySelectorAll('span,small,b,strong,div,p,output,h1,h2,h3,[role="status"],svg text')) {
    if (!status.test(el.textContent.trim())) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const rect of range.getClientRects()) include(rect);
  }
  const flow = feedbackRect && !/^(absolute|fixed)$/.test(getComputedStyle(feedback).position)
    ? [feedbackRect.top, feedbackRect.bottom] : null;
  return { boxes, flow };
}

function visibleFeedback() {
  const el = document.querySelector('#app #feedback');
  if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return '';
  const range = document.createRange();
  range.selectNodeContents(el);
  return Array.from(range.getClientRects()).some(r => r.width && r.height && r.right > 0 && r.bottom > 0 &&
    r.left < innerWidth && r.top < innerHeight) ? (el.innerText ?? el.textContent).trim() : '';
}

function mask(frames) {
  const { width, height } = frames[0].image;
  const excluded = new Uint8Array(width * height);
  for (const { boxes } of frames) for (const [l, t, r, b] of boxes) {
    const left = Math.max(0, Math.floor(l) - 3), right = Math.min(width, Math.ceil(r) + 3);
    for (let y = Math.max(0, Math.floor(t) - 3); left < right && y < Math.min(height, Math.ceil(b) + 3); y++) {
      excluded.fill(1, y * width + left, y * width + right);
    }
  }
  return excluded;
}

const delta = (a, b, p, q = p) => Math.max(Math.abs(a[p] - b[q]), Math.abs(a[p + 1] - b[q + 1]), Math.abs(a[p + 2] - b[q + 2]));

function hasPaint(frame) {
  const excluded = mask([frame]);
  let anchor = -1, separated = 0;
  const { data } = frame.image;
  for (let i = 0; i < excluded.length; i++) {
    if (excluded[i]) continue;
    const p = i * 4;
    if (anchor < 0) anchor = p;
    if (delta(data, data, p, anchor) >= 18 && ++separated >= minPixels) return true;
  }
  return false;
}

// Compare A / B / replay(A). Reject changes that are also present between two
// idle samples, or don't come back when the same action is replayed. Absolute
// pixel counts allow a small token or resource digit on a large viewport.
function contrast(a, b, again) {
  const frames = [...a, ...b, ...again];
  const excluded = mask(frames);
  const { width, height } = a[0].image;
  const [a0, a1, b0, b1, r0, r1] = frames.map(f => f.image.data);
  // A wrapping feedback message can push a completely static board down the
  // page. Don't count changes explained by that vertical offset alone.
  const af = a[0].flow, bf = b[0].flow;
  const dy = af && bf && Math.abs(af[0] - bf[0]) < 1 ? Math.round(bf[1] - af[1]) : 0;
  let unmasked = 0, unstable = 0, changed = 0, repeated = 0, feedbackReflow = 0;
  for (let n = 0; n < excluded.length; n++) {
    if (excluded[n]) continue;
    unmasked++;
    const p = n * 4;
    if (delta(a0, a1, p) > 12 || delta(b0, b1, p) > 12 || delta(r0, r1, p) > 12) { unstable++; continue; }
    if (delta(a0, b0, p) < 24 || delta(a1, b1, p) < 24) continue;
    if (dy && n >= Math.ceil(af[1]) * width) {
      const shifted = n + dy * width;
      if (shifted < 0 || shifted >= width * height || excluded[shifted] || delta(a0, b0, p, shifted * 4) < 12) {
        feedbackReflow++;
        continue;
      }
    }
    changed++;
    if (delta(a0, r0, p) <= 12 && delta(a1, r1, p) <= 12 && delta(b0, r0, p) >= 24) repeated++;
  }
  return { unmasked, unstable, changed, repeated, feedbackReflow };
}

class Finding extends Error {
  constructor(code, message, status = 'fail') { super(message); this.code = code; this.status = status; }
}

/** Standalone visual/native smoke probe; not a proof of rules or visual quality. */
export async function auditRender({ browser, url, game, out }) {
  let page, phase = 'setup', sector = 1;
  const faults = [];
  const evidence = { frames: {}, inputs: [], comparisons: [] };
  try {
    const reference = typeof game === 'string' ? (Object.hasOwn(byId, game) ? byId[game] : null) : game;
    const plan = reference.stages.map((_, i) => register(reference, i));
    await mkdir(out, { recursive: true });
    const folder = await mkdtemp(join(out, 'render-integrity-'));
    page = await browser.newPage({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: false });
    page.setDefaultTimeout(timeout);
    page.on('pageerror', error => faults.push(error.message));
    await restrictCampaignNetwork(page, url, faults);
    await page.addInitScript(() => {
      let count = 0, last;
      addEventListener('keydown', e => { if (e.isTrusted) { count++; last = e.key; } }, true);
      Object.defineProperty(window, '__pwbRenderKeys', { get: () => ({ count, last }) });
    });
    phase = 'entry';
    const response = await page.goto(url, { waitUntil: 'load', timeout });
    if (!response?.ok()) throw new Error(`Cannot open artifact (HTTP ${response?.status() ?? 'unavailable'}).`);
    let navigated = false;
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigated = true; });
    const read = (fn, label) => bounded(page.evaluate(fn), label);

    async function shot(name) {
      const geometry = await read(chrome, 'locate screenshot exclusions');
      const path = join(folder, `${name}.png`);
      const bytes = await page.screenshot({ path, timeout:30000, scale: 'css' });
      evidence.frames[name] = relative(out, path);
      return { ...geometry, image: PNG.sync.read(bytes) };
    }
    async function pair(name) {
      const first = await shot(name);
      await delay(120); // Separate idle samples by more than a single animation frame.
      return [first, await shot(`${name}-idle`)];
    }
    async function press(key) {
      const before = await read(() => window.__pwbRenderKeys.count, 'read key observer');
      const input = { sector, phase, key, trusted: false };
      evidence.inputs.push(input);
      await bounded(page.keyboard.press(key), `native key ${key}`);
      if (navigated) throw new Finding('navigation', `Native ${key} navigated away from the current game document.`);
      const after = await read(() => ({ ...window.__pwbRenderKeys, x: scrollX, y: scrollY }), 'read key observer');
      input.trusted = after.count === before + 1 && after.last === (key === 'Space' ? ' ' : key);
      if (!input.trusted) throw new Finding('native_input', `No matching trusted keydown for ${key}.`);
      if (after.x || after.y) throw new Finding('viewport', `Native ${key} scrolled the game away from its entry viewport.`);
    }
    const feedback = async () => {
      const text = await read(visibleFeedback, 'read visible feedback');
      if (!text) throw new Finding('feedback', 'Required feedback is absent, hidden or outside the viewport.');
      return text;
    };
    function assess(name, a, b, replay, turn) {
      const counts = contrast(a, b, replay);
      evidence.comparisons.push({ sector, phase, name, turn, ...counts });
      if (counts.repeated >= minPixels && counts.repeated >= counts.changed * 0.65) return;
      if (counts.unstable >= Math.max(100, counts.unmasked * 0.01)) {
        throw new Finding('unstable_render', 'Idle motion prevented a repeatable comparison of playfield pixels.', 'unknown');
      }
      throw new Finding('static_playfield', counts.changed < minPixels
        ? 'Distinct native actions at the same turn did not visibly change the playfield outside feedback and status UI.'
        : 'The visual change did not recur when the same native action was retried.');
    }

    let first;
    for (const [index, { route, i, other, turn }] of plan.entries()) {
      sector = index + 1;
      const name = `sector-${sector}`;
      phase = 'entry';
      if (!hasPaint(await shot(`${name}-entry`))) throw new Finding('blank_playfield', 'The entry viewport is blank outside the excluded UI.');
      await feedback();
      const prefix = route.slice(0, i);
      async function branch(key, kind) {
        phase = kind;
        for (const step of [...prefix, key]) await press(step);
        return pair(`${name}-${kind}`);
      }
      const a = await branch(route[i], 'choice');
      phase = 'retry'; await press('r');
      const b = await branch(other, 'alternative');
      phase = 'retry'; await press('r');
      const replay = await branch(route[i], 'replay');
      assess('same-turn choices', a, b, replay, turn);
      first ??= { a, b };

      phase = 'finish';
      for (const step of route.slice(i + 1, -1)) await press(step);
      const prior = await feedback();
      await press(route.at(-1));
      await shot(`${name}-result`);
      if (await feedback() === prior) throw new Finding('terminal_feedback', 'The completion input left the visible feedback unchanged.');
      phase = index + 1 === plan.length ? 'rematch' : 'next';
      await press('Enter');
    }
    sector = 1;
    await feedback();
    for (const key of plan[0].route.slice(0, plan[0].i + 1)) await press(key);
    assess('rematch replay', first.a, first.b, await pair('rematch-choice'), plan[0].turn);
    if (navigated) throw new Finding('navigation', 'Unexpected main-frame navigation during the probe.');
    return { status: 'pass', issues: [], evidence };
  } catch (error) {
    const status = error instanceof Finding ? error.status : 'unknown';
    const issue = { code: error.code ?? 'probe_error', message: error.message, phase, sector };
    if (faults.length) issue.browserErrors = [...new Set(faults)];
    return { status, issues: [issue], evidence };
  } finally {
    await page?.close().catch(() => {});
  }
}
