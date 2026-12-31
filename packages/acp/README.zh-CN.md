# Pi ACP

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-acp)](https://www.npmjs.com/package/@maxiaochao/pi-acp)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/package.json)

将官方 [Antigravity CLI（`agy`）](https://antigravity.google/docs/cli/acp/) 通过 ACP stdio 接入 Pi，原样投影原生工具卡片、支持回合内 `ask_question` 弹窗与 Herdr 子任务上报。

**为什么做：** 参考 T3 Code 的 ACP 适配器思路，把 `agy` 当作完整 Agent 而非模型代理接入——Pi 保留终端 UI、编辑器与会话树，AGY 保留原生推理、工具、Rules/Skills/MCP。

![Pi ACP 架构图：参考 T3 Code ACP 适配器接入 AGY 完整 Agent](docs/architecture.png)

> **安全提示：** 每次启动均固定传递 `--dangerously-skip-permissions`（`pi --no-approve` 不会关闭），请仅在受信任工作区使用。由 Pi Bot 0.2 及以上这类程序看管时不带这个参数：每条命令先问，普通命令放行，推送和删除等你决定。AGY 自带的写文件工具从不询问。

## 安装与更新

要求 **Pi 1.10.0+**、**Node.js 22.19+** 及已登录的 `agy`。未内嵌在 `@maxiaochao/pi-toolkit` 中，可与主包共存。

```bash
pi install npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-acp
```

## 演示

![ACP 事件投影的 Pi 原生工具卡片](docs/screenshot.png)

<details>
<summary>查看交互演示动图（GIF）</summary>

![Pi ACP 工具卡片、Ctrl+O 与 ask_question 交互](docs/demo.gif)

</details>

## 快速开始

在可信的临时仓库用 `/model` 选择 `agy/…`，然后问“根目录有哪些文件？不要修改任何文件。”

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/TESTING.md)。
