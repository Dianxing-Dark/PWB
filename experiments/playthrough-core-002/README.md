# 四款完整游戏：P04 评测迁移的第二版

**后续状态：**下文是正式盲评前的取证记录。正式盲评现已完成；见[最终逐项结果](../playthrough-formal-002/README.md)和[校准及取证修正记录](../playthrough-formal-002/review.md)。

2026-12-07 · **改的是评测器，不是游戏。** 保留 P04 的 11 个分项和画面 30 / 核心玩法 40 / 长时性 30 的权重；四款各有独立的[核心玩法分档](../../pilot/experience/playthrough-core.json)。本轮重用冻结的真实模型轨迹，补做键盘重开探针和 P04 动态采样。不是又做了 24 个自然开局，也没有发布新总分。

| 游戏 | 首通前可核查的决策片段 | 新规则在历史数据中实际区分出的现象 |
|---|---:|---|
| P01 · 3D 双压板 | 144 | 同为下层、箱已压 A、角色位置 `(0,0,3.67)`，首局 `start-1` 的两次尝试中，一次向右后继续向前而失去支撑、跌落；另一次向右后停住仍有支撑。6 局均未首通，没据此臆测玩家找到坡道或踩过上层 B。 |
| P02 · 2D 双压板 | 112 | 31 段的操作前自述提到坑或危险；10 段实际触坑。另有 3 段实触 B、1 段双板计时中断、2 段门放行。不同列可重叠，不能相减当作避险成功数。首个自然开局因模型返回格式错误排除，仍保留在开局登记中。 |
| P05 · 双路线钥匙 | 42 | `start-2` 的下路与自选续玩上路都有取钥、开对应门、穿门和出口胜利记录。上路经过升坡和下坡；不是仅仅换了钥匙颜色。节奏另比下路的拾取与错过，进步另比同路基线、调整、重放：输入时长分别为 10.00 / 11.22 / 11.22 秒，无门钥状态变化的 E 都是 1 次。换路不是同路进步。 |
| P06 · 危险区救援（参考版） | 132 | 40 段观测到屏障挡脉冲，3 段关机，3 段证实关机后推进了完整的 90 刻且无新脉冲；2 段救人、2 段抵达出口。挡一次、停发、救人和获胜不是同一个指标。 |

合计 **430 段**。计数单位是带截图和原始按键索引的模型决策，不是玩家数、事件总数或得分；只计首通前的 `first` 阶段。P05 的自由探索及各游戏的策略重放单列。在这四个包中，每款的六个裁判分项均通过图片可读性、来源和输入结构的预检。**可送审不等于已获分。** [本机审计汇总](../../runs/playthrough-core-verified/audit.json) · [四款证据包及 P05 校准对照](../../runs/playthrough-core-verified/) · [旧版评分](../playthrough-experience-pilot-001/README.md)。本机 `runs/` 是可重建的运行产物，不随 Git 分发。

## 怎么判，什么不能判

- **选择和节奏。** 先复核模型请求、输入及原生轨迹，再取连续两个决策画面之间的实际操作。比较同一玩法阶段、相近起点（角色距离 ≤1 游戏单位；有箱时箱距 ≤0.6、充能差 ≤12 刻）。P06 启用状态还要求脉冲相位环距 ≤15 刻。跨重开、无对应结果图、仅位移像素差均不充当选择证据。确定性选取后果清楚的示例，节奏优先另取带不同等待的示例；这不是总体发生率抽样。裁判看见起始图、结果图、真实按键和模拟刻，不能把模型推理等待当成游戏等待。
- **策略。** 可比入口 + 自主调整 + 输入重放；P05 还要求同一已完成分支。报告具体里程碑和成本而不是只报输赢。位移弦长是端点估计，不等于精确路线；未改变门钥的 E 不等于已证实“在锁前试错”。缩短放弃时间、重复摆箱或击中次数本身都不构成进步。
- **续玩。** 新跑法在**另一个正常入口页面**重放首通输入并按原生 R，保留按键、事件、尝试编号和导航记录。成功重开且能移动才向停在胜利画面的真实玩家提供中性选择；无效或不确定不计退出。只有 6 个独立开局且至少 4 个有效选择才给续玩分。此次独立浏览器复核：[P02 能重开](../../runs/core-audit.H4wbj0/P02-probe.json)、[P05 能重开](../../runs/core-audit.H4wbj0/P05-probe.json)、[当前 P06 不能](../../runs/core-audit.H4wbj0/P06-probe.json)：R 确实送达，前后都停在尝试 0、第 616 刻的胜利态。P01 无自然首通，未借规定回放补分母。旧数据仅用同构建已审核的稳定性轨迹佐证能力，不信任旧编号标记。新版本可以通过 `play.mjs … --config CONFIG.json` 指定新的冻结游戏和门槛报告；配置字段与适配器 `prepare` 返回的 `gameDir / gatePath / urlPath / controls / playGoal / interactKeys / restartKey` 相同。
- **P05 校准。** 同一玩家的两条真实路线，分别制作“含取钥与开门过程”和“只留路线事实及胜利终态”两种证据，再各自交换呈现顺序。四份盲评输入均已通过预检。预设判据：完整证据两次均 ≥3 档；仅终态两次均 ≤2 或证据不足；同一材料交换顺序后差 ≤1 档（弃评须一致），无无效回执。这是对一组已知对照的测试，不是跨玩家、跨裁判信度。**当前没有 `DASHSCOPE_API_KEY`，没有运行四次独立评分，不能宣称裁判稳定。**
- **与 P04 的动态比较。** 在原 P04 冻结构建上重放已记录的第一步推箱输入，实际截取第 **14、18、22、25、29、33** 刻；箱子 x 从 −5.325 移至 −3.900。四款游戏与此 [P04 独立动态包](../../runs/core-audit.H4wbj0/p04-motion/packet.json) 共用连续帧门槛（同尝试同序列，至少 4 帧，相邻 1–6 刻，至少 3 种图像）。新包只供运动质感复评；**不把旧 P04 关键帧分数直接拿来横排**，也不回写旧报告。

## 复现（从 PWB 根目录运行；输出选未使用的路径）

```sh
node scripts/experience-plans.mjs --check
node --test scripts/experience/*.test.mjs
node scripts/experience/verify-core.mjs runs/pwb-exp-dec06 runs/core-rerun
node scripts/experience/recheck-restart.mjs runs/pwb-exp-dec06/rescue/evidence.json \
  runs/pwb-exp-dec06/model/P06/start-1/trace.json runs/core-rerun/P06-probe.json
node scripts/experience/p04-motion.mjs runs/highline-freight-4waR9H runs/core-rerun/p04-motion
```

后两条使用本机 Chromium；P04 可以换用 `node scripts/p04-game.mjs` 准备的目录，脚本会核对已发表构建的摘要。只有下面的 `--judge` 和 `judge.mjs` 会请求百炼（须事先在环境中配置密钥，不写入文件）。P05 新评分器会读取裁判报告同目录的 `P05-calibrated.json`；若未取得同一证据包、同一裁判的四份独立回执并通过对照，选择项保留 UNKNOWN，不发布完整总分。校准分档本身不作为游戏分数。

```sh
node scripts/experience/calibrate-choice.mjs runs/core-rerun/P05-packet.json runs/core-rerun/P05-calibrated.json --judge
node scripts/experience/judge.mjs runs/core-rerun/P05-packet.json runs/core-rerun/P05.json
node scripts/experience/score.mjs runs/pwb-exp-dec06/keys/evidence.json runs/pwb-exp-dec06/model/P05 runs/core-rerun/P05.json runs/core-rerun/P05.md
node scripts/experience/judge.mjs runs/core-rerun/p04-motion/packet.json runs/core-rerun/P04-motion-only.json
```
