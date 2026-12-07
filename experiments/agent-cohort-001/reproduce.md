# 如何复核本轮结果

从 `PWB` 仓库根目录运行。以下命令使用本机保存的原始截图、原生键盘和事件记录、模型回执；不需 API 密钥，不重新抽样。`runs/` 是本机实验归档而非 Git 跟踪目录。

```sh
node scripts/experience-plans.mjs --check
node --test scripts/experience/*.test.mjs
node scripts/experience/rescue-repeat-report.mjs verify
node scripts/experience/standardized.mjs audit
node scripts/experience/cohort-summary.mjs runs/agent-cohort-offline-reproduction
```

最后一条从对应的正式裁判、功能 gate、游戏摘要、自然轨迹、同页稳定性记录重建每个批次的 11 项，并复核标准化组；输出选未使用的路径。摘要中的来源链接相对于输出位置，因此换目录时文件不一定逐字节相同，分项、分母和得分应相同。

| 想核对什么 | 从哪里开始 |
|---|---|
| 独立自然玩家、预算与排除条件 | [登记](preregistration.md)、[18 个正式 Codex 席位与 2 个定性案例](codex-seats.json)；逐局 `turns`、`actions`、截图、首通事件保存在 `runs/agent-cohort-001/model/` 与 `codex-panel/model/` |
| P01 为何 6 次首通只有 4 个有效选择 | [首通前缀核验后的 P01 报告](codex-first-win/P01.md)。对第 4、5 席只恢复由合法按键与原生事件共同证明的首通，不推定无效选择为退出 |
| P02 为何后来补出两项 | [原包](qwen/P02.md)和[类型化自述投影后的报告](qwen-typed-intent/P02.md)。两份证据包仅改变原本未被发送的对照理由投影；其他请求与回执逐项匹配 |
| 新 P06 到底改了什么 | [构建与 600 秒审计](../../runs/agent-cohort-001/rescue-repeat/report.md)。`rescue-repeat.mjs` 在单独目录派生并核对构建；原版不修改 |
| 示范组是不是独立玩家 | [逐席结果](../../runs/agent-cohort-001/standardized/report.md)及相邻 `manifest.json`、每席 `reservation.json`、`trace.json`。重开探针是独立页面，不属于 24 席模型样本 |
| P05 为什么沿用旧分数 | [原构建完整自然评分](../playthrough-formal-002/P05.md)已有六个有效选择，通过路线正反序校准。本轮新增的是其独立的示范后接手组，不改写自然组 |

新研究若要重跑付费的模型决策或裁判，使用新的登记与输出目录；不要删掉失败席位、重用相同预约、从多次抽样里只挑出通关局，也不要拿示范输入补自然轨迹。
