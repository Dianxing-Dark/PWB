import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright-core";
import Ajv2020 from "ajv/dist/2020.js";
import { checkArtifact } from "./artifact-preflight.mjs";
import { summarize } from "./evaluation-summary.mjs";

export class CheckFailure extends Error {
  constructor(message, milestone) {
    super(message);
    this.milestone = milestone;
  }
}

export function requireCheck(condition, message, milestone) {
  if (!condition) throw new CheckFailure(message, milestone);
}

export const readJson = async path => JSON.parse(await readFile(new URL("../" + path, import.meta.url), "utf8"));
const validate = new Ajv2020({ allErrors: true }).compile(await readJson("pilot/evaluator/run-report.schema.json"));
export function validateReport(report) {
  if (!validate(report)) throw new Error(JSON.stringify(validate.errors));
}

export const digest = data => createHash("sha256").update(data).digest("hex");

export async function version(paths) {
  const files = [...paths, "scripts/artifact-preflight.mjs", "scripts/evaluation-summary.mjs"];
  const source = await Promise.all(files.map(path => readFile(resolve(path))));
  return digest(source.map(digest).join(""));
}

export async function artifactDigest(folder) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => file.isFile()).map(file => join(file.parentPath, file.name)).sort();
  const payloads = await Promise.all(paths.map(async path => [
    relative(folder, path).replaceAll("\\", "/"), digest(await readFile(path)),
  ]));
  return digest(JSON.stringify(payloads));
}

export async function startBrowser({ angleBackend = "swiftshader" } = {}) {
  if (!["swiftshader", "metal"].includes(angleBackend)) throw new Error("Unsupported ANGLE backend.");
  const executablePath = process.env.CHROME_PATH || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(path => existsSync(path));
  if (!executablePath) throw new Error("Set CHROME_PATH to an installed Chrome, Chromium, or Edge executable.");

  const base = resolve("runs", new Date().toISOString().replace(/[:.]/g, "-") + "-" + process.pid);
  await mkdir(base, { recursive: true });
  const temp = join(base, "browser-temp");
  await mkdir(temp);
  const browserEnv = { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp };

  const browser = await chromium.launch({ executablePath, headless: true, env: browserEnv,
    args: ["--disable-background-networking", "--disable-sync", `--use-angle=${angleBackend}`,
      angleBackend === "metal" ? "--enable-gpu" : "--enable-unsafe-swiftshader"] });
  return { browser, base };
}

const profileStages = {
  A: new Set(["prerequisite", "functional"]),
  B: new Set(["prerequisite", "journey", "visual"]),
};

export function selectProfile(plan, profile) {
  if (!profile || profile === "C") return plan;
  const stages = profileStages[profile];
  if (!stages) throw new Error("Choose evaluation profile A, B, or C.");
  const selected = plan.cases.filter(entry => stages.has(entry.stage));
  const ids = new Set(selected.map(entry => entry.id));
  for (const entry of selected) {
    if (entry.blockedBy.some(required => !ids.has(required))) {
      throw new Error("Profile " + profile + " omits a prerequisite of " + entry.id + ".");
    }
  }
  return { ...plan, cases: selected, requiredJourneyCases: plan.requiredJourneyCases.filter(id => ids.has(id)) };
}

export async function runVariant(browser, base, {
  layout, route, fault, server, artifactDirectory, artifactVersion, evaluatorVersion, plan, contract, cases,
  helpers = {}, setup, profile,
  replayClock = "real",
}) {
  const runId = layout + (fault ? "-" + fault : "");
  const root = join(base, runId);
  await mkdir(root);
  const evidence = [];
  const results = [];
  const shared = {};
  const started = performance.now();

  async function save(caseId, filename, bytes, evidenceType, evidenceSource, state) {
    const path = join(root, caseId, filename);
    await mkdir(join(root, caseId), { recursive: true });
    await writeFile(path, bytes);
    const entry = { id: caseId + "/" + filename, evidenceType, evidenceSource,
      storagePath: relative(root, path).replaceAll("\\", "/"), contentDigest: digest(bytes),
      browserMonotonicMs: state?.browserMs ?? null, simulationTick: state?.tick ?? null,
      sequenceIndex: evidence.length };
    evidence.push(entry);
    return entry;
  }

  const preflight = await checkArtifact(artifactDirectory);
  await save("launch", "preflight.json", JSON.stringify(preflight, null, 2), "package_preflight", "filesystem");
  for (const entry of plan.cases) {
    const caseId = entry.id;
    const dependency = results.find(result => entry.blockedBy.includes(result.caseId) && result.status !== "pass");
    if (dependency) {
      const unknown = dependency.status === "unverified";
      results.push({ caseId, status: unknown ? "unverified" : "product_blocked",
        reason: "Required prerequisite " + dependency.caseId + " did not pass.",
        evidenceRefs: dependency.evidenceRefs, ...(unknown ? {} : { blockedBy: dependency.caseId }) });
      continue;
    }

    const caseStarted = performance.now();
    const notes = {};
    const trace = [];
    const pageErrors = [];
    const firstEvidence = evidence.length;
    const launchEvidence = caseId === "launch" ? ["launch/preflight.json"] : [];
    const resourceErrors = [];
    let journeyStart;
    const budget = entry.stage === "journey" && contract.completionBudget;
    const budgetSeconds = budget && ((entry.caseType === "recovery" && budget.recoverAndFinishSeconds) ||
      budget.normalJourneySeconds);
    const page = !preflight.pass || entry.inputs.every(step => step.type === "reuse") ? null :
      await browser.newPage({ viewport: { width: 960, height: 720 }, deviceScaleFactor: 1 });
    page?.on("pageerror", error => pageErrors.push(error.message));
    page?.on("console", message => {
      if (message.type() === "error") pageErrors.push(message.text());
    });

    page?.on("response", response => {
      if (response.status() >= 400) resourceErrors.push({ url: response.url(), status: response.status() });
    });
    page?.on("requestfailed", request => {
      resourceErrors.push({ url: request.url(), error: request.failure()?.errorText });
    });

    const sample = async () => {
      const state = await page.evaluate(() => ({ ...window.__gameTest.getSnapshot(), browserMs: performance.now() }));
      trace.push(state);
      if (journeyStart !== undefined) checkJourneyBudget(replayClock === "virtual" ? state.browserMs : performance.now());
      return state;
    };
    const events = () => page.evaluate(() => window.__gameTest.getEvents(-1));
    const advance = ms => replayClock === "virtual" ? page.clock.runFor(ms) : page.waitForTimeout(ms);
    const pollMs = replayClock === "virtual" ? 16 : 32;
    const elapsed = replayClock === "virtual"
      ? () => page.evaluate(() => performance.now()) : () => performance.now();
    function checkJourneyBudget(now) {
      const duration = now - journeyStart;
      notes.journeyElapsedMs = Math.round(duration);
      if (duration > budgetSeconds * 1000) {
        throw new CheckFailure("The replay exceeded its " + budgetSeconds + "-second journey budget.", "journey_budget");
      }
    }

    async function until(predicate, timeout, reason, milestone) {
      const deadline = await elapsed() + timeout;
      do {
        const state = await sample();
        if (predicate(state)) return state;
        await advance(pollMs);
      } while (await elapsed() < deadline);
      throw new CheckFailure(reason, milestone);
    }
    async function move(key, predicate, timeout) {
      const from = trace.length;
      await sample();
      await page.keyboard.down(key);
      try {
        const deadline = await elapsed() + timeout;
        do {
          if (predicate(await sample())) break;
          await advance(pollMs);
        } while (await elapsed() < deadline);
      } finally {
        await page.keyboard.up(key);
      }
      await sample();
      return trace.slice(from);
    }
    async function go([x, z], timeout = 3800) {
      const start = trace.length;
      for (const [axis, target, minus, plus] of [[0, x, "a", "d"], [2, z, "w", "s"]]) {
        const offset = target - (await sample()).avatar.position[axis];
        if (Math.abs(offset) <= route.tolerance) continue;
        const sign = Math.sign(offset);
        await move(sign < 0 ? minus : plus, state =>
          state.outcome !== "none" || (target - state.avatar.position[axis]) * sign <= route.tolerance / 2, timeout);
      }
      return trace.slice(start);
    }

    async function capture(name, selector) {
      if (replayClock === "virtual") await advance(34);
      else await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const state = await sample();
      const element = selector ? page.locator(selector) : null;
      const bytes = element ? await element.screenshot({ timeout: 5000 }) : await page.screenshot({ timeout: 5000 });
      const frame = await save(caseId, name + ".png", bytes, "event_aligned_frame", "chromium", state);
      return { id: frame.id, bytes, digest: frame.contentDigest, label: element ? await element.innerText() : null };
    }

    let outcome;
    let result;
    try {
      if (!preflight.pass) {
        throw new CheckFailure("Package preflight failed: " +
          preflight.cases.filter(row => !row.pass).map(row => row.id).join(", "), "package_preflight");
      }
      if (page) {
        if (replayClock === "virtual") {
          await page.clock.install({ time: new Date("2020-01-01T00:00:00Z") });
          await page.clock.pauseAt(new Date("2020-01-01T00:00:10Z"));
          notes.replayClock = replayClock;
        }
        await page.addInitScript(() => {
          window.__benchmarkInput = [];
          for (const type of ["keydown", "keyup", "blur"]) {
            addEventListener(type, event => window.__benchmarkInput.push({
              type, code: event.code, trusted: event.isTrusted, browserMs: performance.now(),
            }));
          }
        });
        const url = new URL(server.url);
        if (fault) url.searchParams.set("fault", fault);
        await page.route("**/*", request => {
          const target = new URL(request.request().url());
          return target.origin === url.origin ? request.continue() : request.abort();
        });
        const response = await page.goto(url.href, { timeout: 12000 });
        requireCheck(response?.ok(), "The artifact entry page did not return a successful response.");
        if (route.startButton) {
          await page.locator(route.startButton).click({ timeout: 4000 });
        } else {
          const start = page.getByRole("button", { name: /^(start(?: game)?|play(?: now)?|begin|开始(?:游戏)?|进入游戏)$/i });
          if (await start.count() === 1 && await start.isVisible()) await start.click({ timeout: 4000 });
        }
        try {
          await page.waitForFunction(() => typeof window.__gameTest?.getSnapshot === "function" &&
              typeof window.__gameTest?.getEvents === "function", undefined, { timeout: 8000, polling: 50 });
          const before = await sample();
          await until(state => state.tick > before.tick, 3000, "Simulation did not start.");
        } catch (error) {
          const failedResources = resourceErrors.map(row => (row.status ?? row.error) + " " + row.url);
          if (pageErrors.length || failedResources.length) {
            throw new CheckFailure("Browser startup failed: " + [...new Set([...failedResources, ...pageErrors])].join(" | "),
              "browser_startup");
          }
          if (error.name === "TimeoutError" && !await page.locator("button:visible, [role=button]:visible, a[href]:visible").count()) {
            throw new CheckFailure("The required runtime observation interface was unavailable after startup.", "runtime_interface");
          }
          throw error;
        }
        if (entry.scenario !== "default") {
          const loaded = await page.evaluate(scenario => window.__gameTest.loadScenario(scenario), entry.scenario);
          requireCheck(loaded?.ok, "Required scenario did not load.");
          const initial = await sample();
          setup(initial, entry.scenario);
        }
      }
      if (budgetSeconds) {
        notes.journeyBudgetSeconds = budgetSeconds;
        notes.journeyClock = replayClock;
        journeyStart = await elapsed();
      }
      result = await cases[caseId]({ page, sample, events, until, move, go, capture, shared, notes, trace,
        route, contract, ...helpers });
      if (journeyStart !== undefined) checkJourneyBudget(await elapsed());
      outcome = result?.unverified
        ? { status: "unverified", reason: result.unverified }
        : { status: "pass", reason: "Registered checks satisfied." };
    } catch (error) {
      outcome = error instanceof CheckFailure
        ? { status: "fail", reason: error.message, ...(error.milestone ? { firstUnmetMilestone: error.milestone } : {}) }
        : { status: "unverified", reason: String(error.message ?? error) };
    } finally {
      let inputs = [];
      let stateEvents = [];
      if (page) {
        inputs = await page.evaluate(() => window.__benchmarkInput ?? []).catch(() => []);
        stateEvents = await events().catch(() => []);
        await page.close().catch(() => {});
      }
      const payload = JSON.stringify({ caseId, scenarioId: entry.scenario, trace, inputs, stateEvents, pageErrors, resourceErrors, notes, elapsedMs: Math.round(performance.now() - caseStarted) }, null, 2);
      await save(caseId, "trace.json", payload, "case_trace", "chromium_and_runtime", trace.at(-1));
    }
    const evidenceRefs = [...launchEvidence, ...(result?.refs ?? []), ...evidence.slice(firstEvidence).map(record => record.id)];
    results.push({ caseId, ...outcome, evidenceRefs });
    console.log(runId, caseId, outcome.status, outcome.reason);
  }

  const report = {
    schemaVersion: "pilot-0.1", recordKind: "run", taskId: plan.taskId, runId, ...(profile ? { profile } : {}),
    artifactVersion: artifactVersion + (fault ? "/" + fault : ""), evaluatorVersion,
    browserVersion: browser.version(), seed: null, cases: results, evidence,
    casePlan: plan.cases.map(({ id, stage, priority, family, caseType }) => ({ id, stage, priority, family, caseType })),
    requiredJourneyCases: plan.requiredJourneyCases,
    summary: summarize(plan, results, profile),
  };
  validateReport(report);
  await writeFile(join(root, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(runId, JSON.stringify(report.summary), Math.round(performance.now() - started) + "ms", root);
  return report;
}
