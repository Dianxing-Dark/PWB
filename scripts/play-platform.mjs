import { serveReference } from "./server.mjs";
import { layouts } from "./platform-replays.mjs";

const task = process.argv[2] ?? "P04";
const layout = process.argv[3] ?? "reference";
if (task !== "P04" || !Object.hasOwn(layouts, layout)) {
  throw new Error("Choose P04 and optionally reference or curve.");
}
const server = await serveReference(Number(process.env.PORT || 8080), layouts[layout].folder);
console.log(server.url + "?task=" + task);
