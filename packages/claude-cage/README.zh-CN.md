# Pi Claude Cage

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-claude-cage)](https://www.npmjs.com/package/@maxiaochao/pi-claude-cage)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.6.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/package.json)

通过持久化 stdio 桥接 **Linux Cage 虚拟机** 内的 Claude Code，同时在宿主机 Pi 原生执行全部文件编辑、Bash 命令与 1 小时缓存保活。*（实验性可选 Provider）*

**为什么做：** 基于 Cage 虚拟机 + 锁定版本的 [pi-claude-code](https://github.com/earendil-works/pi-claude-code/tree/0665b571fe36e4faa894a57c20c2c0be047f3e11)，让使用 Claude Code 的体验与宿主机完全一致——账号与凭据隔离在虚拟机内，代码、工具与日常构建全部留在宿主机 Pi。

![Pi Claude Cage 架构图：Cage 虚拟机 + pi-claude-code 实现宿主机一致体验](docs/architecture.png)

## 安装与配置

**前置要求：** 宿主机 Pi **1.6.0+**、Node.js **22.19+**、`tar`；已运行的 Linux Cage VM（`cage` **0.2.1-wired.2+** 且 Workbench 运行中）；客机 Node.js **22.19+**、npm、Git 与官方 `claude` CLI。未内嵌在 `@maxiaochao/pi-toolkit` 中。

```bash
pi install npm:@maxiaochao/pi-claude-cage
pi update npm:@maxiaochao/pi-claude-cage
```

## 演示

![通过 Claude Cage stdio 桥在宿主机 Pi 执行 read 工具](docs/screenshot.png)

<details>
<summary>查看交互演示动图（GIF）</summary>

![Claude Cage 架构、状态检查与宿主机工具调用](docs/demo.gif)

</details>

## 快速开始

先在 `claude-cage.json` 中设置三个路径，再在 Pi 中依次执行 `/reload`、`/claude-cage-setup` 和 `/claude-cage-status`。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.zh-CN.md) · [配置参考](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.zh-CN.md) · [配置示例](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json)

## 文档与测试

详见 [guest/SETUP.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/SETUP.md)、[guest/upstream.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/upstream.json) 与 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/TESTING.md)。
