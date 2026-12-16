import { serveReference } from "./server.mjs";

const task = process.argv[2] ?? "P06";
if (task !== "P06") throw new Error("Choose P06.");
const server = await serveReference(Number(process.env.PORT || 8080), "references/line-of-fire");
console.log(server.url + "?task=" + task);
