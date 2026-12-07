import { join } from "node:path";

export const commandPattern = /^(?:[wasd]|wait) \d{1,4}$/;

export async function openP04Player(browser, server, folder) {
  const captureTimeoutMs = Number(process.env.PWB_P04_CAPTURE_TIMEOUT_MS ?? 5000);
  if (!Number.isInteger(captureTimeoutMs) || captureTimeoutMs < 1000 || captureTimeoutMs > 120000) {
    throw new Error("PWB_P04_CAPTURE_TIMEOUT_MS must be an integer from 1000 to 120000.");
  }
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  const actions = [];
  const snapshot = () => page.evaluate(() => ({ ...window.__gameTest.getSnapshot(), browserMs: performance.now() }));
  const events = () => page.evaluate(() => window.__gameTest.getEvents(-1));

  async function capture(action) {
    const frame = `play-${String(actions.length).padStart(2, "0")}.png`;
    await page.screenshot({ path: join(folder, frame), timeout: captureTimeoutMs });
    const entry = { ...action, frame, state: await snapshot() };
    actions.push(entry);
    return entry;
  }

  async function execute(command, { maxMs = Infinity, observeHold } = {}) {
    if (command === "r") {
      await page.keyboard.press("r");
      await page.clock.runFor(Math.min(32, maxMs));
      return capture({ type: "restart" });
    }
    const [key, duration] = command.split(" ");
    const durationMs = Math.min(Number(duration), maxMs);
    if (!commandPattern.test(command) || !Number.isInteger(durationMs) || durationMs < 16) {
      throw new Error("Expected w/a/s/d/wait plus 16–9999 ms, or r.");
    }
    if (key !== "wait") await page.keyboard.down(key);
    try {
      if (key !== "wait" && observeHold) {
        let before = await snapshot();
        for (let remaining = durationMs; remaining > 0;) {
          const step = Math.min(100, remaining);
          await page.clock.runFor(step);
          const after = await snapshot();
          observeHold(before, after, step);
          before = after;
          remaining -= step;
        }
      } else {
        await page.clock.runFor(durationMs);
      }
    } finally {
      if (key !== "wait") await page.keyboard.up(key);
    }
    return capture({ type: key === "wait" ? "wait" : "hold", key, durationMs });
  }

  try {
    await page.route("**/*", request => new URL(request.request().url()).origin === new URL(server.url).origin
      ? request.continue() : request.abort());
    await page.clock.install({ time: new Date("2020-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2020-01-01T00:00:10Z"));
    await page.goto(server.url);
    await page.waitForFunction(() => Boolean(window.__gameTest), undefined, { timeout: 10000, polling: 50 });
    await page.clock.runFor(50);
    await capture({ type: "entry" });
    return { page, actions, events, execute };
  } catch (error) {
    await page.close();
    throw error;
  }
}
