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

## 快速开始

在有测试脚本的项目里告诉 Pi：“用后台任务运行 `npm test`，结束后告诉我退出码。”按 `Alt+J` 查看进度。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.zh-CN.md)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/TESTING.md)。
