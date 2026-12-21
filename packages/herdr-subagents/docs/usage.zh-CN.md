# Herdr Subagents 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json)

## 跟着做

在 Herdr 内启动 Pi，执行 `/herdr-subagents agents` 确认 `reviewer` 与 `explorer` 可用。把示例任务列表作为 `herdr_subagents` 工具参数交给模型，不要写进配置文件。用 `/herdr-subagents active` 查看两个分屏。结果中一份报告关注行为，另一份关注测试缺口。

[示例工具参数：review.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/examples/review.json)

## 执行模型与交互

- **显式 Persona：** 每个任务必须指定 `agent`（`explorer`、`reviewer`、`worker` 或自定义 Persona）。含写权限任务串行前台运行（`concurrency: 1`）；只读批次支持并发与 `background: true`（空闲等待期由 Toolkit Core 保活 Prompt Cache，详见 [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md)）。
- **分屏跳转与清理：** 在 Pi 1.4+ 全屏模式下直接点击 Fleet 任务行（或 `/herdr-subagents focus <n>`）切到子分屏；在子分屏按 `Alt+P` 或 `/parent` 返回主会话。未聚焦的已完成标签页自动关闭。
- **结构化上报与兜底：** 子 Agent 通过 `subagent_report` 落盘到 `.pi/herdr-subagents/runs/<run-id>/`。漏报最多提醒一次，再次漏报标记未确认 `missing_report`；最终 Provider 报错进入 `waiting_interaction` 等用户在子分屏修复后继续；用户按 `Esc` 经 `abortGraceSeconds`（默认 30s）宽限后记录 `child_aborted`。
- **接入 AGY 子 Agent：** 安装 [Pi ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) 后，在 Persona 中配置 `"packages": ["@maxiaochao/pi-acp"]` 与 `agy/...` 模型即可。

## 工具与命令

- **`herdr_subagents`**：派发 `tasks[]`（`name`、`prompt`、`agent`，可选 `model`/`thinking`、`label`、`concurrency`、`background`）。
- **`herdr_subagents_control`**：`list`（Persona 列表）、`status`（`runId`）、`history`（游标分页，默认 10、上限 50）、`cancel`、`cleanup`。
- **`/herdr-subagents`**：`active`、`history [cursor]`、`focus <n>`、`agents`、`models`、`settings`。

## 常见问题

Persona 不可用时，检查 `/herdr-subagents settings` 和资源选择器。并行任务被拒时，把写操作拆成前台 `worker` 任务，并发设为 1。分屏空闲不能证明完成，请在历史记录中确认报告。
