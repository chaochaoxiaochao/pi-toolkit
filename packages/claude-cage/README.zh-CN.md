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

创建 `~/.pi/agent/claude-cage.json`（全部使用绝对路径；`executable`/`config` 在宿主机，`servicePath` 在客机）：

```json
{
  "executable": "/home/alex/.local/opt/claude-cage-wired/0.2.1-wired.2/cage",
  "config": "/home/alex/.claude-cage-wired/config.json",
  "servicePath": "/home/guest/.local/share/pi-claude-cage/service.mjs"
}
```

在 Pi 中完成安装与校验（账号在 Cage Workbench 登录，不用 `/login`）：

```text
/reload
/claude-cage-setup
/claude-cage-status
/model
```

## 演示

![通过 Claude Cage stdio 桥在宿主机 Pi 执行 read 工具](docs/screenshot.png)

<details>
<summary>查看交互演示动图（GIF）</summary>

![Claude Cage 架构、状态检查与宿主机工具调用](docs/demo.gif)

</details>

## 核心机制

- **单条持久 stdio，无局域网端口：** 每个 Pi 运行时按需持有单个 `cage run --claude-account auto` 子进程（≤ 256 MiB 帧长 NDJSON），首次发送完整会话，后续增量追加。
- **1 小时 Prompt Cache 保活：** 使用 `PI_CACHE_RETENTION=long pi` 在支持自适应思考的模型上开启 `long: 3600` 缓存，用户新回合会立即抢占正在进行的保活请求且不重放。
- **凭据隔离与 fail-closed 更新：** 凭据不离开虚拟机（`CLAUDE_CONFIG_DIR` 与 `ANTHROPIC_BASE_URL` 留在客机）。更新后执行 `/reload` 与 `/claude-cage-setup`，协议或版本不匹配会显式失败。
- **故障边界：** Provider 限流/计费错误保持连接可用且不重放；协议损坏或进程中断会安全关闭连接，执行 `/reload` 重连。

## 文档与测试

详见 [guest/SETUP.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/SETUP.md)、[guest/upstream.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/upstream.json) 与 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/TESTING.md)。
