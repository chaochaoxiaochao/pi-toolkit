# Pi Background Tasks

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-background-tasks)](https://www.npmjs.com/package/@maxiaochao/pi-background-tasks)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/package.json)

在 Pi 内运行非阻塞后台 Shell：统一 `bash` 入口（支持 `run_in_background` 与 120 秒/`Alt+G`/插话无损转后台）、底部状态栏计数点击、`Alt+J` 任务面板、实时输出尾随、进程树清理与等待期缓存保活。

**为什么做：** 对齐 Claude Code CLI 的后台 Shell 体验，从单一 `bash` 入口、前台无损转后台到底部 TUI 交互（计数、列表、详情、一键停止）、有界日志与进程树清理全面拉齐。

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

## 快速开始

在有测试脚本的项目里告诉 Pi：“在后台运行 `npm test`，结束后告诉我退出码。”长命令运行中按 `Alt+G` 可不杀进程转入后台，按 `Alt+J` 查看进度与日志。

可选配置统一写在 `~/.pi/agent/background-tasks.json`，修改后执行 `/reload`（或重启 Pi）生效：

- **提高后台超时上限**：写入 `{"maxTimeout": 14400}` 可将上限从 2 小时提高到 4 小时（默认超时仍为 30 分钟）。
- **修改或禁用快捷键**：写入 `{"shortcuts": {"togglePanel": "alt+b", "moveToBackground": "alt+m"}}`；设为 `null` 或 `[]` 可禁用对应快捷键（底栏计数仍可点击打开面板）。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.zh-CN.md)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/TESTING.md)。
