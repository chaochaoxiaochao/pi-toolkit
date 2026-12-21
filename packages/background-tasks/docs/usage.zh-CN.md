# Background Tasks 使用指南

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md)

## 跟着做

在有测试脚本的项目里启动测试，同时让工作模型阅读 README。按 `Alt+J` 查看命令、耗时和最近输出，按 `Esc` 关闭面板，任务继续运行。收到完成通知后，让模型指出首个失败用例，不必把整份日志塞进上下文。

## Agent 工具（`background_task`）

固定为 `model-only`（不通过 Codemode 暴露）。最多 **2** 个并发运行任务；默认超时 **1800s**（范围 `1`–`7200`，不接受无超时）。

```text
background_task({ action: "start", command: "npm test", description: "Run test suite", timeout: 600 })
background_task({ action: "output", id: "<task-id>" })
background_task({ action: "list" })
background_task({ action: "cancel", id: "<task-id>" })
```

## 交互与底栏控制

点击最底部状态行的 **`1 shell` / `N shells`** 或按 **`Alt+J`**：

- **单个运行中任务：** 直接进入 **Shell details**。**多个任务：** 进入 **Background** 列表（`↑`/`↓`、`Enter` 或点击，展示运行中 + 最近 20 条已完成）。
- **快捷键：** `←` 返回列表，`Esc` 关闭，`x` 停止选中任务。打开面板时自动隐藏底栏，关闭后恢复。
- 直接基于 Pi 原生 `createLocalBashOperations()` 本地执行，无 `/bg` 命令，不依赖终端复用器。

## 完成唤醒、缓存保活与限制

- **安全边界投递：** 仅在任务完成时唤醒主 Agent，只汇报**状态与日志路径**（不自动灌入原始 stdout/stderr）；读取已完成任务的 `output` 后自动消费提醒。
- **等待期缓存保活：** 主会话空闲等待后台任务时，Toolkit Core 在缓存 TTL 的 90% 处触发隐藏刷新（`toolkit-cache-refresh`，不进对话历史），掉命中或用户发言即停止。详见 [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md)。
- **输出与清理上限：** `output` 返回末尾 **100 行 / 8 KiB**；磁盘日志单任务上限 **32 MiB**、单会话 **256 MiB**（`0700`/`0600` 临时文件）。退出、`/new`、`/resume`、`/fork`、`/reload` 时清理进程组与临时日志。

## 常见问题

没有专用配置文件，也没有 `/bg` 命令。每次启动单独设置 `timeout`。两个名额都占用时，等其中一项完成或取消它。切换会话前先保存需要的诊断信息，不要直接公开原始日志。
