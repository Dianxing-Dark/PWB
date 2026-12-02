# P04 Highline Freight · 100 分评测

功能资格 **PASS**。总分 **64.71/100**。

画面美观 **22.5/30** · 核心好玩性 **20/40** · 长时性 **22.21/30**

| 维度 | 评分项 | 满分 | 如何评 | 结果与证据 | 得分 |
| --- | --- | ---: | --- | --- | ---: |
| 画面美观 | 第一眼吸引力 | 10 | 开局原图。判断视觉焦点、构图以及想点开的理由。 | 3/4。play-00.png 中低台、悬空升降台与高台闸门构成清晰的等距对角线，橙色警示条、绿色交付区与深色背景形成明确焦点，'Bridge the gap.' 标题直接点题，但主体偏小、整体色调偏灰使第一眼冲击略逊于满档。 [证据 1](<../p04-experience-001/play/play-00.png>) | 7.5 |
| 画面美观 | 构图与风格 | 10 | 低台、运输中、高台对应截图。看灯光、材质、色彩和界面是否一致、有辨识度。 | 3/4。play-00.png、play-04.png、play-07.png 到 play-12.png 各阶段保持同一套青灰金属台面、橙色边缘条纹、琥珀色闸门与绿色交付垫配色，HUD 标签（LOW DOCK/HIGH DOCK、GATE CLOSED/OPEN、LIFT CYCLE）字体与描边风格统一，材质细节较简洁但主题可辨认。 [证据 1](<../p04-experience-001/play/play-00.png>) · [证据 2](<../p04-experience-001/play/play-04.png>) · [证据 3](<../p04-experience-001/play/play-07.png>) · [证据 4](<../p04-experience-001/play/play-12.png>) | 7.5 |
| 画面美观 | 动态质感 | 10 | 时间对齐的升降台启停、货箱移动、过闸短片或密集连续帧。检查动作衔接、重量感与视觉反馈。 | 3/4。play-02→04→06→07.png 显示升降台随 LIFT CYCLE 2.1→4.7s 平滑抬升且角色与货箱同步随行、投影随之位移，play-22→23.png 在 883→891 刻间闸门由 CLOSED 变 OPEN 并抬起、货箱被推过闸口，启停与过闸反馈衔接连贯，但缺少更密集的连续帧来验证重量感细节。 [证据 1](<../p04-experience-001/play/play-02.png>) · [证据 2](<../p04-experience-001/play/play-04.png>) · [证据 3](<../p04-experience-001/play/play-06.png>) · [证据 4](<../p04-experience-001/play/play-07.png>) · [证据 5](<../p04-experience-001/play/play-22.png>) · [证据 6](<../p04-experience-001/play/play-23.png>) | 7.5 |
| 核心好玩性 | 选择与掌控感 | 16 | 比较同一推进阶段的两个合法时机或摆位选择，引用动作及其交付或过闸结果。 | 2/4。同一 highDock 阶段，尝试0在 play-08.png（tick304）GATE OPEN 时按 D 顺利过闸交付，而尝试1在 play-18.png（tick447）GATE CLOSED 时按 D 被挡、cargoX 停在8.2，直到 play-23.png（tick891）门开才通过，说明推进时机这一可控选择会改变结果，但取舍基本只有等门开的单一维度。 [证据 1](<../p04-experience-001/play/play-08.png>) · [证据 2](<../p04-experience-001/play/play-18.png>) · [证据 3](<../p04-experience-001/play/play-23.png>) | 8 |
| 核心好玩性 | 节奏与挑战 | 12 | 正常过门与错过后恢复两条轨迹。标注有效准备、纯等待、失败反馈和恢复时间。 | 2/4。错过后恢复轨迹清晰：play-18.png 撞闭门有 GATE CLOSED 与 LIFT CYCLE 反馈，随后 play-22.png（tick883）仍闭门纯等待、到 play-23.png（tick891）开门即过，挑战可理解且能继续，但 tick447→891 的整轮等待中玩家只能原地停滞，参与感有限。 [证据 1](<../p04-experience-001/play/play-18.png>) · [证据 2](<../p04-experience-001/play/play-22.png>) · [证据 3](<../p04-experience-001/play/play-23.png>) | 6 |
| 核心好玩性 | 策略调整与进步 | 12 | 给出首次尝试和一次策略调整的前后对照，例如改变推箱时机后少等一轮，或改摆位后更容易过闸。 | 2/4。基线在第 2 个窗口过闸，交付为第 936 刻，调整在第 2 个窗口过闸，交付为第 946 刻，复验在第 2 个窗口过闸，交付为第 947 刻。基线在首个开窗时把货箱推到闸前却错过窗口，只能等下一轮才过闸交付；调整改为先等待、再于后续开窗一次推箱过闸并交付，复验从另一开局重放同一操作得到相同结果。存在可练的推箱时机动作且重放可重复，但调整后仍在同一开窗轮次完成、未见少等一轮或新解法，收益范围较窄，故给2档。 [证据 1](<strategy/trace.json>) · [证据 2](<strategy/play-04.png>) · [证据 3](<strategy/play-06.png>) · [证据 4](<strategy/play-12.png>) · [证据 5](<strategy/play-13.png>) · [证据 6](<strategy/play-21.png>) · [证据 7](<strategy/play-30.png>) · [证据 8](<strategy/play-31.png>) · [证据 9](<strategy/play-36.png>) · [证据 10](<strategy/play-45.png>) · [证据 11](<strategy/play-46.png>) | 6 |
| 长时性 | 同会话运行 | 10 | 10 × min(1, 有效稳定时长毫秒 / 600000) | 605.1 秒，首次异常 未观察到。 [证据 1](<../p04-experience-001/stability/p04-soak.json>) | 10 |
| 长时性 | 标准交付重复 | 5 | 5 × min(1, 验证成功的标准交付数 / 10) | 标准交付 19 次。 [证据 1](<../p04-experience-001/stability/p04-soak.json>) | 5 |
| 长时性 | 偏离后恢复 | 5 | 2.5 × min(1, 验证成功的错过窗口后交付数 / 10) + 2.5 × min(1, 验证成功的跌落重试后交付数 / 10) | 错过窗口后交付 19 次，跌落后重试交付 19 次。 [证据 1](<../p04-experience-001/stability/p04-soak.json>) | 5 |
| 长时性 | 主动续玩比例 | 5 | 5 × 主动续玩的有效样本数 / 有效样本总数 | 6 个独立起点，6 个到达续玩选项，6 个有效样本。其中 2 个执行了有玩法作用的续玩操作。 [证据 1](<followup.json>) | 1.67 |
| 长时性 | 续玩有效时长 | 5 | 5 × 所有有效样本的平均 min(1, 各样本续玩有效时间毫秒 / 10000)，退出样本以 0 时长计入 | 6 个独立起点，6 个到达续玩选项，6 个有效样本。各有效样本的续玩有效毫秒为 3817、0、0、0、0、2700。 [证据 1](<followup.json>) | 0.54 |

评审方式为 阿里云百炼 qwen4-max。视觉与前两项好玩性评分复用同一构建的首轮证据，动态质感依据关键帧。补测使用 qwen4-max 试玩、qwen4-max 独立评审策略。自由续玩反映所测模型的行为，样本量为 6。

最有意思的是 play-08.png 抓准 GATE OPEN 一气推箱过闸、到 play-12.png 交付的顺畅时机权衡；最拖慢节奏的是尝试1在 play-18.png 撞上闭门后，从 tick447 一路空等到 play-22.png（tick883）才见 play-23.png 开门，整轮几乎只能原地停滞。

## 自由续玩样本

| 开局 | 首次交付 | 选择 | 有效样本 | 有效时长 |
| --- | --- | --- | --- | ---: |
| [start-1](<start-1/trace.json>) | 完成 | 继续 | 是 | 3.817 秒 |
| [start-2](<start-2/trace.json>) | 完成 | 退出 | 是 | 0 秒 |
| [start-3](<start-3/trace.json>) | 完成 | 退出 | 是 | 0 秒 |
| [start-4](<start-4/trace.json>) | 完成 | 退出 | 是 | 0 秒 |
| [start-5](<start-5/trace.json>) | 完成 | 退出 | 是 | 0 秒 |
| [start-6](<start-6/trace.json>) | 完成 | 继续 | 是 | 2.7 秒 |

[功能资格](<../p04-experience-001/qualification/report.json>) · [试玩与按键](<../p04-experience-001/play/p04-play.json>) · [长时运行](<../p04-experience-001/stability/p04-soak.json>) · [多模态评审](<../p04-experience-001/qwen-review.json>) · [补测试验](<followup.json>) · [策略评审](<strategy-judgment.json>) · [评分规则](<../../pilot/evaluator/p04-experience-v0.2.json>)
