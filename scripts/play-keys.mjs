import { serveReference } from "./server.mjs";

const task = process.argv[2] ?? "P05";
if (task !== "P05") throw new Error("Choose P05.");
const server = await serveReference(Number(process.env.PORT || 8080), "references/keys");
console.log(server.url + "?task=" + task);
