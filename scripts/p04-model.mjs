import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export async function p04Image(path) {
  const png = await readFile(path);
  return { type: "image_url", image_url: { url: "data:image/png;base64," + png.toString("base64") } };
}

export function createP04Model(model) {
  if (!["qwen4-max", "qwen3.8-max"].includes(model)) throw new Error("Unsupported P04 model.");
  const key = process.env.DASHSCOPE_API_KEY;
  if (!key) throw new Error("Set DASHSCOPE_API_KEY in the process environment.");
  const endpoint = new URL(process.env.DASHSCOPE_BASE_URL ?? "https://dashscope.aliyuncs.com/compatible-mode/v1");
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.port || endpoint.search || endpoint.hash ||
      !/^(?:dashscope(?:-intl|-us)?\.aliyuncs\.com|cn-hongkong\.dashscope\.aliyuncs\.com|[a-z0-9-]+\.(?:cn-beijing|ap-southeast-1|cn-hongkong)\.maas\.aliyuncs\.com)$/.test(endpoint.hostname) ||
      !/^\/compatible-mode\/v1\/?$/.test(endpoint.pathname)) {
    throw new Error("DASHSCOPE_BASE_URL must be an official Model Studio OpenAI-compatible HTTPS endpoint.");
  }
  endpoint.pathname = "/compatible-mode/v1/chat/completions";

  return async ({ name, system, parts, schema, temperature = 0.2, maxTokens = 1800 }) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(90000),
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ model, enable_thinking: false, temperature, max_completion_tokens: maxTokens,
          response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
          messages: [{ role: "system", content: system }, { role: "user", content: parts }],
        }),
      });
      const body = await response.json();
      if (response.ok) {
        return { content: JSON.parse(body.choices?.[0]?.message?.content ?? "null"),
          model: body.model ?? model, requestId: body.id ?? null, usage: body.usage ?? null };
      }
      const code = body.code ?? body.error?.code ?? "";
      if (attempt >= 2 || (response.status !== 429 && response.status < 500)) {
        throw new Error(`DashScope rejected ${name} (${response.status}, ${/^[a-zA-Z0-9._-]+$/.test(code) ? code : "unknown"}).`);
      }
      await delay(1500 * (attempt + 1));
    }
  };
}
