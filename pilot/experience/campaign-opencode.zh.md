# OpenCode 生成游戏：评测与复现

本流程测量 OpenCode 交付的作品，而不是 PWB 自带的示范作品。只有使用同一产物指纹的浏览器、模型试玩、裁判与耐久日志才能组成一个报告。[11 项评分规则](campaign-scoring.zh.md)与 P01/P02/P05/P06 权重相同。

## 生成、冻结、判定

1. **公开输入**：每款只给 [Builder 合同](../builder/campaign-opencode-contract.md)和该游戏公开的 `game.json`。后者提供三关规则与布局，不提供源码、通关轨迹、裁判提示或隐藏测试。每款从独立目录启动 OpenCode；macOS 沙箱禁止读取 PWB 工作区中不属于该席的代码，并仅允许写该席产物或运行时目录。通过本机临时中转调用 `qwen4-max` 时，Builder 进程拿不到真实服务 API key。
2. **交付**：`build.json`、`opencode.jsonl`、`build-index.json` 记录模型、预算、交付状态、输入和产物指纹。`artifact/` 是冻结可执行目录；只生成方案文字、超时或缺入口均不属于通过的作品。每次重试要有新目录，不能悄悄覆盖首轮。
3. **功能**：读公开观察接口但只由浏览器原生键盘推进；从正常入口把三关、负例、恢复、再开与每回合状态和独立参考判据核对。20 款共 30 条针对卡片规则的额外探针；另用屏幕取证验证相同回合执行两种操作是否产生可复验的不同画面，防止只写数据接口而没有可玩的画面。文字/配色自由，不能拿复制参考 DOM 当通过条件。浏览器禁止运行时跨站请求；没交付与已交付但规则不符分别记 `UNKNOWN` 和 `FAIL`。功能失败的作品不进入正式评分，避免把坏掉的控制/状态当成游戏“不好玩”。
4. **自然试玩与裁判**：`qwen4-max` 玩家收到当前截图和公开规则，不读隐藏状态；裁判另行按项收到对应实测证据。耐久及客观行为分是脚本计算的。可加开 Codex 作为第二裁判做视觉/体验分项对照，不能把两个裁判的结果默认为同一协议下的同一分。
5. **解释分数**：区分第一眼/构图/动态分的证据覆盖，列清首通、有效续玩分母和十分钟实测。`11/11` 才有主总分；区间不能按下界生成榜单，缺数据也不作为零分。参考版只用于门槛和难度校准，不能拿去填 OpenCode 作品的分数。

## 命令

先在调用环境中设置 `DASHSCOPE_API_KEY`，安装 Node.js、Chromium/Chrome 和 OpenCode CLI；不要把密钥写进项目、日志或可提交的环境文件。

```sh
npm run generate:campaign:opencode -- \
  --games=G03,G06,G09,G15,G20 --out=runs/opencode-five-001 --workers=5
npm run evaluate:campaign -- \
  --games=G03,G06,G09,G15,G20 --builds=runs/opencode-five-001 \
  --out=runs/opencode-five-eval-001
node scripts/rescore-campaign-experience.mjs runs/opencode-five-eval-001
node scripts/summarize-campaign-evidence.mjs --builds=runs/opencode-five-001 --eval=runs/opencode-five-eval-001
```

使用不在 PATH 的 OpenCode，可传 `--opencode=/absolute/path/to/opencode`。前两条命令均支持 `--games=all`。正式每款六席和十分钟，`--seats=2 --duration-ms=0` 仅用于快速验收；正式得分不能从该快测外推。首次交付失败或功能失败可以重新跑同一公开合同，重新建目录并单独登记；不得改坏旧批次证据。

`--codex-second-judge` 启用已本地登录的 Codex CLI 第二裁判。它只看逐项评分包，不承担自由试玩。结果单独写到 `judgments-codex-secondary.json`；若 CLI 不可用，保留预检原因，主裁判仍可运行。

## 首轮实测样例（不是正式榜单）

对 OpenCode 交付的 **G03 脉冲编组场**，功能短测和画面响应审计均通过。`qwen4-max` 的主判显示画面 **15/30**（入口、风格、动态各 5），核心玩法 **19/40**（选择 4、节奏 9、策略 6）。两次独立盲玩均未完成三关，续玩没有有效分母；这批又没有同页十分钟记录，故只报 **34–64/100** 的缺证区间，不授予总分。Codex 第二裁判在这次运行超时，不用其空结果替换主判。

同一首轮短测的 **G06 余烬测绘**也通过了两道门槛，画面 **15/30**、核心玩法 **20/40**，两席均未完成全程，区间 **35–65/100**。G04、G05、G07、G10 在该版本的功能或独立可见性门槛失败，没有体验总分。单独的参考版 G09 曾完整出分，其结果不适用于任何 OpenCode 构建。

对应本地证据：`runs/campaign-opencode-all-001/G03/build.json` 与 `runs/campaign-opencode-earliest-eval-001/G03/{qualification.json,render-integrity.json,judgments.json,judgments-codex-secondary.json,score.json}`。`runs/` 保持在 Git 之外，发布时需另行打包证据；不要只凭本页数字复核。
