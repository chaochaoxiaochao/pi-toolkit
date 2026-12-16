# Pi ACP

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-acp)](https://www.npmjs.com/package/@maxiaochao/pi-acp)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/package.json)

将官方 [Antigravity CLI（`agy`）](https://antigravity.google/docs/cli/acp/) 通过 ACP stdio 接入 Pi，原样投影原生工具卡片、支持回合内 `ask_question` 弹窗与 Herdr 子任务上报。

**为什么做：** 参考 T3 Code 的 ACP 适配器思路，把 `agy` 当作完整 Agent 而非模型代理接入——Pi 保留终端 UI、编辑器与会话树，AGY 保留原生推理、工具、Rules/Skills/MCP。

![Pi ACP 架构图：参考 T3 Code ACP 适配器接入 AGY 完整 Agent](docs/architecture.png)

> **安全提示：** 每次启动均固定传递 `--dangerously-skip-permissions`（`pi --no-approve` 不会关闭），请仅在受信任工作区使用。

## 安装与更新

要求 **Pi 1.10.0+**、**Node.js 22.19+** 及已登录的 `agy`。未内嵌在 `@maxiaochao/pi-toolkit` 中，可与主包共存。

```bash
pi install npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-acp
```

## 演示与快速开始

![ACP 事件投影的 Pi 原生工具卡片](docs/screenshot.png)

<details>
<summary>查看交互演示动图（GIF）</summary>

![Pi ACP 工具卡片、Ctrl+O 与 ask_question 交互](docs/demo.gif)

</details>

1. 运行 `/model` 选择 `agy/...` 模型（`Shift+Tab` 切换推理强度）。
2. 按 `Ctrl+O` 展开原生 Pi 工具卡片（只渲染、不二次执行）。
3. 遇到 AGY `ask_question` 时直接在当前回合用 Pi 弹窗选择并继续。

## 配置

默认零配置可用（首次缓存 `agy models` 到 `models-store.json` 并后台刷新）。可选覆盖 `~/.pi/agent/acp.json`：

```json
{
  "agents": {
    "agy": { "adapter": "antigravity", "command": "agy", "args": ["acp"] }
  }
}
```

## 核心机制与 Herdr 集成

- **会话续跑与交接：** 匹配会话调用 `session/load`；首次接入或切换分支时交接最近约 32k 字符可见历史（借鉴 `pi-antigravity-acp-provider`）。`acp-sessions/` 仅保存会话 ID 与指纹。
- **手动压缩：** 主会话历史达到 Pi 的压缩条件后，`/compact` 由当前分支对应的 AGY 会话执行。摘要保存在 AGY，Pi 保留本地历史。AGY 会把附加文字当成新任务，因此扩展会提示并忽略附加指令。
- **边界：** 自动压缩由 AGY 负责。ACP 模型上禁用 Pi 自动压缩与 `/btw`。单个常驻 `agy acp` 进程在 `/reload`、`/new`、`/resume`、fork、退出或回合失败时关闭。
- **Herdr Subagents：** 在 `~/.pi/agent/herdr-subagents.json` 的 Persona 中配置 `"packages": ["@maxiaochao/pi-acp"]`，子会话通过回环 MCP 暴露 `subagent_report`（只读角色仅开放 `read_file`，worker 开放读写与命令）。
- **Steering：** ACP 无法向运行中的 AGY 回合插入消息。AGY 运行时按 Enter 发送的 steering 消息会等 AGY 正在执行的工具完成，再取消本回合剩余部分，发给同一个 AGY 会话，已做的工作保留。Follow-up（Alt+Enter）仍等整轮结束。Herdr 子会话不会被打断。
- **用量：** Pi 把 input 加 cache read 当作上下文大小，超过窗口就会启动溢出压缩。AGY 的整轮用量是多次模型调用的累计值，所以 Pi ACP 把 AGY 最近报告的上下文大小填为 input，cache 计数为 0；Pi 因此不显示 AGY 的缓存命中率。整轮累计值保留在消息的 `acpTurnUsage` 中。被截断的 AGY 回合（`max_tokens`）仍显示截断提示，但不会被压缩重试。
- **Worktree：** 加载了 worktree Extension（完整工具包，或 `@maxiaochao/pi-worktree` 0.5.2 及以上）时，主会话通过本机 MCP 桥只向 AGY 提供 `enter_worktree` 一个工具。AGY 调用后，Pi ACP 结束本回合，Pi 像其他模型一样切换到 worktree 中 fork 出的会话。下一回合在 worktree 中新开 AGY 会话并交接有限历史：AGY 会话不能换目录，所以切换后的首个回合会一次性未缓存地发送 AGY 系统提示词和交接历史。没有该 Extension 时 AGY 看不到这个工具。Herdr 子会话不会获得它。

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/TESTING.md)。
