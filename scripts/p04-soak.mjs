import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactDigest, readJson, startBrowser } from "./browser-evaluation.mjs";
import { serveReference } from "./server.mjs";

const [folder, replay, seconds = "600"] = process.argv.slice(2);
const budgetMs = Number(seconds) * 1000;
if (!folder || !replay || !Number.isFinite(budgetMs) || budgetMs <= 0) {
  throw new Error("Usage: node scripts/p04-soak.mjs <artifact> <repo-relative replay JSON> [seconds]");
}

const route = await readJson(replay);
const { gateOpen } = (await readJson("pilot/builder/P04.json")).constants;
const artifactVersion = await artifactDigest(resolve(folder));
const { browser, base } = await startBrowser();
const output = join(base, "p04-soak.json");
const server = await serveReference(0, folder);
let started;
let elapsedMs;
let issue;
const browserErrors = [];
const rounds = [];
const kinds = ["standard", "missed-window", "fall-and-recover"];
let restartCount = 0;
let phase;
let lastState;
let evidenceScreenshot;
console.log(output);

try {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  try {
    for (const event of ["crash", "pageerror"]) {
      page.on(event, error => browserErrors.push({ event, message: String(error ?? event) }));
    }
    await page.route("**/*", request => new URL(request.request().url()).origin === new URL(server.url).origin
      ? request.continue() : request.abort());
    await page.goto(server.url);
    await page.waitForFunction(() => window.__gameTest?.getSnapshot().tick > 0, undefined, { timeout: 10000 });
    started = performance.now();

    const sample = async () => {
      if (browserErrors.length) throw new Error("Browser reported a crash or uncaught page error.");
      lastState = await page.evaluate(() => window.__gameTest.getSnapshot());
      return lastState;
    };
    const progress = (state, actor) => state[actor].position[route.axis] * route.direction;
    function requireState(condition, message) {
      if (!condition) throw new Error(message);
    }
    async function until(predicate, timeout, label, key) {
      phase = label;
      const deadline = performance.now() + timeout;
      try {
        if (key) await page.keyboard.down(key);
        do {
          const state = await sample();
          if (predicate(state)) return state;
          await page.waitForTimeout(25);
        } while (performance.now() < deadline);
        throw new Error("Timed out at " + phase);
      } finally {
        if (key) await page.keyboard.up(key);
      }
    }
    async function restart() {
      const previous = (await sample()).attemptId;
      await page.keyboard.press("r");
      const state = await until(s => s.attemptId > previous, 2000, "restart");
      requireState(state.attemptId === previous + 1 && state.outcome === "none" && !state.cargoDelivered &&
        !state.gate.passable && state.platform.phase === "lowDock" && state.tick < 40 &&
        ["avatar", "box"].every(actor => state[actor].supportSurface === route.supports.lower &&
          state[actor].position.every((value, axis) => Math.abs(value - initial[actor].position[axis]) < 0.01)),
      "Restart did not restore the initial game state.");
      restartCount++;
      return state;
    }

    const initial = await sample();
    while (performance.now() - started < budgetMs) {
      const kind = kinds[rounds.length % kinds.length];
      const roundStart = performance.now();
      let state = await restart();
      if (kind === "fall-and-recover") {
        await until(s => s.outcome === "failure", 6000, "fall", route.fall);
        state = await restart();
      }
      const attempt = state.attemptId;
      await until(s => ["avatar", "box"].every(actor => s[actor].supportSurface === route.supports.lift) &&
        progress(s, "avatar") >= route.boardAt, 2500, "board", route.advance);
      await until(s => s.platform.phase === "highDock", 14000, "ride");
      if (kind === "missed-window") {
        await until(s => ["avatar", "box"].every(actor => s[actor].supportSurface === route.supports.upper) &&
          progress(s, "box") >= route.gate - 0.75, 3200, "stage cargo before gate", route.advance);
        const closed = await until(s => s.platform.phaseTick >= gateOpen.endExclusive && !s.gate.passable,
          6000, "miss first window");
        phase = "closed-gate press";
        await page.keyboard.down(route.advance);
        try {
          await page.waitForTimeout(320);
        } finally {
          await page.keyboard.up(route.advance);
        }
        const blocked = await sample();
        requireState(!blocked.gate.passable && progress(blocked, "box") < route.gate && !blocked.cargoDelivered,
          "The cargo crossed a closed gate.");
        await until(s => s.gate.passable && s.tick > closed.tick, 22000, "next gate window");
      }
      const final = await until(s => s.outcome === "victory", 4200, "delivery", route.advance);
      const events = await page.evaluate(() => window.__gameTest.getEvents(-1));
      requireState(final.attemptId === attempt && final.cargoDelivered && progress(final, "box") >= route.delivery &&
        events.some(event => event.attemptId === attempt && event.type === "gate_crossed" && event.data.actorId === "box" &&
          event.data.phaseTick >= gateOpen.start && event.data.phaseTick < gateOpen.endExclusive), "Delivery state or gate event disagrees with the rules.");
      rounds.push({ kind, attempt, elapsedMs: Math.round(performance.now() - roundStart), deliveredAtTick: final.tick });
      if (rounds.length % 6 === 0) console.log(`${rounds.length} deliveries, ${Math.round((performance.now() - started) / 1000)}s`);
    }
    elapsedMs = Math.round(performance.now() - started);
    await page.screenshot({ path: join(base, "soak-end.png"), timeout: 5000 });
  } catch (error) {
    elapsedMs ??= started ? Math.round(performance.now() - started) : 0;
    issue = { phase: phase ?? "launch", kind: kinds[rounds.length % kinds.length], elapsedMs, message: error.message,
      state: lastState, confirmedBrowserError: browserErrors.length > 0 };
    try {
      await page.screenshot({ path: join(base, "soak-issue.png"), timeout: 3000 });
      evidenceScreenshot = "soak-issue.png";
    } catch {}
  } finally {
    const report = {
      task: "P04", artifactVersion, browserVersion: browser.version(), clock: "real", browserPages: 1,
      budgetMs, elapsedMs, restartCount, rounds, browserErrors, firstIssue: issue ?? null,
      status: issue ? "incomplete" : "completed", evidenceScreenshot: evidenceScreenshot ?? (issue ? null : "soak-end.png"),
    };
    await writeFile(output, JSON.stringify(report, null, 2) + "\n");
    if (issue) process.exitCode = 1;
    console.log(JSON.stringify({ output, elapsedMs, rounds: rounds.length, restartCount, issue }));
  }
} finally {
  await browser.close();
  await server.close();
}
