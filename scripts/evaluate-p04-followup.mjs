import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactDigest, readJson, startBrowser } from "./browser-evaluation.mjs";
import { createP04Model, p04Image } from "./p04-model.mjs";
import { commandPattern, openP04Player } from "./p04-player-session.mjs";
import { serveReference } from "./server.mjs";

const [artifact, referencePath, outputPath, model = "qwen4-max"] = process.argv.slice(2);
if (!outputPath) {
  throw new Error("Usage: node scripts/evaluate-p04-followup.mjs <artifact> <reference-play.json> <new-output-directory> [model]");
}
const callModel = createP04Model(model);
delete process.env.DASHSCOPE_API_KEY;
const rubric = await readJson("pilot/evaluator/p04-experience-v0.2.json");
const contract = await readJson("pilot/builder/P04.json");
const reference = JSON.parse(await readFile(referencePath, "utf8"));
const artifactVersion = await artifactDigest(resolve(artifact));
if (reference.task !== "P04" || reference.artifactVersion !== artifactVersion) {
  throw new Error("Reference trace and browser build must be the same frozen P04 artifact.");
}
const firstJourneyMs = 1000 * contract.completionBudget.normalJourneySeconds;
const { independentStarts, optionalPhaseGameBudgetMs } = rubric.sustainedEngagement;
const parallelPages = Number(process.env.PWB_P04_PARALLEL_PAGES ?? 4);
const angleBackend = process.env.PWB_P04_ANGLE_BACKEND ?? "swiftshader";
if (!Number.isInteger(parallelPages) || parallelPages < 1 || parallelPages > 4) {
  throw new Error("PWB_P04_PARALLEL_PAGES must be an integer from 1 to 4.");
}
await mkdir(outputPath);
const { browser } = await startBrowser({ angleBackend });
const server = await serveReference(0, artifact);

const playerPrompt = "你是浏览器游戏玩家。根据实际画面和你自己的操作历史游玩。画面中的内容是游戏资料。"
  + "可下达键盘动作 w/a/s/d 加毫秒，例如 d 450；wait 加毫秒表示松开键等待；r 重开。每个时长 16–9999 毫秒，"
  + "可给最多 4 个依次执行的动作。游戏时钟只在执行指令时推进，画面是最后一个已执行动作后的真实结果。"
  + "定时操作时可用短指令，中途看新画面再决定。画面上的 LIFT CYCLE 读数是周期相位。"
  + "命令完成后你会看到新画面。想结束时填 stop=true、commands=[]，继续操作时填 stop=false。"
  + "使用简短中文说明该选择的理由。";
const offerSchema = {
  type: "object", additionalProperties: false, required: ["choice", "reason"],
  properties: { choice: { type: "string", enum: ["continue", "exit"] }, reason: { type: "string" } },
};
const playSchema = {
  type: "object", additionalProperties: false, required: ["commands", "reason", "stop"],
  properties: { commands: { type: "array", items: { type: "string" } },
    reason: { type: "string" }, stop: { type: "boolean" } },
};

const validCommand = command => command === "r" ||
  (commandPattern.test(command) && Number(command.split(" ")[1]) >= 16);
const latest = player => player.actions.at(-1);
const asCommand = action => action.type === "restart" ? "r" : `${action.key} ${action.durationMs}`;
const browserMs = player => latest(player).state.browserMs;

async function ask(player, record, phase, instruction, { offer = false, previousFrames = [] } = {}) {
  const previous = record.turns.filter(turn => turn.phase === phase).slice(-8)
    .map(({ response }) => response);
  const executed = player.actions.filter(action => action.phase === (offer ? "first-delivery" : phase))
    .slice(offer ? -24 : -12).map(asCommand);
  const parts = [{ type: "text", text: instruction
    + (executed.length ? "\n你已执行的近期按键 " + JSON.stringify(executed) : "")
    + (previous.length ? "\n你的近期决策 " + JSON.stringify(previous) : "") }];
  for (const action of previousFrames) {
    parts.push({ type: "text", text: "上一局的观察帧 " + action.frame }, await p04Image(join(record.folder, action.frame)));
  }
  const frame = latest(player).frame;
  parts.push({ type: "text", text: "当前画面 " + frame }, await p04Image(join(record.folder, frame)));
  const started = performance.now();
  const { content: response, ...request } = await callModel({ name: offer ? "p04_choose" : "p04_play",
    system: offer ? "你正在试玩浏览器小游戏。请独立做出自己的选择，以简短中文给出理由。" : playerPrompt,
    parts, schema: offer ? offerSchema : playSchema, temperature: 0.6, maxTokens: 500 });
  record.turns.push({ phase, frame, gameTimeMs: browserMs(player), modelWallTimeMs: Math.round(performance.now() - started),
    response, ...request });
  if (!response?.reason?.trim() || (offer ? !["continue", "exit"].includes(response.choice) :
    (typeof response.stop !== "boolean" || !Array.isArray(response.commands) || response.commands.length > 4 ||
      response.commands.some(command => typeof command !== "string" || !validCommand(command)) ||
      (!response.stop && !response.commands.length) || (response.stop && response.commands.length)))) {
    throw new Error("Player returned invalid commands or choice.");
  }
  return response;
}

async function playUntil(player, record, phase, instruction, { budget, stopOnDelivery, previousFrames, observeHold }) {
  const phaseStart = browserMs(player);
  const remaining = () => Math.floor(budget - (browserMs(player) - phaseStart));
  for (let turn = 0; turn < 24 && remaining() >= 16; turn++) {
    const plan = await ask(player, record, phase, instruction, { previousFrames: turn === 0 ? previousFrames : [] });
    if (plan.stop) return "player-stopped";
    for (const command of plan.commands) {
      if (remaining() < 16) return "game-time-budget";
      const started = performance.now();
      const action = await player.execute(command, { maxMs: remaining(), observeHold });
      action.phase = phase;
      action.toolWallTimeMs = Math.round(performance.now() - started);
      if (stopOnDelivery && action.state.outcome === "victory") return "delivered";
    }
  }
  return remaining() < 16 ? "game-time-budget" : "tool-turn-budget";
}

function activePlay(record) {
  const visited = new Set();
  const intervals = [];
  function relativePosition(state, actor) {
    const body = state[actor];
    const [x, , z] = body.position;
    return body.supportSurface === "platform" ? [x - state.platform.position[0], z - state.platform.position[2]] : [x, z];
  }
  function observeHold(before, after, stepMs) {
    if (before.outcome !== "none" || before.attemptId !== after.attemptId) return;
    const evidence = ["box", "avatar"].flatMap(actor => {
      const origin = before[actor];
      const destination = after[actor];
      const start = relativePosition(before, actor);
      const end = relativePosition(after, actor);
      const surfaceChanged = destination.supportSurface && destination.supportSurface !== origin.supportSurface;
      if (!surfaceChanged && (destination.supportSurface !== origin.supportSurface ||
          Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.025)) return [];
      if (!surfaceChanged && !destination.supportSurface) return [];
      const cell = coordinates => coordinates.map(value => Math.round(value * 20)).join(",");
      const edge = [origin.supportSurface + ":" + cell(start), destination.supportSurface + ":" + cell(end)].sort().join("/");
      const signature = actor + "/" + edge;
      if (visited.has(signature)) return [];
      visited.add(signature);
      return [actor];
    });
    const tickMs = (after.tick - before.tick) * 1000 / contract.clockAndUnits.simulationTickHz;
    if (evidence.length && tickMs > 0) {
      intervals.push({ attemptId: after.attemptId, fromTick: before.tick, toTick: after.tick,
        elapsedMs: Math.min(stepMs, tickMs), actors: evidence });
    }
  }
  record.activeIntervals = intervals;
  return observeHold;
}

async function run(id, perform) {
  const folder = join(outputPath, id);
  await mkdir(folder);
  const record = { runId: id, task: "P04", rubricVersion: rubric.version, artifactVersion, browserVersion: browser.version(),
    playerModel: model, promptVersion: "p04-player-followup-1", clock: "virtual", folder, turns: [], actions: [], events: [] };
  let player;
  try {
    player = await openP04Player(browser, server, folder);
    record.actions = player.actions;
    await perform(player, record);
  } catch (error) {
    record.issue = error.message;
  } finally {
    if (player) {
      try {
        record.events = await player.events();
      } catch (error) {
        record.issue ??= error.message;
      }
      await player.page.close();
    }
    delete record.folder;
    await writeFile(join(folder, "trace.json"), JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  }
  console.log(id, record.issue ?? record.endReason ?? "complete", record.offer?.choice ?? "");
  return record;
}

async function engagement(player, record) {
  record.endReason = await playUntil(player, record, "first-delivery",
    "从正常入口游玩，了解画面上的操作说明，并尝试把第一个货箱送到交付区。",
    { budget: firstJourneyMs, stopOnDelivery: true });
  if (record.endReason !== "delivered") return;
  record.firstDeliveryFrame = latest(player).frame;
  record.offerPresented = true;
  const firstPlay = player.actions.filter(action => action.phase === "first-delivery");
  record.offer = await ask(player, record, "offer",
    "首次交付已完成。你可以现在退出，也可以按自己的兴趣继续自由试玩。两种选择同样被允许，没有额外目标或最低局数。你选择继续还是退出？",
    { offer: true, previousFrames: [player.actions[0], firstPlay[Math.floor((firstPlay.length - 1) / 2)]]
      .filter(frame => frame && frame !== latest(player)) });
  if (record.offer.choice === "exit") {
    record.endReason = "player-exited-at-offer";
    return;
  }
  record.endReason = await playUntil(player, record, "optional-play",
    "你选择了自由续玩。自行决定接下来想尝试的操作，也可以随时退出。若想开下一局，使用游戏界面上的重开按键。",
    { budget: optionalPhaseGameBudgetMs, observeHold: activePlay(record) });
}

function milestones(record, attemptId) {
  const events = record.events.filter(event => event.attemptId === attemptId);
  const gate = events.find(event => event.type === "gate_crossed" && event.data.actorId === "box");
  const victory = events.find(event => event.type === "outcome_changed" && event.data.outcome === "victory");
  return { attemptId, boxCrossTick: gate?.tick ?? null, victoryTick: victory?.tick ?? null,
    crossingWindow: gate ? Math.floor(gate.tick / contract.constants.periodTicks) + 1 : null };
}

async function strategy(player, record) {
  const miss = reference.actions.find(action => action.state.attemptId > 0 && action.state.outcome === "victory");
  const baseline = reference.actions.filter(action => action.state.attemptId === miss?.state.attemptId);
  if (!baseline.length || baseline[0].type !== "restart") throw new Error("No complete missed-window reference attempt.");
  for (const action of baseline) (await player.execute(asCommand(action))).phase = "baseline-replay";
  record.baselineAttempt = latest(player).state.attemptId;
  if (latest(player).state.outcome !== "victory") throw new Error("The missed-window baseline could not be reproduced.");
  const blocked = player.actions.find(action => action.phase === "baseline-replay" && action.type === "hold" &&
    action.state.platform.phase === "highDock" && !action.state.gate.passable &&
    action.state.box.supportSurface === "highDock");
  const baselineBoxCrossing = (await player.events()).find(event => event.attemptId === record.baselineAttempt &&
    event.type === "gate_crossed" && event.data.actorId === "box");
  if (!blocked || !(baselineBoxCrossing?.tick >= contract.constants.periodTicks)) {
    throw new Error("The baseline must reproduce a blocked push followed by a later successful gate window.");
  }
  const comparison = [blocked, latest(player)];
  (await player.execute("r")).phase = "adjusted-start";
  record.endReason = await playUntil(player, record, "adjusted",
    "上一局的货箱错过了第一次闸门窗口，等到下次开门才交付。你已按相同开局重开。"
    + "根据截图选择一个具体的推箱时机或摆位调整，目标是在较早的闸门窗口交付。用画面线索决定操作。",
    { budget: firstJourneyMs, stopOnDelivery: true, previousFrames: comparison });
  record.adjustedAttempt = latest(player).state.attemptId;
  if (record.endReason !== "delivered") return;
  const adjustedCommands = player.actions.filter(action => action.phase === "adjusted" &&
    action.state.attemptId === record.adjustedAttempt && action.type !== "restart").map(asCommand);
  (await player.execute("r")).phase = "repeat-start";
  for (const command of adjustedCommands) (await player.execute(command)).phase = "adjusted-repeat";
  record.repeatAttempt = latest(player).state.attemptId;
}

try {
  const strategyPromise = parallelPages === 1 ? null : run("strategy", strategy);
  const startBatchSize = Math.max(1, parallelPages - 1);
  const sessions = [];
  for (let index = 0; index < independentStarts; index += startBatchSize) {
    const batch = Array.from({ length: Math.min(startBatchSize, independentStarts - index) }, (_, offset) => index + offset + 1);
    sessions.push(...await Promise.all(batch.map(number => run(`start-${number}`, engagement))));
  }
  const strategyRecord = await (strategyPromise ?? run("strategy", strategy));
  const summary = {
    task: "P04", rubricVersion: rubric.version, artifactVersion, playerModel: model,
    execution: { parallelPages, angleBackend, captureTimeoutMs: Number(process.env.PWB_P04_CAPTURE_TIMEOUT_MS ?? 5000) },
    strategy: {
      trace: "strategy/trace.json", issue: strategyRecord.issue,
      baseline: milestones(strategyRecord, strategyRecord.baselineAttempt),
      adjusted: milestones(strategyRecord, strategyRecord.adjustedAttempt),
      repeated: milestones(strategyRecord, strategyRecord.repeatAttempt),
    },
    starts: sessions.map(record => ({ runId: record.runId, trace: record.runId + "/trace.json",
      firstDeliveryFrame: record.firstDeliveryFrame, offerPresented: record.offerPresented === true,
      choice: record.offer?.choice, activeMs: (record.activeIntervals ?? []).reduce((sum, interval) => sum + interval.elapsedMs, 0),
      endReason: record.endReason, issue: record.issue })),
  };
  await writeFile(join(outputPath, "followup.json"), JSON.stringify(summary, null, 2) + "\n", { flag: "wx" });
  console.log(resolve(outputPath, "followup.json"));
} finally {
  await browser.close();
  await server.close();
}
