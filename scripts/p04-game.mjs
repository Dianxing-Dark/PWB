import { copyFile, cp, mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serveReference } from "./server.mjs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--serve")) {
  throw new Error("Usage: node scripts/p04-game.mjs [--serve]");
}

const repo = fileURLToPath(new URL("../", import.meta.url));
const runs = resolve(repo, "runs");
await mkdir(runs, { recursive: true });
const folder = await mkdtemp(join(runs, "highline-freight-"));
await cp(resolve(repo, "baselines/p04/codex-001/game"), folder, { recursive: true });
for (const path of ["pilot/builder/P04.json", "pilot/builder/shared-runtime-interface.json",
  "node_modules/three/build/three.module.js", "node_modules/three/build/three.core.js", "node_modules/three/LICENSE"]) {
  await copyFile(resolve(repo, path), join(folder, path.split("/").at(-1)));
}

console.log(folder);
if (args[0] === "--serve") {
  const server = await serveReference(0, folder);
  console.log(server.url);
}
