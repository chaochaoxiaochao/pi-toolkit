# Pi Background Tasks

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-background-tasks)](https://www.npmjs.com/package/@maxiaochao/pi-background-tasks)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/package.json)

在 Pi 内运行非阻塞后台 Shell，支持底部状态栏计数点击、`Alt+J` 任务面板、实时输出尾随、进程树清理与等待期缓存保活。

**为什么做：** 对齐 Claude Code CLI 的后台 Shell 体验，从底部 TUI 交互（计数、列表、详情、一键停止）到底层实际执行（原生 Bash 输出契约、有界日志、进程树清理与完成唤醒）全面拉齐。

![真实 Pi Shell 详情面板：状态、耗时、命令与实时日志](docs/screenshot.png)

## 安装与更新

要求 **Pi 1.3.0+**。已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装，勿重复安装：

```bash
# 独立安装
pi install npm:@maxiaochao/pi-background-tasks
pi update npm:@maxiaochao/pi-background-tasks
```

## 演示

![真实 Pi 后台 Shell 列表](docs/shell-list.png)

<details>
<summary>查看交互演示动图（GIF）</summary>

![底栏计数、任务列表、实时详情、取消与历史演示](docs/demo.gif)

</details>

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

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/TESTING.md)。
