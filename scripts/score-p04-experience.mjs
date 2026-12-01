import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { readJson, validateReport } from "./browser-evaluation.mjs";

const [gatePath, playPath, soakPath, reviewPath, outputPath] = process.argv.slice(2);
if (!outputPath?.endsWith(".md")) {
  throw new Error("Usage: node scripts/score-p04-experience.mjs <functional.json> <play.json> <soak.json> <review.json> <report.md>");
}

const [gate, play, soak, review] = await Promise.all([gatePath, playPath, soakPath, reviewPath]
  .map(async path => JSON.parse(await readFile(path, "utf8"))));
const rubricPath = {
  "p04-experience-0.1": "pilot/evaluator/p04-experience.json",
  "p04-experience-0.2": "pilot/evaluator/p04-experience-v0.2.json",
}[review.rubricVersion];
if (!rubricPath) throw new Error("Unsupported P04 experience rubric version.");
const rubric = await readJson(rubricPath);
validateReport(gate);
const plan = await readJson("pilot/evaluator/P04.json");
const requiredStages = new Set(["prerequisite", "functional", "journey"]);
const measuredCases = new Set(gate.cases.map(entry => entry.caseId));
if (plan.cases.some(entry => requiredStages.has(entry.stage) && !measuredCases.has(entry.id))) {
  throw new Error("The qualification report must include launch, rules, and playthrough coverage.");
}
if (gate.taskId !== "P04" || play.task !== "P04" || soak.task !== "P04" ||
    !gate.artifactVersion || [play, soak, review].some(report => report.artifactVersion !== gate.artifactVersion)) {
  throw new Error("All four reports must refer to the same frozen P04 artifact.");
}
if (!review.reviewer || review.rubricVersion !== rubric.version || play.actions.length < 1 ||
    soak.browserPages !== 1 || soak.clock !== "real") {
  throw new Error("The reviewer, rubric version, play trace, and real-clock single-page report are required.");
}

const frames = new Map(play.actions.map(action => [action.frame, action]));
const judged = new Map(review.items.map(item => [item.id, item]));
const rubricIds = new Set(rubric.items.filter(item => item.anchors).map(item => item.id));
if (judged.size !== review.items.length || [...judged.keys()].some(id => !rubricIds.has(id))) {
  throw new Error("The review contains duplicate or unknown rubric items.");
}
for (const item of judged.values()) {
  if (!Number.isInteger(item.level) || item.level < 0 || item.level > 4 || !item.reason?.trim() ||
      !item.frames?.length || item.frames.some(frame => !frames.has(frame) || !/^play-\d+\.png$/.test(frame))) {
    throw new Error("Invalid review or frame reference for " + item.id);
  }
  await Promise.all(item.frames.map(async frame => {
    const file = await stat(join(dirname(playPath), frame));
    if (!file.isFile() || !file.size) throw new Error("Missing review frame " + frame);
  }));
}

const counts = Object.fromEntries(["standard", "missed-window", "fall-and-recover"]
  .map(kind => [kind, soak.rounds.filter(round => round.kind === kind).length]));
const targets = rubric.stabilityTargets ?? {
  durationMs: rubric.stability.durationMs,
  standard: rubric.stability.standardDeliveries,
  "missed-window": rubric.stability.missedWindowDeliveries,
  "fall-and-recover": rubric.stability.fallAndRetryDeliveries,
};
const fraction = (observed, target) => Math.min(1, observed / target);
const fullSoak = soak.status === "completed" && soak.elapsedMs >= targets.durationMs && !soak.firstIssue;
const stability = {
  "continuous-session": { fraction: fraction(soak.elapsedMs, targets.durationMs),
    note: `${(soak.elapsedMs / 1000).toFixed(1)} 秒，首次异常 ${soak.firstIssue?.message ?? "未观察到"}。` },
  "repeated-delivery": { fraction: fraction(counts.standard, targets.standard),
    note: `标准交付 ${counts.standard} 次。` },
  "repeated-recovery": { fraction: (fraction(counts["missed-window"], targets["missed-window"]) +
      fraction(counts["fall-and-recover"], targets["fall-and-recover"])) / 2,
    note: `错过窗口后交付 ${counts["missed-window"]} 次，跌落后重试交付 ${counts["fall-and-recover"]} 次。` },
};
const roundScore = n => Math.round(n * 100) / 100;
const rows = rubric.items.map(criterion => {
  const item = { ...criterion,
    dimension: rubric.dimensions?.find(dimension => dimension.id === criterion.dimension)?.name ?? criterion.dimension,
    method: criterion.method ?? criterion.evidence ?? criterion.formula };
  const verdict = judged.get(item.id);
  const measured = stability[item.id];
  if (measured) {
    const lower = roundScore(item.weight * measured.fraction);
    return { ...item, lower, upper: fullSoak ? lower : item.weight, observed: measured.note, sources: [soakPath] };
  }
  if (!verdict) {
    const reason = review.unknownItems?.find(unknown => unknown.id === item.id)?.reason;
    const observed = item.scorer === "script-from-player-trace" ? "缺少独立的自由续玩试验。" : reason ?? "证据不足。";
    return { ...item, lower: 0, upper: item.weight, observed, sources: [] };
  }
  const earned = roundScore(item.weight * verdict.level / 4);
  return { ...item, level: verdict.level, lower: earned, upper: earned,
    observed: `${verdict.level}/4。${verdict.reason}`, sources: verdict.frames.map(frame => join(dirname(playPath), frame)) };
});
const sum = (items, key) => roundScore(items.reduce((total, item) => total + item[key], 0));
const interval = items => [sum(items, "lower"), sum(items, "upper")];
const display = ([lower, upper]) => lower === upper ? String(lower) : `${lower}–${upper}`;
const dimensions = Object.fromEntries([...new Set(rows.map(row => row.dimension))]
  .map(dimension => {
    const items = rows.filter(row => row.dimension === dimension);
    return [dimension, { maximum: sum(items, "weight"), interval: interval(items) }];
  }));
const gateStatus = gate.summary.strictTaskSuccess === true ? "PASS" : gate.summary.strictTaskSuccess === false ? "FAIL" : "UNKNOWN";
const totalInterval = gateStatus === "PASS" ? interval(rows) : null;
const result = { task: "P04", rubricVersion: rubric.version, artifactVersion: gate.artifactVersion, gateStatus,
  maximum: sum(rows, "weight"), totalInterval, dimensions, reviewer: review.reviewer, limitations: review.limitations,
  shortReview: review.shortReview, rows };

const cell = value => String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
const link = (path, label) => `[${label}](<${relative(dirname(resolve(outputPath)), resolve(path))}>)`;
const sourceLinks = [link(gatePath, "功能资格"), link(playPath, "试玩与按键"), link(soakPath, "长时运行"), link(reviewPath, "多模态评审")];
const markdown = [
  "# P04 Highline Freight · 100 分评测",
  "",
  `功能资格 **${gateStatus}**。总分 ${totalInterval ? `**${display(totalInterval)}/${result.maximum}**` : "待功能资格通过后发布"}。`,
  "",
  Object.entries(dimensions).map(([dimension, value]) => `${dimension} **${display(value.interval)}/${value.maximum}**`).join(" · "),
  "",
  "| 维度 | 评分项 | 满分 | 如何评 | 结果与证据 | 得分 |",
  "| --- | --- | ---: | --- | --- | ---: |",
  ...rows.map(row => `| ${row.dimension} | ${row.name} | ${row.weight} | ${cell(row.method)} | ${cell(row.observed)} ${row.sources.map((path, i) => link(path, `证据 ${i + 1}`)).join(" · ")} | ${display([row.lower, row.upper])} |`),
  "",
  `评审方式为 ${review.reviewer}。${review.limitations ?? ""}`,
  "",
  ...(review.shortReview ? [review.shortReview, ""] : []),
  `${sourceLinks.join(" · ")} · ${link(rubricPath, "评分规则")}`,
  "",
].join("\n");
await writeFile(outputPath.replace(/\.md$/, ".json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
await writeFile(outputPath, markdown, { flag: "wx" });
console.log(`${outputPath}\n${totalInterval ? display(totalInterval) + "/" + result.maximum : gateStatus}`);
