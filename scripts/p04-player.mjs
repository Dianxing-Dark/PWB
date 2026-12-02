import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { stdin } from "node:process";
import { artifactDigest, startBrowser } from "./browser-evaluation.mjs";
import { serveReference } from "./server.mjs";
import { commandPattern, openP04Player } from "./p04-player-session.mjs";

const [folder] = process.argv.slice(2);
if (!folder) throw new Error("Usage: node scripts/p04-player.mjs <artifact>");
const artifactVersion = await artifactDigest(resolve(folder));
const { browser, base } = await startBrowser();
const server = await serveReference(0, folder);
console.log("Commands: d 600, wait 1000, r, quit. Times are milliseconds.\n" + base);

try {
  const player = await openP04Player(browser, server, base);
  console.log(join(base, player.actions[0].frame));
  const lines = createInterface({ input: stdin, terminal: false });
  for await (const line of lines) {
    const input = line.trim();
    if (input === "quit") break;
    if (input !== "r" && (!commandPattern.test(input) || Number(input.split(" ")[1]) < 16)) {
      console.log("Use w/a/s/d/wait plus 16–9999 ms, r, or quit.");
      continue;
    }
    console.log(join(base, (await player.execute(input)).frame));
  }
  lines.close();
  const report = { task: "P04", artifactVersion, browserVersion: browser.version(), clock: "virtual",
    interface: "rendered screenshots and keyboard; snapshots are retained in the report for audit",
    actions: player.actions, events: await player.events() };
  const path = join(base, "p04-play.json");
  await writeFile(path, JSON.stringify(report, null, 2) + "\n");
  console.log(path);
} finally {
  await browser.close();
  await server.close();
}
