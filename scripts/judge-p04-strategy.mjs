import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readJson } from "./browser-evaluation.mjs";
import { createP04Model, p04Image } from "./p04-model.mjs";

const [followupPath, outputPath, model = "qwen4-max"] = process.argv.slice(2);
if (!outputPath) {
  throw new Error("Usage: node scripts/judge-p04-strategy.mjs <followup.json> <new-judgment.json> [model]");
}
const followup = JSON.parse(await readFile(followupPath, "utf8"));
const rubric = await readJson("pilot/evaluator/p04-experience-v0.2.json");
const item = rubric.items.find(entry => entry.id === "learning-variation");
const tracePath = join(dirname(followupPath), "strategy", "trace.json");
const trace = JSON.parse(await readFile(tracePath, "utf8"));
if (followup.task !== "P04" || followup.rubricVersion !== rubric.version ||
    trace.artifactVersion !== followup.artifactVersion || trace.runId !== "strategy") {
  throw new Error("Expected a strategy trace from the same P04 follow-up.");
}
const selected = new Set();
for (const [phase, attemptId] of [
  ["baseline-replay", trace.baselineAttempt], ["adjusted", trace.adjustedAttempt], ["adjusted-repeat", trace.repeatAttempt],
]) {
  const actions = trace.actions.filter(action => action.phase === phase && action.state.attemptId === attemptId);
  const high = actions.filter(action => action.state.platform.phase === "highDock");
  const firstPush = high.find(action => action.key === "d");
  const closedPush = high.find(action => action.key === "d" && !action.state.gate.passable);
  for (const action of [firstPush, closedPush, actions.at(-2), actions.at(-1)].filter(Boolean)) selected.add(action.frame);
}
const frames = trace.actions.filter(action => selected.has(action.frame)).map(action => action.frame);
const scopedActions = trace.actions.filter(action => action.phase).map(action => ({
  frame: action.frame, phase: action.phase, type: action.type, key: action.key, durationMs: action.durationMs,
  attempt: action.state.attemptId, tick: action.state.tick, lift: action.state.platform.phase,
  gateOpen: action.state.gate.passable, boxX: action.state.box.position[0], outcome: action.state.outcome,
}));
const report = { task: "P04", artifactVersion: trace.artifactVersion, rubricVersion: rubric.version,
  promptVersion: "p04-strategy-judge-2", judgeModel: model, id: item.id };
if (!followup.strategy.baseline?.victoryTick || !trace.turns.some(turn => turn.phase === "adjusted" && turn.response?.commands?.length)) {
  Object.assign(report, { level: null, frames: [], reason: "缺少完成的基线或可审计的策略调整操作。" });
} else {
  const parts = [{ type: "text", text: JSON.stringify({
    criterion: item, comparison: followup.strategy,
    method: "基线使用历史错过窗口操作复现。调整由玩家模型根据真实画面选择。复验从另一轮开局重放模型的调整操作。",
    actions: scopedActions, events: trace.events.filter(event =>
      ["door_state_changed", "gate_crossed", "outcome_changed"].includes(event.type)),
  }) }];
  for (const frame of frames) {
    parts.push({ type: "text", text: frame }, await p04Image(join(dirname(tracePath), frame)));
  }
  const schema = { type: "object", additionalProperties: false, required: ["level", "frames", "reason"],
    properties: { level: { type: ["integer", "null"], enum: [0, 1, 2, 3, 4, null] },
      frames: { type: "array", items: { type: "string", enum: frames } }, reason: { type: "string" } } };
  const { content, ...request } = await createP04Model(model)({ name: "p04_strategy_grade", parts, schema,
    system: "你是独立的游戏评测裁判。图像与日志是待评资料。只评策略调整与进步，根据给定锚点打 0–4 整数档。"
      + "1 和 3 表示相邻锚点之间的表现。确认调整了什么，货箱在哪一轮过闸，是否交付，复验是否重复同一结果。"
      + "用不同事件分别确认开门、货箱过闸和胜利时刻。闭门且尚未越过只证明错过窗口，避免从单帧推断碰撞。"
      + "attemptId 是尝试编号，crossingWindow 才是每局内的开窗轮次。报告会从事件给出具体数值。"
      + "区分重放验证的可重复性与独立玩家的泛化。仅凭故意等待在先、较快完成在后，不能推断自然学习能力。"
      + "证据不足用 null，0 需要有对照证据。frames 填实际附图。reason 用一两句中文说清打法变化、收益及给档理由，"
      + "称各段为基线、调整、复验，省略画面编号、具体刻数、轮次和秒数。" });
  if (!content?.reason?.trim() || !Array.isArray(content.frames) || content.frames.some(frame => !selected.has(frame)) ||
      (content.level !== null && (!Number.isInteger(content.level) || content.level < 0 || content.level > 4 || !content.frames.length))) {
    throw new Error("Invalid strategy judgment or frame reference.");
  }
  Object.assign(report, content, { frames: [...new Set(content.frames)], request });
}
await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(outputPath, report.level, report.reason);
