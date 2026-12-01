import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { stdin } from "node:process";
import { artifactDigest, startBrowser } from "./browser-evaluation.mjs";
import { serveReference } from "./server.mjs";

const [folder] = process.argv.slice(2);
if (!folder) throw new Error("Usage: node scripts/p04-player.mjs <artifact>");
const artifactVersion = await artifactDigest(resolve(folder));
const { browser, base } = await startBrowser();
const server = await serveReference(0, folder);
const actions = [];
const viewport = { width: 960, height: 720 };
console.log("Commands: d 600, wait 1000, r, quit. Times are milliseconds.\n" + base);

try {
  const page = await browser.newPage({ viewport });
  await page.route("**/*", request => new URL(request.request().url()).origin === new URL(server.url).origin
    ? request.continue() : request.abort());
  await page.clock.install({ time: new Date("2020-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2020-01-01T00:00:10Z"));
  await page.goto(server.url);
  await page.waitForFunction(() => Boolean(window.__gameTest), undefined, { timeout: 10000, polling: 50 });

  async function capture(action) {
    const frame = `play-${String(actions.length).padStart(2, "0")}.png`;
    await page.screenshot({ path: join(base, frame), timeout: 5000 });
    const state = await page.evaluate(() => ({ ...window.__gameTest.getSnapshot(), browserMs: performance.now() }));
    actions.push({ ...action, frame, state });
    console.log(join(base, frame));
  }

  await page.clock.runFor(50);
  await capture({ type: "entry" });
  const lines = createInterface({ input: stdin, terminal: false });
  for await (const line of lines) {
    const input = line.trim();
    if (input === "quit") break;
    if (input === "r") {
      await page.keyboard.press("r");
      await page.clock.runFor(32);
      await capture({ type: "restart" });
      continue;
    }
    const match = /^(w|a|s|d|wait) (\d{1,4})$/.exec(input);
    if (!match || Number(match[2]) < 16) {
      console.log("Use w/a/s/d/wait plus 16–9999 ms, r, or quit.");
      continue;
    }
    const [, key, duration] = match;
    if (key !== "wait") await page.keyboard.down(key);
    try {
      await page.clock.runFor(Number(duration));
    } finally {
      if (key !== "wait") await page.keyboard.up(key);
    }
    await capture({ type: key === "wait" ? "wait" : "hold", key, durationMs: Number(duration) });
  }
  lines.close();
  const events = await page.evaluate(() => window.__gameTest.getEvents(-1));
  const report = { task: "P04", artifactVersion, browserVersion: browser.version(), clock: "virtual",
    interface: "rendered screenshots and keyboard; snapshots are retained in the report for audit", actions, events };
  const path = join(base, "p04-play.json");
  await writeFile(path, JSON.stringify(report, null, 2) + "\n");
  console.log(path);
} finally {
  await browser.close();
  await server.close();
}
