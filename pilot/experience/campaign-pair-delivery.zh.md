# G01–G20 并行交付：每个独立对话两款

十个 Codex 对话共享本地 PWB checkout，但**不共享写入范围**。从 GameBench 项目进入 `PWB/`，只维护自己两款的 `pilot/experience/campaign-calibration/Gxx.json`、该两款的简短交付文档 `pilot/experience/campaign-calibration/Gxx-Gyy.md` 和自己的 `runs/campaign-e2e-Gxx-Gyy-*`。不要随意改公共脚本、基准游戏、原四款得分或另一个对话的文件。公共评测 bug 要在报告中写具体错误和最小复现场景。不要 push 或推断父对话已经上传服务器。

## 每款验收

1. **可玩的来源与再现。** 核对 `runs/campaign-opencode-all-001/`、`runs/campaign-opencode-timeout-retry-001/`，同游戏如果已经有带 OpenCode 日志的有效冻结包且是真的三关成品，可以复用。否则用 `scripts/generate-campaign-opencode.mjs` 生成。若生成物不合格，用 OpenCode 修正公开合同不一致并建立新版本；需要记录迭代后成绩，不冒充首轮盲测。Builder 只见公共合同与局面，勿泄露隐藏通路和 rubric 探针。禁止用仓库参考实现替代生成物。
2. **正常玩到结局。** 自己浏览器试玩或审阅原生动作截图，望见真实世界反馈、展示关卡目标、三关递进、失败重试、结局和可重新开局。再跑功能门槛、两种恢复、独立画面响应与 600 秒同页审计。若发现误判，保存截图/轨迹并定位哪里不足，不得为了得分放水。
3. **优化合理的 rubric。** 以 `campaign-{freight-survey,network-operations,pursuit}.mjs` 相应 `Gxx` 卡片为基线，另存一份符合原同型 JSON 的专属卡。保留功能门槛、三个维度、11 项和原权重。六个主观项都写该游戏独立的 0/2/4 锚点，不让美术精致自动覆盖玩法；用一个合格正例和一个已知不应得高分或缺证对照验证可判性，记录两者为何有区分。先冻结卡再跑正式裁判，不能围绕观察到的分数调档。两类恢复触发条件要能从真实日志指出，不能只抄意图。
4. **试玩、视觉和总分。** `qwen4-max` 独立盲玩六个开局，另做策略调整与复验；主裁判也是 `qwen4-max` 逐项独立评审，Codex 第二裁判可选，不覆盖主分。盲玩没全通不是自主拒绝续玩。为避免高难度游戏完全丢掉后两项，请**所有游戏一律**另跑 `--matched-opportunity`：六次独立同一方案，把实录键盘演示带到结局，模型知情后中性选择退出/继续。这个辅助的 100 分与自然首通总分分列；它只替换第 10/11 项的取样方式，不替换第 1–9 项、不把演示记录为自主全通、不把缺证当零。若任何项仍缺证，优先用新版本、有效取证或审计修复；真无法测再写明确阻塞，不硬填数字。
5. **终稿。** 每款交付同一冻结版本的产物哈希、模型/API 试玩席位数与自主首通、分项视觉/核心/长时、功能及两个续玩分母、自然总分或区间、标准机会总分或区间、证据路径和 rubric 对照原因。必须落盘交付文档，不仅在对话里口头报告。主评和标准机会分数都需可复算。

## 本地命令示例（把 ID、输出路径替换为本对话专属值）

在进程环境中加载父对话指定的、临时权限受限的凭据；不要打印、复制到 Builder、写到日志或仓库。没有额度或凭据失效如实报告。优先用 PATH 上的 OpenCode，缺失则找安装缓存：`find "$HOME/.npm/_npx" -path '*/opencode-darwin-arm64/bin/opencode' -type f -perm -100 -print -quit`。

```sh
node scripts/generate-campaign-opencode.mjs --games=Gxx,Gyy \
  --out=runs/campaign-e2e-Gxx-Gyy-build-001 --opencode="$OPEN_CODE_BIN" --workers=1 --budget-ms=600000
node scripts/evaluate-campaign-experience.mjs --games=Gxx,Gyy --builds=BUILD_RUN \
  --out=runs/campaign-e2e-Gxx-Gyy-eval-001 --rubrics=pilot/experience/campaign-calibration \
  --workers=1 --model-workers=2 --seats=6 --batches=14 --duration-ms=600000 --matched-opportunity
node scripts/rescore-campaign-experience.mjs runs/campaign-e2e-Gxx-Gyy-eval-001
```

大量浏览器和模型会并发，请保持每对游戏上述并发上限；输出目录必须是新的。不要把只跑了短测的数字当正式成绩。若需从不同批次复用各自的 OpenCode 产物，分别跑 `--games=Gxx` 和 `--games=Gyy`，无需合并或改写旧生成清单。先清查正在进行或已完成的批次，避免重复付费与重做。
