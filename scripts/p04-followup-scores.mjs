import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

const load = async path => JSON.parse(await readFile(path, "utf8"));
const isFrame = frame => /^play-\d+\.png$/.test(frame);
const verifyFrame = async (folder, frame) => {
  if (!isFrame(frame)) throw new Error("Invalid P04 follow-up frame name.");
  const file = await stat(join(folder, frame));
  if (!file.isFile() || !file.size) throw new Error("Missing P04 follow-up frame " + frame);
  return join(folder, frame);
};

export async function loadP04Followup(followupPath, strategyPath, artifactVersion, rubric) {
  const [followup, strategy] = await Promise.all([load(followupPath), load(strategyPath)]);
  const settings = rubric.sustainedEngagement;
  if (!settings || [followup, strategy].some(report => report.task !== "P04" ||
      report.rubricVersion !== rubric.version || report.artifactVersion !== artifactVersion) ||
      !followup.playerModel || !strategy.judgeModel || strategy.id !== "learning-variation" ||
      !strategy.reason?.trim() || !Array.isArray(strategy.frames) ||
      (strategy.level !== null && (!Number.isInteger(strategy.level) || strategy.level < 0 ||
        strategy.level > 4 || !strategy.frames.length))) {
    throw new Error("Invalid P04 follow-up or mismatched frozen build, rubric, or strategy review.");
  }

  const root = dirname(followupPath);
  const strategyFolder = join(root, "strategy");
  const strategyTracePath = join(strategyFolder, "trace.json");
  const strategyTrace = await load(strategyTracePath);
  if (strategyTrace.artifactVersion !== artifactVersion ||
      strategy.frames.some(frame => !strategyTrace.actions.some(action => action.frame === frame))) {
    throw new Error("The strategy review must cite the recorded P04 follow-up frames.");
  }
  const strategySources = [strategyTracePath, ...(await Promise.all(strategy.frames.map(frame => verifyFrame(strategyFolder, frame))))];
  const progress = [["基线", "baseline"], ["调整", "adjusted"], ["复验", "repeated"]].flatMap(([label, phase]) => {
    const milestone = followup.strategy[phase];
    if (milestone?.victoryTick == null) return [];
    const events = strategyTrace.events.filter(event => event.attemptId === milestone.attemptId);
    if (!events.some(event => event.type === "outcome_changed" && event.data.outcome === "victory" &&
      event.tick === milestone.victoryTick) ||
        !events.some(event => event.type === "gate_crossed" && event.data.actorId === "box" && event.tick === milestone.boxCrossTick)) {
      throw new Error("Strategy milestone disagrees with the browser events.");
    }
    return [`${label}在第 ${milestone.crossingWindow} 个窗口过闸，交付为第 ${milestone.victoryTick} 刻`];
  });

  const ids = Array.from({ length: settings.independentStarts }, (_, index) => "start-" + (index + 1));
  if (followup.starts.length !== ids.length || ids.some(id => !followup.starts.some(start => start.runId === id))) {
    throw new Error("Expected all prescribed independent starts, including attempts that did not deliver.");
  }
  const samples = await Promise.all(ids.map(async id => {
    const folder = join(root, id);
    const path = join(folder, "trace.json");
    const trace = await load(path);
    if (trace.runId !== id || trace.artifactVersion !== artifactVersion || trace.playerModel !== followup.playerModel ||
        trace.rubricVersion !== rubric.version) throw new Error("Mismatched continuation trace " + id);
    const delivery = trace.actions.find(action => action.frame === trace.firstDeliveryFrame &&
      action.phase === "first-delivery" && action.state.outcome === "victory");
    const delivered = Boolean(delivery && trace.events.some(event => event.attemptId === delivery.state.attemptId &&
      event.type === "outcome_changed" && event.data.outcome === "victory"));
    const chosen = trace.turns.find(turn => turn.phase === "offer" && turn.frame === delivery?.frame)?.response;
    const offered = trace.offerPresented === true && delivered;
    const choice = offered && chosen?.choice === trace.offer?.choice ? chosen?.choice : null;
    const active = trace.activeIntervals ?? [];
    const phaseActions = trace.actions.filter(action => action.phase === "optional-play");
    const holds = trace.actions.flatMap((action, index) => {
      const prior = trace.actions[index - 1]?.state;
      const state = action.state;
      return action.phase === "optional-play" && action.type === "hold" && prior?.attemptId === state.attemptId
        ? [{ attemptId: state.attemptId, fromTick: prior.tick, toTick: state.tick }] : [];
    });
    const lastTick = new Map();
    const activeMs = active.reduce((sum, entry) => {
      if (!(entry.elapsedMs > 0 && entry.elapsedMs <= 100) || entry.fromTick < (lastTick.get(entry.attemptId) ?? -1) ||
          entry.toTick <= entry.fromTick || !entry.actors?.length ||
          !holds.some(hold => hold.attemptId === entry.attemptId &&
            hold.fromTick <= entry.fromTick && hold.toTick >= entry.toTick)) {
        throw new Error("Invalid active-play interval for " + id);
      }
      lastTick.set(entry.attemptId, entry.toTick);
      return sum + entry.elapsedMs;
    }, 0);
    if (delivered) await verifyFrame(folder, delivery.frame);
    const optionalMs = (phaseActions.at(-1)?.state.browserMs ?? delivery?.state.browserMs) - delivery?.state.browserMs;
    const withinBudget = optionalMs >= 0 && optionalMs <= settings.optionalPhaseGameBudgetMs;
    const eligible = !trace.issue && Boolean(chosen?.reason?.trim()) && (
      (choice === "exit" && trace.endReason === "player-exited-at-offer" && !phaseActions.length && activeMs === 0) ||
      (choice === "continue" && withinBudget && (["player-stopped", "game-time-budget"].includes(trace.endReason) ||
        (trace.endReason === "tool-turn-budget" && activeMs >= settings.activeTimePerRunTargetMs)))
    );
    return { runId: id, tracePath: path, delivered, offered, choice, eligible, activeMs: Math.round(activeMs),
      continued: eligible && choice === "continue" && activeMs > 0, endReason: trace.issue ?? trace.endReason ?? "unknown" };
  }));
  const eligible = samples.filter(sample => sample.eligible);
  const continued = eligible.filter(sample => sample.continued);
  const reachedOffer = samples.filter(sample => sample.offered).length;
  const coverage = `${samples.length} 个独立起点，${reachedOffer} 个到达续玩选项，${eligible.length} 个有效样本。`;
  const enough = eligible.length >= settings.minimumEligibleStarts;
  const continuationFraction = enough ? continued.length / eligible.length : null;
  const activeFraction = enough ? eligible.reduce((sum, sample) =>
    sum + Math.min(1, sample.activeMs / settings.activeTimePerRunTargetMs), 0) / eligible.length : null;
  const keptTimes = eligible.map(sample => sample.activeMs);
  return {
    playerModel: followup.playerModel, judgeModel: strategy.judgeModel, samples, reachedOffer,
    eligible: eligible.length, continued: continued.length,
    items: {
      "learning-variation": { level: strategy.level,
        note: (progress.length ? progress.join("，") + "。" : "") + strategy.reason, sources: strategySources },
      "optional-continuation": {
        fraction: continuationFraction, sources: [followupPath],
        note: coverage + (enough ? `其中 ${continued.length} 个执行了有玩法作用的续玩操作。` : "低于 rubric 的最少有效样本数。"),
      },
      "optional-active-time": {
        fraction: activeFraction, sources: [followupPath],
        note: coverage + (enough ? `各有效样本的续玩有效毫秒为 ${keptTimes.join("、")}。` : "低于 rubric 的最少有效样本数。"),
      },
    },
  };
}
