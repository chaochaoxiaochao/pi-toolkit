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
3. `ask_question` 中用 ↑/↓ 移动，空格勾选，选 **Other…** 可自填，多选时保留已勾选项。←/→ 切题保留答案；Enter 进入下一题或提交，Esc 取消整份问答，不提交部分答案。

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

- **会话续跑与交接：** 匹配会话优先走 `session/resume`，旧版使用 `session/load`。同一工作目录下，AGY 1.5.28+ 可通过 `session/fork` 从已验证的回复分叉。没有匹配的步骤时，改为交接最近约 32k 字符可见历史。`acp-sessions/` 只保存本地会话与步骤 ID、指纹，不保存消息正文。
- **手动压缩：** AGY 回复后，即使 Pi 本地历史很短，也可用 `/compact`。仅当前 ACP 提供商绕过 `keepRecentTokens` 门槛，不改磁盘设置。摘要由 AGY 保管，Pi 保留本地历史。AGY 会把附加文字当成新任务，因此扩展会提示并忽略附加指令。
- **模型与思考档位：** 建立会话前使用 `agy models` 缓存。连接后优先使用 ACP 的 `models`，按当前会话的 `configOptions` 设置模型和 `thought_level`。没有模型选择项的旧版服务仍使用 `session/set_model`。AGY 可能已经执行工具，断连等错误不会交给 Pi 自动重试。
- **边界：** 自动压缩由 AGY 负责。ACP 模型上禁用 Pi 自动压缩与 `/btw`。单个常驻 `agy acp` 进程在 `/reload`、`/new`、`/resume`、fork、退出或回合失败时关闭。
- **Herdr Subagents：** 在 `~/.pi/agent/herdr-subagents.json` 的 Persona 中配置 `"packages": ["@maxiaochao/pi-acp"]`，子会话通过回环 MCP 暴露 `subagent_report`（只读角色仅开放 `read_file`，worker 开放读写与命令）。
- **插话：** Enter 让消息在 Pi 排队，不取消 AGY。没有工具调用时，等当前回答完成；有工具时，等已知工具全部结束，再向同一 AGY 会话发送下一条 `session/prompt`。此时 AGY 可能已开始下一步。Alt+Enter 等整轮结束，Esc 取消。Herdr 子会话不走这条插话路径。
- **用量：** 窗口大小在 AGY 首次上报前暂按 1M 计算，之后采用当前模型的 `usage_update.size`。Pi 把 input 加 cache read 当作上下文大小，超过窗口就会启动溢出压缩。AGY 的整轮用量是多次模型调用的累计值，所以 Pi ACP 把 AGY 最近报告的上下文大小填为 input，cache 计数为 0；Pi 因此不显示 AGY 的缓存命中率。整轮累计值保留在消息的 `acpTurnUsage` 中。被截断的 AGY 回合（`max_tokens`）仍显示截断提示，但不会被压缩重试。
- **Worktree：** 加载了 worktree Extension（完整工具包，或 `@maxiaochao/pi-worktree` 0.5.2 及以上）时，主会话通过本机 MCP 桥只向 AGY 提供 `enter_worktree` 一个工具。AGY 调用后，Pi ACP 结束本回合，Pi 像其他模型一样切换到 worktree 中 fork 出的会话。下一回合在 worktree 中新开 AGY 会话并交接有限历史：AGY 会话不能换目录，所以切换后的首个回合会一次性未缓存地发送 AGY 系统提示词和交接历史。没有该 Extension 时 AGY 看不到这个工具。Herdr 子会话不会获得它。

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/TESTING.md)。
