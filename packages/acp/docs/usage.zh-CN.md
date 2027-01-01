# ACP 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json)

## 跟着做

仅在可信仓库操作。即使使用 `pi --no-approve`，适配器也会加入 `--dangerously-skip-permissions`。先在启动 Pi 的终端确认 `agy models` 能列出模型。让模型列文件后，用 `Ctrl+O` 展开工具卡片。卡片是外部操作记录，Pi 不会再次执行。

1. 运行 `/model` 选择 `agy/...` 模型（`Shift+Tab` 切换推理强度）。
2. 按 `Ctrl+O` 展开原生 Pi 工具卡片（只渲染、不二次执行）。
3. `ask_question` 中用 ↑/↓ 移动，空格勾选，选 **Other…** 可自填，多选时保留已勾选项。←/→ 切题保留答案；Enter 进入下一题或提交，Esc 取消整份问答，不提交部分答案。

## 核心机制与 Herdr 集成

- **会话续跑与交接：** 匹配会话优先走 `session/resume`，旧版使用 `session/load`。同一工作目录下，AGY 1.5.28+ 可通过 `session/fork` 从已验证的回复分叉；用 Esc 取消回合后，下一条消息也会优先从取消前最后一个确认完成的回复分叉且不带入已取消的回合（不会撤销工作区已发生的修改）。没有匹配的步骤时，改为新建会话并交接最近约 32k 字符可见历史，并在取消回退时提示。`acp-sessions/` 只保存本地会话与步骤 ID、指纹，不保存消息正文。
- **手动切号：** 可选的 `pi-agy-account-pool` 在 Linux 上收录或切号后，默认 `agy` Provider 会在下一轮检查 `~/.gemini/pi-agy-generation`，重启 `agy acp` 并新建原生会话，不再续跑或分叉旧账号的原生会话。新账号会收到最近约 32k 字符的文本历史；若不想跨账号传递历史，请先 `/new`。
- **手动压缩：** AGY 回复后，即使 Pi 本地历史很短，也可用 `/compact`。仅当前 ACP 提供商绕过 `keepRecentTokens` 门槛，不改磁盘设置。摘要由 AGY 保管，Pi 保留本地历史。AGY 会把附加文字当成新任务，因此扩展会提示并忽略附加指令。
- **模型与思考档位：** 建立会话前使用 `agy models` 缓存。连接后优先使用 ACP 的 `models`，按当前会话的 `configOptions` 设置模型和 `thought_level`。没有模型选择项的旧版服务仍使用 `session/set_model`。AGY 可能已经执行工具，断连等错误不会交给 Pi 自动重试。
- **边界：** 自动压缩由 AGY 负责。ACP 模型上禁用 Pi 自动压缩与 `/btw`。单个常驻 `agy acp` 进程在 `/reload`、`/new`、`/resume`、fork、退出或回合失败时关闭。
- **Herdr Subagents：** 在 `~/.pi/agent/herdr-subagents.json` 的 Persona 中配置 `"packages": ["@maxiaochao/pi-acp"]`，子会话通过回环 MCP 暴露 `subagent_report`（只读角色仅开放 `read_file`，worker 开放读写与命令）。
- **插话：** Enter 让消息在 Pi 排队，不取消 AGY。没有工具调用时，等当前回答完成；有工具时，等已知工具全部结束，再向同一 AGY 会话发送下一条 `session/prompt`。此时 AGY 可能已开始下一步。Alt+Enter 等整轮结束，Esc 取消。Herdr 子会话不走这条插话路径。
- **用量：** 窗口大小在 AGY 首次上报前暂按 1M 计算，之后采用当前模型的 `usage_update.size`。Pi 把 input 加 cache read 当作上下文大小，超过窗口就会启动溢出压缩。AGY 的整轮用量是多次模型调用的累计值，所以 Pi ACP 把 AGY 最近报告的上下文大小填为 input，cache 计数为 0；Pi 因此不显示 AGY 的缓存命中率。整轮累计值保留在消息的 `acpTurnUsage` 中。被截断的 AGY 回合（`max_tokens`）仍显示截断提示，但不会被压缩重试。
- **由其他程序看管：** 扩展在 `pi.events` 上回应 `acp:host-request`，就能通过本机 MCP 给 AGY 加工具，并决定它的命令能不能跑，不限时。Pi Bot 用它提供 `task_report`、`task_ask`，并拦下推送。带上 `readOnly` 时，AGY 自带的工具只剩 `read_file`；能写的旧会话不会拿来接着用，因为 AGY 会保留会话开始时的工具。AGY 的命令被拒后会直接结束这一轮，适配器会把结果告诉它，让它在同一轮里接着做。没有看管时一切照旧。
- **Worktree：** 加载了 worktree Extension（完整工具包，或 `@maxiaochao/pi-worktree` 0.5.2 及以上）时，主会话通过本机 MCP 桥只向 AGY 提供 `enter_worktree` 一个工具。AGY 调用后，Pi ACP 结束本回合，Pi 像其他模型一样切换到 worktree 中 fork 出的会话。下一回合在 worktree 中新开 AGY 会话并交接有限历史：AGY 会话不能换目录，所以切换后的首个回合会一次性未缓存地发送 AGY 系统提示词和交接历史。没有该 Extension 时 AGY 看不到这个工具。Herdr 子会话不会获得它。

## 常见问题

如果没有模型，检查 `PATH` 中的程序、外部登录状态及配置，修复后执行 `/reload`。回合中断时先检查工作区再重试，外部 Agent 可能已经完成部分修改。
