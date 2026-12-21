# Herdr Subagents

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-herdr-subagents)](https://www.npmjs.com/package/@maxiaochao/pi-herdr-subagents)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/package.json)

用可见、可点击、可随时接管的 [Herdr](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) 终端分屏运行串行或并行 Pi 子 Agent，支持 Persona 预设、Fleet 面板与结构化汇报。

**为什么做：** 传统无头子 Agent 是黑盒——卡住看不见、出错接管不了；基于 Herdr 的实终端分屏让每个子 Agent 全程透明、可交互，同时只向主会话汇报一份精简结论。

![Herdr Subagents 并行运行 3 个真实交互式 Pi 子 Agent 分屏](docs/screenshot.png)

## 演示

https://github.com/user-attachments/assets/8ddf3ae6-a11a-492b-9cae-d9496ba65b67

完整发布录屏同步打包于 [`docs/demo.webm`](docs/demo.webm)。

## 安装与更新

需在 **Herdr 工作区** 中运行 Pi。已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装：

```bash
pi install npm:@maxiaochao/pi-herdr-subagents
pi update npm:@maxiaochao/pi-herdr-subagents
```

## 快速开始

在 Herdr 内执行 `/herdr-subagents agents`，然后请 Pi 并行安排两个只读任务审查当前改动。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json) · [示例工具参数：review.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/examples/review.json)

## 测试与架构

Herdr 和 Goal 共用内嵌 Core 的报告协议。子 Agent 空闲不等于任务完成，只接受本次尝试中通过校验的报告。

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/TESTING.md) 与 [ARCHITECTURE.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/ARCHITECTURE.md)。
